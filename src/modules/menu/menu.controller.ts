import { Body, Controller, HttpCode, HttpStatus, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { TrackMenuEventDto } from "./dto/track-menu-event.dto";
import { MenuEventsService } from "./menu-events.service";

// Publico y sin login, asi que se topea por IP para que nadie pueda llenar la tabla
// (mismo criterio que logiclab y qq).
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

@Controller("menu")
export class MenuController {
  constructor(private readonly eventsService: MenuEventsService) {}

  // Siempre 200: nunca puede hacer que la pagina del cliente muestre un error por esto.
  @HttpCode(HttpStatus.OK)
  @Post("events")
  async trackEvent(@Req() req: Request, @Body() dto: TrackMenuEventDto) {
    if (isTrackAllowed(getClientIp(req))) await this.eventsService.record(dto);
    return { ok: true };
  }
}
