import { CanActivate, ExecutionContext, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";

// "Mis ventas" (09/12/2026, pedido explicito): pantalla de SOLO LECTURA de Piloto
// para la duena. Sin usuario ni clave: se entra con un link que lleva una llave
// larga y al azar (en la base solo queda su hash). Dia = calendario Montevideo
// (UTC-3), igual que el panel de Piloto.
const OFFSET_HOURS = 3;
const MAX_RANGE_DAYS = 62;

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

export function isDayLabel(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function todayLabel(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Montevideo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function utcRange(fromDay: string, toDay: string) {
  const [fy, fm, fd] = fromDay.split("-").map(Number);
  const [ty, tm, td] = toDay.split("-").map(Number);
  const fmt = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ");
  return {
    start: fmt(new Date(Date.UTC(fy, fm - 1, fd, OFFSET_HOURS, 0, 0))),
    end: fmt(new Date(Date.UTC(ty, tm - 1, td + 1, OFFSET_HOURS, 0, 0)))
  };
}

function addDays(label: string, days: number): string {
  const [y, m, d] = label.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export type VistaMovement =
  | {
      type: "sale";
      id: number;
      number: number;
      time: string;
      method: "credito" | "contado";
      total: number;
      clientName: string | null;
      items: { name: string; quantity: number; unitPrice: number; lineTotal: number }[];
    }
  | { type: "payment"; id: number; time: string; amount: number; clientName: string };

export type VistaDay = {
  date: string;
  salesCount: number;
  creditCount: number;
  cashCount: number;
  totalAmount: number;
  creditAmount: number;
  cashAmount: number;
  paymentsAmount: number;
  movements: VistaMovement[];
};

export type VistaRangeDay = { date: string; total: number; count: number; creditCount: number; cashCount: number };

@Injectable()
export class PilotoVistaGuard implements CanActivate {
  constructor(private readonly databaseService: DatabaseService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const match = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.authorization ?? "");
    if (match) {
      const rows = await this.databaseService.query<(RowDataPacket & { token_hash: string })[]>(
        "SELECT token_hash FROM saas_piloto_vista_access WHERE id = 1"
      );
      const stored = rows[0]?.token_hash;
      if (stored) {
        const a = Buffer.from(sha(match[1]), "hex");
        const b = Buffer.from(stored, "hex");
        if (a.length === b.length && timingSafeEqual(a, b)) return true;
      }
    }
    throw new UnauthorizedException("Link no valido.");
  }
}

@Injectable()
export class PilotoVistaService {
  private readonly logger = new Logger(PilotoVistaService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  // Cada vez que aprieta "Entrar" queda una linea en la auditoria de Piloto
  // (se ve en Movimientos > Piloto). Nunca rompe la entrada si falla.
  async recordEntry(): Promise<void> {
    try {
      const occurredAt = new Date().toISOString().slice(0, 19).replace("T", " ");
      await this.databaseService.execute(
        `INSERT INTO saas_piloto_audit_log (occurred_at, action, entity_type, entity_label) VALUES (?, 'vista_entro', 'vista', ?)`,
        [occurredAt, "Pantalla de solo lectura"]
      );
    } catch (error) {
      this.logger.error(`No se pudo registrar la entrada: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async getDay(dateLabel?: string): Promise<VistaDay> {
    const date = dateLabel || todayLabel();
    const { start, end } = utcRange(date, date);

    const sales = await this.databaseService.query<
      (RowDataPacket & { id: number; total_amount: string; payment_method: string; time: string; client_name: string | null })[]
    >(
      `SELECT s.id, s.total_amount, s.payment_method, DATE_FORMAT(DATE_SUB(s.created_at, INTERVAL ${OFFSET_HOURS} HOUR), '%H:%i') AS time,
              (SELECT c.name FROM saas_piloto_account_entries e JOIN saas_piloto_clients c ON c.id = e.client_id
                WHERE e.sale_id = s.id ORDER BY e.id DESC LIMIT 1) AS client_name
         FROM saas_piloto_sales s
        WHERE s.status = 'confirmed' AND s.created_at >= ? AND s.created_at < ?
        ORDER BY s.created_at ASC, s.id ASC`,
      [start, end]
    );

    const itemsBySale = new Map<number, { name: string; quantity: number; unitPrice: number; lineTotal: number }[]>();
    if (sales.length) {
      const ids = sales.map((sale) => Number(sale.id));
      const items = await this.databaseService.query<
        (RowDataPacket & { sale_id: number; product_name: string; quantity: number; unit_price: string; line_total: string })[]
      >(
        `SELECT sale_id, product_name, quantity, unit_price, line_total FROM saas_piloto_sale_items WHERE sale_id IN (${ids.map(() => "?").join(",")}) ORDER BY id ASC`,
        ids
      );
      for (const item of items) {
        const list = itemsBySale.get(Number(item.sale_id)) ?? [];
        list.push({
          name: item.product_name,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unit_price),
          lineTotal: Number(item.line_total)
        });
        itemsBySale.set(Number(item.sale_id), list);
      }
    }

    const payments = await this.databaseService.query<
      (RowDataPacket & { id: number; amount: string; time: string; name: string })[]
    >(
      `SELECT p.id, p.amount, DATE_FORMAT(DATE_SUB(p.created_at, INTERVAL ${OFFSET_HOURS} HOUR), '%H:%i') AS time, c.name
         FROM saas_piloto_account_payments p JOIN saas_piloto_clients c ON c.id = p.client_id
        WHERE p.voided_at IS NULL AND p.created_at >= ? AND p.created_at < ?
        ORDER BY p.created_at ASC, p.id ASC`,
      [start, end]
    );

    let creditCount = 0;
    let cashCount = 0;
    let creditAmount = 0;
    let cashAmount = 0;
    const movements: VistaMovement[] = sales.map((sale, index) => {
      const total = Number(sale.total_amount) || 0;
      const isCredit = sale.payment_method === "credito";
      if (isCredit) {
        creditCount += 1;
        creditAmount += total;
      } else {
        cashCount += 1;
        cashAmount += total;
      }
      return {
        type: "sale" as const,
        id: Number(sale.id),
        number: index + 1,
        time: sale.time,
        method: isCredit ? ("credito" as const) : ("contado" as const),
        total,
        clientName: isCredit ? sale.client_name : null,
        items: itemsBySale.get(Number(sale.id)) ?? []
      };
    });
    let paymentsAmount = 0;
    for (const payment of payments) {
      const amount = Number(payment.amount) || 0;
      paymentsAmount += amount;
      movements.push({ type: "payment", id: Number(payment.id), time: payment.time, amount, clientName: payment.name });
    }
    // Lo ultimo primero.
    movements.sort((a, b) => (a.time === b.time ? b.id - a.id : b.time.localeCompare(a.time)));

    return {
      date,
      salesCount: sales.length,
      creditCount,
      cashCount,
      totalAmount: creditAmount + cashAmount,
      creditAmount,
      cashAmount,
      paymentsAmount,
      movements
    };
  }

  async getRange(from: string, to: string): Promise<{ days: VistaRangeDay[] }> {
    const { start, end } = utcRange(from, to);
    const rows = await this.databaseService.query<
      (RowDataPacket & { d: string; n: number; credit_n: number; total: string })[]
    >(
      `SELECT DATE_FORMAT(DATE_SUB(created_at, INTERVAL ${OFFSET_HOURS} HOUR), '%Y-%m-%d') AS d,
              COUNT(*) AS n, SUM(payment_method = 'credito') AS credit_n, COALESCE(SUM(total_amount), 0) AS total
         FROM saas_piloto_sales
        WHERE status = 'confirmed' AND created_at >= ? AND created_at < ?
        GROUP BY d`,
      [start, end]
    );
    const byDay = new Map(rows.map((row) => [row.d, row]));
    const days: VistaRangeDay[] = [];
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const row = byDay.get(day);
      const count = row ? Number(row.n) : 0;
      const creditCount = row ? Number(row.credit_n) || 0 : 0;
      days.push({ date: day, total: row ? Number(row.total) || 0 : 0, count, creditCount, cashCount: count - creditCount });
    }
    return { days };
  }

  maxRangeDays() {
    return MAX_RANGE_DAYS;
  }
}
