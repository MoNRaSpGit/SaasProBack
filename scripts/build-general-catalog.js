// Catalogo GENERAL de productos de comercio (27/12/2026, pedido del usuario): una sola lista con
// codigo de barras + nombre + categoria (SIN precio, costo, stock ni fotos) juntando lo que cargaron
// todos los clientes (Piloto, Mauro/Market, La Claudia...). Sirve para que un cliente nuevo arranque con
// productos y para autocompletar el nombre al escanear un codigo que no tiene.
//
// Reglas: un codigo = un producto. Si el mismo codigo viene con varios nombres, se queda el MAS LARGO
// (el mas completo). Sin codigo, o con codigo raro (no numerico, muy corto/largo), NO entra: va al
// archivo de revision para que el usuario decida.
//
// Uso (desde backend/):  node scripts/build-general-catalog.js            -> prueba (no escribe nada)
//                        node scripts/build-general-catalog.js --apply    -> crea la tabla y la llena
//                        node scripts/build-general-catalog.js --apply --extra ruta.json  (otro export: [{barcode,name,category,source}])
// Es idempotente: se puede correr de nuevo cuando haya productos nuevos (solo mejora nombres, nunca los acorta).
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

function loadEnvFile() {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    if (!line || line.trim().startsWith("#")) continue;
    const idx = line.indexOf("=");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    if (key && !(key in process.env)) process.env[key] = line.slice(idx + 1).trim();
  }
}

// Tablas de origen: SOLO se leen barcode + name. t1/t2 de Market son de prueba y no entran.
const SOURCES = [
  { source: "piloto", table: "saas_piloto_products" },
  { source: "mauro", table: "saas_mauro_products" },
  { source: "market-mauro", table: "saas_market_t3_products" },
  { source: "market-leticia", table: "saas_market_t4_products" }
];

