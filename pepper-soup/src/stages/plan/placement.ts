import pLimit from "p-limit";
import { callStructured } from "@/llm/structured";
import { EXAMPLE_SECTION, EXCLUDE_SECTION, planSchema } from "@/llm/schemas";
import {
  AUDIENCE_NOTE,
  planMessages,
  RESCUE_NOTE,
  rescueMessages,
  WEBINAR_NOTE,
} from "@/llm/prompts";
import { needsTable, SAME_CLAIM, sha256, statementKey } from "@/utils/units";
import { recordProblem } from "@/utils/problems";
import type { Audience, DocPage, DocSection, Fact } from "@/types/index";

export const PLAN_PROMPT_VERSION = 19;
export const OUTLINE_PROMPT_VERSION = 14;

/**
 * Facts per placement call across many sections (strays, webinar facts). Set by
 * the answer's size: each placement is a few dozen tokens of the 32k output cap.
 */
const PLAN_BATCH_SIZE = 150;
/** Facts per placement call within one section; batches run in parallel, which keeps Plan fast. */
export const SECTION_BATCH_SIZE = 150;
export const PLAN_CONCURRENCY = 24;

/**
 * Most facts one Write call works from. A section with more is outlined into
 * topics of about this size; every fact stays, each topic is written on its own.
 */
export const TOPIC_SIZE = 30;

/** Section order for the facts a topic is written from. */
export const TYPE_ORDER: Fact["type"][] = [
  "change",
  "rule",
  "configuration",
  "ui",
  "workflow",
  "api",
  "calculation",
  "example",
];

type Route = "keep" | "example" | "exclude";
export type Decision = { route: Route; reason: string | null; section?: string };
/** One decision per (section, fact), keyed by both; facts already decided are never re-sent. */
export type PlanCache = Record<string, Decision & { hash: string }>;
/** Topics per section, keyed by section and the hash of its facts. */
export type OutlineCache = Record<
  string,
  Array<{ title: string | null; factIds: string[] }>
>;

/** Exclusions that need no model: incomplete facts, and API detail for end users. */
const INCOMPLETE = "status is incomplete; missing a value it needs";
const INTERNAL = "mentions an internal team or client name";
export function preExclusion(
  fact: Fact,
  audience: Audience,
  internalName: RegExp | null
): string | null {
  if (internalName?.test(fact.statement)) return INTERNAL;
  if (fact.status === "incomplete") return INCOMPLETE;
  if (audience === "end_user" && fact.type === "api")
    return "API detail belongs in the developer reference";
  return null;
}

/** One call per batch; an answer that leaves facts out is asked again by callStructured. */
export async function classifyBatch(
  projectName: string,
  page: DocPage,
  batch: Fact[]
): Promise<Map<string, Decision>> {
  const slug = page.sections[0]!.slug;
  const ids = new Set(batch.map((fact) => fact.id));
  const decide = (result: {
    assignments: Array<{ factId: string; section: string; reason: string | null }>;
  }) => {
    const decided = new Map<string, Decision>();
    for (const raw of result.assignments) {
      if (!ids.has(raw.factId) || decided.has(raw.factId)) continue;
      if (raw.section === slug) decided.set(raw.factId, { route: "keep", reason: null });
      else if (raw.section === EXAMPLE_SECTION)
        decided.set(raw.factId, { route: "example", reason: null });
      else if (raw.section === EXCLUDE_SECTION && raw.reason?.trim())
        decided.set(raw.factId, { route: "exclude", reason: raw.reason.trim() });
    }
    return decided;
  };

  const result = await callStructured({
    messages: planMessages(projectName, page.audience, page.title, page.sections, batch),
    schema: planSchema([...ids], [slug]),
    name: "fact_plan",
    label: `Plan ${page.sections[0]!.key} (${batch.length} facts)`,
    effort: "low",
    // a big call may skip a few facts: they are asked about again on their own below
    check: (answer) => {
      const missing = batch.length - decide(answer).size;
      return missing > batch.length / 10
        ? `${missing} of ${batch.length} facts were not classified`
        : null;
    },
  });
  const decided = decide(result);
  const missed = batch.filter((fact) => !decided.has(fact.id));
  if (missed.length && missed.length < batch.length)
    for (const [id, decision] of await classifyBatch(projectName, page, missed))
      decided.set(id, decision);
  return decided;
}

