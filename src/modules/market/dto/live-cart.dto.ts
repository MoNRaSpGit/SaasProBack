import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsInt, IsNumber, IsString, Max, MaxLength, Min, ValidateNested } from "class-validator";

export class LiveCartItemDto {
  @IsString()
  @MaxLength(180)
  name!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  quantity!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000000)
  price!: number;
}

export class LiveCartDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => LiveCartItemDto)
  items!: LiveCartItemDto[];
}
