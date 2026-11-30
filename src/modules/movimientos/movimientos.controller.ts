import { BadRequestException, Controller, Get, Param, Query, UseGuards } from "@nestjs/common";
import { MovimientosGuard } from "./movimientos-auth";
import { isValidDayLabel } from "./movimientos.dateUtils";
import { MovimientosPushService } from "./movimientos-push.service";
import { MovimientosService } from "./movimientos.service";

@Controller("movimientos")
@UseGuards(MovimientosGuard)
export class MovimientosController {
  constructor(
    private readonly movimientosService: MovimientosService,
    private readonly pushService: MovimientosPushService
  ) {}

  @Get("summary")
  getSummary(@Query("date") date?: string) {
    if (date && !isValidDayLabel(date)) {
      throw new BadRequestException("Fecha invalida, se espera YYYY-MM-DD.");
    }
    return this.movimientosService.getSummary(date);
  }

  @Get(":appKey/detail")
  async getDetail(@Param("appKey") appKey: string, @Query("date") date?: string, @Query("client") client?: string) {
    if (date && !isValidDayLabel(date)) {
      throw new BadRequestException("Fecha invalida, se espera YYYY-MM-DD.");
    }
    const items = await this.movimientosService.getDetail(appKey, date, client);
    // Los mensajes que se estan mirando quedan vistos (baja el globito).
    const shown = items.map((item) => /^msj-(\d+)$/.exec(item.key ?? "")?.[1]).filter(Boolean).map(Number);
    if (shown.length) await this.pushService.markSeen(shown).catch(() => {});
    return items;
  }
}
