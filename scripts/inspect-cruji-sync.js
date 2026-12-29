// INTERNO. Muestra lo que los equipos de Cruji guardan en el servidor (tabla saas_cruji_sync):
// repartidores activos y caja inicial de cada uno, historial de cierres de delivery, ultimo cierre de caja,
// pedidos en pausa y preferencias de cada equipo (impresora, copias, estilo).
//   node scripts/inspect-cruji-sync.js
const fs = require("fs");
const mysql = require("mysql2/promise");

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  const idx = line.indexOf("=");
  if (!line || line.trim().startsWith("#") || idx === -1) continue;
  const key = line.slice(0, idx).trim();
  if (key && !(key in process.env)) process.env[key] = line.slice(idx + 1).trim();
}

const when = (ms) => new Date(Number(ms) - 3 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 16);
const money = (n) => "$" + Number(n || 0).toLocaleString("es-UY");

async function main() {
  const c = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  try {
    const [rows] = await c.query("SELECT data_key, data_value, updated_at, updated_by FROM saas_cruji_sync WHERE workspace_id = 1 ORDER BY updated_at DESC");
    const [couriers] = await c.query("SELECT id, name FROM saas_cruji_couriers WHERE workspace_id = 1");
    const name = (id) => (couriers.find((x) => String(x.id) === String(id)) || {}).name || "#" + id;
    for (const r of rows) {
      const stamp = "[" + when(r.updated_at) + " Montevideo, equipo " + (r.updated_by || "?") + "]";
      let v;
      try { v = JSON.parse(r.data_value || "null"); } catch { v = r.data_value; }
      if (r.data_key === "cruji-delivery-duty" && v) {
        console.log("REPARTIDORES " + stamp + " dia " + v.day);
        console.log("  activos: " + ((v.active || []).map(name).join(", ") || "ninguno"));
        console.log("  caja inicial: " + (Object.entries(v.change || {}).map(([id, a]) => name(id) + " " + money(a)).join(", ") || "ninguna"));
      } else if (r.data_key === "cruji-delivery-history" && Array.isArray(v)) {
        console.log("CIERRES DE DELIVERY " + stamp + " (" + v.length + " guardados, ultimos 8)");
        for (const t of v.slice(-8)) console.log("  " + when(t.at) + " " + t.courierName + ": caja inicial " + money(t.change) + ", efectivo " + money(t.cash) + ", " + (t.orders || []).length + " pedidos");
      } else if (r.data_key === "cruji-last-register-closing" && v) {
        console.log("ULTIMO CIERRE DE CAJA " + stamp + ": abrio " + money(v.opening) + ", ventas efectivo " + money(v.cashSales) + ", gastos " + money(v.expensesTotal) + ", caja final " + money(v.finalCash) + ", total vendido " + money(v.totalSold) + ", " + v.ordersCount + " pedidos");
      } else if (r.data_key.startsWith("cruji-paused-orders-")) {
        console.log("PEDIDOS EN PAUSA " + stamp + " " + r.data_key.slice(20) + ": " + (Array.isArray(v) ? v.length : 0));
      } else if (r.data_key.startsWith("dev.")) {
        console.log("EQUIPO " + stamp + " " + r.data_key.replace(/^dev\./, "") + " = " + r.data_value);
      } else {
        console.log(r.data_key + " " + stamp + " " + String(r.data_value).slice(0, 120));
      }
    }
    if (!rows.length) console.log("Todavia no subio nada ningun equipo (se llena cuando abren la app nueva).");
  } finally {
    await c.end();
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
