import { z } from "zod";

import { BLOCK_TYPES, DIAGRAM_KINDS, FACT_STATUSES, FACT_TYPES } from "@/types/index";

// Structured outputs cap enum sizes, so very large ID sets fall back to free
// strings; the deterministic checks downstream still reject unknown IDs.
const MAX_ENUM_VALUES = 300;

function idSchema(ids: string[]) {
  return ids.length > 0 && ids.length <= MAX_ENUM_VALUES
    ? z.enum(ids as [string, ...string[]])
    : z.string();
}

export const EXCLUDE_SECTION = "__exclude__";
/** A value from one worked example: kept as reference for the illustrative examples, not prose. */
export const EXAMPLE_SECTION = "__example__";

/**
 * Headings come from the plan's topics and steps from the app's screens; both
 * are built in code, never written by the model.
 */
type WritableBlockType = Exclude<(typeof BLOCK_TYPES)[number], "heading" | "steps">;
const WRITABLE_BLOCK_TYPES = BLOCK_TYPES.filter(
  (type) => type !== "heading" && type !== "steps"
) as [WritableBlockType, ...WritableBlockType[]];

/**
 * Facts for a batch of units. Row references are only constrained to an enum
 * for a single unit; across units they collide ("R12") and are checked per unit.
 */
export function extractionSchema(
  unitIds: string[],
  rowRefs: string[],
  lineIds: string[]
) {
  return z.object({
    facts: z.array(
      z.object({
        unitId: idSchema(unitIds).describe(
          "The id of the source unit the fact comes from."
        ),
        type: z.enum(FACT_TYPES),
        statement: z
          .string()
          .describe(
            "One self-contained claim. Copy identifiers, numbers and labels exactly."
          ),
        lines: z
          .array(idSchema(lineIds))
          .describe(
            'Numbers of the source lines that support the statement, e.g. ["L12", "L13"]. Empty when rowRefs prove it.'
          ),
        rowRefs: z
          .array(unitIds.length === 1 && rowRefs.length ? idSchema(rowRefs) : z.string())
          .describe(
            "Row locators from the Row column of a source table. Empty for prose."
          ),
        status: z.enum(FACT_STATUSES),
      })
    ),
  });
}

export function planSchema(factIds: string[], sectionSlugs: string[]) {
  return z.object({
    assignments: z.array(
      z.object({
        factId: idSchema(factIds),
        section: z.enum([EXCLUDE_SECTION, EXAMPLE_SECTION, ...sectionSlugs]),
        reason: z
          .string()
          .nullable()
          .describe(`Required when section is "${EXCLUDE_SECTION}"; otherwise null.`),
      })
    ),
  });
}

/** The verdict on one conflict Write reported. */
export const conflictCheckSchema = z.object({
  kind: z
    .enum(["contradiction", "different_conditions", "bug_or_old_behaviour", "same_claim"])
    .describe("contradiction only when both cannot be true for the same case."),
  obsolete: z
    .array(z.number().int())
    .describe(
      "Numbers of the statements that describe a bug, test scenario, old behaviour or proposal; empty when none do."
    ),
});

const diagramSchema = z.object({
  kind: z.enum(DIAGRAM_KINDS),
  nodes: z.array(z.object({ id: z.string(), label: z.string() })),
  edges: z.array(
    z.object({ from: z.string(), to: z.string(), label: z.string().nullable() })
  ),
});

/** One diagram for a topic, or null when its facts describe no flow. */
export function topicDiagramSchema(factIds: string[]) {
  return z.object({
    diagram: diagramSchema.nullable(),
    factIds: z.array(idSchema(factIds)),
  });
}

export const repeatsSchema = z.object({
  repeats: z.array(
    z.object({
      id: z.string().describe("The repeating sentence, such as S7."),
      sameAs: z.string().describe("The earlier sentence that already says it."),
    })
  ),
});

export function sectionDraftSchema(factIds: string[]) {
  return z.object({
    conflicts: z
      .array(
        z.object({
          factIds: z.array(idSchema(factIds)),
          note: z.string().describe("What the facts disagree on, in one sentence."),
        })
      )
      .describe(
        "Decided before writing: facts that cannot both be true; empty when none do."
      ),
    leftOut: z
      .array(idSchema(factIds))
      .describe(
        "Facts not written: they only repeat another fact, belong to a different feature, or describe history, plans, status, tests or bugs."
      ),
    blocks: z.array(
      z.object({
        type: z.enum(WRITABLE_BLOCK_TYPES),
        text: z.string().nullable(),
        items: z.array(z.string()).nullable(),
        headers: z.array(z.string()).nullable(),
        rows: z.array(z.array(z.string())).nullable(),
        diagram: diagramSchema.nullable(),
        factIds: z.array(idSchema(factIds)),
      })
    ),
  });
}

/** For each single-fact topic, the topic it belongs under. */
export const foldSchema = z.object({
  moves: z.array(
    z.object({
      topic: z.string().describe("The single-fact topic, as listed."),
      into: z.string().describe("The listed topic it belongs under."),
    })
  ),
});

/** Groups a section's facts (by their list number) into topics, each fact in exactly one. */
export const outlineSchema = z.object({
  topics: z.array(
    z.object({
      title: z.string().describe("A short heading a reader would look for."),
      facts: z
        .array(z.number().int())
        .describe("List numbers of the facts in this topic."),
    })
  ),
});

/** A task for one screen: what code cannot know (title, which fields matter, what they mean). */
export function screenTaskSchema(fieldCount: number, factIds: string[]) {
  const cited = z.array(idSchema(factIds));
  return z.object({
    title: z.string(),
    intro: z.object({ text: z.string(), factIds: cited }).nullable(),
    fields: z.array(
      z.object({
        field: z.number().int().min(1).max(Math.max(fieldCount, 1)),
        description: z.string().nullable(),
        factIds: cited,
      })
    ),
    result: z.object({ text: z.string(), factIds: cited }).nullable(),
  });
}
