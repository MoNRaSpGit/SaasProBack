// Aplica la migracion 183 (ingredientes de Cruji hasta 160 caracteres). Idempotente (MODIFY).
//   node scripts/apply-183-cruji-ingredient-name-migration.js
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
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "183_saas_cruji_ingredient_name_longer.sql"), "utf8").replace(/^--.*$/gm, "");
  for (const statement of sql.split(/;\s*\n/).map((part) => part.trim()).filter(Boolean)) {
    await connection.query(statement);
  }
  const [tables] = await connection.query("SHOW TABLES LIKE 'saas\\_cruji\\_%'");
  console.log("migration-183-ok tablas:", tables.length);
  console.log(tables.map((row) => Object.values(row)[0]).join("\n"));
  await connection.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
