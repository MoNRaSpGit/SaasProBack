// Datos de EJEMPLO para la demo de Logic Lab Joyas (21/12/2026): la duena, 8 vendedores, productos,
// ~2 meses de ventas y gastos. Todo inventado. Las claves NO se guardan en el repo: van por linea de comandos.
//
//   node scripts/seed-joyas-demo.js <usuario-duena> <clave-duena> <clave-vendedores> [--reset]
//
// Sin --reset no toca nada si ya hay ventas. Con --reset BORRA todas las tablas de Joyas (solo las
// saas_joyas_*) y vuelve a cargar. Cuando la clienta diga que si: correr scripts/reset-joyas-demo.js
// (deja solo la duena) y cargar sus datos reales.
const fs = require("fs");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");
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

// Generador con semilla: la demo sale igual cada vez que se carga.
let seed = 20261221;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const round2 = (value) => Math.round(value * 100) / 100;

const SELLERS = [
  { name: "Camila Rodríguez", username: "camila", weight: 1.6, pct: 10 },
  { name: "Lucía Fernández", username: "lucia", weight: 1.35, pct: 10 },
  { name: "Martina Silva", username: "martina", weight: 1.15, pct: 10 },
  { name: "Sofía Pereira", username: "sofia", weight: 1.0, pct: 8 },
  { name: "Valentina Gómez", username: "valentina", weight: 0.85, pct: 8 },
  { name: "Agustina Díaz", username: "agustina", weight: 0.7, pct: 8 },
  { name: "Florencia Cabrera", username: "florencia", weight: 0.55, pct: 8 },
  { name: "Micaela Suárez", username: "micaela", weight: 0.35, pct: 5 }
];

// [nombre, categoria, precio, costo]
const PRODUCTS = [
  ["Anillo solitario plata 925", "Anillos", 3200, 1400],
  ["Anillo oro 18k liso", "Anillos", 9800, 6200],
  ["Alianza oro 18k", "Anillos", 12500, 8300],
  ["Anillo circón", "Anillos", 2400, 950],
  ["Collar corazón plata", "Collares", 2900, 1200],
  ["Cadena oro 18k 45 cm", "Collares", 14500, 9800],
  ["Collar perlas cultivadas", "Collares", 5600, 2900],
  ["Gargantilla acero dorado", "Collares", 1500, 520],
  ["Aros argolla oro 18k", "Aros", 6900, 4400],
  ["Aros perla plata", "Aros", 2100, 820],
  ["Aros circón plata", "Aros", 1800, 700],
  ["Aros acero quirúrgico", "Aros", 900, 280],
  ["Pulsera eslabones plata", "Pulseras", 3900, 1700],
  ["Pulsera oro 18k", "Pulseras", 11800, 7700],
  ["Pulsera acero dorada", "Pulseras", 1300, 430],
  ["Pulsera charms plata", "Pulseras", 4500, 2100],
  ["Reloj dama acero", "Relojes", 6900, 3700],
  ["Reloj caballero cuero", "Relojes", 7900, 4100],
  ["Reloj deportivo", "Relojes", 5200, 2600],
  ["Dije cruz oro 18k", "Dijes", 4800, 3000],
  ["Dije infinito plata", "Dijes", 1600, 640],
  ["Estuche de regalo", "Otros", 350, 90],
  ["Limpiador de joyas", "Otros", 480, 150]
];
const CUSTOMERS = ["Andrea", "Gabriela", "Natalia", "Romina", "Carolina", "Daniel", "Federico", "Marcela", "Silvana", "Paola", "Leticia", "Hugo"];

const TABLES = ["saas_joyas_ledger", "saas_joyas_events", "saas_joyas_deliveries", "saas_joyas_sale_items", "saas_joyas_sales", "saas_joyas_expenses", "saas_joyas_products", "saas_joyas_sessions", "saas_joyas_users"];

