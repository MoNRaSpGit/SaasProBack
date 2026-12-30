import { SavePeluqueriaServicesDto, UpdatePeluqueriaActivationsDto } from "./dto/update-activations.dto";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException
} from "@nestjs/common";
import type { Request } from "express";
import { AddPeluqueriaGalleryPhotoDto } from "./dto/add-gallery-photo.dto";
import { CancelPeluqueriaClientReservationDto } from "./dto/cancel-client-reservation.dto";
import { CreatePeluqueriaOwnerEventDto } from "./dto/create-owner-event.dto";
import { CreatePeluqueriaOwnerReservationDto } from "./dto/create-owner-reservation.dto";
import { CreatePeluqueriaReservationDto } from "./dto/create-peluqueria-reservation.dto";
import { CreatePeluqueriaBarberDto, UpdatePeluqueriaBarberDto } from "./dto/peluqueria-barber.dto";
import { SavePeluqueriaScheduleDto } from "./dto/save-peluqueria-schedule.dto";
import { SavePeluqueriaThemeDto } from "./dto/save-peluqueria-theme.dto";
import { SetPeluqueriaClosedDayDto, SetPeluqueriaClosedSlotDto, SetPeluqueriaOptionalOpenDto } from "./dto/set-closed-slot.dto";
import { LoginPeluqueriaOwnerDto } from "./dto/login-peluqueria-owner.dto";
import { PayPeluqueriaAccountDto, SavePeluqueriaAccountDto, SavePeluqueriaAccountMessageDto } from "./dto/peluqueria-accounts.dto";
import { PeluqueriaAccountsService } from "./peluqueria-accounts.service";
import { PeluqueriaAuthService } from "./peluqueria-auth.service";
import { PeluqueriaService } from "./peluqueria.service";
import { PeluqueriaOwner } from "./peluqueria.types";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function extractBearerToken(authorization: string | undefined): string | undefined {
  if (!authorization?.startsWith("Bearer ")) return undefined;
  return authorization.slice("Bearer ".length).trim() || undefined;
}

// Tope de intentos fallidos de login por IP (en memoria, alcanza para frenar
// que alguien pruebe contraseñas sin parar).
const LOGIN_FAIL_LIMIT = 10;
const LOGIN_FAIL_WINDOW_MS = 15 * 60 * 1000;
const loginFailsByIp = new Map<string, number[]>();

function recentFails(ip: string): number[] {
  const now = Date.now();
  const recent = (loginFailsByIp.get(ip) ?? []).filter((timestamp) => now - timestamp < LOGIN_FAIL_WINDOW_MS);
  loginFailsByIp.set(ip, recent);
  if (loginFailsByIp.size > 2000) {
    for (const [key, list] of loginFailsByIp) {
      if (list.every((timestamp) => now - timestamp >= LOGIN_FAIL_WINDOW_MS)) loginFailsByIp.delete(key);
    }
  }
  return recent;
}

const VISIT_WINDOW_MS = 30 * 60 * 1000;
const lastVisitByKey = new Map<string, number>();

function shouldCountVisit(key: string): boolean {
  const now = Date.now();
  const last = lastVisitByKey.get(key);
  if (last !== undefined && now - last < VISIT_WINDOW_MS) return false;
  if (lastVisitByKey.size > 5000) {
    for (const [item, time] of lastVisitByKey) if (now - time >= VISIT_WINDOW_MS) lastVisitByKey.delete(item);
  }
  lastVisitByKey.set(key, now);
  return true;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
  return first || req.ip || "desconocida";
}

// Peluqueria multi-local (17/11/2026). Lo publico (ver horarios y reservar) va
// siempre colgado del link del local (/salons/:slug/...); lo del dueño exige
// su login y solo muestra las reservas de SU peluqueria.
@Controller("peluqueria")
export class PeluqueriaController {
  constructor(
    private readonly peluqueriaService: PeluqueriaService,
    private readonly authService: PeluqueriaAuthService,
    private readonly accountsService: PeluqueriaAccountsService
  ) {}

  @Get("salons/:slug")
  getSalon(@Param("slug") slug: string) {
    return this.peluqueriaService.getPublicSalon(slug);
  }

  @Get("salons/:slug/busy-slots")
  getBusySlots(
    @Param("slug") slug: string,
    @Query("barberId", ParseIntPipe) barberId: number,
    @Query("from") from?: string,
    @Query("to") to?: string
  ) {
    if (!from || !to || !DATE_PATTERN.test(from) || !DATE_PATTERN.test(to)) {
      throw new BadRequestException("from/to son obligatorios, formato YYYY-MM-DD");
    }
    return this.peluqueriaService.getBusySlots(slug, barberId, from, to);
  }

