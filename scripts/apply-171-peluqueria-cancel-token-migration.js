// Aplica la migracion 171 (la clienta cancela su turno). Idempotente.
//   node scripts/apply-171-peluqueria-cancel-token-migration.js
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
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const [rows] = await connection.query(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'saas_peluqueria_reservations' AND COLUMN_NAME = 'cancel_token_hash'"
  );
  if (!rows.length) await connection.query("ALTER TABLE saas_peluqueria_reservations ADD COLUMN cancel_token_hash CHAR(64) NULL");
  await connection.end();
  console.log("migration-171-ok");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
