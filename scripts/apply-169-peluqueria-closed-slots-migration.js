// Aplica la migracion 169 (turnos que la dueña cierra por dia). Idempotente.
//   node scripts/apply-169-peluqueria-closed-slots-migration.js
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
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "169_saas_peluqueria_closed_slots.sql"), "utf8");
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  await connection.query(sql.replace(/^--.*$/gm, ""));
  await connection.end();
  console.log("migration-169-ok");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
