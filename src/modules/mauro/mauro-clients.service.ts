import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { PoolConnection } from "mysql2/promise";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { CreateMauroClientDto } from "./dto/create-mauro-client.dto";
import { CreateMauroCreditSaleDto, CreateMauroAccountPaymentDto } from "./dto/create-mauro-credit.dto";
import { MauroService } from "./mauro.service";
import { MauroAccountEntry, MauroAccountPayment, MauroClient } from "./mauro.types";

type MauroClientRow = RowDataPacket & {
  id: number;
  name: string;
  phone: string | null;
  address: string | null;
  created_at: string | Date;
  deleted_at: string | Date | null;
};

type MauroAccountEntryRow = RowDataPacket & {
  id: number;
  client_id: number;
  sale_id: number | null;
  total: string | number;
  items: string;
  created_at: string | Date;
  closed_by_payment_id: number | null;
  voided_at: string | Date | null;
};

type MauroAccountPaymentRow = RowDataPacket & {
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

function mapClient(row: MauroClientRow): MauroClient {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    address: row.address,
    createdAt: toIsoString(row.created_at),
    deletedAt: row.deleted_at ? toIsoString(row.deleted_at) : null
  };
}

function mapAccountEntry(row: MauroAccountEntryRow): MauroAccountEntry {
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

function mapPayment(row: MauroAccountPaymentRow): MauroAccountPayment {
  return {
    id: row.id,
    clientId: row.client_id,
    amount: Number(row.amount),
    createdAt: toIsoString(row.created_at),
    closedByPaymentId: row.closed_by_payment_id,
    voided: row.voided_at !== null
  };
}

// Las cuentas de plata se comparan en centesimos (enteros).
const toCents = (value: string | number) => Math.round(Number(value) * 100);

// "Abierto" = todavia forma parte de la cuenta que se ve en pantalla.
const OPEN = "closed_by_payment_id IS NULL AND voided_at IS NULL";

// Clientes / cuenta corriente de Mauro (rehecho el 27/11/2026, pedido
// explicito: "que quede el historial, que no haya inconsistencias").
//  - La cuenta es una lista de movimientos: boletas (fiados) y pagos.
//  - El saldo SIEMPRE se calcula de esa lista, nunca se guarda aparte.
//  - Nada se borra: cuando un pago deja la cuenta en cero, todo lo abierto
//    queda cerrado por ese pago y solo se ve en el historial.
//  - Cada escritura bloquea primero la fila del cliente, asi dos
//    dispositivos no pueden pisarse el saldo.
@Injectable()
export class MauroClientsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly mauroService: MauroService
  ) {}

  async listClients(): Promise<MauroClient[]> {
    const rows = await this.databaseService.query<MauroClientRow[]>(
      `SELECT * FROM saas_mauro_clients WHERE deleted_at IS NULL ORDER BY name ASC`
    );
    return rows.map(mapClient);
  }

  async createClient(dto: CreateMauroClientDto): Promise<MauroClient> {
    const result = await this.databaseService.execute<ResultSetHeader>(
      `INSERT INTO saas_mauro_clients (name, phone, address) VALUES (?, ?, ?)`,
      [dto.name.trim(), dto.phone?.trim() || null, dto.address?.trim() || null]
    );
    const rows = await this.databaseService.query<MauroClientRow[]>(
      `SELECT * FROM saas_mauro_clients WHERE id = ?`,
      [result.insertId]
    );
    return mapClient(rows[0]);
  }

  // Borrado logico: sale de la lista pero queda en el historial. Nunca si
  // todavia hay saldo.
  async deleteClient(clientId: number): Promise<MauroClient> {
    return this.databaseService.withTransaction(async (connection) => {
      const client = await this.lockClient(connection, clientId);
      if ((await this.balanceCents(connection, clientId)) !== 0) {
        throw new BadRequestException("No se puede borrar: el cliente todavía tiene saldo en la cuenta.");
      }
      await connection.execute(`UPDATE saas_mauro_clients SET deleted_at = NOW() WHERE id = ?`, [clientId]);
      return client;
    });
  }

  async listAccountEntries(clientId?: number): Promise<MauroAccountEntry[]> {
    const rows = await this.databaseService.query<MauroAccountEntryRow[]>(
      `SELECT * FROM saas_mauro_account_entries WHERE ${OPEN} ${clientId ? "AND client_id = ?" : ""} ORDER BY created_at DESC, id DESC`,
      clientId ? [clientId] : []
    );
    return rows.map(mapAccountEntry);
  }

  async listPayments(): Promise<MauroAccountPayment[]> {
    const rows = await this.databaseService.query<MauroAccountPaymentRow[]>(
      `SELECT * FROM saas_mauro_account_payments WHERE ${OPEN} ORDER BY created_at DESC, id DESC`
    );
    return rows.map(mapPayment);
  }

  // Todo lo que paso, incluso cuentas ya saldadas y clientes borrados.
  async getHistory(): Promise<{ clients: MauroClient[]; entries: MauroAccountEntry[]; payments: MauroAccountPayment[] }> {
    const [clients, entries, payments] = await Promise.all([
      this.databaseService.query<MauroClientRow[]>(`SELECT * FROM saas_mauro_clients ORDER BY name ASC`),
      this.databaseService.query<MauroAccountEntryRow[]>(`SELECT * FROM saas_mauro_account_entries ORDER BY created_at ASC, id ASC`),
      this.databaseService.query<MauroAccountPaymentRow[]>(`SELECT * FROM saas_mauro_account_payments ORDER BY created_at ASC, id ASC`)
    ]);
    return { clients: clients.map(mapClient), entries: entries.map(mapAccountEntry), payments: payments.map(mapPayment) };
  }

  // Fiar: la venta y la boleta se guardan juntas o no se guarda nada.
  async createCreditSale(dto: CreateMauroCreditSaleDto): Promise<{ item: MauroAccountEntry; clientName: string; duplicated: boolean }> {
    return this.databaseService.withTransaction(async (connection) => {
      const client = await this.lockClient(connection, dto.clientId);

      const [previous] = await connection.execute<MauroAccountEntryRow[]>(
        `SELECT * FROM saas_mauro_account_entries WHERE request_id = ?`,
        [dto.requestId]
      );
      if (previous[0]) {
        if (previous[0].client_id !== dto.clientId) {
          throw new ConflictException("Esa venta ya se anotó a otro cliente.");
        }
        return { item: mapAccountEntry(previous[0]), clientName: client.name, duplicated: true };
      }

      const sale = await this.mauroService.insertSale(connection, { paymentMethod: "credito", items: dto.items });
      const items = dto.items.map((item) => ({ productName: item.name.trim(), quantity: item.quantity, unitPrice: item.price }));
      const [result] = await connection.execute<ResultSetHeader>(
        `INSERT INTO saas_mauro_account_entries (client_id, sale_id, total, items, request_id) VALUES (?, ?, ?, ?, ?)`,
        [dto.clientId, sale.id, sale.totalAmount, JSON.stringify(items), dto.requestId]
      );
      return { item: await this.getEntry(connection, result.insertId), clientName: client.name, duplicated: false };
    });
  }

  // Pago total o parcial. settle = "Saldar cuenta": el monto tiene que ser
  // exactamente el saldo (si cambio mientras tanto, se avisa y no se cobra).
  async registerPayment(dto: CreateMauroAccountPaymentDto) {
    return this.databaseService.withTransaction(async (connection) => {
      const client = await this.lockClient(connection, dto.clientId);
      const amountCents = toCents(dto.amount);

      const [previous] = await connection.execute<MauroAccountPaymentRow[]>(
        `SELECT * FROM saas_mauro_account_payments WHERE request_id = ?`,
        [dto.requestId]
      );
      if (previous[0]) {
        if (previous[0].client_id !== dto.clientId || toCents(previous[0].amount) !== amountCents) {
          throw new ConflictException("Ese pago ya estaba registrado con otros datos. Revisá la cuenta.");
        }
        const balanceAfter = (await this.balanceCents(connection, dto.clientId)) / 100;
        return { payment: mapPayment(previous[0]), clientName: client.name, balanceAfter, duplicated: true };
      }

      const balance = await this.balanceCents(connection, dto.clientId);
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
        `INSERT INTO saas_mauro_account_payments (client_id, amount, request_id) VALUES (?, ?, ?)`,
        [dto.clientId, amountCents / 100, dto.requestId]
      );
      const paymentId = result.insertId;

      if (amountCents === balance) {
        for (const table of ["saas_mauro_account_entries", "saas_mauro_account_payments"]) {
          await connection.execute(
            `UPDATE ${table} SET closed_by_payment_id = ? WHERE client_id = ? AND closed_by_payment_id IS NULL`,
            [paymentId, dto.clientId]
          );
        }
      }

      const [rows] = await connection.execute<MauroAccountPaymentRow[]>(`SELECT * FROM saas_mauro_account_payments WHERE id = ?`, [
        paymentId
      ]);
      return { payment: mapPayment(rows[0]), clientName: client.name, balanceAfter: (balance - amountCents) / 100, duplicated: false };
    });
  }

  private async lockClient(connection: PoolConnection, clientId: number): Promise<MauroClient> {
    const [rows] = await connection.execute<MauroClientRow[]>(
      `SELECT * FROM saas_mauro_clients WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
      [clientId]
    );
    if (!rows[0]) {
      throw new NotFoundException("Cliente no encontrado.");
    }
    return mapClient(rows[0]);
  }

  private async balanceCents(connection: PoolConnection, clientId: number): Promise<number> {
    const [rows] = await connection.execute<(RowDataPacket & { charged: string; paid: string })[]>(
      `SELECT
         (SELECT COALESCE(SUM(total), 0) FROM saas_mauro_account_entries WHERE client_id = ? AND ${OPEN}) AS charged,
         (SELECT COALESCE(SUM(amount), 0) FROM saas_mauro_account_payments WHERE client_id = ? AND ${OPEN}) AS paid`,
      [clientId, clientId]
    );
    return toCents(rows[0].charged) - toCents(rows[0].paid);
  }

  private async getEntry(connection: PoolConnection, entryId: number): Promise<MauroAccountEntry> {
    const [rows] = await connection.execute<MauroAccountEntryRow[]>(`SELECT * FROM saas_mauro_account_entries WHERE id = ?`, [entryId]);
    return mapAccountEntry(rows[0]);
  }
}
