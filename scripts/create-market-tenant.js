// Alta de un cliente de Logic Lab Market: crea el cliente, TODAS sus tablas (saas_market_t<id>_*),
// los turnos por defecto y los usuarios admin + operario. Es idempotente: si el slug ya existe,
// completa lo que falte (tablas) y NO toca usuarios existentes.
//
// Uso (desde backend/, con el codigo compilado: npm run build):
//   node scripts/create-market-tenant.js <slug> "<Nombre del comercio>" <usuario-admin> <clave-admin> [usuario-operario] [clave-operario] [plan]
//
// Las claves NO se guardan en ningun archivo del repo: se pasan por la linea de comandos.
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");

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
  const [, , slugArg, name, adminUser, adminPass, operatorUser, operatorPass, planArg] = process.argv;
  if (!slugArg || !name || !adminUser || !adminPass) {
    console.error('Uso: node scripts/create-market-tenant.js <slug> "<Nombre>" <usuario-admin> <clave-admin> [usuario-operario] [clave-operario] [plan]');
    process.exit(1);
  }
  const schemaPath = path.join(__dirname, "..", "dist", "modules", "market", "market-schema.js");
  if (!fs.existsSync(schemaPath)) {
    console.error("Falta compilar: correr `npm run build` primero.");
    process.exit(1);
  }
  const { buildTenantDdl, MARKET_SCHEMA_VERSION } = require(schemaPath);
  const slug = slugArg.trim().toLowerCase();
  const plan = planArg || "full";

  const conn = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  try {
    const [found] = await conn.query("SELECT id FROM saas_market_tenants WHERE slug = ?", [slug]);
    let tenantId;
    let created = false;
    if (found.length) {
      tenantId = found[0].id;
    } else {
      const [result] = await conn.execute("INSERT INTO saas_market_tenants (slug, name, plan) VALUES (?, ?, ?)", [slug, name, plan]);
      tenantId = result.insertId;
      created = true;
    }

    for (const sql of buildTenantDdl(tenantId)) await conn.query(sql);
    await conn.execute("UPDATE saas_market_tenants SET schema_version = GREATEST(schema_version, ?) WHERE id = ?", [MARKET_SCHEMA_VERSION, tenantId]);

    const prefix = `saas_market_t${tenantId}_`;
    if (created) {
      await conn.execute(`INSERT INTO ${prefix}shifts (name, sort_order) VALUES ('Turno 1', 0), ('Turno 2', 1)`);
    }

    const addUser = async (username, password, role, fullName) => {
      const user = username.trim().toLowerCase();
      const [exists] = await conn.query("SELECT id FROM saas_market_users WHERE username = ?", [user]);
      if (exists.length) {
        console.log("usuario ya existia (no se toca):", user);
        return;
      }
      // Clave en minuscula, como en gym/reservas: el login no distingue mayusculas.
      const hash = await bcrypt.hash(password.trim().toLowerCase(), 12);
      await conn.execute("INSERT INTO saas_market_users (tenant_id, username, password_hash, full_name, role) VALUES (?, ?, ?, ?, ?)", [tenantId, user, hash, fullName, role]);
      console.log("usuario creado:", user, `(${role})`);
    };
    await addUser(adminUser, adminPass, "admin", "Administrador");
    if (operatorUser && operatorPass) await addUser(operatorUser, operatorPass, "operario", "Operario");

    console.log(created ? "cliente creado" : "cliente ya existia", { tenantId, slug, name, plan, tablesPrefix: prefix });
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
