import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";

// "Activaciones" del dueño (19/12/2026). Todo opcional: se cambia solo lo que viene.
export class UpdatePeluqueriaActivationsDto {
  // Mis trabajos (fotos). Tiene costo extra (ver PAID_FEATURES en el servicio).
  @IsOptional()
  @IsBoolean()
  galleryEnabled?: boolean;

  // Cartel de condiciones antes de reservar.
  @IsOptional()
  @IsBoolean()
  policyEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  policyText?: string;

  // Sumar trabajadores (19/12/2026). Tiene costo extra.
  @IsOptional()
  @IsBoolean()
  extraWorkersEnabled?: boolean;

  // Mostrar u ocultar los precios a los clientes.
  @IsOptional()
  @IsBoolean()
  showPrices?: boolean;
}

export class PeluqueriaServiceItemDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  id?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  group!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  // null = sin precio (no se muestra precio para ese servicio).
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000000)
  price?: number | null;
}

// Lista de precios completa que guarda el dueño.
export class SavePeluqueriaServicesDto {
  @IsArray()
  @ArrayMaxSize(80)
  @ValidateNested({ each: true })
  @Type(() => PeluqueriaServiceItemDto)
  services!: PeluqueriaServiceItemDto[];
}
