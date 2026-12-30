import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { GeneralCatalogController } from "./general-catalog.controller";
import { GeneralCatalogSyncService } from "./general-catalog-sync.service";
import { GeneralCatalogService } from "./general-catalog.service";

@Module({
  imports: [DatabaseModule],
  controllers: [GeneralCatalogController],
  providers: [GeneralCatalogService, GeneralCatalogSyncService],
  exports: [GeneralCatalogService]
})
export class GeneralCatalogModule {}
