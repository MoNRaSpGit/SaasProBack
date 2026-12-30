import { Module } from "@nestjs/common";
import { PeluqueriaAccountsService } from "./peluqueria-accounts.service";
import { PeluqueriaAuthService } from "./peluqueria-auth.service";
import { PeluqueriaController } from "./peluqueria.controller";
import { PeluqueriaService } from "./peluqueria.service";

@Module({
  controllers: [PeluqueriaController],
  providers: [PeluqueriaService, PeluqueriaAuthService, PeluqueriaAccountsService]
})
export class PeluqueriaModule {}
