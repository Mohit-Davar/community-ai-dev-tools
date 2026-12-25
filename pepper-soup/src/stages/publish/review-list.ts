import { AUDIENCE_DOC_TYPE } from "@/types/index";
import type { Block, DocumentModel, VerifyIssue, VerifyReport } from "@/types/index";
import { sha256 } from "@/utils/units";
import type { VerifyContext } from "@/stages/publish/verify";

/**
 * The team's to-do list: only what a person must resolve, because the sources
 * themselves are wrong or missing. Each entry has a stable id and fixed fields
 * (page file, section, the published text to mark, the source passages) so a
 * script can find and annotate the spot in the docs and in the source files.
 */
export function needsReview(
  model: DocumentModel,
  report: VerifyReport,
  ctx: VerifyContext,
  /** ui-map.json entries that do not match the sidebar or the Web App. */
  uiMapRejected: readonly string[]
): string {
  const entries: string[] = [];
  const unfixed = new Map<string, VerifyIssue[]>();
  for (const issue of report.issues) {
    if (issue.severity !== "error") continue;
    const key = issue.location.replace(/ block \d+$/, "");
    unfixed.set(key, [...(unfixed.get(key) ?? []), issue]);
  }
  const quote = (value: string) => `"${value.replace(/\s+/g, " ").trim()}"`;
  const anchorOf = (block: Block) =>
    (block.type === "table" ? block.rows?.[0]?.[0] : (block.text ?? block.items?.[0])) ??
    "";
  const sourceLine = (factId: string) => {
    const fact = ctx.factsById.get(factId);
    if (!fact) return `  - ${factId}`;
    const unit = ctx.unitsById.get(fact.unitId);
    const where = [
      unit?.origin.file ?? unit?.title,
      unit?.origin.sheet,
      unit?.origin.headings?.join(" › "),
      fact.span.rowRefs.length ? `rows ${fact.span.rowRefs.join(", ")}` : undefined,
    ]
      .filter(Boolean)
      .join(" › ");
    return `  - \`${where}\` ${quote(fact.span.quote ?? fact.statement)}`;
  };
  const entry = (
    kind: string,
    factIds: string[],
    fields: Array<[string, string]>,
    sources: string[]
  ) => {
    const id = `NR-${sha256(JSON.stringify([kind, [...factIds].sort(), fields])).slice(0, 8)}`;
    entries.push(
      [
        `### ${id} · ${kind}`,
        ...fields.map(([key, value]) => `- ${key}: ${value}`),
        ...(sources.length ? ["- sources:", ...sources] : []),
      ].join("\n")
    );
  };

  for (const page of model.pages) {
    const file = `gitbook/${[AUDIENCE_DOC_TYPE[page.audience], page.subDir.replaceAll("\\", "/"), page.slug].filter(Boolean).join("/")}.md`;
    for (const section of page.sections) {
      if (section.stub && !section.stubReason?.startsWith("writing failed")) {
        entry(
          "Missing source",
          [],
          [
            ["page", `${file} (not published)`],
            ["section", section.title],
            [
              "problem",
              "No spec or ticket describes this topic. Add one, or remove the topic from the sidebar.",
            ],
          ],
          []
        );
        continue;
      }
      const blockFor = (factIds: string[]) =>
        section.blocks.find((block) => block.factIds.some((id) => factIds.includes(id)));
      const located = (factIds: string[]): Array<[string, string]> => {
        const block = blockFor(factIds);
        return [
          ["page", file],
          ["section", section.title],
          ...(block ? [["published", quote(anchorOf(block))] as [string, string]] : []),
        ];
      };
      for (const conflict of section.conflicts ?? []) {
        entry(
          "Contradiction",
          conflict.factIds,
          [
            ...located(conflict.factIds),
            ["problem", `${conflict.note} Confirm which is correct and fix the source.`],
          ],
          conflict.factIds.map(sourceLine)
        );
      }
      // checks Review could not satisfy in its rounds
      for (const issue of unfixed.get(section.key) ?? []) {
        // an uncited fact is a writing gap a re-run closes, not a task for a person
        if (issue.check === "fact_coverage") continue;
        const index = Number(issue.location.match(/ block (\d+)$/)?.[1] ?? 0) - 1;
        const block = section.blocks[index];
        entry(
          "Unfixed problem",
          block?.factIds ?? [],
          [
            ["page", file],
            ["section", section.title],
            ...(block ? [["published", quote(anchorOf(block))] as [string, string]] : []),
            ["problem", issue.message],
          ],
          []
        );
      }
    }
  }

  for (const rejected of uiMapRejected) {
    entry(
      "Wrong UI map entry",
      [],
      [
        ["file", "ui-map.json"],
        ["problem", rejected],
      ],
      []
    );
  }

  return [
    "# Needs review",
    "",
    "Problems a person has to fix: the sources contradict themselves or are missing, a check still fails after automatic review, or ui-map.json has a wrong entry. Each entry names the published page (`page`), its section, the published text to mark (`published`) and the source passages (`sources`, as `file › sheet or heading › rows` then the quoted text). Ids stay the same across runs.",
    "",
    entries.length ? entries.join("\n\n") : "Nothing to review.",
    "",
  ].join("\n");
}