  // Visita al link de reservar (03/12/2026, para Movimientos). Una por
  // celular/IP y local cada 30 min, para no llenar la tabla.
  @HttpCode(HttpStatus.OK)
  @Post("salons/:slug/visit")
  async recordVisit(@Req() req: Request, @Param("slug") slug: string) {
    if (!/^[a-z0-9-]{1,40}$/.test(slug)) return { ok: true };
    if (!shouldCountVisit(`${getClientIp(req)}|${slug}`)) return { ok: true };
    return this.peluqueriaService.recordVisit(slug);
  }

  // Alguien abrio la pestaña "Precios" del link (04/12/2026, para Movimientos).
  // Mismo freno que las visitas: una por celular/IP y local cada 30 min.
  @HttpCode(HttpStatus.OK)
  @Post("salons/:slug/prices-view")
  async recordPricesView(@Req() req: Request, @Param("slug") slug: string) {
    if (!/^[a-z0-9-]{1,40}$/.test(slug)) return { ok: true };
    if (!shouldCountVisit(`${getClientIp(req)}|${slug}|prices`)) return { ok: true };
    return this.peluqueriaService.recordVisit(slug, "client_prices");
  }

  // Abrio el calendario "Ver más fechas" (04/12/2026, para Movimientos). Mismo freno.
  @HttpCode(HttpStatus.OK)
  @Post("salons/:slug/calendar-view")
  async recordCalendarView(@Req() req: Request, @Param("slug") slug: string) {
    if (!/^[a-z0-9-]{1,40}$/.test(slug)) return { ok: true };
    if (!shouldCountVisit(`${getClientIp(req)}|${slug}|calendar`)) return { ok: true };
    return this.peluqueriaService.recordVisit(slug, "client_calendar");
  }

  // Abrio "Mis trabajos" (27/12/2026, seccion Vistas del dueño). Mismo freno.
  @HttpCode(HttpStatus.OK)
  @Post("salons/:slug/gallery-view")
  async recordGalleryView(@Req() req: Request, @Param("slug") slug: string) {
    if (!/^[a-z0-9-]{1,40}$/.test(slug)) return { ok: true };
    if (!shouldCountVisit(`${getClientIp(req)}|${slug}|gallery`)) return { ok: true };
    return this.peluqueriaService.recordVisit(slug, "client_gallery");
  }

  // Toco un horario para reservar (27/12/2026, seccion Vistas del dueño). Mismo freno.
  @HttpCode(HttpStatus.OK)
  @Post("salons/:slug/book-tap")
  async recordBookTap(@Req() req: Request, @Param("slug") slug: string) {
    if (!/^[a-z0-9-]{1,40}$/.test(slug)) return { ok: true };
    if (!shouldCountVisit(`${getClientIp(req)}|${slug}|booktap`)) return { ok: true };
    return this.peluqueriaService.recordVisit(slug, "client_book_tap");
  }

  @Post("salons/:slug/reservations")
  createReservation(@Param("slug") slug: string, @Body() dto: CreatePeluqueriaReservationDto) {
    return this.peluqueriaService.createReservation(slug, dto);
  }

  // La clienta cancela su turno con la llave que le dimos al reservar (04/12/2026).
  @HttpCode(HttpStatus.OK)
  @Post("salons/:slug/reservations/:id/cancel")
  cancelClientReservation(@Param("slug") slug: string, @Param("id", ParseIntPipe) id: number, @Body() dto: CancelPeluqueriaClientReservationDto) {
    return this.peluqueriaService.cancelClientReservation(slug, id, dto.token);
  }

  // Publica a proposito y solo para la demo (ver listDemoReservations).
  @Get("demo/reservations")
  listDemoReservations() {
    return this.peluqueriaService.listDemoReservations();
  }

  // Demo (03/12/2026): agendar a mano y resetear, sin login y solo para "demo".
  @Post("demo/reservations")
  createDemoReservation(@Body() dto: CreatePeluqueriaOwnerReservationDto) {
    return this.peluqueriaService.createDemoReservation(dto);
  }

  @Delete("demo/reservations/:id")
  cancelDemoReservation(@Param("id", ParseIntPipe) id: number) {
    return this.peluqueriaService.cancelDemoReservation(id);
  }

  @Delete("demo/reservations")
  resetDemoReservations() {
    return this.peluqueriaService.resetDemoReservations();
  }

