import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { MarketAuthService } from "./market-auth.service";
import { MarketClientsService } from "./market-clients.service";
import { MarketEventsService } from "./market-events.service";
import { MarketPrintingService } from "./market-printing.service";
import { MarketShiftsService } from "./market-shifts.service";
import { MarketController } from "./market.controller";
import { MarketService } from "./market.service";

@Module({
  imports: [DatabaseModule],
  controllers: [MarketController],
  providers: [MarketAuthService, MarketService, MarketClientsService, MarketShiftsService, MarketEventsService, MarketPrintingService]
})
export class MarketModule {}
