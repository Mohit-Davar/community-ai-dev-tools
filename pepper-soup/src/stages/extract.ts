import path from "path";
import fs from "fs/promises";
import { existsSync } from "fs";

import { callStructured, OutputTooLongError } from "@/llm/structured";
import { recordProblem } from "@/utils/problems";
import { extractionSchema } from "@/llm/schemas";
import { extractionMessages } from "@/llm/prompts";
import { extractCacheDir } from "@/config/index";
import { ensureDir, readJson, writeJson } from "@/utils/files";
import pLimit from "p-limit";
import { locateQuote, renderUnit, shortHash, unitRowRefs } from "@/utils/units";

import type { Fact, SourceUnit, UnitSegment } from "@/types/index";

/** Bump when the extraction prompt or schema changes to invalidate the cache. */
const EXTRACT_PROMPT_VERSION = 8;
/** Webinar units have their own prompt rules, so changing them leaves other units cached. */
const SLIDE_PROMPT_VERSION = 1;
/** Transcripts are read for what changed; their rules differ from the slides'. */
const TRANSCRIPT_PROMPT_VERSION = 4;
const promptVersion = (unit: SourceUnit) =>
  unit.kind === "slide"
    ? SLIDE_PROMPT_VERSION
    : unit.kind === "transcript"
      ? TRANSCRIPT_PROMPT_VERSION
      : EXTRACT_PROMPT_VERSION;
/** NIM allows about 40 requests a minute; extraction calls take tens of seconds each. */
const EXTRACTION_CONCURRENCY = 16;
/** Small units are packed into one call up to these limits; most units are short tickets. */
const BATCH_MAX_CHARS = 16_000;
const BATCH_MAX_UNITS = 15;
/** How many times an oversized unit may be halved before extraction gives up. */
const MAX_SPLIT_DEPTH = 3;
/**
 * Table rows the extractor sees, per table and per unit. Sheets are mostly
 * repeated calculation rows; a sample shows the columns and examples, and
 * Render shows cited rows straight from the source, so the rest needs no LLM.
 */
const SAMPLE_ROWS_PER_TABLE = 10;
const SAMPLE_ROWS_PER_UNIT = 30;
/** The note sampleUnit adds to a cut table; it is not in the source, so it can never be evidence. */
const SAMPLE_NOTE = /\(first \d+ of \d+ rows\)/;
/** A model's way of saying a unit has no facts, written as if it were one. */
const NO_FACTS = /^no (?:product )?facts/i;

/** Units this long that get no facts from a batch are re-extracted alone. */
const SOLO_RECHECK_MIN_CHARS = 600;

/** The unit as the extractor sees it: tables cut to a row sample. */
function sampleUnit(unit: SourceUnit): SourceUnit {
  let budget = SAMPLE_ROWS_PER_UNIT;
  return {
    ...unit,
    segments: unit.segments.flatMap((segment): UnitSegment[] => {
      if (segment.kind !== "table") return [segment];
      const { rows } = segment.table;
      const kept = rows.slice(0, Math.min(SAMPLE_ROWS_PER_TABLE, Math.max(budget, 0)));
      budget -= kept.length;
      if (!kept.length) return [];
      if (kept.length === rows.length) return [segment];
      const note = `(first ${kept.length} of ${rows.length} rows)`;
      return [
        {
          kind: "table" as const,
          table: {
            ...segment.table,
            title: segment.table.title ? `${segment.table.title} ${note}` : note,
            rows: kept,
          },
        },
      ];
    }),
  };
}

/**
 * The cache keeps the model's raw output, not validated facts, so validation
 * fixes apply to cached units without new LLM calls.
 */
interface ExtractCacheEntry {
  unitId: string;
  unitHash: string;
  promptVersion: number;
  /** True when the unit was extracted on its own, not in a batch. */
  solo?: boolean;
  raw: RawFact[];
}

interface Validated {
  facts: Fact[];
  rejected: Array<{ statement: string; reason: string }>;
}

export interface ExtractResult {
  facts: Fact[];
  rejectedCount: number;
  extractedUnits: number;
  cachedUnits: number;
}

type RawFact = {
  unitId?: string;
  type: Fact["type"];
  statement: string;
  quote: string | null;
  rowRefs: string[];
  status: Fact["status"];
};

/**
 * A quote is built from the lines the model cites, which need not be next to
 * each other; it is evidence when every one of its lines is in the unit. The
 * span is the first line.
 */
