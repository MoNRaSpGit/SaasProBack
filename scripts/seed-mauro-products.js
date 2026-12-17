// Copia el catalogo de Piloto (nombre, codigo y precio, SIN imagenes) a Mauro.
// No copia: productos inactivos ni los "tickets" (codigos inventados del local
// de Piloto). No pisa nada: los codigos que ya existan en Mauro se saltean.
//   node scripts/seed-mauro-products.js          (muestra cuantos copiaria)
//   node scripts/seed-mauro-products.js --apply  (copia)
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

const WHERE = `p.status = 'active'
  AND p.id NOT IN (SELECT product_id FROM saas_piloto_ticket_products)
  AND p.barcode_normalized NOT IN (SELECT barcode_normalized FROM saas_mauro_products)`;

async function main() {
  loadEnvFile();
  const apply = process.argv.includes("--apply");
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const [[before]] = await connection.query(
    `SELECT COUNT(*) AS n, SUM(p.price = 999) AS sin_precio, SUM(p.price = 0) AS en_cero FROM saas_piloto_products p WHERE ${WHERE}`
  );
  console.log("A copiar:", before);
  if (apply) {
    const [result] = await connection.query(
      `INSERT INTO saas_mauro_products (name, barcode, barcode_normalized, price)
       SELECT p.name, p.barcode, p.barcode_normalized, p.price FROM saas_piloto_products p WHERE ${WHERE}`
    );
    console.log("Copiados:", result.affectedRows);
  }
  const [[total]] = await connection.query("SELECT COUNT(*) AS n FROM saas_mauro_products");
  console.log("Productos en Mauro ahora:", total.n);
  await connection.end();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
