// Aplica la migracion 197 (tabla saas_cruji_sync). Idempotente.
//   node scripts/apply-197-cruji-sync-migration.js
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
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "197_saas_cruji_sync.sql"), "utf8");
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  try {
    await connection.query(sql.replace(/^--.*$/gm, ""));
    const [cols] = await connection.query("SHOW COLUMNS FROM saas_cruji_sync");
    console.log("migration-197-ok", cols.map((c) => c.Field).join(", "));
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
