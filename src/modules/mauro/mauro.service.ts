import type { PoolConnection } from "mysql2/promise";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { CreateMauroProductDto } from "./dto/create-mauro-product.dto";
import { CreateMauroSaleDto } from "./dto/create-mauro-sale.dto";
import { UpdateMauroProductDto } from "./dto/update-mauro-product.dto";
import { buildDayRangeUtc, getTodayDateLabel } from "./mauro.dateUtils";
import {
  MAURO_PROFIT_MARGIN_RATIO,
  MauroPaymentMethod,
  MauroProduct,
  MauroSale,
  MauroSaleMovement,
  MauroSaleMovementItem,
  MauroSalesSummary
} from "./mauro.types";

type MauroProductRow = RowDataPacket & {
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

function mapProduct(row: MauroProductRow): MauroProduct {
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

// Productos, ventas y panel de Mauro (17/12/2026). Mismo comportamiento que
// Piloto basico, con tablas propias (saas_mauro_*) y sin imagenes.
@Injectable()
export class MauroService {
  constructor(private readonly databaseService: DatabaseService) {}

  async findByBarcode(barcode: string): Promise<{ item: MauroProduct }> {
    const normalizedBarcode = normalizeBarcode(barcode);
    if (!normalizedBarcode) {
      throw new BadRequestException("Codigo de barras invalido");
    }

    const rows = await this.databaseService.query<MauroProductRow[]>(
      `SELECT ${PRODUCT_COLUMNS} FROM saas_mauro_products WHERE barcode_normalized = ? LIMIT 1`,
      [normalizedBarcode]
    );
    if (!rows[0]) {
      throw new NotFoundException("Producto no encontrado");
    }
    return { item: mapProduct(rows[0]) };
  }

  // Busqueda por nombre (maximo 100). Sin texto: los primeros 100 por nombre.
  // withStock (17/12/2026, pestaña Stock): solo los que tienen stock cargado. El texto busca por nombre o codigo.
  async listProducts(search?: string, withStock = false): Promise<{ items: MauroProduct[] }> {
    const trimmedSearch = search?.trim();
    const conditions: string[] = [];
    const params: string[] = [];
    if (trimmedSearch) {
      conditions.push("(name LIKE ? OR barcode_normalized = ?)");
      params.push(`%${trimmedSearch}%`, normalizeBarcode(trimmedSearch));
    }
    if (withStock) conditions.push("stock > 0");
    const rows = await this.databaseService.query<MauroProductRow[]>(
      `SELECT ${PRODUCT_COLUMNS} FROM saas_mauro_products${conditions.length ? " WHERE " + conditions.join(" AND ") : ""} ORDER BY name ASC LIMIT 100`,
      params
    );
    return { items: rows.map(mapProduct) };
  }

  async getProductOrThrow(productId: number): Promise<{ item: MauroProduct }> {
    const rows = await this.databaseService.query<MauroProductRow[]>(
      `SELECT ${PRODUCT_COLUMNS} FROM saas_mauro_products WHERE id = ? LIMIT 1`,
      [productId]
    );
    if (!rows[0]) {
      throw new NotFoundException("Producto no encontrado");
    }
    return { item: mapProduct(rows[0]) };
  }

  async createProduct(dto: CreateMauroProductDto): Promise<{ item: MauroProduct }> {
    const name = dto.name.trim();
    const barcode = dto.barcode.trim();
    const normalizedBarcode = normalizeBarcode(barcode);
    if (!normalizedBarcode) {
      throw new BadRequestException("Codigo de barras invalido");
    }

    const duplicates = await this.databaseService.query<MauroProductRow[]>(
      `SELECT ${PRODUCT_COLUMNS} FROM saas_mauro_products WHERE barcode_normalized = ? LIMIT 1`,
      [normalizedBarcode]
    );
    if (duplicates[0]) {
      throw new BadRequestException("Ya existe un producto con ese codigo de barras");
    }

    const result = await this.databaseService.execute<ResultSetHeader>(
      `INSERT INTO saas_mauro_products (name, barcode, barcode_normalized, price, stock) VALUES (?, ?, ?, ?, ?)`,
      [name, barcode, normalizedBarcode, dto.price, dto.stock ?? 0]
    );
    return this.getProductOrThrow(result.insertId);
  }

  async updateProduct(productId: number, dto: UpdateMauroProductDto): Promise<{ item: MauroProduct }> {
    const { item: existing } = await this.getProductOrThrow(productId);
    const nextName = dto.name?.trim() || existing.name;
    const nextPrice = dto.price ?? existing.price;
    const nextStock = dto.stock ?? existing.stock;
    await this.databaseService.execute<ResultSetHeader>(`UPDATE saas_mauro_products SET name = ?, price = ?, stock = ? WHERE id = ?`, [
      nextName,
      nextPrice,
      nextStock,
      productId
    ]);
    return this.getProductOrThrow(productId);
  }

  async createSale(dto: CreateMauroSaleDto): Promise<{ item: MauroSale }> {
    const item = await this.databaseService.withTransaction((connection) => this.insertSale(connection, dto));
    return { item };
  }

  // Guarda la venta dentro de una transaccion ya abierta: fiar la usa para
  // grabar venta y boleta juntas (ver mauro-clients.service.ts).
  async insertSale(connection: PoolConnection, dto: CreateMauroSaleDto): Promise<MauroSale> {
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
      `INSERT INTO saas_mauro_sales (total_amount, items_count, payment_method, status) VALUES (?, ?, ?, 'confirmed')`,
      [totalAmount, itemsCount, paymentMethod]
    );
    const saleId = Number(saleResult.insertId);

    for (const item of items) {
      await connection.execute<ResultSetHeader>(
        `INSERT INTO saas_mauro_sale_items (sale_id, product_id, product_name, unit_price, quantity, line_total) VALUES (?, ?, ?, ?, ?, ?)`,
        [saleId, item.productId, item.name, item.unitPrice, item.quantity, item.lineTotal]
      );
      // Stock (17/12/2026): cada venta descuenta lo vendido. Nunca traba la venta ni baja de 0.
      if (item.productId) {
        await connection.execute<ResultSetHeader>(`UPDATE saas_mauro_products SET stock = GREATEST(stock - ?, 0) WHERE id = ?`, [item.quantity, item.productId]);
      }
    }

    return { id: saleId, totalAmount, itemsCount, paymentMethod, createdAt: new Date().toISOString() };
  }

  // Panel de control: ventas del dia, ganancia estimada y detalle de cada
  // venta. Sin `date` es hoy (Montevideo). Solo lee.
  async getSalesSummary(dateLabel?: string): Promise<MauroSalesSummary> {
    const date = dateLabel || getTodayDateLabel();
    const { startIso, endIso } = buildDayRangeUtc(date);

    const saleRows = await this.databaseService.query<
      Array<RowDataPacket & { id: number; total_amount: string | number; payment_method: MauroPaymentMethod; created_at: string }>
    >(
      `SELECT id, total_amount, payment_method, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
       FROM saas_mauro_sales
       WHERE status = 'confirmed' AND created_at >= ? AND created_at < ?
       ORDER BY created_at ASC`,
      [startIso, endIso]
    );

    const itemsBySaleId = new Map<number, MauroSaleMovementItem[]>();
    if (saleRows.length) {
      const saleIds = saleRows.map((row) => Number(row.id));
      const itemRows = await this.databaseService.query<
        Array<RowDataPacket & { sale_id: number; product_name: string; quantity: number; unit_price: string | number; line_total: string | number }>
      >(
        `SELECT sale_id, product_name, quantity, unit_price, line_total FROM saas_mauro_sale_items WHERE sale_id IN (${saleIds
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

    const sales: MauroSaleMovement[] = saleRows.map((row, index) => ({
      id: Number(row.id),
      displayNumber: index + 1,
      createdAt: `${row.created_at}Z`,
      totalAmount: Number(row.total_amount),
      paymentMethod: row.payment_method,
      items: itemsBySaleId.get(Number(row.id)) ?? []
    }));
    const totalAmount = sales.reduce((sum, sale) => sum + sale.totalAmount, 0);

    const paymentRows = await this.databaseService.query<
      Array<RowDataPacket & { id: number; name: string; amount: string | number; created_at: string }>
    >(
      `SELECT p.id, c.name, p.amount, DATE_FORMAT(p.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
       FROM saas_mauro_account_payments p
       JOIN saas_mauro_clients c ON c.id = p.client_id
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

    return {
      date,
      salesCount: sales.length,
      totalAmount,
      profitAmount: Math.round(totalAmount * MAURO_PROFIT_MARGIN_RATIO * 100) / 100,
      profitMarginRatio: MAURO_PROFIT_MARGIN_RATIO,
      sales,
      accountPayments,
      accountPaymentsAmount: accountPayments.reduce((sum, payment) => sum + Math.round(payment.amount * 100), 0) / 100
    };
  }
}
