import type {
  Block,
  DocPlan,
  DocumentModel,
  Fact,
  SectionDoc,
  SourceUnit,
  VerifyIssue,
  VerifyReport,
} from "@/types/index";
import { diagramProblem, diagramText } from "@/utils/diagram";
import { renderTable, rowsForRefs, sameClaim } from "@/utils/units";

export interface VerifyContext {
  factsById: Map<string, Fact>;
  unitsById: Map<string, SourceUnit>;
  /** Readable example captions, keyed "<attachment file>#<sheet name>", from sidebar-map.json. */
  exampleTitles?: Record<string, string>;
}

// Numbers not glued to identifiers, ticket keys or date parts (e.g. "PS-12", "v2").
const NUMBER = /(?<![\w.\-\/])\d[\d,]*(?:\.\d+)?%?/g;

function canonicalNumbers(text: string): Set<string> {
  const out = new Set<string>();
  for (const match of text.matchAll(NUMBER)) {
    const value = Number(match[0].replace(/[,%]/g, ""));
    if (Number.isFinite(value)) out.add(String(value));
  }
  return out;
}

function factTableMarkdown(fact: Fact, ctx: VerifyContext): string {
  const unit = ctx.unitsById.get(fact.unitId);
  if (!unit) return "";
  return rowsForRefs(unit, fact.span.rowRefs)
    .map(({ table, rows }) => renderTable(table, rows, false))
    .join("\n\n");
}

export function blockText(block: Block): string {
  switch (block.type) {
    case "paragraph":
    case "note":
      return block.text ?? "";
    case "steps":
    case "bullets":
      return (block.items ?? []).join("\n");
    case "table":
      return [block.headers ?? [], ...(block.rows ?? [])]
        .map((r) => r.join(" | "))
        .join("\n");
    case "diagram":
      return diagramText(block.diagram);
    case "heading":
      return block.text ?? "";
  }
}

function factEvidenceText(fact: Fact, ctx: VerifyContext): string {
  return [fact.statement, fact.span.quote ?? "", factTableMarkdown(fact, ctx)].join("\n");
}

function blockShapeProblem(block: Block): string | null {
  switch (block.type) {
    case "paragraph":
    case "note":
      return block.text?.trim() ? null : "has no text";
    case "steps":
    case "bullets":
      return block.items?.some((item) => item.trim()) ? null : "has no items";
    case "table": {
      const width = block.headers?.length ?? 0;
      if (!width || !block.rows?.length) return "needs headers and rows";
      return block.rows.every((row) => row.length === width)
        ? null
        : "has rows whose cell count differs from the headers";
    }
    case "diagram":
      return diagramProblem(block.diagram);
    case "heading":
      return block.text?.trim() ? null : "has no text";
  }
}

/**
 * Writing habits the prompt forbids but models still show. Each pattern is
 * narrow enough not to fire on normal prose.
 */
function styleProblems(block: Block, endUser: boolean, releaseNotes: boolean): string[] {
  const text = blockText(block);
  const problems: string[] = [];
  const codeNames = endUser
    ? [...new Set(text.match(/\b[a-z]+(?:[A-Z][a-z0-9]*)+\b/g))]
    : [];
  if (codeNames.length)
    problems.push(
      `Code field names on a user page (${codeNames.join(", ")}); use the screen label or plain words.`
    );
  if (/\b(?:multiplied|divided) by\b/i.test(text))
    problems.push(
      "A formula is spelled out in words; write it once as a formula in inline code."
    );
  if (/\bfor now\b/i.test(text))
    problems.push(
      '"for now" describes a project plan; state the current behaviour without it.'
    );
  const history = text.match(
    /\b(?:community version|phase \d+|out of scope|in scope|(?:the )?new (?:behaviou?r|feature|logic|implementation)|old behaviou?r|previously|currently)\b/gi
  );
  // What's New exists to say what changed, so "previously" is correct there
  if (history && !releaseNotes)
    problems.push(
      `Project history or scope wording (${[...new Set(history.map((h) => h.toLowerCase()))].join(", ")}); state how the product works now.`
    );
  if (
    endUser &&
    /\/(?:fineract-provider|api\/v\d)|\b(?:GET|POST|PUT|DELETE) \/|\bm_[a-z]+_[a-z_]+\b/.test(
      text
    )
  )
    problems.push(
      "API paths or database tables on a user page; describe the behaviour in plain words."
    );
  if (
    endUser &&
    /\b(?:APIs?|endpoints?|payloads?|request parameters?|business events?|JSON)\b/.test(
      text
    )
  )
    problems.push(
      "Integration detail (API, payload, event) on a user page; say what happens in the app instead."
    );
  const items =
    block.type === "bullets" || block.type === "steps" ? (block.items ?? []) : [];
  const words = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
  const leadIn = ` ${words(block.text ?? "").join(" ")} `;
  const repeated = items.filter((item) =>
    leadIn.includes(` ${words(item).slice(0, 5).join(" ")} `)
  );
  if (items.length && repeated.length >= 2)
    problems.push(
      "The lead-in sentence repeats the list items; keep it to one short sentence."
    );
  return problems;
}

/**
 * Deterministic checks for one written section, all about grounding and
 * completeness:
 * - every block is well formed (so it renders);
 * - every text block cites facts, and every cited fact exists and belongs here;
 * - every fact the section must cover is cited (reference facts for worked
 *   examples are exempt);
 * - no fact is stated twice in text;
 * - every number in a text block comes from the facts it cites (worked examples
 *   use made-up numbers on purpose and are exempt).
 * Internal references never reach this point: toBlock removes them.
 */
