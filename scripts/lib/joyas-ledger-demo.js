// Datos de EJEMPLO de "Mis gastos" de Joyas (request_id demo-led-N: Movimientos no los cuenta).
// Lo usan seed-joyas-demo.js y seed-joyas-ledger-demo.js.
async function seedLedgerDemo(conn, rand, nowUtc) {
  // "Mis gastos" (contabilidad personal de la duena): ferias con sus gastos, pedidos a proveedores y otros.
  let ledgerCount = 0;
  const ledger = async (kind, date, amount, category, detail, supplier, event) => {
    ledgerCount += 1;
    await conn.query("INSERT INTO saas_joyas_ledger (kind, amount, category, detail, supplier, event, spent_on, request_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [
      kind,
      amount,
      category,
      detail || null,
      supplier || null,
      event || null,
      date,
      `demo-led-${ledgerCount}`
    ]);
  };
  const dayBack = (n) => new Date(nowUtc - 3 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);
  const fairNames = ["Feria nocturna", "Feria del puerto", "Feria de domingo"];
  const suppliers = ["Casa Marcela", "Bijou Sur", "Plata 925 Uruguay"];
  let fairNumber = 0;
  for (let back = 0; back <= 66; back += 1) {
    const date = dayBack(back);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 6 || (weekday === 0 && rand() < 0.5)) {
      const name = fairNames[fairNumber % fairNames.length];
      fairNumber += 1;
      const label = `${name} ${date.slice(8)}/${date.slice(5, 7)}`;
      await ledger("in", date, 6000 + Math.floor(rand() * 13) * 1000, "Feria", "Ventas de la feria", null, label);
      await ledger("out", date, 2000 + Math.floor(rand() * 4) * 500, "Puesto", null, null, label);
      await ledger("out", date, 2500 + Math.floor(rand() * 4) * 500, "Sueldos", "Las muchachas", null, label);
      await ledger("out", date, 400 + Math.floor(rand() * 5) * 100, "Comida", "Empanadas", null, label);
    }
    if (back % 9 === 3) await ledger("out", date, 3000 + Math.floor(rand() * 7) * 1000, "Pedidos", "Pedido de mercadería", suppliers[(back / 9 | 0) % suppliers.length]);
    if (back % 21 === 5) await ledger("out", date, 900 + Math.floor(rand() * 4) * 300, "Packaging", "Bolsitas y cajas", "Casa Marcela");
    if (back % 30 === 12) await ledger("out", date, 700, "Papelería", "Tarjetas y etiquetas");
    if (back === 11) await ledger("out", date, 10000, "Auto", "Mecánico");
    if (back % 13 === 6) await ledger("out", date, 60, "Otros", "Un agua");
    if (back % 17 === 8) await ledger("in", date, 2000 + Math.floor(rand() * 5) * 500, "Venta", "Venta por encargo");
  }
  return ledgerCount;
}

module.exports = { seedLedgerDemo };
