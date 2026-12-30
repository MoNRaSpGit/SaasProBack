import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from "class-validator";

// Crear o editar una cuenta (se manda siempre completa). Plata siempre entera.
export class SavePeluqueriaAccountDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  requestId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @Matches(/^[\d+][\d ]{6,18}$/, { message: "El WhatsApp no parece correcto." })
  phone?: string;

  @IsInt()
  @Min(1)
  @Max(100000000)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  detail?: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate!: string;
}

export class PayPeluqueriaAccountDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  requestId!: string;

  @IsInt()
  @Min(1)
  @Max(100000000)
  amount!: number;
}

// Mensaje de cobro por WhatsApp. Vacio = vuelve al de siempre.
export class SavePeluqueriaAccountMessageDto {
  @IsString()
  @MaxLength(1000)
  message!: string;
}
