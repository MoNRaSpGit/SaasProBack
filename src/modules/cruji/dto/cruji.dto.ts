import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";

export const CRUJI_CHANNELS = ["mesa", "mostrador", "whatsapp", "web"] as const;
export const CRUJI_KINDS = ["salon", "delivery", "retiro"] as const;
export const CRUJI_PAYMENTS = ["efectivo", "tarjeta", "cuenta", "transferencia"] as const; // "tarjeta" se muestra como POS

export class CrujiOrderLineDto {
  @IsString()
  @MaxLength(40)
  productId!: string;

  // Como se ve en el ticket (con extras y "sin").
  @IsString()
  @MaxLength(255)
  name!: string;

  // El producto solo (para la comanda).
  @IsOptional()
  @IsString()
  @MaxLength(120)
  baseName?: string;

  // 03/12/2026: puede ser negativo SOLO en el renglon de descuento (productId
  // "descuento"); el servicio lo controla.
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-1_000_000)
  @Max(1_000_000)
  price!: number;

  @IsInt()
  @Min(1)
  @Max(999)
  qty!: number;

  // Nota de este producto (20/11/2026): "bien cocida", "que no se derrita la muzza".
  @IsOptional()
  @IsString()
  @MaxLength(160)
  note?: string;

  // Costo de los agregados de pizza de UNA unidad (20/11/2026), para la ganancia.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000)
  extraCost?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  extras?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  removed?: string[];
}

// Pedido que hace un cliente desde la web de pedidos (11/12/2026). Publico: el servidor
// NO confia en precios ni nombres -- solo recibe el combo, la cantidad y las opciones, y arma
// el renglon con el producto real del menu.
export class CrujiWebOrderLineDto {
  @IsString()
  @MaxLength(40)
  combo!: string;

  @IsInt()
  @Min(1)
  @Max(20)
  qty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  side?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  sauces?: string[];

  // "Reforzado" (19/12/2026): el producto sale mas cargado y suma un extra fijo.
  @IsOptional()
  @IsBoolean()
  reinforced?: boolean;

  // "Con papas" (27/12/2026): solo cuenta en los Sándwiches (+$60), el servidor lo valida.
  @IsOptional()
  @IsBoolean()
  withFries?: boolean;
}

export class CreateCrujiWebOrderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  customerName!: string;

  @IsIn(["retiro", "delivery"])
  mode!: "retiro" | "delivery";

  @IsOptional()
  @IsString()
  @MaxLength(200)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CrujiWebOrderLineDto)
  lines!: CrujiWebOrderLineDto[];
}

export class CreateCrujiOrderDto {
  @IsIn(CRUJI_CHANNELS)
  channel!: (typeof CRUJI_CHANNELS)[number];

  @IsIn(CRUJI_KINDS)
  kind!: (typeof CRUJI_KINDS)[number];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  table?: number | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(80)
  @ValidateNested({ each: true })
  @Type(() => CrujiOrderLineDto)
  lines!: CrujiOrderLineDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  address?: string;

  @IsOptional()
  @IsIn(CRUJI_PAYMENTS)
  payment?: (typeof CRUJI_PAYMENTS)[number];

  @IsOptional()
  @IsInt()
  @Min(1)
  clientId?: number | null;
}

export class PatchCrujiOrderDto {
  @IsIn(["accept", "reject", "courier", "sent", "delivered", "kind", "cancel"])
  action!: "accept" | "reject" | "courier" | "sent" | "delivered" | "kind" | "cancel";

  // action "kind" (19/11/2026): pasar el pedido a mostrador (retiro) o delivery.
  @IsOptional()
  @IsIn(["retiro", "delivery"])
  kind?: "retiro" | "delivery";

  @IsOptional()
  @IsInt()
  @Min(1)
  courierId?: number;
}

export class SaveCrujiProductDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000)
  price!: number;

  // Nombre de la categoria; si no existe se crea.
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  category!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(160, { each: true })
  ingredients?: string[];

  // Costo del producto (precio - ganancia), 19/11/2026. Si no viene, en una
  // edicion se deja el que estaba.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000)
  cost?: number;
}

export class CreateCrujiClientDto {
  @IsString()
  @MinLength(1)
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
}

export class CrujiPaymentDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(10_000_000)
  amount!: number;
}

// Stock de bebidas (01/12/2026): el numero que cuenta la clienta.
export class CrujiStockDto {
  @IsInt()
  @Min(0)
  @Max(99_999)
  qty!: number;
}

export class AddCrujiCategoryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;
}

// Caja (19/11/2026)
export class CrujiOpeningDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10_000_000)
  amount!: number;
}

export class CrujiExpenseDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  description!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(10_000_000)
  amount!: number;
}

// Editar los productos de un pedido ya ingresado (20/11/2026).
export class EditCrujiOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(80)
  @ValidateNested({ each: true })
  @Type(() => CrujiOrderLineDto)
  lines!: CrujiOrderLineDto[];

  // Cambiar el medio de pago (19/12/2026). Si no viene, queda el que tenia.
  @IsOptional()
  @IsIn(CRUJI_PAYMENTS)
  payment?: (typeof CRUJI_PAYMENTS)[number];

  // Con pago "cuenta": a nombre de quien se anota (si no existe, se crea).
  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientName?: string;
}

// Login (20/11/2026)
export class CrujiLoginDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  username!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(72)
  password!: string;
}

// Cambiar el nombre de un repartidor (18/12/2026).
export class CrujiCourierDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name!: string;
}
