import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import type { ChatCompletionCreateParamsNonStreaming } from "openai/resources/chat/completions";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

import type OpenAI from "openai";
import { anthropic, nvidiaClients } from "@/llm/client";
import { CLAUDE_MODEL, LLM_PROVIDER, NVIDIA_MODEL, NVIDIA_RPM } from "@/config/index";
import { recordUsage } from "@/llm/usage";
import { log } from "@/utils/log";

import type { PromptMessage } from "@/llm/prompts";

/** The response hit its token cap. Retrying the same input will not help. */
export class OutputTooLongError extends Error {}

/**
 * Sends all items in one call, so the model sees everything that belongs
 * together. Only when the answer does not fit is the list halved, as often as needed.
 */
export async function inOneCall<T, R>(
  items: T[],
  run: (part: T[]) => Promise<R[]>
): Promise<R[]> {
  try {
    return await run(items);
  } catch (error) {
    if (!(error instanceof OutputTooLongError) || items.length < 2) throw error;
    const mid = Math.ceil(items.length / 2);
    const [first, second] = await Promise.all([
      inOneCall(items.slice(0, mid), run),
      inOneCall(items.slice(mid), run),
    ]);
    return [...first, ...second];
  }
}

/**
 * Output cap per call. The Anthropic SDK refuses non-streaming requests that may
 * run past 10 minutes (~21,000 output tokens). NIM has no such limit, and its
 * thinking mode spends output tokens on reasoning, so it gets more room.
 */
const MAX_OUTPUT_TOKENS = LLM_PROVIDER === "nvidia" ? 32_000 : 20_000;

export type EffortLevel = "low" | "medium" | "high";

/** Attempts per call for failed, invalid or unusable answers. */
const CALL_ATTEMPTS = 3;
/** A request refused because the service is busy is sent again after a pause, up to this many times. */
const RATE_LIMIT_RETRIES = 20;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** NIM limits requests per minute per key, so each key's request starts are spaced evenly. */
const nextSlot = nvidiaClients.map(() => 0);
async function nextClient(): Promise<{ client: OpenAI; key: number }> {
  const gap = 60_000 / NVIDIA_RPM;
  const index = nextSlot.indexOf(Math.min(...nextSlot));
  const now = Date.now();
  const slot = Math.max(now, nextSlot[index]!);
  nextSlot[index] = slot + gap;
  if (slot > now) await sleep(slot - now);
  return { client: nvidiaClients[index]!, key: index + 1 };
}
const statusOf = (error: unknown) =>
  typeof error === "object" && error !== null && "status" in error ? error.status : null;
const isRateLimit = (error: unknown) => statusOf(error) === 429;
/** The service is busy (rate limit, NVIDIA's safety screen overloaded, or the connection dropped): the request was fine. */
/** A dropped or timed-out connection: the request never got an answer. */
const isConnectionError = (error: unknown) =>
  error instanceof Error &&
  (/Connection(Timeout)?Error/.test(error.constructor.name) ||
    /connection error|ECONNRESET|ETIMEDOUT|socket hang up|fetch failed/i.test(
      error.message
    ));
const isBusy = (error: unknown) =>
  [429, 502, 503, 504].includes(statusOf(error) as number) || isConnectionError(error);

/** How long to wait before sending a busy request again: the server's Retry-After, else a growing pause. */
function busyDelay(error: unknown, tries: number): number {
  const header =
    typeof error === "object" && error !== null && "headers" in error
      ? (error.headers as Record<string, string> | undefined)?.["retry-after"]
      : undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  return Math.min(1000 * 2 ** tries, 30_000) * (0.5 + Math.random() / 2);
}

type CallOptions<S extends z.ZodType> = {
  messages: PromptMessage[];
  schema: S;
  name: string;
  /** Starts with the stage name (Extract, Plan, Write, ...); usage is grouped by it. */
  label: string;
  maxTokens?: number;
  effort?: EffortLevel;
  /** Let the model reason before answering (NIM: thinking mode). For arithmetic. */
  reasoning?: boolean;
  /** 0 for answers that should come out the same every run (the outline's grouping). */
  temperature?: number;
  /** Returns a problem when a valid answer is still unusable (e.g. incomplete); the call is retried. */
  check?: (result: z.infer<S>) => string | null;
};

/**
 * Every LLM call in the pipeline goes through here, and this is the one place
 * that retries: a failed, invalid or (per `check`) unusable answer is asked
 * again up to CALL_ATTEMPTS times. An answer that hits the token cap is not
 * retried; the same input would hit it again, and callers split the input instead.
 */
export async function callStructured<S extends z.ZodType>(
  options: CallOptions<S>
): Promise<z.infer<S>> {
  let lastError: unknown;
  let attempt = 0;
  let rateLimited = 0;
  while (attempt < CALL_ATTEMPTS) {
    try {
      const result = await callOnce(options);
      const problem = options.check?.(result);
      if (!problem) return result;
      lastError = new Error(`${options.label}: ${problem}`);
    } catch (error) {
      if (error instanceof OutputTooLongError) throw error;
      lastError = error;
      // a busy service is waited out without using up an attempt
      if (isBusy(error) && rateLimited < RATE_LIMIT_RETRIES) {
        await sleep(busyDelay(error, rateLimited++));
        continue;
      }
    }
    attempt++;
    const reason = lastError instanceof Error ? lastError.message : String(lastError);
    log(`  ${options.label}: attempt ${attempt} failed (${reason.slice(0, 160)})`);
  }
  throw lastError;
}

