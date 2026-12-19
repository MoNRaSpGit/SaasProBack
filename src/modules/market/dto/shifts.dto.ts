import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";

export class OpenShiftDto {
  @IsInt()
  shiftId!: number;

  // Caja inicial: plata en efectivo con la que arranca el turno.
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000000)
  openingCash!: number;
}

export class CloseShiftDto {
  // Efectivo contado en la caja al cerrar.
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000000)
  countedCash!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class ShiftConfigItemDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;
}

export class SaveShiftsDto {
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ShiftConfigItemDto)
  shifts!: ShiftConfigItemDto[];
}

// Pago que sale de la caja (18/12/2026): "Coca-Cola", 1500.
export class CreateCashPaymentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  description!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100000000)
  amount!: number;

  // Mismo pago reintentado (corte de red) = mismo id: no se anota dos veces.
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  requestId!: string;
}
