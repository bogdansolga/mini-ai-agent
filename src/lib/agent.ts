import Anthropic from "@anthropic-ai/sdk";
import { TOOLS, dispatch } from "./tools/index";
import { loadPrompt } from "./prompts";
import { logger } from "./logger";

export type AgentEvent =
  | { type: "tool"; id: string; name: string; status: "start" | "ok" | "error"; summary: string; result?: string }
  | { type: "text"; text: string };

export class Agent {
  private client: Anthropic;
  private readonly model: string;
  private readonly maxTokens: number;
  private readonly maxIterations: number;
  private readonly systemPrompt: string;
  private history: Anthropic.Messages.MessageParam[];
  private readonly initialUserMessage: string | undefined;
  private readonly onEvent?: (e: AgentEvent) => void;

  constructor(opts: {
    apiKey: string;
    model: string;
    maxTokens?: number;
    maxIterations?: number;
    initialUserMessage?: string;
    history?: Anthropic.Messages.MessageParam[];
    onEvent?: (e: AgentEvent) => void;
    systemPromptOverride?: string;
  }) {
    this.client = new Anthropic({ apiKey: opts.apiKey });
    this.model = opts.model;
    this.maxTokens = opts.maxTokens ?? 4096;
    this.maxIterations = opts.maxIterations ?? 10;
    this.systemPrompt = opts.systemPromptOverride ?? loadPrompt("system");
    this.initialUserMessage = opts.initialUserMessage;
    this.onEvent = opts.onEvent;

    if (opts.history) {
      this.history = opts.history;
    } else {
      this.history = [];
      if (opts.initialUserMessage) {
        this.history.push(this.buildInitialMessage(opts.initialUserMessage));
      }
    }
  }

  private buildInitialMessage(text: string): Anthropic.Messages.MessageParam {
    return {
      role: "user",
      content: [
        {
          type: "text",
          text,
          cache_control: { type: "ephemeral" },
        },
      ],
    };
  }

  async chat(userInput: string, signal?: AbortSignal): Promise<string> {
    this.history.push({ role: "user", content: userInput });

    // FIX-8: snapshot length so we can roll back on error
    const snapshotLength = this.history.length - 1; // before the push above

    try {
      for (let i = 0; i < this.maxIterations; i++) {
        logger.debug(`API call (iteration ${i + 1}/${this.maxIterations}, history=${this.history.length} msgs)`);
        const createParams: Anthropic.MessageCreateParamsNonStreaming = {
          model: this.model,
          max_tokens: this.maxTokens,
          system: this.systemPrompt,
          tools: TOOLS,
          messages: this.history,
        };
        const response = await this.client.messages.create(createParams, { signal });
        logger.debug(`stop_reason=${response.stop_reason}  in=${response.usage.input_tokens}  out=${response.usage.output_tokens}`);

        this.history.push({ role: "assistant", content: response.content });

        if (response.stop_reason === "end_turn") {
          const text = this.extractText(response.content);
          this.onEvent?.({ type: "text", text });
          return text;
        }

        if (response.stop_reason === "tool_use") {
          const toolUses = response.content.filter(
            (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
          );
          const toolResults = await Promise.all(
            toolUses.map(async (tu) => {
              logger.info(`tool ${tu.name}(${JSON.stringify(tu.input)})`);
              this.onEvent?.({ type: "tool", id: tu.id, name: tu.name, status: "start", summary: JSON.stringify(tu.input) });
              try {
                const result = await dispatch(tu.name, tu.input);
                logger.debug(`tool ${tu.name} → ${result.length} chars`);
                this.onEvent?.({ type: "tool", id: tu.id, name: tu.name, status: "ok", summary: `${result.length} chars`, result });
                return {
                  type: "tool_result" as const,
                  tool_use_id: tu.id,
                  content: result,
                };
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                logger.warn(`tool ${tu.name} failed`, msg);
                this.onEvent?.({ type: "tool", id: tu.id, name: tu.name, status: "error", summary: String(err) });
                return {
                  type: "tool_result" as const,
                  tool_use_id: tu.id,
                  content: msg,
                  is_error: true,
                };
              }
            })
          );
          this.history.push({ role: "user", content: toolResults });
          continue;
        }

        logger.warn(`Unexpected stop_reason: ${response.stop_reason}`);
        return `[agent stopped: ${response.stop_reason}]`;
      }

      logger.warn("Hit max iterations cap");
      return "[agent stopped: max iterations reached]";
    } catch (err) {
      // FIX-8: roll back the user message (and any intermediate turns) on error
      this.history.length = snapshotLength;
      throw err;
    }
  }

  private extractText(content: Anthropic.Messages.ContentBlock[]): string {
    return content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n\n")
      .trim();
  }

  getHistory(): Anthropic.Messages.MessageParam[] {
    return this.history;
  }

  resetHistory(): void {
    this.history = [];
    if (this.initialUserMessage) {
      this.history.push(this.buildInitialMessage(this.initialUserMessage));
    }
  }
}
