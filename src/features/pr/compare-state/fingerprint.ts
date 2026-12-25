/**
 * Normalises a code snippet for use in a fingerprint.
 * This involves trimming, collapsing whitespace, converting to lowercase, and truncating.
 * @param snippet - The raw code snippet.
 * @param maxLength - The maximum length of the normalised snippet.
 * @returns The normalised snippet.
 */
export function normaliseSnippet(snippet: string, maxLength = 120): string {
  return snippet.trim().replace(/\s+/g, " ").toLowerCase().slice(0, maxLength);
}

/**
 * Creates a fingerprint for an LLM-generated finding.
 * @param file - The file where the finding occurred.
 * @param lineContent - The content of the line with the finding.
 * @returns A stable fingerprint string.
 * @example `llm:src/auth.ts:db.query(\`select * from users\`)`
 */
export function fingerprintLLM(file: string, lineContent: string): string {
  return `llm:${file}:${normaliseSnippet(lineContent)}`;
}