  @HttpCode(HttpStatus.OK)
  @Post("auth/login")
  async login(@Req() req: Request, @Body() dto: LoginPeluqueriaOwnerDto) {
    const ip = getClientIp(req);
    if (recentFails(ip).length >= LOGIN_FAIL_LIMIT) {
      throw new HttpException("Demasiados intentos. Probá de nuevo en unos minutos.", HttpStatus.TOO_MANY_REQUESTS);
    }
    try {
      const result = await this.authService.login(dto);
      // Ingreso del dueño como evento (la sesion se borra al salir).
      await this.peluqueriaService.logEvent(result.user.salonId, result.user.id, "login");
      return result;
    } catch (error) {
      if (error instanceof UnauthorizedException) recentFails(ip).push(Date.now());
      throw error;
    }
  }

  @HttpCode(HttpStatus.OK)
  @Post("auth/logout")
  async logout(@Headers("authorization") authorization: string | undefined) {
    const token = extractBearerToken(authorization);
    if (token) {
      const owner = await this.authService.getOwnerForToken(token);
      if (owner) await this.peluqueriaService.logEvent(owner.salonId, owner.id, "logout");
      await this.authService.logout(token);
    }
    return { ok: true };
  }

  @Get("auth/me")
  async me(@Headers("authorization") authorization: string | undefined) {
    return { user: await this.requireOwner(authorization) };
  }

  @Get("admin/reservations")
  async listReservations(@Headers("authorization") authorization: string | undefined, @Query("withCancels") withCancels?: string) {
    const owner = await this.requireOwner(authorization);
    // Con ?withCancels=1 (04/12/2026) vienen tambien las cancelaciones de
    // clientas, en el mismo refresco. Sin el parametro, igual que antes.
    if (withCancels !== "1") return this.peluqueriaService.listReservations(owner.salonId);
    const [reservations, cancellations, extras] = await Promise.all([
      this.peluqueriaService.listReservations(owner.salonId),
      this.peluqueriaService.listClientCancellations(owner.salonId),
      this.peluqueriaService.getOwnerExtras(owner.salonId)
    ]);
    return { reservations, cancellations, ...extras };
  }

  @Post("admin/reservations")
  async createOwnerReservation(@Headers("authorization") authorization: string | undefined, @Body() dto: CreatePeluqueriaOwnerReservationDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.createOwnerReservation(owner.salonId, dto, owner.id);
  }

  @Delete("admin/reservations/:id")
  async cancelOwnerReservation(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.cancelOwnerReservation(owner.salonId, id, owner.id);
  }

  @HttpCode(HttpStatus.OK)
  @Post("admin/events")
  async recordOwnerEvent(@Headers("authorization") authorization: string | undefined, @Body() dto: CreatePeluqueriaOwnerEventDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.recordOwnerEvent(owner.salonId, owner.id, dto.event);
  }

