import { IsString, MaxLength, MinLength } from "class-validator";

// La clienta cancela su turno con la llave que le dimos al reservar (04/12/2026).
export class CancelPeluqueriaClientReservationDto {
  @IsString()
  @MinLength(20)
  @MaxLength(64)
  token!: string;
}
