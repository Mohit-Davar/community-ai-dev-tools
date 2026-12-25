import * as core from "@actions/core";
import { getLLMProvider } from "@src/shared/llm/provider";
import type { LLMCallParams } from "@src/shared/llm/types";

const MAX_ATTEMPTS = 3;
const INITIAL_RETRY_DELAY_MS = 1000;
/** Status codes that usually clear up on their own. */
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504, 529]);

function isRetryableError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "status" in error &&
    RETRYABLE_STATUS_CODES.has(error.status as number)
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sends a structured request to the configured LLM, retrying transient errors
 * with exponential backoff.
 *
 * @returns The response, already validated against `schema`.
 * @throws If the request fails for good or runs out of attempts.
 */
export async function callWithRetry<T>(params: LLMCallParams<T>): Promise<T> {
  const provider = getLLMProvider();
  for (let attempt = 1; ; attempt++) {
    try {
      return await provider.call(params);
    } catch (error) {
      if (!isRetryableError(error) || attempt === MAX_ATTEMPTS) {
        throw new Error(`LLM request failed after ${attempt} attempt(s).`, {
          cause: error,
        });
      }
      const delay = INITIAL_RETRY_DELAY_MS * 2 ** (attempt - 1);
      core.warning(
        `LLM request failed (attempt ${attempt}/${MAX_ATTEMPTS}). Retrying in ${delay}ms.`
      );
      await sleep(delay);
    }
  }
}
