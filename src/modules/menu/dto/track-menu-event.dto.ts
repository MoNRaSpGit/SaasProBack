import { IsIn, IsOptional, IsString, Matches, MaxLength } from "class-validator";

// Registro de uso del menu publico de la pizzeria (09/12/2026). Sin cookies ni
// login: visitorId lo genera el navegador. Nunca llegan datos personales:
// solo que categoria miro, que producto agrego y cuanto sumaba el pedido.
export const MENU_EVENTS = ["entrada", "categoria", "agregar", "carrito", "whatsapp"] as const;
export type MenuEvent = (typeof MENU_EVENTS)[number];

export class TrackMenuEventDto {
  @IsString()
  @Matches(/^[A-Za-z0-9-]{8,40}$/)
  visitorId!: string;

  @IsIn(MENU_EVENTS as unknown as string[])
  event!: MenuEvent;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  detail?: string;
}