export function verifySection(
  section: SectionDoc,
  owned: string[],
  ctx: VerifyContext,
  extraAllowedText = "",
  /** Owned facts used only as reference for worked examples; they need not be cited. */
  referenceFacts: ReadonlySet<string> = new Set()
): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  const error = (check: string, message: string, index?: number) =>
    issues.push({
      severity: "error",
      check,
      location: index === undefined ? section.key : `${section.key} block ${index + 1}`,
      message,
    });

  if (section.stub) return issues;

  const ownedSet = new Set(owned);
  const cited = new Set<string>();
  const statedInText = new Set<string>();

  // A paragraph directly followed by a list or table is that list's lead-in
  // ("The system supports these settings:"). Write is told to add one, so the
  // pair counts as one statement: the lead-in may cite nothing or the same facts.
  const isList = (block: Block | undefined) =>
    block?.type === "bullets" || block?.type === "steps" || block?.type === "table";
  const isLeadIn = (index: number) =>
    section.blocks[index]!.type === "paragraph" && isList(section.blocks[index + 1]);

  section.blocks.forEach((block, index) => {
    const shape = blockShapeProblem(block);
    if (shape) error("block_shape", `${block.type} block ${shape}.`, index);
    if (block.type === "heading") return;
    // worked examples illustrate the section and need not cite; a lead-in borrows its list's facts
    if (
      !block.factIds.length &&
      !isLeadIn(index) &&
      !block.illustrative &&
      !block.fromScreen
    )
      error("uncited_block", "Block cites no facts.", index);
    const leadIn =
      index > 0 && isLeadIn(index - 1) ? section.blocks[index - 1]!.factIds : [];
    // the opening paragraph of a section or topic is its overview; Write is told to
    // start with one, so details may restate what it summarises
    const overviews = section.blocks
      .slice(0, index)
      .filter(
        (b, i, all) =>
          b.type === "paragraph" && (i === 0 || all[i - 1]!.type === "heading")
      )
      .flatMap((b) => b.factIds);

    const allowedNumbers = canonicalNumbers(extraAllowedText);
    // small counts ("3 options", "2 steps") are counting, not data
    for (let n = 0; n <= 10; n++) allowedNumbers.add(String(n));
    // a lead-in ("These 3 settings apply:") may use the numbers of the list it introduces
    if (isLeadIn(index)) {
      for (const id of section.blocks[index + 1]!.factIds) {
        const fact = ctx.factsById.get(id);
        if (fact)
          for (const n of canonicalNumbers(factEvidenceText(fact, ctx)))
            allowedNumbers.add(n);
      }
    }
    for (const factId of block.factIds) {
      const fact = ctx.factsById.get(factId);
      if (!fact) {
        error("citation_exists", `Cited fact ${factId} does not exist.`, index);
        continue;
      }
      if (!ownedSet.has(factId)) {
        error(
          "citation_owned",
          `Cited fact ${factId} is not owned by this section.`,
          index
        );
      }
      // tables, diagrams and examples illustrate text, so only text blocks count as stating a fact
      const isText = block.type !== "diagram" && !block.illustrative && !block.fromScreen;
      if (
        isText &&
        statedInText.has(factId) &&
        !leadIn.includes(factId) &&
        !overviews.includes(factId)
      ) {
        error(
          "fact_repeated",
          `Fact ${factId} is already stated in an earlier block; state each fact once.`,
          index
        );
      }
      if (isText) statedInText.add(factId);
      cited.add(factId);
      for (const n of canonicalNumbers(factEvidenceText(fact, ctx)))
        allowedNumbers.add(n);
    }

    if (!block.illustrative && !block.fromScreen) {
      const unsupported = [...canonicalNumbers(blockText(block))].filter(
        (n) => !allowedNumbers.has(n)
      );
      if (unsupported.length) {
        error(
          "unsupported_number",
          `Numbers not found in the cited facts: ${unsupported.join(", ")}.`,
          index
        );
      }
      for (const problem of styleProblems(
        block,
        section.key.startsWith("end_user:"),
        section.key.includes(":whats-new")
      ))
        error("style", problem, index);
      const stale = block.factIds.filter((id) => section.obsolete?.includes(id));
      if (stale.length)
        error(
          "obsolete",
          `States a bug or old behaviour (${stale.join(", ")}); remove that statement and its citation.`,
          index
        );
    }
  });

  // a conflicting fact the text does not follow is listed for the team instead,
  // and a fact repeating a cited one in other words is already covered by it
  const disputed = new Set([
    ...(section.conflicts?.flatMap((conflict) => conflict.factIds) ?? []),
    ...(section.obsolete ?? []),
    ...(section.leftOut ?? []),
  ]);
  const citedStatements = [...cited].map((id) => ctx.factsById.get(id)?.statement ?? "");
  for (const factId of owned) {
    if (referenceFacts.has(factId) || cited.has(factId) || disputed.has(factId)) continue;
    const statement = ctx.factsById.get(factId)?.statement ?? "";
    if (!citedStatements.some((other) => sameClaim(statement, other)))
      error("fact_coverage", `Owned fact ${factId} is never cited.`);
  }
  return issues;
}

export function verifyDocument(
  model: DocumentModel,
  plan: DocPlan,
  ctx: VerifyContext
): VerifyReport {
  const planByKey = new Map(
    plan.pages.flatMap((page) => page.sections.map((s) => [s.key, s] as const))
  );
  const issues = model.pages.flatMap((page) =>
    page.sections.flatMap((section) => {
      const planned = planByKey.get(section.key);
      return verifySection(
        section,
        planned?.owned ?? [],
        ctx,
        `${page.title}\n${page.sidebarPath.join(" ")}\n${section.title}`,
        new Set(planned?.exampleFacts ?? [])
      );
    })
  );
  const errors = issues.filter((issue) => issue.severity === "error").length;
  return { passed: errors === 0, errors, warnings: issues.length - errors, issues };
}
