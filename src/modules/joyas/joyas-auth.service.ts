import { ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { compare } from "bcryptjs";
import { randomBytes } from "node:crypto";
import { RowDataPacket } from "mysql2";
import { DatabaseService } from "../../shared/database/database.service";
import { lastSessionCut, nextSessionCut, toSqlUtc } from "./joyas.dateUtils";
import type { JoyasRole, JoyasUser } from "./joyas.types";

type UserRow = RowDataPacket & { id: number; username: string; password_hash: string; name: string; role: JoyasRole; active: number };

// Pantallas que se registran en Movimientos (22/12/2026): solo para ver si la duena entra y que abre.
export const ACTIVITY_SCREENS: Record<string, string> = {
  "joyas-inicio": "Joyas · Inicio",
  "joyas-vendedores": "Joyas · Vendedores",
  "gastos-resumen": "Mis gastos · Resumen",
  "gastos-registro": "Mis gastos · Registro",
  "cuentas-deben": "Cuentas · Deben",
  "cuentas-pagaron": "Cuentas · Pagaron"
};

// Sesiones por token opaco (mismo esquema que Market/gym). No hay registro publico: la duena crea
// a los vendedores desde la app; su propio usuario lo crea un script.
@Injectable()
export class JoyasAuthService {
  constructor(private readonly databaseService: DatabaseService) {}

  async login(username: string, password: string): Promise<{ user: JoyasUser; token: string }> {
    const rows = await this.databaseService.query<UserRow[]>(`SELECT id, username, password_hash, name, role, active FROM saas_joyas_users WHERE username = ? LIMIT 1`, [
      username.trim().toLowerCase()
    ]);
    const row = rows[0];
    // La clave no distingue mayusculas (se escribe desde el celu): se prueba en minuscula y tal cual.
    const lower = password.toLowerCase();
    const matches = !!row && ((await compare(lower, row.password_hash)) || (lower !== password && (await compare(password, row.password_hash))));
    if (!row || !matches || !row.active) throw new UnauthorizedException("Usuario o contraseña incorrectos");

    const token = randomBytes(32).toString("hex");
    // La sesion vence a las 3:00 de Montevideo (siempre, aunque no haya cerrado a mano).
    const expiresAt = nextSessionCut();
    await this.databaseService.execute(`INSERT INTO saas_joyas_sessions (user_id, token, expires_at) VALUES (?, ?, ?)`, [row.id, token, expiresAt]);
    // Registro interno (Movimientos): quien entro y cuando. Si falla, el ingreso igual sigue.
    await this.logEvent("login", "", row.name);
    return { user: mapUser(row), token };
  }

  async logEvent(kind: string, summary: string, userName: string): Promise<void> {
    try {
      await this.databaseService.execute(`INSERT INTO saas_joyas_events (kind, summary, user_name) VALUES (?, ?, ?)`, [kind, summary.slice(0, 160), userName.slice(0, 80)]);
    } catch {
      // el registro nunca debe romper la app
    }
  }

  async logActivity(userName: string, screen: string): Promise<void> {
    const label = ACTIVITY_SCREENS[screen];
    if (label) await this.logEvent("tab", label, userName);
  }

  async logout(authorization: string | undefined): Promise<void> {
    const token = bearer(authorization);
    if (token) await this.databaseService.execute(`DELETE FROM saas_joyas_sessions WHERE token = ?`, [token]);
  }

  // Usuario de la sesion (401 si no hay) y, si hace falta, que sea la duena (403 si no).
  async require(authorization: string | undefined, options: { admin?: boolean } = {}): Promise<JoyasUser> {
    const token = bearer(authorization);
    if (!token) throw new UnauthorizedException("Sesión inválida o vencida. Volvé a entrar.");
    // "stale": sesion iniciada antes del ultimo corte de las 3:00 (tambien alcanza a las que ya estaban abiertas).
    const rows = await this.databaseService.query<(UserRow & { expires_at: string | Date; stale: number })[]>(
      `SELECT u.id, u.username, u.password_hash, u.name, u.role, u.active, s.expires_at, (s.created_at < ?) AS stale
       FROM saas_joyas_sessions s JOIN saas_joyas_users u ON u.id = s.user_id WHERE s.token = ? LIMIT 1`,
      [toSqlUtc(lastSessionCut()), token]
    );
    const row = rows[0];
    if (!row || !row.active || Number(row.stale) === 1 || new Date(row.expires_at).getTime() < Date.now()) {
      if (row) await this.databaseService.execute(`DELETE FROM saas_joyas_sessions WHERE token = ?`, [token]);
      throw new UnauthorizedException("Sesión inválida o vencida. Volvé a entrar.");
    }
    if (options.admin && row.role !== "admin") throw new ForbiddenException("Solo la dueña puede hacer esto.");
    return mapUser(row);
  }
}

function mapUser(row: UserRow): JoyasUser {
  return { userId: row.id, username: row.username, name: row.name, role: row.role };
}

function bearer(authorization: string | undefined): string | undefined {
  if (!authorization?.startsWith("Bearer ")) return undefined;
  return authorization.slice("Bearer ".length).trim() || undefined;
}
