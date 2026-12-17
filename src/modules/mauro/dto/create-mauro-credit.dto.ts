import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";
import { CreateMauroSaleItemDto } from "./create-mauro-sale.dto";

export class CreateMauroCreditSaleDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  requestId!: string;

  @IsInt()
  clientId!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => CreateMauroSaleItemDto)
  items!: CreateMauroSaleItemDto[];
}

export class CreateMauroAccountPaymentDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  requestId!: string;

  @IsInt()
  clientId!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100000000)
  amount!: number;

  // true = "Saldar cuenta": el monto debe coincidir con el saldo.
  @IsOptional()
  @IsBoolean()
  settle?: boolean;
}
