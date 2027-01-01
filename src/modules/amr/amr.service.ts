import { BadGatewayException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { AmrEngineService, AmrHistory } from "./amr-engine.service";
import { montevideoNow } from "./amr.rules";
import { AmrCard, AmrSpace } from "./amr.types";

const MAX_MESSAGES_PER_CHAT = 40;
const MAX_CARDS = 60;
// Tope de todos los links juntos: el asistente se paga por uso.
const GLOBAL_DAILY_LIMIT = Number(process.env.AMR_DAILY_MAX || 400);
const tooMany = (message: string) => new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);

@Injectable()
export class AmrService {
  private readonly logger = new Logger(AmrService.name);
  private readonly busy = new Set<string>();

  constructor(
    private readonly db: DatabaseService,
    private readonly engine: AmrEngineService
  ) {}

  private async getSpace(code: string): Promise<AmrSpace> {
    const rows = /^[A-Za-z0-9_-]{12,40}$/.test(code)
      ? await this.db.query<RowDataPacket[]>("SELECT id, business_json, catalog, version, daily_limit FROM saas_amr_spaces WHERE code = ? AND active = 1", [code])
      : [];
    if (!rows[0]) throw new NotFoundException("Este link no está activo.");
    return { id: rows[0].id, business: JSON.parse(rows[0].business_json), catalog: rows[0].catalog, version: rows[0].version, dailyLimit: rows[0].daily_limit };
  }

  private bump(spaceId: number) {
    return this.db.execute<ResultSetHeader>("UPDATE saas_amr_spaces SET version = version + 1 WHERE id = ?", [spaceId]);
  }

  // Respuesta corta si no cambio nada desde la version que ya tiene la pantalla (cuida el consumo de Render).
  async panel(code: string, knownVersion?: number) {
    const space = await this.getSpace(code);
    if (knownVersion === space.version) return { changed: false, version: space.version };
    const chats = await this.db.query<RowDataPacket[]>(
      `SELECT id, DATE_FORMAT(CONVERT_TZ(created_at, @@session.time_zone, '-03:00'), '%d/%m %H:%i') AS at_label FROM saas_amr_chats WHERE space_id = ? ORDER BY created_at DESC, id LIMIT ${MAX_CARDS}`,
      [space.id]
    );
    const cards = new Map<string, AmrCard>(chats.map((chat) => [chat.id, { chat: chat.id, at: chat.at_label, state: "new", orders: [], visits: [], notes: [], queries: [] }]));
    const records = chats.length
      ? await this.db.query<RowDataPacket[]>(
          `SELECT id, chat_id, kind, name, phone, address, detail_json, total FROM saas_amr_records WHERE space_id = ? AND canceled_at IS NULL AND chat_id IN (${chats.map(() => "?").join(",")}) ORDER BY id`,
          [space.id, ...chats.map((chat) => chat.id as string)]
        )
      : [];
    for (const row of records) {
      const card = cards.get(row.chat_id);
      if (!card) continue;
      const detail = JSON.parse(row.detail_json);
      if (row.kind === "order") card.orders.push({ id: row.id, name: row.name, phone: row.phone, address: row.address, items: detail.items, total: Number(row.total) });
      else if (row.kind === "visit") card.visits.push({ name: row.name, ...detail });
      else if (row.kind === "note") card.notes.push({ name: row.name, ...detail });
      else card.queries.push(detail.query);
    }
    for (const card of cards.values()) card.state = card.orders.length || card.visits.length ? "client" : card.queries.length || card.notes.length ? "query" : "new";
    return { changed: true, version: space.version, business: space.business.name, cards: [...cards.values()] };
  }

  async conversation(code: string, chatId: string) {
    const space = await this.getSpace(code);
    const rows = await this.db.query<RowDataPacket[]>(
      "SELECT author, body, DATE_FORMAT(CONVERT_TZ(created_at, @@session.time_zone, '-03:00'), '%H:%i') AS at_label FROM saas_amr_messages WHERE space_id = ? AND chat_id = ? ORDER BY id LIMIT 200",
      [space.id, chatId]
    );
    return { messages: rows.map((row) => ({ author: row.author as "client" | "bot", text: row.body as string, at: row.at_label as string })) };
  }

