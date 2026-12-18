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
