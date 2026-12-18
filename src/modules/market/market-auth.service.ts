import { ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { compare } from "bcryptjs";
import { randomBytes } from "node:crypto";
import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { LoginMarketUserDto } from "./dto/login-market-user.dto";
import { featuresForPlan, MarketFeature } from "./market-plans";
import type { MarketRole, MarketUser } from "./market.types";

type UserRow = RowDataPacket & {
  id: number;
  username: string;
  password_hash: string;
  full_name: string | null;
  role: MarketRole;
  active: number;
  tenant_id: number;
  tenant_slug: string;
  tenant_name: string;
  tenant_plan: string;
  tenant_active: number;
};

const USER_FIELDS = `u.id, u.username, u.password_hash, u.full_name, u.role, u.active, u.tenant_id,
    t.slug AS tenant_slug, t.name AS tenant_name, t.plan AS tenant_plan, t.active AS tenant_active`;
const USER_FROM = `FROM saas_market_users u JOIN saas_market_tenants t ON t.id = u.tenant_id`;

// Sesiones por token opaco (mismo esquema que gym/qq, no JWT). No hay registro publico: los
// clientes y sus usuarios se crean con scripts/create-market-tenant.js.
const SESSION_TTL_DAYS = 30;

@Injectable()
export class MarketAuthService {
  constructor(private readonly databaseService: DatabaseService) {}

  async login(dto: LoginMarketUserDto): Promise<{ user: MarketUser; token: string }> {
    const rows = await this.databaseService.query<UserRow[]>(`SELECT ${USER_FIELDS} ${USER_FROM} WHERE u.username = ? LIMIT 1`, [dto.username.trim().toLowerCase()]);
    const row = rows[0];
    // La contrasena no distingue mayusculas (igual que gym/reservas): se prueba tal cual y en minuscula.
    const matches = !!row && ((await compare(dto.password, row.password_hash)) || (await compare(dto.password.toLowerCase(), row.password_hash)));
    if (!row || !matches || !row.active || !row.tenant_active) {
      throw new UnauthorizedException("Usuario o contraseña incorrectos");
    }

    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
    await this.databaseService.execute(`INSERT INTO saas_market_sessions (user_id, token, expires_at) VALUES (?, ?, ?)`, [row.id, token, expiresAt]);
    return { user: this.mapUser(row), token };
  }

  async logout(authorization: string | undefined): Promise<void> {
    const token = extractBearerToken(authorization);
    if (token) await this.databaseService.execute(`DELETE FROM saas_market_sessions WHERE token = ?`, [token]);
  }

  // Usuario de la sesion. Sin sesion valida: 401.
  async requireUser(authorization: string | undefined): Promise<MarketUser> {
    const token = extractBearerToken(authorization);
    if (!token) throw new UnauthorizedException("Sesión inválida o vencida. Volvé a iniciar sesión.");

    const rows = await this.databaseService.query<(UserRow & { expires_at: string | Date })[]>(
      `SELECT s.expires_at, ${USER_FIELDS} ${USER_FROM} JOIN saas_market_sessions s ON s.user_id = u.id WHERE s.token = ? LIMIT 1`,
      [token]
    );
    const row = rows[0];
    if (!row || new Date(row.expires_at).getTime() < Date.now() || !row.active || !row.tenant_active) {
      if (row) await this.databaseService.execute(`DELETE FROM saas_market_sessions WHERE token = ?`, [token]);
      throw new UnauthorizedException("Sesión inválida o vencida. Volvé a iniciar sesión.");
    }
    return this.mapUser(row);
  }

  // Usuario + control de plan (el backend verifica el plan, no solo la app) y de rol.
  async require(authorization: string | undefined, options: { feature?: MarketFeature; admin?: boolean } = {}): Promise<MarketUser> {
    const user = await this.requireUser(authorization);
    if (options.feature && !user.features.includes(options.feature)) {
      throw new ForbiddenException("Esta función no está incluida en tu plan.");
    }
    if (options.admin && user.role !== "admin") {
      throw new ForbiddenException("Solo el administrador puede hacer esto.");
    }
    return user;
  }

  private mapUser(row: UserRow): MarketUser {
    return {
      userId: row.id,
      username: row.username,
      fullName: row.full_name,
      role: row.role,
      tenantId: row.tenant_id,
      tenantSlug: row.tenant_slug,
      tenantName: row.tenant_name,
      plan: row.tenant_plan,
      features: featuresForPlan(row.tenant_plan)
    };
  }
}

export function extractBearerToken(authorization: string | undefined): string | undefined {
  if (!authorization?.startsWith("Bearer ")) return undefined;
  return authorization.slice("Bearer ".length).trim() || undefined;
}
