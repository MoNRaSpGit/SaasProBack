import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { hash } from "bcryptjs";
import { randomBytes } from "node:crypto";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { CreateDeliveryDto, CreateExpenseDto, CreateProductDto, CreateSaleDto, CreateSellerDto, UpdateProductDto, UpdateSellerDto, UpdateSettingsDto } from "./dto/joyas.dto";
import { addDays, isValidLabel, JoyasPeriod, periodRange, startUtc, todayLabel } from "./joyas.dateUtils";
import type { JoyasDelivery, JoyasPaymentMethod, JoyasProduct, JoyasSale, JoyasSaleItem, JoyasSellerStats, JoyasSettings, JoyasUser } from "./joyas.types";

const money = (value: number) => Math.round(value * 100) / 100;

type SaleRow = RowDataPacket & {
  id: number;
  seller_id: number;
  seller_name: string;
  total: string;
  cost_total: string;
  commission_amount: string;
  payment_method: JoyasPaymentMethod;
  customer_name: string | null;
  note: string | null;
  created_at: string;
};
type ProductRow = RowDataPacket & { id: number; name: string; category: string; price: string; cost: string; stock: number; active: number };
type SettingsRow = RowDataPacket & { shop_name: string; month_goal: string | null; default_commission_pct: string; default_margin_pct: string };

const SALE_SELECT = `SELECT s.id, s.seller_id, u.name AS seller_name, s.total, s.cost_total, s.commission_amount, s.payment_method, s.customer_name, s.note,
  DATE_FORMAT(s.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
  FROM saas_joyas_sales s JOIN saas_joyas_users u ON u.id = s.seller_id`;

// Catalogo, ventas, vendedores, gastos y ajustes de Joyas. Quien puede que se decide en el controlador
// (admin = la duena); aca ademas el vendedor nunca recibe costos ni ganancia.
@Injectable()
export class JoyasService {
  constructor(private readonly databaseService: DatabaseService) {}

  // ---- Ajustes ----

  async getSettings(): Promise<JoyasSettings> {
    const rows = await this.databaseService.query<SettingsRow[]>(`SELECT shop_name, month_goal, default_commission_pct, default_margin_pct FROM saas_joyas_settings WHERE id = 1`);
    const row = rows[0];
    return {
      shopName: row?.shop_name ?? "Joyas",
      monthGoal: row?.month_goal === null || row?.month_goal === undefined ? null : Number(row.month_goal),
      defaultCommissionPct: Number(row?.default_commission_pct ?? 10),
      defaultMarginPct: Number(row?.default_margin_pct ?? 50)
    };
  }

  async updateSettings(dto: UpdateSettingsDto): Promise<JoyasSettings> {
    const current = await this.getSettings();
    const goal = dto.monthGoal === undefined ? current.monthGoal : dto.monthGoal === 0 ? null : dto.monthGoal;
    await this.databaseService.execute(`UPDATE saas_joyas_settings SET shop_name = ?, month_goal = ?, default_commission_pct = ?, default_margin_pct = ? WHERE id = 1`, [
      dto.shopName?.trim() || current.shopName,
      goal,
      dto.defaultCommissionPct ?? current.defaultCommissionPct,
      dto.defaultMarginPct ?? current.defaultMarginPct
    ]);
    return this.getSettings();
  }

  // ---- Productos (el vendedor los ve SIN costo) ----

  async listProducts(user: JoyasUser, search?: string): Promise<JoyasProduct[]> {
    const admin = user.role === "admin";
    const text = search?.trim();
    const rows = await this.databaseService.query<ProductRow[]>(
      `SELECT id, name, category, price, cost, stock, active FROM saas_joyas_products
       WHERE ${admin ? "1 = 1" : "active = 1"} ${text ? "AND (name LIKE ? OR category LIKE ?)" : ""}
       ORDER BY active DESC, category ASC, name ASC LIMIT 400`,
      text ? [`%${text}%`, `%${text}%`] : []
    );
    return rows.map((row) => mapProduct(row, admin));
  }

  async createProduct(dto: CreateProductDto): Promise<JoyasProduct> {
    const result = await this.databaseService.execute<ResultSetHeader>(`INSERT INTO saas_joyas_products (name, category, price, cost, stock) VALUES (?, ?, ?, ?, ?)`, [
      dto.name.trim(),
      dto.category.trim(),
      dto.price,
      dto.cost,
      dto.stock
    ]);
    return this.getProduct(result.insertId);
  }

