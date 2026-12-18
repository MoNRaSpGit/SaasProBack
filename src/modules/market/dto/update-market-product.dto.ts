import { IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";

export class UpdateMarketProductDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(180)
  name?: string;

  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(10000000)
  price?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10000000)
  stock?: number;
}
