import { Injectable } from "@nestjs/common";
import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";

type FruitPriceRow = RowDataPacket & { name: string; price: string | number };

export type PilotoFruitPrice = { name: string; price: number };

// Lista de precios de Frutas y verduras (10/12/2026): un precio por nombre,
// compartido entre la tablet y el mostrador.
@Injectable()
export class PilotoFruitPricesService {
  constructor(private readonly databaseService: DatabaseService) {}

  async list(): Promise<{ items: PilotoFruitPrice[] }> {
    const rows = await this.databaseService.query<FruitPriceRow[]>(
      "SELECT name, price FROM saas_piloto_fruit_prices ORDER BY name"
    );
    return { items: rows.map((r) => ({ name: r.name, price: Number(r.price) })) };
  }

  async set(name: string, price: number): Promise<{ item: PilotoFruitPrice; previousPrice: number | null }> {
    const cleanName = name.trim();
    const previous = await this.databaseService.query<FruitPriceRow[]>(
      "SELECT name, price FROM saas_piloto_fruit_prices WHERE name = ?",
      [cleanName]
    );
    await this.databaseService.execute(
      `INSERT INTO saas_piloto_fruit_prices (name, price, updated_at) VALUES (?, ?, UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE price = VALUES(price), updated_at = UTC_TIMESTAMP()`,
      [cleanName, price]
    );
    return { item: { name: cleanName, price }, previousPrice: previous[0] ? Number(previous[0].price) : null };
  }
}
