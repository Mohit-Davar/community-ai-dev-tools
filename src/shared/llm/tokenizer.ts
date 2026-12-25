import { getEncoding } from "js-tiktoken";

const encoding = getEncoding("o200k_base");

/**
 * Counts tokens to size diff chunks. Other vendors tokenise slightly
 * differently, but the chunk limit leaves plenty of headroom.
 */
export function countTokens(text: string): number {
  return encoding.encode(text, [], []).length;
}
