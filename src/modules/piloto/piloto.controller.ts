import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { CreatePilotoAccountEntryDto } from "./dto/create-piloto-account-entry.dto";
import { CreatePilotoClientDto } from "./dto/create-piloto-client.dto";
import { CreatePilotoAccountPaymentDto, CreatePilotoCreditSaleDto } from "./dto/create-piloto-credit.dto";
import { CreatePilotoPriceEntryDto } from "./dto/create-piloto-price-entry.dto";
import { CreatePilotoProductDto } from "./dto/create-piloto-product.dto";
import { CreatePilotoSaleDto } from "./dto/create-piloto-sale.dto";
import { SetPilotoFruitPriceDto } from "./dto/set-piloto-fruit-price.dto";
import { SetPilotoFondoCartDto, SyncPilotoFondoDraftDto, TakePilotoFondoDto } from "./dto/set-piloto-fondo-cart.dto";
import { SetPilotoProductImageDto } from "./dto/set-piloto-product-image.dto";
import { SignQzRequestDto } from "./dto/sign-qz-request.dto";
import { UpdatePilotoPriceEntryDto } from "./dto/update-piloto-price-entry.dto";
import { UpdatePilotoProductDto } from "./dto/update-piloto-product.dto";
import { diffFields, PilotoAuditService } from "./piloto-audit.service";
import { PilotoClientsService } from "./piloto-clients.service";
import { PilotoFondoService } from "./piloto-fondo.service";
import { PilotoFruitPricesService } from "./piloto-fruit-prices.service";
import { PilotoPriceEntriesService } from "./piloto-price-entries.service";
import { PilotoPrintingService } from "./piloto-printing.service";
import { PilotoService } from "./piloto.service";
import { PilotoTicketsService } from "./piloto-tickets.service";

const PRODUCT_AUDIT_FIELDS = ["name", "price"] as const;

@Controller("piloto")
export class PilotoController {
  constructor(
    private readonly pilotoService: PilotoService,
    private readonly auditService: PilotoAuditService,
    private readonly printingService: PilotoPrintingService,
    private readonly priceEntriesService: PilotoPriceEntriesService,
    private readonly clientsService: PilotoClientsService,
    private readonly ticketsService: PilotoTicketsService,
    private readonly fondoService: PilotoFondoService,
    private readonly fruitPricesService: PilotoFruitPricesService
  ) {}

  // Lista de precios de Frutas y verduras (10/12/2026).
  @Get("fruit-prices")
  listFruitPrices() {
    return this.fruitPricesService.list();
  }

  @Put("fruit-prices")
  async setFruitPrice(@Body() dto: SetPilotoFruitPriceDto) {
    const result = await this.fruitPricesService.set(dto.name, dto.price);
    await this.auditService.record({
      action: "update",
      entityType: "fruit_price",
      entityId: result.item.name,
      entityLabel: result.item.name,
      details: { price: { from: result.previousPrice, to: result.item.price } }
    });
    return { item: result.item };
  }

  @Get("products")
  listProducts(@Query("search") search?: string, @Query("ids") ids?: string) {
    const parsedIds = ids
      ? ids
          .split(",")
          .map((id) => Number(id.trim()))
          .filter((id) => Number.isFinite(id))
      : undefined;
    return this.pilotoService.listProducts(search, parsedIds);
  }

  // Pestaña "Tickets" (Modo Pro): productos con codigo inventado para
  // imprimir en la tiquetera. Editar nombre/precio = PATCH products/:id.
  @Get("tickets")
  listTickets() {
    return this.ticketsService.listTickets();
  }

  @Post("tickets")
  async createTicket(@Body() dto: CreatePilotoProductDto) {
    const result = await this.ticketsService.createTicket(dto);
    await this.auditService.record({
      action: "create",
      entityType: "product",
      entityId: result.item.id,
      entityLabel: result.item.name,
      details: { barcode: result.item.barcode, price: result.item.price, ticket: true }
    });
    return result;
  }

  // Nombre sugerido de la base general para un codigo desconocido (28/12/2026).
  @Get("products/suggest/:barcode")
  suggestName(@Param("barcode") barcode: string) {
    return this.pilotoService.suggestName(barcode);
  }

  @Get("products/barcode/:barcode")
  findByBarcode(@Param("barcode") barcode: string) {
    return this.pilotoService.findByBarcode(barcode);
  }

