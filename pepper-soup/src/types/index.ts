export type DocType = "developer" | "user";
export type Audience = "end_user" | "contributor";

export const AUDIENCE_DOC_TYPE: Record<Audience, DocType> = {
  end_user: "user",
  contributor: "developer",
};

/** sources.json: paths are relative to the file. */
export interface PipelineSourcesInput {
  name: string;
  feature: string;
  sidebar: string;
  featureMap: string;
  attachmentsRoot: string;
  /** Committed leaf to epic ID mapping, generated on the first run. */
  sidebarMap: string;
  /** Mifos Web App checkout; mapped sections get a UI usage guide from its screens. */
  codebase: string;
  /** Section-to-screen mapping and the app's entry points (see README, "UI tasks"). */
  uiMap: string;
  /** Webinar folder: slide OCR (knowledge.md), transcripts (yt-*.txt) (already corrected). */
  webinar?: string;
  /** Sections and sheets of attachments that do not describe the delivered product. */
  superseded?: SupersededRule[];
  /** Team or client names that must never appear in the docs, e.g. ["PP"]. */
  internalNames?: string[];
}

/** A place in the web app a user can always reach; screens are opened from one of these. */
export interface UiEntryPoint {
  id: string;
  /** What the user has open after these steps, e.g. "the loan account". */
  description: string;
  /** Steps with every on-screen label in **bold**; each bold label must exist in the app's translations. */
  steps: string[];
}

/**
 * A source that no longer describes the product: a decision log, open questions,
 * a comparison with another system, a sheet of old behaviour. Every field given
 * must match; patterns are case-insensitive regular expressions.
 */
export interface SupersededRule {
  /** Matches the attachment path. */
  file?: string;
  /** Matches the sheet name. */
  sheet?: string;
  /** Matches any heading above a Confluence section. */
  heading?: string;
  /** Matches the unit title. */
  title?: string;
  reason: string;
}

export interface UiMapFile {
  /** Places a user can always reach; every screen is opened from one of them. */
  entryPoints: UiEntryPoint[];
  mappings: Array<{
    section: string;
    screens: Array<{
      screen: string;
      evidence: { sectionPhrase: string; screenLabel: string };
    }>;
  }>;
}

export interface PipelineRunOptions {
  featureId: string;
  projectName: string;
  /**
   * Smoke test: only the pages whose route is or starts with one of these
   * (both audiences), with their sources and the webinar. Runs under its own
   * feature id, so its caches and output never touch the full run.
   */
  only?: string[];
  sources: Omit<PipelineSourcesInput, "name" | "feature">;
}

export interface SidebarItem {
  title: string;
  type?: string;
  slug?: string;
  kind?: string;
  audience?: string;
  description?: string;
  summary?: string;
  note?: string;
  source_summary?: string;
  source?: string;
  source_note?: string;
  confidence?: string;
  resolution?: string;
  child_count?: number;
  items?: SidebarItem[];
}

export interface SidebarAudienceBlock {
  audience?: string;
  items: SidebarItem[];
}

export interface SidebarRoot {
  title?: string;
  end_user: SidebarAudienceBlock;
  contributor: SidebarAudienceBlock;
}

/** A node of features.json: an epic at the top level, tickets below it. */
export interface FeatureNode {
  key?: string;
  title: string;
  description: string;
  children: FeatureNode[];
  excel: string[];
  confluence: string[];
}

/** slide and transcript units come from the product webinar and belong to no epic. */
export type SourceUnitKind =
  "epic" | "ticket" | "sheet" | "html_section" | "slide" | "transcript";

export interface SourceTableRow {
  /** Stable locator, e.g. "R12" (spreadsheet row) or "T2.R3" (HTML table row). */
  ref: string;
  cells: string[];
}

export interface SourceTable {
  id: string;
  title?: string;
  headers: string[];
  rows: SourceTableRow[];
}

export type UnitSegment =
  { kind: "text"; text: string } | { kind: "table"; table: SourceTable };

export interface SourceUnit {
  id: string;
  kind: SourceUnitKind;
  title: string;
  /** sha256 of the rendered content; drives the extraction cache. */
  hash: string;
  origin: {
    file?: string;
    sheet?: string;
    headings?: string[];
    part?: number;
    nodeId?: string;
    /** Web App commit a screen was read from; not part of the unit hash. */
    commit?: string;
    /** Table rows dropped by the per-sheet row cap; they cannot be cited. */
    omittedRows?: number;
  };
  /** Every epic that references this unit (shared attachments have several). */
  epicIds: string[];
  segments: UnitSegment[];
}

export interface EpicRecord {
  id: string;
  title: string;
  unitIds: string[];
}

export interface SidebarMapEntry {
  /** `${audience}:${leaf slug}`; the stable sidebar-side identity. */
  leaf: string;
  title: string;
  epicId: string | null;
  /** Informational only. Resolution uses epicId. */
  epicTitle?: string;
}

export interface SidebarMapFile {
  version: 1;
  note?: string;
  entries: SidebarMapEntry[];
  excludedEpics: Array<{ epicId: string; title: string; reason: string }>;
  /** Readable captions for spreadsheet examples, keyed "<attachment file>#<sheet name>" (sheet names are cut at 31 characters). */
  sheetTitles?: Record<string, string>;
}

