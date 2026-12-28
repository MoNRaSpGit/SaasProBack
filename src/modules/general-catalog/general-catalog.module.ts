import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { GeneralCatalogController } from "./general-catalog.controller";
import { GeneralCatalogService } from "./general-catalog.service";

@Module({
  imports: [DatabaseModule],
  controllers: [GeneralCatalogController],
  providers: [GeneralCatalogService],
  exports: [GeneralCatalogService]
})
export class GeneralCatalogModule {}
