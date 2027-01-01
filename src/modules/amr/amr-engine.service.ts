import Anthropic from "@anthropic-ai/sdk";
import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { amrPrompt } from "./amr.prompt";
import { AMR_TOOLS, AmrToolsService } from "./amr-tools.service";
import { AmrRuleError, montevideoNow } from "./amr.rules";
import { AmrSpace } from "./amr.types";

export type AmrHistory = Anthropic.Beta.Messages.BetaMessageParam[];
const MAX_STEPS = 8;
const FALLBACK_REPLY = "Perdoná, no te pude responder eso. ¿Me lo decís de otra forma?";

// El "cerebro": conversa con la API de Claude y corre las herramientas que pida.
// Se usa el ciclo a mano (y no el tool runner) para guardar el historial completo tal cual:
// solo se agrega al final, nunca se edita, que es lo que exige la API con estos modelos.
@Injectable()
export class AmrEngineService {
  private readonly logger = new Logger(AmrEngineService.name);
  private client: Anthropic | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly tools: AmrToolsService
  ) {}

  private getClient() {
    const apiKey = this.config.get<string>("ANTHROPIC_API_KEY");
    if (!apiKey) throw new ServiceUnavailableException("El asistente todavía no está activado.");
    this.client ??= new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 });
    return this.client;
  }

  assertReady() {
    this.getClient();
  }

  // save se llama cuando el historial quedo en un punto valido: asi, si se corta a mitad de camino
  // despues de guardar un pedido, el asistente se acuerda y no lo carga dos veces.
  async reply(space: AmrSpace, chatId: string, history: AmrHistory, text: string, save: (history: AmrHistory) => Promise<void>) {
    const client = this.getClient();
    const now = montevideoNow();
    const messages: AmrHistory = [...history, { role: "user", content: `[${now.day} ${now.date}, ${now.time}]\n${text}` }];

    for (let step = 0; step < MAX_STEPS; step += 1) {
      const response = await client.beta.messages.create({
        model: this.config.get<string>("AMR_MODEL") || "claude-opus-5-6",
        max_tokens: 8000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        cache_control: { type: "ephemeral" },
        output_config: { effort: "low" },
        system: amrPrompt(space.business.name),
        tools: AMR_TOOLS,
        messages
      });
      const usage = response.usage;
      this.logger.log(`AMR espacio ${space.id}: entrada ${usage.input_tokens} cache ${usage.cache_read_input_tokens ?? 0}/${usage.cache_creation_input_tokens ?? 0} salida ${usage.output_tokens} (${response.stop_reason})`);

      if (response.stop_reason === "tool_use") {
        messages.push({ role: "assistant", content: response.content });
        const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
        for (const block of response.content) {
          if (block.type !== "tool_use") continue;
          results.push({ type: "tool_result", tool_use_id: block.id, ...(await this.runTool(block.name, block.input, space, chatId)) });
        }
        messages.push({ role: "user", content: results });
        await save(messages);
        continue;
      }

      const answer = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("\n")
        .trim();
      if (response.stop_reason !== "end_turn" || !answer) {
        this.logger.warn(`AMR sin respuesta usable (${response.stop_reason})`);
        return FALLBACK_REPLY;
      }
      messages.push({ role: "assistant", content: response.content });
      await save(messages);
      return answer;
    }
    this.logger.warn("AMR: demasiados pasos en una respuesta");
    return FALLBACK_REPLY;
  }

  private async runTool(name: string, input: unknown, space: AmrSpace, chatId: string) {
    try {
      return { content: JSON.stringify(await this.tools.run(name, input, space, chatId)) };
    } catch (error) {
      if (error instanceof AmrRuleError) return { content: error.message, is_error: true };
      this.logger.error(`AMR herramienta ${name}: ${(error as Error).message}`);
      return { content: "Hubo un problema técnico, no se guardó nada. Pedí disculpas y ofrecé probar de nuevo.", is_error: true };
    }
  }
}
