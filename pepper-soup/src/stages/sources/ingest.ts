import { existsSync } from "fs";
import fs from "fs/promises";
import path from "path";
import { TABLE_MARKER, parseConfluenceHtml } from "@/sources/confluence";
import { parseExcelFile } from "@/sources/excel";
import { readSlides, readTranscripts } from "@/sources/webinar";
import { readJson } from "@/utils/files";
import {
  normaliseTitle,
  renderSegments,
  renderUnit,
  sha256,
  shortHash,
  toSlug,
} from "@/utils/units";
import type {
  EpicRecord,
  FeatureNode,
  SourceTable,
  SourceUnit,
  SupersededRule,
  UnitSegment,
} from "@/types/index";

const MAX_UNIT_CHARS = 24_000;
const MAX_UNIT_ROWS = 120;
/**
 * Rows kept per sheet. 90% of the Pepper Soup sheets are under this; the rest are
 * long day-by-day accrual dumps. Omitted rows are recorded on the unit, not hidden.
 */
const MAX_SHEET_ROWS = 200;

export interface IngestResult {
  epics: EpicRecord[];
  units: SourceUnit[];
  omittedRows: number;
  /** Units left out by superseded-sources.json. */
  superseded: number;
}

function supersededBy(unit: SourceUnit, rules: SupersededRule[]): SupersededRule | null {
  const test = (pattern: string | undefined, values: Array<string | undefined>) =>
    pattern === undefined ||
    values.some((value) => value !== undefined && new RegExp(pattern, "i").test(value));
  return (
    rules.find(
      (rule) =>
        test(rule.file, [unit.origin.file]) &&
        test(rule.sheet, [unit.origin.sheet]) &&
        test(rule.heading, unit.origin.headings ?? []) &&
        test(rule.title, [unit.title])
    ) ?? null
  );
}

/**
 * Uses the Jira key when features.json carries one. Otherwise derives the ID
 * from the title path, so it survives reordering and stays stable as long as
 * titles do. Duplicate titles under the same parent get a numeric suffix.
 */
