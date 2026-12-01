// EME: stock de bebidas (migracion 165). Idempotente: solo crea la tabla si falta.
//   node scripts/apply-165-eme-stock-migration.js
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

(async () => {
  loadEnvFile();
  const connection = await mysql.createConnection(process.env.DATABASE_URL);
  await connection.query(fs.readFileSync("db/migrations/165_saas_eme_stock.sql", "utf8"));
  const [rows] = await connection.query("SELECT COUNT(*) n FROM saas_eme_stock_moves");
  console.log("saas_eme_stock_moves lista (" + rows[0].n + " movimientos)");
  await connection.end();
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
