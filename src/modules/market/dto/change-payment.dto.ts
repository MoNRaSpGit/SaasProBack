import { IsIn } from "class-validator";

// Corregir el medio de pago de una venta ya cobrada (19/12/2026): solo efectivo <-> POS. Las ventas a
// cuenta corriente no se cambian desde aca (tienen boleta en la cuenta del cliente).
export class ChangeSalePaymentDto {
  @IsIn(["efectivo", "tarjeta"])
  paymentMethod!: "efectivo" | "tarjeta";
}
