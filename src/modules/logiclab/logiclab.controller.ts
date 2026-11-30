import { Body, Controller, HttpCode, HttpException, HttpStatus, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { MovimientosPushService } from "../movimientos/movimientos-push.service";
import { CreateLogiclabMessageDto } from "./dto/create-logiclab-message.dto";
import { TrackLogiclabEventDto } from "./dto/track-logiclab-event.dto";
import { LogiclabVisitsService } from "./logiclab-visits.service";

// Igual tope que frontend-qq (ver qq.controller.ts): publico y sin login,
// asi que se topea por IP para que nadie pueda llenar la tabla.
const TRACK_LIMIT = 300;
const TRACK_WINDOW_MS = 60 * 60 * 1000;
const trackEventsByIp = new Map<string, number[]>();

function isTrackAllowed(ip: string): boolean {
  const now = Date.now();
  const recent = (trackEventsByIp.get(ip) ?? []).filter((timestamp) => now - timestamp < TRACK_WINDOW_MS);
  if (recent.length >= TRACK_LIMIT) {
    trackEventsByIp.set(ip, recent);
    return false;
  }
  recent.push(now);
  trackEventsByIp.set(ip, recent);
  if (trackEventsByIp.size > 2000) {
    for (const [key, timestamps] of trackEventsByIp) {
      if (timestamps.every((timestamp) => now - timestamp >= TRACK_WINDOW_MS)) trackEventsByIp.delete(key);
    }
  }
  return true;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
  return first || req.ip || "desconocida";
}

// Mensajes: pocos por hora y por conexion.
const MESSAGE_LIMIT = 5;
const messagesByIp = new Map<string, number[]>();

function isMessageAllowed(ip: string): boolean {
  const now = Date.now();
  const recent = (messagesByIp.get(ip) ?? []).filter((timestamp) => now - timestamp < TRACK_WINDOW_MS);
  if (recent.length >= MESSAGE_LIMIT) return false;
  recent.push(now);
  messagesByIp.set(ip, recent);
  if (messagesByIp.size > 2000) messagesByIp.clear();
  return true;
}

@Controller("logiclab")
export class LogiclabController {
  constructor(
    private readonly visitsService: LogiclabVisitsService,
    private readonly pushService: MovimientosPushService
  ) {}

  @HttpCode(HttpStatus.OK)
  @Post("messages")
  async createMessage(@Req() req: Request, @Body() dto: CreateLogiclabMessageDto) {
    // A un robot se le responde bien, pero no se guarda nada.
    if (dto.website) return { ok: true };
    // Detras del proxy de Render req.ip es igual para todos; el tope diario
    // del servicio cubre a quien falsee la cabecera.
    const ip = getClientIp(req);
    if (!isMessageAllowed(ip) || !(await this.visitsService.saveMessage(dto, ip))) {
      throw new HttpException("Recibimos muchos mensajes seguidos. Probá más tarde.", HttpStatus.TOO_MANY_REQUESTS);
    }
    // Sin esperar: quien escribe no tiene que aguardar el aviso.
    void this.pushService.notifyNewMessage();
    return { ok: true };
  }

  // Siempre 200, igual que el de qq: nunca puede molestar al visitante de
  // la landing ni hacer que la pagina muestre un error por esto.
  @HttpCode(HttpStatus.OK)
  @Post("events/track")
  async trackEvent(@Req() req: Request, @Body() dto: TrackLogiclabEventDto) {
    const ip = getClientIp(req);
    if (isTrackAllowed(ip)) {
      await this.visitsService.record(dto, ip);
    }
    return { ok: true };
  }
}
