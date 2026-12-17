import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { MauroClientsService } from "./mauro-clients.service";
import { MauroController } from "./mauro.controller";
import { MauroPrintingService } from "./mauro-printing.service";
import { MauroService } from "./mauro.service";

@Module({
  imports: [DatabaseModule],
  controllers: [MauroController],
  providers: [MauroService, MauroClientsService, MauroPrintingService]
})
export class MauroModule {}
