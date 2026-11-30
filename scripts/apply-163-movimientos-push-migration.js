// Aplica la migracion 163 y genera (una sola vez) las llaves de los avisos.
// La llave privada queda en la base, nunca en el codigo.
const fs = require("fs");
const mysql = require("mysql2/promise");
const webpush = require("web-push");

function loadEnvFile() {
  const envText = fs.readFileSync(".env", "utf8");
  for (const line of envText.split(/\r?\n/)) {
    if (!line || line.trim().startsWith("#")) continue;
    const idx = line.indexOf("=");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key && !(key in process.env)) process.env[key] = value;
  }
}

async function main() {
  loadEnvFile();
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL, multipleStatements: true });
  await connection.query(fs.readFileSync("db/migrations/163_saas_movimientos_push.sql", "utf8"));
  const keys = webpush.generateVAPIDKeys();
  await connection.query("INSERT IGNORE INTO saas_movimientos_vapid (id, public_key, private_key) VALUES (1, ?, ?)", [
    keys.publicKey,
    keys.privateKey
  ]);
  await connection.end();
  console.log("migration-163-ok");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
