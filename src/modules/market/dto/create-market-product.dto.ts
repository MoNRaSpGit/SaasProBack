import { IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";

export class CreateMarketProductDto {
  @IsString()
  @MinLength(1)
  @MaxLength(180)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  barcode!: string;

  @IsNumber()
  @Min(0)
  @Max(10000000)
  price!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  stock?: number;
}
