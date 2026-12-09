import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { MenuController } from "./menu.controller";
import { MenuEventsService } from "./menu-events.service";

@Module({
  imports: [DatabaseModule],
  controllers: [MenuController],
  providers: [MenuEventsService]
})
export class MenuModule {}
