import { SavePeluqueriaServicesDto, UpdatePeluqueriaActivationsDto } from "./dto/update-activations.dto";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash, randomBytes } from "crypto";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { CloudinaryService } from "../../shared/cloudinary/cloudinary.service";
import { DatabaseService } from "../../shared/database/database.service";
import { CreatePeluqueriaOwnerReservationDto } from "./dto/create-owner-reservation.dto";
import { CreatePeluqueriaReservationDto } from "./dto/create-peluqueria-reservation.dto";
import { SavePeluqueriaScheduleDto } from "./dto/save-peluqueria-schedule.dto";
import { addDays, buildSlotsForWeekday, DAYS_AHEAD, isValidSlot, isPastCancelledTurno, lockedOptionalTimes, montevideoNow, overlappingSlots, weekdayOf, normalizePhone, parseSchedule, parseServices, serviceLabel, validateScheduleInput } from "./peluqueria-schedule";
import { PeluqueriaAdminSettings, PeluqueriaViewFeedItem, PeluqueriaViewFeedKind, PeluqueriaViewStats, PeluqueriaBusySlot, PeluqueriaGalleryPhoto, PeluqueriaReservation, PeluqueriaSalonPublic, PeluqueriaServiceItem } from "./peluqueria.types";

type SalonRow = RowDataPacket & { id: number; slug: string; name: string; logo_url: string | null; schedule_json: string; services_json: string | null; theme: string | null; gallery_enabled: number; gallery_json: string | null; policy_text: string | null; policy_enabled: number; show_prices: number };

// Activaciones (19/12/2026): funciones que el dueño prende o apaga. Las que tienen COSTO se avisan a
// nosotros en Movimientos (borde dorado) para sumarlas a la cuota.
const PAID_FEATURES: Record<string, { label: string; monthly: number }> = {
  gallery: { label: "Mis trabajos", monthly: 100 },
  workers: { label: "Más trabajadores", monthly: 100 }
};
const DEFAULT_POLICY_TEXT = "Para cancelar, avisá con 24 horas de anticipación. Si no, tendrá un costo del 50% del servicio.";
type StoredPhoto = { id: string; url: string; publicId: string };

// Tope de fotos de "Mis trabajos" por local.
const MAX_GALLERY_PHOTOS = 30;

function parseGallery(raw: string | null): StoredPhoto[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((item) => item && typeof item.id === "string" && typeof item.url === "string" && typeof item.publicId === "string");
  } catch {
    return [];
  }
}

// data:image/jpeg|png|webp;base64,... (nada de svg ni html).
function parsePhotoDataUri(value: string): { buffer: Buffer } | null {
  const match = /^data:image\/(?:jpeg|png|webp);base64,(.+)$/s.exec(value.trim());
  if (!match) return null;
  const buffer = Buffer.from(match[1], "base64");
  return buffer.length > 0 ? { buffer } : null;
}
type BarberRow = RowDataPacket & { id: number; name: string };
type ReservationRow = RowDataPacket & {
  id: number;
  barber_id: number | null;
  peluquero: string;
  reservation_date: string | Date;
  reservation_time: string;
  client_name: string;
  client_phone: string;
  client_visits: number | null;
  service_name: string | null;
  created_at: string;
};

