import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import * as bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import type { Request } from "express";
import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";

// (30/11/2026) Movimientos guarda telefonos de la web: pide una clave. La
// sesion no vence (pedido: quedar iniciado hasta tocar "Cerrar sesion").
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function bearer(header: string | undefined) {
  const match = /^Bearer ([a-f0-9]{64})$/.exec(header ?? "");
  return match ? match[1] : null;
}

@Injectable()
export class MovimientosAuthService {
  // Intentos de clave: por conexion y en total (10 minutos).
  private attempts: Array<{ ip: string; at: number }> = [];

  constructor(private readonly databaseService: DatabaseService) {}

  allowAttempt(ip: string): boolean {
    const now = Date.now();
    this.attempts = this.attempts.filter((attempt) => now - attempt.at < 10 * 60 * 1000);
    if (this.attempts.length >= 60 || this.attempts.filter((attempt) => attempt.ip === ip).length >= 8) return false;
    this.attempts.push({ ip, at: now });
    return true;
  }

  async login(password: string): Promise<string | null> {
    const rows = await this.databaseService.query<(RowDataPacket & { password_hash: string })[]>(
      "SELECT password_hash FROM saas_movimientos_access WHERE id = 1"
    );
    if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash))) return null;
    const token = randomBytes(32).toString("hex");
    await this.databaseService.execute("INSERT INTO saas_movimientos_sessions (token_hash) VALUES (?)", [sha(token)]);
    return token;
  }

  async logout(header: string | undefined) {
    const token = bearer(header);
    if (token) await this.databaseService.execute("DELETE FROM saas_movimientos_sessions WHERE token_hash = ?", [sha(token)]);
  }

  async isValid(header: string | undefined): Promise<boolean> {
    const token = bearer(header);
    if (!token) return false;
    const rows = await this.databaseService.query<RowDataPacket[]>(
      "SELECT 1 FROM saas_movimientos_sessions WHERE token_hash = ? LIMIT 1",
      [sha(token)]
    );
    return rows.length > 0;
  }
}

@Injectable()
export class MovimientosGuard implements CanActivate {
  constructor(private readonly authService: MovimientosAuthService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    if (await this.authService.isValid(request.headers.authorization)) return true;
    throw new UnauthorizedException("Hay que iniciar sesión.");
  }
}
