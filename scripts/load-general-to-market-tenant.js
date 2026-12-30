// Pasa la base GENERAL de productos a un comercio de Market, con precio de referencia y un stock base.
// 1) Suma a la general los productos con codigo y nombre validos que falten (Market, Piloto, Gaby).
// 2) Carga en el comercio los que todavia no tiene (nunca pisa los que ya estan).
// Precio: el de Mauro (Market) y si no Piloto y si no Gaby. 999 = "sin precio": solo se usa si no hay otro.
// Lo que no tiene precio en ningun lado NO se carga (un producto a $0 se vende gratis al escanear).
//
//   node scripts/load-general-to-market-tenant.js leticia --stock 10            (solo muestra)
//   node scripts/load-general-to-market-tenant.js leticia --stock 10 --apply
//   opcional: --prices ruta.json  -> [{ barcode, price }] para los que no tengan precio
const fs = require("fs");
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

const SOURCES = [
  ["market-mauro", "saas_market_t3_products"],
  ["piloto", "saas_piloto_products"],
  ["gaby", "saas_gaby_products"]
];
const REVIEW_FILE = "C:/Users/MoNRa/Desktop/revision-catalogo-general.json";
const NO_PRICE = 999;
const MAX_PRICE = 5000;
const JUNK = /^(producto manual|producto no encontrado|sin nombre|nuevo producto|s\/n|no se que producto.*)$/i;
const cleanName = (value) => {
  const text = String(value ?? "").replace(/\s*\((?:ch|fd|che|img|imag|imagen|foto|sin imagen|verde)\)/gi, "").replace(/\s+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const validCode = (code) => /^\d{6,14}$/.test(code) && !/^0+$/.test(code);
const validName = (name) => name.length >= 3 && /[a-zA-ZáéíóúñÁÉÍÓÚÑ]{2,}/.test(name) && !JUNK.test(name) && !/\(eliminar\)/i.test(name);
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);

async function insertChunks(conn, sql, rows) {
  let done = 0;
  for (let i = 0; i < rows.length; i += 300) done += (await conn.query(sql, [rows.slice(i, i + 300)]))[0].affectedRows;
  return done;
}

async function main() {
  loadEnvFile();
  const slug = process.argv[2];
  const stock = Number(arg("--stock"));
  const apply = process.argv.includes("--apply");
  if (!slug || slug.startsWith("--") || !(stock >= 0)) throw new Error("Uso: <comercio> --stock N [--apply]");
  const extra = new Map(arg("--prices") ? JSON.parse(fs.readFileSync(arg("--prices"), "utf8")).map((x) => [String(x.barcode), Number(x.price)]) : []);
  const doubtful = new Set(JSON.parse(fs.readFileSync(REVIEW_FILE, "utf8")).nombresQueNoCoinciden.map((x) => String(x.barcode)));
  const conn = await mysql.createConnection(process.env.DATABASE_URL);
  try {
    const [[tenant]] = await conn.query("SELECT id, name FROM saas_market_tenants WHERE slug = ?", [slug]);
    if (!tenant) throw new Error("No existe el comercio " + slug);
    const target = `saas_market_t${Number(tenant.id)}_products`;

    const [general] = await conn.query("SELECT barcode, name FROM saas_general_products");
    const all = new Map(general.map((x) => [x.barcode, x.name]));
    const prices = new Map();
    const fresh = new Map();
    for (const [source, table] of SOURCES) {
      const [rows] = await conn.query(`SELECT name, barcode_normalized AS code, price, status FROM ${table}`);
      for (const row of rows) {
        const code = String(row.code ?? "");
        if (Number(row.price) > 0) prices.set(code, [...(prices.get(code) ?? []), Number(row.price)]);
        const name = cleanName(row.name);
        if (all.has(code) || fresh.has(code) || doubtful.has(code) || row.status !== "active" || !validCode(code) || !validName(name)) continue;
        fresh.set(code, { name, source });
      }
    }
    for (const [code, item] of fresh) all.set(code, item.name);

    const [own] = await conn.query(`SELECT barcode_normalized AS code FROM ${target}`);
    const has = new Set(own.map((x) => x.code));
    const load = [], noPrice = [], junk = [], marked = [];
    for (const [code, name] of all) {
      if (has.has(code)) continue;
      if (!validName(name)) { junk.push(name); continue; }
      const options = [...(prices.get(code) ?? []), extra.get(code)].filter((x) => x > 0 && x < MAX_PRICE);
      const price = options.find((x) => x !== NO_PRICE) ?? options[0];
      if (!price) { noPrice.push(code); continue; }
      if (price === NO_PRICE) marked.push(name);
      load.push([name.slice(0, 180), code, code, price, stock, "active"]);
    }
    const sorted = [...load].sort((a, b) => a[3] - b[3]);
    console.log({ comercio: tenant.name, yaTenia: has.size, nuevosParaGeneral: fresh.size, seCargan: load.length, sinPrecioNoSeCargan: noPrice.length, nombreInservible: junk, en999: marked.length });
    console.log("mas baratos:", sorted.slice(0, 15).map((x) => x[0] + "=" + x[3]).join(" | "));
    console.log("mas caros:", sorted.slice(-15).map((x) => x[0] + "=" + x[3]).join(" | "));
    console.log("en 999:", marked.join(" | "));
    if (!apply) return console.log("(prueba: no se escribio nada; agregar --apply)");

    await conn.beginTransaction();
    const a = fresh.size ? await insertChunks(conn, "INSERT IGNORE INTO saas_general_products (barcode, name, sources) VALUES ?", [...fresh].map(([code, x]) => [code, x.name.slice(0, 200), x.source])) : 0;
    const b = load.length ? await insertChunks(conn, `INSERT IGNORE INTO ${target} (name, barcode, barcode_normalized, price, stock, status) VALUES ?`, load) : 0;
    await conn.commit();
    console.log("LISTO. General +" + a + ", comercio +" + b);
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