function makeIdFactory() {
  const seen = new Map<string, number>();
  return (prefix: string, node: FeatureNode, scope: string): string => {
    if (node.key?.trim()) return node.key.trim();
    const base = `${prefix}-${shortHash(`${scope}\0${normaliseTitle(node.title)}`)}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  };
}

function resolveAttachmentPath(attachmentsRoot: string, relPath: string): string | null {
  const candidates = [
    path.resolve(attachmentsRoot, relPath),
    path.resolve(attachmentsRoot, "..", relPath),
    path.resolve(attachmentsRoot, relPath.replace(/^attachments[\\/]/, "")),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function finaliseUnit(unit: Omit<SourceUnit, "hash">): SourceUnit {
  const withHash = { ...unit, hash: "" };
  withHash.hash = sha256(renderUnit(withHash));
  return withHash;
}

function segmentSize(segment: UnitSegment): number {
  return renderSegments([segment]).length;
}

function segmentRows(segment: UnitSegment): number {
  return segment.kind === "table" ? segment.table.rows.length : 0;
}

/** Breaks large tables and long text into pieces that each fit one extraction call. */
function explodeSegments(segments: UnitSegment[]): UnitSegment[] {
  return segments.flatMap((segment): UnitSegment[] => {
    if (segment.kind === "table") {
      const { table } = segment;
      if (table.rows.length <= MAX_UNIT_ROWS) return [segment];
      const pieces: UnitSegment[] = [];
      for (let i = 0; i < table.rows.length; i += MAX_UNIT_ROWS) {
        pieces.push({
          kind: "table",
          table: { ...table, rows: table.rows.slice(i, i + MAX_UNIT_ROWS) },
        });
      }
      return pieces;
    }

    if (segment.text.length <= MAX_UNIT_CHARS) return [segment];
    const pieces: UnitSegment[] = [];
    let current = "";
    for (const paragraph of segment.text.split(/\n{2,}/)) {
      if (current && current.length + paragraph.length > MAX_UNIT_CHARS) {
        pieces.push({ kind: "text", text: current });
        current = "";
      }
      for (let i = 0; i < paragraph.length; i += MAX_UNIT_CHARS) {
        const slice = paragraph.slice(i, i + MAX_UNIT_CHARS);
        if (slice.length === MAX_UNIT_CHARS) {
          pieces.push({ kind: "text", text: slice });
        } else {
          current = current ? `${current}\n\n${slice}` : slice;
        }
      }
    }
    if (current) pieces.push({ kind: "text", text: current });
    return pieces;
  });
}

function packUnits(base: Omit<SourceUnit, "hash">): SourceUnit[] {
  const parts: UnitSegment[][] = [];
  let current: UnitSegment[] = [];
  let size = 0;
  let rows = 0;

  for (const segment of explodeSegments(base.segments)) {
    const segSize = segmentSize(segment);
    const segRows = segmentRows(segment);
    if (
      current.length &&
      (size + segSize > MAX_UNIT_CHARS || rows + segRows > MAX_UNIT_ROWS)
    ) {
      parts.push(current);
      current = [];
      size = 0;
      rows = 0;
    }
    current.push(segment);
    size += segSize;
    rows += segRows;
  }
  if (current.length) parts.push(current);

  if (parts.length <= 1) return [finaliseUnit(base)];
  return parts.map((segments, i) =>
    finaliseUnit({
      ...base,
      id: `${base.id}:p${i + 1}`,
      title: `${base.title} (part ${i + 1} of ${parts.length})`,
      origin: { ...base.origin, part: i + 1 },
      segments,
    })
  );
}

function hasContent(segments: UnitSegment[]): boolean {
  return segments.some((segment) =>
    segment.kind === "table"
      ? segment.table.rows
          .flatMap((row) => row.cells)
          .join("")
          .replace(/[*_\s]/g, "").length >= 30
      : segment.text.replace(/^#+.*$/gm, "").trim().length >= 30
  );
}

function capSheetRows(segments: UnitSegment[]): {
  segments: UnitSegment[];
  omitted: number;
} {
  let budget = MAX_SHEET_ROWS;
  let omitted = 0;
  const kept: UnitSegment[] = [];
  for (const segment of segments) {
    if (segment.kind !== "table") {
      if (budget > 0) kept.push(segment);
      continue;
    }
    const rows = segment.table.rows;
    omitted += Math.max(0, rows.length - budget);
    if (budget > 0)
      kept.push({
        kind: "table",
        table: { ...segment.table, rows: rows.slice(0, budget) },
      });
    budget = Math.max(0, budget - rows.length);
  }
  return { segments: kept, omitted };
}

function textAndTables(markdown: string, tables: SourceTable[]): UnitSegment[] {
  const byId = new Map(tables.map((table) => [table.id, table]));
  const segments: UnitSegment[] = [];
  let cursor = 0;
  for (const match of markdown.matchAll(TABLE_MARKER)) {
    const text = markdown.slice(cursor, match.index).trim();
    if (text) segments.push({ kind: "text", text });
    const table = byId.get(match[1]!);
    if (table) segments.push({ kind: "table", table });
    cursor = match.index! + match[0].length;
  }
  const tail = markdown.slice(cursor).trim();
  if (tail) segments.push({ kind: "text", text: tail });
  return segments;
}

async function htmlUnits(
  filePath: string,
  fileKey: string,
  relPath: string,
  epicIds: string[]
): Promise<SourceUnit[]> {
  const page = parseConfluenceHtml(await fs.readFile(filePath, "utf-8"));
  const pageTitle = page.title || path.basename(filePath, path.extname(filePath));

  // Split the page at H1-H3 so each heading's content becomes its own unit.
  const sections: Array<{ headings: string[]; body: string }> = [];
  const stack: string[] = [];
  let body: string[] = [];
  const flush = () => {
    sections.push({ headings: [...stack], body: body.join("\n") });
    body = [];
  };
  for (const line of page.markdown.split("\n")) {
    const heading = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1]!.length;
      stack.length = Math.min(stack.length, level - 1);
      stack.push(heading[2]!);
      continue;
    }
    body.push(line);
  }
  flush();

  const usedSlugs = new Map<string, number>();
  return sections.flatMap(({ headings, body }) => {
    const segments = textAndTables(body, page.tables);
    if (!hasContent(segments)) return [];

    const baseSlug = toSlug(headings.join(" ")) || "intro";
    const count = (usedSlugs.get(baseSlug) ?? 0) + 1;
    usedSlugs.set(baseSlug, count);
    const slug = count === 1 ? baseSlug : `${baseSlug}-${count}`;

    return packUnits({
      id: `html:${fileKey}:${slug}`,
      kind: "html_section",
      title: [pageTitle, ...headings].join(" › "),
      origin: { file: relPath, headings },
      epicIds,
      segments,
    });
  });
}

async function sheetUnits(
  filePath: string,
  fileKey: string,
  relPath: string,
  epicIds: string[]
): Promise<SourceUnit[]> {
  const workbookTitle = path.basename(filePath, path.extname(filePath));
  const usedSlugs = new Map<string, number>();
  return parseExcelFile(await fs.readFile(filePath)).flatMap((sheet) => {
    // Sheet names that differ only in punctuation share a slug; number them in sheet order.
    const baseSlug = toSlug(sheet.name) || "sheet";
    const count = (usedSlugs.get(baseSlug) ?? 0) + 1;
    usedSlugs.set(baseSlug, count);
    const slug = count === 1 ? baseSlug : `${baseSlug}-${count}`;
    const { segments, omitted } = capSheetRows(sheet.segments);
    return hasContent(segments)
      ? packUnits({
          id: `xlsx:${fileKey}:${slug}`,
          kind: "sheet",
          title: `${workbookTitle} › ${sheet.name}`,
          origin: {
            file: relPath,
            sheet: sheet.name,
            ...(omitted ? { omittedRows: omitted } : {}),
          },
          epicIds,
          segments,
        })
      : [];
  });
}

/**
 * Webinar slides and transcript chunks. They belong to no epic: Plan places
 * their facts in whatever sections they are about.
 */
function webinarUnits(folder: string): SourceUnit[] {
  const slides = readSlides(folder).map((slide) =>
    finaliseUnit({
      id: `slide:${slide.id}`,
      kind: "slide",
      title: `Webinar slide "${slide.title}"`,
      origin: { file: "webinar/knowledge.md", headings: [slide.id] },
      epicIds: [],
      segments: [{ kind: "text", text: slide.text }],
    })
  );
  const transcripts = readTranscripts(folder).map((chunk) =>
    finaliseUnit({
      id: `transcript:${chunk.id}`,
      kind: "transcript",
      title: `Webinar transcript ${chunk.file}, part ${chunk.part}`,
      origin: { file: `webinar/${chunk.file}`, part: chunk.part },
      epicIds: [],
      segments: [{ kind: "text", text: chunk.text }],
    })
  );
  return [...slides, ...transcripts];
}

/**
 * Turns every epic, ticket description, Excel sheet and HTML section, and the
 * webinar's slides and transcripts, into a source unit with a stable ID and a
 * content hash. Deterministic; no LLM calls.
 */
export async function ingestSources(
  featureMapPath: string,
  attachmentsRoot: string,
  webinarFolder: string | undefined,
  superseded: SupersededRule[],
  onProgress?: (message: string) => void
): Promise<IngestResult> {
  const featureMap = await readJson<FeatureNode[]>(featureMapPath);
  const makeId = makeIdFactory();
  const errors: string[] = [];

  const units: SourceUnit[] = [];
  const epics: EpicRecord[] = [];
  // Attachment path → epics that reference it, so shared files are parsed once.
  const attachmentEpics = new Map<string, { relPath: string; epicIds: Set<string> }>();
  const epicAttachments = new Map<string, string[]>();

  for (const epicNode of featureMap) {
    const epicId = makeId("E", epicNode, "");
    const unitIds: string[] = [];
    const attachments: string[] = [];

    const visit = (node: FeatureNode, nodeId: string, isEpic: boolean) => {
      const description = node.description?.trim();
      if (description) {
        const parts = packUnits({
          id: `${isEpic ? "epic" : "ticket"}:${nodeId}`,
          kind: isEpic ? "epic" : "ticket",
          title: node.title.trim(),
          origin: { nodeId },
          epicIds: [epicId],
          segments: [{ kind: "text", text: description }],
        });
        for (const part of parts) {
          units.push(part);
          unitIds.push(part.id);
        }
      }

      for (const relPath of [...(node.confluence ?? []), ...(node.excel ?? [])]) {
        const resolved = resolveAttachmentPath(attachmentsRoot, relPath);
        if (!resolved) {
          errors.push(
            `Attachment "${relPath}" referenced by "${node.title}" was not found.`
          );
          continue;
        }
        const entry = attachmentEpics.get(resolved) ?? {
          relPath: relPath.replace(/\\/g, "/"),
          epicIds: new Set<string>(),
        };
        entry.epicIds.add(epicId);
        attachmentEpics.set(resolved, entry);
        if (!attachments.includes(resolved)) attachments.push(resolved);
      }

      for (const child of node.children ?? []) {
        visit(child, makeId("T", child, nodeId), false);
      }
    };

    visit(epicNode, epicId, true);
    epics.push({ id: epicId, title: epicNode.title.trim(), unitIds });
    epicAttachments.set(epicId, attachments);
  }

  onProgress?.(`Parsing ${attachmentEpics.size} attachments...`);

  const attachmentUnits = new Map<string, string[]>();
  for (const [filePath, { relPath, epicIds }] of attachmentEpics) {
    const ext = path.extname(filePath).toLowerCase();
    const fileKey = toSlug(
      relPath.replace(/^attachments\//, "").replace(/\.[^.\/]+$/, "")
    );
    const sortedEpics = [...epicIds].sort();
    try {
      let parsed: SourceUnit[];
      if ([".xlsx", ".xls", ".xlsm", ".csv"].includes(ext)) {
        parsed = await sheetUnits(filePath, fileKey, relPath, sortedEpics);
      } else if ([".html", ".htm", ".xhtml"].includes(ext)) {
        parsed = await htmlUnits(filePath, fileKey, relPath, sortedEpics);
      } else {
        errors.push(`Attachment "${relPath}" has an unsupported type "${ext}".`);
        continue;
      }
      units.push(...parsed);
      attachmentUnits.set(
        filePath,
        parsed.map((unit) => unit.id)
      );
    } catch (error) {
      errors.push(`Could not parse attachment "${relPath}": ${error}`);
    }
  }

  for (const epic of epics) {
    for (const filePath of epicAttachments.get(epic.id) ?? []) {
      epic.unitIds.push(...(attachmentUnits.get(filePath) ?? []));
    }
  }

  if (webinarFolder) {
    if (!existsSync(webinarFolder))
      errors.push(`Webinar folder "${webinarFolder}" was not found.`);
    else units.push(...webinarUnits(webinarFolder));
  }

  // Superseded sources are dropped before anything reads them.
  const droppedIds = new Set<string>();
  for (const unit of units) {
    if (supersededBy(unit, superseded)) droppedIds.add(unit.id);
  }
  if (droppedIds.size) {
    const kept = units.filter((unit) => !droppedIds.has(unit.id));
    units.length = 0;
    units.push(...kept);
    for (const epic of epics)
      epic.unitIds = epic.unitIds.filter((id) => !droppedIds.has(id));
  }

  const duplicateIds = units
    .map((unit) => unit.id)
    .filter((id, index, all) => all.indexOf(id) !== index);
  if (duplicateIds.length) {
    errors.push(
      `Duplicate unit IDs: ${[...new Set(duplicateIds)].slice(0, 10).join(", ")}`
    );
  }

  if (errors.length) {
    throw new Error(
      `Ingest failed with ${errors.length} problem(s):\n- ${errors.join("\n- ")}`
    );
  }

  const omittedRows = units
    .filter((unit) => unit.origin.part === undefined || unit.origin.part === 1)
    .reduce((sum, unit) => sum + (unit.origin.omittedRows ?? 0), 0);
  onProgress?.(
    `Created ${units.length} source units from ${epics.length} epics` +
      (omittedRows
        ? `; ${omittedRows} sheet rows beyond the ${MAX_SHEET_ROWS}-row cap were omitted.`
        : ".")
  );
  return { epics, units, omittedRows, superseded: droppedIds.size };
}
