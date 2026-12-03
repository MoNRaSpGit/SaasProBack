// Aplica la migracion 166 (servicios de Reservas). Idempotente.
//   node scripts/apply-166-peluqueria-services-migration.js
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

async function hasColumn(connection, table, column) {
  const [rows] = await connection.query(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
    [table, column]
  );
  return rows.length > 0;
}

async function main() {
  loadEnvFile();
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  if (!(await hasColumn(connection, "saas_peluqueria_salons", "services_json"))) {
    await connection.query("ALTER TABLE saas_peluqueria_salons ADD COLUMN services_json TEXT NULL");
  }
  if (!(await hasColumn(connection, "saas_peluqueria_reservations", "service_name"))) {
    await connection.query("ALTER TABLE saas_peluqueria_reservations ADD COLUMN service_name VARCHAR(120) NULL");
  }
  await connection.end();
  console.log("migration-166-ok");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
