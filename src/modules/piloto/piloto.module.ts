import { Module } from "@nestjs/common";
import { CloudinaryModule } from "../../shared/cloudinary/cloudinary.module";
import { DatabaseModule } from "../../shared/database/database.module";
import { PilotoDeviceController } from "./piloto-device.controller";
import { PilotoDeviceService } from "./piloto-device.service";
import { PilotoAuditService } from "./piloto-audit.service";
import { PilotoClientsService } from "./piloto-clients.service";
import { PilotoFondoService } from "./piloto-fondo.service";
import { PilotoController } from "./piloto.controller";
import { PilotoPriceEntriesService } from "./piloto-price-entries.service";
import { PilotoPrintingService } from "./piloto-printing.service";
import { PilotoService } from "./piloto.service";
import { PilotoTicketsService } from "./piloto-tickets.service";

@Module({
  imports: [DatabaseModule, CloudinaryModule],
  controllers: [PilotoController, PilotoDeviceController],
  providers: [PilotoService, PilotoAuditService, PilotoPrintingService, PilotoPriceEntriesService, PilotoClientsService, PilotoTicketsService, PilotoFondoService, PilotoDeviceService]
})
export class PilotoModule {}
