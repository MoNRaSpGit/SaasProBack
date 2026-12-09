import { IsIn, IsOptional, IsString, Matches, MaxLength } from "class-validator";

export const CRUJI_ACTIVITY_EVENTS = ["entrada", "login", "logout", "seccion", "accion"] as const;

export class TrackCrujiActivityDto {
  // Lo genera el navegador solo (no hay login): letras, numeros y guiones.
  @IsString()
  @Matches(/^[A-Za-z0-9-]{8,40}$/)
  visitorId!: string;

  @IsIn(CRUJI_ACTIVITY_EVENTS)
  event!: (typeof CRUJI_ACTIVITY_EVENTS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(200)
  detail?: string;
}