function locateLines(unitText: string, quote: string) {
  const lines = quote
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;
  // a short line ("Cr", "112603") is too short for the matcher but is still copied from the unit
  const found = lines.map((line) => {
    const located = locateQuote(unitText, line);
    if (located) return located;
    const start = unitText.indexOf(line);
    return start < 0 ? null : { start, end: start + line.length, text: line };
  });
  return found.every(Boolean) ? found[0]! : null;
}

/** Keeps only facts whose span can be located in the unit; everything else is rejected. */
function validateFacts(unit: SourceUnit, unitText: string, raw: RawFact[]): Validated {
  const validRefs = new Set(unitRowRefs(unit));
  const facts: Fact[] = [];
  const rejected: Validated["rejected"] = [];
  const seen = new Set<string>();

  for (const candidate of raw) {
    const statement = candidate.statement.trim();
    if (!statement || NO_FACTS.test(statement)) continue;

    // Models sometimes write the row reference into the statement ("4% (R42)")
    // instead of rowRefs; those still mark the fact as row-backed.
    const written = statement.match(/\b(?:T\d+\.)?R\d+\b/g) ?? [];
    const rowRefs = [...new Set([...candidate.rowRefs, ...written])].filter((ref) =>
      validRefs.has(ref)
    );
    const quote = candidate.quote
      ?.split("\n")
      .filter((line) => !SAMPLE_NOTE.test(line))
      .join("\n")
      .trim();
    const located = quote
      ? (locateQuote(unitText, quote) ?? locateLines(unitText, quote))
      : null;

    if (!located && rowRefs.length === 0) {
      rejected.push({
        statement,
        reason: candidate.quote
          ? "quote not found in the source unit"
          : "no quote or valid row reference",
      });
      continue;
    }

    const id = `F-${shortHash(`${unit.id}\0${statement}`, 12)}`;
    if (seen.has(id)) continue;
    seen.add(id);

    facts.push({
      id,
      unitId: unit.id,
      type: candidate.type,
      statement,
      status: candidate.status,
      span: {
        quote: located?.text ?? null,
        start: located?.start ?? null,
        end: located?.end ?? null,
        rowRefs,
      },
    });
  }

  return { facts, rejected };
}

/** Splits a unit's content in two for a retry after an output overflow. */
function halve(unit: SourceUnit): [SourceUnit, SourceUnit] | null {
  const { segments } = unit;
  if (segments.length > 1) {
    const mid = Math.ceil(segments.length / 2);
    return [
      { ...unit, segments: segments.slice(0, mid) },
      { ...unit, segments: segments.slice(mid) },
    ];
  }
  const only = segments[0];
  if (only?.kind === "table" && only.table.rows.length > 1) {
    const mid = Math.ceil(only.table.rows.length / 2);
    const part = (rows: typeof only.table.rows): SourceUnit => ({
      ...unit,
      segments: [{ kind: "table", table: { ...only.table, rows } }],
    });
    return [part(only.table.rows.slice(0, mid)), part(only.table.rows.slice(mid))];
  }
  if (only?.kind === "text" && only.text.length > 2_000) {
    const cut = only.text.indexOf("\n\n", Math.floor(only.text.length / 2));
    const at = cut > 0 ? cut : Math.floor(only.text.length / 2);
    return [
      { ...unit, segments: [{ kind: "text", text: only.text.slice(0, at) }] },
      { ...unit, segments: [{ kind: "text", text: only.text.slice(at) }] },
    ];
  }
  return null;
}

/** Packs units into batches by size; a unit over the limit gets a batch of its own. */
function packBatches(units: SourceUnit[]): SourceUnit[][] {
  const batches: SourceUnit[][] = [];
  let current: SourceUnit[] = [];
  let size = 0;
  for (const unit of units) {
    const length = renderUnit(sampleUnit(unit)).length;
    if (
      current.length &&
      (size + length > BATCH_MAX_CHARS || current.length >= BATCH_MAX_UNITS)
    ) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(unit);
    size += length;
  }
  if (current.length) batches.push(current);
  return batches;
}

/**
 * Extracts a batch of units in one call and returns raw facts per unit. When
 * the answer overflows the output limit, a batch is split in two; a single
 * unit is halved and each half extracted. Spans are validated later against
 * the full unit text, so quotes and row references stay valid.
 */
