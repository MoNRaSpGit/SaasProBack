import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { tenantTable } from "../market/market-schema";
import { dayRangeUtc } from "./movimientos.dateUtils";

// Logic Lab Market (19/12/2026, pedido explicito): un comercio = un cliente dentro de la tarjeta Market.
// Se ven las ventas del dia, los fiados, los cobros, los pagos de la caja, turnos y cambios, mas el
// resumen y lo que debe cada cliente de cuenta corriente. Los comercios de prueba (mkttest*) van en
// "Admin (nosotros)". SOLO LECTURA.
const CLIENT_LABELS: Record<string, string> = { mauro: "Mauro (Vigñoly)" };
const isTestTenant = (slug: string) => slug.startsWith("mkttest");

export type MarketTenant = { id: number; slug: string; name: string; label: string; test: boolean };
export type MarketStat = { label: string; value: number; money?: boolean; home?: boolean };
export type MarketAccount = { name: string; balance: number };
export type MarketEventRow = { t: string; label: string; detail: string; kind?: "credito" | "pago" };

const iso = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%s')`;
const money = (value: number | string) => "$ " + Math.round(Number(value)).toLocaleString("es-UY");

// Eventos del monitoreo que se muestran (los de ventas, fiados, cobros y turnos se arman de sus tablas).
const EVENT_LABELS: Record<string, string> = {
  login: "Ingreso",
  product_created: "Producto nuevo",
  price_changed: "Cambio de precio",
  name_changed: "Cambio de nombre",
  stock_changed: "Cambio de stock",
  client_created: "Cliente nuevo (cuenta corriente)",
  client_deleted: "Cliente borrado",
  points_client: "Cliente de puntos nuevo",
  payment_changed: "Cambió el medio de pago",
  sale_deleted: "Eliminó una venta",
  shifts_config: "Configuró los turnos"
};

export async function loadMarketTenants(db: DatabaseService): Promise<MarketTenant[]> {
  const rows = await db.query<(RowDataPacket & { id: number; slug: string; name: string })[]>(
    "SELECT id, slug, name FROM saas_market_tenants WHERE active = 1 ORDER BY id"
  );
  return rows.map((row) => ({ id: row.id, slug: row.slug, name: row.name, label: CLIENT_LABELS[row.slug] ?? row.name, test: isTestTenant(row.slug) }));
}

