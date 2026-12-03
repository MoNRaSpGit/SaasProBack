import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength } from "class-validator";

// Turno que carga el dueño desde su panel (cliente que pidio por WhatsApp o
// cayo al local): alcanza con el nombre, el celular es opcional.
export class CreatePeluqueriaOwnerReservationDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  barberId!: number;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsString()
  @Matches(/^\d{2}:\d{2}$/)
  time!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  clientName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  clientPhone?: string;

  // Opcional para el dueño, aunque el local tenga servicios.
  @IsOptional()
  @IsString()
  @MaxLength(40)
  serviceId?: string;

  // Varios servicios (03/12/2026): ej. manos y pies en el mismo turno.
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  serviceIds?: string[];

  // Version simple (03/12/2026): solo el grupo, ej. ["Manos","Pies"].
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  serviceGroups?: string[];
}
