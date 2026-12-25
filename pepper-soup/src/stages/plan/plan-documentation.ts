import { existsSync } from "fs";
import pLimit from "p-limit";
import { inOneCall } from "@/llm/structured";
import { stageFile } from "@/config/index";
import { cacheSaver, readJson } from "@/utils/files";
import { needsTable, sha256, statementKey } from "@/utils/units";
import { recordProblem } from "@/utils/problems";
import type { DocPage, DocPlan, Fact, PagePlan, SectionPlan } from "@/types/index";
import {
  OUTLINE_PROMPT_VERSION,
  PLAN_CONCURRENCY,
  PLAN_PROMPT_VERSION,
  SECTION_BATCH_SIZE,
  TOPIC_SIZE,
  TYPE_ORDER,
  applyDecision,
  classifyBatch,
  placeWebinarFacts,
  preExclusion,
  rescueStrays,
} from "@/stages/plan/placement";
import type {
  Decision,
  OutlineCache,
  PlanCache,
  SectionState,
} from "@/stages/plan/placement";
import { outlineInChunks } from "@/stages/plan/topics";

/**
 * Decides what each section is written from. Nothing is dropped for size.
 * 1. Settled in code: incomplete and wrong-audience facts are excluded, and
 *    spreadsheet rows go straight to the section's worked examples.
 * 2. The model routes every other fact: keep (written as prose), example
 *    (a value from one worked example, used for the examples), or exclude with a reason.
 * 3. A statement repeated word for word (several tickets or workbook copies) is written once.
 * 4. Each fact is owned by the first section that keeps it; later sections link to it.
 * 5. A section with more than TOPIC_SIZE facts is outlined into topics.
 */