export async function marketEvents(db: DatabaseService, tenant: MarketTenant, dayLabel?: string): Promise<MarketEventRow[]> {
  const { start, end } = dayRangeUtc(dayLabel);
  const T = {
    sales: tenantTable(tenant.id, "sales"),
    items: tenantTable(tenant.id, "sale_items"),
    clients: tenantTable(tenant.id, "clients"),
    entries: tenantTable(tenant.id, "account_entries"),
    payments: tenantTable(tenant.id, "account_payments"),
    cash: tenantTable(tenant.id, "cash_payments"),
    sessions: tenantTable(tenant.id, "shift_sessions"),
    events: tenantTable(tenant.id, "events")
  };
  const range = [start, end];
  const [sales, items, payments, cash, sessions, events] = await Promise.all([
    db.query<(RowDataPacket & { id: number; t: string; total_amount: string; payment_method: string; user_name: string | null; client: string | null })[]>(
      `SELECT s.id, ${iso("s.created_at")} AS t, s.total_amount, s.payment_method, s.user_name, c.name AS client
       FROM ${T.sales} s LEFT JOIN ${T.entries} e ON e.sale_id = s.id LEFT JOIN ${T.clients} c ON c.id = e.client_id
       WHERE s.status = 'confirmed' AND s.created_at >= ? AND s.created_at < ?`,
      range
    ),
    db.query<(RowDataPacket & { sale_id: number; product_name: string; quantity: number })[]>(
      `SELECT i.sale_id, i.product_name, i.quantity FROM ${T.items} i JOIN ${T.sales} s ON s.id = i.sale_id
       WHERE s.status = 'confirmed' AND s.created_at >= ? AND s.created_at < ? ORDER BY i.id`,
      range
    ),
    db.query<(RowDataPacket & { t: string; amount: string; name: string })[]>(
      `SELECT ${iso("p.created_at")} AS t, p.amount, c.name FROM ${T.payments} p JOIN ${T.clients} c ON c.id = p.client_id
       WHERE p.voided_at IS NULL AND p.created_at >= ? AND p.created_at < ?`,
      range
    ),
    db.query<(RowDataPacket & { t: string; amount: string; description: string })[]>(
      `SELECT ${iso("created_at")} AS t, amount, description FROM ${T.cash} WHERE voided_at IS NULL AND created_at >= ? AND created_at < ?`,
      range
    ),
    db.query<(RowDataPacket & { shift_name: string; user_name: string; opening_cash: string; counted_cash: string | null; expected_cash: string | null; opened_t: string; closed_t: string | null })[]>(
      `SELECT shift_name, user_name, opening_cash, counted_cash, expected_cash, ${iso("opened_at")} AS opened_t, ${iso("closed_at")} AS closed_t
       FROM ${T.sessions} WHERE (opened_at >= ? AND opened_at < ?) OR (closed_at >= ? AND closed_at < ?)`,
      [...range, ...range]
    ),
    db.query<(RowDataPacket & { t: string; kind: string; summary: string; user_name: string | null })[]>(
      `SELECT ${iso("created_at")} AS t, kind, summary, user_name FROM ${T.events} WHERE created_at >= ? AND created_at < ?`,
      range
    )
  ]);

  const itemsBySale = new Map<number, string[]>();
  for (const item of items) {
    const list = itemsBySale.get(item.sale_id) ?? [];
    list.push(item.quantity > 1 ? `${item.quantity}x ${item.product_name}` : item.product_name);
    itemsBySale.set(item.sale_id, list);
  }
  const summarize = (saleId: number) => {
    const list = itemsBySale.get(saleId) ?? [];
    return list.length > 3 ? `${list.slice(0, 3).join(", ")} y ${list.length - 3} más` : list.join(", ");
  };

  const rows: MarketEventRow[] = [];
  for (const sale of sales) {
    if (sale.payment_method === "credito") {
      rows.push({ t: sale.t, label: "Fiado (cuenta corriente)", detail: [money(sale.total_amount), sale.client, summarize(sale.id)].filter(Boolean).join(" · "), kind: "credito" });
    } else {
      rows.push({ t: sale.t, label: sale.payment_method === "tarjeta" ? "Venta con POS" : "Venta en efectivo", detail: [money(sale.total_amount), summarize(sale.id), sale.user_name].filter(Boolean).join(" · ") });
    }
  }
  for (const payment of payments) rows.push({ t: payment.t, label: "Cobro de cuenta", detail: `${money(payment.amount)} · ${payment.name}`, kind: "pago" });
  for (const payment of cash) rows.push({ t: payment.t, label: "Pago de la caja", detail: `${money(payment.amount)} · ${payment.description}` });
  for (const session of sessions) {
    if (session.opened_t >= start.replace(" ", "T") && session.opened_t < end.replace(" ", "T")) {
      rows.push({ t: session.opened_t, label: "Abrió turno", detail: `${session.shift_name} · caja inicial ${money(session.opening_cash)}` });
    }
    if (session.closed_t && session.closed_t >= start.replace(" ", "T") && session.closed_t < end.replace(" ", "T")) {
      const difference = session.counted_cash !== null && session.expected_cash !== null ? Number(session.counted_cash) - Number(session.expected_cash) : null;
      const result = difference === null ? "" : difference === 0 ? "caja justa" : difference > 0 ? `sobran ${money(difference)}` : `faltan ${money(-difference)}`;
      rows.push({ t: session.closed_t, label: "Cerró turno", detail: [session.shift_name, result].filter(Boolean).join(" · ") });
    }
  }
  for (const event of events) {
    const label = EVENT_LABELS[event.kind];
    if (label) rows.push({ t: event.t, label, detail: [event.summary, event.user_name].filter(Boolean).join(" · ") });
  }
  return rows;
}

