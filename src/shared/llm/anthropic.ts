import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { LLMCallParams, LLMProvider } from "@src/shared/llm/types";

const MAX_OUTPUT_TOKENS = 16_000;

export class AnthropicProvider implements LLMProvider {
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async call<T>({
    schema,
    systemPrompt,
    userMessage,
  }: LLMCallParams<T>): Promise<T> {
    const response = await this.client.messages.parse({
      max_tokens: MAX_OUTPUT_TOKENS,
      messages: [{ content: userMessage, role: "user" }],
      model: this.model,
      output_config: { format: zodOutputFormat(schema) },
      system: systemPrompt,
    });
    if (!response.parsed_output) {
      throw new Error(
        `Anthropic returned no usable output (stop reason: ${response.stop_reason}).`
      );
    }
    return response.parsed_output;
  }
}
