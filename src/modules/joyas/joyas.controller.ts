import { Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Param, ParseIntPipe, Patch, Post, Put, Query } from "@nestjs/common";
import { ActivityJoyasDto, CreateDeliveryDto, CreateLedgerDto, CreateExpenseDto, CreateProductDto, CreateSaleDto, CreateSellerDto, LoginJoyasDto, UpdateProductDto, UpdateSellerDto, UpdateSettingsDto } from "./dto/joyas.dto";
import { PayAccountDto, SaveAccountDto, SaveAccountMessageDto } from "./dto/joyas-accounts.dto";
import { JoyasAccountsService } from "./joyas-accounts.service";
import { JoyasAuthService } from "./joyas-auth.service";
import { JoyasLedgerService } from "./joyas-ledger.service";
import { JoyasReportsService } from "./joyas-reports.service";
import { JoyasService } from "./joyas.service";
import type { JoyasPeriod } from "./joyas.dateUtils";

const period = (value?: string): JoyasPeriod => (value === "day" || value === "week" ? value : "month");

// Logic Lab Joyas (21/12/2026): ventas de una joyeria con varios vendedores. La duena (admin) ve todo;
// el vendedor carga sus ventas y ve lo suyo (sin costos ni ganancia). El rol se verifica aca, no en la app.
@Controller("joyas")
export class JoyasController {
  constructor(
    private readonly auth: JoyasAuthService,
    private readonly service: JoyasService,
    private readonly reports: JoyasReportsService,
    private readonly ledger: JoyasLedgerService,
    private readonly accounts: JoyasAccountsService
  ) {}

  @HttpCode(HttpStatus.OK)
  @Post("auth/login")
  login(@Body() dto: LoginJoyasDto) {
    return this.auth.login(dto.username, dto.password);
  }

  @HttpCode(HttpStatus.OK)
  @Post("auth/logout")
  async logout(@Headers("authorization") authorization: string | undefined) {
    await this.auth.logout(authorization);
    return { ok: true };
  }

  // Registro interno de Movimientos (22/12/2026): que pestana abrio. Pantallas desconocidas se ignoran.
  @HttpCode(HttpStatus.OK)
  @Post("activity")
  async activity(@Headers("authorization") authorization: string | undefined, @Body() dto: ActivityJoyasDto) {
    const user = await this.auth.require(authorization);
    await this.auth.logActivity(user.name, dto.screen);
    return { ok: true };
  }

  @Get("me")
  async me(@Headers("authorization") authorization: string | undefined) {
    const user = await this.auth.require(authorization);
    return { user, settings: await this.service.getSettings() };
  }

  // ---- Resumenes ----

  @Get("summary")
  async summary(@Headers("authorization") authorization: string | undefined, @Query("period") periodName?: string, @Query("ref") ref?: string) {
    const user = await this.auth.require(authorization);
    return user.role === "admin" ? this.reports.adminSummary(period(periodName), ref) : this.reports.sellerSummary(user, period(periodName), ref);
  }

  // ---- Productos ----

  @Get("products")
  async products(@Headers("authorization") authorization: string | undefined, @Query("search") search?: string) {
    const user = await this.auth.require(authorization);
    return { items: await this.service.listProducts(user, search) };
  }

  @Post("products")
  async createProduct(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateProductDto) {
    await this.auth.require(authorization, { admin: true });
    return { item: await this.service.createProduct(dto) };
  }

  @Patch("products/:id")
  async updateProduct(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number, @Body() dto: UpdateProductDto) {
    await this.auth.require(authorization, { admin: true });
    return { item: await this.service.updateProduct(id, dto) };
  }

  // ---- Ventas ----

  @Post("sales")
  async createSale(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateSaleDto) {
    const user = await this.auth.require(authorization);
    return { item: await this.service.createSale(user, dto) };
  }

  @Get("sales")
  async sales(@Headers("authorization") authorization: string | undefined, @Query("from") from?: string, @Query("to") to?: string, @Query("sellerId") sellerId?: string) {
    const user = await this.auth.require(authorization);
    return { items: await this.service.listSales(user, { from, to, sellerId: sellerId ? Number(sellerId) || undefined : undefined }) };
  }

  @Delete("sales/:id")
  async cancelSale(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    const user = await this.auth.require(authorization, { admin: true });
    await this.service.cancelSale(user, id);
    return { ok: true };
  }

  // ---- Vendedores (solo la duena) ----

  @Get("sellers")
  async sellers(@Headers("authorization") authorization: string | undefined, @Query("period") periodName?: string, @Query("ref") ref?: string) {
    await this.auth.require(authorization, { admin: true });
    return { items: await this.service.listSellers(period(periodName), ref) };
  }

  @Post("sellers")
  async createSeller(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateSellerDto) {
    await this.auth.require(authorization, { admin: true });
    await this.service.createSeller(dto);
    return { ok: true };
  }

