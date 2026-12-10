import { CanActivate, ExecutionContext, Injectable, SetMetadata, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { compare } from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { RowDataPacket } from "mysql2";
import type { Request } from "express";
import { DatabaseService } from "../../shared/database/database.service";

// Login de CRUJI (20/11/2026): usuarios fijos en saas_cruji_users (admin y nueva),
// sesiones por token opaco. En la base se guarda el sha256 del token, nunca el token.
const SESSION_TTL_DAYS = 60;

export type CrujiUser = { id: number; username: string; role: "admin" | "cliente"; displayName: string };

// Clave sin distinguir mayusculas ni espacios (pedido del cliente, 10/12/2026): "Cruji 54321" = "cruji54321".
// El seed (scripts/seed-cruji.js) guarda el hash de la clave ya normalizada igual.
export const normalizePassword = (value: string) => value.replace(/\s+/g, "").toLowerCase();

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

@Injectable()
export class CrujiAuthService {
  constructor(private readonly databaseService: DatabaseService) {}

  async login(username: string, password: string): Promise<{ token: string; user: CrujiUser }> {
    const rows = await this.databaseService.query<(RowDataPacket & { id: number; username: string; password_hash: string; role: "admin" | "cliente"; display_name: string })[]>(
      `SELECT id, username, password_hash, role, display_name FROM saas_cruji_users WHERE username = ? LIMIT 1`,
      [username.trim().toLowerCase()]
    );
    const row = rows[0];
    if (!row || !(await compare(normalizePassword(password), row.password_hash))) throw new UnauthorizedException("Usuario o contraseña incorrectos.");
    const token = randomBytes(32).toString("hex");
    await this.databaseService.execute(
      `INSERT INTO saas_cruji_sessions (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${SESSION_TTL_DAYS} DAY))`,
      [hashToken(token), row.id]
    );
    return { token, user: { id: row.id, username: row.username, role: row.role, displayName: row.display_name } };
  }

  async userForToken(token: string): Promise<CrujiUser | null> {
    if (!token) return null;
    const rows = await this.databaseService.query<(RowDataPacket & { id: number; username: string; role: "admin" | "cliente"; display_name: string })[]>(
      `SELECT u.id, u.username, u.role, u.display_name FROM saas_cruji_sessions s JOIN saas_cruji_users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP() LIMIT 1`,
      [hashToken(token)]
    );
    const row = rows[0];
    return row ? { id: row.id, username: row.username, role: row.role, displayName: row.display_name } : null;
  }

  async logout(token: string): Promise<void> {
    await this.databaseService.execute(`DELETE FROM saas_cruji_sessions WHERE token_hash = ?`, [hashToken(token)]);
  }
}

export function bearerToken(request: Request): string {
  const header = request.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

// Rutas que no piden sesion (login, aviso de demora, registro de uso).
export const CRUJI_PUBLIC = "cruji-public";
export const CrujiPublic = () => SetMetadata(CRUJI_PUBLIC, true);

@Injectable()
export class CrujiAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: CrujiAuthService
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(CRUJI_PUBLIC, [context.getHandler(), context.getClass()])) return true;
    const request = context.switchToHttp().getRequest<Request & { crujiUser?: CrujiUser }>();
    const user = await this.authService.userForToken(bearerToken(request));
    if (!user) throw new UnauthorizedException("Iniciá sesión.");
    request.crujiUser = user;
    return true;
  }
}
