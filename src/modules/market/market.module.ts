import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { MarketAuthService } from "./market-auth.service";
import { MarketClientsService } from "./market-clients.service";
import { MarketEventsService } from "./market-events.service";
import { GeneralCatalogModule } from "../general-catalog/general-catalog.module";
import { MarketPrintingService } from "./market-printing.service";
import { MarketShiftsService } from "./market-shifts.service";
import { MarketPointsService } from "./market-points.service";
import { MarketController } from "./market.controller";
import { MarketService } from "./market.service";

@Module({
  imports: [DatabaseModule, GeneralCatalogModule],
  controllers: [MarketController],
  providers: [MarketAuthService, MarketService, MarketClientsService, MarketShiftsService, MarketEventsService, MarketPrintingService, MarketPointsService]
})
export class MarketModule {}
