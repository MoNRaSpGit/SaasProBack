// Aplica la migracion 190 (Reservas: sumar trabajadores como activacion con costo). Idempotente:
// solo agrega las columnas que falten.   node scripts/apply-190-peluqueria-extra-workers.js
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
  if (!have.has("extra_workers_enabled")) await c.query("ALTER TABLE saas_peluqueria_salons ADD COLUMN extra_workers_enabled TINYINT(1) NOT NULL DEFAULT 0");
  const [rows] = await c.query("SELECT s.slug, s.extra_workers_enabled, (SELECT COUNT(*) FROM saas_peluqueria_barbers b WHERE b.salon_id = s.id AND b.active = 1) AS activos FROM saas_peluqueria_salons s ORDER BY s.id");
  await c.end();
  console.log("migration-190-ok", JSON.stringify(rows));
}

main().catch((e) => { console.error(e.message); process.exit(1); });
