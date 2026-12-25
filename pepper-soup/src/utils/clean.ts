/**
 * Removes internal references that must never reach readers: fact IDs, spreadsheet
 * row references and ticket keys. Applied to every block the writer and editor
 * produce, so these never cost a rewrite. Wording problems that need judgement
 * ("should", a mention of a spreadsheet) are not touched here; the write loop
 * sends them back to the model.
 */
const INTERNAL_REFS: RegExp[] = [
  // fact IDs: F-1a2b3c4d5e6f
  /\s*\(?\bF-[0-9a-f]{12}\b\)?/g,
  // "at row R133/R134", "in rows R2 through R14"
  /\s*\(?\b(?:(?:at|in|on|for|from|see)\s+)?rows?\s+(?:T\d+\.)?R\d+(?:\s*(?:\/|-|–|,|to|through|and)\s*(?:T\d+\.)?R?\d+)*\)?/gi,
  // "(R12)", "(T2.R5-R7)"
  /\s*\((?:T\d+\.)?R\d+(?:\s*[-–,/]\s*(?:T\d+\.)?R?\d+)*\)/g,
  // ticket keys: PS-123, "(PS-123)"
  /\s*\(?\bPS-\d+\b\)?/g,
];

export function cleanText(text: string): string {
  let out = text;
  for (const pattern of INTERNAL_REFS) out = out.replace(pattern, "");
  return out
    .replace(/\(\s*\)/g, "")
    .replace(/[ \t]+([.,;:])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** A code identifier left in user-page text ("minPaymentCriteriaMet") becomes plain words. */
export function plainIdentifiers(text: string): string {
  return text.replace(/\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g, (name) =>
    name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase()
  );
}
