import type { PoolConnection } from "mysql2/promise";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { CreateMarketProductDto } from "./dto/create-market-product.dto";
import { CreateMarketSaleDto } from "./dto/create-market-sale.dto";
import { UpdateMarketProductDto } from "./dto/update-market-product.dto";
import { MarketEventsService } from "./market-events.service";
import { GeneralCatalogService } from "../general-catalog/general-catalog.service";
import { MarketShiftsService } from "./market-shifts.service";
import { tenantTable } from "./market-schema";
import { buildDayRangeUtc, DAY_CUT_HOUR, getBusinessDateLabel } from "./market.dateUtils";
import {
  MARKET_PROFIT_MARGIN_RATIO,
  MarketPaymentMethod,
  MarketProduct,
  MarketSale,
  MarketSaleMovement,
  MarketSaleMovementItem,
  MarketPaymentTotals,
  MarketSalesSummary,
  MarketUser
} from "./market.types";

type ProductRow = RowDataPacket & {
  id: number;
  name: string;
  barcode: string;
  price: string | number;
  stock: string | number;
  status: "active" | "inactive";
  created_at: string | Date;
  updated_at: string | Date;
};

const PRODUCT_COLUMNS = `id, name, barcode, price, stock, status, created_at, updated_at`;

function normalizeBarcode(value: string) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "");
}

function toIsoString(value: string | Date) {
  return value instanceof Date ? value.toISOString() : value;
}

function mapProduct(row: ProductRow): MarketProduct {
  return {
    id: row.id,
    name: row.name,
    barcode: row.barcode,
    price: Number(row.price),
    stock: Number(row.stock),
    status: row.status,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at)
  };
}

const money = (value: number) => `$${Math.round(value * 100) / 100}`;

