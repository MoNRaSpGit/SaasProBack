// Aplica la migracion 174 y crea la llave de "Mis ventas" (Piloto, solo lectura).
// Idempotente: si ya hay llave, NO la cambia.
//   node scripts/apply-174-piloto-vista-access-migration.js            (crea si falta)
//   node scripts/apply-174-piloto-vista-access-migration.js --rotar    (llave nueva: el link viejo deja de andar)
// La llave se imprime UNA sola vez y no se guarda en ningun archivo: pasarsela al usuario por chat.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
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
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "migrations", "174_saas_piloto_vista_access.sql"), "utf8");
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  await connection.query(sql.replace(/^--.*$/gm, ""));

  const rotate = process.argv.includes("--rotar");
  const [rows] = await connection.query("SELECT 1 FROM saas_piloto_vista_access WHERE id = 1");
  if (rows.length && !rotate) {
    console.log("migration-174-ok (la llave ya existe, no se toco)");
  } else {
    const token = crypto.randomBytes(32).toString("hex");
    const hash = crypto.createHash("sha256").update(token).digest("hex");
    await connection.query(
      "INSERT INTO saas_piloto_vista_access (id, token_hash) VALUES (1, ?) ON DUPLICATE KEY UPDATE token_hash = VALUES(token_hash), created_at = CURRENT_TIMESTAMP",
      [hash]
    );
    console.log("migration-174-ok");
    console.log("LLAVE (se muestra una sola vez): " + token);
  }
  await connection.end();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
