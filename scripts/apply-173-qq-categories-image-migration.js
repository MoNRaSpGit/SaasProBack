// Aplica la migracion 173 (imagen por categoria de QQ). Idempotente.
//   node scripts/apply-173-qq-categories-image-migration.js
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
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'saas_qq_categories' AND COLUMN_NAME = 'image_url'"
  );
  if (!rows.length) await connection.query("ALTER TABLE saas_qq_categories ADD COLUMN image_url VARCHAR(500) NULL");
  await connection.end();
  console.log("migration-173-ok");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
