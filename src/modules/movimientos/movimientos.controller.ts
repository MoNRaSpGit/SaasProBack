import { BadRequestException, Controller, Get, Param, Query, UseGuards } from "@nestjs/common";
import { MovimientosGuard } from "./movimientos-auth";
import { isValidDayLabel } from "./movimientos.dateUtils";
import { MovimientosService } from "./movimientos.service";

@Controller("movimientos")
@UseGuards(MovimientosGuard)
export class MovimientosController {
  constructor(private readonly movimientosService: MovimientosService) {}

  @Get("summary")
  getSummary(@Query("date") date?: string) {
    if (date && !isValidDayLabel(date)) {
      throw new BadRequestException("Fecha invalida, se espera YYYY-MM-DD.");
    }
    return this.movimientosService.getSummary(date);
  }

  @Get(":appKey/detail")
  getDetail(@Param("appKey") appKey: string, @Query("date") date?: string, @Query("client") client?: string) {
    if (date && !isValidDayLabel(date)) {
      throw new BadRequestException("Fecha invalida, se espera YYYY-MM-DD.");
    }
    return this.movimientosService.getDetail(appKey, date, client);
  }
}
