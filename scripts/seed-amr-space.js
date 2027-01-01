// AMR: carga/actualiza el catalogo y crea un link (espacio) si no existe uno con esa etiqueta.
//   node scripts/seed-amr-space.js "<etiqueta>"
// Imprime el link. El codigo es la llave: no subirlo a ningun repo.
const fs = require("fs");
const crypto = require("crypto");
const mysql = require("mysql2/promise");

const CATALOG = "ma";
const SITE = "https://monraspgit.github.io/frontend-amr/#/";
const BUSINESS = {
  name: "M. A. Distribuciones",
  phone: "096 481 826",
  address: "Olimpia Pintos 86, Tacuarembó",
  payments: "SIN CONFIRMAR: no lo afirmes, ofrecé consultarlo",
  delivery: "Hay reparto en Tacuarembó. Días, costo y mínimo SIN CONFIRMAR: no los afirmes, ofrecé consultarlo",
  hours: { 1: ["08:00", "19:00"], 2: ["08:00", "19:00"], 3: ["08:00", "19:00"], 4: ["08:00", "19:00"], 5: ["08:00", "19:00"], 6: ["08:00", "13:00"] },
  holidays: ["2027-01-01", "2027-05-01", "2027-07-18", "2027-08-25", "2027-12-25"]
};

async function main() {
  const label = (process.argv[2] || "").trim();
  if (!label) throw new Error("Falta la etiqueta");
  const line = fs.readFileSync(".env", "utf8").split(/\r?\n/).find((row) => row.startsWith("DATABASE_URL="));
  const db = await mysql.createConnection(line.slice(13).trim());
  try {
    const [[count]] = await db.query("SELECT COUNT(*) AS n FROM saas_amr_products WHERE catalog = ?", [CATALOG]);
    if (!count.n) await db.query("INSERT INTO saas_amr_products (catalog, code, name, price) SELECT ?, code, TRIM(name), price FROM saas_distribuidora_products WHERE status = 'active'", [CATALOG]);
    let [[space]] = await db.query("SELECT code FROM saas_amr_spaces WHERE label = ?", [label]);
    if (!space) {
      space = { code: crypto.randomBytes(12).toString("base64url") };
      await db.query("INSERT INTO saas_amr_spaces (code, label, catalog, business_json) VALUES (?, ?, ?, ?)", [space.code, label, CATALOG, JSON.stringify(BUSINESS)]);
    }
    const [[total]] = await db.query("SELECT COUNT(*) AS n FROM saas_amr_products WHERE catalog = ?", [CATALOG]);
    console.log(`${label}: ${SITE}${space.code}  (${total.n} productos)`);
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
