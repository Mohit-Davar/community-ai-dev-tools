import { callStructured, inOneCall } from "@/llm/structured";
import { foldSchema, outlineSchema } from "@/llm/schemas";
import { foldMessages, outlineMessages } from "@/llm/prompts";
import { statementKey } from "@/utils/units";
import type { DocPage, Fact } from "@/types/index";
import { TOPIC_SIZE } from "@/stages/plan/placement";

/** Groups a large section's facts into topics; every fact must land in exactly one. */
async function outlineSection(
  projectName: string,
  page: DocPage,
  sectionTitle: string,
  facts: Fact[]
): Promise<Array<{ title: string; factIds: string[] }>> {
  const toTopics = (answer: { topics: Array<{ title: string; facts: number[] }> }) => {
    const used = new Set<number>();
    return answer.topics
      .map((topic) => ({
        title: topic.title.trim(),
        factIds: topic.facts
          .filter((n) => n >= 1 && n <= facts.length && !used.has(n) && used.add(n))
          .map((n) => facts[n - 1]!.id),
      }))
      .filter((topic) => topic.title && topic.factIds.length);
  };
  const result = await callStructured({
    messages: outlineMessages(
      projectName,
      page.audience,
      page.title,
      sectionTitle,
      facts,
      TOPIC_SIZE
    ),
    schema: outlineSchema,
    name: "section_outline",
    temperature: 0,
    label: `Plan outline ${sectionTitle} (${facts.length} facts)`,
    effort: "low",
    // a few stray facts are placed below; only a mostly incomplete outline is asked again
    check: (answer) => {
      const placed = toTopics(answer).reduce(
        (sum, topic) => sum + topic.factIds.length,
        0
      );
      return placed < facts.length * 0.9
        ? `${facts.length - placed} of ${facts.length} facts are in no topic`
        : null;
    },
  });
  const topics = toTopics(result);
  if (!topics.length) throw new Error(`${sectionTitle}: the outline has no topics`);

  // A fact the model left out joins the topic of the fact before it in the list
  // (the list is ordered by type and source, so neighbours share a subject).
  const topicOf = new Map<string, number>();
  topics.forEach((topic, i) => topic.factIds.forEach((id) => topicOf.set(id, i)));
  let previous = 0;
  for (const fact of facts) {
    const i = topicOf.get(fact.id);
    if (i === undefined) topics[previous]!.factIds.push(fact.id);
    else previous = i;
  }

  return topics;
}

/**
 * A heading over a single fact is a detail, not a topic. The model names the
 * topic each such fact belongs under; a name it gets wrong (or a failed call)
 * falls back to the topic sharing the most words. Every fact stays.
 */
async function foldSingleFacts(
  projectName: string,
  sectionTitle: string,
  topics: Array<{ title: string; factIds: string[] }>,
  facts: Fact[]
): Promise<Array<{ title: string; factIds: string[] }>> {
  const kept = topics
    .filter((topic) => topic.factIds.length > 1)
    .map((topic) => ({ ...topic, factIds: [...topic.factIds] }));
  const singles = topics.filter((topic) => topic.factIds.length <= 1);
  if (!kept.length || !singles.length) return topics;

  const statement = new Map(facts.map((fact) => [fact.id, fact.statement]));
  const target = new Map<string, string>();
  try {
    const answer = await callStructured({
      messages: foldMessages(
        sectionTitle,
        kept.map((topic) => ({ title: topic.title, facts: topic.factIds.length })),
        singles.map((topic) => ({
          title: topic.title,
          fact: statement.get(topic.factIds[0]!) ?? "",
        }))
      ),
      schema: foldSchema,
      name: "outline_fold",
      label: `Plan fold ${sectionTitle} (${singles.length} topics)`,
      effort: "low",
      temperature: 0,
    });
    for (const move of answer.moves)
      target.set(move.topic.trim().toLowerCase(), move.into.trim().toLowerCase());
  } catch {
    // the word-overlap fallback below still places every fact
  }

  const words = (texts: Array<string | null | undefined>) =>
    new Set(
      texts
        .flatMap((text) => statementKey(text ?? "").split(" "))
        .filter((w) => w.length > 2)
    );
  const keptWords = kept.map((topic) =>
    words([topic.title, ...topic.factIds.map((id) => statement.get(id))])
  );
  for (const single of singles) {
    let home = kept.findIndex(
      (topic) => topic.title.toLowerCase() === target.get(single.title.toLowerCase())
    );
    if (home < 0) {
      const own = words([single.title, ...single.factIds.map((id) => statement.get(id))]);
      let bestScore = -1;
      keptWords.forEach((other, i) => {
        let shared = 0;
        for (const word of own) if (other.has(word)) shared++;
        const score = shared / (own.size + other.size - shared || 1);
        if (score > bestScore) [home, bestScore] = [i, score];
      });
    }
    kept[home]!.factIds.push(...single.factIds);
  }
  return kept;
}

/**
 * Outlines a section of any size. The answer lists every fact by number, so a
 * very large section is outlined in chunks that each fit one answer; topics with
 * the same title in different chunks are merged.
 */
export async function outlineInChunks(
  projectName: string,
  page: DocPage,
  sectionTitle: string,
  facts: Fact[]
): Promise<Array<{ title: string | null; factIds: string[] }>> {
  const outlines = [
    await inOneCall(facts, (part) =>
      outlineSection(projectName, page, sectionTitle, part)
    ),
  ];
  const byTitle = new Map<string, { title: string; factIds: string[] }>();
  for (const topic of outlines.flat()) {
    const key = topic.title.toLowerCase().replace(/\s*\(continued\)$/, "");
    const existing = byTitle.get(key);
    if (existing) existing.factIds.push(...topic.factIds);
    else byTitle.set(key, { title: topic.title, factIds: [...topic.factIds] });
  }
  return foldSingleFacts(projectName, sectionTitle, [...byTitle.values()], facts);
}
