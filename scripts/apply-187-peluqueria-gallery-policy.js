// Aplica la migracion 187 (galeria + cartel de condiciones de Reservas) y la
// activa SOLO para Lalita. Idempotente.   node scripts/apply-187-peluqueria-gallery-policy.js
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

const POLICY = "Para cancelaciones se debe registrar 24 horas antes, o si no tendrá un costo del 50% del servicio.";

async function main() {
  loadEnvFile();
  const c = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const [cols] = await c.query("SELECT column_name AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'saas_peluqueria_salons'");
  const have = new Set(cols.map((r) => r.n));
  if (!have.has("gallery_enabled")) await c.query("ALTER TABLE saas_peluqueria_salons ADD COLUMN gallery_enabled TINYINT(1) NOT NULL DEFAULT 0");
  if (!have.has("gallery_json")) await c.query("ALTER TABLE saas_peluqueria_salons ADD COLUMN gallery_json MEDIUMTEXT NULL");
  if (!have.has("policy_text")) await c.query("ALTER TABLE saas_peluqueria_salons ADD COLUMN policy_text VARCHAR(400) NULL");
  const [res] = await c.query("UPDATE saas_peluqueria_salons SET gallery_enabled = 1, policy_text = ? WHERE slug = 'lalita'", [POLICY]);
  const [rows] = await c.query("SELECT id, slug, gallery_enabled, policy_text FROM saas_peluqueria_salons WHERE slug = 'lalita'");
  await c.end();
  console.log("migration-187-ok", res.affectedRows, JSON.stringify(rows));
}

main().catch((e) => { console.error(e.message); process.exit(1); });