async function main() {
  loadEnvFile();
  const [, , ownerUser, ownerPass, sellersPass, flag] = process.argv;
  if (!ownerUser || !ownerPass || !sellersPass) {
    console.error("Uso: node scripts/seed-joyas-demo.js <usuario-duena> <clave-duena> <clave-vendedores> [--reset]");
    process.exit(1);
  }
  const conn = await mysql.createConnection({ uri: process.env.DATABASE_URL });
  try {
    const [[{ n }]] = await conn.query("SELECT COUNT(*) AS n FROM saas_joyas_sales");
    if (n > 0 && flag !== "--reset") {
      console.log(`Ya hay ${n} ventas: no se toca nada (usar --reset para borrar y recargar).`);
      return;
    }
    if (flag === "--reset") {
      await conn.query("SET FOREIGN_KEY_CHECKS = 0");
      for (const table of TABLES) await conn.query(`DELETE FROM ${table}`);
      await conn.query("SET FOREIGN_KEY_CHECKS = 1");
    }

    const hashFor = async (password) => bcrypt.hash(password.trim().toLowerCase(), 10);
    await conn.query("INSERT INTO saas_joyas_users (username, password_hash, name, role) VALUES (?, ?, 'Dueña', 'admin')", [ownerUser.trim().toLowerCase(), await hashFor(ownerPass)]);
    const sellersHash = await hashFor(sellersPass);
    const sellerIds = [];
    for (const seller of SELLERS) {
      const goal = Math.round((120000 * seller.weight) / 5000) * 5000;
      const [result] = await conn.query("INSERT INTO saas_joyas_users (username, password_hash, name, role, commission_pct, goal_amount) VALUES (?, ?, ?, 'vendedor', ?, ?)", [
        seller.username,
        sellersHash,
        seller.name,
        seller.pct,
        goal
      ]);
      sellerIds.push(result.insertId);
    }
    await conn.query("UPDATE saas_joyas_settings SET shop_name = 'Joyas', month_goal = 850000, default_commission_pct = 10, default_margin_pct = 50 WHERE id = 1");

    const productIds = [];
    for (const [name, category, price, cost] of PRODUCTS) {
      const stock = rand() < 0.1 ? 0 : 1 + Math.floor(rand() * 11);
      const [result] = await conn.query("INSERT INTO saas_joyas_products (name, category, price, cost, stock) VALUES (?, ?, ?, ?, ?)", [name, category, price, cost, stock]);
      productIds.push(result.insertId);
    }

    // Hoy (Montevideo = UTC-3) y los 70 dias anteriores.
    const nowUtc = Date.now();
    const todayLocal = new Date(nowUtc - 3 * 3600 * 1000).toISOString().slice(0, 10);
    // Reparto parejo segun el peso de cada vendedora (con un poco de azar): asi el ranking sale creible.
    const sold = SELLERS.map(() => 0);
    const weightedSeller = () => {
      let best = 0;
      let bestScore = -1;
      SELLERS.forEach((seller, i) => {
        const score = (seller.weight / (sold[i] + 1)) * (0.75 + rand() * 0.5);
        if (score > bestScore) {
          bestScore = score;
          best = i;
        }
      });
      sold[best] += 1;
      return best;
    };
    // Los productos baratos se venden mas seguido.
    const weightedProduct = () => {
      for (;;) {
        const index = Math.floor(rand() * PRODUCTS.length);
        if (rand() < Math.min(1, 3500 / PRODUCTS[index][2] + 0.15)) return index;
      }
    };
    const fmt = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

    let saleCount = 0;
    for (let back = 70; back >= 0; back -= 1) {
      const dayStartUtc = Date.parse(`${todayLocal}T00:00:00Z`) - back * 86400000 + 3 * 3600 * 1000; // 00:00 Montevideo
      const weekday = new Date(dayStartUtc - 3 * 3600 * 1000).getUTCDay(); // 0 = domingo
      const base = weekday === 0 ? 1.2 : weekday === 6 ? 7.5 : weekday === 5 ? 6 : 4.6;
      const growth = 1 + (70 - back) * 0.004; // el negocio viene creciendo un poco
      const count = Math.max(0, Math.round(base * growth * (0.6 + rand() * 0.8)));
      for (let k = 0; k < count; k += 1) {
        // Entre las 10:00 y las 20:00; hoy, solo hasta la hora actual.
        let at = dayStartUtc + (10 + rand() * 10) * 3600 * 1000;
        if (back === 0 && at > nowUtc - 10 * 60 * 1000) at = nowUtc - Math.floor(rand() * 6 * 3600 * 1000);
        if (back === 0 && at < dayStartUtc + 10 * 3600 * 1000) continue;
        const sellerIndex = weightedSeller();
        const seller = SELLERS[sellerIndex];
        const lines = [];
        const itemCount = rand() < 0.7 ? 1 : rand() < 0.8 ? 2 : 3;
        for (let i = 0; i < itemCount; i += 1) {
          const index = weightedProduct();
          const [name, , price, cost] = PRODUCTS[index];
          const discount = rand() < 0.2 ? 0.9 : 1;
          const quantity = price < 1000 && rand() < 0.3 ? 2 : 1;
          const unitPrice = Math.round((price * discount) / 10) * 10;
          lines.push({ productId: productIds[index], name, quantity, unitPrice, unitCost: cost, lineTotal: unitPrice * quantity });
        }
        const total = lines.reduce((sum, line) => sum + line.lineTotal, 0);
        const costTotal = lines.reduce((sum, line) => sum + line.unitCost * line.quantity, 0);
        const roll = rand();
        const method = roll < 0.45 ? "efectivo" : roll < 0.85 ? "tarjeta" : "transferencia";
        saleCount += 1;
        const [result] = await conn.query(
          `INSERT INTO saas_joyas_sales (seller_id, total, cost_total, commission_pct, commission_amount, payment_method, customer_name, request_id, created_by_user_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [sellerIds[sellerIndex], total, costTotal, seller.pct, round2((total * seller.pct) / 100), method, rand() < 0.3 ? pick(CUSTOMERS) : null, `demo-${saleCount}`, sellerIds[sellerIndex], fmt(at)]
        );
        for (const line of lines) {
          await conn.query("INSERT INTO saas_joyas_sale_items (sale_id, product_id, name, quantity, unit_price, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)", [
            result.insertId,
            line.productId,
            line.name,
            line.quantity,
            line.unitPrice,
            line.unitCost,
            line.lineTotal
          ]);
        }
      }
    }

    // Joyas entregadas: lo vendido hasta hoy mas lo que cada una todavia tiene en mano, en 3 entregas.
    for (let i = 0; i < sellerIds.length; i += 1) {
      const [[row]] = await conn.query("SELECT COALESCE(SUM(total), 0) AS sold FROM saas_joyas_sales WHERE seller_id = ?", [sellerIds[i]]);
      const total = Math.ceil((Number(row.sold) + 15000 + Math.floor(rand() * 8) * 5000) / 1000) * 1000;
      const parts = [0.4, 0.35, 0.25];
      const daysAgo = [68, 38, 9];
      for (let p = 0; p < parts.length; p += 1) {
        const at = new Date(nowUtc - daysAgo[p] * 86400000 - Math.floor(rand() * 6) * 3600000);
        await conn.query("INSERT INTO saas_joyas_deliveries (seller_id, amount, note, created_by, created_at) VALUES (?, ?, ?, ?, ?)", [
          sellerIds[i],
          Math.round(total * parts[p]),
          p === 0 ? "Primer surtido" : null,
          "demo",
          fmt(at)
        ]);
      }
    }

    const ledgerCount = await seedLedgerDemo(conn, rand, nowUtc);

    // Gastos del mes pasado y de este mes (solo hasta hoy).
    const month = todayLocal.slice(0, 7);
    const prev = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1)).toISOString().slice(0, 7);
    const expenses = [
      ["Alquiler del local", "Alquiler", 28000, 5],
      ["Sueldos fijos", "Sueldos", 42000, 1],
      ["Luz y agua", "Servicios", 3400, 12],
      ["Publicidad en Instagram", "Publicidad", 4500, 10],
      ["Artículos de limpieza", "Otros", 1800, 15]
    ];
    for (const label of [prev, month]) {
      for (const [description, category, amount, day] of expenses) {
        const date = `${label}-${String(day).padStart(2, "0")}`;
        if (date > todayLocal) continue;
        await conn.query("INSERT INTO saas_joyas_expenses (description, category, amount, spent_on, created_by) VALUES (?, ?, ?, ?, 'Dueña')", [description, category, amount, date]);
      }
    }
    console.log(`Listo: duena "${ownerUser}", ${SELLERS.length} vendedores, ${PRODUCTS.length} productos, ${saleCount} ventas de ejemplo y ${ledgerCount} movimientos de Mis gastos.`);
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
