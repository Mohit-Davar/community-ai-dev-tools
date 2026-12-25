import { LLM_PROVIDER } from "@/config/index";

/** usd per million tokens for haiku 5.5, prompts up to 100k tokens; update when CLAUDE_MODEL changes.
 * The NVIDIA NIM free tier is rate-limited, not billed, so its cost reads $0. */
const PRICE =
  LLM_PROVIDER === "nvidia"
    ? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
    : { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 };

interface Bucket {
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Time spent waiting for a rate-limit slot, and waiting for answers. */
  waitMs: number;
  answerMs: number;
}

const buckets = new Map<string, Bucket>();

/** usage is grouped by the first word of the label: Extract, Plan, Write, Review, Navigate */
export function recordUsage(
  label: string,
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
  },
  timing: { waitMs: number; answerMs: number } = { waitMs: 0, answerMs: 0 }
): void {
  const key = label.split(/\s/)[0] ?? "Other";
  const bucket = buckets.get(key) ?? {
    calls: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    waitMs: 0,
    answerMs: 0,
  };
  bucket.calls++;
  bucket.waitMs += timing.waitMs;
  bucket.answerMs += timing.answerMs;
  bucket.input += usage.input_tokens;
  bucket.output += usage.output_tokens;
  bucket.cacheRead += usage.cache_read_input_tokens ?? 0;
  bucket.cacheWrite += usage.cache_creation_input_tokens ?? 0;
  buckets.set(key, bucket);
}

const dollars = (b: Bucket) =>
  (b.input * PRICE.input +
    b.output * PRICE.output +
    b.cacheRead * PRICE.cacheRead +
    b.cacheWrite * PRICE.cacheWrite) /
  1e6;

/** one line per stage, most expensive first, then the total */
export function usageReport(): string {
  const rows = [...buckets.entries()].sort((a, b) => dollars(b[1]) - dollars(a[1]));
  const lines = rows.map(
    ([key, b]) =>
      `  ${key.padEnd(12)} ${String(b.calls).padStart(6)} calls  in ${(b.input / 1e6).toFixed(2)}M  out ${(b.output / 1e6).toFixed(2)}M  $${dollars(b).toFixed(2)}  slot wait ${Math.round(b.waitMs / 1000)}s  answer ${Math.round(b.answerMs / 1000)}s (avg ${Math.round(b.answerMs / 1000 / Math.max(b.calls, 1))}s)`
  );
  const total = rows.reduce((sum, [, b]) => sum + dollars(b), 0);
  return [
    ...lines,
    `  ${"Total".padEnd(12)} ${" ".repeat(6)}       $${total.toFixed(2)}`,
  ].join("\n");
}
