// Aplica la migracion 201 (cuenta corriente y ganancia fija por turno en Reservas) y la activa SOLO en Lalita ($500).
//   node scripts/apply-201-peluqueria-accounts-migration.js
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");

(async () => {
  const url = fs.readFileSync(".env", "utf8").match(/^DATABASE_URL=(.*)$/m)[1].trim();
  const conn = await mysql.createConnection({ uri: url, multipleStatements: true });
  const [has] = await conn.query("SHOW COLUMNS FROM saas_peluqueria_salons LIKE 'turn_price'");
  if (!has.length) {
    await conn.query(fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "201_saas_peluqueria_accounts.sql"), "utf8").replace(/^--.*$/gm, ""));
    await conn.query("UPDATE saas_peluqueria_salons SET turn_price = 500, accounts_enabled = 1 WHERE slug = 'lalita'");
  }
  const [rows] = await conn.query("SELECT slug, turn_price, accounts_enabled FROM saas_peluqueria_salons");
  console.log("migration-201-ok", rows.map((row) => `${row.slug}:${row.turn_price ?? "-"}/${row.accounts_enabled}`).join(" "));
  await conn.end();
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
