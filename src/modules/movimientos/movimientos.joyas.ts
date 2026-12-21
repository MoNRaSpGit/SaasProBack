import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { dayRangeUtc } from "./movimientos.dateUtils";

// Logic Lab Joyas (21/12/2026, pedido explicito: "ver si ingresó, qué hizo y todo lo demás, solo para ver
// si la usaron"). SOLO LECTURA. Ventas, entregas, borrados y vendedores nuevos se arman de sus tablas;
// los ingresos y ediciones salen de saas_joyas_events. Lo que carga el seed de la demo no cuenta
// (ventas "demo-N", entregas de created_by 'demo' y las 8 vendedoras de ejemplo).
const DEMO_SELLERS = ["camila", "lucia", "martina", "sofia", "valentina", "agustina", "florencia", "micaela"];
const DEMO_LIST = DEMO_SELLERS.map((name) => `'${name}'`).join(", ");

export type JoyasEventRow = { t: string; label: string; detail: string; kind?: "credito" | "pago" | "accion" };
export type JoyasStat = { label: string; value: number; money?: boolean; home?: boolean };

const iso = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%s')`;
const money = (value: number | string) => "$ " + Math.round(Number(value)).toLocaleString("es-UY");

export async function joyasEvents(db: DatabaseService, dayLabel?: string): Promise<JoyasEventRow[]> {
  const { start, end } = dayRangeUtc(dayLabel);
  const range = [start, end];
  const [sales, cancelledSales, deliveries, cancelledDeliveries, sellers, events] = await Promise.all([
    db.query<(RowDataPacket & { t: string; total: string; seller: string; item: string | null })[]>(
      `SELECT ${iso("s.created_at")} AS t, s.total, u.name AS seller,
              (SELECT i.name FROM saas_joyas_sale_items i WHERE i.sale_id = s.id ORDER BY i.id LIMIT 1) AS item
       FROM saas_joyas_sales s JOIN saas_joyas_users u ON u.id = s.seller_id
       WHERE s.request_id NOT LIKE 'demo-%' AND s.created_at >= ? AND s.created_at < ?`,
      range
    ),
    db.query<(RowDataPacket & { t: string; total: string; seller: string })[]>(
      `SELECT ${iso("s.cancelled_at")} AS t, s.total, u.name AS seller
       FROM saas_joyas_sales s JOIN saas_joyas_users u ON u.id = s.seller_id
       WHERE s.request_id NOT LIKE 'demo-%' AND s.cancelled_at >= ? AND s.cancelled_at < ?`,
      range
    ),
    db.query<(RowDataPacket & { t: string; amount: string; seller: string; note: string | null })[]>(
      `SELECT ${iso("d.created_at")} AS t, d.amount, u.name AS seller, d.note
       FROM saas_joyas_deliveries d JOIN saas_joyas_users u ON u.id = d.seller_id
       WHERE d.created_by <> 'demo' AND d.created_at >= ? AND d.created_at < ?`,
      range
    ),
    db.query<(RowDataPacket & { t: string; amount: string; seller: string })[]>(
      `SELECT ${iso("d.cancelled_at")} AS t, d.amount, u.name AS seller
       FROM saas_joyas_deliveries d JOIN saas_joyas_users u ON u.id = d.seller_id
       WHERE d.created_by <> 'demo' AND d.cancelled_at >= ? AND d.cancelled_at < ?`,
      range
    ),
    db.query<(RowDataPacket & { t: string; name: string; commission_pct: string })[]>(
      `SELECT ${iso("created_at")} AS t, name, commission_pct FROM saas_joyas_users
       WHERE role = 'vendedor' AND username NOT IN (${DEMO_LIST}) AND created_at >= ? AND created_at < ?`,
      range
    ),
    db.query<(RowDataPacket & { t: string; kind: string; summary: string; user_name: string })[]>(
      `SELECT ${iso("created_at")} AS t, kind, summary, user_name FROM saas_joyas_events WHERE created_at >= ? AND created_at < ?`,
      range
    )
  ]);

  const rows: JoyasEventRow[] = [];
  for (const sale of sales) rows.push({ t: sale.t, label: "Anotó una venta", detail: [money(sale.total), sale.seller, sale.item && sale.item !== "Venta" ? sale.item : ""].filter(Boolean).join(" · ") });
  for (const sale of cancelledSales) rows.push({ t: sale.t, label: "Borró una venta", detail: `${money(sale.total)} · ${sale.seller}`, kind: "accion" });
  for (const delivery of deliveries) rows.push({ t: delivery.t, label: "Le dio joyas a un vendedor", detail: [money(delivery.amount), delivery.seller, delivery.note].filter(Boolean).join(" · "), kind: "pago" });
  for (const delivery of cancelledDeliveries) rows.push({ t: delivery.t, label: "Borró una entrega de joyas", detail: `${money(delivery.amount)} · ${delivery.seller}`, kind: "accion" });
  for (const seller of sellers) rows.push({ t: seller.t, label: "Agregó un vendedor", detail: `${seller.name} · comisión ${Number(seller.commission_pct)}%` });
  for (const event of events) {
    if (event.kind === "login") rows.push({ t: event.t, label: "Ingresó", detail: event.user_name });
    else if (event.kind === "ledger_in") rows.push({ t: event.t, label: "Mis gastos: anotó una entrada", detail: event.summary });
    else if (event.kind === "ledger_out") rows.push({ t: event.t, label: "Mis gastos: anotó una salida", detail: event.summary });
    else if (event.kind === "ledger_deleted") rows.push({ t: event.t, label: "Mis gastos: borró un movimiento", detail: "", kind: "accion" });
    else if (event.kind === "seller_updated") rows.push({ t: event.t, label: "Editó un vendedor", detail: event.summary, kind: "accion" });
  }
  return rows;
}

