import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { CrujiController } from "./cruji.controller";
import { CrujiService } from "./cruji.service";
import { CrujiSyncService } from "./cruji-sync.service";
import { CrujiAuthGuard, CrujiAuthService } from "./cruji-auth.service";

@Module({
  imports: [DatabaseModule],
  controllers: [CrujiController],
  providers: [CrujiService, CrujiSyncService, CrujiAuthService, CrujiAuthGuard]
})
export class CrujiModule {}
