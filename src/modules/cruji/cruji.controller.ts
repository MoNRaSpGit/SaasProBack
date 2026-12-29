import { Body, Controller, Delete, Get, Headers, Param, ParseIntPipe, Patch, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { bearerToken, CrujiAuthGuard, CrujiAuthService, CrujiPublic, type CrujiUser } from "./cruji-auth.service";
import { AddCrujiCategoryDto, CreateCrujiClientDto, CreateCrujiOrderDto, CreateCrujiWebOrderDto, EditCrujiOrderDto, CrujiCourierDto, CrujiLoginDto, CrujiExpenseDto, CrujiOpeningDto, CrujiPaymentDto, CrujiStockDto, PatchCrujiOrderDto, SaveCrujiProductDto } from "./dto/cruji.dto";
import { TrackCrujiActivityDto } from "./dto/track-cruji-activity.dto";
import { CrujiService } from "./cruji.service";
import { CrujiSyncService } from "./cruji-sync.service";
import { SaveCrujiSyncDto } from "./dto/cruji-sync.dto";

// Cada usuario trabaja en su propio espacio (21/11/2026): el id del usuario de la sesion
// es el espacio (workspace) de todo lo que lee o escribe.
type WsRequest = Request & { crujiUser?: CrujiUser };

// CRUJI (restaurante, copia de EME del 10/12/2026). Todo pide sesion salvo lo marcado @CrujiPublic().
@UseGuards(CrujiAuthGuard)
@Controller("cruji")
export class CrujiController {
  constructor(
    private readonly crujiService: CrujiService,
    private readonly authService: CrujiAuthService,
    private readonly syncService: CrujiSyncService
  ) {}

  // ---------------- Login (20/11/2026) ----------------
  @CrujiPublic()
  @Post("auth/login")
  login(@Body() dto: CrujiLoginDto) {
    return this.authService.login(dto.username, dto.password);
  }

  @Get("auth/me")
  me(@Req() request: Request & { crujiUser?: CrujiUser }) {
    return { user: request.crujiUser };
  }

  @Post("auth/logout")
  async logout(@Req() request: Request) {
    await this.authService.logout(bearerToken(request));
    return { ok: true };
  }

  // Estado de la app. Con ?since=<version>, si no cambio nada responde "unchanged".
  @Get("state")
  getState(@Req() request: WsRequest, @Query("since") since?: string) {
    const parsed = since !== undefined && since !== "" ? Number(since) : null;
    return this.crujiService.getState(request.crujiUser!.id, parsed !== null && Number.isInteger(parsed) ? parsed : null);
  }

  // Copia en el servidor de lo que la app guardaba solo en el equipo (29/12/2026): repartidores activos,
  // caja inicial de cada delivery, historial de cierres, ultimo cierre, pedidos en pausa y preferencias.
  @Get("sync")
  listSync(@Req() request: WsRequest, @Query("since") since?: string) {
    const parsed = since !== undefined && since !== "" ? Number(since) : null;
    return this.syncService.list(request.crujiUser!.id, parsed !== null && Number.isFinite(parsed) ? parsed : null);
  }

  @Put("sync/:key")
  saveSync(@Req() request: WsRequest, @Param("key") key: string, @Body() dto: SaveCrujiSyncDto) {
    return this.syncService.save(request.crujiUser!.id, key, dto.value, dto.device);
  }

  // Mes (18/12/2026): pedidos del mes elegido + total por dia (se pide al entrar a la pestaña).
  @Get("month")
  getMonth(@Req() request: WsRequest, @Query("month") month?: string) {
    return this.crujiService.getMonth(request.crujiUser!.id, String(month ?? ""));
  }

  // Cuenta corriente (18/12/2026): todos los pedidos de un cliente.
  @Get("clients/:id/orders")
  getClientOrders(@Req() request: WsRequest, @Param("id", ParseIntPipe) id: number) {
    return this.crujiService.getClientOrders(request.crujiUser!.id, id);
  }

  // Registro interno de uso (se ve en la app de Movimientos).
  @CrujiPublic()
  @Post("activity")
  async trackActivity(@Body() dto: TrackCrujiActivityDto, @Headers("user-agent") userAgent?: string) {
    await this.crujiService.trackActivity(dto, userAgent);
    return { ok: true };
  }

  // Pedido hecho desde la web de pedidos (frontend-cruji-menu), sin login (11/12/2026).
  @CrujiPublic()
  @Post("web-order")
  createWebOrder(@Req() request: Request, @Body() dto: CreateCrujiWebOrderDto) {
    const forwarded = String(request.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
    return this.crujiService.createWebOrder(dto, forwarded || request.ip || "?");
  }

  @Post("orders")
  createOrder(@Req() request: WsRequest, @Body() dto: CreateCrujiOrderDto) {
    return this.crujiService.createOrder(request.crujiUser!.id, dto);
  }

  @Patch("orders/:id")
  patchOrder(@Req() request: WsRequest, @Param("id") id: string, @Body() dto: PatchCrujiOrderDto) {
    return this.crujiService.patchOrder(request.crujiUser!.id, id, dto);
  }

  @Post("clients")
  createClient(@Req() request: WsRequest, @Body() dto: CreateCrujiClientDto) {
    return this.crujiService.createClient(request.crujiUser!.id, dto);
  }

  @Post("clients/:id/payments")
  registerPayment(@Req() request: WsRequest, @Param("id", ParseIntPipe) id: number, @Body() dto: CrujiPaymentDto) {
    return this.crujiService.registerPayment(request.crujiUser!.id, id, dto.amount);
  }

  @Post("products")
  createProduct(@Req() request: WsRequest, @Body() dto: SaveCrujiProductDto) {
    return this.crujiService.createProduct(request.crujiUser!.id, dto);
  }

  @Put("products/:id")
  updateProduct(@Req() request: WsRequest, @Param("id") id: string, @Body() dto: SaveCrujiProductDto) {
    return this.crujiService.updateProduct(request.crujiUser!.id, id, dto);
  }

  @Delete("products/:id")
  deleteProduct(@Req() request: WsRequest, @Param("id") id: string) {
    return this.crujiService.deleteProduct(request.crujiUser!.id, id);
  }

  @Post("categories")
  addCategory(@Req() request: WsRequest, @Body() dto: AddCrujiCategoryDto) {
    return this.crujiService.addCategory(request.crujiUser!.id, dto);
  }

  // ---------------- Caja (19/11/2026) ----------------
  @Put("register/opening")
  setOpening(@Req() request: WsRequest, @Body() dto: CrujiOpeningDto) {
    return this.crujiService.setOpening(request.crujiUser!.id, dto.amount);
  }

  @Post("register/expenses")
  addExpense(@Req() request: WsRequest, @Body() dto: CrujiExpenseDto) {
    return this.crujiService.addExpense(request.crujiUser!.id, dto.description, dto.amount);
  }

  @Delete("register/expenses/:id")
  deleteExpense(@Req() request: WsRequest, @Param("id", ParseIntPipe) id: number) {
    return this.crujiService.deleteExpense(request.crujiUser!.id, id);
  }

  @Post("register/close")
  closeRegister(@Req() request: WsRequest) {
    return this.crujiService.closeRegister(request.crujiUser!.id);
  }

  // Stock de bebidas (01/12/2026): fijar cuantas quedan.
  @Put("stock/:productId")
  setStock(@Req() request: WsRequest, @Param("productId") productId: string, @Body() dto: CrujiStockDto) {
    return this.crujiService.setStock(request.crujiUser!.id, productId, dto.qty);
  }

  // Repartidores (18/12/2026): cambiar el nombre.
  @Put("couriers/:id")
  renameCourier(@Req() request: WsRequest, @Param("id", ParseIntPipe) id: number, @Body() dto: CrujiCourierDto) {
    return this.crujiService.renameCourier(request.crujiUser!.id, id, dto.name);
  }

  // Editar los productos de un pedido (20/11/2026).
  @Put("orders/:id")
  editOrder(@Req() request: WsRequest, @Param("id") id: string, @Body() dto: EditCrujiOrderDto) {
    return this.crujiService.editOrder(request.crujiUser!.id, id, dto);
  }
}
