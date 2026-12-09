// Aplica la migracion 175 (EME: numero de pedido por caja). Idempotente.
//   node scripts/apply-175-eme-order-number-per-session-migration.js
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
  const [unique] = await connection.query("SHOW INDEX FROM saas_eme_orders WHERE Key_name = 'uq_eme_order_number'");
  if (unique.length === 0) {
    console.log("migration-175-ok (ya estaba aplicada)");
  } else {
    const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "175_saas_eme_order_number_per_session.sql"), "utf8");
    await connection.query(sql.replace(/^--.*$/gm, ""));
    console.log("migration-175-ok");
  }
  const [after] = await connection.query("SHOW INDEX FROM saas_eme_orders WHERE Key_name IN ('uq_eme_order_number','idx_eme_order_number')");
  console.log("indices de numero:", after.map((x) => x.Key_name + "(" + x.Column_name + ")").join(" "));
  await connection.end();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