  async send(code: string, chatId: string, rawText: string) {
    const text = rawText.trim();
    const space = await this.getSpace(code);
    if (!text) throw new HttpException("Escribí un mensaje.", HttpStatus.BAD_REQUEST);
    this.engine.assertReady();
    if (this.busy.has(chatId)) throw new ConflictException("Todavía estoy respondiendo lo anterior.");
    this.busy.add(chatId);
    try {
      await this.db.execute<ResultSetHeader>("INSERT IGNORE INTO saas_amr_chats (id, space_id) VALUES (?, ?)", [chatId, space.id]);
      const [chat] = await this.db.query<RowDataPacket[]>("SELECT history_json, user_messages FROM saas_amr_chats WHERE id = ? AND space_id = ?", [chatId, space.id]);
      if (!chat) throw new NotFoundException("No encontré esa charla.");
      if (chat.user_messages >= MAX_MESSAGES_PER_CHAT) throw tooMany("Esta charla ya es muy larga. Empezá un chat nuevo.");
      await this.countMessage(space);
      await this.addMessage(space.id, chatId, "client", text);
      await this.db.execute<ResultSetHeader>("UPDATE saas_amr_chats SET user_messages = user_messages + 1 WHERE id = ?", [chatId]);
      const history: AmrHistory = chat.history_json ? JSON.parse(chat.history_json) : [];
      const reply = await this.engine.reply(space, chatId, history, text, async (next) => {
        await this.db.execute<ResultSetHeader>("UPDATE saas_amr_chats SET history_json = ? WHERE id = ? AND space_id = ?", [JSON.stringify(next), chatId, space.id]);
      });
      await this.addMessage(space.id, chatId, "bot", reply);
      return { reply };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(`AMR: ${(error as Error).message}`);
      throw new BadGatewayException("No pude responder. Probá de nuevo en un momento.");
    } finally {
      this.busy.delete(chatId);
      await this.bump(space.id).catch(() => undefined);
    }
  }

  // Se reserva el lugar ANTES de llamar a la API: dos mensajes a la vez no pueden pasarse del tope.
  private async countMessage(space: AmrSpace) {
    const today = montevideoNow().date;
    const [totals] = await this.db.query<RowDataPacket[]>("SELECT COALESCE(SUM(day_count), 0) AS used FROM saas_amr_spaces WHERE day_label = ?", [today]);
    const result =
      Number(totals.used) >= GLOBAL_DAILY_LIMIT
        ? { affectedRows: 0 }
        : await this.db.execute<ResultSetHeader>(
            "UPDATE saas_amr_spaces SET day_count = IF(day_label = ?, day_count + 1, 1), day_label = ? WHERE id = ? AND (day_label IS NULL OR day_label <> ? OR day_count < daily_limit)",
            [today, today, space.id, today]
          );
    if (!result.affectedRows) throw tooMany("Se llegó al tope de mensajes de prueba de hoy. Mañana se puede seguir.");
  }

  private addMessage(spaceId: number, chatId: string, author: "client" | "bot", body: string) {
    return this.db.execute<ResultSetHeader>("INSERT INTO saas_amr_messages (chat_id, space_id, author, body) VALUES (?, ?, ?, ?)", [chatId, spaceId, author, body]);
  }

  // Boton "Reiniciar todo": borra solo lo de este link. El contador diario NO se reinicia.
  async reset(code: string) {
    const space = await this.getSpace(code);
    await this.db.withTransaction(async (connection) => {
      for (const table of ["saas_amr_records", "saas_amr_messages", "saas_amr_chats"]) await connection.query(`DELETE FROM ${table} WHERE space_id = ?`, [space.id]);
    });
    await this.bump(space.id);
    return { ok: true };
  }
}
