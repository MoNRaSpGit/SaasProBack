import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from "@nestjs/common";
import { AmrService } from "./amr.service";
import { SendAmrMessageDto } from "./dto/amr.dto";

// AMR (01/01/2027): asistente que atiende clientes. Sin login: el codigo largo del link es la llave
// de cada espacio, y cada espacio ve solo lo suyo.
@Controller("amr/:code")
export class AmrController {
  constructor(private readonly service: AmrService) {}

  @Get("panel")
  panel(@Param("code") code: string, @Query("v") version?: string) {
    return this.service.panel(code, version ? Number(version) : undefined);
  }

  @Get("chats/:chat")
  conversation(@Param("code") code: string, @Param("chat", ParseUUIDPipe) chat: string) {
    return this.service.conversation(code, chat);
  }

  @HttpCode(HttpStatus.OK)
  @Post("messages")
  send(@Param("code") code: string, @Body() dto: SendAmrMessageDto) {
    return this.service.send(code, dto.chat, dto.text);
  }

  @HttpCode(HttpStatus.OK)
  @Post("reset")
  reset(@Param("code") code: string) {
    return this.service.reset(code);
  }
}
