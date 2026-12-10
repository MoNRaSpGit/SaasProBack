import { Type } from "class-transformer";
import { IsNumber, IsString, Max, MaxLength, Min, MinLength } from "class-validator";

export class SetPilotoFruitPriceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999)
  price!: number;
}
