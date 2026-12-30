import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { CloseShiftDto, CreateCashPaymentDto, OpenShiftDto, SaveShiftsDto } from "./dto/shifts.dto";
import { MarketEventsService } from "./market-events.service";
import { tenantTable } from "./market-schema";
import { buildDayRangeUtc, getBusinessDateLabel, getTodayDateLabel, lastDayCutUtc } from "./market.dateUtils";
import type { MarketCashBox, MarketCashPayment, MarketShift, MarketShiftClosure, MarketShiftReport, MarketShiftSession, MarketUser } from "./market.types";

type ShiftRow = RowDataPacket & { id: number; name: string; sort_order: number; active: number };
type SessionRow = RowDataPacket & {
  id: number;
  shift_id: number | null;
  shift_name: string;
  user_id: number;
  user_name: string;
  opening_cash: string | number;
  opened_at: string;
  closed_at: string | null;
  counted_cash: string | number | null;
  expected_cash: string | number | null;
};

const SESSION_COLUMNS = `id, shift_id, shift_name, user_id, user_name, opening_cash,
  DATE_FORMAT(opened_at, '%Y-%m-%dT%H:%i:%s') AS opened_at,
  DATE_FORMAT(closed_at, '%Y-%m-%dT%H:%i:%s') AS closed_at, counted_cash, expected_cash`;

const cents = (value: string | number) => Math.round(Number(value) * 100);

type CashPaymentRow = RowDataPacket & { id: number; description: string; amount: string | number; user_name: string | null; created_at: string };
const CASH_PAYMENT_COLUMNS = `id, description, amount, user_name, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s') AS created_at`;
function mapCashPayment(row: CashPaymentRow): MarketCashPayment {
  return { id: row.id, description: row.description, amount: Number(row.amount), userName: row.user_name, createdAt: `${row.created_at}Z` };
}

function mapSession(row: SessionRow): MarketShiftSession {
  const counted = row.counted_cash === null ? null : Number(row.counted_cash);
  const expected = row.expected_cash === null ? null : Number(row.expected_cash);
  return {
    id: row.id,
    shiftId: row.shift_id,
    shiftName: row.shift_name,
    userId: row.user_id,
    userName: row.user_name,
    openingCash: Number(row.opening_cash),
    openedAt: `${row.opened_at}Z`,
    closedAt: row.closed_at ? `${row.closed_at}Z` : null,
    countedCash: counted,
    expectedCash: expected,
    difference: counted !== null && expected !== null ? (cents(counted) - cents(expected)) / 100 : null
  };
}

