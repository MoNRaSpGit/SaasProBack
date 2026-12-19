// Aplica la migracion 188 (dias que el local de Reservas no trabaja). Idempotente (CREATE TABLE IF NOT EXISTS).
//   node scripts/apply-188-peluqueria-closed-days-migration.js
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
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "188_saas_peluqueria_closed_days.sql"), "utf8").replace(/^--.*$/gm, "");
  for (const statement of sql.split(/;\s*\n/).map((part) => part.trim()).filter(Boolean)) {
    await connection.query(statement);
  }
  const [tables] = await connection.query("SHOW TABLES LIKE 'saas\\_peluqueria\\_closed\\_days'");
  console.log("migration-188-ok tablas:", tables.length);
  console.log(tables.map((row) => Object.values(row)[0]).join("\n"));
  await connection.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
