import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../shared/database/database.module";
import { JoyasAccountsService } from "./joyas-accounts.service";
import { JoyasAuthService } from "./joyas-auth.service";
import { JoyasLedgerService } from "./joyas-ledger.service";
import { JoyasReportsService } from "./joyas-reports.service";
import { JoyasController } from "./joyas.controller";
import { JoyasService } from "./joyas.service";

@Module({
  imports: [DatabaseModule],
  controllers: [JoyasController],
  providers: [JoyasAuthService, JoyasService, JoyasReportsService, JoyasLedgerService, JoyasAccountsService]
})
export class JoyasModule {}
