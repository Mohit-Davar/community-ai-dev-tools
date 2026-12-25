import crypto from "crypto";

import type {
  Fact,
  SourceTable,
  SourceTableRow,
  SourceUnit,
  UnitSegment,
} from "@/types/index";

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function shortHash(value: string, length = 10): string {
  return sha256(value).slice(0, length);
}

/** Key under which the same claim worded with different case or punctuation compares equal. */
export function statementKey(statement: string): string {
  return statement
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Share of words two statements must have in common to make the same claim. */
export const SAME_CLAIM = 0.7;

/** Two statements make the same claim when they share almost all their words. */
export function sameClaim(a: string, b: string): boolean {
  const words = (text: string) => new Set(statementKey(text).split(" "));
  const x = words(a);
  const y = words(b);
  const shared = [...x].filter((word) => y.has(word)).length;
  return shared / (x.size + y.size - shared) >= SAME_CLAIM;
}

export function normaliseTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function toSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

const escapeCell = (value: string) => value.replace(/\|/g, "\\|").replace(/\n+/g, " ");

/**
 * Renders a table as Markdown. With `withRefs`, a leading "Row" column carries
 * each row's locator so the model can cite rows instead of paraphrasing them.
 */
export function renderTable(
  table: Pick<SourceTable, "headers" | "title">,
  rows: SourceTableRow[],
  withRefs: boolean
): string {
  // Published tables drop columns that are empty in every shown row. The
  // extractor's view keeps every column so cached spans stay valid.
  const keep = table.headers.map(
    (_, i) => withRefs || rows.some((row) => row.cells[i]?.trim())
  );
  const pick = (cells: string[]) => cells.filter((_, i) => keep[i]);
  // Spreadsheet placeholders such as "Column 9" carry no meaning for readers.
  const headers = withRefs
    ? ["Row", ...table.headers]
    : pick(table.headers).map((h) => (/^Column \d+$/.test(h) ? "" : h));
  const lines = [
    `| ${headers.map(escapeCell).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => {
      const cells = withRefs ? [row.ref, ...row.cells] : pick(row.cells);
      return `| ${cells.map(escapeCell).join(" | ")} |`;
    }),
  ];
  return (table.title ? `**${table.title}**\n\n` : "") + lines.join("\n");
}

export function renderSegments(segments: UnitSegment[], withRefs = true): string {
  return segments
    .map((segment) =>
      segment.kind === "text"
        ? segment.text.trim()
        : renderTable(segment.table, segment.table.rows, withRefs)
    )
    .filter(Boolean)
    .join("\n\n");
}

/** Row-backed examples, calculations and settings are shown as their source rows, never retyped. */
const TABLE_TYPES = new Set<Fact["type"]>(["example", "calculation", "configuration"]);

export function needsTable(fact: Fact): boolean {
  return fact.span.rowRefs.length > 0 && TABLE_TYPES.has(fact.type);
}

/** The exact text the extractor sees; fact spans are located against it. */
export function renderUnit(unit: SourceUnit): string {
  return `# ${unit.title}\n\n${renderSegments(unit.segments, true)}`;
}

/** Every row reference the model is shown: table rows, and sheet rows outside a table ("... (R34)"). */
export function unitRowRefs(unit: SourceUnit): string[] {
  return unit.segments.flatMap((segment) =>
    segment.kind === "table"
      ? segment.table.rows.map((row) => row.ref)
      : [...segment.text.matchAll(/\((R\d+)\)/g)].map((m) => m[1]!)
  );
}

export function rowsForRefs(
  unit: SourceUnit,
  refs: string[]
): Array<{ table: SourceTable; rows: SourceTableRow[] }> {
  const wanted = new Set(refs);
  return unit.segments.flatMap((segment) => {
    if (segment.kind !== "table") return [];
    const rows = segment.table.rows.filter((row) => wanted.has(row.ref));
    return rows.length ? [{ table: segment.table, rows }] : [];
  });
}

const CHAR_FOLDS: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "“": '"',
  "”": '"',
  "–": "-",
  "—": "-",
  " ": " ",
};

/**
 * Folds case, quotes, dashes, Markdown emphasis and whitespace, and keeps a
 * map from each folded character back to its original offset.
 */
function fold(text: string): { folded: string; offsets: number[] } {
  let folded = "";
  const offsets: number[] = [];
  let lastWasSpace = true;

  for (let i = 0; i < text.length; i++) {
    let ch = text[i]!;
    ch = CHAR_FOLDS[ch] ?? ch;
    if (ch === "*" || ch === "_" || ch === "`" || ch === "\\") continue;
    if (/\s|\|/.test(ch)) {
      if (lastWasSpace) continue;
      ch = " ";
      lastWasSpace = true;
    } else {
      lastWasSpace = false;
    }
    folded += ch.toLowerCase();
    offsets.push(i);
  }
  return { folded: folded.trimEnd(), offsets };
}

/** Locates a model-supplied quote in the source text, tolerating formatting noise. */
export function locateQuote(
  source: string,
  rawQuote: string
): { start: number; end: number; text: string } | null {
  // the prompt shows the source XML-escaped, so models copy entities like &quot;
  const quote = rawQuote
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    // some models write a line break as the two characters backslash and n
    .replace(/\\n/g, "\n");
  const whole = locateExact(source, quote);
  if (whole) return whole;

  // Models often join a list item with one of its sub-items ("Cannot be: - Modified")
  // or flatten a list onto one line, skipping the items in between. That is still
  // real evidence when every word of the quote appears in the source in order,
  // close together. A quote of one or two words is not evidence.
  const words = (text: string) =>
    [...fold(text).folded.matchAll(/[\p{L}\p{N}%]+(?:[.,/][\p{L}\p{N}%]+)*/gu)].map(
      (m) => m[0]
    );
  const needle = words(quote).filter((w) => !/^[-*+]$/.test(w));
  if (needle.length < 3) return null;
  const { folded, offsets } = fold(source);
  const tokens = [...folded.matchAll(/[\p{L}\p{N}%]+(?:[.,/][\p{L}\p{N}%]+)*/gu)].map(
    (m) => ({
      word: m[0],
      start: m.index!,
      end: m.index! + m[0].length,
    })
  );
  const window = folded.length && Math.max(400, quote.length * 4);
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.word !== needle[0]) continue;
    let k = 1;
    let j = i + 1;
    for (; j < tokens.length && k < needle.length; j++) {
      if (tokens[j]!.start - tokens[i]!.start > window) break;
      if (tokens[j]!.word === needle[k]) k++;
    }
    if (k === needle.length) {
      const start = offsets[tokens[i]!.start]!;
      const end = offsets[tokens[j - 1]!.end - 1]! + 1;
      return { start, end, text: source.slice(start, end) };
    }
  }
  return null;
}

function locateExact(
  source: string,
  quote: string,
  minLength = 8
): { start: number; end: number; text: string } | null {
  // Models often add or drop sentence punctuation at the edges of a quote.
  const needle = fold(quote)
    .folded.trim()
    .replace(/^[\s.,;:!?"'()\-]+|[\s.,;:!?"'()\-]+$/g, "");
  if (needle.length < minLength) return null;

  const { folded, offsets } = fold(source);
  const index = folded.indexOf(needle);
  if (index < 0) return null;

  const start = offsets[index]!;
  const end = offsets[index + needle.length - 1]! + 1;
  return { start, end, text: source.slice(start, end) };
}
