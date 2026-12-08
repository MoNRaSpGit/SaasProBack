import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { PilotoVistaController } from "./piloto-vista.controller";
import { PilotoVistaGuard, PilotoVistaService } from "./piloto-vista.service";

@Module({
  imports: [DatabaseModule],
  controllers: [PilotoVistaController],
  providers: [PilotoVistaService, PilotoVistaGuard]
})
export class PilotoVistaModule {}
