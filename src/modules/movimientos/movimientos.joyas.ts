import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { dayRangeUtc } from "./movimientos.dateUtils";

// Logic Lab Admin (Joyas) en Movimientos. SOLO LECTURA. Desde el 21/12/2026 (pedido del usuario: "solo ver
// si ella esta entrando y saliendo") se muestra unicamente quien ingreso y que pestanas abrio; no se
// listan ventas, entregas ni gastos (siguen en la app, pero no en este registro). Todo sale de
// saas_joyas_events (kind "login" y "tab").
export type JoyasEventRow = { t: string; label: string; detail: string; kind?: "credito" | "pago" | "accion" };
export type JoyasStat = { label: string; value: number; money?: boolean; home?: boolean };

const iso = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%s')`;

export async function joyasEvents(db: DatabaseService, dayLabel?: string): Promise<JoyasEventRow[]> {
  const { start, end } = dayRangeUtc(dayLabel);
  const events = await db.query<(RowDataPacket & { t: string; kind: string; summary: string; user_name: string })[]>(
    `SELECT ${iso("created_at")} AS t, kind, summary, user_name FROM saas_joyas_events WHERE kind IN ('login', 'tab') AND created_at >= ? AND created_at < ?`,
    [start, end]
  );
  return events.map((event) => (event.kind === "login" ? { t: event.t, label: "Ingresó", detail: event.user_name } : { t: event.t, label: "Abrió una pestaña", detail: [event.summary, event.user_name].filter(Boolean).join(" · ") }));
}

// Numeros del dia para la portada de la tarjeta: solo ingresos.
export async function joyasNumbers(db: DatabaseService, dayLabel?: string): Promise<JoyasStat[]> {
  const { start, end } = dayRangeUtc(dayLabel);
  const logins = await db.query<(RowDataPacket & { n: number })[]>(`SELECT COUNT(*) AS n FROM saas_joyas_events WHERE kind = 'login' AND created_at >= ? AND created_at < ?`, [start, end]);
  return [{ label: "ingresos", value: Number(logins[0]?.n ?? 0), home: true }];
}

export async function joyasLastActivity(db: DatabaseService): Promise<string | null> {
  const rows = await db.query<(RowDataPacket & { t: string | null })[]>(`SELECT ${iso("MAX(created_at)")} AS t FROM saas_joyas_events WHERE kind IN ('login', 'tab')`);
  const last = rows[0]?.t;
  return last ? `${last}Z` : null;
}
