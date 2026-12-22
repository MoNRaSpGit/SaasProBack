// Fechas de Joyas: la base guarda UTC; Uruguay es UTC-3 todo el año. Un "dia" es el dia calendario
// de Montevideo (la joyeria no trabaja de noche). Las fechas se manejan como etiquetas YYYY-MM-DD.
const UY_OFFSET_HOURS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

// Las sesiones se cierran todos los dias a las 3:00 de Montevideo (06:00 UTC), mientras duerme (22/12/2026):
// al otro dia hay que ingresar de nuevo. Devuelve el ultimo corte y el proximo.
const SESSION_CUT_HOUR_UTC = 3 + UY_OFFSET_HOURS;
export function lastSessionCut(now: Date = new Date()): Date {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), SESSION_CUT_HOUR_UTC));
  return now.getTime() >= today.getTime() ? today : new Date(today.getTime() - DAY_MS);
}
export const nextSessionCut = (now: Date = new Date()): Date => new Date(lastSessionCut(now).getTime() + DAY_MS);
export const toSqlUtc = (date: Date): string => date.toISOString().slice(0, 19).replace("T", " ");

export type JoyasPeriod = "day" | "week" | "month";

const pad = (value: number) => String(value).padStart(2, "0");

export function todayLabel(now: Date = new Date()): string {
  return new Date(now.getTime() - UY_OFFSET_HOURS * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function isValidLabel(label: string | undefined): label is string {
  if (!label || !/^\d{4}-\d{2}-\d{2}$/.test(label)) return false;
  const [year, month, day] = label.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function addDays(label: string, days: number): string {
  const [year, month, day] = label.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day) + days * DAY_MS).toISOString().slice(0, 10);
}

export function addMonths(label: string, months: number): string {
  const [year, month] = label.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-01`;
}

export function daysBetween(fromLabel: string, toLabel: string): number {
  const parse = (label: string) => {
    const [year, month, day] = label.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((parse(toLabel) - parse(fromLabel)) / DAY_MS);
}

// 00:00 de Montevideo de ese dia, como texto UTC para comparar con las columnas DATETIME.
export function startUtc(label: string): string {
  const [year, month, day] = label.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day, UY_OFFSET_HOURS)).toISOString().slice(0, 19).replace("T", " ");
}

export type PeriodRange = { period: JoyasPeriod; from: string; to: string; prevFrom: string; prevTo: string };

// Rango [from, to) del periodo que contiene `ref` (hoy si no viene), y el periodo anterior de igual tamaño.
export function periodRange(period: JoyasPeriod, ref?: string): PeriodRange {
  const day = isValidLabel(ref) ? ref : todayLabel();
  if (period === "day") return { period, from: day, to: addDays(day, 1), prevFrom: addDays(day, -1), prevTo: day };
  if (period === "week") {
    const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // lunes = 0
    const from = addDays(day, -weekday);
    return { period, from, to: addDays(from, 7), prevFrom: addDays(from, -7), prevTo: from };
  }
  const from = `${day.slice(0, 7)}-01`;
  return { period, from, to: addMonths(from, 1), prevFrom: addMonths(from, -1), prevTo: from };
}
