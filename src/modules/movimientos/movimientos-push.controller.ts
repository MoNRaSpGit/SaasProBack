import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from "@nestjs/common";
import { Type } from "class-transformer";
import { IsObject, IsString, MaxLength, ValidateNested } from "class-validator";
import { MovimientosGuard } from "./movimientos-auth";
import { MovimientosPushService } from "./movimientos-push.service";

class PushKeysDto {
  @IsString()
  @MaxLength(200)
  p256dh!: string;

  @IsString()
  @MaxLength(100)
  auth!: string;
}

export class PushSubscribeDto {
  @IsString()
  @MaxLength(600)
  endpoint!: string;

  @IsObject()
  @ValidateNested()
  @Type(() => PushKeysDto)
  keys!: PushKeysDto;
}

export class PushEndpointDto {
  @IsString()
  @MaxLength(600)
  endpoint!: string;
}

@Controller("movimientos/push")
@UseGuards(MovimientosGuard)
export class MovimientosPushController {
  constructor(private readonly pushService: MovimientosPushService) {}

  @Get("status")
  async status() {
    const [publicKey, unseen] = await Promise.all([this.pushService.publicKey(), this.pushService.unseenCount()]);
    return { publicKey, unseen };
  }

  @HttpCode(HttpStatus.OK)
  @Post("subscribe")
  async subscribe(@Body() dto: PushSubscribeDto) {
    await this.pushService.subscribe(dto);
    return { ok: true };
  }

  @HttpCode(HttpStatus.OK)
  @Post("unsubscribe")
  async unsubscribe(@Body() dto: PushEndpointDto) {
    await this.pushService.unsubscribe(dto.endpoint);
    return { ok: true };
  }

  @HttpCode(HttpStatus.OK)
  @Post("test")
  async test() {
    return { devices: await this.pushService.sendTest(5) };
  }
}
