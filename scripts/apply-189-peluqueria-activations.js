// Aplica la migracion 189 (Activaciones de Reservas: cartel on/off y precios visibles). Idempotente:
// solo agrega las columnas que falten.   node scripts/apply-189-peluqueria-activations.js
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
  const c = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const [cols] = await c.query("SELECT column_name AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'saas_peluqueria_salons'");
  const have = new Set(cols.map((row) => row.n));
  if (!have.has("policy_enabled")) {
    await c.query("ALTER TABLE saas_peluqueria_salons ADD COLUMN policy_enabled TINYINT(1) NOT NULL DEFAULT 0");
    await c.query("UPDATE saas_peluqueria_salons SET policy_enabled = 1 WHERE policy_text IS NOT NULL AND policy_text <> ''");
  }
  if (!have.has("show_prices")) await c.query("ALTER TABLE saas_peluqueria_salons ADD COLUMN show_prices TINYINT(1) NOT NULL DEFAULT 1");
  const [rows] = await c.query("SELECT slug, gallery_enabled, policy_enabled, show_prices, policy_text IS NOT NULL AS has_text FROM saas_peluqueria_salons ORDER BY id");
  await c.end();
  console.log("migration-189-ok", JSON.stringify(rows));
}

main().catch((e) => { console.error(e.message); process.exit(1); });
