// Aplica la migracion 164 (eventos de Reservas). Idempotente.
//   node scripts/apply-164-peluqueria-events-migration.js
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

async function main() {
  loadEnvFile();
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL, multipleStatements: true });
  await connection.query(fs.readFileSync("db/migrations/164_saas_peluqueria_events.sql", "utf8"));
  await connection.end();
  console.log("migration-164-ok");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
