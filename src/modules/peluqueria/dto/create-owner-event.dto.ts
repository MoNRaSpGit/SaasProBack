import { IsIn } from "class-validator";

// Toques del dueño que se cuentan en Movimientos.
export const PELUQUERIA_OWNER_EVENTS = ["copy_link", "share_whatsapp"] as const;

export class CreatePeluqueriaOwnerEventDto {
  @IsIn(PELUQUERIA_OWNER_EVENTS)
  event!: (typeof PELUQUERIA_OWNER_EVENTS)[number];
}
