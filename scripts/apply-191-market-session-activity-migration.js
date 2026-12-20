// Aplica la migracion 191 (columnas last_seen_at y replaced_at en las sesiones de Market). Idempotente.
//   node scripts/apply-191-market-session-activity-migration.js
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
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "191_saas_market_session_activity.sql"), "utf8");
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const columns = async () => (await connection.query("SHOW COLUMNS FROM saas_market_sessions"))[0].map((c) => c.Field);
  if (!(await columns()).includes("replaced_at")) await connection.query(sql.replace(/^--.*$/gm, ""));
  console.log("migration-191-ok", (await columns()).join(", "));
  await connection.end();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
