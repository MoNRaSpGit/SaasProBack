import { Injectable } from "@nestjs/common";
import { ResultSetHeader, RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { AmrRuleError, DAY_NAMES, freeSlots, requireDate, requirePhone, requireText, roundMoney, searchByName } from "./amr.rules";
import { AmrOrderItem, AmrProduct, AmrSpace } from "./amr.types";

type Input = Record<string, unknown>;
type JsonSchema = { type: "object"; properties: Record<string, unknown>; required: string[] };
const text = (description: string) => ({ type: "string", description });
const integer = (description: string) => ({ type: "integer", description });
const schema = (properties: Record<string, unknown>, required = Object.keys(properties)): JsonSchema => ({ type: "object", properties, required });

// El orden es fijo a proposito: cambiarlo invalida el cache de la API (sale mas caro).
export const AMR_TOOLS = [
  { name: "info_negocio", description: "Dirección, horarios de atención, feriados, formas de pago y envíos.", input_schema: schema({}) },
  {
    name: "buscar_producto",
    description:
      'Busca en el catálogo por palabras del nombre y devuelve precio en pesos uruguayos. Usar siempre antes de decir un precio. Los nombres vienen abreviados (lt, un., c/c = con carozo, s/c = sin carozo): si no aparece, probá con menos palabras o un sinónimo. Devuelve hasta 15; "total" dice cuántos hay.',
    input_schema: schema({ texto: text("Palabras a buscar, ej: detergente manzana") })
  },
  { name: "ver_horarios_libres", description: "Horarios libres de un día para una visita.", input_schema: schema({ fecha: text("AAAA-MM-DD") }) },
  {
    name: "agendar",
    description: "Agenda una visita. Solo cuando la persona confirmó día y hora y dio su nombre.",
    input_schema: schema({ nombre: text("Nombre"), fecha: text("AAAA-MM-DD"), hora: text("HH:MM, 24 horas"), motivo: text("Para qué viene") })
  },
  { name: "cancelar_agenda", description: "Cancela una visita agendada en esta charla.", input_schema: schema({ id: integer("id de la visita") }) },
  {
    name: "tomar_pedido",
    description:
      'Guarda un pedido. Solo cuando la persona aceptó productos y cantidades y ya dio nombre, teléfono y dirección de entrega (si pasa a buscarlo, dirección = "Retira en el local"). Devuelve el total ya calculado.',
    input_schema: schema({
      nombre: text("Nombre"),
      telefono: text("Teléfono"),
      direccion: text("Dirección de entrega"),
      items: { type: "array", items: schema({ producto_id: integer("id del producto"), cantidad: integer("unidades") }) }
    })
  },
  {
    name: "cancelar_pedido",
    description: "Cancela un pedido de esta charla. Para cambiar un pedido ya guardado: cancelalo y guardalo de nuevo completo.",
    input_schema: schema({ id: integer("id del pedido") })
  },
  {
    name: "avisar_al_dueno",
    description: "Deja un aviso para que siga una persona: reclamos, pedidos de descuento, algo que no sabés, o si piden hablar con alguien.",
    input_schema: schema({ nombre: text('Nombre, o "sin nombre"'), contacto: text('Teléfono, o "sin dato"'), mensaje: text("Resumen claro") })
  }
];

const PRODUCTS_CACHE_MS = 10 * 60_000;

// Todo lo que el asistente puede hacer. Aca se valida, aunque el modelo se equivoque,
// y todo queda limitado al espacio y a la charla en curso.
@Injectable()
export class AmrToolsService {
  private readonly products = new Map<string, { at: number; items: AmrProduct[] }>();

  constructor(private readonly db: DatabaseService) {}

  async run(name: string, rawInput: unknown, space: AmrSpace, chatId: string): Promise<unknown> {
    const input: Input = rawInput && typeof rawInput === "object" ? (rawInput as Input) : {};
    switch (name) {
      case "info_negocio":
        return {
          ...space.business,
          hours: Object.fromEntries(DAY_NAMES.map((day, index) => [day, space.business.hours[String(index)]?.join(" a ") ?? "cerrado"]))
        };
      case "buscar_producto":
        return this.searchProduct(input, space, chatId);
      case "ver_horarios_libres": {
        const date = requireDate(input.fecha);
        return freeSlots(space.business, date, await this.takenTimes(space.id, date));
      }
      case "agendar":
        return this.book(input, space, chatId);
      case "cancelar_agenda":
        return this.cancel("visit", input.id, space, chatId);
      case "tomar_pedido":
        return this.order(input, space, chatId);
      case "cancelar_pedido":
        return this.cancel("order", input.id, space, chatId);
      case "avisar_al_dueno":
        return {
          aviso_guardado: await this.save(space, chatId, "note", {
            name: requireText(input.nombre, "el nombre", 80),
            detail: { contact: requireText(input.contacto, "el contacto", 80), message: requireText(input.mensaje, "el mensaje", 500) }
          })
        };
      default:
        throw new AmrRuleError("Esa acción no existe");
    }
  }

  private async loadProducts(catalog: string) {
    const cached = this.products.get(catalog);
    if (cached && Date.now() - cached.at < PRODUCTS_CACHE_MS) return cached.items;
    const rows = await this.db.query<RowDataPacket[]>("SELECT id, name, price FROM saas_amr_products WHERE catalog = ? ORDER BY name", [catalog]);
    const items = rows.map((row) => ({ id: Number(row.id), name: String(row.name), price: Number(row.price) }));
    this.products.set(catalog, { at: Date.now(), items });
    return items;
  }

  private async searchProduct(input: Input, space: AmrSpace, chatId: string) {
    const query = requireText(input.texto, "qué buscar", 80);
    const { exact, similar } = searchByName(await this.loadProducts(space.catalog), query);
    const view = (items: AmrProduct[]) =>
      items.slice(0, 15).map((item) => ({ id: item.id, nombre: item.name, precio: item.price > 0 ? item.price : "sin precio cargado, hay que consultarlo" }));
    if (!exact.length) return { total: 0, encontrados: [], parecidos: view(similar) };
    await this.saveQuery(space, chatId, query.toLowerCase().slice(0, 60));
    return { total: exact.length, encontrados: view(exact), stock: "no se lleva en el sistema: no asegures que hay" };
  }

  private async saveQuery(space: AmrSpace, chatId: string, query: string) {
    const rows = await this.db.query<RowDataPacket[]>("SELECT detail_json FROM saas_amr_records WHERE space_id = ? AND chat_id = ? AND kind = 'query'", [space.id, chatId]);
    const detail = { query };
    if (rows.length >= 12 || rows.some((row) => row.detail_json === JSON.stringify(detail))) return;
    await this.save(space, chatId, "query", { detail });
  }

  private async takenTimes(spaceId: number, date: string) {
    const rows = await this.db.query<RowDataPacket[]>("SELECT detail_json FROM saas_amr_records WHERE space_id = ? AND kind = 'visit' AND canceled_at IS NULL", [spaceId]);
    return rows.map((row) => JSON.parse(row.detail_json) as { date: string; time: string }).filter((visit) => visit.date === date).map((visit) => visit.time);
  }

  private async book(input: Input, space: AmrSpace, chatId: string) {
    const date = requireDate(input.fecha);
    const slots = freeSlots(space.business, date, await this.takenTimes(space.id, date));
    if (!slots.open) throw new AmrRuleError(`El ${slots.day} ${date} está cerrado`);
    const time = requireText(input.hora, "la hora", 5);
    if (!slots.free.includes(time)) throw new AmrRuleError(`No está libre a las ${time}. Libres: ${slots.free.join(", ") || "ninguno"}`);
    const name = requireText(input.nombre, "el nombre", 80);
    return { agendado: await this.save(space, chatId, "visit", { name, detail: { date, time, reason: requireText(input.motivo, "el motivo") } }) };
  }

  private async order(input: Input, space: AmrSpace, chatId: string) {
    const name = requireText(input.nombre, "el nombre", 80);
    const phone = requirePhone(input.telefono);
    const address = requireText(input.direccion, "la dirección", 160);
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 60) throw new AmrRuleError("El pedido está vacío o es demasiado largo");
    const products = await this.loadProducts(space.catalog);
    const items: AmrOrderItem[] = input.items.map((raw: { producto_id?: unknown; cantidad?: unknown } | null) => {
      const product = products.find((candidate) => candidate.id === raw?.producto_id);
      if (!product) throw new AmrRuleError(`No existe el producto ${String(raw?.producto_id)}. Buscalo de nuevo`);
      const quantity = raw?.cantidad;
      if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) throw new AmrRuleError("Cantidad inválida");
      if (!(product.price > 0)) throw new AmrRuleError(`${product.name} no tiene precio cargado, hay que consultarlo`);
      return { name: product.name, quantity, price: product.price, subtotal: roundMoney(product.price * quantity) };
    });
    const total = roundMoney(items.reduce((sum, item) => sum + item.subtotal, 0));
    return { pedido: await this.save(space, chatId, "order", { name, phone, address, detail: { items }, total }) };
  }

  private async cancel(kind: "order" | "visit", id: unknown, space: AmrSpace, chatId: string) {
    if (typeof id !== "number" || !Number.isInteger(id)) throw new AmrRuleError("Falta el id");
    const result = await this.db.execute<ResultSetHeader>(
      "UPDATE saas_amr_records SET canceled_at = NOW() WHERE id = ? AND space_id = ? AND chat_id = ? AND kind = ? AND canceled_at IS NULL",
      [id, space.id, chatId, kind]
    );
    if (!result.affectedRows) throw new AmrRuleError("No lo encontré en esta charla");
    return { cancelado: id };
  }

  private async save(
    space: AmrSpace,
    chatId: string,
    kind: "order" | "visit" | "note" | "query",
    data: { name?: string; phone?: string; address?: string; detail: object; total?: number }
  ) {
    const result = await this.db.execute<ResultSetHeader>(
      "INSERT INTO saas_amr_records (space_id, chat_id, kind, name, phone, address, detail_json, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [space.id, chatId, kind, data.name, data.phone, data.address, JSON.stringify(data.detail), data.total]
    );
    const { detail, ...rest } = data;
    return { id: result.insertId, ...rest, ...detail };
  }
}
