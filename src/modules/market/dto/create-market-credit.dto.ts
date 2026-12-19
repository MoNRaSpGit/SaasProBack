import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";
import { CreateMarketSaleItemDto } from "./create-market-sale.dto";

export class CreateMarketCreditSaleDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  requestId!: string;

  @IsInt()
  clientId!: number;

  // Puntos (19/12/2026): cliente de PUNTOS (otra lista, no el de la cuenta) que suma por esta venta.
  @IsOptional()
  @IsInt()
  pointsClientId?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => CreateMarketSaleItemDto)
  items!: CreateMarketSaleItemDto[];
}

export class CreateMarketAccountPaymentDto {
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