  @Post("products")
  async createProduct(@Body() dto: CreatePilotoProductDto) {
    const result = await this.pilotoService.createProduct(dto);
    await this.auditService.record({
      action: "create",
      entityType: "product",
      entityId: result.item.id,
      entityLabel: result.item.name,
      details: { barcode: result.item.barcode, price: result.item.price, stock: result.item.stock, status: result.item.status }
    });
    return result;
  }

  @Patch("products/:id")
  async updateProduct(@Param("id", ParseIntPipe) productId: number, @Body() dto: UpdatePilotoProductDto) {
    const before = await this.pilotoService.getProductOrThrow(productId);
    const result = await this.pilotoService.updateProduct(productId, dto);
    const changes = diffFields(before.item, result.item, PRODUCT_AUDIT_FIELDS);
    if (changes) {
      await this.auditService.record({
        action: "update",
        entityType: "product",
        entityId: productId,
        entityLabel: result.item.name,
        details: { changes }
      });
    }
    return result;
  }

  @Post("sales")
  async createSale(@Body() dto: CreatePilotoSaleDto) {
    const result = await this.pilotoService.createSale(dto);
    await this.auditService.record({
      action: "sale",
      entityType: "sale",
      entityId: result.item.id,
      entityLabel: `Venta #${result.item.id}`,
      details: {
        paymentMethod: result.item.paymentMethod,
        totalAmount: result.item.totalAmount,
        itemsCount: result.item.itemsCount,
        items: dto.items.map((item) => ({ name: item.name, quantity: item.quantity, price: item.price }))
      }
    });
    return result;
  }

  @Post("cache/product-lookup/reset")
  resetProductLookupCache() {
    return this.pilotoService.resetProductLookupCache();
  }

  // Sirve la imagen con cache fuerte: si esta en Cloudinary (imagenes
  // nuevas, 24/10/2026), redirige para que el CDN de Cloudinary la sirva
  // directo -- si todavia es una de las viejas guardadas en binario, se
  // sigue sirviendo igual que antes via ETag, hasta que se migre.
  @Get("products/:id/image")
  async getProductImage(@Param("id", ParseIntPipe) productId: number, @Req() req: Request, @Res() res: Response) {
    const image = await this.pilotoService.getProductImage(productId);
    if (!image) {
      res.status(404).end();
      return;
    }

    if ("cloudinaryUrl" in image) {
      res.set({ "Cache-Control": "public, max-age=31536000, immutable" });
      res.redirect(302, image.cloudinaryUrl);
      return;
    }

    const etag = `"${image.sourceHash}"`;
    if (req.headers["if-none-match"] === etag) {
      res.status(304).end();
      return;
    }

    res.set({
      "Content-Type": image.mimeType,
      "Cache-Control": "public, max-age=31536000, immutable",
      ETag: etag
    });
    res.send(image.buffer);
  }

  // Subir/reemplazar la imagen de un producto (24/10/2026, pedido
  // explicito): va directo a Cloudinary, en la base solo queda la URL.
  @Post("products/:id/image")
  async setProductImage(@Param("id", ParseIntPipe) productId: number, @Body() dto: SetPilotoProductImageDto) {
    await this.pilotoService.getProductOrThrow(productId);
    const result = await this.pilotoService.setProductImage(productId, dto.dataUri);
    await this.auditService.record({
      action: "update",
      entityType: "product",
      entityId: productId,
      entityLabel: `Producto #${productId}`,
      details: { imageUpdated: true }
    });
    return result;
  }

  // QZ Tray pide el certificado como texto plano (no JSON) via
  // GET/POST directo -- ver PilotoPrintingService.
  @Get("qz-certificate")
  getQzCertificate(@Res() res: Response) {
    res.type("text/plain").send(this.printingService.getQzCertificate());
  }

  @Post("qz-sign")
  signQzRequest(@Body() dto: SignQzRequestDto) {
    return this.printingService.signQzRequest(dto.toSign);
  }

  // "Precios" -- Modo Pro (23/09/2026): lista de precios por categoria,
  // independiente de los productos del escaner.
  @Get("price-entries")
  listPriceEntries() {
    return this.priceEntriesService.listPriceEntries();
  }

  @Post("price-entries")
  createPriceEntry(@Body() dto: CreatePilotoPriceEntryDto) {
    return this.priceEntriesService.createPriceEntry(dto);
  }

  @Patch("price-entries/:id")
  updatePriceEntry(@Param("id", ParseIntPipe) id: number, @Body() dto: UpdatePilotoPriceEntryDto) {
    return this.priceEntriesService.updatePriceEntry(id, dto);
  }

