import { IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from "class-validator";

// Crear o editar una cuenta (se manda siempre completa).
export class SaveAccountDto {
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

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1000000000)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  detail?: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate!: string;
}

// Mensaje de cobro por WhatsApp. Vacio = vuelve al de siempre.
export class SaveAccountMessageDto {
  @IsString()
  @MaxLength(1000)
  message!: string;
}

export class PayAccountDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  requestId!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1000000000)
  amount!: number;
}
