import { BadRequestException, Body, ConflictException, Controller, HttpCode, Post } from "@nestjs/common";
import { PILOTO_DEVICES, PilotoDevice, PilotoDeviceService } from "./piloto-device.service";

const DEVICE_LABEL: Record<PilotoDevice, string> = { mostrador: "Mostrador", tablet: "Tablet" };

function parseBody(body: { device?: unknown; clientId?: unknown }) {
  const device = body?.device;
  const clientId = body?.clientId;
  if (typeof device !== "string" || !PILOTO_DEVICES.includes(device as PilotoDevice)) throw new BadRequestException("Equipo invalido.");
  if (typeof clientId !== "string" || clientId.length < 8 || clientId.length > 80) throw new BadRequestException("Identificador invalido.");
  return { device: device as PilotoDevice, clientId };
}

// "Reclamar" el lugar de Mostrador o Tablet, y soltarlo al cerrar.
@Controller("piloto/device")
export class PilotoDeviceController {
  constructor(private readonly service: PilotoDeviceService) {}

  // Sirve para entrar y tambien de aviso periodico ("sigo aca").
  @Post("claim")
  @HttpCode(200)
  claim(@Body() body: { device?: unknown; clientId?: unknown; force?: unknown }) {
    const { device, clientId } = parseBody(body);
    const result = this.service.claim(device, clientId, Date.now(), body?.force === true);
    if (!result.ok) {
      throw new ConflictException({
        message: `Ya hay un ${DEVICE_LABEL[device]} abierto en otro equipo.`,
        retryInSeconds: result.retryInSeconds
      });
    }
    return { ok: true };
  }

  @Post("release")
  @HttpCode(200)
  release(@Body() body: { device?: unknown; clientId?: unknown }) {
    const { device, clientId } = parseBody(body);
    this.service.release(device, clientId);
    return { ok: true };
  }
}
