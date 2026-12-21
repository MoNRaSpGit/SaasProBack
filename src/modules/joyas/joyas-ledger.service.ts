import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { CreateLedgerDto } from "./dto/joyas.dto";
import { isValidLabel, periodRange, todayLabel } from "./joyas.dateUtils";

const money = (value: number) => Math.round(value * 100) / 100;

export type LedgerItem = { id: number; kind: "in" | "out"; amount: number; category: string; detail: string | null; supplier: string | null; event: string | null; date: string };
export type LedgerMonth = {
  month: string;
  items: LedgerItem[];
  totalIn: number;
  totalOut: number;
  prevOut: number;
  byCategory: { category: string; total: number; count: number }[];
  bySupplier: { supplier: string; total: number; count: number }[];
  events: { name: string; date: string; totalIn: number; totalOut: number }[];
  options: { suppliers: string[]; events: { name: string; date: string }[]; categories: { kind: "in" | "out"; category: string }[] };
};

type Row = RowDataPacket & { id: number; kind: "in" | "out"; amount: string; category: string; detail: string | null; supplier: string | null; event: string | null; day: string };

// "Mis gastos" (contabilidad personal de la duena): entradas y salidas, con categoria, proveedor
// (de donde compra) y feria (para saber cuanto dejo cada una). Todo se calcula aca para que la app
// solo muestre.
@Injectable()
export class JoyasLedgerService {
  constructor(private readonly databaseService: DatabaseService) {}

  async month(monthLabel?: string): Promise<LedgerMonth> {
    const month = monthLabel && /^\d{4}-\d{2}$/.test(monthLabel) && isValidLabel(`${monthLabel}-01`) ? monthLabel : todayLabel().slice(0, 7);
    const range = periodRange("month", `${month}-01`);
    const rows = await this.databaseService.query<Row[]>(
      `SELECT id, kind, amount, category, detail, supplier, event, DATE_FORMAT(spent_on, '%Y-%m-%d') AS day
       FROM saas_joyas_ledger WHERE deleted_at IS NULL AND spent_on >= ? AND spent_on < ? ORDER BY spent_on DESC, id DESC LIMIT 1000`,
      [range.from, range.to]
    );
    const items: LedgerItem[] = rows.map((row) => ({ id: row.id, kind: row.kind, amount: Number(row.amount), category: row.category, detail: row.detail, supplier: row.supplier, event: row.event, date: row.day }));

    const prev = await this.databaseService.query<(RowDataPacket & { total: string | null })[]>(
      `SELECT SUM(amount) AS total FROM saas_joyas_ledger WHERE deleted_at IS NULL AND kind = 'out' AND spent_on >= ? AND spent_on < ?`,
      [range.prevFrom, range.prevTo]
    );

    const byCategory = new Map<string, { total: number; count: number }>();
    const bySupplier = new Map<string, { total: number; count: number }>();
    const events = new Map<string, { date: string; totalIn: number; totalOut: number }>();
    let totalIn = 0;
    let totalOut = 0;
    for (const item of items) {
      if (item.kind === "in") totalIn += item.amount;
      else {
        totalOut += item.amount;
        const category = byCategory.get(item.category) ?? { total: 0, count: 0 };
        category.total += item.amount;
        category.count += 1;
        byCategory.set(item.category, category);
        if (item.supplier) {
          const supplier = bySupplier.get(item.supplier) ?? { total: 0, count: 0 };
          supplier.total += item.amount;
          supplier.count += 1;
          bySupplier.set(item.supplier, supplier);
        }
      }
      if (item.event) {
        const event = events.get(item.event) ?? { date: item.date, totalIn: 0, totalOut: 0 };
        if (item.kind === "in") event.totalIn += item.amount;
        else event.totalOut += item.amount;
        if (item.date > event.date) event.date = item.date;
        events.set(item.event, event);
      }
    }

    // Para los botones de la app: lo que ya uso (asi no tiene que volver a escribirlo).
    const [suppliers, recentEvents, categories] = await Promise.all([
      this.databaseService.query<(RowDataPacket & { supplier: string })[]>(
        `SELECT supplier FROM saas_joyas_ledger WHERE deleted_at IS NULL AND supplier IS NOT NULL GROUP BY supplier ORDER BY MAX(id) DESC LIMIT 30`
      ),
      this.databaseService.query<(RowDataPacket & { event: string; day: string })[]>(
        `SELECT event, DATE_FORMAT(MAX(spent_on), '%Y-%m-%d') AS day FROM saas_joyas_ledger WHERE deleted_at IS NULL AND event IS NOT NULL GROUP BY event ORDER BY MAX(spent_on) DESC, MAX(id) DESC LIMIT 12`
      ),
      this.databaseService.query<(RowDataPacket & { kind: "in" | "out"; category: string })[]>(
        `SELECT kind, category FROM saas_joyas_ledger WHERE deleted_at IS NULL GROUP BY kind, category ORDER BY MAX(id) DESC LIMIT 60`
      )
    ]);

    return {
      month,
      items,
      totalIn: money(totalIn),
      totalOut: money(totalOut),
      prevOut: money(Number(prev[0]?.total ?? 0)),
      byCategory: [...byCategory.entries()].map(([category, value]) => ({ category, total: money(value.total), count: value.count })).sort((a, b) => b.total - a.total),
      bySupplier: [...bySupplier.entries()].map(([supplier, value]) => ({ supplier, total: money(value.total), count: value.count })).sort((a, b) => b.total - a.total),
      events: [...events.entries()]
        .map(([name, value]) => ({ name, date: value.date, totalIn: money(value.totalIn), totalOut: money(value.totalOut) }))
        .sort((a, b) => (a.date < b.date ? 1 : -1)),
      options: { suppliers: suppliers.map((row) => row.supplier), events: recentEvents.map((row) => ({ name: row.event, date: row.day })), categories: categories.map((row) => ({ kind: row.kind, category: row.category })) }
    };
  }

  async create(dto: CreateLedgerDto): Promise<void> {
    if (dto.date && !isValidLabel(dto.date)) throw new BadRequestException("Fecha inválida.");
    const clean = (value?: string) => value?.trim() || null;
    // requestId unico: si el celu reintenta el mismo pedido no se anota dos veces.
    await this.databaseService.execute(
      `INSERT IGNORE INTO saas_joyas_ledger (kind, amount, category, detail, supplier, event, spent_on, request_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [dto.kind, dto.amount, dto.category.trim(), clean(dto.detail), dto.kind === "out" ? clean(dto.supplier) : null, clean(dto.event), dto.date ?? todayLabel(), dto.requestId]
    );
  }

  async remove(id: number): Promise<void> {
    const result = await this.databaseService.execute<ResultSetHeader>(`UPDATE saas_joyas_ledger SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL`, [id]);
    if (!result.affectedRows) throw new NotFoundException("Movimiento no encontrado.");
  }
}
