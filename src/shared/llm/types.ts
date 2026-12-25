import type { z } from "zod";

/** Everything a provider needs to make one structured request. */
export interface LLMCallParams<T> {
  schema: z.ZodType<T>;
  /** Short identifier for the response format, e.g. "reviews". */
  schemaName: string;
  systemPrompt: string;
  userMessage: string;
}

/** A model vendor that can answer with JSON matching a Zod schema. */
export interface LLMProvider {
  call<T>(params: LLMCallParams<T>): Promise<T>;
}