async function extractBatch(
  projectName: string,
  batch: SourceUnit[],
  depth = 0
): Promise<Map<string, RawFact[]>> {
  try {
    // Every line the model sees is numbered across the whole batch (L1, L2, ...),
    // so it cites evidence by number instead of retyping it, and each number
    // belongs to exactly one unit.
    const lineText = new Map<string, { unitId: string; text: string }>();
    let counter = 0;
    const numbered = batch.map((unit) => ({
      id: unit.id,
      text: renderUnit(sampleUnit(unit))
        .split("\n")
        .map((line) => {
          if (!line.trim() || SAMPLE_NOTE.test(line)) return line;
          const id = `L${++counter}`;
          lineText.set(id, { unitId: unit.id, text: line });
          return `${id}| ${line}`;
        })
        .join("\n"),
    }));

    const result = await callStructured({
      messages: extractionMessages(projectName, numbered, batch[0]!.kind),
      schema: extractionSchema(
        batch.map((unit) => unit.id),
        batch.length === 1 ? unitRowRefs(sampleUnit(batch[0]!)) : [],
        [...lineText.keys()]
      ),
      name: "fact_records",
      label: `Extract ${batch[0]!.id}${batch.length > 1 ? ` +${batch.length - 1}` : ""}${depth ? ` (split ${depth})` : ""}`,
      effort: "low",
    });

    // The cited lines become the fact's evidence, copied from the source in code.
    // A fact belongs to the unit its lines come from, whatever unit it was labelled with.
    const byUnit = new Map<string, RawFact[]>(batch.map((unit) => [unit.id, []]));
    for (const fact of result.facts) {
      const lines = fact.lines.map((id) => lineText.get(id)).filter((line) => !!line);
      const labelled = byUnit.has(fact.unitId ?? "") ? fact.unitId! : batch[0]!.id;
      const home = lines[0]?.unitId ?? labelled;
      const quote = lines
        .filter((line) => line!.unitId === home)
        .map((line) => line!.text)
        .join("\n");
      byUnit.get(home)!.push({
        unitId: home,
        type: fact.type,
        statement: fact.statement,
        quote: quote || null,
        rowRefs: fact.rowRefs,
        status: fact.status,
      });
    }
    return byUnit;
  } catch (error) {
    if (!(error instanceof OutputTooLongError)) throw error;

    if (batch.length > 1) {
      const mid = Math.ceil(batch.length / 2);
      const parts = await Promise.all([
        extractBatch(projectName, batch.slice(0, mid), depth),
        extractBatch(projectName, batch.slice(mid), depth),
      ]);
      return new Map(parts.flatMap((part) => [...part]));
    }

    const unit = batch[0]!;
    // the model saw the sample, not the full unit; halving the full unit would
    // re-sample the same first rows and overflow again
    const halves = depth < MAX_SPLIT_DEPTH ? halve(sampleUnit(unit)) : null;
    if (!halves) throw error;
    const parts = await Promise.all(
      halves.map((half) => extractBatch(projectName, [half], depth + 1))
    );
    return new Map([[unit.id, parts.flatMap((part) => part.get(unit.id) ?? [])]]);
  }
}

/**
 * Extracts schema-validated fact records once per source unit, cached by the
 * unit's content hash. Removing a unit removes its cache entry.
 */
