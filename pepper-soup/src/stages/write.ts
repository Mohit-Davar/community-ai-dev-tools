import { existsSync } from "fs";
import pLimit from "p-limit";

import { callStructured, inOneCall } from "@/llm/structured";
import { screenTaskSchema, sectionDraftSchema, topicDiagramSchema } from "@/llm/schemas";
import {
  diagramMessages,
  exampleMessages,
  sectionWriteMessages,
  taskMessages,
  whatsNewMessages,
} from "@/llm/prompts";
import { LLM_CONCURRENCY, stageFile } from "@/config/index";
import { cacheSaver, readJson } from "@/utils/files";
import { sameClaim, sha256 } from "@/utils/units";
import { cleanText } from "@/utils/clean";
import { diagramProblem } from "@/utils/diagram";
import { recordProblem } from "@/utils/problems";
import type { VerifyContext } from "@/stages/publish";

import type {
  Block,
  Conflict,
  DocPage,
  DocPlan,
  DocumentModel,
  Fact,
  PageDoc,
  ScreenTaskSource,
  SectionDoc,
  SectionPlan,
} from "@/types/index";

const WRITE_PROMPT_VERSION = 36;
/** The What's New prompt has its own version, so changing it leaves the pages' drafts cached. */
const WHATS_NEW_PROMPT_VERSION = 3;
/** Facts a task call sees: the ones that can explain a screen. */
const TASK_FACT_TYPES = new Set<Fact["type"]>([
  "ui",
  "configuration",
  "workflow",
  "rule",
]);
const TASK_MAX_FACTS = 80;
/** Buttons that never finish a task. */
const SECONDARY_BUTTON =
  /^(cancel|back|previous|next|close|delete|edit|add|reset|filter|validate|pattern)$/i;

type Task = {
  title: string;
  intro: { text: string; factIds: string[] } | null;
  fields: Array<{ field: number; description: string | null; factIds: string[] }>;
  result: { text: string; factIds: string[] } | null;
};

/**
 * A task built from one screen: its title, how to open it, what to fill in and
 * what happens. Steps, labels and required markers come from the app's code;
 * only the title and the descriptions come from the model, and those cite facts.
 */
/** Fields that mean the same on every Mifos form, for rows the facts say nothing about. */
const COMMON_FIELDS: Record<string, string> = {
  note: "Enter an optional note.",
  "external id": "Enter an optional reference from another system.",
};

function taskBlocks(screen: ScreenTaskSource, task: Task): Block[] {
  const chosen = [...new Map(task.fields.map((f) => [f.field, f])).values()]
    .filter((f) => screen.fields[f.field - 1])
    .sort((a, b) => a.field - b.field);
  const submit =
    screen.buttons.find((b) => /^submit$/i.test(b)) ??
    screen.buttons.find((b) => !SECONDARY_BUTTON.test(b));
  const inForm = screen.buttons.some((b) => /^next$/i.test(b));
  const finish = !screen.fields.length
    ? null
    : submit
      ? `Enter the details${chosen.length ? " described below" : ""}, then select **${submit}**.`
      : inForm
        ? `Set the fields${chosen.length ? " described below" : ""}, then select **Next** to continue through the form and save it at the end.`
        : null;
  const steps = screen.openSteps.length
    ? [...screen.openSteps, ...(finish ? [finish] : [])]
    : [];
  if (!steps.length && !chosen.length) return [];

  const described = chosen.some((f) => f.description?.trim());
  const blocks: Block[] = [
    { type: "heading", text: task.title.trim(), factIds: [], fromScreen: true },
  ];
  if (task.intro?.text.trim())
    blocks.push({
      type: "paragraph",
      text: cleanText(task.intro.text),
      factIds: task.intro.factIds,
      fromScreen: true,
    });
  if (steps.length)
    blocks.push({ type: "steps", items: steps, factIds: [], fromScreen: true });
  if (chosen.length) {
    blocks.push({
      type: "table",
      headers: described ? ["Field", "Required", "Description"] : ["Field", "Required"],
      rows: chosen.map((f) => {
        const field = screen.fields[f.field - 1]!;
        const label = field.group
          ? `${field.label} (${field.group.replace(/[-/]/g, " ")})`
          : field.label;
        const row = [label, field.required ? "Yes" : "No"];
        const description =
          cleanText(f.description?.trim() ?? "") ||
          COMMON_FIELDS[field.label.toLowerCase()] ||
          "";
        return described ? [...row, description] : row;
      }),
      factIds: [
        ...new Set(chosen.flatMap((f) => (f.description?.trim() ? f.factIds : []))),
      ],
      fromScreen: true,
    });
  }
  if (task.result?.text.trim())
    blocks.push({
      type: "paragraph",
      text: cleanText(task.result.text),
      factIds: task.result.factIds,
      fromScreen: true,
    });
  return blocks;
}