  @Patch("sellers/:id")
  async updateSeller(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number, @Body() dto: UpdateSellerDto) {
    const user = await this.auth.require(authorization, { admin: true });
    await this.service.updateSeller(id, dto);
    await this.auth.logEvent("seller_updated", [dto.name, dto.commissionPct !== undefined ? `comisión ${dto.commissionPct}%` : "", dto.active === false ? "dado de baja" : ""].filter(Boolean).join(" · ") || `vendedor ${id}`, user.name);
    return { ok: true };
  }

  // ---- Joyas entregadas (solo la duena) ----

  @Get("deliveries")
  async deliveries(@Headers("authorization") authorization: string | undefined, @Query("sellerId") sellerId?: string) {
    await this.auth.require(authorization, { admin: true });
    const id = Number(sellerId);
    return { items: await this.service.listDeliveries(Number.isInteger(id) && id > 0 ? id : undefined) };
  }

  @Post("deliveries")
  async createDelivery(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateDeliveryDto) {
    const user = await this.auth.require(authorization, { admin: true });
    await this.service.createDelivery(user, dto);
    return { ok: true };
  }

  @Delete("deliveries/:id")
  async cancelDelivery(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    await this.auth.require(authorization, { admin: true });
    await this.service.cancelDelivery(id);
    return { ok: true };
  }

  // ---- Mis gastos: contabilidad personal de la duena (solo ella) ----

  @Get("ledger")
  async ledgerMonth(@Headers("authorization") authorization: string | undefined, @Query("month") month?: string) {
    await this.auth.require(authorization, { admin: true });
    return this.ledger.month(month);
  }

  @Post("ledger")
  async createLedger(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateLedgerDto) {
    const user = await this.auth.require(authorization, { admin: true });
    await this.ledger.create(dto);
    // Registro interno (Movimientos): solo que anoto algo y de que tipo, sin montos.
    await this.auth.logEvent(dto.kind === "in" ? "ledger_in" : "ledger_out", dto.category, user.name);
    return { ok: true };
  }

  @Delete("ledger/:id")
  async deleteLedger(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    const user = await this.auth.require(authorization, { admin: true });
    await this.ledger.remove(id);
    await this.auth.logEvent("ledger_deleted", "", user.name);
    return { ok: true };
  }

  // ---- Cuentas: lo que le deben los clientes (solo la duena) ----

  @Get("accounts")
  async listAccounts(@Headers("authorization") authorization: string | undefined) {
    await this.auth.require(authorization, { admin: true });
    return this.accounts.list();
  }

  @Post("accounts")
  async createAccount(@Headers("authorization") authorization: string | undefined, @Body() dto: SaveAccountDto) {
    await this.auth.require(authorization, { admin: true });
    await this.accounts.create(dto);
    return { ok: true };
  }

  @Put("accounts-message")
  async saveAccountMessage(@Headers("authorization") authorization: string | undefined, @Body() dto: SaveAccountMessageDto) {
    await this.auth.require(authorization, { admin: true });
    await this.accounts.saveMessage(dto.message);
    return { ok: true };
  }

  @Put("accounts/:id")
  async updateAccount(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number, @Body() dto: SaveAccountDto) {
    await this.auth.require(authorization, { admin: true });
    await this.accounts.update(id, dto);
    return { ok: true };
  }

  @Post("accounts/:id/payments")
  async payAccount(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number, @Body() dto: PayAccountDto) {
    await this.auth.require(authorization, { admin: true });
    await this.accounts.pay(id, dto);
    return { ok: true };
  }

  @Delete("accounts/:id/payments/last")
  async undoAccountPayment(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    await this.auth.require(authorization, { admin: true });
    await this.accounts.undoLastPayment(id);
    return { ok: true };
  }

  @Post("accounts/:id/reminded")
  async accountReminded(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    await this.auth.require(authorization, { admin: true });
    await this.accounts.markReminded(id);
    return { ok: true };
  }

  @Delete("accounts/:id")
  async deleteAccount(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    await this.auth.require(authorization, { admin: true });
    await this.accounts.remove(id);
    return { ok: true };
  }

  // ---- Gastos y ajustes (solo la duena) ----

  @Get("expenses")
  async expenses(@Headers("authorization") authorization: string | undefined, @Query("month") month?: string) {
    await this.auth.require(authorization, { admin: true });
    return this.service.listExpenses(month);
  }

  @Post("expenses")
  async createExpense(@Headers("authorization") authorization: string | undefined, @Body() dto: CreateExpenseDto) {
    const user = await this.auth.require(authorization, { admin: true });
    await this.service.createExpense(user, dto);
    return { ok: true };
  }

  @Delete("expenses/:id")
  async deleteExpense(@Headers("authorization") authorization: string | undefined, @Param("id", ParseIntPipe) id: number) {
    await this.auth.require(authorization, { admin: true });
    await this.service.deleteExpense(id);
    return { ok: true };
  }

  @Put("settings")
  async updateSettings(@Headers("authorization") authorization: string | undefined, @Body() dto: UpdateSettingsDto) {
    await this.auth.require(authorization, { admin: true });
    return { settings: await this.service.updateSettings(dto) };
  }
}
