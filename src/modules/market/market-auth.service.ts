import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { compare, hash } from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { LoginMarketUserDto } from "./dto/login-market-user.dto";
import { featuresForPlan, MarketFeature } from "./market-plans";
import { nextDayCutDate } from "./market.dateUtils";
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
// La sesion vence sola en el proximo corte de las 4:00 (nextDayCutDate): hay que volver a entrar una vez por dia.
// Una sola sesion por usuario (20/12/2026): se considera "en uso" si la app aviso hace menos de esto.
const IN_USE_MINUTES = 3;

@Injectable()
export class MarketAuthService {
  constructor(private readonly databaseService: DatabaseService) {}

  async login(dto: LoginMarketUserDto): Promise<{ user: MarketUser; token: string }> {
    const rows = await this.databaseService.query<UserRow[]>(`SELECT ${USER_FIELDS} ${USER_FROM} WHERE u.username = ? LIMIT 1`, [dto.username.trim().toLowerCase()]);
    const row = rows[0];
    if (!row || !(await passwordMatches(row, dto.password)) || !row.active || !row.tenant_active) {
      throw new UnauthorizedException("Usuario o contraseña incorrectos");
    }
    return this.openSession(row, dto.force === true);
  }

  // Una sola sesion a la vez: un operario por comercio y una por cada administrador. Si hay alguien
  // usandola, se avisa (409) y solo se entra con force, que deja al otro afuera.
  private async openSession(row: UserRow, force: boolean): Promise<{ user: MarketUser; token: string }> {
    const operator = row.role === "operario";
    const scope = operator ? "u.tenant_id = ? AND u.role = 'operario'" : "u.id = ?";
    const scopeParams = [operator ? row.tenant_id : row.id];
    const sessions = "saas_market_sessions s JOIN saas_market_users u ON u.id = s.user_id";

    if (!force) {
      const inUse = await this.databaseService.query<RowDataPacket[]>(
        `SELECT 1 FROM ${sessions} WHERE ${scope} AND s.replaced_at IS NULL AND s.last_seen_at > NOW() - INTERVAL ${IN_USE_MINUTES} MINUTE LIMIT 1`,
        scopeParams
      );
      if (inUse.length) {
        throw new ConflictException(operator ? "Ya hay un operario trabajando en otro equipo." : "Este administrador ya está adentro en otro equipo.");
      }
    }
    await this.databaseService.execute(`DELETE s FROM ${sessions} WHERE ${scope} AND s.replaced_at < NOW() - INTERVAL 1 DAY`, scopeParams);
    await this.databaseService.execute(`UPDATE ${sessions} SET s.replaced_at = NOW() WHERE ${scope} AND s.replaced_at IS NULL`, scopeParams);

    const token = randomBytes(32).toString("hex");
    const expiresAt = nextDayCutDate();
    await this.databaseService.execute(`INSERT INTO saas_market_sessions (user_id, token, expires_at, last_seen_at) VALUES (?, ?, ?, NOW())`, [row.id, token, expiresAt]);
    return { user: this.mapUser(row), token };
  }

  // La app avisa que sigue abierta (y de paso se entera si otro la dejo afuera).
  async ping(authorization: string | undefined): Promise<void> {
    await this.requireUser(authorization);
    await this.databaseService.execute(`UPDATE saas_market_sessions SET last_seen_at = NOW() WHERE token = ?`, [extractBearerToken(authorization)!]);
  }

  // Equipo vinculado (18/12/2026): el administrador, ya autenticado con su clave, deja una llave en
  // la tablet. La llave solo sirve para abrir sesion de OPERARIO de ese comercio (sin clave).
  async createDevice(admin: MarketUser, label?: string): Promise<string> {
    const deviceKey = randomBytes(32).toString("hex");
    await this.databaseService.execute(`INSERT INTO saas_market_devices (tenant_id, key_hash, label, created_by_user_id) VALUES (?, ?, ?, ?)`, [
      admin.tenantId,
      hashDeviceKey(deviceKey),
      label?.slice(0, 80) || null,
      admin.userId
    ]);
    return deviceKey;
  }

  private async requireDevice(deviceKey: string) {
    const devices = await this.databaseService.query<(RowDataPacket & { id: number; tenant_id: number; tenant_slug: string; tenant_active: number })[]>(
      `SELECT d.id, d.tenant_id, t.slug AS tenant_slug, t.active AS tenant_active
       FROM saas_market_devices d JOIN saas_market_tenants t ON t.id = d.tenant_id
       WHERE d.key_hash = ? AND d.revoked = 0 LIMIT 1`,
      [hashDeviceKey(deviceKey)]
    );
    const device = devices[0];
    if (!device || !device.tenant_active) throw new UnauthorizedException("Este equipo ya no está vinculado. Entrá con tu usuario y contraseña.");
    return device;
  }