/** Scenario facts per worked-example call; a section with more gets several calls, none dropped. */
/**
 * Scenario facts per worked-example call. Scenario facts are short, so even a
 * very large section's scenarios fit one call; one call keeps it to a few
 * examples for the whole section instead of a few per batch.
 */
const EXAMPLE_BATCH_FACTS = 1500;
/** A topic with at least this many workflow facts describes a flow worth a diagram. */
const DIAGRAM_MIN_WORKFLOW_FACTS = 3;

/** Written blocks keyed by a hash of everything the call saw. */
type Draft = { blocks: Block[]; conflicts: Conflict[]; leftOut?: string[] };
type WriteCache = Record<string, Draft>;

export type RawBlock = {
  type: Block["type"];
  text: string | null;
  items: string[] | null;
  headers: string[] | null;
  rows: string[][] | null;
  diagram: Block["diagram"] | null;
  factIds: string[];
};

/** Turns a model block into a page block; internal references are removed from all text. */
export function toBlock(raw: RawBlock): Block {
  const items = raw.items?.map((item) => item.trim()).filter(Boolean) ?? [];
  // A list the model filled with text instead of items is a paragraph.
  const type =
    (raw.type === "steps" || raw.type === "bullets") && !items.length && raw.text?.trim()
      ? "paragraph"
      : raw.type;
  const block: Block = { type, factIds: [...new Set(raw.factIds)] };
  if (raw.text != null) block.text = cleanText(raw.text);
  if (type === "steps" || type === "bullets") block.items = items.map(cleanText);
  if (raw.headers != null) block.headers = raw.headers.map(cleanText);
  if (raw.rows != null) {
    // Rows are padded or trimmed to the header width so the table renders.
    const width = raw.headers?.length ?? 0;
    block.rows = width
      ? raw.rows.map((row) =>
          [...row.map(cleanText), ...Array(width).fill("")].slice(0, width)
        )
      : raw.rows;
  }
  if (raw.diagram != null) block.diagram = raw.diagram;
  return block;
}

/**
 * Writes every planned section from the plan: one call per topic (one topic
 * for a small section), plus worked-example calls when the section has
 * example scenarios. Quality problems are left to the Review stage. A section
 * whose call fails after retries is not written and is listed in needs-review.md.
 */
