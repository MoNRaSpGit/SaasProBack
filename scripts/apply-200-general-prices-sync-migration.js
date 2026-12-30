// Aplica la migracion 200 (precio en la base general + reparto nocturno) y completa los precios que falten:
// el de Mauro (Market), si no Piloto, si no Gaby. 999 = "sin precio", no cuenta. Idempotente.
//   node scripts/apply-200-general-prices-sync-migration.js [--prices archivo.json]   -> [{ barcode, precio }] para los que falten
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const idx = line.indexOf("=");
  if (idx < 1 || line.startsWith("#")) continue;
  const key = line.slice(0, idx).trim();
  if (!(key in process.env)) process.env[key] = line.slice(idx + 1).trim();
}
const valid = (price) => price > 0 && price < 5000 && price !== 999;

(async () => {
  const conn = await mysql.createConnection({ uri: process.env.DATABASE_URL, multipleStatements: true });
  const [has] = await conn.query("SHOW COLUMNS FROM saas_general_products LIKE 'price'");
  if (!has.length) await conn.query(fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "200_saas_general_prices_sync.sql"), "utf8").replace(/^--.*$/gm, ""));
  const prices = new Map();
  for (const table of ["saas_market_t3_products", "saas_piloto_products", "saas_gaby_products"]) {
    const [rows] = await conn.query(`SELECT barcode_normalized AS code, price FROM ${table}`);
    for (const row of rows) if (valid(Number(row.price)) && !prices.has(row.code)) prices.set(row.code, Number(row.price));
  }
  const extra = process.argv.indexOf("--prices");
  if (extra > -1) {
    const data = JSON.parse(fs.readFileSync(process.argv[extra + 1], "utf8"));
    for (const row of data.items ?? data) if (valid(Number(row.precio)) && !prices.has(String(row.barcode))) prices.set(String(row.barcode), Number(row.precio));
  }
  const [missing] = await conn.query("SELECT barcode FROM saas_general_products WHERE price IS NULL");
  const todo = missing.map((row) => row.barcode).filter((code) => prices.has(code));
  for (let i = 0; i < todo.length; i += 200) {
    const part = todo.slice(i, i + 200);
    await conn.query(`UPDATE saas_general_products SET price = CASE barcode ${part.map(() => "WHEN ? THEN ?").join(" ")} END WHERE barcode IN (?) AND price IS NULL`, [...part.flatMap((code) => [code, prices.get(code)]), part]);
  }
  const [[total]] = await conn.query("SELECT COUNT(*) AS productos, SUM(price IS NOT NULL) AS con_precio FROM saas_general_products");
  console.log("migration-200-ok, completados", todo.length, total);
  await conn.end();
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