export type SectionState = {
  kept: Fact[];
  examples: Fact[];
  /** Change facts (before and after an enhancement), for the What's New page. */
  changes: Fact[];
  excluded: Map<string, string>;
};

/** Units from the webinar belong to no epic; their facts are placed by topic. */
const isWebinarFact = (fact: Fact) =>
  fact.unitId.startsWith("slide:") || fact.unitId.startsWith("transcript:");

export function applyDecision(s: SectionState, fact: Fact, route: Route) {
  if (fact.type === "change") s.changes.push(fact);
  else if (route === "example") s.examples.push(fact);
  else if (route === "keep") s.kept.push(fact);
}

/**
 * Offers facts to a set of sections at once; the model places each in the one
 * section it is about, or excludes it. Decisions are cached per fact under
 * `keyPrefix`, and invalidated when the section list or the fact changes.
 */
async function placeFacts(input: {
  projectName: string;
  sections: DocSection[];
  facts: Fact[];
  note: string;
  keyPrefix: string;
  label: string;
  state: Map<string, SectionState>;
  cache: PlanCache;
  nextCache: PlanCache;
}): Promise<void> {
  const { sections, facts, state, cache, nextCache } = input;
  if (!facts.length || !sections.length) return;
  const keys = sections.map((section) => section.key);
  const context = sha256(
    JSON.stringify([
      PLAN_PROMPT_VERSION,
      input.note,
      sections.map((s) => [s.key, s.title, s.summary]),
    ])
  );

  const apply = (fact: Fact, decision: Decision) => {
    const s = decision.section ? state.get(decision.section) : undefined;
    if (s && decision.route !== "exclude") applyDecision(s, fact, decision.route);
  };
  const todo: Array<{ fact: Fact; key: string; hash: string }> = [];
  for (const fact of facts) {
    const key = `${input.keyPrefix}\0${fact.id}`;
    const hash = sha256(`${context}\0${fact.type}\0${fact.statement}`);
    const hit = cache[key]?.hash === hash ? cache[key] : undefined;
    if (hit) {
      nextCache[key] = hit;
      apply(fact, hit);
    } else todo.push({ fact, key, hash });
  }

  const limit = pLimit(PLAN_CONCURRENCY);
  const batches: Array<typeof todo> = [];
  for (let i = 0; i < todo.length; i += PLAN_BATCH_SIZE)
    batches.push(todo.slice(i, i + PLAN_BATCH_SIZE));
  await Promise.all(
    batches.map((batch) =>
      limit(async () => {
        const ids = batch.map((item) => item.fact.id);
        const decide = (result: {
          assignments: Array<{ factId: string; section: string; reason: string | null }>;
        }) => {
          const decided = new Map<string, Decision>();
          for (const raw of result.assignments) {
            if (!ids.includes(raw.factId) || decided.has(raw.factId)) continue;
            if (raw.section === EXCLUDE_SECTION) {
              if (raw.reason?.trim())
                decided.set(raw.factId, { route: "exclude", reason: raw.reason.trim() });
            } else if (raw.section === EXAMPLE_SECTION) {
              // its worked example is in a section that left this value out
              decided.set(raw.factId, {
                route: "exclude",
                reason: "value from a worked example no section uses",
              });
            } else {
              const route: Route = needsTable(
                batch.find((b) => b.fact.id === raw.factId)!.fact
              )
                ? "example"
                : "keep";
              decided.set(raw.factId, { route, reason: null, section: raw.section });
            }
          }
          return decided;
        };
        try {
          const result = await callStructured({
            messages: rescueMessages(
              input.projectName,
              sections,
              batch.map((item) => item.fact),
              input.note
            ),
            schema: planSchema(ids, keys),
            name: "fact_placement",
            label: `${input.label} (${batch.length} facts)`,
            effort: "low",
            check: (answer) => {
              const missing = batch.length - decide(answer).size;
              return missing
                ? `${missing} of ${batch.length} facts were not placed`
                : null;
            },
          });
          const decisions = decide(result);
          for (const { fact, key, hash } of batch) {
            const decision = decisions.get(fact.id);
            if (!decision) continue;
            nextCache[key] = { ...decision, hash };
            apply(fact, decision);
          }
        } catch (error) {
          recordProblem(
            "Plan",
            `${input.label}: ${batch.length} facts not placed after retries (${error instanceof Error ? error.message : error})`
          );
        }
      })
    )
  );
}

