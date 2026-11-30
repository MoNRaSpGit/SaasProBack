// Aplica la migracion 162 y, si se pasa una clave, la deja como la de
// Movimientos (cierra las sesiones abiertas).
//   node scripts/apply-162-logiclab-messages-migration.js ["clave nueva"]
// La clave NO se escribe en el codigo (los repos son publicos).
const fs = require("fs");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");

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
  const password = process.argv[2];
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL, multipleStatements: true });
  await connection.query(fs.readFileSync("db/migrations/162_saas_logiclab_messages_movimientos_access.sql", "utf8"));
  if (password) {
    if (password.length < 6) throw new Error("La clave necesita al menos 6 caracteres.");
    await connection.query(
      "INSERT INTO saas_movimientos_access (id, password_hash) VALUES (1, ?) ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)",
      [await bcrypt.hash(password, 12)]
    );
    await connection.query("DELETE FROM saas_movimientos_sessions");
    await connection.query("DELETE FROM saas_movimientos_push").catch(() => {});
    console.log("clave de Movimientos guardada");
  }
  await connection.end();
  console.log("migration-162-ok");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
