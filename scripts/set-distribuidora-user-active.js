// Activa o desactiva un usuario de la distribuidora (NO lo borra).
// Aplica tambien la migracion 170 si falta (idempotente).
//   node scripts/set-distribuidora-user-active.js valeria 0   -> desactiva (y le cierra la sesion)
//   node scripts/set-distribuidora-user-active.js valeria 1   -> reactiva
//   node scripts/set-distribuidora-user-active.js             -> solo lista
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
  const [username, value] = process.argv.slice(2);
  const connection = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const [cols] = await connection.query(
    "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'saas_distribuidora_users' AND COLUMN_NAME = 'active'"
  );
  if (!cols.length) {
    await connection.query("ALTER TABLE saas_distribuidora_users ADD COLUMN active TINYINT(1) NOT NULL DEFAULT 1");
    console.log("migration-170-ok");
  }
  if (username) {
    if (value !== "0" && value !== "1") throw new Error("El segundo dato tiene que ser 0 (desactivar) o 1 (activar)");
    const [result] = await connection.query("UPDATE saas_distribuidora_users SET active = ? WHERE username = ?", [Number(value), username.toLowerCase()]);
    if (!result.affectedRows) throw new Error("No existe el usuario " + username);
    if (value === "0") {
      await connection.query("DELETE s FROM saas_distribuidora_sessions s JOIN saas_distribuidora_users u ON u.id = s.user_id WHERE u.username = ?", [username.toLowerCase()]);
    }
  }
  const [rows] = await connection.query("SELECT id, username, full_name, role, active FROM saas_distribuidora_users ORDER BY id");
  console.table(rows);
  await connection.end();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
