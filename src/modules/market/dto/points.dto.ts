import { IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

// Alta de un cliente de puntos (19/12/2026): nombre y telefono (sin cedula).
export class CreatePointsClientDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[\d\s+()-]{6,30}$/, { message: "Teléfono inválido." })
  phone?: string;
}
