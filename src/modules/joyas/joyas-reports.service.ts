import { Injectable } from "@nestjs/common";
import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { addDays, daysBetween, JoyasPeriod, periodRange, startUtc, todayLabel } from "./joyas.dateUtils";
import { JoyasService } from "./joyas.service";
import type { JoyasRankingRow, JoyasUser } from "./joyas.types";

const money = (value: number) => Math.round(value * 100) / 100;

type Agg = RowDataPacket & { n: number; total: string; cost: string; commission: string };

// Resumenes: lo de la duena (ventas, ganancia, ranking, metas) y lo del vendedor (lo suyo y su lugar).
@Injectable()
export class JoyasReportsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly joyasService: JoyasService
  ) {}

  private async aggregate(from: string, to: string, sellerId?: number) {
    const rows = await this.databaseService.query<Agg[]>(
      `SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(cost_total), 0) AS cost, COALESCE(SUM(commission_amount), 0) AS commission
       FROM saas_joyas_sales WHERE status = 'confirmed' AND created_at >= ? AND created_at < ? ${sellerId ? "AND seller_id = ?" : ""}`,
      sellerId ? [startUtc(from), startUtc(to), sellerId] : [startUtc(from), startUtc(to)]
    );
    return { count: Number(rows[0].n), total: Number(rows[0].total), cost: Number(rows[0].cost), commission: Number(rows[0].commission) };
  }

  // Todos los vendedores (activos, o que vendieron en el periodo) de mayor a menor venta.
  async ranking(period: JoyasPeriod, ref?: string): Promise<JoyasRankingRow[]> {
    const range = periodRange(period, ref);
    const rows = await this.databaseService.query<(RowDataPacket & { id: number; name: string; active: number; total: string; n: number; commission: string })[]>(
      `SELECT u.id, u.name, u.active, COALESCE(SUM(s.total), 0) AS total, COUNT(s.id) AS n, COALESCE(SUM(s.commission_amount), 0) AS commission
       FROM saas_joyas_users u
       LEFT JOIN saas_joyas_sales s ON s.seller_id = u.id AND s.status = 'confirmed' AND s.created_at >= ? AND s.created_at < ?
       WHERE u.role = 'vendedor' GROUP BY u.id HAVING u.active = 1 OR n > 0 ORDER BY total DESC, n DESC, u.name ASC`,
      [startUtc(range.from), startUtc(range.to)]
    );
    const all = rows.reduce((sum, row) => sum + Number(row.total), 0);
    return rows.map((row) => ({
      sellerId: row.id,
      name: row.name,
      active: !!row.active,
      total: Number(row.total),
      count: Number(row.n),
      commission: Number(row.commission),
      share: all > 0 ? Number(row.total) / all : 0
    }));
  }

  // Meta del mes y "a este ritmo": solo en periodo mes.
  private goal(range: ReturnType<typeof periodRange>, total: number, target: number | null) {
    if (range.period !== "month" || !target) return null;
    const today = todayLabel();
    const monthDays = daysBetween(range.from, range.to);
    const current = today >= range.from && today < range.to;
    const elapsed = current ? daysBetween(range.from, today) + 1 : monthDays;
    return { target, progress: total / target, projected: current ? money((total / elapsed) * monthDays) : null, daysLeft: current ? monthDays - elapsed : 0 };
  }

  async adminSummary(period: JoyasPeriod, ref?: string) {
    const range = periodRange(period, ref);
    const [now, before, settings, ranking] = await Promise.all([
      this.aggregate(range.from, range.to),
      this.aggregate(range.prevFrom, range.prevTo),
      this.joyasService.getSettings(),
      this.ranking(period, ref)
    ]);
    const [methods, series, top, expenses] = await Promise.all([
      this.databaseService.query<(RowDataPacket & { payment_method: string; n: number; total: string })[]>(
        `SELECT payment_method, COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM saas_joyas_sales
         WHERE status = 'confirmed' AND created_at >= ? AND created_at < ? GROUP BY payment_method`,
        [startUtc(range.from), startUtc(range.to)]
      ),
      this.databaseService.query<(RowDataPacket & { d: string; total: string; n: number })[]>(
        `SELECT DATE_FORMAT(DATE_SUB(created_at, INTERVAL 3 HOUR), '%Y-%m-%d') AS d, COALESCE(SUM(total), 0) AS total, COUNT(*) AS n FROM saas_joyas_sales
         WHERE status = 'confirmed' AND created_at >= ? AND created_at < ? GROUP BY d`,
        [startUtc(range.from), startUtc(range.to)]
      ),
      this.databaseService.query<(RowDataPacket & { name: string; qty: string; total: string })[]>(
        `SELECT i.name, SUM(i.quantity) AS qty, SUM(i.line_total) AS total FROM saas_joyas_sale_items i JOIN saas_joyas_sales s ON s.id = i.sale_id
         WHERE s.status = 'confirmed' AND s.created_at >= ? AND s.created_at < ? GROUP BY i.name ORDER BY total DESC LIMIT 5`,
        [startUtc(range.from), startUtc(range.to)]
      ),
      this.databaseService.query<(RowDataPacket & { total: string })[]>(
        `SELECT COALESCE(SUM(amount), 0) AS total FROM saas_joyas_expenses WHERE deleted_at IS NULL AND spent_on >= ? AND spent_on < ?`,
        [range.from, range.to]
      )
    ]);

    const byDay = new Map(series.map((row) => [row.d, { total: Number(row.total), count: Number(row.n) }]));
    const days: { date: string; total: number; count: number }[] = [];
    if (period !== "day") for (let day = range.from; day < range.to; day = addDays(day, 1)) days.push({ date: day, total: byDay.get(day)?.total ?? 0, count: byDay.get(day)?.count ?? 0 });

    const expensesTotal = Number(expenses[0].total);
    const grossProfit = money(now.total - now.cost);
    return {
      period,
      from: range.from,
      to: addDays(range.to, -1),
      shopName: settings.shopName,
      total: now.total,
      count: now.count,
      averageTicket: now.count ? money(now.total / now.count) : 0,
      previousTotal: before.total,
      grossProfit,
      commissions: now.commission,
      expenses: expensesTotal,
      netProfit: money(grossProfit - now.commission - expensesTotal),
      byMethod: methods.map((row) => ({ method: row.payment_method, count: Number(row.n), total: Number(row.total) })),
      days,
      topProducts: top.map((row) => ({ name: row.name, quantity: Number(row.qty), total: Number(row.total) })),
      ranking,
      goal: this.goal(range, now.total, settings.monthGoal)
    };
  }

  // Vendedor: sus numeros y su lugar. De los demas solo sabe cuanto le falta para el de arriba.
  async sellerSummary(user: JoyasUser, period: JoyasPeriod, ref?: string) {
    const range = periodRange(period, ref);
    const [mine, ranking, settings, profile] = await Promise.all([
      this.aggregate(range.from, range.to, user.userId),
      this.ranking(period, ref),
      this.joyasService.getSettings(),
      this.databaseService.query<(RowDataPacket & { goal_amount: string | null; commission_pct: string })[]>(`SELECT goal_amount, commission_pct FROM saas_joyas_users WHERE id = ?`, [user.userId])
    ]);
    const position = ranking.findIndex((row) => row.sellerId === user.userId);
    const above = position > 0 ? ranking[position - 1] : null;
    const goalAmount = profile[0]?.goal_amount === null || profile[0]?.goal_amount === undefined ? null : Number(profile[0].goal_amount);
    return {
      period,
      from: range.from,
      to: addDays(range.to, -1),
      shopName: settings.shopName,
      total: mine.total,
      count: mine.count,
      commission: mine.commission,
      commissionPct: Number(profile[0]?.commission_pct ?? 0),
      position: position >= 0 ? position + 1 : null,
      sellers: ranking.length,
      gapToNext: above ? money(above.total - mine.total) : null,
      goal: this.goal(range, mine.total, goalAmount)
    };
  }
}
