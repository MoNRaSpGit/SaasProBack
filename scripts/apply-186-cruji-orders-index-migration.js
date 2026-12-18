// Aplica la migracion 186 (indice workspace_id + created_at en pedidos de Cruji). Idempotente: si el indice ya existe, no hace nada.
//   node scripts/apply-186-cruji-orders-index-migration.js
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
  const [existing] = await connection.query("SHOW INDEX FROM saas_cruji_orders WHERE Key_name = 'idx_cruji_order_ws_created'");
  if (existing.length) {
    console.log("migration-186: el indice ya existe, nada que hacer");
    await connection.end();
    return;
  }
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "186_saas_cruji_orders_ws_created_index.sql"), "utf8").replace(/^--.*$/gm, "");
  for (const statement of sql.split(/;\s*\n/).map((part) => part.trim()).filter(Boolean)) {
    await connection.query(statement);
  }
  const [index] = await connection.query("SHOW INDEX FROM saas_cruji_orders WHERE Key_name = 'idx_cruji_order_ws_created'");
  console.log("migration-186-ok columnas del indice:", index.map((row) => row.Column_name).join(", "));
  await connection.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