export async function planDocumentation(
  featureId: string,
  projectName: string,
  pages: DocPage[],
  facts: Fact[],
  /** Team or client names that never belong in the docs ("PP"); facts naming them are excluded. */
  internalNames: readonly string[],
  onProgress?: (message: string) => void
): Promise<DocPlan> {
  const escaped = internalNames.map((name) =>
    name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  );
  const internalName = escaped.length
    ? new RegExp(`\\b(?:${escaped.join("|")})\\b`)
    : null;
  const cachePath = stageFile(featureId, "plan-cache.json");
  const cache: PlanCache = existsSync(cachePath)
    ? await readJson<PlanCache>(cachePath)
    : {};
  const nextCache: PlanCache = {};

  const factsByUnit = new Map<string, Fact[]>();
  for (const fact of facts) {
    factsByUnit.set(fact.unitId, [...(factsByUnit.get(fact.unitId) ?? []), fact]);
  }

  const state = new Map<string, SectionState>();
  const jobs: Array<{ label: string; run: () => Promise<void> }> = [];
  let reused = 0;

  for (const page of pages) {
    for (const section of page.sections) {
      const s: SectionState = {
        kept: [],
        examples: [],
        changes: [],
        excluded: new Map(),
      };
      state.set(section.key, s);
      if (section.confidence?.toLowerCase() === "low") continue;

      const context = JSON.stringify({
        v: PLAN_PROMPT_VERSION,
        audience: page.audience,
        title: page.title,
        section: [section.slug, section.title, section.summary],
      });
      const apply = (fact: Fact, decision: Decision) => {
        if (decision.route === "exclude")
          s.excluded.set(fact.id, decision.reason ?? "excluded");
        else applyDecision(s, fact, decision.route);
      };
      const toClassify: Array<{ fact: Fact; key: string; hash: string }> = [];
      for (const fact of section.unitIds.flatMap((id) => factsByUnit.get(id) ?? [])) {
        const reason = preExclusion(fact, page.audience, internalName);
        if (reason) s.excluded.set(fact.id, reason);
        else if (needsTable(fact)) s.examples.push(fact);
        else {
          const key = `${section.key}\0${fact.id}`;
          const hash = sha256(`${context}\0${fact.type}\0${fact.statement}`);
          const hit = cache[key]?.hash === hash ? cache[key] : undefined;
          if (hit?.route) {
            nextCache[key] = hit;
            apply(fact, hit);
            reused++;
          } else toClassify.push({ fact, key, hash });
        }
      }

      // Workbook copies repeat the same statement many times: each distinct
      // statement is classified once and its decision applies to every copy.
      const copies = new Map<string, typeof toClassify>();
      for (const item of toClassify) {
        const claim = statementKey(item.fact.statement);
        copies.set(claim, [...(copies.get(claim) ?? []), item]);
      }
      // similar wording sorts together, so a batch sees the repeats it should leave out
      const groups = [...copies.values()].sort((x, y) =>
        statementKey(x[0]!.fact.statement).localeCompare(
          statementKey(y[0]!.fact.statement)
        )
      );

      const sectionPage = { ...page, sections: [section] };
      // parallel batches of similar-sounding facts keep placement fast and let repeats meet; a batch is halved only if its answer does not fit
      for (let i = 0; i < groups.length; i += SECTION_BATCH_SIZE) {
        const batch = groups.slice(i, i + SECTION_BATCH_SIZE);
        jobs.push({
          label: `${section.key} (${batch.length} facts)`,
          run: async () => {
            const decisions = new Map(
              await inOneCall(batch, async (part) => [
                ...(await classifyBatch(
                  projectName,
                  sectionPage,
                  part.map((group) => group[0]!.fact)
                )),
              ])
            );
            for (const group of batch) {
              const decision = decisions.get(group[0]!.fact.id);
              if (!decision) continue;
              for (const { fact, key, hash } of group) {
                nextCache[key] = { ...decision, hash };
                apply(fact, decision);
              }
            }
          },
        });
      }
    }
  }

  onProgress?.(
    `${reused} decisions cached; classifying the rest in ${jobs.length} calls...`
  );
  const limit = pLimit(PLAN_CONCURRENCY);
  const saver = cacheSaver(cachePath, () => nextCache);
  let done = 0;
  await Promise.all(
    jobs.map((job) =>
      limit(async () => {
        try {
          await job.run();
        } catch (error) {
          // callStructured already retried; finished batches are cached, so a re-run resumes here
          recordProblem(
            "Plan",
            `${job.label}: not classified after retries (${error instanceof Error ? error.message : error})`
          );
        }
        onProgress?.(`Planned ${++done}/${jobs.length} batches`);
        saver.save();
      })
    )
  );
  await rescueStrays(projectName, pages, facts, state, cache, nextCache, onProgress);
  await placeWebinarFacts(
    projectName,
    pages,
    facts,
    internalName,
    state,
    cache,
    nextCache,
    onProgress
  );
  saver.save();
  await saver.flush();

  const order = new Map(facts.map((fact, i) => [fact.id, i]));
  const sorted = (list: Fact[]) =>
    [...list].sort(
      (a, b) =>
        TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) ||
        order.get(a.id)! - order.get(b.id)!
    );

  // Ownership: of the sections of an audience that keep a fact, the most specific one
  // (the one keeping the fewest facts) owns it, so an overview does not swallow the
  // details its own sections cover; the others link to it.
  const ownerOf = new Map<string, string>();
  const keptCount = (key: string) =>
    state.get(key)!.kept.length + state.get(key)!.examples.length;
  for (const page of pages)
    for (const section of page.sections) {
      if (section.confidence?.toLowerCase() === "low") continue;
      const s = state.get(section.key)!;
      for (const fact of [...s.kept, ...s.examples]) {
        const key = `${page.audience}\0${fact.id}`;
        const current = ownerOf.get(key);
        if (!current || keptCount(section.key) < keptCount(current))
          ownerOf.set(key, section.key);
      }
    }
  const plans: PagePlan[] = pages.map((page) => {
    const excluded = new Map<string, string>();
    const sections: SectionPlan[] = page.sections.map((section) => {
      const s = state.get(section.key)!;
      s.excluded.forEach((reason, id) => excluded.set(id, reason));
      const plan: SectionPlan = {
        key: section.key,
        owned: [],
        topics: [],
        exampleFacts: [],
        changeFacts: [],
        crossRefs: [],
        stub: false,
      };
      if (section.confidence?.toLowerCase() === "low") {
        return { ...plan, stub: true, stubReason: "low-confidence section" };
      }

      const take = (list: Fact[], into: string[]) => {
        const seen = new Set<string>();
        for (const fact of sorted(list)) {
          const claim = statementKey(fact.statement);
          if (seen.has(claim)) {
            excluded.set(fact.id, "the same statement is already in this section");
            continue;
          }
          seen.add(claim);
          const ownerKey = `${page.audience}\0${fact.id}`;
          const owner = ownerOf.get(ownerKey);
          if (owner && owner !== section.key)
            plan.crossRefs.push({ factId: fact.id, ownerKey: owner });
          else {
            plan.owned.push(fact.id);
            into.push(fact.id);
          }
        }
      };
      const prose: string[] = [];
      take(s.kept, prose);
      take(s.examples, plan.exampleFacts);
      // change facts go to the What's New page, never into this section's text
      const changeClaims = new Set<string>();
      for (const fact of sorted(s.changes)) {
        const claim = statementKey(fact.statement);
        if (!changeClaims.has(claim) && changeClaims.add(claim))
          plan.changeFacts.push(fact.id);
      }
      plan.topics = prose.length ? [{ title: null, factIds: prose }] : [];
      if (!prose.length && !plan.exampleFacts.length) {
        plan.stub = true;
        plan.stubReason = "no facts to write from";
      }
      return plan;
    });

    const kept = new Set(
      sections.flatMap((s) => [...s.owned, ...s.crossRefs.map((ref) => ref.factId)])
    );
    return {
      audience: page.audience,
      route: page.route,
      sections,
      excluded: [...excluded]
        .filter(([factId]) => !kept.has(factId))
        .map(([factId, reason]) => ({ factId, reason })),
    };
  });

  // Large sections are outlined into topics so each Write call stays small.
  const outlinePath = stageFile(featureId, "outline-cache.json");
  const outlineCache: OutlineCache = existsSync(outlinePath)
    ? await readJson<OutlineCache>(outlinePath)
    : {};
  const nextOutlines: OutlineCache = {};
  const outlineSaver = cacheSaver(outlinePath, () => ({
    ...outlineCache,
    ...nextOutlines,
  }));
  const factsById = new Map(facts.map((fact) => [fact.id, fact]));
  const toOutline = plans.flatMap((plan, p) =>
    plan.sections
      .map((section, i) => ({
        section,
        page: pages[p]!,
        docSection: pages[p]!.sections[i]!,
      }))
      .filter(
        ({ section }) =>
          !section.stub && (section.topics[0]?.factIds.length ?? 0) > TOPIC_SIZE
      )
  );
  if (toOutline.length)
    onProgress?.(`Outlining ${toOutline.length} large sections into topics...`);
  await Promise.all(
    toOutline.map(({ section, page, docSection }) =>
      limit(async () => {
        const list = section.topics[0]!.factIds.map((id) => factsById.get(id)!);
        const key = sha256(
          JSON.stringify([
            OUTLINE_PROMPT_VERSION,
            section.key,
            list.map((f) => [f.id, f.statement]),
          ])
        );

        try {
          const topics =
            outlineCache[key] ??
            (await outlineInChunks(projectName, page, docSection.title, list));
          nextOutlines[key] = topics;
          outlineSaver.save();
          section.topics = topics;
        } catch (error) {
          // the section is still written, in plain slices of TOPIC_SIZE facts; re-run to outline it
          recordProblem(
            "Plan",
            `${section.key}: outline failed after retries (${error instanceof Error ? error.message : error})`
          );
          const ids = section.topics[0]!.factIds;
          section.topics = [];
          for (let i = 0; i < ids.length; i += TOPIC_SIZE)
            section.topics.push({ title: null, factIds: ids.slice(i, i + TOPIC_SIZE) });
        }
      })
    )
  );
  outlineSaver.save();
  await outlineSaver.flush();

  return { pages: plans };
}
