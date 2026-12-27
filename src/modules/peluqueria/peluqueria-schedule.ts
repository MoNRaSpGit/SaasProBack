import { PeluqueriaSchedule, PeluqueriaServiceItem } from "./peluqueria.types";

// Servicios del local (columna services_json, la cargamos nosotros). Permisivo:
// si falta o esta roto, el local queda sin servicios y se reserva como siempre.
export function parseServices(raw: string | null): PeluqueriaServiceItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is PeluqueriaServiceItem =>
          typeof item?.id === "string" && typeof item?.name === "string" && typeof item?.group === "string"
      )
      .map((item) => ({
        id: item.id,
        group: item.group,
        name: item.name,
        price: Number.isFinite(Number(item.price)) && item.price !== null ? Number(item.price) : null
      }));
  } catch {
    return [];
  }
}

export function serviceLabel(service: PeluqueriaServiceItem): string {
  return `${service.group}: ${service.name}`;
}

// Cuantos dias hacia adelante se puede reservar.
export const DAYS_AHEAD = 14;

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function toMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function toTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

// Parsea el JSON guardado; si esta roto o vacio cae en un horario seguro
// (nunca debe romper la pantalla de la clienta).
export function parseSchedule(raw: string): PeluqueriaSchedule {
  try {
    const parsed = JSON.parse(raw) as PeluqueriaSchedule;
    const slotMinutes = Number(parsed.slotMinutes);
    if (!Number.isFinite(slotMinutes) || slotMinutes < 10 || slotMinutes > 240) throw new Error("slot");
    const days: PeluqueriaSchedule["days"] = {};
    for (const [day, ranges] of Object.entries(parsed.days ?? {})) {
      if (!/^[0-6]$/.test(day) || !Array.isArray(ranges)) continue;
      const clean = ranges.filter(
        (range) => Array.isArray(range) && TIME_PATTERN.test(range[0]) && TIME_PATTERN.test(range[1]) && toMinutes(range[0]) < toMinutes(range[1])
      ) as Array<[string, string]>;
      if (clean.length > 0) days[day] = clean;
    }
    const optionalTimes = Array.isArray(parsed.optionalTimes) ? parsed.optionalTimes.filter((time) => typeof time === "string" && TIME_PATTERN.test(time)) : [];
    const result: PeluqueriaSchedule = { slotMinutes, days };
    if (optionalTimes.length > 0) {
      result.optionalTimes = optionalTimes;
      result.optionalOpen = parsed.optionalOpen === true;
    }
    const maxDays = Number(parsed.maxDays);
    if (Number.isInteger(maxDays) && maxDays >= 1 && maxDays <= 60) result.maxDays = maxDays;
    return result;
  } catch {
    return { slotMinutes: 60, days: { 1: [["09:00", "19:00"]], 2: [["09:00", "19:00"]], 3: [["09:00", "19:00"]], 4: [["09:00", "19:00"]], 5: [["09:00", "19:00"]], 6: [["09:00", "19:00"]] } };
  }
}

export function buildSlotsForWeekday(schedule: PeluqueriaSchedule, weekday: number): string[] {
  const slots: string[] = [];
  for (const [start, end] of schedule.days[String(weekday)] ?? []) {
    for (let minute = toMinutes(start); minute + schedule.slotMinutes <= toMinutes(end); minute += schedule.slotMinutes) {
      slots.push(toTime(minute));
    }
  }
  return slots;
}

