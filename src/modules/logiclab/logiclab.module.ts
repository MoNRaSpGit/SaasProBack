import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { MovimientosModule } from "../movimientos/movimientos.module";
import { LogiclabController } from "./logiclab.controller";
import { LogiclabVisitsService } from "./logiclab-visits.service";

@Module({
  imports: [DatabaseModule, MovimientosModule],
  controllers: [LogiclabController],
  providers: [LogiclabVisitsService]
})
export class LogiclabModule {}