// Numeros del dia para la portada de la tarjeta.
export async function joyasNumbers(db: DatabaseService, dayLabel?: string): Promise<JoyasStat[]> {
  const { start, end } = dayRangeUtc(dayLabel);
  const [sales, given, logins] = await Promise.all([
    db.query<(RowDataPacket & { n: number; total: string })[]>(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM saas_joyas_sales
       WHERE status = 'confirmed' AND request_id NOT LIKE 'demo-%' AND created_at >= ? AND created_at < ?`,
      [start, end]
    ),
    db.query<(RowDataPacket & { total: string })[]>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM saas_joyas_deliveries WHERE cancelled_at IS NULL AND created_by <> 'demo' AND created_at >= ? AND created_at < ?`,
      [start, end]
    ),
    db.query<(RowDataPacket & { n: number })[]>(`SELECT COUNT(*) AS n FROM saas_joyas_events WHERE kind = 'login' AND created_at >= ? AND created_at < ?`, [start, end])
  ]);
  return [
    { label: "ingresos", value: Number(logins[0]?.n ?? 0), home: true },
    { label: "ventas", value: Number(sales[0]?.n ?? 0), home: true },
    { label: "vendido", value: Number(sales[0]?.total ?? 0), money: true },
    { label: "joyas entregadas", value: Number(given[0]?.total ?? 0), money: true }
  ];
}

export async function joyasLastActivity(db: DatabaseService): Promise<string | null> {
  const greatest = `GREATEST(
    COALESCE((SELECT MAX(created_at) FROM saas_joyas_events), '2000-01-01'),
    COALESCE((SELECT MAX(created_at) FROM saas_joyas_sales WHERE request_id NOT LIKE 'demo-%'), '2000-01-01'),
    COALESCE((SELECT MAX(created_at) FROM saas_joyas_deliveries WHERE created_by <> 'demo'), '2000-01-01')
  )`;
  const rows = await db.query<(RowDataPacket & { t: string | null })[]>(`SELECT ${iso(greatest)} AS t`);
  const last = rows[0]?.t;
  return last && last > "2000-01-02" ? `${last}Z` : null;
}
