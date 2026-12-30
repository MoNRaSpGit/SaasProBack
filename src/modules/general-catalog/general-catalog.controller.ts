import { Body, Controller, Get, Headers, HttpCode, Param, Post, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";
import { GeneralCatalogService } from "./general-catalog.service";

// Puerta con CLAVE para los sistemas que tienen su propio servidor y su propia base (La Claudia): ahi no se
// puede escribir directo en la base general, asi que llaman a estas dos rutas. La clave esta en la variable de
// entorno GENERAL_CATALOG_API_KEY (encabezado x-general-key). Sin clave configurada, la puerta queda cerrada.
// Codigo + nombre + precio de referencia (opcional): nunca stock ni fotos.
@Controller("general-catalog")
export class GeneralCatalogController {
  constructor(private readonly generalCatalog: GeneralCatalogService) {}

  private requireKey(provided: string | undefined) {
    const expected = process.env.GENERAL_CATALOG_API_KEY;
    if (!expected || expected.length < 20) throw new ServiceUnavailableException("La base general no esta habilitada para sistemas externos.");
    const a = createHash("sha256").update(String(provided ?? "")).digest();
    const b = createHash("sha256").update(expected).digest();
    if (!timingSafeEqual(a, b)) throw new UnauthorizedException("Clave invalida.");
  }

  @Get("suggest/:barcode")
  async suggest(@Headers("x-general-key") key: string | undefined, @Param("barcode") barcode: string) {
    this.requireKey(key);
    return this.generalCatalog.suggest(barcode);
  }

  @Post("feed")
  @HttpCode(200)
  async feed(@Headers("x-general-key") key: string | undefined, @Body() body: { source?: string; barcode?: string; name?: string; price?: number }) {
    this.requireKey(key);
    await this.generalCatalog.feed(String(body?.source ?? ""), String(body?.barcode ?? ""), String(body?.name ?? ""), Number(body?.price));
    return { ok: true };
  }
}