export async function extractFacts(
  featureId: string,
  projectName: string,
  units: SourceUnit[],
  onProgress?: (message: string) => void
): Promise<ExtractResult> {
  const cacheDir = extractCacheDir(featureId);
  await ensureDir(cacheDir);
  const cachePath = (unit: SourceUnit) =>
    path.join(cacheDir, `${shortHash(unit.id, 16)}.json`);

  const failures: string[] = [];
  const results = new Map<string, Validated>();

  // A unit that got no valid facts from a batched call is re-checked alone once.
  const needsSoloCheck = (
    unit: SourceUnit,
    validated: Validated,
    solo: boolean | undefined
  ) =>
    !solo &&
    validated.facts.length === 0 &&
    renderUnit(unit).length >= SOLO_RECHECK_MIN_CHARS;

  // Cached units are reused; only the rest are sent to the model.
  const pending: SourceUnit[] = [];
  const recheck: SourceUnit[] = [];
  for (const unit of units) {
    const file = cachePath(unit);
    if (existsSync(file)) {
      const cached = await readJson<Partial<ExtractCacheEntry>>(file);
      if (
        cached.unitId === unit.id &&
        cached.unitHash === unit.hash &&
        cached.promptVersion === promptVersion(unit) &&
        Array.isArray(cached.raw)
      ) {
        const validated = validateFacts(unit, renderUnit(unit), cached.raw);
        if (needsSoloCheck(unit, validated, cached.solo)) recheck.push(unit);
        else results.set(unit.id, validated);
        continue;
      }
    }
    pending.push(unit);
  }
  const cachedUnits = results.size;

  // A batch holds one kind of unit, so webinar rules never reach other units.
  const batches = [
    ...packBatches(
      pending.filter((unit) => unit.kind !== "slide" && unit.kind !== "transcript")
    ),
    ...packBatches(pending.filter((unit) => unit.kind === "slide")),
    ...packBatches(pending.filter((unit) => unit.kind === "transcript")),
    ...recheck.map((unit) => [unit]),
  ];
  onProgress?.(
    `${cachedUnits} cached; ${batches.length} batches to process (${pending.length} new, ${recheck.length} rechecks).`
  );

  const save = async (unit: SourceUnit, raw: RawFact[], solo: boolean) => {
    const entry: ExtractCacheEntry = {
      unitId: unit.id,
      unitHash: unit.hash,
      promptVersion: promptVersion(unit),
      solo,
      raw,
    };
    await writeJson(cachePath(unit), entry);
    const validated = validateFacts(unit, renderUnit(unit), raw);
    results.set(unit.id, validated);
    return validated;
  };

  const pool = pLimit(EXTRACTION_CONCURRENCY);
  let extractedUnits = 0;
  let completedBatches = 0;
  await Promise.all(
    batches.map((batch, index) =>
      pool(async () => {
        const label = `${batch[0]!.title}${batch.length > 1 ? ` + ${batch.length - 1} units` : ""}`;
        onProgress?.(`Extracting batch ${index + 1}/${batches.length}: ${label}`);
        try {
          // a batch that fails after callStructured's retries is retried unit by unit
          const rawByUnit = await extractBatch(projectName, batch).catch(
            async (error) => {
              if (batch.length === 1) throw error;
              onProgress?.(
                `Retrying ${batch.length} units of a failed batch one by one (${error instanceof Error ? error.message.slice(0, 160) : error})`
              );
              const parts = await Promise.all(
                batch.map((unit) => extractBatch(projectName, [unit]))
              );
              return new Map(parts.flatMap((part) => [...part]));
            }
          );
          const solo = batch.length === 1;
          const missed: SourceUnit[] = [];
          for (const unit of batch) {
            const validated = await save(unit, rawByUnit.get(unit.id) ?? [], solo);
            if (needsSoloCheck(unit, validated, solo)) missed.push(unit);
          }
          // In a batch the model sometimes skips a unit or mislabels its facts.
          for (const unit of missed) {
            onProgress?.(`Rechecking ${unit.title} on its own`);
            const raw = (await extractBatch(projectName, [unit])).get(unit.id) ?? [];
            await save(unit, raw, true);
          }
          extractedUnits += batch.length;
        } catch (error) {
          failures.push(
            `${batch.map((unit) => unit.id).join(", ")}: ${error instanceof Error ? error.message : error}`
          );
        } finally {
          completedBatches++;
          onProgress?.(
            `Finished ${completedBatches}/${batches.length}: batch ${index + 1} (${label})`
          );
        }
      })
    )
  );
  const entries = units.map((unit) => results.get(unit.id) ?? null);

  // Drop cache entries for units that no longer exist.
  const live = new Set(units.map((unit) => path.basename(cachePath(unit))));
  for (const file of await fs.readdir(cacheDir)) {
    if (file.endsWith(".json") && !live.has(file)) {
      await fs.rm(path.join(cacheDir, file));
    }
  }

  // a failed unit costs its facts, not the run; re-running retries it
  for (const failure of failures) {
    recordProblem("Extract", failure);
    onProgress?.(`Skipped after failure: ${failure.slice(0, 200)}`);
  }

  const valid = entries.filter((entry): entry is Validated => entry !== null);
  await writeJson(
    path.join(cacheDir, "..", "rejected-facts.json"),
    entries.flatMap((entry, i) =>
      (entry?.rejected ?? []).map((r) => ({ unit: units[i]!.id, ...r }))
    )
  );
  return {
    facts: valid.flatMap((entry) => entry.facts),
    rejectedCount: valid.reduce((sum, entry) => sum + entry.rejected.length, 0),
    extractedUnits,
    cachedUnits,
  };
}
