// Aplica la migracion 176 (registro de uso del menu publico). Idempotente.
//   node scripts/apply-176-menu-events-migration.js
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
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "176_saas_menu_events.sql"), "utf8");
  await connection.query(sql.replace(/^--.*$/gm, ""));
  const [cols] = await connection.query("SHOW COLUMNS FROM saas_menu_events");
  console.log("migration-176-ok columnas:", cols.map((c) => c.Field).join(", "));
  await connection.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
