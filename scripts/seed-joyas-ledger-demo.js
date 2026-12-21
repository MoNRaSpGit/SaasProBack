// Carga SOLO los movimientos de EJEMPLO de "Mis gastos" de Joyas (request_id demo-led-N), sin tocar
// vendedores, ventas ni nada mas. Si ya habia de ejemplo, los reemplaza (los que anoto la duena no se tocan).
//   node scripts/seed-joyas-ledger-demo.js
const fs = require("fs");
const mysql = require("mysql2/promise");
const { seedLedgerDemo } = require("./lib/joyas-ledger-demo");

function loadEnvFile() {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    if (!line || line.trim().startsWith("#")) continue;
    const idx = line.indexOf("=");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    if (key && !(key in process.env)) process.env[key] = line.slice(idx + 1).trim();
  }
}

let seed = 20261222;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

async function main() {
  loadEnvFile();
  const conn = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  try {
    const [deleted] = await conn.query("DELETE FROM saas_joyas_ledger WHERE request_id LIKE 'demo-led-%'");
    const count = await seedLedgerDemo(conn, rand, Date.now());
    console.log(`Listo: ${count} movimientos de ejemplo de Mis gastos (se reemplazaron ${deleted.affectedRows}).`);
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
