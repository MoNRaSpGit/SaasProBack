import { BadRequestException, Controller, Get, HttpCode, Post, Query, UseGuards } from "@nestjs/common";
import { isDayLabel, PilotoVistaGuard, PilotoVistaService } from "./piloto-vista.service";

// Solo lectura (salvo "entrar", que deja una linea en la auditoria).
@Controller("piloto-vista")
@UseGuards(PilotoVistaGuard)
export class PilotoVistaController {
  constructor(private readonly service: PilotoVistaService) {}

  @Post("enter")
  @HttpCode(200)
  async enter() {
    await this.service.recordEntry();
    return { ok: true };
  }

  @Get("day")
  getDay(@Query("date") date?: string) {
    if (date && !isDayLabel(date)) throw new BadRequestException("Fecha invalida, se espera YYYY-MM-DD.");
    return this.service.getDay(date);
  }

  @Get("range")
  getRange(@Query("from") from?: string, @Query("to") to?: string) {
    if (!isDayLabel(from) || !isDayLabel(to) || from > to) throw new BadRequestException("Rango invalido.");
    const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    if (days > this.service.maxRangeDays()) throw new BadRequestException("Rango demasiado largo.");
    return this.service.getRange(from, to);
  }
}
