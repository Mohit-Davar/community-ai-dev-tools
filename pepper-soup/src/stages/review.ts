import { existsSync } from "fs";
import pLimit from "p-limit";

import { callStructured } from "@/llm/structured";
import { conflictCheckSchema, repeatsSchema, sectionDraftSchema } from "@/llm/schemas";
import { conflictCheckMessages, repeatsMessages, reviewMessages } from "@/llm/prompts";
import { LLM_CONCURRENCY, stageFile } from "@/config/index";
import { cacheSaver, readJson } from "@/utils/files";
import { sha256 } from "@/utils/units";
import { toBlock } from "@/stages/write";
import { plainIdentifiers } from "@/utils/clean";
import { verifySection, type VerifyContext } from "@/stages/publish";

import type {
  Block,
  Conflict,
  DocPlan,
  DocumentModel,
  PageDoc,
  SectionDoc,
  SectionPlan,
} from "@/types/index";

const REVIEW_PROMPT_VERSION = 5;
/** Bump when the conflict check prompt changes. */
const CONFLICT_PROMPT_VERSION = 1;

/** Fix rounds per topic; a later round runs only when the previous one made progress. */
const REVIEW_ROUNDS = 2;

/** Reviewed blocks keyed by a hash of the draft part and its problems. */
type ReviewCache = Record<string, Block[]>;

/** Splits prose into sentences at ". " before a capital letter. */
const sentencesOf = (text: string) =>
  text.split(/(?<=[.!?])\s+(?=[A-Z])/).filter(Boolean);

/** A sentence of a text block: a paragraph or note sentence, or one bullet item. */
type Sentence = {
  block: number;
  item: number | null;
  part: number;
  text: string;
  context: string;
};

function proseSentences(blocks: Block[]): Sentence[] {
  const out: Sentence[] = [];
  let heading = "";
  blocks.forEach((block, index) => {
    if (block.type === "heading") heading = block.text ?? "";
    if (block.illustrative || block.fromScreen) return;
    if ((block.type === "paragraph" || block.type === "note") && block.text)
      sentencesOf(block.text).forEach((text, part) =>
        out.push({ block: index, item: null, part, text, context: heading })
      );
    // a bullet's lead-in often names the case it applies to ("Under Equal Amortization:")
    if (block.type === "bullets")
      block.items?.forEach((text, item) =>
        out.push({
          block: index,
          item,
          part: 0,
          text,
          context: [heading, block.text].filter(Boolean).join(" › "),
        })
      );
  });
  return out;
}

/** Removes the sentences listed as repeats; an emptied block hands its facts to the sentence it repeated. */
function dropRepeats(
  blocks: Block[],
  sentences: Sentence[],
  repeats: Array<{ id: string; sameAs: string }>
): Block[] {
  const index = (id: string) => Number(id.replace(/^S/i, "")) - 1;
  const gone = new Map<number, number>();
  for (const { id, sameAs } of repeats) {
    const a = index(id);
    const b = index(sameAs);
    if (sentences[a] && sentences[b] && b < a && !gone.has(b)) gone.set(a, b);
  }
  if (!gone.size) return blocks;
  const out = blocks.map((block) => ({ ...block, factIds: [...block.factIds] }));
  const keep = (block: number, item: number | null, part: number) =>
    !sentences.some(
      (s, i) => gone.has(i) && s.block === block && s.item === item && s.part === part
    );
  out.forEach((block, i) => {
    if ((block.type === "paragraph" || block.type === "note") && block.text)
      block.text = sentencesOf(block.text)
        .filter((_, part) => keep(i, null, part))
        .join(" ");
    if (block.type === "bullets" && block.items)
      block.items = block.items.filter((_, item) => keep(i, item, 0));
  });
  // a block with nothing left gives its citations to what it repeated
  out.forEach((block, i) => {
    const empty =
      block.type === "bullets"
        ? !block.items?.length
        : (block.type === "paragraph" || block.type === "note") && !block.text;
    if (!empty) return;
    // only facts no other text block states move, so no fact ends up stated twice
    const citedElsewhere = new Set(
      out
        .filter(
          (other, j) =>
            j !== i &&
            !other.illustrative &&
            !other.fromScreen &&
            other.type !== "diagram"
        )
        .flatMap((other) => other.factIds)
    );
    const homeless = block.factIds.filter((id) => !citedElsewhere.has(id));
    for (const [a, b] of gone) {
      if (sentences[a]!.block !== i) continue;
      const target = out[sentences[b]!.block]!;
      target.factIds = [...new Set([...target.factIds, ...homeless])];
      break;
    }
    block.factIds = [];
  });
  return out.filter((block) =>
    block.type === "bullets"
      ? block.items?.length
      : block.type === "paragraph" || block.type === "note"
        ? !!block.text
        : true
  );
}

/** The draft as the reviewer sees it. */
function plainBlock(block: Block): Block {
  return {
    ...block,
    ...(block.text != null && { text: plainIdentifiers(block.text) }),
    ...(block.items && { items: block.items.map(plainIdentifiers) }),
    ...(block.headers && { headers: block.headers.map(plainIdentifiers) }),
    ...(block.rows && { rows: block.rows.map((row) => row.map(plainIdentifiers)) }),
  };
}

