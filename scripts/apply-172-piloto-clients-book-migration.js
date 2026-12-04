// Aplica la migracion 172 (cliente de cuaderno o libreta en Piloto). Idempotente.
//   node scripts/apply-172-piloto-clients-book-migration.js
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
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "172_saas_piloto_clients_book.sql"), "utf8");
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  try {
    await connection.query(sql.replace(/^--.*$/gm, ""));
  } catch (error) {
    if (error.code !== "ER_DUP_FIELDNAME") throw error; // ya aplicada
  }
  await connection.end();
  console.log("migration-172-ok");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