// Productos, ventas, panel y mes de Market. Cada metodo trabaja SOLO sobre las tablas del cliente
// de la sesion (tenantTable). Mismo comportamiento que Mauro, con turnos y monitoreo.
@Injectable()
export class MarketService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly eventsService: MarketEventsService,
    private readonly shiftsService: MarketShiftsService,
    private readonly generalCatalog: GeneralCatalogService
  ) {}

  // Nombre sugerido desde la base general para un codigo que este comercio no tiene (el precio lo pone la persona).
  async suggestName(barcode: string): Promise<{ name: string | null; price: number | null }> {
    return this.generalCatalog.suggest(barcode);
  }

  async findByBarcode(user: MarketUser, barcode: string): Promise<{ item: MarketProduct }> {
    const normalizedBarcode = normalizeBarcode(barcode);
    if (!normalizedBarcode) throw new BadRequestException("Codigo de barras invalido");

    const rows = await this.databaseService.query<ProductRow[]>(
      `SELECT ${PRODUCT_COLUMNS} FROM ${tenantTable(user.tenantId, "products")} WHERE barcode_normalized = ? LIMIT 1`,
      [normalizedBarcode]
    );
    if (!rows[0]) throw new NotFoundException("Producto no encontrado");
    return { item: mapProduct(rows[0]) };
  }

  // Busqueda por nombre o codigo (maximo 100). withStock: solo los que tienen stock cargado.
  async listProducts(user: MarketUser, search?: string, withStock = false, maxStock: number | null = null): Promise<{ items: MarketProduct[] }> {
    const trimmedSearch = search?.trim();
    const conditions: string[] = [];
    const params: string[] = [];
    if (trimmedSearch) {
      conditions.push("(name LIKE ? OR barcode_normalized = ?)");
      params.push(`%${trimmedSearch}%`, normalizeBarcode(trimmedSearch));
    }
    if (withStock) conditions.push("stock > 0");
    if (maxStock !== null) {
      conditions.push("stock > 0 AND stock <= ?");
      params.push(String(Math.min(Math.max(maxStock, 0), 1000000)));
    }
    const rows = await this.databaseService.query<ProductRow[]>(
      `SELECT ${PRODUCT_COLUMNS} FROM ${tenantTable(user.tenantId, "products")}${conditions.length ? " WHERE " + conditions.join(" AND ") : ""} ORDER BY ${maxStock !== null ? "stock ASC, name ASC" : "name ASC"} LIMIT ${maxStock !== null ? 500 : 100}`,
      params
    );
    return { items: rows.map(mapProduct) };
  }

  async getProductOrThrow(tenantId: number, productId: number): Promise<{ item: MarketProduct }> {
    const rows = await this.databaseService.query<ProductRow[]>(
      `SELECT ${PRODUCT_COLUMNS} FROM ${tenantTable(tenantId, "products")} WHERE id = ? LIMIT 1`,
      [productId]
    );
    if (!rows[0]) throw new NotFoundException("Producto no encontrado");
    return { item: mapProduct(rows[0]) };
  }

  async createProduct(user: MarketUser, dto: CreateMarketProductDto): Promise<{ item: MarketProduct }> {
    const name = dto.name.trim();
    const barcode = dto.barcode.trim();
    const normalizedBarcode = normalizeBarcode(barcode);
    if (!normalizedBarcode) throw new BadRequestException("Codigo de barras invalido");

    const table = tenantTable(user.tenantId, "products");
    const duplicates = await this.databaseService.query<ProductRow[]>(`SELECT ${PRODUCT_COLUMNS} FROM ${table} WHERE barcode_normalized = ? LIMIT 1`, [normalizedBarcode]);
    if (duplicates[0]) throw new BadRequestException("Ya existe un producto con ese codigo de barras");

    const result = await this.databaseService.execute<ResultSetHeader>(
      `INSERT INTO ${table} (name, barcode, barcode_normalized, price, stock) VALUES (?, ?, ?, ?, ?)`,
      [name, barcode, normalizedBarcode, dto.price, dto.stock ?? 0]
    );
    await this.eventsService.log(user, "product_created", `Alta de producto: ${name} a ${money(dto.price)}`);
    // Base general (28/12/2026): se anota sin esperar y sin poder frenar el alta (nunca lanza error).
    void this.generalCatalog.feed(`market-${user.tenantSlug}`, barcode, name, dto.price);
    return this.getProductOrThrow(user.tenantId, result.insertId);
  }

  async updateProduct(user: MarketUser, productId: number, dto: UpdateMarketProductDto): Promise<{ item: MarketProduct }> {
    const { item: existing } = await this.getProductOrThrow(user.tenantId, productId);
    const nextName = dto.name?.trim() || existing.name;
    const nextPrice = dto.price ?? existing.price;
    const nextStock = dto.stock ?? existing.stock;
    await this.databaseService.execute<ResultSetHeader>(`UPDATE ${tenantTable(user.tenantId, "products")} SET name = ?, price = ?, stock = ? WHERE id = ?`, [
      nextName,
      nextPrice,
      nextStock,
      productId
    ]);

    // Monitoreo: cada cambio importante queda anotado (antes → despues).
    if (nextPrice !== existing.price) {
      await this.eventsService.log(user, "price_changed", `${existing.name}: precio de ${money(existing.price)} a ${money(nextPrice)}`);
    }
    if (nextName !== existing.name) {
      await this.eventsService.log(user, "name_changed", `Producto renombrado: "${existing.name}" a "${nextName}"`);
    }
    if (nextStock !== existing.stock) {
      await this.eventsService.log(user, "stock_changed", `${nextName}: stock de ${existing.stock} a ${nextStock}`);
    }
    return this.getProductOrThrow(user.tenantId, productId);
  }

  async createSale(user: MarketUser, dto: CreateMarketSaleDto): Promise<{ item: MarketSale }> {
    const shiftSessionId = await this.shiftsService.sessionIdForSale(user);
    const item = await this.databaseService.withTransaction((connection) => this.insertSale(connection, user, dto, shiftSessionId));
    this.eventsService.clearLiveCart(user);
    return { item };
  }

  // Cambia efectivo <-> POS en una venta (19/12/2026, el cliente se arrepintio de como pagaba). Queda
  // anotado en Monitoreo. Si el turno de esa venta ya se cerro, solo el administrador puede.
  async changeSalePayment(user: MarketUser, saleId: number, paymentMethod: "efectivo" | "tarjeta") {
    const sales = tenantTable(user.tenantId, "sales");
    const shifts = tenantTable(user.tenantId, "shift_sessions");
    const rows = await this.databaseService.query<
      (RowDataPacket & { payment_method: string; total_amount: string; status: string; closed_at: string | null; shift_session_id: number | null })[]
    >(
      `SELECT s.payment_method, s.total_amount, s.status, s.shift_session_id, h.closed_at FROM ${sales} s LEFT JOIN ${shifts} h ON h.id = s.shift_session_id WHERE s.id = ? LIMIT 1`,
      [saleId]
    );
    const sale = rows[0];
    if (!sale || sale.status !== "confirmed") throw new NotFoundException("Venta no encontrada.");
    if (sale.payment_method === "credito") throw new BadRequestException("Las ventas a cuenta corriente no se cambian desde acá.");
    if (sale.payment_method === paymentMethod) return { ok: true };
    if (sale.closed_at && user.role !== "admin") throw new ConflictException("Ese turno ya se cerró. Lo puede cambiar el administrador.");
    await this.databaseService.execute(`UPDATE ${sales} SET payment_method = ? WHERE id = ? AND payment_method <> 'credito'`, [paymentMethod, saleId]);
    if (sale.closed_at) await this.shiftsService.refreshExpectedCash(user.tenantId, Number(sale.shift_session_id));
    const label = (method: string) => (method === "tarjeta" ? "POS" : "Efectivo");
    await this.eventsService.log(user, "payment_changed", `Venta de $${Number(sale.total_amount)}: ${label(sale.payment_method)} → ${label(paymentMethod)}`);
    return { ok: true };
  }

  // Eliminar una venta mal hecha (20/12/2026, solo administrador). No se borra la fila: queda
  // 'cancelled' y deja de contar en el panel, el mes y la caja. Devuelve el stock, saca los puntos que
  // habia sumado y, si era fiada, la saca de la cuenta del cliente.
  async cancelSale(user: MarketUser, saleId: number) {
    const table = (name: Parameters<typeof tenantTable>[1]) => tenantTable(user.tenantId, name);
    const sale = await this.databaseService.withTransaction(async (connection) => {
      const [rows] = await connection.execute<(RowDataPacket & { total_amount: string; status: string; payment_method: string; shift_session_id: number | null })[]>(
        `SELECT total_amount, status, payment_method, shift_session_id FROM ${table("sales")} WHERE id = ? FOR UPDATE`,
        [saleId]
      );
      const row = rows[0];
      if (!row || row.status !== "confirmed") throw new NotFoundException("Venta no encontrada.");

      if (row.payment_method === "credito") {
        const [entries] = await connection.execute<(RowDataPacket & { id: number; client_id: number; total: string; closed_by_payment_id: number | null })[]>(
          `SELECT id, client_id, total, closed_by_payment_id FROM ${table("account_entries")} WHERE sale_id = ? AND voided_at IS NULL`,
          [saleId]
        );
        for (const entry of entries) {
          await connection.execute(`SELECT id FROM ${table("clients")} WHERE id = ? FOR UPDATE`, [entry.client_id]);
          const open = "client_id = ? AND closed_by_payment_id IS NULL AND voided_at IS NULL";
          const [balance] = await connection.execute<(RowDataPacket & { charged: string; paid: string })[]>(
            `SELECT (SELECT COALESCE(SUM(total), 0) FROM ${table("account_entries")} WHERE ${open}) AS charged,
                    (SELECT COALESCE(SUM(amount), 0) FROM ${table("account_payments")} WHERE ${open}) AS paid`,
            [entry.client_id, entry.client_id]
          );
          const left = Math.round(Number(balance[0].charged) * 100) - Math.round(Number(balance[0].paid) * 100) - Math.round(Number(entry.total) * 100);
          // Si ya se cobro (toda o en parte), eliminarla dejaria la cuenta descuadrada.
          if (entry.closed_by_payment_id !== null || left < 0) {
            throw new ConflictException("Esa venta fiada ya está paga (toda o en parte), no se puede eliminar.");
          }
          await connection.execute(`UPDATE ${table("account_entries")} SET voided_at = NOW(), void_reason = 'Venta eliminada' WHERE id = ?`, [entry.id]);
        }
      }

      // Stock: vuelve lo que la venta habia descontado. En ventas viejas no quedo anotado: se devuelve
      // la cantidad solo si el producto todavia tiene stock (no inventa stock donde no se lleva).
      const [items] = await connection.execute<(RowDataPacket & { product_id: number | null; product_name: string; quantity: number; stock_taken: string | null })[]>(
        `SELECT product_id, product_name, quantity, stock_taken FROM ${table("sale_items")} WHERE sale_id = ? ORDER BY id`,
        [saleId]
      );
      for (const item of items) {
        if (!item.product_id) continue;
        if (item.stock_taken === null) {
          await connection.execute(`UPDATE ${table("products")} SET stock = stock + ? WHERE id = ? AND stock > 0`, [item.quantity, item.product_id]);
        } else if (Number(item.stock_taken) > 0) {
          await connection.execute(`UPDATE ${table("products")} SET stock = stock + ? WHERE id = ?`, [item.stock_taken, item.product_id]);
        }
      }

      const [moves] = await connection.execute<(RowDataPacket & { client_id: number; delta: number })[]>(
        `SELECT client_id, delta FROM ${table("points_moves")} WHERE sale_id = ? LIMIT 1`,
        [saleId]
      );
      if (moves[0] && Number(moves[0].delta) > 0) {
        const [clients] = await connection.execute<(RowDataPacket & { points: number })[]>(`SELECT points FROM ${table("points_clients")} WHERE id = ? FOR UPDATE`, [moves[0].client_id]);
        const after = Math.max(0, Number(clients[0]?.points ?? 0) - Number(moves[0].delta));
        await connection.execute(`UPDATE ${table("points_clients")} SET points = ? WHERE id = ?`, [after, moves[0].client_id]);
        await connection.execute(
          `INSERT INTO ${table("points_moves")} (client_id, sale_id, delta, balance_after, reason, user_name) VALUES (?, NULL, ?, ?, 'Venta eliminada', ?)`,
          [moves[0].client_id, -Number(moves[0].delta), after, user.fullName || user.username]
        );
      }

      await connection.execute(`UPDATE ${table("sales")} SET status = 'cancelled' WHERE id = ?`, [saleId]);
      return { total: Number(row.total_amount), shiftSessionId: row.shift_session_id, items: items.map((item) => `${item.quantity}x ${item.product_name}`).join(", ") };
    });
    if (sale.shiftSessionId) await this.shiftsService.refreshExpectedCash(user.tenantId, sale.shiftSessionId);
    await this.eventsService.log(user, "sale_deleted", `Venta de ${money(sale.total)} eliminada: ${sale.items}`.slice(0, 240));
    return { ok: true };
  }

  // Guarda la venta dentro de una transaccion ya abierta: fiar la usa para grabar venta y boleta juntas.
  async insertSale(connection: PoolConnection, user: MarketUser, dto: CreateMarketSaleDto, shiftSessionId: number | null): Promise<MarketSale> {
    const sales = tenantTable(user.tenantId, "sales");
    const saleItems = tenantTable(user.tenantId, "sale_items");
    const products = tenantTable(user.tenantId, "products");
    const paymentMethod = dto.paymentMethod ?? "efectivo";
    const items = dto.items.map((item) => ({
      productId: item.productId && item.productId > 0 ? item.productId : null,
      name: item.name.trim(),
      unitPrice: item.price,
      quantity: item.quantity,
      lineTotal: Math.round(item.price * item.quantity * 100) / 100
    }));

    const totalAmount = Math.round(items.reduce((total, item) => total + item.lineTotal, 0) * 100) / 100;
    const itemsCount = items.reduce((total, item) => total + item.quantity, 0);

    const [saleResult] = await connection.execute<ResultSetHeader>(
      `INSERT INTO ${sales} (total_amount, items_count, payment_method, status, shift_session_id, user_name) VALUES (?, ?, ?, 'confirmed', ?, ?)`,
      [totalAmount, itemsCount, paymentMethod, shiftSessionId, user.fullName || user.username]
    );
    const saleId = Number(saleResult.insertId);

    for (const item of items) {
      // Cada venta descuenta lo vendido. Nunca traba la venta ni baja de 0. Se anota cuanto se desconto
      // de verdad, para poder devolverlo si la venta se elimina.
      let stockTaken: number | null = null;
      if (item.productId) {
        const [stockRows] = await connection.execute<(RowDataPacket & { stock: string })[]>(`SELECT stock FROM ${products} WHERE id = ? FOR UPDATE`, [item.productId]);
        stockTaken = Math.max(0, Math.min(Number(stockRows[0]?.stock ?? 0), item.quantity));
        await connection.execute<ResultSetHeader>(`UPDATE ${products} SET stock = GREATEST(stock - ?, 0) WHERE id = ?`, [item.quantity, item.productId]);
      }
      await connection.execute<ResultSetHeader>(
        `INSERT INTO ${saleItems} (sale_id, product_id, product_name, unit_price, quantity, line_total, stock_taken) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [saleId, item.productId, item.name, item.unitPrice, item.quantity, item.lineTotal, stockTaken]
      );
    }

    return { id: saleId, totalAmount, itemsCount, paymentMethod, createdAt: new Date().toISOString() };
  }

  // Panel de control: ventas del dia, ganancia estimada y detalle de cada venta. Sin `date` es hoy (Montevideo).
  // canSeeProfit=false (operario): la ganancia NO se calcula ni se manda (queda null).
  async getSalesSummary(tenantId: number, dateLabel?: string, canSeeProfit = false): Promise<MarketSalesSummary> {
    const date = dateLabel || (await this.shiftsService.currentDayLabel(tenantId));
    const { startIso, endIso } = buildDayRangeUtc(date);

    const saleRows = await this.databaseService.query<
      Array<RowDataPacket & { id: number; status: string; total_amount: string | number; payment_method: MarketPaymentMethod; user_name: string | null; created_at: string }>
    >(
      `SELECT id, status, total_amount, payment_method, user_name, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
       FROM ${tenantTable(tenantId, "sales")}
       WHERE created_at >= ? AND created_at < ?
       ORDER BY created_at ASC, id ASC`,
      [startIso, endIso]
    );

    const itemsBySaleId = new Map<number, MarketSaleMovementItem[]>();
    if (saleRows.length) {
      const saleIds = saleRows.map((row) => Number(row.id));
      const itemRows = await this.databaseService.query<
        Array<RowDataPacket & { sale_id: number; product_name: string; quantity: number; unit_price: string | number; line_total: string | number }>
      >(
        `SELECT sale_id, product_name, quantity, unit_price, line_total FROM ${tenantTable(tenantId, "sale_items")} WHERE sale_id IN (${saleIds
          .map(() => "?")
          .join(", ")}) ORDER BY id ASC`,
        saleIds
      );
      for (const row of itemRows) {
        const list = itemsBySaleId.get(row.sale_id) ?? [];
        list.push({ name: row.product_name, quantity: Number(row.quantity), unitPrice: Number(row.unit_price), lineTotal: Number(row.line_total) });
        itemsBySaleId.set(row.sale_id, list);
      }
    }

    const numbered = saleRows.map((row, index) => ({ row, displayNumber: index + 1 })).filter(({ row }) => row.status === "confirmed");
    const sales: MarketSaleMovement[] = numbered.map(({ row, displayNumber }) => ({
      id: Number(row.id),
      displayNumber,
      createdAt: `${row.created_at}Z`,
      totalAmount: Number(row.total_amount),
      paymentMethod: row.payment_method,
      userName: row.user_name,
      items: itemsBySaleId.get(Number(row.id)) ?? []
    }));
    const totalAmount = sales.reduce((sum, sale) => sum + sale.totalAmount, 0);

    const paymentRows = await this.databaseService.query<Array<RowDataPacket & { id: number; name: string; amount: string | number; created_at: string }>>(
      `SELECT p.id, c.name, p.amount, DATE_FORMAT(p.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
       FROM ${tenantTable(tenantId, "account_payments")} p
       JOIN ${tenantTable(tenantId, "clients")} c ON c.id = p.client_id
       WHERE p.voided_at IS NULL AND p.created_at >= ? AND p.created_at < ?
       ORDER BY p.created_at DESC, p.id DESC`,
      [startIso, endIso]
    );
    const accountPayments = paymentRows.map((row) => ({
      id: Number(row.id),
      clientName: row.name,
      amount: Number(row.amount),
      createdAt: `${row.created_at}Z`
    }));

    const byMethod: MarketPaymentTotals = { efectivo: { amount: 0, count: 0 }, tarjeta: { amount: 0, count: 0 }, credito: { amount: 0, count: 0 } };
    for (const sale of sales) {
      const bucket = byMethod[sale.paymentMethod];
      if (!bucket) continue;
      bucket.amount = Math.round((bucket.amount + sale.totalAmount) * 100) / 100;
      bucket.count += 1;
    }

    return {
      date,
      salesCount: sales.length,
      byMethod,
      cashBoxes: [],
      totalAmount,
      profitAmount: canSeeProfit ? Math.round(totalAmount * MARKET_PROFIT_MARGIN_RATIO * 100) / 100 : null,
      profitMarginRatio: canSeeProfit ? MARKET_PROFIT_MARGIN_RATIO : null,
      sales,
      accountPayments,
      accountPaymentsAmount: accountPayments.reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0) / 100
    };
  }

  // Pestana Mes: total vendido por dia de un mes (YYYY-MM, hora Montevideo). La app arma las semanas.
  async getMonth(tenantId: number, monthLabel?: string) {
    const month = monthLabel || getBusinessDateLabel().slice(0, 7);
    const match = month.match(/^(\d{4})-(\d{2})$/);
    if (!match) throw new BadRequestException("El mes debe tener formato YYYY-MM.");
    const year = Number(match[1]);
    const monthIndex = Number(match[2]);
    if (monthIndex < 1 || monthIndex > 12) throw new BadRequestException("Mes invalido.");

    const nextYear = monthIndex === 12 ? year + 1 : year;
    const nextMonth = monthIndex === 12 ? 1 : monthIndex + 1;
    const pad = (value: number) => String(value).padStart(2, "0");
    const { startIso } = buildDayRangeUtc(`${year}-${pad(monthIndex)}-01`);
    const { startIso: endIso } = buildDayRangeUtc(`${nextYear}-${pad(nextMonth)}-01`);

    const rows = await this.databaseService.query<Array<RowDataPacket & { day: string; sales_count: number; total: string | number }>>(
      `SELECT DATE_FORMAT(DATE_SUB(created_at, INTERVAL ${3 + DAY_CUT_HOUR} HOUR), '%Y-%m-%d') AS day, COUNT(*) AS sales_count, COALESCE(SUM(total_amount), 0) AS total
       FROM ${tenantTable(tenantId, "sales")}
       WHERE status = 'confirmed' AND created_at >= ? AND created_at < ?
       GROUP BY day ORDER BY day ASC`,
      [startIso, endIso]
    );
    const days = rows.map((row) => ({ date: row.day, salesCount: Number(row.sales_count), totalAmount: Number(row.total) }));
    const totalAmount = days.reduce((sum, day) => sum + Math.round(day.totalAmount * 100), 0) / 100;
    return {
      month,
      days,
      salesCount: days.reduce((sum, day) => sum + day.salesCount, 0),
      totalAmount,
      profitAmount: Math.round(totalAmount * MARKET_PROFIT_MARGIN_RATIO * 100) / 100,
      profitMarginRatio: MARKET_PROFIT_MARGIN_RATIO
    };
  }
}