// Dia de la semana de "YYYY-MM-DD" sin depender de la zona horaria del servidor.
export function weekdayOf(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

// Turnos del dia que se pisan con una reserva hecha a otra hora (ej. una
// reserva de 17:00 que quedo de un horario viejo, con turnos nuevos de 16 y 18).
export function overlappingSlots(schedule: PeluqueriaSchedule, dateKey: string, time: string): string[] {
  if (!TIME_PATTERN.test(time)) return [];
  const start = toMinutes(time);
  const end = start + schedule.slotMinutes;
  return buildSlotsForWeekday(schedule, weekdayOf(dateKey)).filter((slot) => {
    const slotStart = toMinutes(slot);
    return slot !== time && slotStart < end && start < slotStart + schedule.slotMinutes;
  });
}

// Turnos que para la clienta estan ocupados todo el tiempo: los activables
// mientras la dueña no los abra.
export function lockedOptionalTimes(schedule: PeluqueriaSchedule): string[] {
  return schedule.optionalOpen ? [] : (schedule.optionalTimes ?? []);
}

export function isValidSlot(schedule: PeluqueriaSchedule, dateKey: string, time: string): boolean {
  return buildSlotsForWeekday(schedule, weekdayOf(dateKey)).includes(time);
}

// "Ahora" en Montevideo (el servidor corre en UTC).
// Cancelaciones viejas (27/12/2026): el aviso guarda "... · turno 22/12 10:00 · ..." (sin año). Si ese día ya
// pasó (en Montevideo), la cancelación ya no le sirve al dueño y no se muestra. Sin fecha legible: se muestra.
export function isPastCancelledTurno(detail: string | null | undefined, occurredAtIso: string): boolean {
  const match = /turno (\d{2})\/(\d{2})/.exec(detail ?? "");
  if (!match) return false;
  const day = match[1];
  const month = match[2];
  const today = montevideoNow().date;
  const eventDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Montevideo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(occurredAtIso));
  let year = Number(eventDate.slice(0, 4));
  // Cancelo en diciembre un turno de enero: el turno es del año siguiente.
  if (Number(month) < Number(eventDate.slice(5, 7)) - 6) year += 1;
  return `${year}-${month}-${day}` < today;
}

export function montevideoNow(): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Montevideo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

export function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + days));
  return result.toISOString().slice(0, 10);
}

// Solo digitos, sin el 598 de Uruguay y con el 0 inicial de los celulares:
// "+598 99 123 456", "099123456" y "99123456" son el mismo cliente.
export function normalizePhone(phone: string): string {
  let digits = phone.replace(/\D/g, "");
  if (digits.startsWith("598") && digits.length >= 11) digits = digits.slice(3);
  if (digits.length === 8 && digits.startsWith("9")) digits = `0${digits}`;
  return digits;
}

// Validacion ESTRICTA del horario que manda el dueño (parseSchedule es
// permisivo a proposito, para no romper la pantalla de la clienta). Devuelve
// el horario limpio o el motivo del rechazo.
export function validateScheduleInput(input: PeluqueriaSchedule): { schedule: PeluqueriaSchedule } | { error: string } {
  const days: PeluqueriaSchedule["days"] = {};
  for (const [day, ranges] of Object.entries(input.days ?? {})) {
    if (!/^[0-6]$/.test(day) || !Array.isArray(ranges)) return { error: "Día inválido en el horario." };
    if (ranges.length === 0) continue;
    if (ranges.length > 4) return { error: "Hasta 4 tramos por día." };
    const clean: Array<[string, string]> = [];
    for (const range of ranges) {
      if (!Array.isArray(range) || typeof range[0] !== "string" || typeof range[1] !== "string") return { error: "Tramo inválido." };
      if (!TIME_PATTERN.test(range[0]) || !TIME_PATTERN.test(range[1])) return { error: "Las horas tienen que ser HH:MM." };
      if (toMinutes(range[0]) >= toMinutes(range[1])) return { error: "En cada tramo, el cierre tiene que ser después de la apertura." };
      clean.push([range[0], range[1]]);
    }
    clean.sort((a, b) => toMinutes(a[0]) - toMinutes(b[0]));
    for (let index = 1; index < clean.length; index += 1) {
      if (toMinutes(clean[index][0]) < toMinutes(clean[index - 1][1])) return { error: "Los tramos de un mismo día no se pueden pisar." };
    }
    days[day] = clean;
  }
  if (Object.keys(days).length === 0) return { error: "Dejá abierto al menos un día." };
  return { schedule: { slotMinutes: input.slotMinutes, days } };
}
