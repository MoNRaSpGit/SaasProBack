import { Injectable, Logger } from "@nestjs/common";
import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { tenantTable } from "./market-schema";
import type { MarketEvent, MarketUser } from "./market.types";

export type LiveCartItem = { name: string; quantity: number; price: number };
type LiveCart = { userName: string; items: LiveCartItem[]; updatedAt: number };

// Los carritos en vivo viven SOLO en memoria (no se guardan): son lo que el operario esta
// escaneando ahora mismo. Un carrito que no se actualiza por 2 minutos se considera abandonado.
const LIVE_CART_TTL_MS = 2 * 60 * 1000;

// Monitoreo (solo admin): historial de cambios importantes + lo que se esta escaneando en vivo.
@Injectable()
export class MarketEventsService {
  private readonly logger = new Logger(MarketEventsService.name);
  private readonly liveCarts = new Map<string, LiveCart>();

  constructor(private readonly databaseService: DatabaseService) {}

  // Anota un cambio importante. NUNCA tira error: el monitoreo no puede trabar una venta ni una edicion.
  async log(user: MarketUser, kind: string, summary: string): Promise<void> {
    try {
      await this.databaseService.execute(
        `INSERT INTO ${tenantTable(user.tenantId, "events")} (kind, summary, user_name) VALUES (?, ?, ?)`,
        [kind, summary.slice(0, 240), user.fullName || user.username]
      );
    } catch (error) {
      this.logger.warn(`No se pudo anotar el evento ${kind}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // sinceId: devuelve solo lo nuevo (poco trafico cuando se consulta seguido).
  async list(tenantId: number, sinceId?: number, limit = 100): Promise<MarketEvent[]> {
    const safeLimit = Math.min(Math.max(limit, 1), 300);
    const rows = await this.databaseService.query<(RowDataPacket & { id: number; kind: string; summary: string; user_name: string | null; created_at: string })[]>(
      `SELECT id, kind, summary, user_name, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
       FROM ${tenantTable(tenantId, "events")} ${sinceId ? "WHERE id > ?" : ""} ORDER BY id DESC LIMIT ${safeLimit}`,
      sinceId ? [sinceId] : []
    );
    return rows.map((row) => ({ id: Number(row.id), kind: row.kind, summary: row.summary, userName: row.user_name, createdAt: `${row.created_at}Z` }));
  }

  setLiveCart(user: MarketUser, items: LiveCartItem[]): void {
    const key = `${user.tenantId}:${user.userId}`;
    if (!items.length) {
      this.liveCarts.delete(key);
      return;
    }
    this.liveCarts.set(key, { userName: user.fullName || user.username, items, updatedAt: Date.now() });
  }

  clearLiveCart(user: MarketUser): void {
    this.liveCarts.delete(`${user.tenantId}:${user.userId}`);
  }

  getLiveCarts(tenantId: number): { userName: string; items: LiveCartItem[]; updatedAt: string }[] {
    const now = Date.now();
    const result: { userName: string; items: LiveCartItem[]; updatedAt: string }[] = [];
    for (const [key, cart] of this.liveCarts) {
      if (now - cart.updatedAt > LIVE_CART_TTL_MS) {
        this.liveCarts.delete(key);
        continue;
      }
      if (key.startsWith(`${tenantId}:`)) result.push({ userName: cart.userName, items: cart.items, updatedAt: new Date(cart.updatedAt).toISOString() });
    }
    return result;
  }
}
