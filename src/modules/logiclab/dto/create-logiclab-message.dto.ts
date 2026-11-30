import { IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

// Formulario "no encontraste tu rubro / precisas otra cosa" de la web.
export class CreateLogiclabMessageDto {
  @IsString()
  @Matches(/^[a-zA-Z0-9-]{6,40}$/)
  visitorId!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  message!: string;

  // WhatsApp opcional: solo numeros y los separadores de siempre.
  @IsOptional()
  @Matches(/^[0-9+() -]{8,20}$/)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  rubro?: string;

  // Trampa para robots: campo invisible que una persona deja vacio.
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
