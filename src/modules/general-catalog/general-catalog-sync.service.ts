import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { validGeneralPrice } from "./general-catalog.service";

type Shop = { source: string; table: string };
type Fresh = RowDataPacket & { id: number; barcode: string; source: string; name: string; price: string | null };

// Reparto nocturno (30/12/2026, pedido del usuario): a las 3:00 los productos NUEVOS que un comercio dio de alta
// (los anotados en saas_general_product_log) se agregan a los demas comercios que no los tengan.
// - Nunca pisa ni cambia un producto que el comercio ya tiene (INSERT IGNORE por codigo unico).
// - Entran con el precio que tiene HOY en el comercio que lo cargo y stock 0. Sin precio valido no se reparte
//   (a $0 se venderia gratis): queda pendiente hasta 30 dias por si le ponen precio.
// - Solo lo nuevo: el resto de la general no se copia, se sugiere al escanear.
// - Cada reparto queda en saas_general_sync_log con los codigos, para verlo o deshacerlo.
// La Claudia tiene su propia base: no se escribe desde aca.
@Injectable()
export class GeneralCatalogSyncService {
  private readonly logger = new Logger(GeneralCatalogSyncService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  @Cron("0 3 * * *", { timeZone: "America/Montevideo", name: "base-general-reparto" })
  async nightly(): Promise<void> {
    try {
      const result = await this.distribute();
      this.logger.log(`Base general, reparto: ${JSON.stringify(result)}`);
    } catch (error) {
      // Lo que no se repartio queda pendiente para la noche siguiente.
      this.logger.error(`Base general, reparto: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async shops(): Promise<Shop[]> {
    const tenants = await this.databaseService.query<(RowDataPacket & { id: number; slug: string })[]>(
      `SELECT id, slug FROM saas_market_tenants WHERE active = 1 AND slug NOT LIKE 'mkttest%'`
    );
    return [
      { source: "piloto", table: "saas_piloto_products" },
      { source: "gaby", table: "saas_gaby_products" },
      ...tenants.map((tenant) => ({ source: `market-${tenant.slug}`, table: `saas_market_t${Number(tenant.id)}_products` }))
    ];
  }

  async distribute(options: { dryRun?: boolean } = {}): Promise<{ products: number; withoutPrice: number; added: Record<string, number> }> {
    const fresh = await this.databaseService.query<Fresh[]>(
      `SELECT l.id, l.barcode, l.source, g.name, g.price FROM saas_general_product_log l
       JOIN saas_general_products g ON g.barcode = l.barcode
       WHERE l.event = 'new' AND l.distributed_at IS NULL AND l.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
       ORDER BY l.id LIMIT 2000`
    );
    const added: Record<string, number> = {};
    if (!fresh.length) return { products: 0, withoutPrice: 0, added };
    const shops = await this.shops();
    const codes = [...new Set(fresh.map((item) => item.barcode))];

    // Que tiene ya cada comercio (y a que precio), solo de estos codigos.
    const owned = new Map<string, Map<string, number>>();
    for (const shop of shops) {
      const rows = await this.databaseService.query<(RowDataPacket & { code: string; price: string })[]>(
        `SELECT barcode_normalized AS code, price FROM ${shop.table} WHERE barcode_normalized IN (${codes.map(() => "?").join(",")})`,
        codes
      );
      owned.set(shop.source, new Map(rows.map((row) => [row.code, Number(row.price)])));
    }

    const ready = fresh
      .map((item) => ({ ...item, final: validGeneralPrice(owned.get(item.source)?.get(item.barcode)) ?? validGeneralPrice(Number(item.price)) }))
      .filter((item): item is typeof item & { final: number } => item.final !== null);

    for (const shop of shops) {
      const missing = ready.filter((item) => !owned.get(shop.source)?.has(item.barcode));
      added[shop.source] = missing.length;
      if (options.dryRun || !missing.length) continue;
      await this.databaseService.withTransaction(async (connection) => {
        const [result] = await connection.query<ResultSetHeader>(`INSERT IGNORE INTO ${shop.table} (name, barcode, barcode_normalized, price, stock, status) VALUES ?`, [
          missing.map((item) => [item.name.slice(0, 180), item.barcode, item.barcode, item.final, 0, "active"])
        ]);
        added[shop.source] = result.affectedRows;
        await connection.query(`INSERT INTO saas_general_sync_log (shop, table_name, added, barcodes) VALUES (?, ?, ?, ?)`, [
          shop.source,
          shop.table,
          result.affectedRows,
          JSON.stringify(missing.map((item) => item.barcode))
        ]);
      });
    }
    if (!options.dryRun && ready.length) {
      await this.databaseService.query(`UPDATE saas_general_product_log SET distributed_at = NOW() WHERE id IN (${ready.map(() => "?").join(",")})`, ready.map((item) => item.id));
    }
    return { products: ready.length, withoutPrice: fresh.length - ready.length, added };
  }
}