export async function writeDocumentation(
  featureId: string,
  projectName: string,
  pages: DocPage[],
  plan: DocPlan,
  ctx: VerifyContext,
  onProgress?: (message: string) => void
): Promise<{ model: DocumentModel; failedSections: number }> {
  const cachePath = stageFile(featureId, "write-cache.json");
  const cache: WriteCache = existsSync(cachePath)
    ? await readJson<WriteCache>(cachePath)
    : {};
  const nextCache: WriteCache = {};
  const saver = cacheSaver(cachePath, () => ({ ...cache, ...nextCache }));
  const pool = pLimit(LLM_CONCURRENCY);

  const planByKey = new Map<string, SectionPlan>(
    plan.pages.flatMap((page) => page.sections.map((s) => [s.key, s] as const))
  );
  // a screen shared by several sections gets its task once; the others link to it
  const screenOwner = new Map<string, string>();
  for (const page of pages)
    for (const s of page.sections)
      for (const screen of s.screens ?? [])
        if (!screenOwner.has(screen.folder)) screenOwner.set(screen.folder, s.key);
  const labelByKey = new Map(
    pages.flatMap((page) =>
      page.sections.map((s) => [s.key, `${page.title} › ${s.title}`] as const)
    )
  );

  /** Runs one cached call; the cache key is everything that decides the answer. */
  const cached = async (key: unknown, run: () => Promise<Draft>): Promise<Draft> => {
    const hash = sha256(JSON.stringify([WRITE_PROMPT_VERSION, key]));
    const draft = cache[hash] ?? (await pool(run));
    nextCache[hash] = draft;
    saver.save();
    return draft;
  };

  const scenarioName = (fact: Fact) => {
    const unit = ctx.unitsById.get(fact.unitId);
    return (
      (unit && ctx.exampleTitles?.[`${unit.origin.file}#${unit.origin.sheet}`]) ??
      unit?.origin.sheet ??
      unit?.title ??
      "example"
    );
  };

  const writeSection = async (page: DocPage, index: number): Promise<SectionDoc> => {
    const section = page.sections[index]!;
    const planned = planByKey.get(section.key)!;
    const seeAlso = [
      ...new Set(
        [
          ...planned.crossRefs.map((ref) => ref.ownerKey),
          ...(planned.links ?? []),
        ].filter((key) => key !== section.key)
      ),
    ];
    const screens = (section.screens ?? []).filter(
      (s) => screenOwner.get(s.folder) === section.key
    );
    const sharedOwners = (section.screens ?? [])
      .map((s) => screenOwner.get(s.folder)!)
      .filter((key) => key !== section.key && !seeAlso.includes(key));
    const base = {
      key: section.key,
      slug: section.slug,
      title: section.title,
      seeAlso: [...seeAlso, ...new Set(sharedOwners)],
    };
    if (planned.stub)
      return { ...base, stub: true, stubReason: planned.stubReason, blocks: [] };

    const factsOf = (ids: string[]) => ids.map((id) => ctx.factsById.get(id)!);
    const context = {
      projectName,
      audience: page.audience,
      pageTitle: page.title,
      sectionTitle: section.title,
      otherSections: page.sections.filter((_, i) => i !== index).map((s) => s.title),
      coveredElsewhere: seeAlso.map((key) => labelByKey.get(key) ?? key),
    };

    // What's New: release notes for one area, from its change facts.
    if (section.kind === "whats_new") {
      const facts = factsOf(planned.topics[0]!.factIds);
      onProgress?.(`Writing What's New / ${section.title} (${facts.length} changes)`);
      const draft = await cached(
        {
          whatsNew: WHATS_NEW_PROMPT_VERSION,
          audience: page.audience,
          area: section.title,
          facts: facts.map((f) => [f.id, f.statement]),
        },
        async () => {
          const result = await callStructured({
            messages: whatsNewMessages({
              projectName,
              audience: page.audience,
              areaTitle: section.title,
              facts,
            }),
            schema: sectionDraftSchema(planned.topics[0]!.factIds),
            name: "section_draft",
            label: `Write ${section.key}`,
            effort: "medium",
          });
          return {
            blocks: result.blocks.map(toBlock),
            conflicts: result.conflicts,
            leftOut: result.leftOut,
          };
        }
      );
      // every release note cites a change; a lead-in left with no items (all its facts left out) says nothing
      const blocks = draft.blocks.filter(
        (block) =>
          block.factIds.length &&
          (block.type !== "paragraph" || !block.text?.trim().endsWith(":"))
      );
      return {
        ...base,
        stub: false,
        blocks,
        conflicts: draft.conflicts,
        leftOut: draft.leftOut,
      };
    }

    // Tasks: one per screen the section explains; a failed call costs only that task.
    const taskFacts = planned.topics
      .flatMap((topic) => factsOf(topic.factIds))
      .filter((f) => TASK_FACT_TYPES.has(f.type))
      .slice(0, TASK_MAX_FACTS);
    const tasks = await Promise.all(
      screens.map((screen) =>
        cached(
          {
            task: true,
            sectionTitle: section.title,
            screen,
            facts: taskFacts.map((f) => [f.id, f.statement]),
          },
          async () => {
            const result: Task = await callStructured({
              messages: taskMessages({
                projectName,
                sectionTitle: section.title,
                screenName: screen.folder.split("/").pop()!.replace(/-/g, " "),
                fields: screen.fields,
                buttons: screen.buttons,
                text: screen.text,
                facts: taskFacts,
              }),
              schema: screenTaskSchema(
                screen.fields.length,
                taskFacts.map((f) => f.id)
              ),
              name: "screen_task",
              label: `Write task ${section.key} / ${screen.folder.split("/").pop()}`,
              effort: "low",
            });
            return { blocks: taskBlocks(screen, result), conflicts: [] };
          }
        ).then(
          (draft) => draft.blocks,
          (error) => {
            recordProblem(
              "Write",
              `${section.key}: task for ${screen.folder} not written after retries (${error instanceof Error ? error.message : error})`
            );
            return [] as Block[];
          }
        )
      )
    );
    const taskList = tasks.flat();

    // One call per topic; topics are independent, so they run in parallel.
    const titled = planned.topics.length > 1 || taskList.length > 0;
    const topicBlocks = await Promise.all(
      planned.topics
        .map(async (topic) => {
          const facts = factsOf(topic.factIds);
          const topicContext = {
            ...context,
            topicTitle: titled ? topic.title : null,
            otherTopics: titled
              ? planned.topics.filter((t) => t !== topic).map((t) => t.title ?? "")
              : [],
          };
          onProgress?.(
            `Writing ${page.title} / ${section.title}${topic.title ? ` / ${topic.title}` : ""} (${facts.length} facts)`
          );
          const { blocks, conflicts, leftOut } = await cached(
            { ...topicContext, facts: facts.map((f) => [f.id, f.type, f.statement]) },
            async () => {
              // the whole topic in one call; halved only when the answer does not fit
              const drafts = await inOneCall(facts, async (part) => {
                const result = await callStructured({
                  messages: sectionWriteMessages({ ...topicContext, facts: part }),
                  schema: sectionDraftSchema(part.map((f) => f.id)),
                  name: "section_draft",
                  label: `Write ${section.key}${topic.title ? ` / ${topic.title}` : ""} (${part.length} facts)`,
                  effort: "medium",
                });
                return [
                  {
                    blocks: result.blocks.map(toBlock),
                    conflicts: result.conflicts,
                    leftOut: result.leftOut,
                  },
                ];
              });
              return {
                blocks: drafts.flatMap((d) => d.blocks),
                conflicts: drafts.flatMap((d) => d.conflicts),
                leftOut: drafts.flatMap((d) => d.leftOut),
              };
            }
          );
          const heading: Block[] =
            titled && topic.title && blocks.length
              ? [{ type: "heading", text: topic.title, factIds: [] }]
              : [];
          // a topic describing a flow also gets a diagram; a failed call costs only the diagram
          const workflow = facts.filter((f) => f.type === "workflow").length;
          const diagram =
            workflow < DIAGRAM_MIN_WORKFLOW_FACTS
              ? []
              : await cached(
                  {
                    diagram: true,
                    ...topicContext,
                    facts: facts.map((f) => [f.id, f.statement]),
                  },
                  async () => {
                    const result = await callStructured({
                      messages: diagramMessages({
                        projectName,
                        audience: page.audience,
                        sectionTitle: section.title,
                        topicTitle: topicContext.topicTitle,
                        facts: facts.map((f) => ({ id: f.id, statement: f.statement })),
                      }),
                      schema: topicDiagramSchema(topic.factIds),
                      name: "topic_diagram",
                      label: `Write diagram ${section.key}${topic.title ? ` / ${topic.title}` : ""}`,
                      effort: "medium",
                    });
                    const block: Block = {
                      type: "diagram",
                      diagram: result.diagram ?? undefined,
                      factIds: [...new Set(result.factIds)],
                    };
                    // too small to draw: nothing to show, not a failure (and cached, so it is not asked again)
                    if (result.diagram && result.diagram.nodes.length < 3)
                      return { blocks: [], conflicts: [] };
                    const problem = result.diagram
                      ? diagramProblem(result.diagram)
                      : null;
                    // not cached: the next run draws it again
                    if (problem) throw new Error(`the diagram ${problem}`);
                    return { blocks: result.diagram ? [block] : [], conflicts: [] };
                  }
                ).then(
                  (draft) => draft.blocks,
                  (error) => {
                    recordProblem(
                      "Write",
                      `${section.key}: diagram not drawn after retries (${error instanceof Error ? error.message : error})`
                    );
                    return [];
                  }
                );
          return {
            blocks: [...heading, ...blocks, ...diagram],
            conflicts,
            leftOut,
          } as Draft;
        })
        .map((written, i) =>
          // a failed topic costs that topic, never the rest of the section; re-run retries it
          written.catch((error) => {
            recordProblem(
              "Write",
              `${section.key}${planned.topics[i]!.title ? ` / ${planned.topics[i]!.title}` : ""}: not written after retries (${error instanceof Error ? error.message : error})`
            );
            return { blocks: [], conflicts: [] } as Draft;
          })
        )
    );

    // Spreadsheet scenarios become textbook-style examples with simple numbers:
    // the sheets show which cases matter, not figures to copy. Every scenario
    // fact is used; a large set is split across calls by size.
    const byScenario = new Map<string, Fact[]>();
    for (const fact of factsOf(planned.exampleFacts))
      byScenario.set(scenarioName(fact), [
        ...(byScenario.get(scenarioName(fact)) ?? []),
        fact,
      ]);
    const batches: Array<Array<{ name: string; facts: Fact[] }>> = [];
    let current: Array<{ name: string; facts: Fact[] }> = [];
    let size = 0;
    for (const [name, list] of byScenario) {
      if (current.length && size + list.length > EXAMPLE_BATCH_FACTS) {
        batches.push(current);
        current = [];
        size = 0;
      }
      current.push({ name, facts: list });
      size += list.length;
    }
    if (current.length) batches.push(current);

    const rules = planned.topics
      .flatMap((topic) => factsOf(topic.factIds))
      .filter((f) => f.type === "calculation" || f.type === "rule")
      .map((f) => f.statement);
    const examples = await Promise.all(
      batches.map((scenarios) =>
        // a failed examples call costs those examples, never the section's text
        cached(
          {
            examples: true,
            audience: page.audience,
            sectionTitle: section.title,
            scenarios: scenarios.map((s) => [
              s.name,
              s.facts.map((f) => [f.id, f.statement]),
            ]),
          },
          async () => {
            const result = await callStructured({
              messages: exampleMessages({
                projectName,
                audience: page.audience,
                sectionTitle: section.title,
                scenarios: scenarios.map((s) => ({
                  name: s.name,
                  facts: s.facts.map((f) => ({ id: f.id, statement: f.statement })),
                })),
                rules,
              }),
              schema: sectionDraftSchema(
                scenarios.flatMap((s) => s.facts.map((f) => f.id))
              ),
              name: "worked_examples",
              label: `Write examples ${section.key}`,
              effort: "medium",
              reasoning: true,
            });
            return {
              blocks: result.blocks
                .filter((raw) => raw.type === "paragraph" || raw.type === "table")
                .map((raw) => ({ ...toBlock(raw), illustrative: true })),
              conflicts: [],
            };
          }
        ).catch((error) => {
          recordProblem(
            "Write",
            `${section.key}: worked examples not written after retries (${error instanceof Error ? error.message : error})`
          );
          return { blocks: [], conflicts: [] } as Draft;
        })
      )
    );
    const exampleList = examples.flatMap((draft) => draft.blocks);
    // a section can be all examples (no prose topics); it fails only when nothing was written
    if (
      !topicBlocks.some((topic) => topic.blocks.length) &&
      !exampleList.length &&
      !taskList.length
    )
      throw new Error("nothing could be written for the section");
    const exampleBlocks: Block[] = exampleList.length
      ? [
          ...(titled
            ? [{ type: "heading" as const, text: "Worked examples", factIds: [] }]
            : []),
          ...exampleList,
        ]
      : [];

    // the first topic introduces the feature; the tasks follow it, then the details
    const [first, ...rest] = topicBlocks.map((topic) => topic.blocks);
    return {
      ...base,
      stub: false,
      blocks: [...(first ?? []), ...taskList, ...rest.flat(), ...exampleBlocks],
      leftOut: topicBlocks.flatMap((topic) => topic.leftOut ?? []),
      // a conflict is real only when the text leaves out a fact that is not a
      // rewording of one it states
      conflicts: topicBlocks.flatMap((topic) => {
        const cited = topic.blocks
          .flatMap((block) => block.factIds)
          .map((id) => ctx.factsById.get(id)?.statement ?? "");
        return topic.conflicts.filter((conflict) =>
          factsOf(conflict.factIds).some(
            (fact) => !cited.some((statement) => sameClaim(fact.statement, statement))
          )
        );
      }),
    };
  };

  let failed = 0;
  let done = 0;
  const total = pages.reduce((sum, page) => sum + page.sections.length, 0);
  const pageDocs: PageDoc[] = await Promise.all(
    pages.map(async (page) => ({
      audience: page.audience,
      title: page.title,
      route: page.route,
      slug: page.slug,
      subDir: page.subDir,
      sidebarRoutes: page.sidebarRoutes,
      sidebarPath: page.sidebarPath,
      sections: await Promise.all(
        page.sections.map(async (section, index): Promise<SectionDoc> => {
          try {
            return await writeSection(page, index);
          } catch (error) {
            // callStructured already retried; nothing cached, so a re-run retries this section
            const message = error instanceof Error ? error.message : String(error);
            failed++;
            recordProblem(
              "Write",
              `${section.key}: not written after retries (${message})`
            );
            return {
              key: section.key,
              slug: section.slug,
              title: section.title,
              stub: true,
              stubReason: `writing failed: ${message}`,
              blocks: [],
              seeAlso: [],
            };
          } finally {
            done++;
            onProgress?.(`Wrote ${done} of ${total} sections.`);
          }
        })
      ),
    }))
  );

  saver.save();
  await saver.flush();
  return { model: { projectName, pages: pageDocs }, failedSections: failed };
}
