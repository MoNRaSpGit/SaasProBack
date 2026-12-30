// Deja Joyas "limpio" para empezar con datos reales: borra ventas, gastos, productos, sesiones y
// VENDEDORES de ejemplo (todas las tablas saas_joyas_*) y conserva SOLO a la duena y los ajustes.
// Primero muestra que va a borrar; para ejecutar de verdad hay que agregar --si.
//
//   node scripts/reset-joyas-demo.js          (solo muestra)
//   node scripts/reset-joyas-demo.js --si     (borra)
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
  const conn = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  try {
    const count = async (sql) => Number((await conn.query(sql))[0][0].n);
    const report = {
      ventas: await count("SELECT COUNT(*) n FROM saas_joyas_sales"),
      "renglones de venta": await count("SELECT COUNT(*) n FROM saas_joyas_sale_items"),
      entregas: await count("SELECT COUNT(*) n FROM saas_joyas_deliveries"),
      cuentas: await count("SELECT COUNT(*) n FROM saas_joyas_accounts"),
      gastos: await count("SELECT COUNT(*) n FROM saas_joyas_expenses"),
      productos: await count("SELECT COUNT(*) n FROM saas_joyas_products"),
      vendedores: await count("SELECT COUNT(*) n FROM saas_joyas_users WHERE role = 'vendedor'")
    };
    console.log("Se borraria:", report, "(la duena y los ajustes se conservan)");
    if (!process.argv.includes("--si")) return console.log("No se borro nada. Agregar --si para ejecutar.");
    await conn.query("SET FOREIGN_KEY_CHECKS = 0");
    for (const table of ["saas_joyas_account_payments", "saas_joyas_accounts", "saas_joyas_ledger", "saas_joyas_events", "saas_joyas_deliveries", "saas_joyas_sale_items", "saas_joyas_sales", "saas_joyas_expenses", "saas_joyas_products"]) await conn.query(`DELETE FROM ${table}`);
    await conn.query("DELETE FROM saas_joyas_sessions WHERE user_id IN (SELECT id FROM saas_joyas_users WHERE role = 'vendedor')");
    await conn.query("DELETE FROM saas_joyas_users WHERE role = 'vendedor'");
    await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    console.log("Listo: Joyas quedo limpio.");
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
