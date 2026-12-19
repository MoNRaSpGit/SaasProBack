import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from "class-validator";

export class CreateMarketSaleItemDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  productId?: number | null;

  @IsString()
  @MaxLength(180)
  name!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(10000000)
  price!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity!: number;
}

export class CreateMarketSaleDto {
  @IsOptional()
  @IsIn(["efectivo", "tarjeta", "credito"])
  paymentMethod?: "efectivo" | "tarjeta" | "credito";

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => CreateMarketSaleItemDto)
  items!: CreateMarketSaleItemDto[];

  // Puntos (19/12/2026): cliente de puntos que suma por esta venta (opcional).
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  pointsClientId?: number;
}
