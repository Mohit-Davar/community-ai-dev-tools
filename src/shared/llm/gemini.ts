import { GoogleGenAI } from "@google/genai";
import type { LLMCallParams, LLMProvider } from "@src/shared/llm/types";
import { z } from "zod";

export class GeminiProvider implements LLMProvider {
  private readonly client: GoogleGenAI;

  constructor(
    apiKey: string,
    private readonly model: string
  ) {
    this.client = new GoogleGenAI({ apiKey });
  }

  async call<T>({
    schema,
    systemPrompt,
    userMessage,
  }: LLMCallParams<T>): Promise<T> {
    const response = await this.client.models.generateContent({
      config: {
        responseJsonSchema: z.toJSONSchema(schema),
        responseMimeType: "application/json",
        systemInstruction: systemPrompt,
      },
      contents: userMessage,
      model: this.model,
    });
    if (!response.text) {
      throw new Error("Gemini returned an empty response.");
    }
    return schema.parse(JSON.parse(response.text));
  }
}