/**
 * A fact every section left out as off-topic (or as API detail on an end-user page)
 * may still belong to a section its source was never mapped to. These strays are
 * offered once to every section of the project; the model places each or excludes it.
 */
export async function rescueStrays(
  projectName: string,
  pages: DocPage[],
  facts: Fact[],
  state: Map<string, SectionState>,
  cache: PlanCache,
  nextCache: PlanCache,
  onProgress?: (message: string) => void
): Promise<void> {
  // per audience, like the webinar facts, so each call applies one audience's rules:
  // a fact too technical for the user guide is still offered to the developer reference
  for (const audience of ["end_user", "contributor"] as const) {
    const audienceSections = pages
      .filter((page) => page.audience === audience)
      .flatMap((page) => page.sections);
    const states = audienceSections.map((section) => state.get(section.key)!);
    const placed = new Set<string>();
    const lost = new Set<string>();
    for (const s of states) {
      for (const fact of [...s.kept, ...s.examples]) placed.add(fact.id);
      for (const [id, reason] of s.excluded) {
        if (reason === INCOMPLETE || reason === INTERNAL) lost.add(id);
      }
    }
    const excludedHere = new Set(states.flatMap((s) => [...s.excluded.keys()]));
    const strays = facts.filter(
      (fact) => excludedHere.has(fact.id) && !placed.has(fact.id) && !lost.has(fact.id)
    );
    if (!strays.length) continue;
    onProgress?.(
      `${strays.length} facts kept by no ${audience} section; placing them across those sections...`
    );
    await placeFacts({
      projectName,
      sections: audienceSections.filter(
        (section) => section.confidence?.toLowerCase() !== "low"
      ),
      facts: strays,
      note: `${RESCUE_NOTE}\n${AUDIENCE_NOTE[audience]}`,
      keyPrefix: `rescue\0${audience}`,
      label: `Plan rescue ${audience}`,
      state,
      cache,
      nextCache,
    });
  }
}

/**
 * Webinar facts come from no epic, so no section sees them first: each audience's
 * sections are offered every webinar fact the audience may read.
 */
export async function placeWebinarFacts(
  projectName: string,
  pages: DocPage[],
  facts: Fact[],
  internalName: RegExp | null,
  state: Map<string, SectionState>,
  cache: PlanCache,
  nextCache: PlanCache,
  onProgress?: (message: string) => void
): Promise<void> {
  // a webinar fact that repeats a specification or ticket adds nothing: the source fact is written instead
  const words = (text: string) => new Set(statementKey(text).split(" "));
  const sourceClaims = facts
    .filter((fact) => !isWebinarFact(fact))
    .map((fact) => words(fact.statement));
  const repeats = (fact: Fact) => {
    const own = words(fact.statement);
    return sourceClaims.some((claim) => {
      let shared = 0;
      for (const word of own) if (claim.has(word)) shared++;
      return shared / (own.size + claim.size - shared) >= SAME_CLAIM;
    });
  };
  const webinar = facts.filter(isWebinarFact).filter((fact) => !repeats(fact));
  if (!webinar.length) return;
  for (const audience of ["end_user", "contributor"] as const) {
    const sections = pages
      .filter((page) => page.audience === audience)
      .flatMap((page) =>
        page.sections.filter((section) => section.confidence?.toLowerCase() !== "low")
      );
    const allowed = webinar.filter((fact) => !preExclusion(fact, audience, internalName));
    onProgress?.(
      `Placing ${allowed.length} webinar facts in the ${audience} sections...`
    );
    await placeFacts({
      projectName,
      sections,
      facts: allowed,
      note: `${WEBINAR_NOTE}\n${AUDIENCE_NOTE[audience]}`,
      keyPrefix: `webinar\0${audience}`,
      label: `Plan webinar ${audience}`,
      state,
      cache,
      nextCache,
    });
  }
}
