import { IsIn } from "class-validator";
import { PELUQUERIA_THEMES } from "../peluqueria.types";

export class SavePeluqueriaThemeDto {
  @IsIn(PELUQUERIA_THEMES)
  theme!: string;
}
