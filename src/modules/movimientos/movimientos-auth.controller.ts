import { Body, Controller, Headers, HttpCode, HttpException, HttpStatus, Post, Req, UnauthorizedException } from "@nestjs/common";
import { IsString, MaxLength, MinLength } from "class-validator";
import type { Request } from "express";
import { MovimientosAuthService } from "./movimientos-auth";

export class MovimientosLoginDto {
  @IsString()
  @MinLength(1)
  @MaxLength(72)
  password!: string;
}

@Controller("movimientos")
export class MovimientosAuthController {
  constructor(private readonly authService: MovimientosAuthService) {}

  @HttpCode(HttpStatus.OK)
  @Post("login")
  async login(@Req() req: Request, @Body() dto: MovimientosLoginDto) {
    // Por conexion (detras del proxy) y ademas un tope total en el servicio.
    const forwarded = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
    if (!this.authService.allowAttempt(forwarded || req.ip || "desconocida")) {
      throw new HttpException("Demasiados intentos. Esperá unos minutos.", HttpStatus.TOO_MANY_REQUESTS);
    }
    const token = await this.authService.login(dto.password);
    if (!token) throw new UnauthorizedException("Clave incorrecta.");
    return { token };
  }

  @HttpCode(HttpStatus.OK)
  @Post("logout")
  async logout(@Headers("authorization") authorization?: string) {
    await this.authService.logout(authorization);
    return { ok: true };
  }
}
