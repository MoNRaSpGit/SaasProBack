// Aplica la migracion 168 (detalle de eventos de Reservas). Idempotente.
//   node scripts/apply-168-peluqueria-events-detail-migration.js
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

async function hasColumn(connection, column) {
  const [rows] = await connection.query(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'saas_peluqueria_events' AND COLUMN_NAME = ?",
    [column]
  );
  return rows.length > 0;
}

async function main() {
  loadEnvFile();
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  await connection.query("ALTER TABLE saas_peluqueria_events MODIFY user_id INT UNSIGNED NULL");
  if (!(await hasColumn(connection, "detail"))) await connection.query("ALTER TABLE saas_peluqueria_events ADD COLUMN detail VARCHAR(200) NULL");
  if (!(await hasColumn(connection, "ref_id"))) await connection.query("ALTER TABLE saas_peluqueria_events ADD COLUMN ref_id INT UNSIGNED NULL");
  await connection.end();
  console.log("migration-168-ok");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
