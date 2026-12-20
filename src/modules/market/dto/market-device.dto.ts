import { IsBoolean, IsOptional, IsString, Length, MaxLength, MinLength } from "class-validator";

// Llave del equipo vinculado (64 caracteres hexadecimales).
export class OperatorLoginDto {
  @IsString()
  @Length(32, 128)
  deviceKey!: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

// Administrador desde un equipo vinculado: la clave dice cual de los administradores es.
export class DeviceAdminLoginDto extends OperatorLoginDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  password!: string;
}
