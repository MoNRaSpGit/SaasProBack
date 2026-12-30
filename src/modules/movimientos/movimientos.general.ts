import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { dayRangeUtc } from "./movimientos.dateUtils";

// Base GENERAL de productos en Movimientos (28/12/2026). SOLO LECTURA. Muestra los productos NUEVOS que
// fueron entrando a la base general desde los comercios: SOLO codigos que la base general NO tenia.
// Si el codigo ya existia (aunque el comercio le ponga otro nombre) no se muestra: manda el codigo, nunca el nombre.
// Sale de saas_general_product_log (ver market-general-catalog.service.ts).
export type GeneralEventRow = { t: string; label: string; detail: string };

const iso = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%dT%H:%i:%s')`;
const sourceLabel = (source: string) => {
  const nice = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
  if (source === "laclaudia") return "La Claudia";
  return source.startsWith("market-") ? `Market · ${nice(source.slice(7))}` : nice(source);
};

export async function generalEvents(db: DatabaseService, dayLabel?: string): Promise<GeneralEventRow[]> {
  const { start, end } = dayRangeUtc(dayLabel);
  try {
    const rows = await db.query<(RowDataPacket & { t: string; barcode: string; name: string; source: string; event: string })[]>(
      `SELECT ${iso("created_at")} AS t, barcode, name, source, event FROM saas_general_product_log WHERE event = 'new' AND created_at >= ? AND created_at < ?`,
      [start, end]
    );
    const syncs = await db
      .query<(RowDataPacket & { t: string; shop: string; added: number })[]>(
        `SELECT ${iso("created_at")} AS t, shop, added FROM saas_general_sync_log WHERE added > 0 AND created_at >= ? AND created_at < ?`,
        [start, end]
      )
      .catch(() => []);
    return [
      ...rows.map((row) => ({
        t: row.t,
        label: "Producto nuevo en la base general",
        detail: `${row.name} · ${row.barcode} · ${sourceLabel(row.source)}`
      })),
      // Reparto de las 3:00 (30/12/2026): cuantos productos nuevos recibio cada comercio.
      ...syncs.map((row) => ({ t: row.t, label: "Reparto de productos nuevos", detail: `${sourceLabel(row.shop)} recibió ${row.added}` }))
    ];
  } catch {
    return []; // la tabla se crea con el primer producto nuevo
  }
}

export async function generalLastActivity(db: DatabaseService): Promise<string | null> {
  try {
    const rows = await db.query<(RowDataPacket & { t: string | null })[]>(`SELECT ${iso("MAX(created_at)")} AS t FROM saas_general_product_log WHERE event = 'new'`);
    const last = rows[0]?.t;
    return last ? `${last}Z` : null;
  } catch {
    return null;
  }
}