  async updateProduct(id: number, dto: UpdateProductDto): Promise<JoyasProduct> {
    const current = await this.getProduct(id);
    await this.databaseService.execute(`UPDATE saas_joyas_products SET name = ?, category = ?, price = ?, cost = ?, stock = ?, active = ? WHERE id = ?`, [
      dto.name?.trim() || current.name,
      dto.category?.trim() || current.category,
      dto.price ?? current.price,
      dto.cost ?? current.cost,
      dto.stock ?? current.stock,
      (dto.active ?? current.active) ? 1 : 0,
      id
    ]);
    return this.getProduct(id);
  }

  private async getProduct(id: number): Promise<JoyasProduct> {
    const rows = await this.databaseService.query<ProductRow[]>(`SELECT id, name, category, price, cost, stock, active FROM saas_joyas_products WHERE id = ?`, [id]);
    if (!rows[0]) throw new NotFoundException("Producto no encontrado.");
    return mapProduct(rows[0], true);
  }

  // ---- Ventas ----

  async createSale(user: JoyasUser, dto: CreateSaleDto): Promise<JoyasSale> {
    let sellerId = user.userId;
    if (user.role === "admin") {
      if (!dto.sellerId) throw new BadRequestException("Elegí quién hizo la venta.");
      sellerId = dto.sellerId;
    }
    const settings = await this.getSettings();
    const saleId = await this.databaseService.withTransaction(async (connection) => {
      const [existing] = await connection.execute<(RowDataPacket & { id: number })[]>(`SELECT id FROM saas_joyas_sales WHERE request_id = ? LIMIT 1`, [dto.requestId]);
      if (existing[0]) return existing[0].id;

      const [sellers] = await connection.execute<(RowDataPacket & { commission_pct: string })[]>(
        `SELECT commission_pct FROM saas_joyas_users WHERE id = ? AND role = 'vendedor' AND active = 1 LIMIT 1`,
        [sellerId]
      );
      if (!sellers[0]) throw new BadRequestException("Ese vendedor no existe o está dado de baja.");
      const commissionPct = Number(sellers[0].commission_pct);

      const lines: { productId: number | null; name: string; quantity: number; unitPrice: number; unitCost: number; lineTotal: number; stockTaken: number }[] = [];
      for (const item of dto.items) {
        // Sin producto del catalogo no se conoce el costo: se estima con el margen de los ajustes.
        let unitCost = money(item.price * (1 - settings.defaultMarginPct / 100));
        let stockTaken = 0;
        if (item.productId) {
          const [products] = await connection.execute<ProductRow[]>(`SELECT id, name, category, price, cost, stock, active FROM saas_joyas_products WHERE id = ? FOR UPDATE`, [item.productId]);
          if (!products[0]) throw new NotFoundException("Un producto de la venta ya no existe.");
          unitCost = Number(products[0].cost);
          stockTaken = Math.max(0, Math.min(Number(products[0].stock), item.quantity));
          if (stockTaken) await connection.execute(`UPDATE saas_joyas_products SET stock = stock - ? WHERE id = ?`, [stockTaken, item.productId]);
        }
        lines.push({ productId: item.productId ?? null, name: item.name.trim(), quantity: item.quantity, unitPrice: item.price, unitCost, lineTotal: money(item.price * item.quantity), stockTaken });
      }
      const total = money(lines.reduce((sum, line) => sum + line.lineTotal, 0));
      const costTotal = money(lines.reduce((sum, line) => sum + line.unitCost * line.quantity, 0));
      const [result] = await connection.execute<ResultSetHeader>(
        `INSERT INTO saas_joyas_sales (seller_id, total, cost_total, commission_pct, commission_amount, payment_method, customer_name, note, request_id, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [sellerId, total, costTotal, commissionPct, money((total * commissionPct) / 100), dto.paymentMethod, dto.customerName?.trim() || null, dto.note?.trim() || null, dto.requestId, user.userId]
      );
      for (const line of lines) {
        await connection.execute(
          `INSERT INTO saas_joyas_sale_items (sale_id, product_id, name, quantity, unit_price, unit_cost, line_total, stock_taken) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [result.insertId, line.productId, line.name, line.quantity, line.unitPrice, line.unitCost, line.lineTotal, line.stockTaken]
        );
      }
      return result.insertId;
    });
    const sales = await this.fetchSales(`WHERE s.id = ?`, [saleId], user.role === "admin");
    return sales[0];
  }

  // Ventas en un rango de dias (inclusive). El vendedor solo ve las suyas.
  async listSales(user: JoyasUser, query: { from?: string; to?: string; sellerId?: number }): Promise<JoyasSale[]> {
    const admin = user.role === "admin";
    const today = todayLabel();
    const from = isValidLabel(query.from) ? query.from : `${today.slice(0, 7)}-01`;
    const to = isValidLabel(query.to) ? query.to : today;
    const conditions = [`s.status = 'confirmed'`, `s.created_at >= ?`, `s.created_at < ?`];
    const params: (string | number)[] = [startUtc(from), startUtc(addDays(to, 1))];
    const sellerId = admin ? query.sellerId : user.userId;
    if (sellerId) {
      conditions.push(`s.seller_id = ?`);
      params.push(sellerId);
    }
    return this.fetchSales(`WHERE ${conditions.join(" AND ")} ORDER BY s.created_at DESC, s.id DESC LIMIT 300`, params, admin);
  }

  private async fetchSales(where: string, params: (string | number)[], admin: boolean): Promise<JoyasSale[]> {
    const rows = await this.databaseService.query<SaleRow[]>(`${SALE_SELECT} ${where}`, params);
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const items = await this.databaseService.query<(RowDataPacket & { sale_id: number; name: string; quantity: number; unit_price: string; line_total: string })[]>(
      `SELECT sale_id, name, quantity, unit_price, line_total FROM saas_joyas_sale_items WHERE sale_id IN (${ids.map(() => "?").join(", ")}) ORDER BY id`,
      ids
    );
    const bySale = new Map<number, JoyasSaleItem[]>();
    for (const item of items) {
      const list = bySale.get(item.sale_id) ?? [];
      list.push({ name: item.name, quantity: item.quantity, unitPrice: Number(item.unit_price), lineTotal: Number(item.line_total) });
      bySale.set(item.sale_id, list);
    }
    return rows.map((row) => ({
      id: row.id,
      sellerId: row.seller_id,
      sellerName: row.seller_name,
      total: Number(row.total),
      profit: admin ? money(Number(row.total) - Number(row.cost_total)) : null,
      commission: Number(row.commission_amount),
      paymentMethod: row.payment_method,
      customerName: row.customer_name,
      note: row.note,
      createdAt: `${row.created_at}Z`,
      items: bySale.get(row.id) ?? []
    }));
  }

  // Eliminar una venta mal hecha (solo la duena): queda anulada, no cuenta y devuelve el stock.
  async cancelSale(user: JoyasUser, id: number): Promise<void> {
    await this.databaseService.withTransaction(async (connection) => {
      const [rows] = await connection.execute<(RowDataPacket & { status: string })[]>(`SELECT status FROM saas_joyas_sales WHERE id = ? FOR UPDATE`, [id]);
      if (!rows[0] || rows[0].status !== "confirmed") throw new NotFoundException("Venta no encontrada.");
      const [items] = await connection.execute<(RowDataPacket & { product_id: number | null; stock_taken: number })[]>(
        `SELECT product_id, stock_taken FROM saas_joyas_sale_items WHERE sale_id = ?`,
        [id]
      );
      for (const item of items) {
        if (item.product_id && item.stock_taken > 0) await connection.execute(`UPDATE saas_joyas_products SET stock = stock + ? WHERE id = ?`, [item.stock_taken, item.product_id]);
      }
      await connection.execute(`UPDATE saas_joyas_sales SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = ? WHERE id = ?`, [user.name, id]);
    });
  }

  // ---- Vendedores ----

  async listSellers(periodName: JoyasPeriod, ref?: string): Promise<JoyasSellerStats[]> {
    const range = periodRange(periodName, ref);
    const rows = await this.databaseService.query<
      (RowDataPacket & { id: number; name: string; username: string; active: number; commission_pct: string; goal_amount: string | null; total: string; n: number; commission: string })[]
    >(
      `SELECT u.id, u.name, u.username, u.active, u.commission_pct, u.goal_amount,
              COALESCE(SUM(s.total), 0) AS total, COUNT(s.id) AS n, COALESCE(SUM(s.commission_amount), 0) AS commission
       FROM saas_joyas_users u
       LEFT JOIN saas_joyas_sales s ON s.seller_id = u.id AND s.status = 'confirmed' AND s.created_at >= ? AND s.created_at < ?
       WHERE u.role = 'vendedor' GROUP BY u.id ORDER BY u.active DESC, total DESC, u.name ASC`,
      [startUtc(range.from), startUtc(range.to)]
    );
    const allTime = await this.databaseService.query<(RowDataPacket & { seller_id: number; sold: string; comm: string })[]>(
      `SELECT seller_id, COALESCE(SUM(total), 0) AS sold, COALESCE(SUM(commission_amount), 0) AS comm FROM saas_joyas_sales WHERE status = 'confirmed' GROUP BY seller_id`
    );
    const given = await this.databaseService.query<(RowDataPacket & { seller_id: number; given: string })[]>(
      `SELECT seller_id, COALESCE(SUM(amount), 0) AS given FROM saas_joyas_deliveries WHERE cancelled_at IS NULL GROUP BY seller_id`
    );
    const soldBy = new Map(allTime.map((row) => [row.seller_id, Number(row.sold)]));
    const commBy = new Map(allTime.map((row) => [row.seller_id, Number(row.comm)]));
    const givenBy = new Map(given.map((row) => [row.seller_id, Number(row.given)]));
    return rows.map((row) => ({
      delivered: givenBy.get(row.id) ?? 0,
      soldAll: soldBy.get(row.id) ?? 0,
      commissionAll: commBy.get(row.id) ?? 0,
      id: row.id,
      name: row.name,
      username: row.username,
      active: !!row.active,
      commissionPct: Number(row.commission_pct),
      goalAmount: row.goal_amount === null ? null : Number(row.goal_amount),
      total: Number(row.total),
      count: Number(row.n),
      commission: Number(row.commission)
    }));
  }

  async createSeller(dto: CreateSellerDto): Promise<void> {
    // Sin usuario/clave: se genera uno que nadie conoce (el vendedor no entra a la app).
    const username = dto.username ?? `v-${randomBytes(6).toString("hex")}`;
    const password = dto.password ?? randomBytes(24).toString("hex");
    const exists = await this.databaseService.query<RowDataPacket[]>(`SELECT 1 FROM saas_joyas_users WHERE username = ? LIMIT 1`, [username]);
    if (exists.length) throw new ConflictException("Ya hay alguien con ese usuario. Probá con otro.");
    await this.databaseService.execute(`INSERT INTO saas_joyas_users (username, password_hash, name, role, commission_pct, goal_amount) VALUES (?, ?, ?, 'vendedor', ?, ?)`, [
      username,
      await hash(password.trim().toLowerCase(), 10),
      dto.name.trim(),
      dto.commissionPct,
      dto.goalAmount ? dto.goalAmount : null
    ]);
  }

  async updateSeller(id: number, dto: UpdateSellerDto): Promise<void> {
    const rows = await this.databaseService.query<(RowDataPacket & { name: string; commission_pct: string; goal_amount: string | null; active: number })[]>(
      `SELECT name, commission_pct, goal_amount, active FROM saas_joyas_users WHERE id = ? AND role = 'vendedor' LIMIT 1`,
      [id]
    );
    const current = rows[0];
    if (!current) throw new NotFoundException("Vendedor no encontrado.");
    const goal = dto.goalAmount === undefined ? (current.goal_amount === null ? null : Number(current.goal_amount)) : dto.goalAmount === 0 ? null : dto.goalAmount;
    await this.databaseService.execute(`UPDATE saas_joyas_users SET name = ?, commission_pct = ?, goal_amount = ?, active = ? WHERE id = ?`, [
      dto.name?.trim() || current.name,
      dto.commissionPct ?? Number(current.commission_pct),
      goal,
      (dto.active ?? !!current.active) ? 1 : 0,
      id
    ]);
    // Clave nueva o baja: las sesiones abiertas de ese vendedor dejan de servir.
    if (dto.password) await this.databaseService.execute(`UPDATE saas_joyas_users SET password_hash = ? WHERE id = ?`, [await hash(dto.password.trim().toLowerCase(), 10), id]);
    if (dto.password || dto.active === false) await this.databaseService.execute(`DELETE FROM saas_joyas_sessions WHERE user_id = ?`, [id]);
  }

  // ---- Joyas entregadas a cada vendedor (solo la duena) ----

  async listDeliveries(sellerId?: number): Promise<JoyasDelivery[]> {
    const rows = await this.databaseService.query<(RowDataPacket & { id: number; seller_id: number; amount: string; note: string | null; created_at: string })[]>(
      `SELECT id, seller_id, amount, note, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s') AS created_at FROM saas_joyas_deliveries
       WHERE cancelled_at IS NULL ${sellerId ? "AND seller_id = ?" : ""} ORDER BY created_at DESC, id DESC LIMIT 300`,
      sellerId ? [sellerId] : []
    );
    return rows.map((row) => ({ id: row.id, sellerId: row.seller_id, amount: Number(row.amount), note: row.note, createdAt: `${row.created_at}Z` }));
  }

  async createDelivery(user: JoyasUser, dto: CreateDeliveryDto): Promise<void> {
    const sellers = await this.databaseService.query<RowDataPacket[]>(`SELECT 1 FROM saas_joyas_users WHERE id = ? AND role = 'vendedor' AND active = 1 LIMIT 1`, [dto.sellerId]);
    if (!sellers.length) throw new NotFoundException("Vendedor no encontrado.");
    await this.databaseService.execute(`INSERT INTO saas_joyas_deliveries (seller_id, amount, note, created_by) VALUES (?, ?, ?, ?)`, [dto.sellerId, dto.amount, dto.note?.trim() || null, user.name]);
  }

  async cancelDelivery(id: number): Promise<void> {
    const result = await this.databaseService.execute<ResultSetHeader>(`UPDATE saas_joyas_deliveries SET cancelled_at = NOW() WHERE id = ? AND cancelled_at IS NULL`, [id]);
    if (!result.affectedRows) throw new NotFoundException("Entrega no encontrada.");
  }

  // ---- Gastos ----

  async listExpenses(month?: string): Promise<{ month: string; total: number; items: { id: number; description: string; category: string; amount: number; date: string }[] }> {
    const label = month && /^\d{4}-\d{2}$/.test(month) ? month : todayLabel().slice(0, 7);
    const range = periodRange("month", `${label}-01`);
    const rows = await this.databaseService.query<(RowDataPacket & { id: number; description: string; category: string; amount: string; spent_on: string })[]>(
      `SELECT id, description, category, amount, DATE_FORMAT(spent_on, '%Y-%m-%d') AS spent_on FROM saas_joyas_expenses
       WHERE deleted_at IS NULL AND spent_on >= ? AND spent_on < ? ORDER BY spent_on DESC, id DESC LIMIT 300`,
      [range.from, range.to]
    );
    const items = rows.map((row) => ({ id: row.id, description: row.description, category: row.category, amount: Number(row.amount), date: row.spent_on }));
    return { month: label, total: money(items.reduce((sum, item) => sum + item.amount, 0)), items };
  }

  async createExpense(user: JoyasUser, dto: CreateExpenseDto): Promise<void> {
    if (dto.date && !isValidLabel(dto.date)) throw new BadRequestException("Fecha inválida.");
    await this.databaseService.execute(`INSERT INTO saas_joyas_expenses (description, category, amount, spent_on, created_by) VALUES (?, ?, ?, ?, ?)`, [
      dto.description.trim(),
      dto.category.trim(),
      dto.amount,
      dto.date ?? todayLabel(),
      user.name
    ]);
  }

  async deleteExpense(id: number): Promise<void> {
    const result = await this.databaseService.execute<ResultSetHeader>(`UPDATE saas_joyas_expenses SET deleted_at = NOW() WHERE id = ? AND deleted_at IS NULL`, [id]);
    if (!result.affectedRows) throw new NotFoundException("Gasto no encontrado.");
  }
}

function mapProduct(row: ProductRow, withCost: boolean): JoyasProduct {
  return { id: row.id, name: row.name, category: row.category, price: Number(row.price), cost: withCost ? Number(row.cost) : null, stock: Number(row.stock), active: !!row.active };
}