// Los clientes marcan sus productos con avisos internos al final del nombre: (CH), (FD), (img), (che)...
// Son notas de trabajo, no parte del nombre: se sacan.
const INTERNAL_TAG = /\s*\((?:ch|fd|che|img|imag|imagen|foto|sin imagen|verde)\)/gi;
const cleanName = (value) => String(value ?? "").replace(INTERNAL_TAG, "").replace(/\s+/g, " ").trim();
// Nombres que no dicen nada (carga manual o producto que no se encontro).
// "manual" no es una categoria real (es como se cargo el producto): se ignora.
const cleanCategory = (value) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return !text || /^manual$/i.test(text) ? null : text.slice(0, 80);
};
const PLACEHOLDER_NAME = /^(producto manual|producto no encontrado|sin nombre|nuevo producto)$/i;
const keyName = (value) => cleanName(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

function classifyBarcode(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return { ok: false, reason: "sin codigo" };
  if (!/^\d+$/.test(text)) return { ok: false, reason: "codigo no numerico" };
  if (/^0+$/.test(text)) return { ok: false, reason: "codigo en ceros" };
  if (text.length < 6) return { ok: false, reason: "codigo muy corto (" + text.length + ")" };
  if (text.length > 14) return { ok: false, reason: "codigo muy largo (" + text.length + ")" };
  return { ok: true, code: text };
}

function classifyName(name) {
  if (PLACEHOLDER_NAME.test(name)) return "nombre generico";
  if (name.length < 3) return "nombre muy corto";
  if (!/[a-zA-ZáéíóúñÁÉÍÓÚÑ]{2,}/.test(name)) return "nombre sin letras";
  return null;
}

async function main() {
  loadEnvFile();
  const apply = process.argv.includes("--apply");
  const extraIdx = process.argv.indexOf("--extra");
  const conn = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const rows = [];
  try {
    for (const { source, table } of SOURCES) {
      const [found] = await conn.query("SHOW TABLES LIKE ?", [table]);
      if (!found.length) continue;
      const [data] = await conn.query(`SELECT name, barcode, barcode_normalized FROM ${table}`);
      for (const row of data) rows.push({ source, barcode: row.barcode_normalized || row.barcode, name: row.name, category: null });
    }
    if (extraIdx > -1) {
      const extra = JSON.parse(fs.readFileSync(process.argv[extraIdx + 1], "utf8"));
      for (const row of extra) rows.push({ source: row.source || "extra", barcode: row.barcode, name: row.name, category: cleanCategory(row.category) });
    }

    const byCode = new Map();
    const review = [];
    for (const row of rows) {
      const name = cleanName(row.name);
      const code = classifyBarcode(row.barcode);
      const problem = !code.ok ? code.reason : classifyName(name);
      if (problem) {
        review.push({ source: row.source, barcode: String(row.barcode ?? ""), name, motivo: problem });
        continue;
      }
      const entry = byCode.get(code.code) ?? { barcode: code.code, name: "", category: null, sources: new Set(), names: new Set() };
      entry.sources.add(row.source);
      entry.names.add(name);
      if (name.length > entry.name.length) {
        entry.name = name;
        if (row.category) entry.category = row.category;
      } else if (!entry.category && row.category) entry.category = row.category;
      byCode.set(code.code, entry);
    }

    // Mismo codigo con nombres que no se parecen: probablemente productos distintos o un error de carga.
    const conflicts = [];
    for (const entry of byCode.values()) {
      if (entry.names.size < 2) continue;
      const kept = keyName(entry.name);
      for (const other of entry.names) {
        const key = keyName(other);
        if (!kept.includes(key) && !key.includes(kept) && key.split(" ")[0] !== kept.split(" ")[0]) {
          conflicts.push({ barcode: entry.barcode, quedo: entry.name, otro: other, fuentes: [...entry.sources].join(",") });
          break;
        }
      }
    }

    const dupMerged = [...byCode.values()].filter((entry) => entry.names.size > 1).length;
    const outDir = path.join(process.env.CATALOG_OUT_DIR || __dirname, "out");
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "general-catalog-revision.json"), JSON.stringify({ sinCodigoOExtranos: review, nombresQueNoCoinciden: conflicts }, null, 2));

    console.log({ filasLeidas: rows.length, productosUnicos: byCode.size - conflicts.length, dudososFuera: conflicts.length, codigosRepetidosUnificados: dupMerged, paraRevisar: review.length, nombresQueNoCoinciden: conflicts.length });
    console.log("ejemplos de unificacion:", [...byCode.values()].filter((e) => e.names.size > 1).slice(0, 5).map((e) => ({ codigo: e.barcode, quedo: e.name, otros: [...e.names].filter((n) => n !== e.name) })));

    if (!apply) {
      console.log("(prueba: no se escribio nada; correr con --apply)");
      return;
    }
    await conn.query(`CREATE TABLE IF NOT EXISTS saas_general_products (
      barcode VARCHAR(20) NOT NULL PRIMARY KEY,
      name VARCHAR(200) NOT NULL,
      category VARCHAR(80) NULL,
      sources VARCHAR(120) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_general_products_name (name(60))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    // El nombre solo se reemplaza si el nuevo es mas largo; las fuentes se suman. De a 200 filas por viaje.
    // Los codigos con nombres que no coinciden quedan FUERA hasta que el usuario los revise (27/12/2026).
    const doubtful = new Set(conflicts.map((item) => item.barcode));
    const all = [...byCode.values()].filter((entry) => !doubtful.has(entry.barcode));
    if (doubtful.size) await conn.query("DELETE FROM saas_general_products WHERE barcode IN (?)", [[...doubtful]]).catch(() => undefined);
    for (let i = 0; i < all.length; i += 200) {
      const chunk = all.slice(i, i + 200);
      await conn.query(
        `INSERT INTO saas_general_products (barcode, name, category, sources) VALUES ?
         ON DUPLICATE KEY UPDATE
           name = IF(CHAR_LENGTH(VALUES(name)) > CHAR_LENGTH(name), VALUES(name), name),
           category = COALESCE(category, VALUES(category)),
           sources = LEFT(IF(LOCATE(VALUES(sources), sources) > 0, sources, CONCAT(sources, ',', VALUES(sources))), 120)`,
        [chunk.map((entry) => [entry.barcode, entry.name.slice(0, 200), entry.category, [...entry.sources].join(",").slice(0, 120)])]
      );
    }
    // Ordena las fuentes sin repetidas (al correrlo de nuevo se anotan otra vez).
    const [listed] = await conn.query("SELECT barcode, sources FROM saas_general_products WHERE sources LIKE '%,%'");
    for (const row of listed) {
      const clean = [...new Set(String(row.sources).split(",").filter(Boolean))].join(",");
      if (clean !== row.sources) await conn.execute("UPDATE saas_general_products SET sources = ? WHERE barcode = ?", [clean, row.barcode]);
    }
    const [[total]] = await conn.query("SELECT COUNT(*) AS n FROM saas_general_products");
    console.log("tabla saas_general_products lista:", total.n, "productos");
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
