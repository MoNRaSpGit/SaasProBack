import { BadRequestException, Injectable, OnModuleInit } from "@nestjs/common";
import type { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";

// Copia en el servidor de lo que la app de Cruji guardaba solo en el equipo (29/12/2026, pedido explicito:
// "ningun dato puede quedar en ellos y no en nosotros"). Una fila por dato y por espacio. La app escribe
// siempre en el equipo (rapido) y sube el cambio en segundo plano; al abrir y cada tanto baja lo nuevo.
const KEY_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/;

type SyncRow = RowDataPacket & { data_key: string; data_value: string; updated_at: string | number; updated_by: string | null };

@Injectable()
export class CrujiSyncService implements OnModuleInit {
  constructor(private readonly databaseService: DatabaseService) {}

  async onModuleInit() {
    await this.databaseService.execute(
      `CREATE TABLE IF NOT EXISTS saas_cruji_sync (
         workspace_id INT NOT NULL,
         data_key VARCHAR(100) NOT NULL,
         data_value MEDIUMTEXT NOT NULL,
         updated_at BIGINT NOT NULL,
         updated_by VARCHAR(40) NULL,
         PRIMARY KEY (workspace_id, data_key),
         KEY idx_cruji_sync_ws_updated (workspace_id, updated_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
    );
  }

  // Devuelve los datos cambiados despues de `since` (ms). Sin `since`, todos.
  async list(workspaceId: number, since: number | null) {
    const rows = await this.databaseService.query<SyncRow[]>(
      `SELECT data_key, data_value, updated_at, updated_by
       FROM saas_cruji_sync
       WHERE workspace_id = ? AND updated_at > ?
       ORDER BY updated_at ASC`,
      [workspaceId, since ?? 0]
    );
    const items: Record<string, { value: string; updatedAt: number; device: string | null }> = {};
    let latest = since ?? 0;
    for (const row of rows) {
      const updatedAt = Number(row.updated_at);
      items[row.data_key] = { value: row.data_value, updatedAt, device: row.updated_by };
      if (updatedAt > latest) latest = updatedAt;
    }
    return { items, latest };
  }

  async save(workspaceId: number, key: string, value: string, device?: string) {
    if (!KEY_PATTERN.test(key)) throw new BadRequestException("Clave invalida");
    const now = Date.now();
    await this.databaseService.execute(
      `INSERT INTO saas_cruji_sync (workspace_id, data_key, data_value, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE data_value = VALUES(data_value), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)`,
      [workspaceId, key, value, now, device ?? null]
    );
    return { ok: true as const, updatedAt: now };
  }
}
