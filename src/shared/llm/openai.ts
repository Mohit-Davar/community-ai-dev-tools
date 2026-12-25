import type { LLMCallParams, LLMProvider } from "@src/shared/llm/types";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";

export class OpenAIProvider implements LLMProvider {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new OpenAI({ apiKey });
  }

  async call<T>({
    schema,
    schemaName,
    systemPrompt,
    userMessage,
  }: LLMCallParams<T>): Promise<T> {
    const response = await this.client.responses.parse({
      input: [
        { content: systemPrompt, role: "system" },
        { content: userMessage, role: "user" },
      ],
      model: this.model,
      text: { format: zodTextFormat(schema, schemaName) },
    });
    if (!response.output_parsed) {
      throw new Error("OpenAI returned an empty response.");
    }
    return response.output_parsed;
  }
}
