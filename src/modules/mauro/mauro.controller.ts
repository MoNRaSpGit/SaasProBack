import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { CreateMauroClientDto } from "./dto/create-mauro-client.dto";
import { CreateMauroAccountPaymentDto, CreateMauroCreditSaleDto } from "./dto/create-mauro-credit.dto";
import { CreateMauroProductDto } from "./dto/create-mauro-product.dto";
import { CreateMauroSaleDto } from "./dto/create-mauro-sale.dto";
import { SignQzRequestDto } from "./dto/sign-qz-request.dto";
import { UpdateMauroProductDto } from "./dto/update-mauro-product.dto";
import { MauroClientsService } from "./mauro-clients.service";
import { MauroPrintingService } from "./mauro-printing.service";
import { MauroService } from "./mauro.service";

// Mauro (17/12/2026): sistema estilo Piloto basico (escaner, ventas, cuenta
// corriente, panel, ticket). Sin imagenes. Igual que Piloto, hoy sin login.
@Controller("mauro")
export class MauroController {
  constructor(
    private readonly mauroService: MauroService,
    private readonly clientsService: MauroClientsService,
    private readonly printingService: MauroPrintingService
  ) {}

  @Get("products")
  listProducts(@Query("search") search?: string, @Query("withStock") withStock?: string) {
    return this.mauroService.listProducts(search, withStock === "1");
  }

  @Get("products/barcode/:barcode")
  findByBarcode(@Param("barcode") barcode: string) {
    return this.mauroService.findByBarcode(barcode);
  }

  @Post("products")
  createProduct(@Body() dto: CreateMauroProductDto) {
    return this.mauroService.createProduct(dto);
  }

  @Patch("products/:id")
  updateProduct(@Param("id", ParseIntPipe) productId: number, @Body() dto: UpdateMauroProductDto) {
    return this.mauroService.updateProduct(productId, dto);
  }

  @Post("sales")
  createSale(@Body() dto: CreateMauroSaleDto) {
    return this.mauroService.createSale(dto);
  }

  // Panel de control: sin `date` (YYYY-MM-DD) es hoy (Montevideo).
  @Get("sales/summary")
  getSalesSummary(@Query("date") date?: string) {
    return this.mauroService.getSalesSummary(date);
  }

  // QZ Tray pide el certificado como texto plano.
  @Get("qz-certificate")
  getQzCertificate(@Res() res: Response) {
    res.type("text/plain").send(this.printingService.getQzCertificate());
  }

  @Post("qz-sign")
  signQzRequest(@Body() dto: SignQzRequestDto) {
    return this.printingService.signQzRequest(dto.toSign);
  }

  @Get("clients")
  listClients() {
    return this.clientsService.listClients();
  }

  @Post("clients")
  createClient(@Body() dto: CreateMauroClientDto) {
    return this.clientsService.createClient(dto);
  }

  @Delete("clients/:id")
  async deleteClient(@Param("id", ParseIntPipe) id: number) {
    await this.clientsService.deleteClient(id);
    return { ok: true };
  }

  @Get("account-entries")
  listAccountEntries(@Query("clientId") clientId?: string) {
    return this.clientsService.listAccountEntries(clientId ? Number(clientId) : undefined);
  }

  @Post("credit-sales")
  async createCreditSale(@Body() dto: CreateMauroCreditSaleDto) {
    const result = await this.clientsService.createCreditSale(dto);
    return result.item;
  }

  @Get("account-payments")
  listAccountPayments() {
    return this.clientsService.listPayments();
  }

  @Post("account-payments")
  async registerAccountPayment(@Body() dto: CreateMauroAccountPaymentDto) {
    const result = await this.clientsService.registerPayment(dto);
    return { payment: result.payment, balanceAfter: result.balanceAfter };
  }

  @Get("account-history")
  getAccountHistory() {
    return this.clientsService.getHistory();
  }
}