// Turnos configurables por cliente + caja inicial + cierre de caja (18/12/2026).
// El operario elige su turno y declara la caja inicial al entrar; al cerrar cuenta el efectivo y
// se compara con lo esperado (caja inicial + ventas en efectivo + cobros de cuenta de ESE turno).
@Injectable()
export class MarketShiftsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly eventsService: MarketEventsService
  ) {}

  async listShifts(tenantId: number): Promise<MarketShift[]> {
    const rows = await this.databaseService.query<ShiftRow[]>(
      `SELECT id, name, sort_order, active FROM ${tenantTable(tenantId, "shifts")} WHERE active = 1 ORDER BY sort_order ASC, id ASC`
    );
    return rows.map((row) => ({ id: row.id, name: row.name, sortOrder: row.sort_order, active: true }));
  }

  // Configuracion (admin): la lista completa de turnos. Se conservan los ids de los que ya existen
  // (por nombre) para no perder el historial; los que no vienen quedan inactivos.
  async saveShifts(user: MarketUser, dto: SaveShiftsDto): Promise<MarketShift[]> {
    const table = tenantTable(user.tenantId, "shifts");
    const names = dto.shifts.map((shift) => shift.name.trim()).filter(Boolean);
    await this.databaseService.withTransaction(async (connection) => {
      await connection.execute(`UPDATE ${table} SET active = 0`);
      let order = 0;
      for (const name of names) {
        const [existing] = await connection.execute<ShiftRow[]>(`SELECT id FROM ${table} WHERE name = ? LIMIT 1`, [name]);
        if (existing[0]) {
          await connection.execute(`UPDATE ${table} SET active = 1, sort_order = ? WHERE id = ?`, [order, existing[0].id]);
        } else {
          await connection.execute(`INSERT INTO ${table} (name, sort_order) VALUES (?, ?)`, [name, order]);
        }
        order += 1;
      }
    });
    await this.eventsService.log(user, "shifts_config", `Turnos configurados: ${names.join(", ") || "ninguno"}`);
    return this.listShifts(user.tenantId);
  }

  // Cierre automatico (20/12/2026): un turno abierto antes del ultimo corte de las 4:00 se cierra solo,
  // con la hora del corte y SIN conteo (nadie conto la plata). Se hace al consultar, no con un reloj.
  private async closeStaleSessions(tenantId: number): Promise<void> {
    const table = tenantTable(tenantId, "shift_sessions");
    const cut = lastDayCutUtc();
    const stale = await this.databaseService.query<SessionRow[]>(`SELECT ${SESSION_COLUMNS} FROM ${table} WHERE closed_at IS NULL AND opened_at < ?`, [cut]);
    for (const row of stale) {
      const session = mapSession(row);
      const expected = (await this.expectedCashCents(tenantId, session)) / 100;
      const result = await this.databaseService.execute<ResultSetHeader>(
        `UPDATE ${table} SET closed_at = ?, expected_cash = ?, note = ? WHERE id = ? AND closed_at IS NULL`,
        [cut, expected, "Cierre automático de las 4:00", session.id]
      );
      if (result.affectedRows) {
        await this.databaseService.execute(`INSERT INTO ${tenantTable(tenantId, "events")} (kind, summary, user_name) VALUES ('shift_close', ?, 'Sistema')`, [
          `Cierre automático de ${session.shiftName}: esperado $${expected} (sin conteo)`
        ]);
      }
    }
  }

  // Que dia se muestra como "hoy" (20/12/2026). Corta a las 4:00: despues de medianoche se sigue viendo
  // el dia anterior, salvo que ya hayan cerrado la caja pasada la medianoche (ahi empieza el dia nuevo).
  async currentDayLabel(tenantId: number): Promise<string> {
    await this.closeStaleSessions(tenantId);
    const calendar = getTodayDateLabel();
    const business = getBusinessDateLabel();
    if (calendar === business) return business;
    const table = tenantTable(tenantId, "shift_sessions");
    const open = await this.databaseService.query<RowDataPacket[]>(`SELECT 1 FROM ${table} WHERE closed_at IS NULL LIMIT 1`);
    if (open.length) return business;
    const [year, month, day] = calendar.split("-").map(Number);
    const midnightUtc = new Date(Date.UTC(year, month - 1, day, 3, 0, 0)).toISOString().slice(0, 19).replace("T", " ");
    const closedToday = await this.databaseService.query<RowDataPacket[]>(`SELECT 1 FROM ${table} WHERE closed_at >= ? LIMIT 1`, [midnightUtc]);
    return closedToday.length ? calendar : business;
  }

  async getCurrentSession(user: MarketUser): Promise<MarketShiftSession | null> {
    await this.closeStaleSessions(user.tenantId);
    const rows = await this.databaseService.query<SessionRow[]>(
      `SELECT ${SESSION_COLUMNS} FROM ${tenantTable(user.tenantId, "shift_sessions")} WHERE user_id = ? AND closed_at IS NULL ORDER BY id DESC LIMIT 1`,
      [user.userId]
    );
    return rows[0] ? mapSession(rows[0]) : null;
  }

  // Para vender: id del turno abierto del usuario. Si el cliente usa turnos y un operario no abrio
  // el suyo, no puede vender (la caja no cerraria). El administrador puede vender sin turno.
  async sessionIdForSale(user: MarketUser): Promise<number | null> {
    if (!user.features.includes("shifts")) return null;
    const current = await this.getCurrentSession(user);
    if (current) return current.id;
    if (user.role === "admin") return null;
    const shifts = await this.listShifts(user.tenantId);
    if (shifts.length) throw new ConflictException("Abrí tu turno antes de vender.");
    return null;
  }

  async openShift(user: MarketUser, dto: OpenShiftDto): Promise<MarketShiftSession> {
    if (await this.getCurrentSession(user)) {
      throw new ConflictException("Ya tenés un turno abierto.");
    }
    const shifts = await this.listShifts(user.tenantId);
    const shift = shifts.find((item) => item.id === dto.shiftId);
    if (!shift) throw new NotFoundException("Turno no encontrado.");

    const userName = user.fullName || user.username;
    const result = await this.databaseService.execute<ResultSetHeader>(
      `INSERT INTO ${tenantTable(user.tenantId, "shift_sessions")} (shift_id, shift_name, user_id, user_name, opening_cash) VALUES (?, ?, ?, ?, ?)`,
      [shift.id, shift.name, user.userId, userName, dto.openingCash]
    );
    await this.eventsService.log(user, "shift_open", `Abrió ${shift.name} con caja inicial de $${dto.openingCash}`);
    return this.getSession(user.tenantId, Number(result.insertId));
  }

  async closeShift(user: MarketUser, dto: CloseShiftDto): Promise<MarketShiftSession> {
    const current = await this.getCurrentSession(user);
    if (!current) throw new ConflictException("No tenés un turno abierto.");

    const expected = (await this.expectedCashCents(user.tenantId, current)) / 100;
    await this.databaseService.execute(
      `UPDATE ${tenantTable(user.tenantId, "shift_sessions")} SET closed_at = NOW(), counted_cash = ?, expected_cash = ?, note = ? WHERE id = ?`,
      [dto.countedCash, expected, dto.note?.trim() || null, current.id]
    );
    this.eventsService.clearLiveCart(user);
    const closed = await this.getSession(user.tenantId, current.id);
    const diff = closed.difference ?? 0;
    const diffText = diff === 0 ? "caja justa" : diff > 0 ? `sobran $${diff}` : `faltan $${Math.abs(diff)}`;
    await this.eventsService.log(user, "shift_close", `Cerró ${current.shiftName}: contó $${dto.countedCash}, esperado $${expected} (${diffText})`);
    return closed;
  }

  // Ticket de cierre de caja (19/12/2026): todo lo que paso en UN turno. El administrador ve
  // cualquier turno; el operario solo los suyos. No lleva ganancia.
  async sessionReport(user: MarketUser, sessionId: number): Promise<MarketShiftReport> {
    const session = await this.getSession(user.tenantId, sessionId);
    if (user.role !== "admin" && session.userId !== user.userId) throw new NotFoundException("Turno no encontrado.");
    const table = (name: Parameters<typeof tenantTable>[1]) => tenantTable(user.tenantId, name);

    const sales = await this.databaseService.query<(RowDataPacket & { payment_method: string; total: string; count: number })[]>(
      `SELECT payment_method, COALESCE(SUM(total_amount), 0) AS total, COUNT(*) AS count FROM ${table("sales")}
       WHERE shift_session_id = ? AND status = 'confirmed' GROUP BY payment_method`,
      [sessionId]
    );
    const byMethod = (method: string) => {
      const row = sales.find((item) => item.payment_method === method);
      return { total: Number(row?.total ?? 0), count: Number(row?.count ?? 0) };
    };
    const cashPayments = await this.databaseService.query<CashPaymentRow[]>(
      `SELECT ${CASH_PAYMENT_COLUMNS} FROM ${table("cash_payments")} WHERE shift_session_id = ? AND voided_at IS NULL ORDER BY created_at ASC, id ASC`,
      [sessionId]
    );
    // Lo fiado en el turno: boletas cuya venta es de este turno.
    const credits = await this.databaseService.query<(RowDataPacket & { name: string; total: string })[]>(
      `SELECT c.name, e.total FROM ${table("account_entries")} e
       JOIN ${table("sales")} s ON s.id = e.sale_id
       JOIN ${table("clients")} c ON c.id = e.client_id
       WHERE s.shift_session_id = ? AND s.status = 'confirmed' AND e.voided_at IS NULL ORDER BY e.id ASC`,
      [sessionId]
    );
    const collected = await this.databaseService.query<(RowDataPacket & { name: string; amount: string })[]>(
      `SELECT c.name, p.amount FROM ${table("account_payments")} p
       JOIN ${table("clients")} c ON c.id = p.client_id
       WHERE p.shift_session_id = ? AND p.voided_at IS NULL ORDER BY p.id ASC`,
      [sessionId]
    );
    // Lo que deben HOY todos los clientes (cuentas abiertas), no solo lo de este turno.
    const open = "closed_by_payment_id IS NULL AND voided_at IS NULL";
    const owed = await this.databaseService.query<(RowDataPacket & { charged: string; paid: string })[]>(
      `SELECT (SELECT COALESCE(SUM(total), 0) FROM ${table("account_entries")} WHERE ${open}) AS charged,
              (SELECT COALESCE(SUM(amount), 0) FROM ${table("account_payments")} WHERE ${open}) AS paid`
    );

    const totals = await this.sessionTotals(user.tenantId, sessionId);
    const liveExpected = (cents(session.openingCash) + totals.cash + totals.payments - totals.cashOut) / 100;
    const expected = session.expectedCash ?? liveExpected;
    const noteRows = await this.databaseService.query<(RowDataPacket & { note: string | null })[]>(
      `SELECT note FROM ${table("shift_sessions")} WHERE id = ?`,
      [sessionId]
    );

    return {
      session,
      note: noteRows[0]?.note ?? null,
      expectedCash: expected,
      cash: byMethod("efectivo"),
      card: byMethod("tarjeta"),
      credit: byMethod("credito"),
      cashPayments: cashPayments.map(mapCashPayment),
      cashPaymentsTotal: totals.cashOut / 100,
      credits: credits.map((row) => ({ clientName: row.name, amount: Number(row.total) })),
      accountPayments: collected.map((row) => ({ clientName: row.name, amount: Number(row.amount) })),
      accountPaymentsTotal: totals.payments / 100,
      totalOwed: (cents(owed[0]?.charged ?? 0) - cents(owed[0]?.paid ?? 0)) / 100
    };
  }

  // Cierre de caja (admin): turnos del dia con su resumen. Sin `date` es hoy (Montevideo).
  async listSessionsForDay(tenantId: number, dateLabel?: string) {
    const date = dateLabel || (await this.currentDayLabel(tenantId));
    const { startIso, endIso } = buildDayRangeUtc(date);
    const rows = await this.databaseService.query<SessionRow[]>(
      `SELECT ${SESSION_COLUMNS} FROM ${tenantTable(tenantId, "shift_sessions")} WHERE opened_at >= ? AND opened_at < ? ORDER BY opened_at ASC`,
      [startIso, endIso]
    );
    const sessions: (MarketShiftSession & { cashSales: number; cardSales: number; creditSales: number; accountPayments: number; cashPayments: number; liveExpected: number })[] = [];
    for (const row of rows) {
      const session = mapSession(row);
      const totals = await this.sessionTotals(tenantId, session.id);
      sessions.push({
        ...session,
        cashSales: totals.cash / 100,
        cardSales: totals.card / 100,
        creditSales: totals.credit / 100,
        accountPayments: totals.payments / 100,
        cashPayments: totals.cashOut / 100,
        liveExpected: (cents(session.openingCash) + totals.cash + totals.payments - totals.cashOut) / 100
      });
    }
    return { date, sessions };
  }

  // Cajas para el Panel de control (18/12/2026): por turno, caja inicial + ventas en efectivo + cobros de
  // cuenta = lo que deberia haber en la caja. El administrador ve todos los turnos del dia; el operario
  // solo el suyo (el abierto). Sin turnos configurados no hay cajas.
  async panelBoxes(user: MarketUser): Promise<MarketCashBox[]> {
    if (!user.features.includes("shifts")) return [];
    let sessions: MarketShiftSession[];
    if (user.role === "admin") {
      sessions = (await this.listSessionsForDay(user.tenantId)).sessions;
    } else {
      const current = await this.getCurrentSession(user);
      sessions = current ? [current] : [];
    }
    const boxes: MarketCashBox[] = [];
    for (const session of sessions) {
      const totals = await this.sessionTotals(user.tenantId, session.id);
      boxes.push({
        sessionId: session.id,
        shiftName: session.shiftName,
        userName: session.userName,
        isOpen: session.closedAt === null,
        openedAt: session.openedAt,
        closedAt: session.closedAt,
        openingCash: session.openingCash,
        cashSales: totals.cash / 100,
        cardSales: totals.card / 100,
        creditSales: totals.credit / 100,
        accountPayments: totals.payments / 100,
        cashPayments: totals.cashOut / 100,
        expectedCash: (cents(session.openingCash) + totals.cash + totals.payments - totals.cashOut) / 100
      });
    }
    return boxes;
  }

  // Cierres de caja del dia para los Movimientos del Panel (30/12/2026). El administrador ve todos; el
  // operario, los suyos (mismo criterio que el ticket).
  async listClosures(user: MarketUser, dateLabel?: string): Promise<MarketShiftClosure[]> {
    if (!user.features.includes("shifts")) return [];
    const date = dateLabel || (await this.currentDayLabel(user.tenantId));
    const { startIso, endIso } = buildDayRangeUtc(date);
    const own = user.role === "admin" ? "" : " AND user_id = ?";
    const rows = await this.databaseService.query<SessionRow[]>(
      `SELECT ${SESSION_COLUMNS} FROM ${tenantTable(user.tenantId, "shift_sessions")} WHERE closed_at >= ? AND closed_at < ?${own} ORDER BY closed_at DESC, id DESC`,
      own ? [startIso, endIso, user.userId] : [startIso, endIso]
    );
    return rows.map(mapSession).map((session) => ({
      sessionId: session.id,
      shiftName: session.shiftName,
      userName: session.userName,
      closedAt: session.closedAt as string,
      expectedCash: session.expectedCash ?? 0,
      countedCash: session.countedCash,
      difference: session.difference
    }));
  }

  private async getSession(tenantId: number, sessionId: number): Promise<MarketShiftSession> {
    const rows = await this.databaseService.query<SessionRow[]>(
      `SELECT ${SESSION_COLUMNS} FROM ${tenantTable(tenantId, "shift_sessions")} WHERE id = ? LIMIT 1`,
      [sessionId]
    );
    if (!rows[0]) throw new NotFoundException("Turno no encontrado.");
    return mapSession(rows[0]);
  }

  private async sessionTotals(tenantId: number, sessionId: number) {
    const sales = await this.databaseService.query<(RowDataPacket & { payment_method: string; total: string })[]>(
      `SELECT payment_method, COALESCE(SUM(total_amount), 0) AS total FROM ${tenantTable(tenantId, "sales")}
       WHERE shift_session_id = ? AND status = 'confirmed' GROUP BY payment_method`,
      [sessionId]
    );
    const payments = await this.databaseService.query<(RowDataPacket & { total: string })[]>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM ${tenantTable(tenantId, "account_payments")} WHERE shift_session_id = ? AND voided_at IS NULL`,
      [sessionId]
    );
    const cashOut = await this.databaseService.query<(RowDataPacket & { total: string })[]>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM ${tenantTable(tenantId, "cash_payments")} WHERE shift_session_id = ? AND voided_at IS NULL`,
      [sessionId]
    );
    const byMethod = (method: string) => cents(sales.find((row) => row.payment_method === method)?.total ?? 0);
    return {
      cash: byMethod("efectivo"),
      card: byMethod("tarjeta"),
      credit: byMethod("credito"),
      payments: cents(payments[0]?.total ?? 0),
      cashOut: cents(cashOut[0]?.total ?? 0)
    };
  }

  // Esperado en caja = caja inicial + ventas en efectivo + cobros de cuenta corriente (en efectivo)
  // - pagos que salieron de la caja (pestana Pagos, 18/12/2026).
  private async expectedCashCents(tenantId: number, session: MarketShiftSession): Promise<number> {
    const totals = await this.sessionTotals(tenantId, session.id);
    return cents(session.openingCash) + totals.cash + totals.payments - totals.cashOut;
  }

  // Si se corrige o elimina una venta de un turno YA cerrado, se rehace lo esperado de ese cierre.
  async refreshExpectedCash(tenantId: number, sessionId: number): Promise<void> {
    if (!sessionId) return;
    const session = await this.getSession(tenantId, sessionId);
    if (!session.closedAt) return;
    const expected = (await this.expectedCashCents(tenantId, session)) / 100;
    await this.databaseService.execute(`UPDATE ${tenantTable(tenantId, "shift_sessions")} SET expected_cash = ? WHERE id = ?`, [expected, sessionId]);
  }

  // ---- Pagos que salen de la caja (18/12/2026) ----
  // Se anotan en el turno de quien paga; si no tiene turno abierto (ej: el administrador), en el turno
  // abierto mas reciente del comercio, asi se descuenta de la caja que esta funcionando.
  async createCashPayment(user: MarketUser, dto: CreateCashPaymentDto): Promise<MarketCashPayment> {
    const table = tenantTable(user.tenantId, "cash_payments");
    const description = dto.description.trim();
    if (!description) throw new ConflictException("Poné qué se pagó.");
    const existing = await this.databaseService.query<(RowDataPacket & { id: number })[]>(`SELECT id FROM ${table} WHERE request_id = ? LIMIT 1`, [dto.requestId]);
    if (existing[0]) return this.getCashPayment(user.tenantId, existing[0].id);
    let sessionId: number | null = null;
    if (user.features.includes("shifts")) {
      const own = await this.getCurrentSession(user);
      if (own) sessionId = own.id;
      else {
        await this.closeStaleSessions(user.tenantId);
        const open = await this.databaseService.query<(RowDataPacket & { id: number })[]>(
          `SELECT id FROM ${tenantTable(user.tenantId, "shift_sessions")} WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1`
        );
        sessionId = open[0]?.id ?? null;
      }
    }
    const result = await this.databaseService.execute<ResultSetHeader>(
      `INSERT INTO ${table} (description, amount, request_id, shift_session_id, user_name) VALUES (?, ?, ?, ?, ?)`,
      [description, dto.amount, dto.requestId, sessionId, user.fullName || user.username]
    );
    await this.eventsService.log(user, "cash_payment", `Pago: ${description} $${dto.amount}`);
    return this.getCashPayment(user.tenantId, Number(result.insertId));
  }

  // Pagos del dia (Montevideo), los mas nuevos primero. Sin `date` es hoy.
  async listCashPayments(tenantId: number, dateLabel?: string): Promise<MarketCashPayment[]> {
    const date = dateLabel || (await this.currentDayLabel(tenantId));
    const { startIso, endIso } = buildDayRangeUtc(date);
    const rows = await this.databaseService.query<CashPaymentRow[]>(
      `SELECT ${CASH_PAYMENT_COLUMNS} FROM ${tenantTable(tenantId, "cash_payments")} WHERE voided_at IS NULL AND created_at >= ? AND created_at < ? ORDER BY created_at DESC, id DESC`,
      [startIso, endIso]
    );
    return rows.map(mapCashPayment);
  }

  private async getCashPayment(tenantId: number, id: number): Promise<MarketCashPayment> {
    const rows = await this.databaseService.query<CashPaymentRow[]>(
      `SELECT ${CASH_PAYMENT_COLUMNS} FROM ${tenantTable(tenantId, "cash_payments")} WHERE id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw new NotFoundException("Pago no encontrado.");
    return mapCashPayment(rows[0]);
  }
}
