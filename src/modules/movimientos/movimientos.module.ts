import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { MovimientosAuthController } from "./movimientos-auth.controller";
import { MovimientosAuthService, MovimientosGuard } from "./movimientos-auth";
import { MovimientosPushController } from "./movimientos-push.controller";
import { MovimientosPushService } from "./movimientos-push.service";
import { MovimientosController } from "./movimientos.controller";
import { MovimientosService } from "./movimientos.service";

@Module({
  imports: [DatabaseModule],
  controllers: [MovimientosAuthController, MovimientosPushController, MovimientosController],
  providers: [MovimientosService, MovimientosAuthService, MovimientosGuard, MovimientosPushService],
  exports: [MovimientosPushService]
})
export class MovimientosModule {}
