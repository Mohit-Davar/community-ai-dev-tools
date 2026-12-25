import type { LLMCallParams, LLMProvider } from "@src/shared/llm/types";
import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

/** Groq speaks the OpenAI chat completions API, so the OpenAI SDK is reused. */
export class GroqProvider implements LLMProvider {
  private readonly client: OpenAI;

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new OpenAI({ apiKey, baseURL: GROQ_BASE_URL });
  }

  async call<T>({
    schema,
    schemaName,
    systemPrompt,
    userMessage,
  }: LLMCallParams<T>): Promise<T> {
    const completion = await this.client.chat.completions.parse({
      messages: [
        { content: systemPrompt, role: "system" },
        { content: userMessage, role: "user" },
      ],
      model: this.model,
      response_format: zodResponseFormat(schema, schemaName),
    });
    const parsed = completion.choices[0]?.message.parsed;
    if (!parsed) {
      throw new Error("Groq returned an empty response.");
    }
    return parsed;
  }
}