export interface DocSection {
  /** `${audience}:${pageRoute}#${slug}`; unique across the documentation set. */
  key: string;
  slug: string;
  title: string;
  leaf: string;
  epicId: string;
  kind: string;
  confidence?: string;
  summary?: string;
  unitIds: string[];
  /** Screens of the web app this section explains; each becomes a task. End-user sections only. */
  screens?: ScreenTaskSource[];
}

/** One field of a screen as the template defines it. */
export interface ScreenFieldInfo {
  label: string;
  required: boolean;
  /** The template part (sub-form or tab) the field is on, when the screen has several. */
  group: string | null;
}

/** Everything code knows about a screen; a task is written from it. */
export interface ScreenTaskSource {
  /** Screen folder in the web app, e.g. src/app/loans/loans-view/loan-account-actions/add-interest-pause. */
  folder: string;
  /** Steps that open the screen, labels in **bold**; empty when the route is unknown. */
  openSteps: string[];
  fields: ScreenFieldInfo[];
  buttons: string[];
  /** Headings, help text and messages shown on the screen. */
  text: string[];
}

export interface DocPage {
  audience: Audience;
  title: string;
  route: string;
  slug: string;
  subDir: string;
  sidebarRoutes: string[];
  sidebarPath: string[];
  sections: DocSection[];
}

export const FACT_TYPES = [
  "rule",
  "workflow",
  "calculation",
  "example",
  "ui",
  "api",
  "configuration",
  /** What an enhancement changed: what the product did before and what it does now. Written only on What's New pages. */
  "change",
] as const;
export type FactType = (typeof FACT_TYPES)[number];

export const FACT_STATUSES = ["confirmed", "ambiguous", "incomplete"] as const;
export type FactStatus = (typeof FACT_STATUSES)[number];

export interface FactSpan {
  /** Verbatim quote as located in the unit's rendered text, or null for row-only spans. */
  quote: string | null;
  /** Character offsets of the quote in the unit's rendered text. */
  start: number | null;
  end: number | null;
  rowRefs: string[];
}

export interface Fact {
  id: string;
  unitId: string;
  type: FactType;
  statement: string;
  status: FactStatus;
  span: FactSpan;
}

export interface SectionPlan {
  key: string;
  /** Facts this section is the single owner of. */
  owned: string[];
  /** The owned prose facts grouped into topics; one untitled topic when the section is small. */
  topics: Array<{ title: string | null; factIds: string[] }>;
  /** Owned facts that are reference for the illustrative worked examples. */
  exampleFacts: string[];
  /** Change facts (before and after an enhancement) about this section, for the What's New page. */
  changeFacts: string[];
  /** Facts assigned here but owned by another section. */
  crossRefs: Array<{ factId: string; ownerKey: string }>;
  /** Sections this one links to besides its cross-references (What's New links to each feature). */
  links?: string[];
  stub: boolean;
  stubReason?: string;
}

export interface PagePlan {
  audience: Audience;
  route: string;
  sections: SectionPlan[];
  excluded: Array<{ factId: string; reason: string }>;
}

export interface DocPlan {
  pages: PagePlan[];
}

export const BLOCK_TYPES = [
  "paragraph",
  "steps",
  "bullets",
  "table",
  "note",
  "diagram",
  /** A topic heading inside a section; "text" holds it. Built in code, cites no facts. */
  "heading",
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export const DIAGRAM_KINDS = ["flowchart", "state", "sequence"] as const;

/** A diagram as data; Render turns it into Mermaid, so its syntax is always valid. */
export interface Diagram {
  kind: (typeof DIAGRAM_KINDS)[number];
  nodes: Array<{ id: string; label: string }>;
  edges: Array<{ from: string; to: string; label: string | null }>;
}

export interface Block {
  type: BlockType;
  text?: string;
  items?: string[];
  headers?: string[];
  rows?: string[][];
  diagram?: Diagram;
  factIds: string[];
  /** A worked example with simple made-up numbers; its figures are not from the sources. */
  illustrative?: boolean;
  /** Built in code from a screen of the web app (a task); exempt from the fact checks. */
  fromScreen?: boolean;
}

export interface SectionDoc {
  key: string;
  slug: string;
  title: string;
  stub: boolean;
  stubReason?: string;
  blocks: Block[];
  seeAlso: string[];
  /** Facts that contradict each other; the text states one version, the team confirms it. */
  conflicts?: Conflict[];
  /** Facts found to describe bugs, old behaviour or proposals; they are left out. */
  obsolete?: string[];
  /** Facts the writer left out as repeats, another feature's, or history. */
  leftOut?: string[];
}

export interface Conflict {
  factIds: string[];
  note: string;
}

export interface PageDoc {
  audience: Audience;
  title: string;
  route: string;
  slug: string;
  subDir: string;
  sidebarRoutes: string[];
  sidebarPath: string[];
  sections: SectionDoc[];
}

export interface DocumentModel {
  projectName: string;
  pages: PageDoc[];
}

export interface VerifyIssue {
  severity: "error" | "warning";
  check: string;
  location: string;
  message: string;
}

export interface VerifyReport {
  passed: boolean;
  errors: number;
  warnings: number;
  issues: VerifyIssue[];
}
