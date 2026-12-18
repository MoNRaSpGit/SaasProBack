// Aplica la migracion 185 (tabla de equipos vinculados de Market). Idempotente (CREATE TABLE IF NOT EXISTS).
//   node scripts/apply-185-market-core-migration.js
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

async function main() {
  loadEnvFile();
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "185_saas_market_devices.sql"), "utf8");
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL, multipleStatements: true });
  await connection.query(sql.replace(/^--.*$/gm, ""));
  const [rows] = await connection.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'saas_market_devices' ORDER BY 1");
  await connection.end();
  console.log("migration-185-ok", rows.map((r) => r.t).join(", "));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
