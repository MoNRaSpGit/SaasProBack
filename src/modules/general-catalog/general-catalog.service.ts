import { Injectable, Logger } from "@nestjs/common";
import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";

// Base GENERAL de productos (28/12/2026). Codigo + nombre + categoria y, desde el
// 30/12/2026, un precio de REFERENCIA (el ultimo con que se dio de alta en algun comercio). Nunca stock ni fotos.
// La usan Market, Piloto, Gaby y (por la puerta con clave, ver general-catalog.controller.ts) La Claudia.
// 1) Cada producto NUEVO que un comercio da de alta se anota aca (feed). Nunca pisa un nombre que ya
//    esta; si el nombre es distinto queda en el registro como "para revisar".
// 2) Cuando alguien escanea un codigo que su comercio no tiene, se le SUGIEREN nombre y precio (suggest),
//    sin decir de que comercio salen. La persona confirma o corrige.
// 3) A las 3:00 lo NUEVO se reparte a los demas comercios (general-catalog-sync.service.ts).
// Todo va protegido: si algo falla, el alta del producto del comercio sigue normal.
const INTERNAL_TAGS = /^(?:ch|fd|che|verde)$/i; // marcas internas, sueltas entre parentesis
const INTERNAL_NOTE = /\b(?:resolver|eliminar|revisar|borrar|add|img|imag|imagen|foto|tama[nñ]o|sin imagen)\b/i; // notas internas
const PLACEHOLDERS = /^(producto manual|producto no encontrado|sin nombre|nuevo producto|s\/n)$/i;

// Orden de mayusculas (30/12/2026, pedido del usuario): empieza con mayuscula y nada de TODO MAYUSCULA ni
// mayusculas en el medio ("carAMELOS" -> "Caramelos"). Lo que ya esta bien ("Fideos Adria") no se toca, y
// las siglas cortas (UHT, OCB) quedan si el resto del nombre no esta todo en mayusculas.
const UPPER = "A-ZÁÉÍÓÚÜÑ";
const LOWER = "a-záéíóúüñ";
export function tidyNameCase(raw: string): string {
  const allCaps = !new RegExp(`[${LOWER}]`).test(raw);
  const name = raw.replace(new RegExp(`[${UPPER}${LOWER}]+`, "g"), (word, at: number) => {
    const afterNumber = /\d\s*$/.test(raw.slice(0, at));
    if (afterNumber && /^(?:gr|grs|g|ml|kg|cc|cm|un|uni|unidades|lts|lt)$/i.test(word)) return word.toLowerCase();
    if (word.length === 1) return allCaps && !afterNumber ? word.toLowerCase() : word;
    const shouting = new RegExp(`^[${UPPER}]+$`).test(word);
    if (shouting) return allCaps || word.length > 3 ? word.toLowerCase() : word;
    return word.charAt(0) + word.slice(1).toLowerCase();
  });
  return name.replace(new RegExp(`[${UPPER}${LOWER}]`), (first) => first.toUpperCase());
}

export function cleanGeneralName(raw: string): string | null {
  const name = String(raw ?? "")
    .replace(/\(([^)]*)\)/g, (all, inner: string) => (INTERNAL_NOTE.test(inner) || INTERNAL_TAGS.test(inner.trim()) ? " " : all))
    .replace(/\?+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (name.length < 3 || name.length > 180) return null;
  if (!/[a-záéíóúñü]/i.test(name)) return null;
  if (PLACEHOLDERS.test(name)) return null;
  if (/[<>]/.test(name) || /\btest\b/i.test(name)) return null;
  // Nombres sin sentido (30/12/2026, pedido del usuario): "Fff", "jgggj", "sn", "prueba"... mejor no cargarlos.
  if (/([a-zñ])\1{2,}/i.test(name) || /^(sn|s n|prueba.*|probando.*)$/i.test(name)) return null;
  return tidyNameCase(name);
}

export function validGeneralBarcode(raw: string): string | null {
  const barcode = String(raw ?? "").trim().replace(/\s+/g, "");
  if (!/^\d{6,14}$/.test(barcode) || /^0+$/.test(barcode)) return null;
  return barcode;
}

// Precio que sirve de referencia: 999 es "sin precio" y los muy altos suelen ser errores de carga.
export function validGeneralPrice(value: number | null | undefined): number | null {
  const price = Math.round(Number(value) * 100) / 100;
  return Number.isFinite(price) && price > 0 && price < 5000 && price !== 999 ? price : null;
}

const normalizeForCompare = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();

