// Sube el esquema de TODOS los clientes de Market a la version actual (MARKET_SCHEMA_VERSION de
// src/modules/market/market-schema.ts). Correr despues de cada cambio de estructura:
//   npm run build && node scripts/upgrade-market-tenants.js
// Idempotente: los clientes que ya estan al dia no se tocan. Los CREATE faltantes tambien se
// completan (por si se agrego una tabla nueva).
const fs = require("fs");
const path = require("path");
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
  const schemaPath = path.join(__dirname, "..", "dist", "modules", "market", "market-schema.js");
  if (!fs.existsSync(schemaPath)) {
    console.error("Falta compilar: correr `npm run build` primero.");
    process.exit(1);
  }
  const { buildTenantDdl, buildUpgradeSql, MARKET_SCHEMA_VERSION } = require(schemaPath);
  const conn = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  try {
    const [tenants] = await conn.query("SELECT id, slug, schema_version FROM saas_market_tenants ORDER BY id");
    for (const tenant of tenants) {
      for (const sql of buildTenantDdl(tenant.id)) await conn.query(sql);
      if (tenant.schema_version < MARKET_SCHEMA_VERSION) {
        for (const sql of buildUpgradeSql(tenant.id, tenant.schema_version)) await conn.query(sql);
        await conn.execute("UPDATE saas_market_tenants SET schema_version = ? WHERE id = ?", [MARKET_SCHEMA_VERSION, tenant.id]);
        console.log(`cliente ${tenant.slug} (#${tenant.id}): v${tenant.schema_version} -> v${MARKET_SCHEMA_VERSION}`);
      } else {
        console.log(`cliente ${tenant.slug} (#${tenant.id}): al dia (v${tenant.schema_version})`);
      }
    }
    if (!tenants.length) console.log("no hay clientes");
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
