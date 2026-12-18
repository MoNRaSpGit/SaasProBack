import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { PoolConnection } from "mysql2/promise";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { CreateMarketClientDto } from "./dto/create-market-client.dto";
import { CreateMarketCreditSaleDto, CreateMarketAccountPaymentDto } from "./dto/create-market-credit.dto";
import { MarketService } from "./market.service";
import { MarketEventsService } from "./market-events.service";
import { MarketShiftsService } from "./market-shifts.service";
import { tenantTable } from "./market-schema";
import { MarketAccountEntry, MarketAccountPayment, MarketClient, MarketUser } from "./market.types";

type MarketClientRow = RowDataPacket & {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  created_at: string | Date;
  deleted_at: string | Date | null;
};

type MarketAccountEntryRow = RowDataPacket & {
  id: number;
  client_id: number;
  sale_id: number | null;
  total: string | number;
  items: string;
  created_at: string | Date;
  closed_by_payment_id: number | null;
  voided_at: string | Date | null;
};

type MarketAccountPaymentRow = RowDataPacket & {
  id: number;
  client_id: number;
  amount: string | number;
  created_at: string | Date;
  closed_by_payment_id: number | null;
  voided_at: string | Date | null;
};

function toIsoString(value: string | Date) {
  return value instanceof Date ? value.toISOString() : value;
}

function mapClient(row: MarketClientRow): MarketClient {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    address: row.address,
    createdAt: toIsoString(row.created_at),
    deletedAt: row.deleted_at ? toIsoString(row.deleted_at) : null
  };
}

function mapAccountEntry(row: MarketAccountEntryRow): MarketAccountEntry {
  const items = typeof row.items === "string" ? JSON.parse(row.items) : row.items;
  return {
    id: row.id,
    clientId: row.client_id,
    saleId: row.sale_id,
    total: Number(row.total),
    items: items ?? [],
    createdAt: toIsoString(row.created_at),
    closedByPaymentId: row.closed_by_payment_id,
    voided: row.voided_at !== null
  };
}

function mapPayment(row: MarketAccountPaymentRow): MarketAccountPayment {
  return {
    id: row.id,
    clientId: row.client_id,
    amount: Number(row.amount),
    createdAt: toIsoString(row.created_at),
    closedByPaymentId: row.closed_by_payment_id,
    voided: row.voided_at !== null
  };
}

// Nombres de las tablas de UN cliente (el id sale de la sesion).
function tables(tenantId: number) {
  return {
    clients: tenantTable(tenantId, "clients"),
    entries: tenantTable(tenantId, "account_entries"),
    payments: tenantTable(tenantId, "account_payments")
  };
}

// Las cuentas de plata se comparan en centesimos (enteros).
const toCents = (value: string | number) => Math.round(Number(value) * 100);

// "Abierto" = todavia forma parte de la cuenta que se ve en pantalla.
const OPEN = "closed_by_payment_id IS NULL AND voided_at IS NULL";

