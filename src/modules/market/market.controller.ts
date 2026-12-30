import { ChangeSalePaymentDto } from "./dto/change-payment.dto";
import type { MarketUser } from "./market.types";
import { CreatePointsClientDto } from "./dto/points.dto";
import { MarketPointsService } from "./market-points.service";
import { Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { CreateMarketClientDto } from "./dto/create-market-client.dto";
import { CreateMarketAccountPaymentDto, CreateMarketCreditSaleDto } from "./dto/create-market-credit.dto";
import { CreateMarketProductDto } from "./dto/create-market-product.dto";
import { CreateMarketSaleDto } from "./dto/create-market-sale.dto";
import { LiveCartDto } from "./dto/live-cart.dto";
import { LoginMarketUserDto } from "./dto/login-market-user.dto";
import { DeviceAdminLoginDto, OperatorLoginDto } from "./dto/market-device.dto";
import { CloseShiftDto, CreateCashPaymentDto, OpenShiftDto, SaveShiftsDto } from "./dto/shifts.dto";
import { SignQzRequestDto } from "./dto/sign-qz-request.dto";
import { UpdateMarketProductDto } from "./dto/update-market-product.dto";
import { MarketAuthService } from "./market-auth.service";
import { MarketClientsService } from "./market-clients.service";
import { MarketEventsService } from "./market-events.service";
import { MarketPrintingService } from "./market-printing.service";
import { MarketShiftsService } from "./market-shifts.service";
import { MarketService } from "./market.service";

// Logic Lab Market (18/12/2026): un solo sistema para varios comercios. Cada pedido lleva el token
// de sesion; de ahi sale el cliente (tenant) y SOLO se tocan las tablas de ese cliente. El plan
// y el rol se verifican aca (no alcanza con esconder pestanas en la app).
@Controller("market")
export class MarketController {
  constructor(
    private readonly auth: MarketAuthService,
    private readonly marketService: MarketService,
    private readonly clientsService: MarketClientsService,
    private readonly shiftsService: MarketShiftsService,
    private readonly eventsService: MarketEventsService,
    private readonly printingService: MarketPrintingService,
    private readonly pointsService: MarketPointsService
  ) {}

  // Puntos (19/12/2026): si la venta trae un cliente de puntos, le suma los puntos. Un problema con los
  // puntos nunca deshace la venta: se devuelve points = null y la venta queda hecha.
  private async awardPoints(user: MarketUser, pointsClientId: number | undefined, saleId: number | null | undefined, total: number) {
    if (!pointsClientId || !saleId || !user.features.includes("points")) return null;
    try {
      return await this.pointsService.awardForSale(user, pointsClientId, saleId, total);
    } catch {
      return null;
    }
  }

  // ---- Sesion ----

  @HttpCode(HttpStatus.OK)
  @Post("auth/login")
  async login(@Body() dto: LoginMarketUserDto) {
    const result = await this.auth.login(dto);
    await this.eventsService.log(result.user, "login", `Inició sesión (${result.user.role})`);
    return result;
  }

  // Equipo vinculado (18/12/2026): el administrador, con su sesion, deja una llave en la tablet...
  @HttpCode(HttpStatus.OK)
  @Post("auth/device")
  async linkDevice(@Headers("authorization") authorization: string | undefined) {
    // 27/12/2026: tambien lo puede vincular el usuario de ENTRADA (rol operario, ej. Leticia): la llave solo
    // abre sesion de operario; para ser administrador siempre pide la clave del administrador.
    const admin = await this.auth.require(authorization);
    const deviceKey = await this.auth.createDevice(admin);
    await this.eventsService.log(admin, "login", "Vinculó un equipo para entrar como operario");
    return { deviceKey };
  }

  // ...y con esa llave el equipo abre sesion de operario SIN clave (solo de ese comercio).
  @HttpCode(HttpStatus.OK)
  @Post("auth/operator")
  async operatorLogin(@Body() dto: OperatorLoginDto) {
    const result = await this.auth.loginOperatorWithDevice(dto.deviceKey, dto.force === true);
    await this.eventsService.log(result.user, "login", "Entró como operario");
    return result;
  }

  @HttpCode(HttpStatus.OK)
  @Post("auth/device-admin")
  async deviceAdminLogin(@Body() dto: DeviceAdminLoginDto) {
    const result = await this.auth.loginAdminWithDevice(dto.deviceKey, dto.password, dto.force === true);
    await this.eventsService.log(result.user, "login", "Inició sesión (admin)");
    return result;
  }

  @Get("session/ping")
  async ping(@Headers("authorization") authorization: string | undefined) {
    await this.auth.ping(authorization);
    return { ok: true };
  }

  @HttpCode(HttpStatus.OK)
  @Post("auth/logout")
  async logout(@Headers("authorization") authorization: string | undefined) {
    await this.auth.logout(authorization);
    return { ok: true };
  }

  // Todo lo que la app necesita al abrir: usuario, funciones del plan, turnos y turno abierto.
  @Get("me")
  async me(@Headers("authorization") authorization: string | undefined) {
    const user = await this.auth.requireUser(authorization);
    const withShifts = user.features.includes("shifts");
    return {
      user,
      shifts: withShifts ? await this.shiftsService.listShifts(user.tenantId) : [],
      currentShift: withShifts ? await this.shiftsService.getCurrentSession(user) : null
    };
  }

  // ---- Productos y ventas ----

  @Get("products")
  async listProducts(@Headers("authorization") authorization: string | undefined, @Query("search") search?: string, @Query("withStock") withStock?: string, @Query("maxStock") maxStock?: string) {
    const user = await this.auth.require(authorization, { feature: "sell" });
    // maxStock (18/12/2026): solo los que quedan pocos (1 hasta maxStock unidades), para la pestana Stock.
    const maxStockNumber = maxStock === undefined ? null : Number(maxStock);
    return this.marketService.listProducts(user, search, withStock === "1", Number.isFinite(maxStockNumber) ? maxStockNumber : null);
  }

  @Get("products/barcode/:barcode")
  async findByBarcode(@Headers("authorization") authorization: string | undefined, @Param("barcode") barcode: string) {
    const user = await this.auth.require(authorization, { feature: "sell" });
    return this.marketService.findByBarcode(user, barcode);
  }

  // Nombre sugerido de la base general para un codigo que el comercio no tiene (28/12/2026).
  @Get("products/suggest/:barcode")
  async suggestName(@Headers("authorization") authorization: string | undefined, @Param("barcode") barcode: string) {
    await this.auth.require(authorization, { feature: "sell" });
    return this.marketService.suggestName(barcode);
  }

  @Post("products")
  async createProduct(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateMarketProductDto) {
    const user = await this.auth.require(authorization, { feature: "sell" });
    return this.marketService.createProduct(user, dto);
  }

  @Patch("products/:id")
  async updateProduct(
    @Headers("authorization") authorization: string | undefined,
    @Param("id", ParseIntPipe) productId: number,
    @Body() dto: UpdateMarketProductDto
  ) {
    const user = await this.auth.require(authorization, { feature: "sell" });
    return this.marketService.updateProduct(user, productId, dto);
  }

  @Post("sales")
  async createSale(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateMarketSaleDto) {
    const user = await this.auth.require(authorization, { feature: "sell" });
    const result = await this.marketService.createSale(user, dto);
    const points = await this.awardPoints(user, dto.pointsClientId, result.item.id, result.item.totalAmount);
    return { ...result, points };
  }

  // Corregir efectivo <-> POS desde el Panel (19/12/2026).
  @Patch("sales/:id/payment")
  async changeSalePayment(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number, @Body() dto: ChangeSalePaymentDto) {
    const user = await this.auth.require(authorization, { feature: "panel" });
    return this.marketService.changeSalePayment(user, id, dto.paymentMethod);
  }

  // Eliminar una venta mal hecha: solo el administrador (20/12/2026).
  @Delete("sales/:id")
  async cancelSale(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    const user = await this.auth.require(authorization, { feature: "panel", admin: true });
    return this.marketService.cancelSale(user, id);
  }

  // ---- Panel de control (todos; desde el 30/12/2026 la ganancia la ve SOLO el administrador) y Mes (solo administrador) ----

  @Get("sales/summary")
  async getSalesSummary(@Headers("authorization") authorization: string | undefined, @Query("date") date?: string) {
    const user = await this.auth.require(authorization, { feature: "panel" });
    const summary = await this.marketService.getSalesSummary(user.tenantId, date, user.role === "admin");
    // Las cajas son del dia de hoy: si se mira otra fecha no se muestran.
    const [cashBoxes, cashPayments, shiftClosures] = await Promise.all([date ? [] : this.shiftsService.panelBoxes(user), this.shiftsService.listCashPayments(user.tenantId, date), this.shiftsService.listClosures(user, date)]);
    return { ...summary, cashBoxes, cashPayments, shiftClosures };
  }

  @Get("report/month")
  async getMonth(@Headers("authorization") authorization: string | undefined, @Query("month") month?: string) {
    const user = await this.auth.require(authorization, { feature: "month", admin: true });
    return this.marketService.getMonth(user.tenantId, month);
  }

  // ---- Turnos y cierre de caja ----

  @Put("shifts")
  async saveShifts(@Headers("authorization") authorization: string | undefined, @Body() dto: SaveShiftsDto) {
    const user = await this.auth.require(authorization, { feature: "shifts", admin: true });
    return { shifts: await this.shiftsService.saveShifts(user, dto) };
  }

  // ---- Puntos (19/12/2026) ----

  @Get("points/clients")
  async listPointsClients(@Headers("authorization") authorization: string | undefined, @Query("search") search?: string) {
    const user = await this.auth.require(authorization, { feature: "points" });
    return { items: await this.pointsService.listClients(user, search) };
  }

  @Post("points/clients")
  async createPointsClient(@Headers("authorization") authorization: string | undefined, @Body() dto: CreatePointsClientDto) {
    const user = await this.auth.require(authorization, { feature: "points" });
    return { item: await this.pointsService.createClient(user, dto) };
  }

  // ---- Pagos que salen de la caja (18/12/2026) ----

  @Get("cash-payments")
  async listCashPayments(@Headers("authorization") authorization: string | undefined, @Query("date") date?: string) {
    const user = await this.auth.require(authorization, { feature: "sell" });
    return { items: await this.shiftsService.listCashPayments(user.tenantId, date) };
  }

  @Post("cash-payments")
  async createCashPayment(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateCashPaymentDto) {
    const user = await this.auth.require(authorization, { feature: "sell" });
    return { item: await this.shiftsService.createCashPayment(user, dto) };
  }

  @Post("shifts/open")
  async openShift(@Headers("authorization") authorization: string | undefined, @Body() dto: OpenShiftDto) {
    const user = await this.auth.require(authorization, { feature: "shifts" });
    return { session: await this.shiftsService.openShift(user, dto) };
  }

  @Post("shifts/close")
  async closeShift(@Headers("authorization") authorization: string | undefined, @Body() dto: CloseShiftDto) {
    const user = await this.auth.require(authorization, { feature: "shifts" });
    return { session: await this.shiftsService.closeShift(user, dto) };
  }

  // Ticket de cierre de un turno (el operario, solo los suyos).
  @Get("shifts/sessions/:id/report")
  async shiftReport(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    const user = await this.auth.require(authorization, { feature: "shifts" });
    return this.shiftsService.sessionReport(user, id);
  }

  // Cierre de caja del dia (administrador).
  @Get("shifts/day")
  async shiftsDay(@Headers("authorization") authorization: string | undefined, @Query("date") date?: string) {
    const user = await this.auth.require(authorization, { feature: "shifts", admin: true });
    return this.shiftsService.listSessionsForDay(user.tenantId, date);
  }

  // ---- Monitoreo (administrador) ----

  @Get("monitor/events")
  async monitorEvents(@Headers("authorization") authorization: string | undefined, @Query("sinceId") sinceId?: string) {
    const user = await this.auth.require(authorization, { feature: "monitor", admin: true });
    return { events: await this.eventsService.list(user.tenantId, sinceId ? Number(sinceId) || undefined : undefined) };
  }

  @Get("monitor/live")
  async monitorLive(@Headers("authorization") authorization: string | undefined) {
    const user = await this.auth.require(authorization, { feature: "monitor", admin: true });
    return { carts: this.eventsService.getLiveCarts(user.tenantId) };
  }

  // El operario manda lo que tiene escaneado (en memoria, no se guarda). Vacio = carrito limpio.
  @HttpCode(HttpStatus.OK)
  @Put("live-cart")
  async setLiveCart(@Headers("authorization") authorization: string | undefined, @Body() dto: LiveCartDto) {
    const user = await this.auth.require(authorization, { feature: "monitor" });
    this.eventsService.setLiveCart(user, dto.items);
    return { ok: true };
  }

  // ---- Clientes y cuenta corriente ----

  @Get("clients")
  async listClients(@Headers("authorization") authorization: string | undefined) {
    const user = await this.auth.require(authorization, { feature: "account" });
    return this.clientsService.listClients(user);
  }

  @Post("clients")
  async createClient(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateMarketClientDto) {
    const user = await this.auth.require(authorization, { feature: "account" });
    return this.clientsService.createClient(user, dto);
  }

  @Delete("clients/:id")
  async deleteClient(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    const user = await this.auth.require(authorization, { feature: "account", admin: true });
    await this.clientsService.deleteClient(user, id);
    return { ok: true };
  }

  @Get("account-entries")
  async listAccountEntries(@Headers("authorization") authorization: string | undefined, @Query("clientId") clientId?: string) {
    const user = await this.auth.require(authorization, { feature: "account" });
    return this.clientsService.listAccountEntries(user, clientId ? Number(clientId) : undefined);
  }

  @Post("credit-sales")
  async createCreditSale(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateMarketCreditSaleDto) {
    const user = await this.auth.require(authorization, { feature: "account" });
    const result = await this.clientsService.createCreditSale(user, dto);
    const points = await this.awardPoints(user, dto.pointsClientId, result.item.saleId, result.item.total);
    return { ...result.item, points };
  }

  @Get("account-payments")
  async listAccountPayments(@Headers("authorization") authorization: string | undefined) {
    const user = await this.auth.require(authorization, { feature: "account" });
    return this.clientsService.listPayments(user);
  }

  @Post("account-payments")
  async registerAccountPayment(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateMarketAccountPaymentDto) {
    const user = await this.auth.require(authorization, { feature: "account" });
    const result = await this.clientsService.registerPayment(user, dto);
    return { payment: result.payment, balanceAfter: result.balanceAfter };
  }

  @Get("account-history")
  async getAccountHistory(@Headers("authorization") authorization: string | undefined) {
    const user = await this.auth.require(authorization, { feature: "account", admin: true });
    return this.clientsService.getHistory(user);
  }

  // ---- Impresora (QZ Tray) ----

  // QZ Tray pide el certificado como texto plano.
  @Get("qz-certificate")
  getQzCertificate(@Res() res: Response) {
    res.type("text/plain").send(this.printingService.getQzCertificate());
  }

  @Post("qz-sign")
  signQzRequest(@Body() dto: SignQzRequestDto) {
    return this.printingService.signQzRequest(dto.toSign);
  }
}
