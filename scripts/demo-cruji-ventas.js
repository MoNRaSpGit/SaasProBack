// Ventas de MENTIRA para Cruji (11/12/2026): para mostrar el grafico y las semanas al cliente.
// Todos los pedidos de mentira tienen id "demo..." y se pueden sacar de una:
//   node scripts/demo-cruji-ventas.js            -> carga (borra antes los demo anteriores, no toca los reales)
//   node scripts/demo-cruji-ventas.js --clean    -> borra SOLO los pedidos demo (id que empieza con "demo")
const fs = require("fs");
const mysql = require("mysql2/promise");

for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
  if (!line || line.trim().startsWith("#")) continue;
  const i = line.indexOf("=");
  if (i > 0 && !(line.slice(0, i).trim() in process.env)) process.env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}

// Numeros al azar pero siempre iguales (mismo grafico cada vez que se carga).
let seed = 20261211;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);

// Pedidos por dia (promedio) de cada mes: sube y baja a proposito para que el grafico se vea.
const MONTHS = [
  { y: 2026, m: 6, base: 3.2 }, // Julio
  { y: 2026, m: 7, base: 4.6 }, // Agosto
  { y: 2026, m: 8, base: 3.9 }, // Septiembre
  { y: 2026, m: 9, base: 5.8 }, // Octubre
  { y: 2026, m: 10, base: 4.8, weeks: [1.0, 1.35, 0.75, 1.25] }, // Noviembre: semanas bien distintas
  { y: 2026, m: 11, base: 5.4, weeks: [1.0, 1.3, 1, 1] } // Diciembre (solo hasta ayer)
];
const WEEKDAY = [1.5, 0.6, 0.7, 0.9, 1.0, 1.6, 1.8]; // dom..sab
const NAMES = ["Ramón", "María", "Juan", "Lucía", "Diego", "Sofía", "Martín", "Valentina", "Pablo", "Camila", "", "", ""];
const PAYMENTS = ["efectivo", "efectivo", "efectivo", "tarjeta", "tarjeta", "transferencia"];

(async () => {
  const c = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  const [[user]] = await c.query("SELECT id FROM saas_cruji_users WHERE username = 'cruji'");
  const ws = user.id;
  const [del] = await c.query("DELETE FROM saas_cruji_orders WHERE workspace_id = ? AND id LIKE 'demo%'", [ws]);
  console.log("demo borrados:", del.affectedRows);
  if (!process.argv.includes("--clean")) {
    const [products] = await c.query("SELECT id, name, price, cost FROM saas_cruji_products WHERE workspace_id = ? ORDER BY name", [ws]);
    if (!products.length) throw new Error("No hay combos.");
    // Nunca desde el dia en que se abrio la caja actual (si no, se mezclan con los pedidos reales de hoy).
    const [[session]] = await c.query("SELECT opened_at FROM saas_cruji_register_sessions WHERE workspace_id = ? AND closed_at IS NULL ORDER BY id DESC LIMIT 1", [ws]);
    const opened = session ? new Date(session.opened_at) : new Date();
    const today = new Date(Date.UTC(opened.getUTCFullYear(), opened.getUTCMonth(), opened.getUTCDate()));
    let count = 0;
    for (const { y, m, base, weeks } of MONTHS) {
      const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      for (let d = 1; d <= days; d++) {
        const date = new Date(Date.UTC(y, m, d));
        if (date >= today) continue; // nunca hoy ni futuro (no pisar la caja real)
        const week = Math.min(4, Math.ceil(d / 7));
        const expected = base * WEEKDAY[date.getUTCDay()] * (weeks ? weeks[week - 1] : 1);
        const orders = Math.max(0, Math.round(expected + (rnd() - 0.5) * 2.2));
        for (let n = 1; n <= orders; n++) {
          const id = "demo" + y + String(m + 1).padStart(2, "0") + String(d).padStart(2, "0") + String(n).padStart(2, "0");
          const hour = 15 + Math.floor(rnd() * 8); // 12:00-20:00 hora de Montevideo = 15-23 UTC (mismo dia)
          const createdAt = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")} ${String(hour).padStart(2, "0")}:${String(Math.floor(rnd() * 60)).padStart(2, "0")}:00`;
          const delivery = rnd() < 0.45;
          const pays = PAYMENTS[Math.floor(rnd() * PAYMENTS.length)];
          const lineCount = rnd() < 0.3 ? 2 : 1;
          const lines = [];
          for (let k = 0; k < lineCount; k++) lines.push({ p: products[Math.floor(rnd() * products.length)], qty: rnd() < 0.2 ? 2 : 1 });
          const total = lines.reduce((s, l) => s + Number(l.p.price) * l.qty, 0);
          const cost = lines.reduce((s, l) => s + Number(l.p.cost) * l.qty, 0);
          const name = NAMES[Math.floor(rnd() * NAMES.length)];
          await c.query(
            `INSERT INTO saas_cruji_orders (id, number, channel, kind, status, note, client_name, phone, address, payment, total, cost, created_at, delivered_at, workspace_id)
             VALUES (?, ?, 'mostrador', ?, 'entregado', '', ?, '', ?, ?, ?, ?, ?, ?, ?)`,
            [id, n, delivery ? "delivery" : "retiro", name, delivery ? "Dirección de ejemplo" : "", pays, total, cost, createdAt, createdAt, ws]
          );
          for (let k = 0; k < lines.length; k++)
            await c.query(`INSERT INTO saas_cruji_order_items (order_id, position, product_id, name, base_name, price, qty) VALUES (?, ?, ?, ?, ?, ?, ?)`, [id, k, lines[k].p.id, lines[k].p.name, lines[k].p.name, lines[k].p.price, lines[k].qty]);
          count++;
        }
      }
    }
    console.log("pedidos demo cargados:", count);
  }
  await c.query("INSERT IGNORE INTO saas_cruji_meta (id, version, workspace_id) VALUES (?, 0, ?)", [ws + 100, ws]);
  await c.query("UPDATE saas_cruji_meta SET version = version + 1 WHERE workspace_id = ?", [ws]);
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
