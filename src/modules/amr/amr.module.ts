import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { AmrEngineService } from "./amr-engine.service";
import { AmrToolsService } from "./amr-tools.service";
import { AmrController } from "./amr.controller";
import { AmrService } from "./amr.service";

@Module({
  imports: [DatabaseModule],
  controllers: [AmrController],
  providers: [AmrService, AmrEngineService, AmrToolsService]
})
export class AmrModule {}
