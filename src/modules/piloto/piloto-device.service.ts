import { Injectable } from "@nestjs/common";

export type PilotoDevice = "mostrador" | "tablet";

export const PILOTO_DEVICES: readonly PilotoDevice[] = ["mostrador", "tablet"];

// El equipo avisa "sigo aca" cada 30 s; si pasan 75 s sin aviso (se cerro la
// app, se apago la tablet, se fue la señal) el lugar queda libre solo.
const LEASE_MS = 75_000;

type Lease = { clientId: string; expiresAt: number };

// Un solo Mostrador y una sola Tablet a la vez (08/12/2026, pedido explicito:
// "si hay un mostrador habilitado, no se puede abrir otro mostrador"). Se guarda
// en memoria a proposito: si el servidor se reinicia, los equipos vuelven a
// reclamar su lugar con el siguiente aviso (30 s) y no hace falta tabla ni
// migracion. Cada pestaña tiene su propio clientId, asi que refrescar la misma
// pestaña no se bloquea a si misma.
@Injectable()
export class PilotoDeviceService {
  private readonly leases = new Map<PilotoDevice, Lease>();

  // true = el lugar es de este clientId (lo toma o lo renueva); false = lo tiene otro.
  // force = "entrar igual" (pedido del usuario, con confirmacion en pantalla): le saca
  // el lugar al otro equipo, que lo nota en su proximo aviso (<= 30 s) y vuelve al selector.
  claim(device: PilotoDevice, clientId: string, now = Date.now(), force = false): { ok: true } | { ok: false; retryInSeconds: number } {
    const current = this.leases.get(device);
    if (!force && current && current.expiresAt > now && current.clientId !== clientId) {
      return { ok: false, retryInSeconds: Math.max(1, Math.ceil((current.expiresAt - now) / 1000)) };
    }
    this.leases.set(device, { clientId, expiresAt: now + LEASE_MS });
    return { ok: true };
  }

  // Al cerrar la app el equipo libera su lugar de inmediato (si no llega el
  // aviso, igual se libera solo al vencer).
  release(device: PilotoDevice, clientId: string) {
    const current = this.leases.get(device);
    if (current && current.clientId === clientId) this.leases.delete(device);
  }
}
