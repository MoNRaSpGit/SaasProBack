import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class LoginMarketUserDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  username!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  password!: string;

  // "Entrar igual": sacar de la sesion al que este usando este usuario.
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