// Resumen del dia + deudas de cuenta corriente (saldo = boletas abiertas - pagos abiertos, en centesimos).
export async function marketNumbers(db: DatabaseService, tenant: MarketTenant, dayLabel?: string): Promise<{ stats: MarketStat[]; accounts: MarketAccount[] }> {
  const { start, end } = dayRangeUtc(dayLabel);
  const sales = tenantTable(tenant.id, "sales");
  const clients = tenantTable(tenant.id, "clients");
  const entries = tenantTable(tenant.id, "account_entries");
  const payments = tenantTable(tenant.id, "account_payments");
  const open = "closed_by_payment_id IS NULL AND voided_at IS NULL";
  const [byMethod, collected, debts, products] = await Promise.all([
    db.query<(RowDataPacket & { payment_method: string; n: number; total: string })[]>(
      `SELECT payment_method, COUNT(*) AS n, COALESCE(SUM(total_amount), 0) AS total FROM ${sales} WHERE status = 'confirmed' AND created_at >= ? AND created_at < ? GROUP BY payment_method`,
      [start, end]
    ),
    db.query<(RowDataPacket & { total: string })[]>(`SELECT COALESCE(SUM(amount), 0) AS total FROM ${payments} WHERE voided_at IS NULL AND created_at >= ? AND created_at < ?`, [start, end]),
    db.query<(RowDataPacket & { name: string; balance: string })[]>(
      `SELECT c.name,
              COALESCE((SELECT SUM(e.total) FROM ${entries} e WHERE e.client_id = c.id AND ${open}), 0)
            - COALESCE((SELECT SUM(p.amount) FROM ${payments} p WHERE p.client_id = c.id AND ${open}), 0) AS balance
       FROM ${clients} c WHERE c.deleted_at IS NULL HAVING balance > 0.004 ORDER BY balance DESC`
    ),
    db.query<(RowDataPacket & { n: number })[]>(`SELECT COUNT(*) AS n FROM ${tenantTable(tenant.id, "products")}`)
  ]);
  const total = (method: string) => Number(byMethod.find((row) => row.payment_method === method)?.total ?? 0);
  const count = byMethod.reduce((sum, row) => sum + Number(row.n), 0);
  const accounts = debts.map((row) => ({ name: row.name, balance: Math.round(Number(row.balance) * 100) / 100 }));
  return {
    stats: [
      { label: "ventas", value: count, home: true },
      { label: "vendido", value: total("efectivo") + total("tarjeta") + total("credito"), money: true, home: true },
      { label: "efectivo", value: total("efectivo"), money: true },
      { label: "POS", value: total("tarjeta"), money: true },
      { label: "fiado", value: total("credito"), money: true },
      { label: "cobrado", value: Number(collected[0]?.total ?? 0), money: true },
      { label: "le deben", value: accounts.reduce((sum, item) => sum + item.balance, 0), money: true },
      { label: "productos", value: Number(products[0]?.n ?? 0) }
    ],
    accounts
  };
}

export async function marketLastActivity(db: DatabaseService): Promise<string | null> {
  let last = "";
  for (const tenant of (await loadMarketTenants(db)).filter((item) => !item.test)) {
    const rows = await db.query<(RowDataPacket & { t: string | null })[]>(`SELECT ${iso("MAX(created_at)")} AS t FROM ${tenantTable(tenant.id, "sales")}`);
    if (rows[0]?.t && rows[0].t > last) last = rows[0].t;
  }
  return last ? `${last}Z` : null;
}
