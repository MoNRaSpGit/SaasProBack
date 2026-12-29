import { IsOptional, IsString, Matches, MaxLength } from "class-validator";

// Un dato que la app de Cruji guardaba solo en el equipo y ahora tambien queda en el servidor.
export class SaveCrujiSyncDto {
  // JSON en texto (la app ya lo guarda asi en el equipo). Tope 1 MB.
  @IsString()
  @MaxLength(1_000_000)
  value!: string;

  // Identificador del equipo que lo manda (el mismo visitorId del registro de uso).
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9-]{8,40}$/)
  device?: string;
}
