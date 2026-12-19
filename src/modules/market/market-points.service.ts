import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { CreatePointsClientDto } from "./dto/points.dto";
import { MarketEventsService } from "./market-events.service";
import { tenantTable } from "./market-schema";
import type { MarketPointsAward, MarketPointsClient, MarketUser } from "./market.types";

// Puntos (19/12/2026, pedido explicito para Mauro): el cliente que "reclama sus puntos" se elige al
// cobrar y suma puntos por la compra. Lista PROPIA de clientes (nombre + telefono), separada de la
// cuenta corriente para que no se confunda con fiar.
// Regla provisoria: 1 punto cada PESOS_PER_POINT de la venta (redondeo para abajo).
export const PESOS_PER_POINT = 100;

type ClientRow = RowDataPacket & { id: number; name: string; phone: string | null; points: number; created_at: string };
const COLUMNS = `id, name, phone, points, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s') AS created_at`;
const map = (row: ClientRow): MarketPointsClient => ({ id: row.id, name: row.name, phone: row.phone, points: Number(row.points), createdAt: `${row.created_at}Z` });
const normalizePhone = (phone: string) => phone.replace(/\D/g, "").replace(/^598/, "0").slice(0, 20);

@Injectable()
export class MarketPointsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly eventsService: MarketEventsService
  ) {}

  async listClients(user: MarketUser, search?: string): Promise<MarketPointsClient[]> {
    const table = tenantTable(user.tenantId, "points_clients");
    const text = search?.trim();
    if (!text) {
      const rows = await this.databaseService.query<ClientRow[]>(`SELECT ${COLUMNS} FROM ${table} ORDER BY points DESC, name ASC LIMIT 300`);
      return rows.map(map);
    }
    const digits = normalizePhone(text);
    const rows = await this.databaseService.query<ClientRow[]>(
      `SELECT ${COLUMNS} FROM ${table} WHERE name LIKE ? ${digits.length >= 3 ? "OR phone_norm LIKE ?" : ""} ORDER BY points DESC, name ASC LIMIT 50`,
      digits.length >= 3 ? [`%${text}%`, `%${digits}%`] : [`%${text}%`]
    );
    return rows.map(map);
  }

  async createClient(user: MarketUser, dto: CreatePointsClientDto): Promise<MarketPointsClient> {
    const table = tenantTable(user.tenantId, "points_clients");
    const name = dto.name.trim();
    const phone = dto.phone?.trim() || null;
    const phoneNorm = phone ? normalizePhone(phone) : null;
    if (phoneNorm !== null && phoneNorm.length < 6) throw new BadRequestException("Teléfono inválido.");
    try {
      const result = await this.databaseService.execute<ResultSetHeader>(`INSERT INTO ${table} (name, phone, phone_norm) VALUES (?, ?, ?)`, [name, phone, phoneNorm]);
      await this.eventsService.log(user, "points_client", `Cliente de puntos nuevo: ${name}${phone ? " (" + phone + ")" : ""}`);
      const rows = await this.databaseService.query<ClientRow[]>(`SELECT ${COLUMNS} FROM ${table} WHERE id = ?`, [result.insertId]);
      return map(rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") throw new ConflictException("Ya hay un cliente de puntos con ese teléfono.");
      throw error;
    }
  }

  // Suma los puntos de una venta. Idempotente: la misma venta no suma dos veces (sale_id unico).
  async awardForSale(user: MarketUser, clientId: number, saleId: number, total: number): Promise<MarketPointsAward> {
    const clients = tenantTable(user.tenantId, "points_clients");
    const moves = tenantTable(user.tenantId, "points_moves");
    const added = Math.max(0, Math.floor(total / PESOS_PER_POINT));
    return this.databaseService.withTransaction(async (connection) => {
      const [rows] = await connection.execute<ClientRow[]>(`SELECT ${COLUMNS} FROM ${clients} WHERE id = ? FOR UPDATE`, [clientId]);
      const client = rows[0];
      if (!client) throw new NotFoundException("Cliente de puntos no encontrado.");
      const [already] = await connection.execute<(RowDataPacket & { delta: number; balance_after: number })[]>(
        `SELECT delta, balance_after FROM ${moves} WHERE sale_id = ? LIMIT 1`,
        [saleId]
      );
      if (already[0]) {
        const after = Number(already[0].balance_after);
        return { clientId, clientName: client.name, before: after - Number(already[0].delta), added: Number(already[0].delta), after };
      }
      const before = Number(client.points);
      const after = before + added;
      await connection.execute(`UPDATE ${clients} SET points = ? WHERE id = ?`, [after, clientId]);
      await connection.execute(
        `INSERT INTO ${moves} (client_id, sale_id, delta, balance_after, reason, user_name) VALUES (?, ?, ?, ?, ?, ?)`,
        [clientId, saleId, added, after, `Compra de $${total}`, user.fullName || user.username]
      );
      return { clientId, clientName: client.name, before, added, after };
    });
  }
}
