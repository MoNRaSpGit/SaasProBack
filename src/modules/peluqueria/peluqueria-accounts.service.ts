import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { PoolConnection } from "mysql2/promise";
import { DatabaseService } from "../../shared/database/database.service";
import { PayPeluqueriaAccountDto, SavePeluqueriaAccountDto } from "./dto/peluqueria-accounts.dto";
import { PeluqueriaService } from "./peluqueria.service";

export type PeluqueriaAccount = {
  id: number;
  name: string;
  phone: string | null;
  detail: string | null;
  total: number;
  paid: number;
  balance: number;
  dueDate: string;
  // Dia (Montevideo) del ultimo aviso por WhatsApp y del pago final.
  remindedOn: string | null;
  paidOn: string | null;
};

type Row = RowDataPacket & { id: number; name: string; phone: string | null; detail: string | null; amount: number; paid: string; due: string; reminded: string | null; paid_on: string | null };
type Owner = { id: number; salonId: number };

const day = (column: string) => `DATE_FORMAT(DATE_SUB(${column}, INTERVAL 3 HOUR), '%Y-%m-%d')`;
const isRealDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

// "Cuenta corriente" del local (30/12/2026): lo que le deben los clientes, con pagos en partes. Mismo
// funcionamiento que las Cuentas de Joyas. TODO va filtrado por el local de la sesion (owner.salonId).
@Injectable()
export class PeluqueriaAccountsService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly peluqueriaService: PeluqueriaService
  ) {}

  async list(owner: Owner): Promise<{ pending: PeluqueriaAccount[]; paid: PeluqueriaAccount[]; message: string | null }> {
    const message = await this.requireEnabled(owner.salonId);
    const select = `SELECT a.id, a.name, a.phone, a.detail, a.amount, DATE_FORMAT(a.due_on, '%Y-%m-%d') AS due, ${day("a.reminded_at")} AS reminded, ${day("a.paid_at")} AS paid_on,
        (SELECT COALESCE(SUM(p.amount), 0) FROM saas_peluqueria_account_payments p WHERE p.account_id = a.id AND p.deleted_at IS NULL) AS paid
       FROM saas_peluqueria_accounts a WHERE a.salon_id = ? AND a.deleted_at IS NULL`;
    const [pending, paid] = await Promise.all([
      this.databaseService.query<Row[]>(`${select} AND a.paid_at IS NULL ORDER BY a.due_on, a.id LIMIT 1000`, [owner.salonId]),
      this.databaseService.query<Row[]>(`${select} AND a.paid_at IS NOT NULL ORDER BY a.paid_at DESC, a.id DESC LIMIT 100`, [owner.salonId])
    ]);
    return { pending: pending.map(mapRow), paid: paid.map(mapRow), message };
  }

  async saveMessage(owner: Owner, message: string): Promise<void> {
    await this.requireEnabled(owner.salonId);
    await this.databaseService.execute(`UPDATE saas_peluqueria_salons SET account_message = ? WHERE id = ?`, [message.trim() || null, owner.salonId]);
    await this.peluqueriaService.logEvent(owner.salonId, owner.id, "account_message");
  }

  async create(owner: Owner, dto: SavePeluqueriaAccountDto): Promise<void> {
    await this.requireEnabled(owner.salonId);
    const data = this.clean(dto);
    // requestId unico: si el celu reintenta el mismo pedido no se anota dos veces.
    const result = await this.databaseService.execute<ResultSetHeader>(
      `INSERT IGNORE INTO saas_peluqueria_accounts (salon_id, name, phone, amount, detail, due_on, request_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [owner.salonId, data.name, data.phone, dto.amount, data.detail, dto.dueDate, dto.requestId]
    );
    if (result.affectedRows === 1) await this.peluqueriaService.logEvent(owner.salonId, owner.id, "account_added", `${data.name} debe $${dto.amount}`);
  }

  async update(owner: Owner, id: number, dto: SavePeluqueriaAccountDto): Promise<void> {
    await this.requireEnabled(owner.salonId);
    const data = this.clean(dto);
    await this.databaseService.withTransaction(async (connection) => {
      const { paid } = await this.lock(connection, owner.salonId, id);
      if (dto.amount < paid) throw new BadRequestException("La deuda no puede ser menor a lo que ya pagó.");
      await connection.execute(`UPDATE saas_peluqueria_accounts SET name = ?, phone = ?, amount = ?, detail = ?, due_on = ? WHERE id = ?`, [data.name, data.phone, dto.amount, data.detail, dto.dueDate, id]);
      await this.settle(connection, id, dto.amount, paid);
    });
    await this.peluqueriaService.logEvent(owner.salonId, owner.id, "account_edited", `${data.name} debe $${dto.amount}`);
  }

  async pay(owner: Owner, id: number, dto: PayPeluqueriaAccountDto): Promise<void> {
    await this.requireEnabled(owner.salonId);
    const name = await this.databaseService.withTransaction(async (connection) => {
      const account = await this.lock(connection, owner.salonId, id);
      const [repeated] = await connection.execute<RowDataPacket[]>(`SELECT id FROM saas_peluqueria_account_payments WHERE account_id = ? AND request_id = ? LIMIT 1`, [id, dto.requestId]);
      if (repeated[0]) return null;
      if (dto.amount > account.amount - account.paid) throw new BadRequestException("Es más de lo que debe.");
      await connection.execute(`INSERT INTO saas_peluqueria_account_payments (account_id, amount, request_id) VALUES (?, ?, ?)`, [id, dto.amount, dto.requestId]);
      await this.settle(connection, id, account.amount, account.paid + dto.amount);
      return account.name;
    });
    if (name) await this.peluqueriaService.logEvent(owner.salonId, owner.id, "account_paid", `${name} pagó $${dto.amount}`);
  }

  // Se equivoco al marcar el pago: saca el ultimo y la cuenta vuelve a deber.
  async undoLastPayment(owner: Owner, id: number): Promise<void> {
    await this.requireEnabled(owner.salonId);
    const detail = await this.databaseService.withTransaction(async (connection) => {
      const account = await this.lock(connection, owner.salonId, id);
      const [last] = await connection.execute<(RowDataPacket & { id: number; amount: number })[]>(
        `SELECT id, amount FROM saas_peluqueria_account_payments WHERE account_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`,
        [id]
      );
      if (!last[0]) throw new BadRequestException("No hay pagos para deshacer.");
      await connection.execute(`UPDATE saas_peluqueria_account_payments SET deleted_at = NOW() WHERE id = ?`, [last[0].id]);
      await this.settle(connection, id, account.amount, account.paid - Number(last[0].amount));
      return `${account.name} ($${Number(last[0].amount)})`;
    });
    await this.peluqueriaService.logEvent(owner.salonId, owner.id, "account_undo", detail);
  }

  async markReminded(owner: Owner, id: number): Promise<void> {
    await this.requireEnabled(owner.salonId);
    const result = await this.databaseService.execute<ResultSetHeader>(`UPDATE saas_peluqueria_accounts SET reminded_at = NOW() WHERE id = ? AND salon_id = ? AND deleted_at IS NULL`, [id, owner.salonId]);
    if (!result.affectedRows) throw new NotFoundException("Cuenta no encontrada.");
    await this.peluqueriaService.logEvent(owner.salonId, owner.id, "account_reminded");
  }

  // Solo se elimina si ya no debe nada (como en Joyas). Queda marcada, no se borra de verdad.
  async remove(owner: Owner, id: number): Promise<void> {
    await this.requireEnabled(owner.salonId);
    const name = await this.databaseService.withTransaction(async (connection) => {
      const account = await this.lock(connection, owner.salonId, id);
      if (account.paid < account.amount) throw new BadRequestException(`Tiene un saldo de $${account.amount - account.paid}. No se puede eliminar hasta que lo pague.`);
      await connection.execute(`UPDATE saas_peluqueria_accounts SET deleted_at = NOW() WHERE id = ?`, [id]);
      return account.name;
    });
    await this.peluqueriaService.logEvent(owner.salonId, owner.id, "account_removed", name);
  }

  // Devuelve de paso el mensaje de cobro del local.
  private async requireEnabled(salonId: number): Promise<string | null> {
    const rows = await this.databaseService.query<(RowDataPacket & { accounts_enabled: number; account_message: string | null })[]>(
      `SELECT accounts_enabled, account_message FROM saas_peluqueria_salons WHERE id = ? LIMIT 1`,
      [salonId]
    );
    if (!rows[0]?.accounts_enabled) throw new ForbiddenException("La cuenta corriente no está activada en este local.");
    return rows[0].account_message;
  }

  private clean(dto: SavePeluqueriaAccountDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException("Poné el nombre.");
    if (!isRealDate(dto.dueDate)) throw new BadRequestException("Fecha inválida.");
    return { name, phone: dto.phone?.trim() || null, detail: dto.detail?.trim() || null };
  }

  private async lock(connection: PoolConnection, salonId: number, id: number): Promise<{ name: string; amount: number; paid: number }> {
    const [rows] = await connection.execute<(RowDataPacket & { name: string; amount: number })[]>(
      `SELECT name, amount FROM saas_peluqueria_accounts WHERE id = ? AND salon_id = ? AND deleted_at IS NULL FOR UPDATE`,
      [id, salonId]
    );
    if (!rows[0]) throw new NotFoundException("Cuenta no encontrada.");
    const [sum] = await connection.execute<(RowDataPacket & { paid: string })[]>(`SELECT COALESCE(SUM(amount), 0) AS paid FROM saas_peluqueria_account_payments WHERE account_id = ? AND deleted_at IS NULL`, [id]);
    return { name: rows[0].name, amount: Number(rows[0].amount), paid: Number(sum[0].paid) };
  }

  private async settle(connection: PoolConnection, id: number, amount: number, paid: number): Promise<void> {
    await connection.execute(`UPDATE saas_peluqueria_accounts SET paid_at = ${paid >= amount ? "COALESCE(paid_at, NOW())" : "NULL"} WHERE id = ?`, [id]);
  }
}

function mapRow(row: Row): PeluqueriaAccount {
  const total = Number(row.amount);
  const paid = Number(row.paid);
  return { id: row.id, name: row.name, phone: row.phone, detail: row.detail, total, paid, balance: total - paid, dueDate: row.due, remindedOn: row.reminded, paidOn: row.paid_on };
}
