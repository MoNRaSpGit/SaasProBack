import { IsString, Length } from "class-validator";

// Llave del equipo vinculado (64 caracteres hexadecimales).
export class OperatorLoginDto {
  @IsString()
  @Length(32, 128)
  deviceKey!: string;
}