  // Administrador desde un equipo vinculado: la clave dice cual de los administradores del comercio es.
  async loginAdminWithDevice(deviceKey: string, password: string, force: boolean): Promise<{ user: MarketUser; token: string }> {
    const device = await this.requireDevice(deviceKey);
    const admins = await this.databaseService.query<UserRow[]>(
      `SELECT ${USER_FIELDS} ${USER_FROM} WHERE u.tenant_id = ? AND u.role = 'admin' AND u.active = 1 ORDER BY u.id LIMIT 5`,
      [device.tenant_id]
    );
    for (const admin of admins) {
      if (await passwordMatches(admin, password)) {
        await this.databaseService.execute(`UPDATE saas_market_devices SET last_used_at = NOW() WHERE id = ?`, [device.id]);
        return this.openSession(admin, force);
      }
    }
    throw new UnauthorizedException("Contraseña incorrecta");
  }

  async loginOperatorWithDevice(deviceKey: string, force: boolean): Promise<{ user: MarketUser; token: string }> {
    const device = await this.requireDevice(deviceKey);

    let rows = await this.databaseService.query<UserRow[]>(
      `SELECT ${USER_FIELDS} ${USER_FROM} WHERE u.tenant_id = ? AND u.role = 'operario' AND u.active = 1 ORDER BY u.id LIMIT 1`,
      [device.tenant_id]
    );
    if (!rows[0]) {
      // Usuario de operario del comercio: su clave es al azar y nadie la conoce (solo entra por el equipo vinculado).
      const passwordHash = await hash(randomBytes(24).toString("hex"), 10);
      await this.databaseService.execute(
        `INSERT INTO saas_market_users (tenant_id, username, password_hash, full_name, role) VALUES (?, ?, ?, 'Operario', 'operario')`,
        [device.tenant_id, `${device.tenant_slug}-operario`, passwordHash]
      );
      rows = await this.databaseService.query<UserRow[]>(
        `SELECT ${USER_FIELDS} ${USER_FROM} WHERE u.tenant_id = ? AND u.role = 'operario' AND u.active = 1 ORDER BY u.id LIMIT 1`,
        [device.tenant_id]
      );
    }
    const row = rows[0];
    if (!row) throw new UnauthorizedException("No se pudo abrir la sesión de operario.");

    await this.databaseService.execute(`UPDATE saas_market_devices SET last_used_at = NOW() WHERE id = ?`, [device.id]);
    return this.openSession(row, force);
  }

  async logout(authorization: string | undefined): Promise<void> {
    const token = extractBearerToken(authorization);
    if (token) await this.databaseService.execute(`DELETE FROM saas_market_sessions WHERE token = ?`, [token]);
  }

  // Usuario de la sesion. Sin sesion valida: 401.
  async requireUser(authorization: string | undefined): Promise<MarketUser> {
    const token = extractBearerToken(authorization);
    if (!token) throw new UnauthorizedException("Sesión inválida o vencida. Volvé a iniciar sesión.");

    const rows = await this.databaseService.query<(UserRow & { expires_at: string | Date; replaced_at: string | Date | null })[]>(
      `SELECT s.expires_at, s.replaced_at, ${USER_FIELDS} ${USER_FROM} JOIN saas_market_sessions s ON s.user_id = u.id WHERE s.token = ? LIMIT 1`,
      [token]
    );
    const row = rows[0];
    // La fila queda (se borra al otro dia): asi todos los pedidos de este equipo reciben el mismo aviso.
    if (row?.replaced_at) throw new UnauthorizedException("Se entró con este usuario en otro equipo. Acá se cerró la sesión.");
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

// La contrasena no distingue mayusculas (igual que gym/reservas): se prueba en minuscula y tal cual.
async function passwordMatches(row: UserRow, password: string): Promise<boolean> {
  const lower = password.toLowerCase();
  if (await compare(lower, row.password_hash)) return true;
  return lower !== password && compare(password, row.password_hash);
}

function hashDeviceKey(deviceKey: string): string {
  return createHash("sha256").update(deviceKey).digest("hex");
}

export function extractBearerToken(authorization: string | undefined): string | undefined {
  if (!authorization?.startsWith("Bearer ")) return undefined;
  return authorization.slice("Bearer ".length).trim() || undefined;
}
