import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import { randomBytes } from "node:crypto";
import { DatabaseService } from "../../shared/database/database.service";
import { AddCrujiCategoryDto, CreateCrujiClientDto, CreateCrujiOrderDto, CreateCrujiWebOrderDto, EditCrujiOrderDto, CrujiOrderLineDto, PatchCrujiOrderDto, SaveCrujiProductDto } from "./dto/cruji.dto";
import { TrackCrujiActivityDto } from "./dto/track-cruji-activity.dto";

// CRUJI (restaurante) con tablas propias (18/11/2026). Cada cambio sube la version
// (saas_cruji_meta) y los dispositivos preguntan "cambio algo desde la version N?".
// El estado que ve la app es acotado: pedidos de los ultimos meses (no todo el
// historial), clientes con su saldo calculado, productos y repartidores.
// 18/12/2026 (la app estaba lenta): el estado que se refresca en cada cambio lleva SOLO los pedidos que
// la app usa en el dia: los de hoy (dia comercial), los entregados hoy y los que siguen abiertos (por
// aceptar, en preparacion, en camino). Los pedidos viejos se piden aparte cuando hacen falta:
// Mes (getMonth) y el detalle de un cliente de cuenta corriente (getClientOrders).
const LIGHT_ORDERS = "(o.created_at >= ? OR o.delivered_at >= ? OR o.status IN ('por_aceptar', 'aceptado', 'en_camino'))";
const DAILY_WINDOW = "DATE_SUB(DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-01'), INTERVAL 5 MONTH)";
// Dia comercial de Montevideo (UTC-3, corte 5 am) = hora UTC menos 8 horas. Igual que businessDate() de la app.
const BUSINESS_DAY = "DATE_FORMAT(DATE_SUB(o.created_at, INTERVAL 8 HOUR), '%Y-%m-%d')";

const iso = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%sZ')`;

export type CrujiStateResponse = { ok: boolean; version: number; unchanged?: boolean; state: unknown | null };

// Pedidos de la web (11/12/2026): entran al espacio de Cruji (usuario "cruji", espacio 1).
const WEB_WORKSPACE = 1;
// Salsas de los combos: lo que manda la web -> como se llama en el sistema (igual que cruji.menu.ts del front).
const WEB_SAUCES: Record<string, string> = { ajo: "Salsa de ajo", "búfalo": "Salsa búfalo", bufalo: "Salsa búfalo", mostaza: "Salsa de mostaza" };
// Salsas de los combos (19/12/2026): el producto ya trae la suya; cada salsa elegida es extra, $40
// (igual que el sistema y la web).
const INCLUDED_SAUCES = 0;
const EXTRA_SAUCE_PRICE = 40;
// "Reforzado" (19/12/2026): +$100 en cualquier producto (igual que cruji.menu.ts del front y la web).
const REINFORCED_PRICE = 100;
// "Con papas" de los Sándwiches (27/12/2026). Mismo valor que frontend-cruji y la web.
const FRIES_PRICE = 60;
// Envio de los pedidos web con delivery (19/12/2026). Mismo valor que la web.
const WEB_SHIPPING_PRICE = 60;
const WEB_PER_IP = { max: 5, windowMs: 10 * 60 * 1000 };
const WEB_GLOBAL = { max: 60, windowMs: 60 * 60 * 1000 };

@Injectable()
export class CrujiService {
  private readonly webHits = new Map<string, number[]>();
  private readonly webAll: number[] = [];

  constructor(private readonly databaseService: DatabaseService) {}