  // Seccion "Vistas" (27/12/2026): solo de SU local (salonId sale de la sesion).
  @Get("admin/views")
  async getViews(@Headers("authorization") authorization: string | undefined, @Query("days") days?: string) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.getViewStats(owner.salonId, Number(days) || 7);
  }

  @Get("admin/settings")
  async getSettings(@Headers("authorization") authorization: string | undefined) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.getAdminSettings(owner.salonId);
  }

  @Put("admin/schedule")
  async saveSchedule(@Headers("authorization") authorization: string | undefined, @Body() dto: SavePeluqueriaScheduleDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.saveSchedule(owner.salonId, dto, owner.id);
  }

  // Turnos activables (03/12/2026): ver y abrir/cerrar los de su local.
  @Get("admin/closed-slots")
  async listClosedSlots(@Headers("authorization") authorization: string | undefined, @Query("from") from?: string, @Query("to") to?: string) {
    const owner = await this.requireOwner(authorization);
    if (!from || !to || !DATE_PATTERN.test(from) || !DATE_PATTERN.test(to)) {
      throw new BadRequestException("from/to son obligatorios, formato YYYY-MM-DD");
    }
    return this.peluqueriaService.listClosedSlots(owner.salonId, from, to);
  }

  @Put("admin/closed-slots")
  async setClosedSlot(@Headers("authorization") authorization: string | undefined, @Body() dto: SetPeluqueriaClosedSlotDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.setClosedSlot(owner.salonId, owner.id, dto.date, dto.time, dto.closed);
  }

  // Activaciones (19/12/2026): cartel de condiciones, precios visibles y Mis trabajos.
  @Put("admin/activations")
  async updateActivations(@Headers("authorization") authorization: string | undefined, @Body() dto: UpdatePeluqueriaActivationsDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.updateActivations(owner.salonId, owner.id, dto);
  }

  // Lista de precios editada por el dueño (19/12/2026).
  @Put("admin/services")
  async saveServices(@Headers("authorization") authorization: string | undefined, @Body() dto: SavePeluqueriaServicesDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.saveServices(owner.salonId, owner.id, dto);
  }

  // Dias que el local no trabaja (19/12/2026): marcar o desmarcar una fecha.
  @Put("admin/closed-days")
  async setClosedDay(@Headers("authorization") authorization: string | undefined, @Body() dto: SetPeluqueriaClosedDayDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.setClosedDay(owner.salonId, owner.id, dto.date, dto.closed);
  }

  @Put("admin/optional-open")
  async setOptionalOpen(@Headers("authorization") authorization: string | undefined, @Body() dto: SetPeluqueriaOptionalOpenDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.setOptionalOpen(owner.salonId, owner.id, dto.open);
  }

  @Put("admin/theme")
  async saveTheme(@Headers("authorization") authorization: string | undefined, @Body() dto: SavePeluqueriaThemeDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.saveTheme(owner.salonId, dto.theme, owner.id);
  }

  @Post("admin/gallery")
  async addGalleryPhoto(@Headers("authorization") authorization: string | undefined, @Body() dto: AddPeluqueriaGalleryPhotoDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.addGalleryPhoto(owner.salonId, owner.salonSlug, dto.dataUri, owner.id);
  }

  @Delete("admin/gallery/:photoId")
  async deleteGalleryPhoto(@Headers("authorization") authorization: string | undefined, @Param("photoId") photoId: string) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.deleteGalleryPhoto(owner.salonId, photoId, owner.id);
  }

  @Post("admin/barbers")
  async addBarber(@Headers("authorization") authorization: string | undefined, @Body() dto: CreatePeluqueriaBarberDto) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.addBarber(owner.salonId, dto.name, owner.id);
  }

  @Patch("admin/barbers/:id")
  async updateBarber(
    @Headers("authorization") authorization: string | undefined,
    @Param("id", ParseIntPipe) id: number,
    @Body() dto: UpdatePeluqueriaBarberDto
  ) {
    const owner = await this.requireOwner(authorization);
    return this.peluqueriaService.updateBarber(owner.salonId, id, dto, owner.id);
  }

  // ---- Cuenta corriente (30/12/2026): solo de SU local y si la tiene activada ----

  @Get("admin/accounts")
  async listAccounts(@Headers("authorization") authorization: string | undefined) {
    return this.accountsService.list(await this.requireOwner(authorization));
  }

  @Post("admin/accounts")
  async createAccount(@Headers("authorization") authorization: string | undefined, @Body() dto: SavePeluqueriaAccountDto) {
    await this.accountsService.create(await this.requireOwner(authorization), dto);
    return { ok: true };
  }

  @Put("admin/accounts-message")
  async saveAccountMessage(@Headers("authorization") authorization: string | undefined, @Body() dto: SavePeluqueriaAccountMessageDto) {
    await this.accountsService.saveMessage(await this.requireOwner(authorization), dto.message);
    return { ok: true };
  }

  @Put("admin/accounts/:id")
  async updateAccount(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number, @Body() dto: SavePeluqueriaAccountDto) {
    await this.accountsService.update(await this.requireOwner(authorization), id, dto);
    return { ok: true };
  }

  @Post("admin/accounts/:id/payments")
  async payAccount(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number, @Body() dto: PayPeluqueriaAccountDto) {
    await this.accountsService.pay(await this.requireOwner(authorization), id, dto);
    return { ok: true };
  }

  @Delete("admin/accounts/:id/payments/last")
  async undoAccountPayment(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    await this.accountsService.undoLastPayment(await this.requireOwner(authorization), id);
    return { ok: true };
  }

  @Post("admin/accounts/:id/reminded")
  async accountReminded(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    await this.accountsService.markReminded(await this.requireOwner(authorization), id);
    return { ok: true };
  }

  @Delete("admin/accounts/:id")
  async deleteAccount(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    await this.accountsService.remove(await this.requireOwner(authorization), id);
    return { ok: true };
  }

  private async requireOwner(authorization: string | undefined): Promise<PeluqueriaOwner> {
    const owner = await this.authService.getOwnerForToken(extractBearerToken(authorization));
    if (!owner) throw new UnauthorizedException("Iniciá sesión para entrar al panel");
    return owner;
  }
}
