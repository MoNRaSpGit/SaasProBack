import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { PoolConnection } from "mysql2/promise";
import { DatabaseService } from "../../shared/database/database.service";
import { PayAccountDto, SaveAccountDto } from "./dto/joyas-accounts.dto";
import { isValidLabel } from "./joyas.dateUtils";

const money = (value: number) => Math.round(value * 100) / 100;

export type JoyasAccount = {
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

type Row = RowDataPacket & { id: number; name: string; phone: string | null; detail: string | null; amount: string; paid: string; due: string; reminded: string | null; paid_on: string | null };

const day = (column: string) => `DATE_FORMAT(DATE_SUB(${column}, INTERVAL 3 HOUR), '%Y-%m-%d')`;
const PAID_LIMIT = 100;

// "Cuentas" (lo que le deben los clientes): nombre, WhatsApp, deuda y dia de pago. Puede pagar en partes.
@Injectable()
export class JoyasAccountsService {
  constructor(private readonly databaseService: DatabaseService) {}

  // Todas las que deben + las ultimas cobradas. La que vence antes va primero.
  async list(): Promise<{ pending: JoyasAccount[]; paid: JoyasAccount[]; message: string | null }> {
    const select = `SELECT a.id, a.name, a.phone, a.detail, a.amount, DATE_FORMAT(a.due_on, '%Y-%m-%d') AS due, ${day("a.reminded_at")} AS reminded, ${day("a.paid_at")} AS paid_on,
        (SELECT COALESCE(SUM(p.amount), 0) FROM saas_joyas_account_payments p WHERE p.account_id = a.id AND p.deleted_at IS NULL) AS paid
       FROM saas_joyas_accounts a WHERE a.deleted_at IS NULL`;
    const [pending, paid, settings] = await Promise.all([
      this.databaseService.query<Row[]>(`${select} AND a.paid_at IS NULL ORDER BY a.due_on, a.id LIMIT 1000`),
      this.databaseService.query<Row[]>(`${select} AND a.paid_at IS NOT NULL ORDER BY a.paid_at DESC, a.id DESC LIMIT ${PAID_LIMIT}`),
      this.databaseService.query<(RowDataPacket & { account_message: string | null })[]>(`SELECT account_message FROM saas_joyas_settings WHERE id = 1`)
    ]);
    return { pending: pending.map(mapRow), paid: paid.map(mapRow), message: settings[0]?.account_message ?? null };
  }

  async saveMessage(message: string): Promise<void> {
    await this.databaseService.execute(`UPDATE saas_joyas_settings SET account_message = ? WHERE id = 1`, [message.trim() || null]);
  }

  async create(dto: SaveAccountDto): Promise<void> {
    const data = this.clean(dto);
    // requestId unico: si el celu reintenta el mismo pedido no se anota dos veces.
    await this.databaseService.execute(`INSERT IGNORE INTO saas_joyas_accounts (name, phone, amount, detail, due_on, request_id) VALUES (?, ?, ?, ?, ?, ?)`, [
      data.name,
      data.phone,
      dto.amount,
      data.detail,
      dto.dueDate,
      dto.requestId
    ]);
  }

  async update(id: number, dto: SaveAccountDto): Promise<void> {
    const data = this.clean(dto);
    await this.databaseService.withTransaction(async (connection) => {
      const { paid } = await this.lock(connection, id);
      if (dto.amount < paid) throw new BadRequestException("La deuda no puede ser menor a lo que ya pagó.");
      await connection.execute(`UPDATE saas_joyas_accounts SET name = ?, phone = ?, amount = ?, detail = ?, due_on = ? WHERE id = ?`, [data.name, data.phone, dto.amount, data.detail, dto.dueDate, id]);
      await this.settle(connection, id, dto.amount, paid);
    });
  }

  async pay(id: number, dto: PayAccountDto): Promise<void> {
    await this.databaseService.withTransaction(async (connection) => {
      const { amount, paid } = await this.lock(connection, id);
      const [repeated] = await connection.execute<RowDataPacket[]>(`SELECT id FROM saas_joyas_account_payments WHERE request_id = ? LIMIT 1`, [dto.requestId]);
      if (repeated[0]) return;
      if (money(dto.amount) > money(amount - paid)) throw new BadRequestException("Es más de lo que debe.");
      await connection.execute(`INSERT INTO saas_joyas_account_payments (account_id, amount, request_id) VALUES (?, ?, ?)`, [id, dto.amount, dto.requestId]);
      await this.settle(connection, id, amount, money(paid + dto.amount));
    });
  }

  // Se equivoco al marcar el pago: saca el ultimo y la cuenta vuelve a deber.
  async undoLastPayment(id: number): Promise<void> {
    await this.databaseService.withTransaction(async (connection) => {
      const { amount, paid } = await this.lock(connection, id);
      const [last] = await connection.execute<(RowDataPacket & { id: number; amount: string })[]>(
        `SELECT id, amount FROM saas_joyas_account_payments WHERE account_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`,
        [id]
      );
      if (!last[0]) throw new BadRequestException("No hay pagos para deshacer.");
      await connection.execute(`UPDATE saas_joyas_account_payments SET deleted_at = NOW() WHERE id = ?`, [last[0].id]);
      await this.settle(connection, id, amount, money(paid - Number(last[0].amount)));
    });
  }

  async markReminded(id: number): Promise<void> {
    await this.touch(`UPDATE saas_joyas_accounts SET reminded_at = NOW() WHERE id = ? AND deleted_at IS NULL`, id);
  }

  // Solo se elimina si ya no debe nada (pedido del usuario). Queda marcada, no se borra de verdad.
  async remove(id: number): Promise<void> {
    await this.databaseService.withTransaction(async (connection) => {
      const { amount, paid } = await this.lock(connection, id);
      if (paid < amount) throw new BadRequestException(`Tiene un saldo de $ ${Math.round(amount - paid)}. No se puede eliminar hasta que lo pague.`);
      await connection.execute(`UPDATE saas_joyas_accounts SET deleted_at = NOW() WHERE id = ?`, [id]);
    });
  }

  private async touch(sql: string, id: number): Promise<void> {
    const result = await this.databaseService.execute<ResultSetHeader>(sql, [id]);
    if (!result.affectedRows) throw new NotFoundException("Cuenta no encontrada.");
  }

  private clean(dto: SaveAccountDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException("Poné el nombre.");
    if (!isValidLabel(dto.dueDate)) throw new BadRequestException("Fecha inválida.");
    return { name, phone: dto.phone?.trim() || null, detail: dto.detail?.trim() || null };
  }

  private async lock(connection: PoolConnection, id: number): Promise<{ amount: number; paid: number }> {
    const [rows] = await connection.execute<(RowDataPacket & { amount: string })[]>(`SELECT amount FROM saas_joyas_accounts WHERE id = ? AND deleted_at IS NULL FOR UPDATE`, [id]);
    if (!rows[0]) throw new NotFoundException("Cuenta no encontrada.");
    const [sum] = await connection.execute<(RowDataPacket & { paid: string })[]>(`SELECT COALESCE(SUM(amount), 0) AS paid FROM saas_joyas_account_payments WHERE account_id = ? AND deleted_at IS NULL`, [id]);
    return { amount: Number(rows[0].amount), paid: Number(sum[0].paid) };
  }

  private async settle(connection: PoolConnection, id: number, amount: number, paid: number): Promise<void> {
    await connection.execute(`UPDATE saas_joyas_accounts SET paid_at = ${paid >= amount ? "COALESCE(paid_at, NOW())" : "NULL"} WHERE id = ?`, [id]);
  }
}

function mapRow(row: Row): JoyasAccount {
  const total = Number(row.amount);
  const paid = Number(row.paid);
  return { id: row.id, name: row.name, phone: row.phone, detail: row.detail, total, paid, balance: money(total - paid), dueDate: row.due, remindedOn: row.reminded, paidOn: row.paid_on };
}
