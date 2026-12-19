import { IsBoolean, Matches } from "class-validator";

// Abrir o cerrar un turno de un dia puntual (03/12/2026, Lalita).
export class SetPeluqueriaClosedSlotDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  time!: string;

  @IsBoolean()
  closed!: boolean;
}

// Boton unico: abrir o cerrar el turno activable para todos los dias.
export class SetPeluqueriaOptionalOpenDto {
  @IsBoolean()
  open!: boolean;
}

// Marcar o desmarcar un dia que el local no trabaja (19/12/2026, ej. 25/12).
export class SetPeluqueriaClosedDayDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsBoolean()
  closed!: boolean;
}
