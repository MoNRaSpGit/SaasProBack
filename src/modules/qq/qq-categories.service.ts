import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { CloudinaryService } from "../../shared/cloudinary/cloudinary.service";
import { DatabaseService } from "../../shared/database/database.service";
import { parseImageDataUri } from "./qq-products.service";

export type QqCategoryNode = { id: number; key: string; label: string; imageUrl: string | null; subcategories: Array<{ id: number; key: string; label: string }> };

type CategoryRow = RowDataPacket & { id: number; parent_id: number | null; slug: string; label: string; position: number; image_url?: string | null };

// Lista de categorias de QQ (16/11/2026) que arrancaba fija en el frontend: se carga
// una sola vez si la tabla esta vacia, asi lo que ya hay sigue igual.
const DEFAULT_TREE: Array<{ key: string; label: string; subs: Array<[string, string]> }> = [
  { key: "musica", label: "Música", subs: [] },
  { key: "cine", label: "Cine", subs: [] },
  { key: "videojuegos", label: "Video juegos", subs: [] },
  { key: "pagina-web", label: "Página web", subs: [] },
  { key: "anime", label: "Anime", subs: [] },
  { key: "herramientas", label: "Herramientas", subs: [] },
  { key: "tv", label: "TV", subs: [] }
];

// "Pulseras de búzios" -> "pulseras-de-buzios". Es la clave que se guarda en
// los productos: se genera una vez y no se cambia nunca.
export function slugify(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

@Injectable()
export class QqCategoriesService {
  private seeded: Promise<void> | null = null;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly cloudinaryService: CloudinaryService
  ) {}

  private ensureSeeded(): Promise<void> {
    if (!this.seeded) {
      this.seeded = (async () => {
        await this.databaseService.execute(`CREATE TABLE IF NOT EXISTS saas_qq_categories (
          id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, parent_id INT UNSIGNED NULL, slug VARCHAR(80) NOT NULL, label VARCHAR(120) NOT NULL,
          position INT UNSIGNED NOT NULL DEFAULT 0, image_url VARCHAR(500) NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_qq_categories_parent_slug (parent_id, slug), KEY idx_qq_categories_parent (parent_id, position)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
        const count = await this.databaseService.query<(RowDataPacket & { total: number })[]>(`SELECT COUNT(*) AS total FROM saas_qq_categories`);
        if (Number(count[0]?.total ?? 0) > 0) return;
        let position = 0;
        for (const genre of DEFAULT_TREE) {
          const result = await this.databaseService.execute<ResultSetHeader>(
            `INSERT INTO saas_qq_categories (parent_id, slug, label, position) VALUES (NULL, ?, ?, ?)`,
            [genre.key, genre.label, position++]
          );
          let subPosition = 0;
          for (const [slug, label] of genre.subs) {
            await this.databaseService.execute(`INSERT INTO saas_qq_categories (parent_id, slug, label, position) VALUES (?, ?, ?, ?)`, [
              result.insertId,
              slug,
              label,
              subPosition++
            ]);
          }
        }
      })().catch((error) => {
        this.seeded = null;
        throw error;
      });
    }
    return this.seeded;
  }

  async list(): Promise<{ items: QqCategoryNode[] }> {
    await this.ensureSeeded();
    const rows = await this.databaseService.query<CategoryRow[]>(
      `SELECT id, parent_id, slug, label, position, image_url FROM saas_qq_categories ORDER BY position ASC, id ASC`
    );
    const parents = rows.filter((row) => row.parent_id === null);
    return {
      items: parents.map((parent) => ({
        id: parent.id,
        key: parent.slug,
        label: parent.label,
        imageUrl: parent.image_url ?? null,
        subcategories: rows.filter((row) => row.parent_id === parent.id).map((sub) => ({ id: sub.id, key: sub.slug, label: sub.label }))
      }))
    };
  }

  private async getOrThrow(id: number): Promise<CategoryRow> {
    const rows = await this.databaseService.query<CategoryRow[]>(
      `SELECT id, parent_id, slug, label, position FROM saas_qq_categories WHERE id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw new NotFoundException("Categoría no encontrada.");
    return rows[0];
  }

  // Valor que los productos guardan: "categoria" o "categoria:subcategoria".
  private async productValue(row: CategoryRow): Promise<string> {
    if (row.parent_id === null) return row.slug;
    const parent = await this.getOrThrow(row.parent_id);
    return `${parent.slug}:${row.slug}`;
  }

  private async countProductsUsing(row: CategoryRow): Promise<number> {
    const value = await this.productValue(row);
    const rows = await this.databaseService.query<(RowDataPacket & { total: number })[]>(
      row.parent_id === null
        ? `SELECT COUNT(*) AS total FROM saas_qq_products WHERE category = ? OR category LIKE ?`
        : `SELECT COUNT(*) AS total FROM saas_qq_products WHERE category = ?`,
      row.parent_id === null ? [value, `${value}:%`] : [value]
    );
    return Number(rows[0]?.total ?? 0);
  }

  async create(label: string, parentId?: number) {
    await this.ensureSeeded();
    const cleanLabel = label.replace(/\s+/g, " ").trim();
    if (cleanLabel.length < 2) throw new BadRequestException("Poné un nombre para la categoría.");
    if (parentId !== undefined) {
      const parent = await this.getOrThrow(parentId);
      if (parent.parent_id !== null) throw new BadRequestException("Una subcategoría no puede tener otras adentro.");
    }
    const base = slugify(cleanLabel) || "categoria";
    const siblings = await this.databaseService.query<CategoryRow[]>(
      parentId === undefined
        ? `SELECT id, parent_id, slug, label, position FROM saas_qq_categories WHERE parent_id IS NULL`
        : `SELECT id, parent_id, slug, label, position FROM saas_qq_categories WHERE parent_id = ?`,
      parentId === undefined ? [] : [parentId]
    );
    if (siblings.some((row) => row.label.toLowerCase() === cleanLabel.toLowerCase())) {
      throw new ConflictException("Ya existe una con ese nombre.");
    }
    let slug = base;
    for (let n = 2; siblings.some((row) => row.slug === slug); n++) slug = `${base}-${n}`;
    const position = siblings.reduce((max, row) => Math.max(max, row.position), -1) + 1;
    const result = await this.databaseService.execute<ResultSetHeader>(
      `INSERT INTO saas_qq_categories (parent_id, slug, label, position) VALUES (?, ?, ?, ?)`,
      [parentId ?? null, slug, cleanLabel, position]
    );
    return { id: result.insertId, key: slug, label: cleanLabel };
  }

  // Cambia SOLO el nombre visible: la clave guardada en los productos no se toca.
  async rename(id: number, label: string) {
    const row = await this.getOrThrow(id);
    const cleanLabel = label.replace(/\s+/g, " ").trim();
    if (cleanLabel.length < 2) throw new BadRequestException("Poné un nombre para la categoría.");
    const clash = await this.databaseService.query<RowDataPacket[]>(
      `SELECT id FROM saas_qq_categories WHERE id <> ? AND ${row.parent_id === null ? "parent_id IS NULL" : "parent_id = ?"} AND LOWER(label) = LOWER(?) LIMIT 1`,
      row.parent_id === null ? [id, cleanLabel] : [id, row.parent_id, cleanLabel]
    );
    if (clash[0]) throw new ConflictException("Ya existe una con ese nombre.");
    await this.databaseService.execute(`UPDATE saas_qq_categories SET label = ? WHERE id = ?`, [cleanLabel, id]);
    return { before: row.label, after: cleanLabel };
  }

  async move(id: number, direction: "up" | "down") {
    const row = await this.getOrThrow(id);
    const siblings = await this.databaseService.query<CategoryRow[]>(
      row.parent_id === null
        ? `SELECT id, parent_id, slug, label, position FROM saas_qq_categories WHERE parent_id IS NULL ORDER BY position ASC, id ASC`
        : `SELECT id, parent_id, slug, label, position FROM saas_qq_categories WHERE parent_id = ? ORDER BY position ASC, id ASC`,
      row.parent_id === null ? [] : [row.parent_id]
    );
    const index = siblings.findIndex((item) => item.id === id);
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= siblings.length) return { ok: true };
    const reordered = [...siblings];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    for (let position = 0; position < reordered.length; position++) {
      await this.databaseService.execute(`UPDATE saas_qq_categories SET position = ? WHERE id = ?`, [position, reordered[position].id]);
    }
    return { ok: true };
  }

  // No se puede borrar algo que todavia tiene productos: se pediria perder la
  // categoria de esos productos sin querer. Primero se les cambia la categoria.
  async remove(id: number) {
    const row = await this.getOrThrow(id);
    const used = await this.countProductsUsing(row);
    if (used > 0) {
      throw new ConflictException(
        `Tiene ${used} ${used === 1 ? "producto" : "productos"}. Cambiales la categoría antes de borrarla.`
      );
    }
    await this.databaseService.execute(`DELETE FROM saas_qq_categories WHERE id = ? OR parent_id = ?`, [id, id]);
    return { ok: true, label: row.label };
  }

  // Imagen propia de la categoria (04/12/2026): va a Cloudinary y en la base
  // queda solo el link. Sin imagen, el catalogo muestra el icono de siempre.
  async setImage(id: number, dataUri: string) {
    const row = await this.getOrThrow(id);
    const parsed = parseImageDataUri(dataUri);
    if (!parsed || !parsed.mimeType.startsWith("image/")) throw new BadRequestException("La imagen no es válida.");
    if (!this.cloudinaryService.isConfigured()) throw new BadRequestException("No se pueden subir imágenes en este momento.");
    const upload = await this.cloudinaryService.uploadBuffer(parsed.buffer, "qq/categories", `category-${id}`);
    const imageUrl = this.cloudinaryService.optimizedUrl(upload.url);
    await this.databaseService.execute(`UPDATE saas_qq_categories SET image_url = ? WHERE id = ?`, [imageUrl, id]);
    return { id, label: row.label, imageUrl };
  }

  async clearImage(id: number) {
    const row = await this.getOrThrow(id);
    await this.databaseService.execute(`UPDATE saas_qq_categories SET image_url = NULL WHERE id = ?`, [id]);
    if (this.cloudinaryService.isConfigured()) {
      await this.cloudinaryService.deleteByPublicId(`qq/categories/category-${id}`).catch(() => undefined);
    }
    return { id, label: row.label };
  }
}
