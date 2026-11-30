import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { MovimientosAuthController } from "./movimientos-auth.controller";
import { MovimientosAuthService, MovimientosGuard } from "./movimientos-auth";
import { MovimientosController } from "./movimientos.controller";
import { MovimientosService } from "./movimientos.service";

@Module({
  imports: [DatabaseModule],
  controllers: [MovimientosAuthController, MovimientosController],
  providers: [MovimientosService, MovimientosAuthService, MovimientosGuard]
})
export class MovimientosModule {}
