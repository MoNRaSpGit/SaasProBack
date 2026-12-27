// Fechas de Market, hora Montevideo. El "dia" es COMERCIAL y corta a las 4:00 (20/12/2026, pedido
// explicito): a las 00:00 no cambia nada, la venta de la madrugada sigue siendo de la noche anterior y
// el turno sigue abierto hasta las 4:00 (ahi se cierra solo si nadie lo cerro). Logica pura (sin DB).
import { BadRequestException } from "@nestjs/common";

const MONTEVIDEO_UTC_OFFSET_HOURS = 3;
export const DAY_CUT_HOUR = 4;

// Fecha de calendario (la del almanaque).
export function getTodayDateLabel(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Montevideo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

// Dia comercial: antes de las 4:00 todavia es el dia anterior.
export function getBusinessDateLabel(date = new Date()): string {
  return getTodayDateLabel(new Date(date.getTime() - DAY_CUT_HOUR * 60 * 60 * 1000));
}

const toSql = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ");

// Ultimo corte de las 4:00 (UTC): todo turno abierto antes de eso ya tendria que estar cerrado.
export function lastDayCutUtc(now = new Date()): string {
  const [year, month, day] = getBusinessDateLabel(now).split("-").map(Number);
  return toSql(new Date(Date.UTC(year, month - 1, day, MONTEVIDEO_UTC_OFFSET_HOURS + DAY_CUT_HOUR, 0, 0)));
}

// Proximo corte de las 4:00 (Montevideo): ahi vencen TODAS las sesiones (27/12/2026, pedido explicito:
// que nadie quede con la sesion abierta de un dia para el otro, en ningun equipo).
export function nextDayCutDate(now = new Date()): Date {
  const cutHourUtc = MONTEVIDEO_UTC_OFFSET_HOURS + DAY_CUT_HOUR;
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), cutHourUtc, 0, 0));
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

// Rango (UTC) de un dia comercial: de las 4:00 de ese dia a las 4:00 del siguiente.
export function buildDayRangeUtc(dateLabel: string): { startIso: string; endIso: string } {
  const match = String(dateLabel || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new BadRequestException("La fecha debe tener formato YYYY-MM-DD.");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const startHour = MONTEVIDEO_UTC_OFFSET_HOURS + DAY_CUT_HOUR;

  return {
    startIso: toSql(new Date(Date.UTC(year, month - 1, day, startHour, 0, 0))),
    endIso: toSql(new Date(Date.UTC(year, month - 1, day + 1, startHour, 0, 0)))
  };
}