async function callOnce<S extends z.ZodType>(
  options: CallOptions<S>
): Promise<z.infer<S>> {
  const { messages, schema, label, effort = "low" } = options;
  const maxTokens = Math.min(options.maxTokens ?? MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS);

  const tooLong = () =>
    new OutputTooLongError(`${label}: the response hit the ${maxTokens}-token limit.`);

  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  if (LLM_PROVIDER === "nvidia") {
    return callNvidia({
      messages,
      schema,
      name: options.name,
      label,
      maxTokens,
      reasoning: options.reasoning ?? false,
      temperature: options.temperature,
    });
  }

  let response;
  try {
    response = await anthropic.messages.parse({
      model: CLAUDE_MODEL,
      max_tokens: maxTokens,
      // the system prompt is identical across a stage, so it is cached; a prefix
      // under the model's minimum is simply not cached
      system: system
        ? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }]
        : undefined,
      messages: messages
        .filter((m) => m.role !== "system")
        .map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
      output_config: { format: zodOutputFormat(schema), effort },
    });
  } catch (error) {
    if (
      error instanceof Anthropic.BadRequestError &&
      error.message.includes("max_tokens")
    ) {
      throw tooLong();
    }
    throw error;
  }

  // a truncated response is still billed, so it is recorded before the check
  recordUsage(label, response.usage);

  if (response.stop_reason === "max_tokens") {
    throw tooLong();
  }

  const parsed = response.parsed_output;
  if (parsed == null) {
    throw new Error(`${label}: the model returned no structured output.`);
  }

  return parsed as z.infer<S>;
}

/** Open models wrap JSON in reasoning tags or code fences more often than Claude does. */
function extractJson(text: string): unknown {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/g, "")
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start === -1 || end <= start) throw new Error("no JSON object in the response");
    return JSON.parse(cleaned.slice(start, end + 1));
  }
}

/**
 * NIM path: the schema is enforced server-side through `response_format`, and the
 * reply is validated again with Zod because guided decoding does not cover every
 * schema feature. An invalid reply throws; callStructured asks again.
 */
async function callNvidia<S extends z.ZodType>(options: {
  messages: PromptMessage[];
  schema: S;
  name: string;
  label: string;
  maxTokens: number;
  reasoning: boolean;
  temperature?: number;
}): Promise<z.infer<S>> {
  const { messages, schema, name, label, maxTokens, reasoning } = options;
  const { $schema: _unused, ...jsonSchema } = z.toJSONSchema(schema, {
    target: "draft-7",
  }) as Record<string, unknown>;

  const chat: Array<{ role: "system" | "user"; content: string }> = messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));
  // some NIM chat templates reject two user turns in a row
  const instruction = `Reply with a single JSON object that matches this JSON Schema, and nothing else:\n${JSON.stringify(jsonSchema)}`;
  const last = chat[chat.length - 1];
  if (last?.role === "user") last.content += `\n\n${instruction}`;
  else chat.push({ role: "user", content: instruction });

  const request: ChatCompletionCreateParamsNonStreaming & {
    chat_template_kwargs: { enable_thinking: boolean };
  } = {
    model: NVIDIA_MODEL,
    max_tokens: maxTokens,
    temperature: options.temperature ?? 0.2,
    messages: chat,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: name.replace(/[^a-zA-Z0-9_-]/g, "_"),
        schema: jsonSchema,
      },
    },
    // Nemotron thinks by default; its hidden reasoning counts against max_tokens,
    // so it is on only for calls that ask for it (arithmetic in worked examples)
    chat_template_kwargs: { enable_thinking: reasoning },
  };
  const asked = Date.now();
  const { client, key } = await nextClient();
  const sent = Date.now();
  const response = await client.chat.completions
    .create(request)
    .catch((error: unknown) => {
      if (isRateLimit(error)) log(`  rate limited on key ${key}: ${label}`);
      throw error;
    });

  const usage = response.usage;
  recordUsage(
    label,
    {
      input_tokens: usage?.prompt_tokens ?? 0,
      output_tokens: usage?.completion_tokens ?? 0,
    },
    { waitMs: sent - asked, answerMs: Date.now() - sent }
  );

  const choice = response.choices[0];
  if (choice?.finish_reason === "length") {
    throw new OutputTooLongError(
      `${label}: the response hit the ${maxTokens}-token limit.`
    );
  }
  const result = schema.safeParse(extractJson(choice?.message?.content ?? ""));
  if (!result.success) {
    throw new Error(
      `${label}: reply did not match the schema: ${z.prettifyError(result.error)}`
    );
  }
  return result.data as z.infer<S>;
}
