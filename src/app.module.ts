import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { ScheduleModule } from "@nestjs/schedule";
import { AuthModule } from "./modules/auth/auth.module";
import { AgroModule } from "./modules/agro/agro.module";
import { AmrModule } from "./modules/amr/amr.module";
import { AlquilerModule } from "./modules/alquiler/alquiler.module";
import { CamisetasModule } from "./modules/camisetas/camisetas.module";
import { CarnetModule } from "./modules/carnet/carnet.module";
import { CamionesModule } from "./modules/camiones/camiones.module";
import { ClientesTacuaModule } from "./modules/clientes-tacua/clientes-tacua.module";
import { ConstruccionModule } from "./modules/construccion/construccion.module";
import { DeliveryModule } from "./modules/delivery/delivery.module";
import { DgiModule } from "./modules/dgi/dgi.module";
import { DistribuidoraModule } from "./modules/distribuidora/distribuidora.module";
import { EjemploModule } from "./modules/ejemplo/ejemplo.module";
import { CrujiModule } from "./modules/cruji/cruji.module";
import { EmeModule } from "./modules/eme/eme.module";
import { GpsModule } from "./modules/gps/gps.module";
import { GymModule } from "./modules/gym/gym.module";
import { GymBookingModule } from "./modules/gym-booking/gym-booking.module";
import { JokerModule } from "./modules/joker/joker.module";
import { JuezModule } from "./modules/juez/juez.module";
import { LogiclabModule } from "./modules/logiclab/logiclab.module";
import { MenuModule } from "./modules/menu/menu.module";
import { MovimientosModule } from "./modules/movimientos/movimientos.module";
import { OriolModule } from "./modules/oriol/oriol.module";
import { PeluqueriaModule } from "./modules/peluqueria/peluqueria.module";
import { PilotoVistaModule } from "./modules/piloto-vista/piloto-vista.module";
import { PilotoModule } from "./modules/piloto/piloto.module";
import { MauroModule } from "./modules/mauro/mauro.module";
import { GeneralCatalogModule } from "./modules/general-catalog/general-catalog.module";
import { MarketModule } from "./modules/market/market.module";
import { JoyasModule } from "./modules/joyas/joyas.module";
import { GabyModule } from "./modules/gaby/gaby.module";
import { SantiModule } from "./modules/santi/santi.module";
import { PlanillaModule } from "./modules/planilla/planilla.module";
import { TamboModule } from "./modules/tambo/tambo.module";
import { QqModule } from "./modules/qq/qq.module";
import { RopaModule } from "./modules/ropa/ropa.module";
import { RetosModule } from "./modules/retos/retos.module";
import { ScrumModule } from "./modules/scrum/scrum.module";
import { SaasAdminModule } from "./modules/saas-admin/saas-admin.module";
import { TallerModule } from "./modules/taller/taller.module";
import { WhatsappModule } from "./modules/whatsapp/whatsapp.module";
import { AuthzModule } from "./shared/authz/authz.module";
import { CloudinaryModule } from "./shared/cloudinary/cloudinary.module";
import { DatabaseModule } from "./shared/database/database.module";
import { HealthController } from "./shared/health/health.controller";
import { AuthRateLimitMiddleware } from "./shared/http/auth-rate-limit.middleware";
import { LoginFailureLimitMiddleware } from "./shared/http/login-failure-limit.middleware";
import { RequestLoggingMiddleware } from "./shared/http/request-logging.middleware";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    // DISABLE_CRONS=1 (19/12/2026): para levantar el backend en una PC de prueba contra la base real
    // SIN repetir los cierres diarios automaticos (Joker 5 am, Oriol 0 h). En Render nunca se define.
    ...(process.env.DISABLE_CRONS === "1" ? [] : [ScheduleModule.forRoot()]),
    AuthzModule,
    DatabaseModule,
    CloudinaryModule,
    AuthModule,
    SaasAdminModule,
    CamionesModule,
    ClientesTacuaModule,
    CamisetasModule,
    DeliveryModule,
    DgiModule,
    EjemploModule,
    EmeModule,
    CrujiModule,
    AgroModule,
    ScrumModule,
    GymModule,
    GymBookingModule,
    CarnetModule,
    JuezModule,
    PilotoModule,
    MauroModule,
    MarketModule,
    GeneralCatalogModule,
    JoyasModule,
    GabyModule,
    SantiModule,
    QqModule,
    RopaModule,
    JokerModule,
    OriolModule,
    PeluqueriaModule,
    ConstruccionModule,
    DistribuidoraModule,
    MovimientosModule,
    PilotoVistaModule,
    LogiclabModule,
    MenuModule,
    PlanillaModule,
    TamboModule,
    GpsModule,
    AlquilerModule,
    AmrModule,
    TallerModule,
    RetosModule,
    WhatsappModule
  ],
  controllers: [HealthController],
  providers: []
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggingMiddleware).forRoutes("*");
    consumer.apply(AuthRateLimitMiddleware).forRoutes("auth");
    // Freno de intentos FALLIDOS en cualquier .../login (ver el archivo: muy permisivo a proposito).
    consumer.apply(LoginFailureLimitMiddleware).forRoutes("*");
  }
}
