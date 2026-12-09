import { Injectable, Logger } from "@nestjs/common";
import { DatabaseService } from "../../shared/database/database.service";
import { TrackMenuEventDto } from "./dto/track-menu-event.dto";

// Registrar NUNCA puede romper la visita: si la base no responde, se loguea y se sigue.
@Injectable()
export class MenuEventsService {
  private readonly logger = new Logger(MenuEventsService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  async record(dto: TrackMenuEventDto): Promise<void> {
    try {
      await this.databaseService.execute(
        `INSERT INTO saas_menu_events (occurred_at, event, detail, visitor_id) VALUES (UTC_TIMESTAMP(), ?, ?, ?)`,
        [dto.event, dto.detail?.trim() || null, dto.visitorId]
      );
    } catch (error) {
      this.logger.error(`No se pudo registrar el evento del menu (${dto.event}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
