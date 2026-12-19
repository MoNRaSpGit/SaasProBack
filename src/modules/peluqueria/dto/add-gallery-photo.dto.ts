import { IsString, MaxLength } from "class-validator";

// Foto de "Mis trabajos": la app la achica antes de mandarla; aca solo se
// limita el tamaño del texto base64 (~3 MB de imagen).
export class AddPeluqueriaGalleryPhotoDto {
  @IsString()
  @MaxLength(4_000_000)
  dataUri!: string;
}
