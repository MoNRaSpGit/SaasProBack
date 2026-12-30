// Aplica la migracion 199 (mensaje de cobro editable). Idempotente.
//   node scripts/apply-199-joyas-account-message-migration.js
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
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "199_saas_joyas_account_message.sql"), "utf8");
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL, multipleStatements: true });
  const [has] = await connection.query("SHOW COLUMNS FROM saas_joyas_settings LIKE 'account_message'");
  if (!has.length) await connection.query(sql.replace(/^--.*$/gm, ""));
  const [rows] = await connection.query("SHOW COLUMNS FROM saas_joyas_settings");
  await connection.end();
  console.log("migration-199-ok", rows.map((r) => r.Field).join(", "));
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