function draftJson(blocks: Block[]): string {
  return JSON.stringify(
    blocks.map(({ type, text, items, headers, rows, diagram, factIds }) =>
      Object.fromEntries(
        Object.entries({ type, text, items, headers, rows, diagram, factIds }).filter(
          ([, value]) => value != null
        )
      )
    ),
    null,
    1
  );
}

/** Splits a section at its topic headings: [heading, ...blocks] per topic. */
function splitTopics(blocks: Block[]): Array<{ heading: Block | null; blocks: Block[] }> {
  const parts: Array<{ heading: Block | null; blocks: Block[] }> = [
    { heading: null, blocks: [] },
  ];
  for (const block of blocks) {
    if (block.type === "heading") parts.push({ heading: block, blocks: [] });
    else parts[parts.length - 1]!.blocks.push(block);
  }
  return parts.filter((part) => part.heading || part.blocks.length);
}

/**
 * Fixes what Write left behind. Each topic of a section is checked; a topic
 * with no problems costs nothing. A topic with problems gets one call that
 * fixes exactly those problems, and the fix is kept only if it leaves fewer
 * problems. What remains is listed in needs-review.md. Worked examples use
 * made-up numbers on purpose and are not reviewed.
 */
export async function reviewDocumentation(
  featureId: string,
  document: DocumentModel,
  plan: DocPlan,
  ctx: VerifyContext,
  onProgress?: (message: string) => void
): Promise<{ model: DocumentModel; fixed: number; clean: number; open: number }> {
  const cachePath = stageFile(featureId, "review-cache.json");
  const cache: ReviewCache = existsSync(cachePath)
    ? await readJson<ReviewCache>(cachePath)
    : {};
  const nextCache: ReviewCache = {};
  const saver = cacheSaver(cachePath, () => ({ ...cache, ...nextCache }));
  const pool = pLimit(LLM_CONCURRENCY);
  const planByKey = new Map<string, SectionPlan>(
    plan.pages.flatMap((page) => page.sections.map((s) => [s.key, s] as const))
  );
  let fixed = 0;
  let clean = 0;
  let open = 0;

  // Write reports conflicts while writing and is often wrong; each one is checked
  // on its own with reasoning, and only real contradictions stay. The facts of a
  // rejected one must then be covered in the text like any other.
  const conflictPath = stageFile(featureId, "conflict-cache.json");
  type Verdict = { contradiction: boolean; obsolete: string[] };
  const verdicts: Record<string, Verdict> = existsSync(conflictPath)
    ? await readJson<Record<string, Verdict>>(conflictPath)
    : {};
  const verdictSaver = cacheSaver(conflictPath, () => verdicts);
  const judge = async (conflict: Conflict): Promise<Verdict> => {
    const statements = conflict.factIds.map(
      (id) => ctx.factsById.get(id)?.statement ?? ""
    );
    const key = sha256(
      JSON.stringify([CONFLICT_PROMPT_VERSION, conflict.factIds, statements])
    );
    if (!(key in verdicts)) {
      try {
        const result = await pool(() =>
          callStructured({
            messages: conflictCheckMessages(statements),
            schema: conflictCheckSchema,
            name: "conflict_check",
            label: "Review conflict",
            reasoning: true,
          })
        );
        verdicts[key] = {
          contradiction: result.kind === "contradiction",
          obsolete: result.obsolete
            .map((n) => conflict.factIds[n - 1])
            .filter((id): id is string => id !== undefined),
        };
        verdictSaver.save();
      } catch {
        // unchecked: keep it, so it is listed for a person rather than lost
        return { contradiction: true, obsolete: [] };
      }
    }
    return verdicts[key]!;
  };

  const reviewTopic = async (
    page: PageDoc,
    section: SectionDoc,
    factIds: string[],
    blocks: Block[]
  ): Promise<Block[]> => {
    const sectionOwned = planByKey.get(section.key)?.owned ?? factIds;
    const topicFacts = new Set(factIds);
    const allowed = `${page.title}\n${page.sidebarPath.join(" ")}\n${section.title}`;
    const check = (candidate: Block[]) =>
      verifySection(
        { ...section, blocks: candidate },
        sectionOwned,
        ctx,
        allowed,
        // a topic may cite any fact its section owns, but must cover only its own
        new Set(sectionOwned.filter((id) => !topicFacts.has(id)))
      ).filter((issue) => issue.severity === "error");
    const before = check(blocks);
    if (!before.length) {
      clean++;
      return blocks;
    }

    const problems = before.map((issue) => `- ${issue.location}: ${issue.message}`);
    const draft = draftJson(blocks);
    const key = sha256(
      JSON.stringify([REVIEW_PROMPT_VERSION, section.key, draft, problems])
    );
    let result = cache[key];
    if (!result) {
      onProgress?.(`Fixing ${problems.length} problem(s) in ${section.key}`);
      // A second round runs only when the first fixed something but not everything;
      // a round that makes no progress ends the loop, so stuck topics cost one call.
      result = blocks;
      let failed = false;
      let remaining = before;
      for (let round = 1; round <= REVIEW_ROUNDS && remaining.length; round++) {
        try {
          const answer = await pool(() =>
            callStructured({
              messages: reviewMessages({
                projectName: document.projectName,
                audience: page.audience,
                pageTitle: page.title,
                sectionTitle: section.title,
                facts: factIds.map((id) => ctx.factsById.get(id)!),
                draft: draftJson(result!),
                problems: remaining.map(
                  (issue) => `- ${issue.location}: ${issue.message}`
                ),
              }),
              schema: sectionDraftSchema(factIds),
              name: "section_draft",
              label: `Review ${section.key}`,
              effort: "low",
            })
          );
          const candidate = answer.blocks.map(toBlock);
          const after = check(candidate);
          if (!candidate.length || after.length >= remaining.length) break;
          result = candidate;
          remaining = after;
        } catch {
          // callStructured already retried; keep the best version so far, but do not
          // remember it: a temporary failure must not freeze an unfixed draft
          failed = true;
          break;
        }
      }
      if (!failed) {
        nextCache[key] = result;
        saver.save();
      }
    }
    if (result !== blocks && check(result).length < before.length) fixed++;
    if (check(result).length) open++;
    return result;
  };

  const reviewSection = async (
    page: PageDoc,
    section: SectionDoc
  ): Promise<SectionDoc> => {
    const planned = planByKey.get(section.key);
    if (section.stub || !planned) return section;
    // bugs and old behaviour are dropped; only real contradictions go to review
    const verdictsFor = await Promise.all((section.conflicts ?? []).map(judge));
    section = {
      ...section,
      conflicts: section.conflicts?.filter((_, i) => verdictsFor[i]!.contradiction),
      obsolete: verdictsFor.flatMap((verdict) => verdict.obsolete),
    };
    const parts = splitTopics(section.blocks);
    const reviewed = await Promise.all(
      parts.map(async ({ heading, blocks }) => {
        // A part is checked against the planned topics its blocks cite, so it is
        // reviewed whether or not the section has topic headings.
        // worked examples and tasks built from the app's screens are kept as they are
        const text = blocks.filter((block) => !block.illustrative && !block.fromScreen);
        const examples = blocks.filter((block) => block.illustrative || block.fromScreen);
        const cited = new Set(text.flatMap((block) => block.factIds));
        const factIds = planned.topics
          .filter((topic) => topic.factIds.some((id) => cited.has(id)))
          .flatMap((topic) => topic.factIds);
        const fixedText =
          factIds.length && text.length
            ? await reviewTopic(page, section, factIds, text)
            : text;
        // a task's heading and blocks stay in their order
        if (heading?.fromScreen || (!text.length && examples.some((b) => b.fromScreen)))
          return [...(heading ? [heading] : []), ...blocks];
        return [...(heading ? [heading] : []), ...fixedText, ...examples];
      })
    );
    // one write call sees a whole single-topic section; only topics written apart can repeat each other
    const blocks =
      planned.topics.length > 1
        ? await removeRepeats(section, reviewed.flat())
        : reviewed.flat();
    // user pages never show code names, even when Review could not reword one
    return {
      ...section,
      blocks: page.audience === "end_user" ? blocks.map(plainBlock) : blocks,
    };
  };

  // topics are written apart, so one pass over the whole section removes what they repeat
  const removeRepeats = async (
    section: SectionDoc,
    blocks: Block[]
  ): Promise<Block[]> => {
    const sentences = proseSentences(blocks);
    if (sentences.length < 4) return blocks;
    const key = sha256(
      JSON.stringify(["repeats", REVIEW_PROMPT_VERSION, section.key, blocks])
    );
    if (cache[key]) return cache[key];
    try {
      const { repeats } = await pool(() =>
        callStructured({
          messages: repeatsMessages(
            section.title,
            sentences.map((s) => (s.context ? `[${s.context}] ${s.text}` : s.text))
          ),
          schema: repeatsSchema,
          name: "repeats",
          label: `Repeats ${section.key}`,
          effort: "low",
        })
      );
      const result = dropRepeats(blocks, sentences, repeats);
      if (result.length < blocks.length || repeats.length)
        onProgress?.(`Removed ${repeats.length} repeated sentence(s) in ${section.key}`);
      nextCache[key] = result;
      saver.save();
      return result;
    } catch {
      return blocks;
    }
  };

  const total = document.pages.reduce((sum, page) => sum + page.sections.length, 0);
  let done = 0;
  const pages = await Promise.all(
    document.pages.map(async (page) => ({
      ...page,
      sections: await Promise.all(
        page.sections.map(async (section) => {
          const out = await reviewSection(page, section);
          onProgress?.(`Reviewed ${++done} of ${total} sections.`);
          return out;
        })
      ),
    }))
  );

  saver.save();
  verdictSaver.save();
  await Promise.all([saver.flush(), verdictSaver.flush()]);
  return { model: { ...document, pages }, fixed, clean, open };
}