  // Pedido hecho desde la web de pedidos: entra "por aceptar" y la caja lo ve como aviso.
  async createWebOrder(dto: CreateCrujiWebOrderDto, ip: string): Promise<{ ok: true; orderNumber: number }> {
    this.checkWebRate(ip);
    const customerName = dto.customerName.trim();
    if (!customerName) throw new BadRequestException("Falta el nombre.");
    if (dto.mode === "delivery" && !(dto.address ?? "").trim()) throw new BadRequestException("Falta la dirección.");

    const products = await this.databaseService.query<(RowDataPacket & { id: string; name: string; price: string; category: string })[]>(
      `SELECT p.id, p.name, p.price, c.name AS category FROM saas_cruji_products p JOIN saas_cruji_categories c ON c.id = p.category_id WHERE p.workspace_id = ? AND p.active = 1`,
      [WEB_WORKSPACE]
    );
    const ingredientRows = await this.databaseService.query<(RowDataPacket & { product_id: string; name: string })[]>(
      `SELECT i.product_id, i.name FROM saas_cruji_product_ingredients i JOIN saas_cruji_products p ON p.id = i.product_id WHERE p.workspace_id = ?`,
      [WEB_WORKSPACE]
    );

    const lines: CrujiOrderLineDto[] = dto.lines.map((input) => {
      const product = products.find((item) => item.name === input.combo.trim());
      if (!product) throw new BadRequestException("Ese combo no está disponible: " + input.combo.slice(0, 40));
      // Opcion "A / B" (papas o aros): la primera es la de siempre; otra se anota "con X".
      const choice = ingredientRows.filter((row) => row.product_id === product.id).map((row) => row.name.split("/").map((value) => value.trim()).filter(Boolean)).find((options) => options.length > 1);
      let swapTo: string | null = null;
      if (choice && input.side) {
        const picked = choice.find((option) => option.toLowerCase() === input.side!.trim().toLowerCase());
        if (!picked) throw new BadRequestException("Esa opción no existe: " + input.side.slice(0, 40));
        if (picked !== choice[0]) swapTo = picked;
      }
      // Una salsa puede repetirse (2 de ajo): se cuenta y se anota "Salsa de ajo x2". Tope: 9 en total.
      const counts = new Map<string, number>();
      for (const sauce of input.sauces ?? []) {
        const label = WEB_SAUCES[sauce.trim().toLowerCase()];
        if (!label) throw new BadRequestException("Esa salsa no existe: " + sauce.slice(0, 30));
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      const sauceTotal = [...counts.values()].reduce((sum, n) => sum + n, 0);
      if (sauceTotal > 9) throw new BadRequestException("Demasiadas salsas en un mismo combo.");
      const sauces = [...counts].map(([label, n]) => (n > 1 ? label + " x" + n : label));
      let name = product.name;
      const withFries = input.withFries === true && product.category === "Sándwiches";
      if (input.reinforced) name += " · reforzado";
      if (withFries) name += " · con papas";
      if (swapTo) name += " · con " + swapTo.toLowerCase();
      if (sauces.length) name += " · " + sauces.map((sauce) => sauce.toLowerCase()).join(", ");
      return {
        productId: product.id,
        name,
        baseName: product.name,
        price: Number(product.price) + Math.max(0, sauceTotal - INCLUDED_SAUCES) * EXTRA_SAUCE_PRICE + (input.reinforced ? REINFORCED_PRICE : 0) + (withFries ? FRIES_PRICE : 0),
        qty: input.qty,
        extras: [...(input.reinforced ? ["Reforzado"] : []), ...(withFries ? ["Papas"] : []), ...(swapTo ? [swapTo] : []), ...sauces],
        removed: swapTo && choice ? [choice[0]] : []
      };
    });

    // El envio va como renglon aparte, igual que en el sistema (es plata del repartidor).
    if (dto.mode === "delivery") lines.push({ productId: "envio", name: "Costo de envío", price: WEB_SHIPPING_PRICE, qty: 1, extras: [], removed: [] });

    const reply = await this.createOrder(WEB_WORKSPACE, {
      channel: "web",
      kind: dto.mode,
      lines,
      note: (dto.note ?? "").trim(),
      clientName: customerName,
      address: dto.mode === "delivery" ? (dto.address ?? "").trim() : "",
      payment: "efectivo"
    });
    return { ok: true, orderNumber: reply.orderNumber };
  }

  // Limite simple (en memoria) para que nadie llene el sistema de pedidos falsos.
  private checkWebRate(ip: string) {
    const now = Date.now();
    const mine = (this.webHits.get(ip) ?? []).filter((time) => now - time < WEB_PER_IP.windowMs);
    while (this.webAll.length && now - this.webAll[0] >= WEB_GLOBAL.windowMs) this.webAll.shift();
    if (mine.length >= WEB_PER_IP.max || this.webAll.length >= WEB_GLOBAL.max) {
      throw new HttpException("Demasiados pedidos seguidos. Probá en unos minutos.", HttpStatus.TOO_MANY_REQUESTS);
    }
    mine.push(now);
    this.webHits.set(ip, mine);
    this.webAll.push(now);
  }

  // Registro interno de uso (para Movimientos): quien entro y que hizo.
  async trackActivity(dto: TrackCrujiActivityDto, userAgent?: string): Promise<void> {
    await this.databaseService.execute(
      `INSERT INTO saas_cruji_activity_log (visitor_id, event, detail, user_agent, occurred_at)
       VALUES (?, ?, ?, ?, UTC_TIMESTAMP())`,
      [dto.visitorId, dto.event, dto.detail?.trim() || null, userAgent?.slice(0, 255) || null]
    );
  }

  // 21/11/2026: cada usuario tiene su espacio (ws = id del usuario) con su propia version.
  // El de "nueva" es la fila id 1; los demas se crean al primer uso (id = ws + 100).
  private async getVersion(ws: number): Promise<number> {
    const rows = await this.databaseService.query<(RowDataPacket & { version: number })[]>(`SELECT version FROM saas_cruji_meta WHERE workspace_id = ?`, [ws]);
    return Number(rows[0]?.version ?? 0);
  }

  private async bump(ws: number, connection?: PoolConnection) {
    const insert = `INSERT IGNORE INTO saas_cruji_meta (id, version, workspace_id) VALUES (?, 0, ?)`;
    const sql = `UPDATE saas_cruji_meta SET version = version + 1 WHERE workspace_id = ?`;
    if (connection) {
      await connection.query(insert, [ws + 100, ws]);
      await connection.query(sql, [ws]);
    } else {
      await this.databaseService.execute(insert, [ws + 100, ws]);
      await this.databaseService.execute(sql, [ws]);
    }
  }

  // ---------------- Lectura ----------------

  async getState(ws: number, since: number | null): Promise<CrujiStateResponse> {
    await this.ensureRegister(ws);
    const version = await this.getVersion(ws);
    if (since !== null && since === version) return { ok: true, version, unchanged: true, state: null };
    const [built, register] = await Promise.all([this.buildState(ws), this.registerState(ws)]);
    return { ok: true, version, state: { ...built, register } };
  }

  private async buildState(ws: number) {
    const boundary = this.businessDayStart();
    const [categories, products, ingredients, couriers, clients, payments, stockRows, orders] = await Promise.all([
      this.databaseService.query<(RowDataPacket & { id: number; name: string })[]>(`SELECT id, name FROM saas_cruji_categories WHERE workspace_id = ? ORDER BY position, id`, [ws]),
      this.databaseService.query<(RowDataPacket & { id: string; category: string; name: string; price: string; cost: string; emoji: string })[]>(
        `SELECT p.id, c.name AS category, p.name, p.price, p.cost, p.emoji
         FROM saas_cruji_products p JOIN saas_cruji_categories c ON c.id = p.category_id
         WHERE p.active = 1 AND p.workspace_id = ? ORDER BY p.position, p.created_at`,
        [ws]
      ),
      this.databaseService.query<(RowDataPacket & { product_id: string; name: string })[]>(
        `SELECT i.product_id, i.name FROM saas_cruji_product_ingredients i JOIN saas_cruji_products p ON p.id = i.product_id WHERE p.workspace_id = ? ORDER BY i.position, i.id`,
        [ws]
      ),
      this.databaseService.query<(RowDataPacket & { id: number; name: string })[]>(`SELECT id, name FROM saas_cruji_couriers WHERE active = 1 AND workspace_id = ? ORDER BY id`, [ws]),
      this.databaseService.query<(RowDataPacket & { id: number; name: string; phone: string; address: string; balance: string })[]>(
        `SELECT c.id, c.name, c.phone, c.address,
                GREATEST(0, COALESCE((SELECT SUM(o.total) FROM saas_cruji_orders o WHERE o.client_id = c.id AND o.payment = 'cuenta' AND o.status <> 'rechazado'), 0)
                          - COALESCE((SELECT SUM(p.amount) FROM saas_cruji_client_payments p WHERE p.client_id = c.id), 0)) AS balance
         FROM saas_cruji_clients c WHERE c.workspace_id = ? ORDER BY c.name`,
        [ws]
      ),
      this.databaseService.query<(RowDataPacket & { client_id: number; paid_at: string; amount: string })[]>(
        `SELECT p.client_id, ${iso("p.paid_at")} AS paid_at, p.amount FROM saas_cruji_client_payments p JOIN saas_cruji_clients c ON c.id = p.client_id WHERE c.workspace_id = ? ORDER BY p.paid_at DESC, p.id DESC`,
        [ws]
      ),
      // Stock de bebidas (01/12/2026): suma de movimientos por producto.
      this.databaseService.query<(RowDataPacket & { product_id: string; qty: string })[]>(
        `SELECT product_id, SUM(delta) AS qty FROM saas_cruji_stock_moves WHERE workspace_id = ? GROUP BY product_id`,
        [ws]
      ),
      this.loadOrders(ws, LIGHT_ORDERS, [boundary, boundary])
    ]);
    const stock: Record<string, number> = {};
    for (const row of stockRows) stock[row.product_id] = Number(row.qty);

    const ingredientsByProduct = new Map<string, string[]>();
    for (const row of ingredients) ingredientsByProduct.set(row.product_id, [...(ingredientsByProduct.get(row.product_id) ?? []), row.name]);
    const paymentsByClient = new Map<number, { date: string; amount: number }[]>();
    for (const row of payments) paymentsByClient.set(row.client_id, [...(paymentsByClient.get(row.client_id) ?? []), { date: row.paid_at, amount: Number(row.amount) }]);

    return {
      stock,
      categories: categories.map((row) => row.name),
      products: products.map((row) => ({
        id: row.id,
        category: row.category,
        name: row.name,
        price: Number(row.price),
        cost: Number(row.cost),
        emoji: row.emoji,
        ingredients: ingredientsByProduct.get(row.id) ?? []
      })),
      couriers: couriers.map((row) => ({ id: row.id, name: row.name })),
      clients: clients.map((row) => ({
        id: row.id,
        name: row.name,
        phone: row.phone,
        address: row.address,
        balance: Number(row.balance),
        payments: paymentsByClient.get(row.id) ?? []
      })),
      orders
    };
  }

  // Pedidos completos (con renglones y extras) que cumplen `where` (sobre el alias "o"). Lo usan el estado
  // liviano, Mes y el detalle de un cliente.
  private async loadOrders(ws: number, where: string, params: (string | number)[], limit = 5000) {
    const [orders, items, mods] = await Promise.all([
      this.databaseService.query<(RowDataPacket & Record<string, unknown>)[]>(
        `SELECT o.id, o.number, o.channel, o.kind, o.status, o.table_no, o.note, o.client_name, o.phone, o.address, o.payment, o.client_id, o.courier_id, o.total, o.cost,
                ${iso("o.created_at")} AS created_at, ${iso("o.delivered_at")} AS delivered_at
         FROM saas_cruji_orders o WHERE o.workspace_id = ? AND ${where} ORDER BY o.created_at, o.number LIMIT ${limit}`,
        [ws, ...params]
      ),
      this.databaseService.query<(RowDataPacket & { id: number; order_id: string; product_id: string | null; name: string; base_name: string | null; price: string; qty: number; note: string | null })[]>(
        `SELECT i.id, i.order_id, i.product_id, i.name, i.base_name, i.price, i.qty, i.note
         FROM saas_cruji_order_items i JOIN saas_cruji_orders o ON o.id = i.order_id
         WHERE o.workspace_id = ? AND ${where} ORDER BY i.order_id, i.position, i.id`,
        [ws, ...params]
      ),
      this.databaseService.query<(RowDataPacket & { item_id: number; kind: string; label: string })[]>(
        `SELECT m.item_id, m.kind, m.label
         FROM saas_cruji_order_item_mods m JOIN saas_cruji_order_items i ON i.id = m.item_id JOIN saas_cruji_orders o ON o.id = i.order_id
         WHERE o.workspace_id = ? AND ${where} ORDER BY m.id`,
        [ws, ...params]
      )
    ]);
    const modsByItem = new Map<number, { extras: string[]; removed: string[] }>();
    for (const row of mods) {
      const entry = modsByItem.get(row.item_id) ?? { extras: [], removed: [] };
      (row.kind === "extra" ? entry.extras : entry.removed).push(row.label);
      modsByItem.set(row.item_id, entry);
    }
    const linesByOrder = new Map<string, unknown[]>();
    for (const row of items) {
      const entry = modsByItem.get(row.id);
      const list = linesByOrder.get(row.order_id) ?? [];
      list.push({
        productId: row.product_id ?? "",
        name: row.name,
        baseName: row.base_name ?? undefined,
        note: row.note ?? undefined,
        price: Number(row.price),
        qty: row.qty,
        extras: entry?.extras ?? [],
        removed: entry?.removed ?? []
      });
      linesByOrder.set(row.order_id, list);
    }
    return orders.map((row) => ({
      id: row.id,
      number: row.number,
      channel: row.channel,
      kind: row.kind,
      status: row.status,
      table: row.table_no ?? null,
      lines: linesByOrder.get(String(row.id)) ?? [],
      note: row.note,
      clientName: row.client_name,
      phone: row.phone,
      address: row.address,
      payment: row.payment,
      clientId: row.client_id ?? null,
      courierId: row.courier_id ?? null,
      total: Number(row.total),
      cost: Number(row.cost),
      createdAt: row.created_at,
      deliveredAt: row.delivered_at ?? null
    }));
  }

  // Mes (18/12/2026): se pide al entrar a la pestaña. Trae los pedidos completos del mes elegido (dia
  // comercial: del 1ro 05:00 de Montevideo = 08:00 UTC) y el total por dia de 6 meses para el grafico.
  async getMonth(ws: number, month: string) {
    const match = /^(\d{4})-(\d{2})$/.exec(month);
    if (!match) throw new BadRequestException("El mes debe ser AAAA-MM.");
    const year = Number(match[1]);
    const monthIndex = Number(match[2]) - 1;
    if (monthIndex < 0 || monthIndex > 11) throw new BadRequestException("Mes inválido.");
    const toSql = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ");
    const start = toSql(new Date(Date.UTC(year, monthIndex, 1, 8, 0, 0)));
    const end = toSql(new Date(Date.UTC(year, monthIndex + 1, 1, 8, 0, 0)));
    const [orders, dailyRows] = await Promise.all([
      this.loadOrders(ws, "o.created_at >= ? AND o.created_at < ?", [start, end]),
      // Total y ganancia por dia comercial, sin el envio (plata del repartidor), sin anulados ni por aceptar.
      this.databaseService.query<(RowDataPacket & { day: string; total: string; profit: string })[]>(
        `SELECT ${BUSINESS_DAY} AS day,
                SUM(o.total - COALESCE(s.ship, 0)) AS total,
                SUM(o.total - COALESCE(s.ship, 0) - o.cost) AS profit
         FROM saas_cruji_orders o
         LEFT JOIN (SELECT i.order_id, SUM(i.price * i.qty) AS ship FROM saas_cruji_order_items i
                    JOIN saas_cruji_orders x ON x.id = i.order_id
                    WHERE x.workspace_id = ? AND x.created_at >= LEAST(?, ${DAILY_WINDOW}) AND i.product_id IS NULL AND i.name = 'Costo de envío'
                    GROUP BY i.order_id) s ON s.order_id = o.id
         WHERE o.workspace_id = ? AND o.created_at >= LEAST(?, ${DAILY_WINDOW}) AND o.status NOT IN ('rechazado', 'por_aceptar')
         GROUP BY day ORDER BY day`,
        [ws, start, ws, start]
      )
    ]);
    const dailyTotals: Record<string, { total: number; profit: number }> = {};
    for (const row of dailyRows) dailyTotals[row.day] = { total: Number(row.total), profit: Number(row.profit) };
    return { ok: true, month, orders, dailyTotals };
  }

  // Cuenta corriente (18/12/2026): todos los pedidos de un cliente, para su detalle y su estado de cuenta.
  async getClientOrders(ws: number, clientId: number) {
    const orders = await this.loadOrders(ws, "o.client_id = ?", [clientId], 1000);
    return { ok: true, orders };
  }

  // Todas las escrituras devuelven el estado fresco (acotado) para que la pantalla se actualice.
  private async fresh(ws: number): Promise<CrujiStateResponse> {
    const [version, built, register] = await Promise.all([this.getVersion(ws), this.buildState(ws), this.registerState(ws)]);
    return { ok: true, version, state: { ...built, register } };
  }

  // ---------------- Pedidos ----------------

  private async linesCost(connection: PoolConnection, lines: CrujiOrderLineDto[]): Promise<number> {
    let cost = 0;
    for (const line of lines) {
      const [rows] = await connection.query<(RowDataPacket & { cost: string })[]>(`SELECT cost FROM saas_cruji_products WHERE id = ?`, [line.productId]);
      cost += (Number(rows[0]?.cost ?? 0) + (line.extraCost ?? 0)) * line.qty;
    }
    return cost;
  }

  // Descuento (03/12/2026): el unico renglon que puede ir en negativo es el de
  // productId "descuento", una sola vez, y el pedido no puede quedar en negativo.
  private checkDiscount(lines: CrujiOrderLineDto[]) {
    const negatives = lines.filter((line) => line.price < 0);
    if (negatives.some((line) => line.productId !== "descuento" || line.qty !== 1) || negatives.length > 1) {
      throw new BadRequestException("Solo el descuento puede restar.");
    }
    if (lines.reduce((sum, line) => sum + line.price * line.qty, 0) < 0) throw new BadRequestException("El descuento no puede ser mayor que el pedido.");
  }

  private async insertLines(connection: PoolConnection, orderId: string, lines: CrujiOrderLineDto[]) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const [item] = await connection.query<ResultSetHeader>(
        `INSERT INTO saas_cruji_order_items (order_id, position, product_id, name, base_name, price, qty, note)
         VALUES (?, ?, (SELECT id FROM saas_cruji_products WHERE id = ?), ?, ?, ?, ?, ?)`,
        [orderId, i, line.productId, line.name, line.baseName ?? null, line.price, line.qty, line.note?.trim() || null]
      );
      for (const label of line.extras ?? []) await connection.query(`INSERT INTO saas_cruji_order_item_mods (item_id, kind, label) VALUES (?, 'extra', ?)`, [item.insertId, label]);
      for (const label of line.removed ?? []) await connection.query(`INSERT INTO saas_cruji_order_item_mods (item_id, kind, label) VALUES (?, 'removed', ?)`, [item.insertId, label]);
    }
  }

  // ---------------- Stock de bebidas (01/12/2026) ----------------
  // Se controlan los productos de la categoria "Bebidas". El stock de un producto es
  // la suma de sus movimientos. Los de un pedido se reajustan solos (idempotente):
  // lo que el pedido deberia haber descontado menos lo que ya descontó. Un pedido
  // anulado/rechazado devuelve todo. Nunca bloquea una venta: puede quedar en negativo.
  private async syncOrderStock(connection: PoolConnection, ws: number, orderId: string) {
    const [orderRows] = await connection.query<(RowDataPacket & { status: string })[]>(`SELECT status FROM saas_cruji_orders WHERE id = ? AND workspace_id = ?`, [orderId, ws]);
    if (!orderRows[0]) return;
    const wanted = new Map<string, number>();
    if (orderRows[0].status !== "rechazado") {
      const [lines] = await connection.query<(RowDataPacket & { product_id: string; qty: string })[]>(
        `SELECT i.product_id, SUM(i.qty) AS qty
         FROM saas_cruji_order_items i
         JOIN saas_cruji_products p ON p.id = i.product_id
         JOIN saas_cruji_categories c ON c.id = p.category_id
         WHERE i.order_id = ? AND LOWER(c.name) = 'bebidas'
         GROUP BY i.product_id`,
        [orderId]
      );
      for (const row of lines) wanted.set(row.product_id, -Number(row.qty));
    }
    const [done] = await connection.query<(RowDataPacket & { product_id: string; delta: string })[]>(
      `SELECT product_id, SUM(delta) AS delta FROM saas_cruji_stock_moves WHERE order_id = ? GROUP BY product_id`,
      [orderId]
    );
    const applied = new Map<string, number>();
    for (const row of done) applied.set(row.product_id, Number(row.delta));
    const reason = orderRows[0].status === "rechazado" ? "anulacion" : applied.size > 0 ? "edicion" : "venta";
    for (const productId of new Set([...wanted.keys(), ...applied.keys()])) {
      const diff = (wanted.get(productId) ?? 0) - (applied.get(productId) ?? 0);
      if (diff !== 0) {
        await connection.query(`INSERT INTO saas_cruji_stock_moves (workspace_id, product_id, delta, reason, order_id) VALUES (?, ?, ?, ?, ?)`, [ws, productId, diff, reason, orderId]);
      }
    }
  }

  // "Editar" de la pestaña Stock: la clienta cuenta y dice cuantas hay. Se guarda
  // como un movimiento "ajuste" por la diferencia.
  async setStock(ws: number, productId: string, qty: number): Promise<CrujiStateResponse> {
    await this.databaseService.withTransaction(async (connection) => {
      const [found] = await connection.query<RowDataPacket[]>(
        `SELECT p.id FROM saas_cruji_products p JOIN saas_cruji_categories c ON c.id = p.category_id
         WHERE p.id = ? AND p.active = 1 AND p.workspace_id = ? AND LOWER(c.name) = 'bebidas'`,
        [productId, ws]
      );
      if (!found[0]) throw new NotFoundException("Esa bebida no existe.");
      const [current] = await connection.query<(RowDataPacket & { qty: string | null })[]>(
        `SELECT SUM(delta) AS qty FROM saas_cruji_stock_moves WHERE workspace_id = ? AND product_id = ? FOR UPDATE`,
        [ws, productId]
      );
      const diff = qty - Number(current[0]?.qty ?? 0);
      if (diff !== 0) {
        await connection.query(`INSERT INTO saas_cruji_stock_moves (workspace_id, product_id, delta, reason) VALUES (?, ?, ?, 'ajuste')`, [ws, productId, diff]);
        await this.bump(ws, connection);
      }
    });
    return this.fresh(ws);
  }

  // Cambia el medio de pago de un pedido (19/12/2026). Cuenta corriente: se vincula al cliente por
  // nombre (lo crea si no existe). Cualquier otro medio: se desvincula de la cuenta.
  private async changeOrderPayment(connection: PoolConnection, ws: number, id: string, payment: string, clientName?: string) {
    const [rows] = await connection.query<(RowDataPacket & { client_name: string; phone: string; address: string; client_id: number | null })[]>(
      `SELECT client_name, phone, address, client_id FROM saas_cruji_orders WHERE id = ? AND workspace_id = ?`,
      [id, ws]
    );
    const order = rows[0];
    if (!order) return;
    if (payment !== "cuenta") {
      await connection.query(`UPDATE saas_cruji_orders SET payment = ?, client_id = NULL WHERE id = ? AND workspace_id = ?`, [payment, id, ws]);
      return;
    }
    const name = (clientName ?? order.client_name ?? "").trim();
    if (!name) throw new BadRequestException("Para cuenta corriente elegí o escribí el nombre del cliente.");
    const [found] = await connection.query<(RowDataPacket & { id: number; name: string })[]>(
      `SELECT id, name FROM saas_cruji_clients WHERE workspace_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`,
      [ws, name]
    );
    let clientId = found[0]?.id ?? null;
    if (!clientId) {
      const [created] = await connection.query<ResultSetHeader>(
        `INSERT INTO saas_cruji_clients (name, phone, address, workspace_id) VALUES (?, ?, ?, ?)`,
        [name, order.phone ?? "", order.address ?? "", ws]
      );
      clientId = created.insertId;
    }
    await connection.query(`UPDATE saas_cruji_orders SET payment = 'cuenta', client_id = ?, client_name = ? WHERE id = ? AND workspace_id = ?`, [clientId, found[0]?.name ?? name, id, ws]);
  }

  // Editar pedido (20/11/2026): reemplaza los productos y recalcula total y costo.
  // No se puede editar un pedido rechazado/anulado.
  async editOrder(ws: number, id: string, dto: EditCrujiOrderDto): Promise<CrujiStateResponse> {
    await this.databaseService.withTransaction(async (connection) => {
      const [rows] = await connection.query<(RowDataPacket & { status: string })[]>(`SELECT status FROM saas_cruji_orders WHERE id = ? AND workspace_id = ? FOR UPDATE`, [id, ws]);
      if (!rows[0]) throw new NotFoundException("Pedido no encontrado.");
      if (rows[0].status === "rechazado") throw new BadRequestException("Ese pedido está anulado.");
      this.checkDiscount(dto.lines);
      const total = dto.lines.reduce((sum, line) => sum + line.price * line.qty, 0);
      const cost = await this.linesCost(connection, dto.lines);
      await connection.query(`DELETE m FROM saas_cruji_order_item_mods m JOIN saas_cruji_order_items i ON i.id = m.item_id WHERE i.order_id = ?`, [id]);
      await connection.query(`DELETE FROM saas_cruji_order_items WHERE order_id = ?`, [id]);
      await this.insertLines(connection, id, dto.lines);
      await connection.query(`UPDATE saas_cruji_orders SET total = ?, cost = ? WHERE id = ?`, [total, cost, id]);
      if (dto.payment) await this.changeOrderPayment(connection, ws, id, dto.payment, dto.clientName);
      await this.syncOrderStock(connection, ws, id);
      await this.bump(ws, connection);
    });
    return this.fresh(ws);
  }

  async createOrder(ws: number, dto: CreateCrujiOrderDto): Promise<CrujiStateResponse & { orderNumber: number; orderId: string }> {
    this.checkDiscount(dto.lines);
    // 09/12/2026: el numero de pedido arranca en 1 con cada caja (al cerrar la caja, sola a la
    // hora del corte o a mano, empieza de nuevo). La caja abierta se bloquea mientras se calcula
    // el numero, asi dos pedidos a la vez nunca reciben el mismo.
    await this.ensureRegister(ws);
    const created = await this.databaseService.withTransaction(async (connection) => {
      const [sessionRows] = await connection.query<(RowDataPacket & { id: number })[]>(
        `SELECT id FROM saas_cruji_register_sessions WHERE closed_at IS NULL AND workspace_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [ws]
      );
      if (!sessionRows[0]) throw new BadRequestException("No hay caja abierta.");
      const sessionId = Number(sessionRows[0].id);
      const [numberRows] = await connection.query<(RowDataPacket & { next: number })[]>(
        `SELECT COALESCE(MAX(number), 0) + 1 AS next FROM saas_cruji_orders WHERE workspace_id = ? AND created_at >= (SELECT opened_at FROM saas_cruji_register_sessions WHERE id = ?)`,
        [ws, sessionId]
      );
      const number = Number(numberRows[0].next);
      const total = dto.lines.reduce((sum, line) => sum + line.price * line.qty, 0);

      // Costo: el de cada producto en el menu (los renglones de un producto borrado cuentan 0).
      const cost = await this.linesCost(connection, dto.lines);

      // Cuenta corriente: el cliente elegido, o el que coincide por nombre; si no existe, se crea.
      let clientId: number | null = null;
      if ((dto.payment ?? "efectivo") === "cuenta") {
        const name = (dto.clientName ?? "").trim();
        if (dto.clientId) {
          const [found] = await connection.query<(RowDataPacket & { id: number })[]>(`SELECT id FROM saas_cruji_clients WHERE id = ? AND workspace_id = ?`, [dto.clientId, ws]);
          clientId = found[0]?.id ?? null;
        }
        if (!clientId && name) {
          const [found] = await connection.query<(RowDataPacket & { id: number })[]>(`SELECT id FROM saas_cruji_clients WHERE workspace_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`, [ws, name]);
          if (found[0]) clientId = found[0].id;
          else {
            const [created] = await connection.query<ResultSetHeader>(`INSERT INTO saas_cruji_clients (name, phone, address, workspace_id) VALUES (?, ?, ?, ?)`, [name, dto.phone ?? "", dto.address ?? "", ws]);
            clientId = created.insertId;
          }
        }
        if (!clientId) throw new BadRequestException("Para cuenta corriente elegí o escribí el nombre del cliente.");
      }

      // El id lleva la caja (s<caja>) porque el numero se repite de una caja a otra; los pedidos
      // anteriores a este cambio conservan su id de siempre (o<n>). Los otros espacios llevan sufijo de espacio.
      const id = ws === 2 ? `o${number}s${sessionId}` : `o${number}s${sessionId}w${ws}`;
      await connection.query(
        `INSERT INTO saas_cruji_orders (id, number, channel, kind, status, table_no, note, client_name, phone, address, payment, client_id, total, cost, created_at, workspace_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), ?)`,
        [
          id,
          number,
          dto.channel,
          dto.kind,
          // Lo que levanta la mesa lo acepta la caja; lo que ingresa la caja entra aceptado.
          dto.channel === "mesa" || dto.channel === "web" ? "por_aceptar" : "aceptado",
          dto.table ?? null,
          (dto.note ?? "").trim(),
          (dto.clientName ?? "").trim(),
          (dto.phone ?? "").trim(),
          (dto.address ?? "").trim(),
          dto.payment ?? "efectivo",
          clientId,
          total,
          cost,
          ws
        ]
      );
      await this.insertLines(connection, id, dto.lines);
      await this.syncOrderStock(connection, ws, id);
      await this.bump(ws, connection);
      return { number, id };
    });
    return { ...(await this.fresh(ws)), orderNumber: created.number, orderId: created.id };
  }

  async patchOrder(ws: number, id: string, dto: PatchCrujiOrderDto): Promise<CrujiStateResponse> {
    let result: ResultSetHeader;
    if (dto.action === "accept") {
      result = await this.databaseService.execute<ResultSetHeader>(`UPDATE saas_cruji_orders SET status = 'aceptado' WHERE id = ? AND workspace_id = ? AND status = 'por_aceptar'`, [id, ws]);
    } else if (dto.action === "reject") {
      result = await this.databaseService.execute<ResultSetHeader>(`UPDATE saas_cruji_orders SET status = 'rechazado' WHERE id = ? AND workspace_id = ? AND status = 'por_aceptar'`, [id, ws]);
    } else if (dto.action === "cancel") {
      // Anular (20/11/2026): cualquier pedido no anulado pasa a rechazado (deja de sumar).
      result = await this.databaseService.execute<ResultSetHeader>(`UPDATE saas_cruji_orders SET status = 'rechazado' WHERE id = ? AND workspace_id = ? AND status <> 'rechazado'`, [id, ws]);
    } else if (dto.action === "kind") {
      if (!dto.kind) throw new BadRequestException("Falta mostrador o delivery.");
      // Solo mientras se prepara; si pasa a mostrador se le saca el repartidor.
      result = await this.databaseService.execute<ResultSetHeader>(
        `UPDATE saas_cruji_orders SET kind = ?, courier_id = NULL WHERE id = ? AND workspace_id = ? AND status = 'aceptado' AND kind <> 'salon'`,
        [dto.kind, id, ws]
      );
    } else if (dto.action === "courier") {
      if (!dto.courierId) throw new BadRequestException("Falta el repartidor.");
      const couriers = await this.databaseService.query<(RowDataPacket & { id: number })[]>(`SELECT id FROM saas_cruji_couriers WHERE id = ? AND active = 1 AND workspace_id = ?`, [dto.courierId, ws]);
      if (!couriers[0]) throw new BadRequestException("Ese repartidor no existe.");
      result = await this.databaseService.execute<ResultSetHeader>(
        `UPDATE saas_cruji_orders SET courier_id = ?, status = 'en_camino' WHERE id = ? AND workspace_id = ? AND status IN ('aceptado','en_camino')`,
        [dto.courierId, id, ws]
      );
    } else if (dto.action === "sent") {
      // Enviado (17/12/2026): modo simple, pasa a "en camino" sin elegir repartidor.
      result = await this.databaseService.execute<ResultSetHeader>(
        `UPDATE saas_cruji_orders SET status = 'en_camino' WHERE id = ? AND workspace_id = ? AND status = 'aceptado'`,
        [id, ws]
      );
    } else {
      result = await this.databaseService.execute<ResultSetHeader>(
        `UPDATE saas_cruji_orders SET status = 'entregado', delivered_at = UTC_TIMESTAMP() WHERE id = ? AND workspace_id = ? AND status IN ('aceptado','en_camino')`,
        [id, ws]
      );
    }
    if (result.affectedRows === 0) {
      const exists = await this.databaseService.query<RowDataPacket[]>(`SELECT id FROM saas_cruji_orders WHERE id = ? AND workspace_id = ?`, [id, ws]);
      if (!exists[0]) throw new NotFoundException("Pedido no encontrado.");
      // El pedido ya cambio de estado en otro dispositivo: no se pisa, se devuelve lo actual.
      return this.fresh(ws);
    }
    // Anular o rechazar devuelve las bebidas al stock.
    if (dto.action === "reject" || dto.action === "cancel") {
      await this.databaseService.withTransaction(async (connection) => this.syncOrderStock(connection, ws, id));
    }
    await this.bump(ws);
    return this.fresh(ws);
  }

  // ---------------- Clientes de cuenta corriente ----------------

  async createClient(ws: number, dto: CreateCrujiClientDto): Promise<CrujiStateResponse> {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException("Poné el nombre del cliente.");
    const existing = await this.databaseService.query<RowDataPacket[]>(`SELECT id FROM saas_cruji_clients WHERE workspace_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`, [ws, name]);
    if (existing[0]) throw new BadRequestException("Ya existe un cliente con ese nombre.");
    await this.databaseService.execute(`INSERT INTO saas_cruji_clients (name, phone, address, workspace_id) VALUES (?, ?, ?, ?)`, [name, (dto.phone ?? "").trim(), (dto.address ?? "").trim(), ws]);
    await this.bump(ws);
    return this.fresh(ws);
  }

  async registerPayment(ws: number, clientId: number, amount: number): Promise<CrujiStateResponse> {
    const exists = await this.databaseService.query<RowDataPacket[]>(`SELECT id FROM saas_cruji_clients WHERE id = ? AND workspace_id = ?`, [clientId, ws]);
    if (!exists[0]) throw new NotFoundException("Cliente no encontrado.");
    await this.databaseService.execute(`INSERT INTO saas_cruji_client_payments (client_id, amount, paid_at) VALUES (?, ?, UTC_TIMESTAMP())`, [clientId, amount]);
    await this.bump(ws);
    return this.fresh(ws);
  }

  // ---------------- Productos y categorias ----------------

  private async categoryId(connection: PoolConnection, ws: number, name: string): Promise<number> {
    const clean = name.trim();
    const [found] = await connection.query<(RowDataPacket & { id: number })[]>(`SELECT id FROM saas_cruji_categories WHERE workspace_id = ? AND LOWER(name) = LOWER(?) LIMIT 1`, [ws, clean]);
    if (found[0]) return found[0].id;
    const [position] = await connection.query<(RowDataPacket & { next: number })[]>(`SELECT COALESCE(MAX(position), -1) + 1 AS next FROM saas_cruji_categories WHERE workspace_id = ?`, [ws]);
    const [created] = await connection.query<ResultSetHeader>(`INSERT INTO saas_cruji_categories (name, position, workspace_id) VALUES (?, ?, ?)`, [clean, position[0].next, ws]);
    return created.insertId;
  }

  private async saveIngredients(connection: PoolConnection, productId: string, ingredients: string[] | undefined) {
    await connection.query(`DELETE FROM saas_cruji_product_ingredients WHERE product_id = ?`, [productId]);
    const clean = (ingredients ?? []).map((item) => item.trim()).filter(Boolean);
    for (let i = 0; i < clean.length; i++) {
      await connection.query(`INSERT INTO saas_cruji_product_ingredients (product_id, position, name) VALUES (?, ?, ?)`, [productId, i, clean[i]]);
    }
  }

  async createProduct(ws: number, dto: SaveCrujiProductDto): Promise<CrujiStateResponse> {
    await this.databaseService.withTransaction(async (connection) => {
      const categoryId = await this.categoryId(connection, ws, dto.category);
      const id = `p${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
      const [position] = await connection.query<(RowDataPacket & { next: number })[]>(`SELECT COALESCE(MAX(position), -1) + 1 AS next FROM saas_cruji_products WHERE workspace_id = ?`, [ws]);
      await connection.query(`INSERT INTO saas_cruji_products (id, category_id, name, price, cost, emoji, position, workspace_id) VALUES (?, ?, ?, ?, ?, '🍽', ?, ?)`, [
        id,
        categoryId,
        dto.name.trim(),
        dto.price,
        Math.min(dto.cost ?? 0, dto.price),
        position[0].next,
        ws
      ]);
      await this.saveIngredients(connection, id, dto.ingredients);
      await this.bump(ws, connection);
    });
    return this.fresh(ws);
  }

  async updateProduct(ws: number, id: string, dto: SaveCrujiProductDto): Promise<CrujiStateResponse> {
    await this.databaseService.withTransaction(async (connection) => {
      const [exists] = await connection.query<RowDataPacket[]>(`SELECT id FROM saas_cruji_products WHERE id = ? AND active = 1 AND workspace_id = ?`, [id, ws]);
      if (!exists[0]) throw new NotFoundException("Producto no encontrado.");
      const categoryId = await this.categoryId(connection, ws, dto.category);
      await connection.query(`UPDATE saas_cruji_products SET category_id = ?, name = ?, price = ?, cost = COALESCE(?, cost) WHERE id = ?`, [
        categoryId,
        dto.name.trim(),
        dto.price,
        dto.cost === undefined ? null : Math.min(dto.cost, dto.price),
        id
      ]);
      await this.saveIngredients(connection, id, dto.ingredients);
      await this.bump(ws, connection);
    });
    return this.fresh(ws);
  }

  async deleteProduct(ws: number, id: string): Promise<CrujiStateResponse> {
    const result = await this.databaseService.execute<ResultSetHeader>(`UPDATE saas_cruji_products SET active = 0 WHERE id = ? AND active = 1 AND workspace_id = ?`, [id, ws]);
    if (result.affectedRows === 0) throw new NotFoundException("Producto no encontrado.");
    await this.bump(ws);
    return this.fresh(ws);
  }

  async addCategory(ws: number, dto: AddCrujiCategoryDto): Promise<CrujiStateResponse> {
    await this.databaseService.withTransaction(async (connection) => {
      await this.categoryId(connection, ws, dto.name);
      await this.bump(ws, connection);
    });
    return this.fresh(ws);
  }
  // ---------------- Caja (19/11/2026) ----------------
  // Un turno de caja abierto a la vez. Se cierra a mano o solo a las 5 am de
  // Montevideo (08:00 UTC): el primer pedido de estado despues de esa hora lo
  // cierra y abre uno nuevo vacio.

  private businessDayStart(now = new Date()): string {
    // 20/11/2026: corte pasado de las 3 a las 5 am de Montevideo (08:00 UTC).
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 8, 0, 0));
    if (now.getTime() < start.getTime()) start.setUTCDate(start.getUTCDate() - 1);
    return start.toISOString().slice(0, 19).replace("T", " ");
  }

  private async ensureRegister(ws: number): Promise<void> {
    const boundary = this.businessDayStart();
    const check = `SELECT id, opened_at < ? AS stale FROM saas_cruji_register_sessions WHERE closed_at IS NULL AND workspace_id = ? ORDER BY id DESC LIMIT 1`;
    const rows = await this.databaseService.query<(RowDataPacket & { id: number; stale: number })[]>(check, [boundary, ws]);
    if (rows[0] && !Number(rows[0].stale)) return;
    await this.databaseService.withTransaction(async (connection) => {
      const [open] = await connection.query<(RowDataPacket & { id: number; stale: number })[]>(check + " FOR UPDATE", [boundary, ws]);
      if (open[0] && !Number(open[0].stale)) return;
      if (open[0]) {
        await connection.query(`UPDATE saas_cruji_register_sessions SET closed_at = ?, closed_by = 'auto' WHERE closed_at IS NULL AND workspace_id = ?`, [boundary, ws]);
      }
      await connection.query(`INSERT INTO saas_cruji_register_sessions (opened_at, opening_amount, workspace_id) VALUES (?, 0, ?)`, [boundary, ws]);
      await this.bump(ws, connection);
    });
  }

  private async currentRegisterId(ws: number): Promise<number> {
    await this.ensureRegister(ws);
    const rows = await this.databaseService.query<(RowDataPacket & { id: number })[]>(
      `SELECT id FROM saas_cruji_register_sessions WHERE closed_at IS NULL AND workspace_id = ? ORDER BY id DESC LIMIT 1`,
      [ws]
    );
    if (!rows[0]) throw new BadRequestException("No hay caja abierta.");
    return rows[0].id;
  }

  private async registerState(ws: number) {
    const sessions = await this.databaseService.query<(RowDataPacket & { id: number; opened_at: string; opening_amount: string; opening_set: number })[]>(
      `SELECT id, ${iso("opened_at")} AS opened_at, opening_amount, opening_set FROM saas_cruji_register_sessions WHERE closed_at IS NULL AND workspace_id = ? ORDER BY id DESC LIMIT 1`,
      [ws]
    );
    const session = sessions[0];
    if (!session) return null;
    const expenses = await this.databaseService.query<(RowDataPacket & { id: number; description: string; amount: string; created_at: string })[]>(
      `SELECT id, description, amount, ${iso("created_at")} AS created_at FROM saas_cruji_register_expenses WHERE session_id = ? ORDER BY id`,
      [session.id]
    );
    return {
      id: session.id,
      openedAt: session.opened_at,
      openingAmount: Number(session.opening_amount),
      openingSet: Boolean(session.opening_set),
      expenses: expenses.map((row) => ({ id: row.id, description: row.description, amount: Number(row.amount), createdAt: row.created_at }))
    };
  }

  async setOpening(ws: number, amount: number): Promise<CrujiStateResponse> {
    const id = await this.currentRegisterId(ws);
    await this.databaseService.execute(`UPDATE saas_cruji_register_sessions SET opening_amount = ?, opening_set = 1 WHERE id = ?`, [amount, id]);
    await this.bump(ws);
    return this.fresh(ws);
  }

  async addExpense(ws: number, description: string, amount: number): Promise<CrujiStateResponse> {
    const id = await this.currentRegisterId(ws);
    await this.databaseService.execute(
      `INSERT INTO saas_cruji_register_expenses (session_id, description, amount, created_at) VALUES (?, ?, ?, UTC_TIMESTAMP())`,
      [id, description.trim(), amount]
    );
    await this.bump(ws);
    return this.fresh(ws);
  }

  async deleteExpense(ws: number, expenseId: number): Promise<CrujiStateResponse> {
    const id = await this.currentRegisterId(ws);
    const result = await this.databaseService.execute<ResultSetHeader>(`DELETE FROM saas_cruji_register_expenses WHERE id = ? AND session_id = ?`, [expenseId, id]);
    if (result.affectedRows === 0) throw new NotFoundException("Gasto no encontrado.");
    await this.bump(ws);
    return this.fresh(ws);
  }

  // Repartidores (18/12/2026): solo se cambia el nombre; el pedido sigue ligado por id.
  async renameCourier(ws: number, id: number, name: string): Promise<CrujiStateResponse> {
    const clean = name.trim();
    if (!clean) throw new BadRequestException("Poné un nombre.");
    const result = await this.databaseService.execute<ResultSetHeader>(
      `UPDATE saas_cruji_couriers SET name = ? WHERE id = ? AND workspace_id = ? AND active = 1`,
      [clean, id, ws]
    );
    if (!result.affectedRows) throw new BadRequestException("Ese repartidor no existe.");
    await this.bump(ws);
    return this.fresh(ws);
  }

  // Cierre manual: cierra el turno y abre uno nuevo vacio desde ahora.
  async closeRegister(ws: number): Promise<CrujiStateResponse> {
    await this.ensureRegister(ws);
    await this.databaseService.withTransaction(async (connection) => {
      await connection.query(`UPDATE saas_cruji_register_sessions SET closed_at = UTC_TIMESTAMP(), closed_by = 'manual' WHERE closed_at IS NULL AND workspace_id = ?`, [ws]);
      await connection.query(`INSERT INTO saas_cruji_register_sessions (opened_at, opening_amount, workspace_id) VALUES (UTC_TIMESTAMP(), 0, ?)`, [ws]);
      await this.bump(ws, connection);
    });
    return this.fresh(ws);
  }
}