function toMysqlDate(value: string | Date) {
  // "reservation_date" es DATE -- mysql2 puede devolverlo como string o como
  // Date segun el driver; se normaliza siempre a "YYYY-MM-DD".
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

function mapRow(row: ReservationRow): PeluqueriaReservation {
  return {
    id: row.id,
    barberId: row.barber_id,
    peluquero: row.peluquero,
    date: toMysqlDate(row.reservation_date),
    time: row.reservation_time,
    clientName: row.client_name,
    clientPhone: row.client_phone,
    clientVisits: Number(row.client_visits ?? 0),
    service: row.service_name ?? null,
    createdAt: row.created_at
  };
}

function hashCancelToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

@Injectable()
export class PeluqueriaService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly cloudinaryService: CloudinaryService
  ) {}

  private async getSalonRow(slug: string): Promise<SalonRow> {
    const rows = await this.databaseService.query<SalonRow[]>(
      `SELECT id, slug, name, logo_url, schedule_json, services_json, theme, gallery_enabled, gallery_json, policy_text, policy_enabled, show_prices FROM saas_peluqueria_salons WHERE slug = ? LIMIT 1`,
      [slug.trim().toLowerCase()]
    );
    if (!rows[0]) throw new NotFoundException("Peluquería no encontrada");
    return rows[0];
  }

  // Lo que ve la clienta al entrar por el link del local: nombre, logo,
  // peluqueros y horario. Nada de datos de clientes.
  async getPublicSalon(slug: string): Promise<PeluqueriaSalonPublic> {
    const salon = await this.getSalonRow(slug);
    const barbers = await this.databaseService.query<BarberRow[]>(
      `SELECT id, name FROM saas_peluqueria_barbers WHERE salon_id = ? AND active = 1 ORDER BY position ASC, id ASC`,
      [salon.id]
    );
    return {
      slug: salon.slug,
      name: salon.name,
      logoUrl: salon.logo_url,
      barbers: barbers.map((barber) => ({ id: barber.id, name: barber.name })),
      schedule: { ...parseSchedule(salon.schedule_json), closedDates: await this.listClosedDays(salon.id) },
      // Precios ocultos (Activaciones): los servicios se ven igual, pero sin precio.
      services: salon.show_prices ? parseServices(salon.services_json) : parseServices(salon.services_json).map((item) => ({ ...item, price: null })),
      theme: salon.theme || "estandar",
      galleryEnabled: Boolean(salon.gallery_enabled),
      gallery: salon.gallery_enabled ? parseGallery(salon.gallery_json).map((photo) => photo.url) : [],
      policy: salon.policy_enabled && salon.policy_text ? salon.policy_text : null
    };
  }

  // Solo que horarios estan ocupados (fecha + hora) de ESE peluquero de ESE
  // local -- sin nombre ni telefono.
  async getBusySlots(slug: string, barberId: number, from: string, to: string): Promise<PeluqueriaBusySlot[]> {
    const salon = await this.getSalonRow(slug);
    const rows = await this.databaseService.query<ReservationRow[]>(
      `SELECT reservation_date, reservation_time
       FROM saas_peluqueria_reservations
       WHERE salon_id = ? AND barber_id = ? AND reservation_date BETWEEN ? AND ?
       ORDER BY reservation_date ASC, reservation_time ASC`,
      [salon.id, barberId, from, to]
    );
    // Turnos que la dueña cerro ese dia: para la clienta, ocupados.
    const closed = await this.listClosedSlots(salon.id, from, to);
    const schedule = parseSchedule(salon.schedule_json);
    const taken = rows.flatMap((row) => {
      const date = toMysqlDate(row.reservation_date);
      return [row.reservation_time, ...overlappingSlots(schedule, date, row.reservation_time)].map((time) => ({ date, time }));
    });
    // Turno activable cerrado (boton unico): ocupado todos los dias.
    const locked = lockedOptionalTimes(schedule);
    const lockedSlots: PeluqueriaBusySlot[] = [];
    for (let date = from; locked.length > 0 && date <= to && lockedSlots.length < 400; date = addDays(date, 1)) {
      const daySlots = buildSlotsForWeekday(schedule, weekdayOf(date));
      for (const time of locked) if (daySlots.includes(time)) lockedSlots.push({ date, time });
    }
    // Dias que el local no trabaja (19/12/2026): todos sus turnos ocupados (por si la app esta vieja).
    const closedDaySlots: PeluqueriaBusySlot[] = [];
    for (const date of await this.listClosedDays(salon.id, from, to)) {
      for (const time of buildSlotsForWeekday(schedule, weekdayOf(date))) closedDaySlots.push({ date, time });
    }
    return [...taken, ...closed, ...lockedSlots, ...closedDaySlots];
  }

  // ---- Activaciones del dueño (19/12/2026) ----
  async updateActivations(salonId: number, userId: number | null, dto: UpdatePeluqueriaActivationsDto): Promise<PeluqueriaAdminSettings> {
    const rows = await this.databaseService.query<RowDataPacket[]>(
      `SELECT gallery_enabled, policy_enabled, policy_text, show_prices, extra_workers_enabled FROM saas_peluqueria_salons WHERE id = ? LIMIT 1`,
      [salonId]
    );
    if (!rows[0]) throw new NotFoundException("Peluquería no encontrada");
    const before = rows[0];
    const sets: string[] = [];
    const params: (string | number)[] = [];
    const events: Array<[string, string]> = [];
    if (dto.galleryEnabled !== undefined && dto.galleryEnabled !== Boolean(before.gallery_enabled)) {
      sets.push("gallery_enabled = ?");
      params.push(dto.galleryEnabled ? 1 : 0);
      const paid = PAID_FEATURES.gallery;
      events.push(dto.galleryEnabled ? ["feature_on", `${paid.label} (+$${paid.monthly} por mes)`] : ["feature_off", `${paid.label} (se descuentan $${paid.monthly} por mes)`]);
    }
    if (dto.extraWorkersEnabled !== undefined && dto.extraWorkersEnabled !== Boolean(before.extra_workers_enabled)) {
      sets.push("extra_workers_enabled = ?");
      params.push(dto.extraWorkersEnabled ? 1 : 0);
      const paid = PAID_FEATURES.workers;
      events.push(dto.extraWorkersEnabled ? ["feature_on", `${paid.label} (+$${paid.monthly} por mes)`] : ["feature_off", `${paid.label} (se descuentan $${paid.monthly} por mes)`]);
    }
    if (dto.policyText !== undefined) {
      const text = dto.policyText.trim();
      if (!text) throw new BadRequestException("El cartel no puede quedar vacío.");
      if (text !== (before.policy_text ?? "")) {
        sets.push("policy_text = ?");
        params.push(text);
        events.push(["policy_text", text.slice(0, 120)]);
      }
    }
    if (dto.policyEnabled !== undefined && dto.policyEnabled !== Boolean(before.policy_enabled)) {
      sets.push("policy_enabled = ?");
      params.push(dto.policyEnabled ? 1 : 0);
      // Al prenderlo por primera vez sin texto, queda el texto de ejemplo.
      if (dto.policyEnabled && !before.policy_text && dto.policyText === undefined) {
        sets.push("policy_text = ?");
        params.push(DEFAULT_POLICY_TEXT);
      }
      events.push([dto.policyEnabled ? "policy_on" : "policy_off", "Cartel de condiciones"]);
    }
    if (dto.showPrices !== undefined && dto.showPrices !== Boolean(before.show_prices)) {
      sets.push("show_prices = ?");
      params.push(dto.showPrices ? 1 : 0);
      events.push([dto.showPrices ? "prices_shown" : "prices_hidden", "Precios"]);
    }
    if (sets.length) {
      await this.databaseService.execute(`UPDATE saas_peluqueria_salons SET ${sets.join(", ")} WHERE id = ?`, [...params, salonId]);
      for (const [event, detail] of events) await this.logEvent(salonId, userId, event, detail);
    }
    return this.getAdminSettings(salonId);
  }

  // Lista de precios que edita el dueño (19/12/2026). Se respetan los ids que ya existen (las reservas
  // viejas guardan el texto del servicio, no el id, asi que cambiar nombres o precios no rompe nada).
  async saveServices(salonId: number, userId: number | null, dto: SavePeluqueriaServicesDto): Promise<PeluqueriaAdminSettings> {
    const used = new Set<string>();
    const slugify = (text: string) =>
      text
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 24) || "item";
    const services: PeluqueriaServiceItem[] = dto.services.map((item) => {
      const group = item.group.trim();
      const name = item.name.trim();
      if (!group || !name) throw new BadRequestException("Cada servicio necesita grupo y nombre.");
      let id = item.id?.trim() || `${slugify(group)}-${slugify(name)}`;
      for (let n = 2; used.has(id); n += 1) id = `${slugify(group)}-${slugify(name)}-${n}`;
      used.add(id);
      const price = item.price === null || item.price === undefined ? null : Math.round(Number(item.price) * 100) / 100;
      return { id, group, name, price };
    });
    await this.databaseService.execute(`UPDATE saas_peluqueria_salons SET services_json = ? WHERE id = ?`, [services.length ? JSON.stringify(services) : null, salonId]);
    await this.logEvent(salonId, userId, "prices_changed", `${services.length} servicios`);
    return this.getAdminSettings(salonId);
  }

  // ---- Dias que el local no trabaja (19/12/2026) ----
  // Por defecto de hoy en adelante (Montevideo). Con `to`, solo hasta esa fecha.
  async listClosedDays(salonId: number, from?: string, to?: string): Promise<string[]> {
    const start = from ?? montevideoNow().date;
    const rows = await this.databaseService.query<(RowDataPacket & { day: string })[]>(
      `SELECT DATE_FORMAT(closed_date, '%Y-%m-%d') AS day FROM saas_peluqueria_closed_days
       WHERE salon_id = ? AND closed_date >= ?${to ? " AND closed_date <= ?" : ""} ORDER BY closed_date LIMIT 400`,
      to ? [salonId, start, to] : [salonId, start]
    );
    return rows.map((row) => row.day);
  }

  // El dueño marca o desmarca un dia. Devuelve los dias cerrados y cuantos turnos ya hay ese dia
  // (para avisarle que les escriba: los turnos NO se borran solos).
  async setClosedDay(salonId: number, userId: number | null, date: string, closed: boolean): Promise<{ closedDates: string[]; reservationsThatDay: number }> {
    if (date < montevideoNow().date) throw new BadRequestException("Esa fecha ya pasó.");
    if (closed) {
      await this.databaseService.execute(`INSERT IGNORE INTO saas_peluqueria_closed_days (salon_id, closed_date) VALUES (?, ?)`, [salonId, date]);
    } else {
      await this.databaseService.execute(`DELETE FROM saas_peluqueria_closed_days WHERE salon_id = ? AND closed_date = ?`, [salonId, date]);
    }
    const [, month, day] = date.split("-");
    await this.logEvent(salonId, userId, closed ? "day_closed" : "day_opened", `${day}/${month}`);
    const count = await this.databaseService.query<(RowDataPacket & { total: number })[]>(
      `SELECT COUNT(*) AS total FROM saas_peluqueria_reservations WHERE salon_id = ? AND reservation_date = ?`,
      [salonId, date]
    );
    return { closedDates: await this.listClosedDays(salonId), reservationsThatDay: Number(count[0]?.total ?? 0) };
  }

  // Boton unico (03/12/2026): abre o cierra el turno activable para todos los dias.
  async setOptionalOpen(salonId: number, userId: number | null, open: boolean): Promise<{ open: boolean }> {
    const rows = await this.databaseService.query<SalonRow[]>(`SELECT schedule_json FROM saas_peluqueria_salons WHERE id = ? LIMIT 1`, [salonId]);
    if (!rows[0]) throw new NotFoundException("Peluquería no encontrada");
    const schedule = parseSchedule(rows[0].schedule_json);
    if (!schedule.optionalTimes?.length) throw new BadRequestException("Este local no tiene turnos para activar.");
    await this.databaseService.execute(`UPDATE saas_peluqueria_salons SET schedule_json = ? WHERE id = ?`, [JSON.stringify({ ...schedule, optionalOpen: open }), salonId]);
    await this.logEvent(salonId, userId, open ? "slot_opened" : "slot_closed", `${schedule.optionalTimes.join(", ")} (todos los días)`);
    return { open };
  }

  // Turnos cerrados por la dueña entre dos fechas (03/12/2026).
  async listClosedSlots(salonId: number, from: string, to: string): Promise<PeluqueriaBusySlot[]> {
    const rows = await this.databaseService.query<(RowDataPacket & { slot_date: string | Date; slot_time: string })[]>(
      `SELECT slot_date, slot_time FROM saas_peluqueria_closed_slots WHERE salon_id = ? AND slot_date BETWEEN ? AND ? ORDER BY slot_date, slot_time`,
      [salonId, from, to]
    );
    return rows.map((row) => ({ date: toMysqlDate(row.slot_date), time: row.slot_time }));
  }

  // Abrir o cerrar un turno de un dia. Solo los horarios activables del local.
  async setClosedSlot(salonId: number, userId: number | null, date: string, time: string, closed: boolean): Promise<{ ok: true }> {
    const rows = await this.databaseService.query<SalonRow[]>(`SELECT schedule_json FROM saas_peluqueria_salons WHERE id = ? LIMIT 1`, [salonId]);
    if (!rows[0]) throw new NotFoundException("Peluquería no encontrada");
    const schedule = parseSchedule(rows[0].schedule_json);
    if (!(schedule.optionalTimes ?? []).includes(time) || !isValidSlot(schedule, date, time)) {
      throw new BadRequestException("Ese turno no se puede cerrar.");
    }
    if (closed) {
      await this.databaseService.execute(
        `INSERT IGNORE INTO saas_peluqueria_closed_slots (salon_id, slot_date, slot_time) VALUES (?, ?, ?)`,
        [salonId, date, time]
      );
    } else {
      await this.databaseService.execute(`DELETE FROM saas_peluqueria_closed_slots WHERE salon_id = ? AND slot_date = ? AND slot_time = ?`, [salonId, date, time]);
    }
    const [, month, day] = date.split("-");
    await this.logEvent(salonId, userId, closed ? "slot_closed" : "slot_opened", `${day}/${month} ${time}`);
    return { ok: true };
  }

  // Para el panel del dueño: SOLO las reservas de su peluqueria.
  async listReservations(salonId: number): Promise<PeluqueriaReservation[]> {
    const rows = await this.databaseService.query<ReservationRow[]>(
      `SELECT r.id, r.barber_id, r.peluquero, r.reservation_date, r.reservation_time, r.client_name, r.client_phone,
              c.visits AS client_visits, r.service_name, r.created_at
       FROM saas_peluqueria_reservations r
       LEFT JOIN saas_peluqueria_clients c ON c.id = r.client_id
       WHERE r.salon_id = ?
       ORDER BY r.reservation_date ASC, r.reservation_time ASC`,
      [salonId]
    );
    return rows.map(mapRow);
  }

  // Vista "Ver reservas" de la demo, SIN login (30/11/2026, pedido explicito,
  // para mostrarla sin iniciar sesion). Atada al local "demo": ningun otro
  // local se puede ver por aca. Solo de hoy en adelante y solo lectura.
  async listDemoReservations(): Promise<PeluqueriaReservation[]> {
    const salon = await this.getSalonRow("demo");
    const rows = await this.databaseService.query<ReservationRow[]>(
      `SELECT id, barber_id, peluquero, reservation_date, reservation_time, client_name, client_phone, service_name, created_at
       FROM saas_peluqueria_reservations
       WHERE salon_id = ? AND reservation_date >= ?
       ORDER BY id DESC
       LIMIT 50`,
      [salon.id, montevideoNow().date]
    );
    return rows.map(mapRow);
  }

  // Demo (03/12/2026, pedido del usuario): agendar a mano y "Resetear reservas"
  // SIN login, igual que "Ver reservas". Atado al local "demo": ningun otro local
  // se puede tocar por aca.
  async createDemoReservation(dto: CreatePeluqueriaOwnerReservationDto) {
    const salon = await this.getSalonRow("demo");
    const result = await this.reserve(salon, dto, true);
    await this.logEvent(salon.id, null, "manual_reservation", null, result.id);
    return result;
  }

  async cancelDemoReservation(reservationId: number): Promise<{ ok: true }> {
    return this.cancelOwnerReservation((await this.getSalonRow("demo")).id, reservationId);
  }

  async resetDemoReservations(): Promise<{ ok: true; deleted: number }> {
    const salon = await this.getSalonRow("demo");
    if (salon.slug !== "demo") throw new NotFoundException("Peluquería no encontrada");
    const result = await this.databaseService.execute<ResultSetHeader>(`DELETE FROM saas_peluqueria_reservations WHERE salon_id = ?`, [salon.id]);
    await this.databaseService.execute(`DELETE FROM saas_peluqueria_clients WHERE salon_id = ?`, [salon.id]);
    await this.logEvent(salon.id, null, "reset_demo", `${result.affectedRows} reservas`);
    return { ok: true, deleted: result.affectedRows };
  }

  // Configuracion del dueño: sus peluqueros (tambien los desactivados) y el
  // horario. Siempre filtrado por el local del dueño que inicio sesion.
  async getAdminSettings(salonId: number): Promise<PeluqueriaAdminSettings> {
    const salons = await this.databaseService.query<RowDataPacket[]>(
      `SELECT schedule_json, theme, gallery_enabled, gallery_json, policy_text, policy_enabled, show_prices, services_json, extra_workers_enabled FROM saas_peluqueria_salons WHERE id = ? LIMIT 1`,
      [salonId]
    );
    if (!salons[0]) throw new NotFoundException("Peluquería no encontrada");
    const barbers = await this.databaseService.query<(BarberRow & { active: number })[]>(
      `SELECT id, name, active FROM saas_peluqueria_barbers WHERE salon_id = ? ORDER BY active DESC, position ASC, id ASC`,
      [salonId]
    );
    return {
      schedule: parseSchedule(String(salons[0].schedule_json)),
      closedDates: await this.listClosedDays(salonId),
      policyEnabled: Boolean(salons[0].policy_enabled),
      extraWorkersEnabled: Boolean(salons[0].extra_workers_enabled),
      policyText: salons[0].policy_text ? String(salons[0].policy_text) : DEFAULT_POLICY_TEXT,
      showPrices: Boolean(salons[0].show_prices),
      services: parseServices(salons[0].services_json as string | null),
      barbers: barbers.map((barber) => ({ id: barber.id, name: barber.name, active: Boolean(barber.active) })),
      theme: salons[0].theme ? String(salons[0].theme) : "estandar",
      galleryEnabled: Boolean(salons[0].gallery_enabled),
      gallery: parseGallery(salons[0].gallery_json as string | null).map((photo): PeluqueriaGalleryPhoto => ({ id: photo.id, url: photo.url }))
    };
  }

  // "Mis trabajos" (18/12/2026): la dueña sube fotos; viven en Cloudinary y en
  // la base solo queda el link. Solo para locales con gallery_enabled = 1.
  private async loadGallery(salonId: number): Promise<StoredPhoto[]> {
    const rows = await this.databaseService.query<RowDataPacket[]>(`SELECT gallery_enabled, gallery_json FROM saas_peluqueria_salons WHERE id = ? LIMIT 1`, [salonId]);
    if (!rows[0]) throw new NotFoundException("Peluquería no encontrada");
    if (!rows[0].gallery_enabled) throw new BadRequestException("Este local no tiene la sección Mis trabajos.");
    return parseGallery(rows[0].gallery_json as string | null);
  }

  private async saveGallery(salonId: number, photos: StoredPhoto[]) {
    await this.databaseService.execute(`UPDATE saas_peluqueria_salons SET gallery_json = ? WHERE id = ?`, [photos.length ? JSON.stringify(photos) : null, salonId]);
  }

  async addGalleryPhoto(salonId: number, salonSlug: string, dataUri: string, userId: number | null = null): Promise<PeluqueriaAdminSettings> {
    const photos = await this.loadGallery(salonId);
    if (photos.length >= MAX_GALLERY_PHOTOS) throw new BadRequestException(`Podés tener hasta ${MAX_GALLERY_PHOTOS} fotos. Borrá alguna para subir otra.`);
    const parsed = parsePhotoDataUri(dataUri);
    if (!parsed) throw new BadRequestException("La foto debe ser una imagen JPG, PNG o WebP.");
    if (!this.cloudinaryService.isConfigured()) throw new BadRequestException("El guardado de fotos no está disponible por ahora.");
    const upload = await this.cloudinaryService.uploadBuffer(parsed.buffer, `peluqueria/${salonSlug}`, `trabajo-${randomBytes(6).toString("hex")}`);
    const photo: StoredPhoto = { id: randomBytes(6).toString("hex"), url: this.cloudinaryService.optimizedUrl(upload.url), publicId: upload.publicId };
    // Se vuelve a leer justo antes de guardar por si se subieron dos fotos a la vez.
    const fresh = await this.loadGallery(salonId);
    await this.saveGallery(salonId, [...fresh, photo]);
    await this.logEvent(salonId, userId, "gallery_photo_added", null);
    return this.getAdminSettings(salonId);
  }

  async deleteGalleryPhoto(salonId: number, photoId: string, userId: number | null = null): Promise<PeluqueriaAdminSettings> {
    const photos = await this.loadGallery(salonId);
    const target = photos.find((photo) => photo.id === photoId);
    if (!target) throw new NotFoundException("Foto no encontrada");
    await this.saveGallery(salonId, photos.filter((photo) => photo.id !== photoId));
    await this.cloudinaryService.deleteByPublicId(target.publicId).catch(() => undefined);
    await this.logEvent(salonId, userId, "gallery_photo_deleted", null);
    return this.getAdminSettings(salonId);
  }

  // Estilo de colores del local (03/12/2026): lo elige el dueño y lo ven sus clientes.
  async saveTheme(salonId: number, theme: string, userId: number | null = null): Promise<PeluqueriaAdminSettings> {
    await this.databaseService.execute(`UPDATE saas_peluqueria_salons SET theme = ? WHERE id = ?`, [theme === "estandar" ? null : theme, salonId]);
    await this.logEvent(salonId, userId, "theme_changed", theme);
    return this.getAdminSettings(salonId);
  }

  // Para contar en Movimientos (salon y usuario salen de la sesion).
  // Extras del panel del dueño (30/12/2026): ganancia fija por turno y si tiene cuenta corriente.
  async getOwnerExtras(salonId: number): Promise<{ turnPrice: number | null; accountsEnabled: boolean }> {
    const rows = await this.databaseService.query<(RowDataPacket & { turn_price: number | null; accounts_enabled: number })[]>(
      `SELECT turn_price, accounts_enabled FROM saas_peluqueria_salons WHERE id = ? LIMIT 1`,
      [salonId]
    );
    return { turnPrice: rows[0]?.turn_price ?? null, accountsEnabled: Boolean(rows[0]?.accounts_enabled) };
  }

  async recordOwnerEvent(salonId: number, userId: number, event: string): Promise<{ ok: true }> {
    await this.logEvent(salonId, userId, event);
    return { ok: true };
  }

  // Movimientos (03/12/2026, pedido: "todo lo que se haga en la aplicacion que
  // nos muestre en movimientos"). Nunca rompe la accion si falla el registro.
  async logEvent(salonId: number, userId: number | null, event: string, detail: string | null = null, refId: number | null = null): Promise<void> {
    try {
      await this.databaseService.execute(
        `INSERT INTO saas_peluqueria_events (salon_id, user_id, event, detail, ref_id) VALUES (?, ?, ?, ?, ?)`,
        [salonId, userId, event.slice(0, 40), detail ? detail.slice(0, 200) : null, refId]
      );
    } catch {
      // se ignora a proposito
    }
  }

  // Alguien abrio el link de reservar de un local (sin login).
  // event: "client_visit" (abrio el link) o "client_prices" (miro los precios, 04/12/2026).
  async recordVisit(slug: string, event: "client_visit" | "client_prices" | "client_calendar" | "client_gallery" | "client_book_tap" = "client_visit"): Promise<{ ok: true }> {
    const salon = await this.getSalonRow(slug);
    await this.logEvent(salon.id, null, event);
    return { ok: true };
  }

  // Seccion "Vistas" del dueño (27/12/2026): cuanta gente entro a su link y que hizo. Sale de los
  // mismos eventos que ya van a Movimientos (una visita por celular/IP cada 30 min) + las reservas
  // reales. Los dias se cuentan en hora de Montevideo. Solo lectura.
  async getViewStats(salonId: number, daysInput: number): Promise<PeluqueriaViewStats> {
    const days = Math.min(Math.max(Math.floor(daysInput) || 7, 1), 30);
    const labelOf = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Montevideo", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    const labels: string[] = [];
    for (let back = days - 1; back >= 0; back--) labels.push(labelOf(new Date(Date.now() - back * 24 * 60 * 60 * 1000)));
    const first = labels[0];
    // Un dia de margen por la zona horaria; despues se filtra por la fecha de Montevideo.
    const since = new Date(Date.now() - (days + 1) * 24 * 60 * 60 * 1000);

    const events = await this.databaseService.query<(RowDataPacket & { event: string; at: string; detail: string | null })[]>(
      `SELECT event, detail, DATE_FORMAT(occurred_at, '%Y-%m-%dT%H:%i:%sZ') AS at FROM saas_peluqueria_events
       WHERE salon_id = ? AND occurred_at >= ? AND event IN ('client_visit','client_prices','client_calendar','client_gallery','client_book_tap','client_cancel')`,
      [salonId, since]
    );
    const perDay = new Map<string, number>(labels.map((label) => [label, 0]));
    const totals: Record<string, number> = {};
    const feed: PeluqueriaViewFeedItem[] = [];
    const feedKinds: Record<string, PeluqueriaViewFeedKind> = {
      client_visit: "visit",
      client_prices: "prices",
      client_gallery: "gallery",
      client_calendar: "calendar",
      client_book_tap: "bookTap",
      client_cancel: "cancelled"
    };
    for (const row of events) {
      const label = labelOf(new Date(row.at));
      if (label < first) continue;
      if (row.event === "client_cancel" && isPastCancelledTurno(row.detail, row.at)) continue;
      totals[row.event] = (totals[row.event] ?? 0) + 1;
      if (row.event === "client_visit") perDay.set(label, (perDay.get(label) ?? 0) + 1);
      // La cancelacion guarda "nombre · celular · peluquero · turno ..."; en la lista no hace falta el celular.
      const detail = row.event === "client_cancel" && row.detail ? row.detail.split(" · ").filter((_, index) => index !== 1).join(" · ") : undefined;
      feed.push({ at: row.at, kind: feedKinds[row.event], ...(detail ? { detail } : {}) });
    }

    // Reservas que hicieron los clientes (sin las que cargo el dueño a mano).
    const booked = await this.databaseService.query<(RowDataPacket & { created_at: string; client_name: string; peluquero: string; turno: string; hora: string; service_name: string | null })[]>(
      `SELECT DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, r.client_name, r.peluquero,
              DATE_FORMAT(r.reservation_date, '%d/%m') AS turno, r.reservation_time AS hora, r.service_name
       FROM saas_peluqueria_reservations r
       WHERE r.salon_id = ? AND r.created_at >= ?
         AND NOT EXISTS (SELECT 1 FROM saas_peluqueria_events e WHERE e.salon_id = r.salon_id AND e.event = 'manual_reservation' AND e.ref_id = r.id)`,
      [salonId, since]
    );
    const bookedRows = booked.filter((row) => labelOf(new Date(row.created_at)) >= first);
    const bookedCount = bookedRows.length;
    for (const row of bookedRows) {
      feed.push({ at: row.created_at, kind: "booked", detail: [row.client_name, row.peluquero, `turno ${row.turno} ${row.hora}`, row.service_name].filter(Boolean).join(" · ") });
    }
    feed.sort((a, b) => b.at.localeCompare(a.at));

    return {
      days,
      visits: totals.client_visit ?? 0,
      perDay: labels.map((date) => ({ date, visits: perDay.get(date) ?? 0 })),
      actions: {
        prices: totals.client_prices ?? 0,
        gallery: totals.client_gallery ?? 0,
        calendar: totals.client_calendar ?? 0,
        bookTap: totals.client_book_tap ?? 0,
        booked: bookedCount,
        cancelled: totals.client_cancel ?? 0
      },
      feed: feed.slice(0, 200)
    };
  }

  async saveSchedule(salonId: number, dto: SavePeluqueriaScheduleDto, userId: number | null = null): Promise<PeluqueriaAdminSettings> {
    const result = validateScheduleInput({ slotMinutes: dto.slotMinutes, days: dto.days });
    if ("error" in result) throw new BadRequestException(result.error);
    // Los turnos activables no se editan desde Configuracion: se conservan.
    const current = await this.databaseService.query<(RowDataPacket & { schedule_json: string })[]>(`SELECT schedule_json FROM saas_peluqueria_salons WHERE id = ? LIMIT 1`, [salonId]);
    const old = current[0] ? parseSchedule(current[0].schedule_json) : null;
    const toSave = {
      ...result.schedule,
      ...(old?.optionalTimes?.length ? { optionalTimes: old.optionalTimes, optionalOpen: old.optionalOpen === true } : {}),
      ...(old?.maxDays ? { maxDays: old.maxDays } : {})
    };
    await this.databaseService.execute(`UPDATE saas_peluqueria_salons SET schedule_json = ? WHERE id = ?`, [JSON.stringify(toSave), salonId]);
    await this.logEvent(salonId, userId, "schedule_saved", `turnos de ${dto.slotMinutes} min`);
    return this.getAdminSettings(salonId);
  }

  async addBarber(salonId: number, name: string, userId: number | null = null): Promise<PeluqueriaAdminSettings> {
    const cleanName = name.trim();
    if (cleanName.length < 2) throw new BadRequestException("Poné el nombre del peluquero.");
    // 19/12/2026: sumar trabajadores es una activacion con costo. Sin activarla solo se puede cargar el
    // primero (un local sin nadie). Los que ya tenia cada local se conservan.
    const flags = await this.databaseService.query<RowDataPacket[]>(
      `SELECT s.extra_workers_enabled, (SELECT COUNT(*) FROM saas_peluqueria_barbers b WHERE b.salon_id = s.id AND b.active = 1) AS activos FROM saas_peluqueria_salons s WHERE s.id = ? LIMIT 1`,
      [salonId]
    );
    if (flags[0] && !flags[0].extra_workers_enabled && Number(flags[0].activos) >= 1) {
      throw new BadRequestException("Sumar trabajadores es una activación. Activala en Configuración > Activaciones.");
    }
    try {
      await this.databaseService.execute(
        `INSERT INTO saas_peluqueria_barbers (salon_id, name, position, active)
         SELECT ?, ?, COALESCE(MAX(position), 0) + 1, 1 FROM saas_peluqueria_barbers WHERE salon_id = ?`,
        [salonId, cleanName, salonId]
      );
    } catch (error) {
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") {
        throw new ConflictException("Ya hay un peluquero con ese nombre (fijate si está desactivado).");
      }
      throw error;
    }
    await this.logEvent(salonId, userId, "barber_added", cleanName);
    return this.getAdminSettings(salonId);
  }

  // Cambia nombre y/o activo. Nunca se borra: las reservas viejas conservan
  // el nombre y el historial queda intacto; "desactivar" lo saca del link.
  async updateBarber(
    salonId: number,
    barberId: number,
    changes: { name?: string; active?: boolean },
    userId: number | null = null
  ): Promise<PeluqueriaAdminSettings> {
    const found = await this.databaseService.query<BarberRow[]>(`SELECT id, name FROM saas_peluqueria_barbers WHERE id = ? AND salon_id = ? LIMIT 1`, [barberId, salonId]);
    if (!found[0]) throw new NotFoundException("Peluquero no encontrado");

    if (changes.active === false) {
      const others = await this.databaseService.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM saas_peluqueria_barbers WHERE salon_id = ? AND active = 1 AND id <> ?`,
        [salonId, barberId]
      );
      if (Number(others[0]?.total ?? 0) === 0) throw new BadRequestException("Tiene que quedar al menos un peluquero activo.");
    }

    const sets: string[] = [];
    const params: Array<string | number> = [];
    if (changes.name !== undefined) {
      const cleanName = changes.name.trim();
      if (cleanName.length < 2) throw new BadRequestException("Poné el nombre del peluquero.");
      sets.push("name = ?");
      params.push(cleanName);
    }
    if (changes.active !== undefined) {
      sets.push("active = ?");
      params.push(changes.active ? 1 : 0);
    }
    if (sets.length > 0) {
      try {
        await this.databaseService.execute(`UPDATE saas_peluqueria_barbers SET ${sets.join(", ")} WHERE id = ? AND salon_id = ?`, [...params, barberId, salonId]);
      } catch (error) {
        if ((error as { code?: string }).code === "ER_DUP_ENTRY") throw new ConflictException("Ya hay un peluquero con ese nombre.");
        throw error;
      }
      const what = [
        changes.name !== undefined && changes.name.trim() !== found[0].name ? `${found[0].name} → ${changes.name.trim()}` : found[0].name,
        changes.active === false ? "desactivado" : changes.active === true ? "activado" : ""
      ].filter(Boolean);
      await this.logEvent(salonId, userId, "barber_updated", what.join(" · "));
    }
    return this.getAdminSettings(salonId);
  }

  async createReservation(slug: string, dto: CreatePeluqueriaReservationDto): Promise<{ id: number; peluquero: string; date: string; time: string; cancelToken?: string }> {
    const result = await this.reserve(await this.getSalonRow(slug), dto, false);
    // Llave para que la clienta cancele desde SU celular (04/12/2026). Se
    // guarda solo el hash; si falla, la reserva igual queda hecha.
    const cancelToken = randomBytes(24).toString("base64url");
    try {
      await this.databaseService.execute(`UPDATE saas_peluqueria_reservations SET cancel_token_hash = ? WHERE id = ?`, [hashCancelToken(cancelToken), result.id]);
      return { ...result, cancelToken };
    } catch {
      return result;
    }
  }

  // La clienta cancela su turno (04/12/2026). Solo con la llave de esa reserva
  // y antes de que empiece. Igual que la ✕ del dueño: se borra y el horario
  // queda libre; el detalle queda en Movimientos y el dueño ve el aviso.
  async cancelClientReservation(slug: string, reservationId: number, token: string): Promise<{ ok: true }> {
    const salon = await this.getSalonRow(slug);
    const rows = await this.databaseService.query<
      (RowDataPacket & { client_id: number | null; client_name: string; client_phone: string; peluquero: string; fecha: string; turno: string; hora: string; service_name: string | null })[]
    >(
      `SELECT client_id, client_name, client_phone, peluquero, DATE_FORMAT(reservation_date, '%Y-%m-%d') AS fecha,
              DATE_FORMAT(reservation_date, '%d/%m') AS turno, reservation_time AS hora, service_name
       FROM saas_peluqueria_reservations WHERE id = ? AND salon_id = ? AND cancel_token_hash = ? LIMIT 1`,
      [reservationId, salon.id, hashCancelToken(token)]
    );
    const row = rows[0];
    if (!row) throw new NotFoundException("Ese turno ya no existe.");
    const now = montevideoNow();
    if (row.fecha < now.date || (row.fecha === now.date && row.hora <= now.time)) {
      throw new BadRequestException("Ese turno ya empezó. Para cancelarlo, escribile al local.");
    }
    const result = await this.databaseService.execute<ResultSetHeader>(
      `DELETE FROM saas_peluqueria_reservations WHERE id = ? AND salon_id = ?`,
      [reservationId, salon.id]
    );
    if (result.affectedRows === 1) {
      const detail = [row.client_name, row.client_phone, row.peluquero, `turno ${row.turno} ${row.hora}`, row.service_name].filter(Boolean).join(" · ");
      await this.logEvent(salon.id, null, "client_cancel", detail, reservationId);
      if (row.client_id) {
        await this.databaseService.execute(
          `UPDATE saas_peluqueria_clients SET visits = GREATEST(visits - 1, 0) WHERE id = ? AND salon_id = ?`,
          [row.client_id, salon.id]
        );
      }
    }
    return { ok: true };
  }

  // Avisos para el panel del dueño: cancelaciones de clientas de las ultimas 2 semanas.
  async listClientCancellations(salonId: number): Promise<{ id: number; detail: string; at: string }[]> {
    const rows = await this.databaseService.query<(RowDataPacket & { id: number; detail: string | null; at: string })[]>(
      `SELECT id, detail, DATE_FORMAT(occurred_at, '%Y-%m-%dT%H:%i:%sZ') AS at FROM saas_peluqueria_events
       WHERE salon_id = ? AND event = 'client_cancel' AND occurred_at >= NOW() - INTERVAL 14 DAY
       ORDER BY id DESC LIMIT 60`,
      [salonId]
    );
    return rows
      .filter((row) => !isPastCancelledTurno(row.detail, row.at))
      .slice(0, 20)
      .map((row) => ({ id: Number(row.id), detail: row.detail ?? "", at: row.at }));
  }

  // Turno cargado por el dueño en SU local (salonId sale de su sesion).
  async createOwnerReservation(salonId: number, dto: CreatePeluqueriaOwnerReservationDto, userId: number | null = null) {
    const rows = await this.databaseService.query<SalonRow[]>(
      `SELECT id, slug, name, logo_url, schedule_json, services_json FROM saas_peluqueria_salons WHERE id = ? LIMIT 1`,
      [salonId]
    );
    if (!rows[0]) throw new NotFoundException("Peluquería no encontrada");
    const result = await this.reserve(rows[0], dto, true);
    // Marca la reserva como "agendada por el dueño" para Movimientos.
    await this.logEvent(salonId, userId, "manual_reservation", null, result.id);
    return result;
  }

  // Cancelar un turno: lo borra (el horario vuelve a quedar libre). Solo si es
  // del local del dueño que inicio sesion.
  async cancelOwnerReservation(salonId: number, reservationId: number, userId: number | null = null): Promise<{ ok: true }> {
    const rows = await this.databaseService.query<
      (RowDataPacket & { client_id: number | null; client_name: string; peluquero: string; turno: string; hora: string; service_name: string | null })[]
    >(
      `SELECT client_id, client_name, peluquero, DATE_FORMAT(reservation_date, '%d/%m') AS turno, reservation_time AS hora, service_name
       FROM saas_peluqueria_reservations WHERE id = ? AND salon_id = ? LIMIT 1`,
      [reservationId, salonId]
    );
    if (!rows[0]) throw new NotFoundException("Ese turno ya no existe.");
    const result = await this.databaseService.execute<ResultSetHeader>(
      `DELETE FROM saas_peluqueria_reservations WHERE id = ? AND salon_id = ?`,
      [reservationId, salonId]
    );
    if (result.affectedRows === 1) {
      const row = rows[0];
      const detail = [row.client_name, row.peluquero, `turno ${row.turno} ${row.hora}`, row.service_name].filter(Boolean).join(" · ");
      await this.logEvent(salonId, userId, "cancel_reservation", detail, reservationId);
    }
    // La visita no cuenta en la ficha del cliente.
    if (result.affectedRows === 1 && rows[0].client_id) {
      await this.databaseService.execute(
        `UPDATE saas_peluqueria_clients SET visits = GREATEST(visits - 1, 0) WHERE id = ? AND salon_id = ?`,
        [rows[0].client_id, salonId]
      );
    }
    return { ok: true };
  }

  // byOwner: el celular es opcional y puede anotar un horario de hoy que ya
  // empezo (alguien que cayo sin reservar). El resto de las reglas es igual.
  private async reserve(
    salon: SalonRow,
    dto: CreatePeluqueriaOwnerReservationDto,
    byOwner: boolean
  ): Promise<{ id: number; peluquero: string; date: string; time: string }> {
    const barbers = await this.databaseService.query<BarberRow[]>(
      `SELECT id, name FROM saas_peluqueria_barbers WHERE id = ? AND salon_id = ? AND active = 1 LIMIT 1`,
      [dto.barberId, salon.id]
    );
    const barber = barbers[0];
    if (!barber) throw new BadRequestException("Ese peluquero no existe en esta peluquería.");

    // El servidor valida el horario (no alcanza con lo que muestre la pantalla).
    const schedule = parseSchedule(salon.schedule_json);
    const now = montevideoNow();
    // Clienta: hasta maxDays corridos contando hoy (Lalita: 60, 04/12/2026).
    // Dueño: nunca menos que la clienta (antes quedaba en DAYS_AHEAD + 1).
    const lastDay = schedule.maxDays && !byOwner
      ? addDays(now.date, schedule.maxDays - 1)
      : addDays(now.date, Math.max(DAYS_AHEAD + 1, (schedule.maxDays ?? 0) - 1));
    if (dto.date < now.date || dto.date > lastDay) {
      throw new BadRequestException("Esa fecha no está disponible para reservar.");
    }
    if (!isValidSlot(schedule, dto.date, dto.time)) {
      throw new BadRequestException("Ese horario no existe en esta peluquería.");
    }
    if (!byOwner && dto.date === now.date && dto.time <= now.time) {
      throw new BadRequestException("Ese horario ya pasó.");
    }
    if (!byOwner) {
      const closedDay = await this.databaseService.query<RowDataPacket[]>(
        `SELECT 1 FROM saas_peluqueria_closed_days WHERE salon_id = ? AND closed_date = ? LIMIT 1`,
        [salon.id, dto.date]
      );
      if (closedDay.length > 0) throw new BadRequestException("Ese día el local no trabaja. Elegí otra fecha.");
    }
    if (!byOwner && lockedOptionalTimes(schedule).includes(dto.time)) {
      throw new ConflictException("Ese horario ya fue reservado. Elegí otro.");
    }
    if (!byOwner) {
      const closed = await this.databaseService.query<RowDataPacket[]>(
        `SELECT 1 FROM saas_peluqueria_closed_slots WHERE salon_id = ? AND slot_date = ? AND slot_time = ? LIMIT 1`,
        [salon.id, dto.date, dto.time]
      );
      if (closed.length > 0) throw new ConflictException("Ese horario ya fue reservado. Elegí otro.");
      // Que no se pise con una reserva hecha a otra hora (horario viejo).
      const sameDay = await this.databaseService.query<(RowDataPacket & { reservation_time: string })[]>(
        `SELECT reservation_time FROM saas_peluqueria_reservations WHERE salon_id = ? AND barber_id = ? AND reservation_date = ?`,
        [salon.id, barber.id, dto.date]
      );
      if (sameDay.some((row) => overlappingSlots(schedule, dto.date, row.reservation_time).includes(dto.time))) {
        throw new ConflictException("Ese horario ya fue reservado. Elegí otro.");
      }
    }

    const clientPhone = dto.clientPhone?.trim() ?? "";
    const phoneNorm = normalizePhone(clientPhone);
    const phoneOk = phoneNorm.length >= 7 && phoneNorm.length <= 15;
    if (!phoneOk && (!byOwner || clientPhone !== "")) {
      throw new BadRequestException("Revisá el número de celular.");
    }
    const clientName = dto.clientName.trim();
    if (clientName.length < 2) throw new BadRequestException("Poné el nombre.");

    // Servicio OPCIONAL (03/12/2026, pedido: "que la reserva siga siendo por
    // hora y lo demas medio opcional"). Si viene, tiene que ser de la lista del
    // local. Se guarda el texto, por si despues cambia la lista.
    // Pueden ser varios (ej. manos y pies): se guarda "Manos: X + Pies: Y · $total".
    const services = parseServices(salon.services_json);
    const wantedIds = [...new Set([...(dto.serviceIds ?? []), ...(dto.serviceId ? [dto.serviceId] : [])])];
    const chosen = wantedIds.map((id) => services.find((item) => item.id === id));
    if (chosen.some((item) => !item)) throw new BadRequestException("Ese servicio no existe en este local.");
    const picked = chosen as NonNullable<(typeof chosen)[number]>[];
    const total = picked.reduce((sum, item) => sum + (item.price ?? 0), 0);
    // Version simple: solo el grupo ("Manos + Pies"), validado contra la lista.
    const knownGroups = new Set(services.map((item) => item.group));
    const wantedGroups = [...new Set(dto.serviceGroups ?? [])].filter((group) => !picked.some((item) => item.group === group));
    if (wantedGroups.some((group) => !knownGroups.has(group))) throw new BadRequestException("Ese servicio no existe en este local.");
    const labels = [...picked.map(serviceLabel), ...wantedGroups];
    const serviceName = labels.length
      ? `${labels.join(" + ")}${total > 0 ? ` · ${total}` : ""}`.slice(0, 120)
      : null;

    let reservationId: number;
    try {
      const result = await this.databaseService.execute<ResultSetHeader>(
        `INSERT INTO saas_peluqueria_reservations (salon_id, barber_id, peluquero, reservation_date, reservation_time, client_name, client_phone, service_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [salon.id, barber.id, barber.name, dto.date, dto.time, clientName, clientPhone, serviceName]
      );
      reservationId = result.insertId;
    } catch (error) {
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") {
        throw new ConflictException("Ese horario ya fue reservado. Elegí otro.");
      }
      throw error;
    }

    // Ficha del cliente de este local (por celular). Si falla, la reserva ya
    // esta hecha: no se la rompe por esto. Sin celular no hay ficha.
    if (!phoneOk) return { id: reservationId, peluquero: barber.name, date: dto.date, time: dto.time };
    try {
      await this.databaseService.execute(
        `INSERT INTO saas_peluqueria_clients (salon_id, phone_norm, name, visits, last_visit_at)
         VALUES (?, ?, ?, 1, NOW())
         ON DUPLICATE KEY UPDATE name = VALUES(name), visits = visits + 1, last_visit_at = NOW()`,
        [salon.id, phoneNorm, clientName]
      );
      await this.databaseService.execute(
        `UPDATE saas_peluqueria_reservations SET client_id = (SELECT id FROM saas_peluqueria_clients WHERE salon_id = ? AND phone_norm = ?) WHERE id = ?`,
        [salon.id, phoneNorm, reservationId]
      );
    } catch {
      // se ignora a proposito
    }

    return { id: reservationId, peluquero: barber.name, date: dto.date, time: dto.time };
  }
}
