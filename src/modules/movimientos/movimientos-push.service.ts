import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";
import { RowDataPacket } from "mysql2";
import * as webpush from "web-push";
import { DatabaseService } from "../../shared/database/database.service";

// Solo servicios de avisos conocidos: el servidor le hace un pedido a esa
// direccion, asi que no puede ser cualquiera.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /\.push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/
];

export type PushSubscriptionData = { endpoint: string; keys: { p256dh: string; auth: string } };
type PushMessage = { title: string; body: string; badge: number; tag: string };

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

// Avisos en el celular de Movimientos (30/11/2026): suenan con la app cerrada
// y marcan el icono. Se usan para los mensajes de la web.
@Injectable()
export class MovimientosPushService {
  private readonly logger = new Logger(MovimientosPushService.name);

  constructor(private readonly databaseService: DatabaseService) {}

  private async keys() {
    const rows = await this.databaseService.query<(RowDataPacket & { public_key: string; private_key: string })[]>(
      "SELECT public_key, private_key FROM saas_movimientos_vapid WHERE id = 1"
    );
    return rows[0] ?? null;
  }

  async publicKey(): Promise<string> {
    return (await this.keys())?.public_key ?? "";
  }

  async subscribe(subscription: PushSubscriptionData) {
    let url: URL;
    try {
      url = new URL(subscription.endpoint);
    } catch {
      throw new BadRequestException("Aparato no válido.");
    }
    if (url.protocol !== "https:" || url.port || !PUSH_HOSTS.some((host) => host.test(url.hostname))) {
      throw new BadRequestException("Aparato no válido.");
    }
    const data = { endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } };
    await this.databaseService.execute(
      "INSERT INTO saas_movimientos_push (endpoint_hash, subscription) VALUES (?, ?) ON DUPLICATE KEY UPDATE subscription = VALUES(subscription)",
      [sha(subscription.endpoint), JSON.stringify(data)]
    );
  }

  async unsubscribe(endpoint: string) {
    await this.databaseService.execute("DELETE FROM saas_movimientos_push WHERE endpoint_hash = ?", [sha(endpoint)]);
  }

  async unseenCount(): Promise<number> {
    const rows = await this.databaseService.query<(RowDataPacket & { total: number })[]>(
      "SELECT COUNT(*) AS total FROM saas_logiclab_messages WHERE seen_at IS NULL"
    );
    return Number(rows[0]?.total ?? 0);
  }

  async markSeen(ids: number[]) {
    if (!ids.length) return;
    await this.databaseService.execute(
      `UPDATE saas_logiclab_messages SET seen_at = UTC_TIMESTAMP() WHERE seen_at IS NULL AND id IN (${ids.map(() => "?").join(",")})`,
      ids
    );
  }

  // Un mensaje nuevo en la web. Avisar nunca puede romper el guardado.
  async notifyNewMessage() {
    try {
      const badge = await this.unseenCount();
      await this.send({ title: "✉️ Mensaje nuevo desde la web", body: "Tocá para leerlo y responder.", badge, tag: `msj-${Date.now()}` });
    } catch (error) {
      this.logger.error(`No se pudo avisar: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Prueba: varios avisos seguidos (sin crear mensajes). Salen unos segundos
  // despues, para alcanzar a salir de la app y verlos en el icono.
  async sendTest(total: number): Promise<number> {
    const rows = await this.databaseService.query<(RowDataPacket & { total: number })[]>(
      "SELECT COUNT(*) AS total FROM saas_movimientos_push"
    );
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    void (async () => {
      await pause(6_000);
      for (let i = 1; i <= total; i++) {
        await this.send({ title: `Prueba ${i} de ${total}`, body: "Así se ven los avisos de Movimientos.", badge: i, tag: `prueba-${i}` });
        await pause(700);
      }
    })().catch((error) => this.logger.error(`Fallo la prueba de avisos: ${String(error)}`));
    return Number(rows[0]?.total ?? 0);
  }

  private async send(message: PushMessage): Promise<number> {
    const keys = await this.keys();
    if (!keys) return 0;
    const rows = await this.databaseService.query<(RowDataPacket & { endpoint_hash: string; subscription: string })[]>(
      "SELECT endpoint_hash, subscription FROM saas_movimientos_push"
    );
    let delivered = 0;
    await Promise.all(
      rows.map(async (row) => {
        try {
          await webpush.sendNotification(JSON.parse(row.subscription), JSON.stringify(message), {
            vapidDetails: { subject: "https://logiclabuy.com", publicKey: keys.public_key, privateKey: keys.private_key },
            TTL: 24 * 60 * 60,
            urgency: "high",
            timeout: 10_000
          });
          delivered += 1;
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          // El aparato ya no existe: se olvida.
          if (status === 404 || status === 410) {
            await this.databaseService.execute("DELETE FROM saas_movimientos_push WHERE endpoint_hash = ?", [row.endpoint_hash]);
          } else {
            this.logger.warn(`Aviso rechazado (${status ?? "sin codigo"})`);
          }
        }
      })
    );
    return delivered;
  }
}