@Injectable()
export class GeneralCatalogService {
  private readonly logger = new Logger(GeneralCatalogService.name);
  private ensured = false;

  constructor(private readonly databaseService: DatabaseService) {}

  private async ensureTables(): Promise<void> {
    if (this.ensured) return;
    await this.databaseService.execute(`CREATE TABLE IF NOT EXISTS saas_general_products (
      barcode VARCHAR(20) NOT NULL PRIMARY KEY,
      name VARCHAR(200) NOT NULL,
      category VARCHAR(80) NULL,
      price DECIMAL(12,2) NULL,
      sources VARCHAR(120) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_general_products_name (name(60))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await this.databaseService.execute(`CREATE TABLE IF NOT EXISTS saas_general_product_log (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      barcode VARCHAR(20) NOT NULL,
      name VARCHAR(200) NOT NULL,
      source VARCHAR(80) NOT NULL,
      event ENUM('new','conflict') NOT NULL,
      distributed_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_general_log_created (created_at),
      KEY idx_general_log_barcode (barcode)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    this.ensured = true;
  }

  // Anota un producto nuevo de un comercio. source = quien lo cargo ("piloto", "gaby", "laclaudia",
  // "market-<comercio>"). NUNCA lanza error ni frena el alta del comercio.
  async feed(source: string, rawBarcode: string, rawName: string, rawPrice?: number): Promise<void> {
    try {
      if (!/^[a-z0-9_-]{2,60}$/.test(source) || source.startsWith("market-mkttest")) return; // comercios de prueba: no cuentan
      const barcode = validGeneralBarcode(rawBarcode);
      const name = cleanGeneralName(rawName);
      const price = validGeneralPrice(rawPrice);
      if (!barcode || !name) return;
      await this.ensureTables();

      const rows = await this.databaseService.query<(RowDataPacket & { name: string; sources: string })[]>(
        `SELECT name, sources FROM saas_general_products WHERE barcode = ? LIMIT 1`,
        [barcode]
      );
      const current = rows[0];
      if (!current) {
        await this.databaseService.execute(`INSERT IGNORE INTO saas_general_products (barcode, name, category, sources, price) VALUES (?, ?, NULL, ?, ?)`, [barcode, name, source, price]);
        await this.databaseService.execute(`INSERT INTO saas_general_product_log (barcode, name, source, event) VALUES (?, ?, ?, 'new')`, [barcode, name, source]);
        return;
      }

      if (price !== null) await this.databaseService.execute(`UPDATE saas_general_products SET price = ? WHERE barcode = ?`, [price, barcode]);
      const sources = String(current.sources || "").split(",").filter(Boolean);
      if (!sources.includes(source) && [...sources, source].join(",").length <= 120) {
        await this.databaseService.execute(`UPDATE saas_general_products SET sources = ? WHERE barcode = ?`, [[...sources, source].join(","), barcode]);
      }

      const a = normalizeForCompare(current.name);
      const b = normalizeForCompare(name);
      if (a === b || a.includes(b) || b.includes(a)) return; // mismo producto (uno solo lo escribio mas largo)

      // Nombre distinto para el mismo codigo: NO se pisa; se anota una sola vez para revisar.
      const already = await this.databaseService.query<(RowDataPacket & { n: number })[]>(
        `SELECT COUNT(*) AS n FROM saas_general_product_log WHERE barcode = ? AND name = ? AND event = 'conflict'`,
        [barcode, name]
      );
      if (Number(already[0]?.n ?? 0) === 0) {
        await this.databaseService.execute(`INSERT INTO saas_general_product_log (barcode, name, source, event) VALUES (?, ?, ?, 'conflict')`, [barcode, name, source]);
      }
    } catch (error) {
      this.logger.warn(`Base general (feed): ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Nombre y precio sugeridos para un codigo que el comercio no tiene (null si la general tampoco lo conoce).
  async suggest(rawBarcode: string): Promise<{ name: string | null; price: number | null }> {
    const nothing = { name: null, price: null };
    try {
      const barcode = validGeneralBarcode(rawBarcode);
      if (!barcode) return nothing;
      await this.ensureTables();
      const rows = await this.databaseService.query<(RowDataPacket & { name: string; price: string | null })[]>(`SELECT name, price FROM saas_general_products WHERE barcode = ? LIMIT 1`, [barcode]);
      return rows[0] ? { name: rows[0].name, price: validGeneralPrice(Number(rows[0].price)) } : nothing;
    } catch (error) {
      this.logger.warn(`Base general (suggest): ${error instanceof Error ? error.message : String(error)}`);
      return nothing;
    }
  }
}
