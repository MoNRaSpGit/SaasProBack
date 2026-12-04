import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { PILOTO_CLIENT_BOOKS, PilotoClientBook } from "../piloto.types";

export class CreatePilotoClientDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  address?: string;

  // Sin dato = libreta (como todos los que habia antes del 04/12/2026).
  @IsOptional()
  @IsIn(PILOTO_CLIENT_BOOKS)
  book?: PilotoClientBook;
}