  @Delete("price-entries/:id")
  deletePriceEntry(@Param("id", ParseIntPipe) id: number) {
    return this.priceEntriesService.deletePriceEntry(id);
  }

  // "Panel de control" -- Modo Pro (24/09/2026): ventas, ganancia
  // (30% de las ventas) y el detalle de cada venta del dia. Sin `date`
  // (YYYY-MM-DD), es el dia de hoy (Montevideo).
  @Get("sales/summary")
  getSalesSummary(@Query("date") date?: string) {
    return this.pilotoService.getSalesSummary(date);
  }

  // Clientes / cuenta corriente (06/10/2026, pedido explicito): venta a
  // credito ligada a un cliente. Version simple, sin pagos parciales.
  @Get("clients")
  listClients() {
    return this.clientsService.listClients();
  }

  @Post("clients")
  async createClient(@Body() dto: CreatePilotoClientDto) {
    const client = await this.clientsService.createClient(dto);
    await this.auditService.record({ action: "create", entityType: "client", entityId: client.id, entityLabel: client.name });
    return client;
  }

  // 17/12/2026 (pedido del usuario): los clientes NO se borran desde la app ni
  // por la API; solo a mano desde la base (UPDATE ... SET deleted_at = NOW()).

  @Get("account-entries")
  listAccountEntries(@Query("clientId") clientId?: string) {
    return this.clientsService.listAccountEntries(clientId ? Number(clientId) : undefined);
  }

  @Post("account-entries")
  createAccountEntry(@Body() dto: CreatePilotoAccountEntryDto) {
    return this.clientsService.createAccountEntry(dto);
  }

  @Delete("account-entries/client/:clientId")
  async settleAccount(@Param("clientId", ParseIntPipe) clientId: number) {
    const result = await this.clientsService.settleAccount(clientId);
    if (result && !result.duplicated) await this.recordPayment(result);
    return { ok: true };
  }

  @Post("credit-sales")
  async createCreditSale(@Body() dto: CreatePilotoCreditSaleDto) {
    const result = await this.clientsService.createCreditSale(dto);
    if (!result.duplicated) {
      await this.auditService.record({
        action: "sale",
        entityType: "account",
        entityId: result.item.id,
        entityLabel: `Fiado a ${result.clientName}: $${result.item.total}`,
        details: { clientId: dto.clientId, saleId: result.item.saleId, total: result.item.total, items: result.item.items }
      });
    }
    return result.item;
  }

  @Get("account-payments")
  listAccountPayments() {
    return this.clientsService.listPayments();
  }

  @Post("account-payments")
  async registerAccountPayment(@Body() dto: CreatePilotoAccountPaymentDto) {
    const result = await this.clientsService.registerPayment(dto);
    if (!result.duplicated) await this.recordPayment(result);
    return { payment: result.payment, balanceAfter: result.balanceAfter };
  }

  @Get("account-history")
  getAccountHistory() {
    return this.clientsService.getHistory();
  }

  private recordPayment(result: { payment: { id: number; clientId: number; amount: number }; clientName: string; balanceAfter: number }) {
    return this.auditService.record({
      action: "payment",
      entityType: "account",
      entityId: result.payment.id,
      entityLabel: `${result.clientName} pagó $${result.payment.amount} (queda $${result.balanceAfter})`,
      details: { clientId: result.payment.clientId, amount: result.payment.amount, balanceAfter: result.balanceAfter }
    });
  }

  // Venta del "fondo" (30/10/2026): la tablet del fondo escanea y guarda
  // aca; el mostrador la ve y la toma a su caja.
  @Get("fondo")
  getFondoState() {
    return this.fondoService.getState();
  }

  @Put("fondo")
  setFondoCart(@Body() dto: SetPilotoFondoCartDto) {
    return dto.sent ? this.fondoService.sendOrder(dto.items, dto.customerName) : this.fondoService.saveDraft(dto.items);
  }

  @Post("fondo/take")
  takeFondoOrder(@Body() dto: TakePilotoFondoDto) {
    return this.fondoService.take(dto.orderId);
  }

  // "Tomar y seguir recibiendo" (03/11/2026): primer llamado con claim=true
  // reclama el borrador y entrega lo que haya hasta el momento; de ahi en
  // mas, el mostrador sincroniza cada pocos segundos (claim ausente/false)
  // y solo recibe lo nuevo.
  @Post("fondo/sync")
  syncFondoDraft(@Body() dto: SyncPilotoFondoDraftDto) {
    return this.fondoService.syncDraft(Boolean(dto.claim));
  }
}
