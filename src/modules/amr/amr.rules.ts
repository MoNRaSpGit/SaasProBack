import { AmrBusiness } from "./amr.types";

// Error con un mensaje pensado para que el asistente se lo explique al cliente.
export class AmrRuleError extends Error {}

export const DAY_NAMES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

export function montevideoNow(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Montevideo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((part) => [part.type, part.value])
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, time: `${parts.hour}:${parts.minute}`, day: DAY_NAMES[weekday(date)] };
}

export function weekday(date: string) {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

export function requireText(value: unknown, field: string, max = 200) {
  if (typeof value !== "string" || !value.trim()) throw new AmrRuleError(`Falta ${field}`);
  return value.trim().slice(0, max);
}

export function requirePhone(value: unknown) {
  const phone = requireText(value, "el teléfono", 40);
  const digits = phone.replace(/\D/g, "").length;
  if (digits < 8 || digits > 13) throw new AmrRuleError("El teléfono parece incompleto, pedilo de nuevo");
  return phone;
}

export function requireDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new AmrRuleError("La fecha va como AAAA-MM-DD");
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new AmrRuleError("Esa fecha no existe");
  return value;
}

const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

export function freeSlots(business: AmrBusiness, date: string, taken: string[], now = montevideoNow()) {
  if (date < now.date) throw new AmrRuleError("Esa fecha ya pasó");
  const hours = business.hours[String(weekday(date))];
  const day = DAY_NAMES[weekday(date)];
  if (!hours || business.holidays.includes(date)) return { date, day, open: false, free: [] as string[] };
  const free: string[] = [];
  for (let minute = toMinutes(hours[0]); minute + 30 <= toMinutes(hours[1]); minute += 30) {
    const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    if ((date > now.date || time > now.time) && !taken.includes(time)) free.push(time);
  }
  return { date, day, open: true, free };
}

const EMPTY_WORDS = new Set(["de", "del", "la", "el", "los", "las", "y", "con", "para", "por"]);
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

function wordMatches(word: string, candidate: string) {
  // "250" encuentra "x250g" pero no "1250".
  if (/^\d+$/.test(word)) return candidate.match(/^x?(\d+)/)?.[1] === word;
  return candidate.startsWith(word) || (word.length > 3 && candidate.includes(word));
}

// exact = tienen todas las palabras; similar = las que mas palabras comparten.
export function searchByName<T extends { name: string }>(items: T[], text: string) {
  const words = wordsOf(text)
    .filter((word) => !EMPTY_WORDS.has(word))
    .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));
  if (!words.length) return { exact: [] as T[], similar: [] as T[] };
  const scored = items.map((item) => {
    const candidates = wordsOf(item.name);
    return { item, score: words.filter((word) => candidates.some((candidate) => wordMatches(word, candidate))).length };
  });
  const best = scored.reduce((max, { score }) => Math.max(max, score), 0);
  return {
    exact: scored.filter(({ score }) => score === words.length).map(({ item }) => item),
    similar: best ? scored.filter(({ score }) => score === best).map(({ item }) => item) : []
  };
}

export const roundMoney = (value: number) => Math.round(value * 100) / 100;