// Clientes / cuenta corriente de Market (portado de Mauro/Piloto; rehecho el 27/11/2026, pedido
// explicito: "que quede el historial, que no haya inconsistencias").
//  - La cuenta es una lista de movimientos: boletas (fiados) y pagos.
//  - El saldo SIEMPRE se calcula de esa lista, nunca se guarda aparte.
//  - Nada se borra: cuando un pago deja la cuenta en cero, todo lo abierto
//    queda cerrado por ese pago y solo se ve en el historial.
//  - Cada escritura bloquea primero la fila del cliente, asi dos
//    dispositivos no pueden pisarse el saldo.
@Injectable()
export class MarketClientsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly marketService: MarketService,
    private readonly eventsService: MarketEventsService,
    private readonly shiftsService: MarketShiftsService
  ) {}

  async listClients(user: MarketUser): Promise<MarketClient[]> {
    const T = tables(user.tenantId);
    const rows = await this.databaseService.query<MarketClientRow[]>(
      `SELECT * FROM ${T.clients} WHERE deleted_at IS NULL ORDER BY name ASC`
    );
    return rows.map(mapClient);
  }

  async createClient(user: MarketUser, dto: CreateMarketClientDto): Promise<MarketClient> {
    const T = tables(user.tenantId);
    const result = await this.databaseService.execute<ResultSetHeader>(
      `INSERT INTO ${T.clients} (name, phone, address) VALUES (?, ?, ?)`,
      [dto.name.trim(), dto.phone?.trim() || null, dto.address?.trim() || null]
    );
    const rows = await this.databaseService.query<MarketClientRow[]>(
      `SELECT * FROM ${T.clients} WHERE id = ?`,
      [result.insertId]
    );
    await this.eventsService.log(user, "client_created", `Alta de cliente: ${dto.name.trim()}`);
    return mapClient(rows[0]);
  }

  // Borrado logico: sale de la lista pero queda en el historial. Nunca si
  // todavia hay saldo.
  async deleteClient(user: MarketUser, clientId: number): Promise<MarketClient> {
    const T = tables(user.tenantId);
    const deleted = await this.databaseService.withTransaction(async (connection) => {
      const client = await this.lockClient(connection, T, clientId);
      if ((await this.balanceCents(connection, T, clientId)) !== 0) {
        throw new BadRequestException("No se puede borrar: el cliente todavía tiene saldo en la cuenta.");
      }
      await connection.execute(`UPDATE ${T.clients} SET deleted_at = NOW() WHERE id = ?`, [clientId]);
      return client;
    });
    await this.eventsService.log(user, "client_deleted", `Cliente borrado: ${deleted.name}`);
    return deleted;
  }

  async listAccountEntries(user: MarketUser, clientId?: number): Promise<MarketAccountEntry[]> {
    const T = tables(user.tenantId);
    const rows = await this.databaseService.query<MarketAccountEntryRow[]>(
      `SELECT * FROM ${T.entries} WHERE ${OPEN} ${clientId ? "AND client_id = ?" : ""} ORDER BY created_at DESC, id DESC`,
      clientId ? [clientId] : []
    );
    return rows.map(mapAccountEntry);
  }

  async listPayments(user: MarketUser): Promise<MarketAccountPayment[]> {
    const T = tables(user.tenantId);
    const rows = await this.databaseService.query<MarketAccountPaymentRow[]>(
      `SELECT * FROM ${T.payments} WHERE ${OPEN} ORDER BY created_at DESC, id DESC`
    );
    return rows.map(mapPayment);
  }

  // Todo lo que paso, incluso cuentas ya saldadas y clientes borrados.
  async getHistory(user: MarketUser): Promise<{ clients: MarketClient[]; entries: MarketAccountEntry[]; payments: MarketAccountPayment[] }> {
    const T = tables(user.tenantId);
    const [clients, entries, payments] = await Promise.all([
      this.databaseService.query<MarketClientRow[]>(`SELECT * FROM ${T.clients} ORDER BY name ASC`),
      this.databaseService.query<MarketAccountEntryRow[]>(`SELECT * FROM ${T.entries} ORDER BY created_at ASC, id ASC`),
      this.databaseService.query<MarketAccountPaymentRow[]>(`SELECT * FROM ${T.payments} ORDER BY created_at ASC, id ASC`)
    ]);
    return { clients: clients.map(mapClient), entries: entries.map(mapAccountEntry), payments: payments.map(mapPayment) };
  }

  // Fiar: la venta y la boleta se guardan juntas o no se guarda nada.
  async createCreditSale(user: MarketUser, dto: CreateMarketCreditSaleDto): Promise<{ item: MarketAccountEntry; clientName: string; duplicated: boolean }> {
    const T = tables(user.tenantId);
    const shiftSessionId = await this.shiftsService.sessionIdForSale(user);
    const result = await this.databaseService.withTransaction(async (connection) => {
      const client = await this.lockClient(connection, T, dto.clientId);

      const [previous] = await connection.execute<MarketAccountEntryRow[]>(
        `SELECT * FROM ${T.entries} WHERE request_id = ?`,
        [dto.requestId]
      );
      if (previous[0]) {
        if (previous[0].client_id !== dto.clientId) {
          throw new ConflictException("Esa venta ya se anotó a otro cliente.");
        }
        return { item: mapAccountEntry(previous[0]), clientName: client.name, duplicated: true };
      }

      const sale = await this.marketService.insertSale(connection, user, { paymentMethod: "credito", items: dto.items }, shiftSessionId);
      const items = dto.items.map((item) => ({ productName: item.name.trim(), quantity: item.quantity, unitPrice: item.price }));
      const [result] = await connection.execute<ResultSetHeader>(
        `INSERT INTO ${T.entries} (client_id, sale_id, total, items, request_id) VALUES (?, ?, ?, ?, ?)`,
        [dto.clientId, sale.id, sale.totalAmount, JSON.stringify(items), dto.requestId]
      );
      return { item: await this.getEntry(connection, T, result.insertId), clientName: client.name, duplicated: false };
    });
    if (!result.duplicated) {
      this.eventsService.clearLiveCart(user);
      await this.eventsService.log(user, "credit_sale", `Fiado a ${result.clientName}: $${result.item.total}`);
    }
    return result;
  }

  // Pago total o parcial. settle = "Saldar cuenta": el monto tiene que ser
  // exactamente el saldo (si cambio mientras tanto, se avisa y no se cobra).
  async registerPayment(user: MarketUser, dto: CreateMarketAccountPaymentDto) {
    const T = tables(user.tenantId);
    const shiftSessionId = await this.shiftsService.sessionIdForSale(user);
    const result = await this.databaseService.withTransaction(async (connection) => {
      const client = await this.lockClient(connection, T, dto.clientId);
      const amountCents = toCents(dto.amount);

      const [previous] = await connection.execute<MarketAccountPaymentRow[]>(
        `SELECT * FROM ${T.payments} WHERE request_id = ?`,
        [dto.requestId]
      );
      if (previous[0]) {
        if (previous[0].client_id !== dto.clientId || toCents(previous[0].amount) !== amountCents) {
          throw new ConflictException("Ese pago ya estaba registrado con otros datos. Revisá la cuenta.");
        }
        const balanceAfter = (await this.balanceCents(connection, T, dto.clientId)) / 100;
        return { payment: mapPayment(previous[0]), clientName: client.name, balanceAfter, duplicated: true };
      }

      const balance = await this.balanceCents(connection, T, dto.clientId);
      if (balance <= 0) {
        throw new ConflictException("La cuenta ya está en cero.");
      }
      if (dto.settle && amountCents !== balance) {
        throw new ConflictException(`La cuenta cambió: ahora debe $${balance / 100}. Revisá y volvé a intentar.`);
      }
      if (amountCents > balance) {
        throw new BadRequestException(`El pago no puede ser mayor a lo que debe ($${balance / 100}).`);
      }

      const [result] = await connection.execute<ResultSetHeader>(
        `INSERT INTO ${T.payments} (client_id, amount, request_id, shift_session_id, user_name) VALUES (?, ?, ?, ?, ?)`,
        [dto.clientId, amountCents / 100, dto.requestId, shiftSessionId, user.fullName || user.username]
      );
      const paymentId = result.insertId;

      if (amountCents === balance) {
        for (const table of [T.entries, T.payments]) {
          await connection.execute(
            `UPDATE ${table} SET closed_by_payment_id = ? WHERE client_id = ? AND closed_by_payment_id IS NULL`,
            [paymentId, dto.clientId]
          );
        }
      }

      const [rows] = await connection.execute<MarketAccountPaymentRow[]>(`SELECT * FROM ${T.payments} WHERE id = ?`, [
        paymentId
      ]);
      return { payment: mapPayment(rows[0]), clientName: client.name, balanceAfter: (balance - amountCents) / 100, duplicated: false };
    });
    if (!result.duplicated) {
      const rest = result.balanceAfter === 0 ? "cuenta saldada" : `queda debiendo $${result.balanceAfter}`;
      await this.eventsService.log(user, "account_payment", `Cobro de cuenta: ${result.clientName} pagó $${dto.amount} (${rest})`);
    }
    return result;
  }

  private async lockClient(connection: PoolConnection, T: ReturnType<typeof tables>, clientId: number): Promise<MarketClient> {
    const [rows] = await connection.execute<MarketClientRow[]>(
      `SELECT * FROM ${T.clients} WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
      [clientId]
    );
    if (!rows[0]) {
      throw new NotFoundException("Cliente no encontrado.");
    }
    return mapClient(rows[0]);
  }

  private async balanceCents(connection: PoolConnection, T: ReturnType<typeof tables>, clientId: number): Promise<number> {
    const [rows] = await connection.execute<(RowDataPacket & { charged: string; paid: string })[]>(
      `SELECT
         (SELECT COALESCE(SUM(total), 0) FROM ${T.entries} WHERE client_id = ? AND ${OPEN}) AS charged,
         (SELECT COALESCE(SUM(amount), 0) FROM ${T.payments} WHERE client_id = ? AND ${OPEN}) AS paid`,
      [clientId, clientId]
    );
    return toCents(rows[0].charged) - toCents(rows[0].paid);
  }

  private async getEntry(connection: PoolConnection, T: ReturnType<typeof tables>, entryId: number): Promise<MarketAccountEntry> {
    const [rows] = await connection.execute<MarketAccountEntryRow[]>(`SELECT * FROM ${T.entries} WHERE id = ?`, [entryId]);
    return mapAccountEntry(rows[0]);
  }
}
