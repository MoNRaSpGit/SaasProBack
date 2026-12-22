import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";

export class LoginJoyasDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  username!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  password!: string;
}

export class ActivityJoyasDto {
  @IsString()
  @MaxLength(40)
  screen!: string;
}

export class SaleItemDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  productId?: number;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsInt()
  @Min(1)
  @Max(1000)
  quantity!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000000)
  price!: number;
}

export class CreateSaleDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  requestId!: string;

  // Solo la duena puede cargar una venta a nombre de otro vendedor; el vendedor siempre vende a su nombre.
  @IsOptional()
  @IsInt()
  @Min(1)
  sellerId?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items!: SaleItemDto[];

  @IsIn(["efectivo", "tarjeta", "transferencia"])
  paymentMethod!: "efectivo" | "tarjeta" | "transferencia";

  @IsOptional()
  @IsString()
  @MaxLength(80)
  customerName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  note?: string;
}

export class CreateProductDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  category!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000000)
  price!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000000)
  cost!: number;

  @IsInt()
  @Min(0)
  @Max(100000)
  stock!: number;
}

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  category?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000000)
  price?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000000)
  cost?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  stock?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class CreateSellerDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  // Version simple: los vendedores no entran a la app, asi que usuario y clave son opcionales
  // (si no vienen se les pone uno que nadie conoce).
  @IsOptional()
  @Matches(/^[a-z0-9._-]{3,30}$/, { message: "El usuario va en minúsculas, sin espacios (3 a 30 caracteres)." })
  username?: string;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(60)
  password?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  commissionPct!: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000000000)
  goalAmount?: number;
}

export class UpdateSellerDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(60)
  password?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  commissionPct?: number;

  // null o 0 = sin meta.
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000000000)
  goalAmount?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class CreateExpenseDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  description!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  category!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1000000000)
  amount!: number;

  // YYYY-MM-DD (hoy si no viene).
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}

export class UpdateSettingsDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  shopName?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000000000)
  monthGoal?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  defaultCommissionPct?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99)
  defaultMarginPct?: number;
}

export class CreateDeliveryDto {
  @IsInt()
  @Min(1)
  sellerId!: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1000000000)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  note?: string;
}

export class CreateLedgerDto {
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  requestId!: string;

  @IsIn(["in", "out"])
  kind!: "in" | "out";

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(1000000000)
  amount!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(40)
  category!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  detail?: string;

  // De que casa se compro (solo en las salidas).
  @IsOptional()
  @IsString()
  @MaxLength(60)
  supplier?: string;

  // Nombre de la feria o evento (agrupa lo que entro y lo que se gasto en esa feria).
  @IsOptional()
  @IsString()
  @MaxLength(60)
  event?: string;

  // YYYY-MM-DD (hoy si no viene).
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}
