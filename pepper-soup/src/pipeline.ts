import chalk from "chalk";

import {
  attachScreens,
  createNavigator,
  ingestSources,
  loadEntryPoints,
  resolveSources,
} from "@/stages/sources";
import { extractFacts } from "@/stages/extract";
import { planDocumentation, whatsNewPages } from "@/stages/plan";
import { writeDocumentation } from "@/stages/write";
import { reviewDocumentation } from "@/stages/review";
import {
  needsReview,
  renderDocumentation,
  verifyDocument,
  type VerifyContext,
} from "@/stages/publish";

import { genDocsDir, stageDir, stageFile } from "@/config/index";
import { ensureDir, readJson, writeJson, writeText } from "@/utils/files";
import { log } from "@/utils/log";
import { usageReport } from "@/llm/usage";
import { runProblems } from "@/utils/problems";

import type { PipelineRunOptions, SidebarMapFile, UiMapFile } from "@/types/index";

const STAGE_NAMES = ["Sources", "Extract", "Plan", "Write", "Review", "Publish"];

async function runStage<T>(
  index: number,
  artifact: string | null,
  run: (progress: (message: string) => void) => Promise<{ value: T; summary: string }>
): Promise<T> {
  const label = `Stage ${index}/${STAGE_NAMES.length} ${STAGE_NAMES[index - 1]}`;
  log(chalk.cyan.bold(`\n${label}`));
  const started = Date.now();
  try {
    const { value, summary } = await run((message) => log(chalk.dim(`  ${message}`)));
    if (artifact) await writeJson(artifact, value);
    log(chalk.green(`  ✓ ${summary} (${((Date.now() - started) / 1000).toFixed(0)}s)`));
    return value;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(chalk.red(`  ✗ ${label} failed: ${message}`));
    throw error;
  }
}

export async function runPipeline({
  featureId,
  projectName,
  sources,
  only,
}: PipelineRunOptions): Promise<void> {
  const artifact = (name: string) => stageFile(featureId, name);
  await ensureDir(stageDir(featureId));
  log(chalk.cyan.bold(`\n${projectName} documentation`));
  log(chalk.dim(featureId));

  // Ingest, resolve and screen attachment are deterministic apart from the
  // navigation steps, so they run as one stage. pages.json is saved because
  // other tools read it.
  const { units, pages, uiMapRejected } = await runStage(1, null, async (progress) => {
    const ingest = await ingestSources(
      sources.featureMap,
      sources.attachmentsRoot,
      sources.webinar,
      sources.superseded ?? [],
      progress
    );

    const allPages = await resolveSources({
      sidebarPath: sources.sidebar,
      sidebarMapPath: sources.sidebarMap,
      epics: ingest.epics,
      onProgress: progress,
    });
    // a smoke test keeps the chosen pages, their sources and the webinar
    const pages = only
      ? allPages.filter((page) =>
          only.some((route) => page.route === route || page.route.startsWith(`${route}/`))
        )
      : allPages;
    if (!pages.length) throw new Error(`--only matched no page: ${only!.join(", ")}`);
    const used = new Set(
      pages.flatMap((page) => page.sections.flatMap((s) => s.unitIds))
    );
    ingest.units = only
      ? ingest.units.filter(
          (unit) =>
            used.has(unit.id) || unit.kind === "slide" || unit.kind === "transcript"
        )
      : ingest.units;
    const uiMap = await readJson<UiMapFile>(sources.uiMap);
    const entryPoints = loadEntryPoints(uiMap, sources.codebase);
    const navigator = await createNavigator(
      featureId,
      sources.codebase,
      entryPoints,
      progress
    );
    // with --only, mappings for pages left out are not errors
    const routes = new Set(pages.map((page) => `${page.audience}:${page.route}`));
    const screens = await attachScreens(
      pages,
      only
        ? {
            ...uiMap,
            mappings: uiMap.mappings.filter((m) =>
              routes.has(m.section.split("#")[0] ?? "")
            ),
          }
        : uiMap,
      sources.codebase,
      navigator.navigate
    );
    await navigator.flush();
    await writeJson(artifact("pages.json"), pages);

    const sections = pages.reduce((sum, page) => sum + page.sections.length, 0);
    const webinar = ingest.units.filter(
      (u) => u.kind === "slide" || u.kind === "transcript"
    ).length;
    return {
      value: { units: ingest.units, pages, uiMapRejected: screens.rejected },
      summary: `${ingest.units.length} source units from ${ingest.epics.length} epics and the webinar (${webinar} webinar units, ${ingest.superseded} superseded left out, ${ingest.omittedRows} sheet rows over the cap omitted); ${sections} sections on ${pages.length} pages; ${screens.sections} sections with UI tasks.`,
    };
  });

  const facts = await runStage(2, artifact("facts.json"), async (progress) => {
    const result = await extractFacts(featureId, projectName, units, progress);
    const confirmed = result.facts.filter((fact) => fact.status === "confirmed").length;
    return {
      value: result.facts,
      summary: `${result.facts.length} facts (${confirmed} confirmed); ${result.extractedUnits} units extracted, ${result.cachedUnits} cached, ${result.rejectedCount} facts rejected for missing spans.`,
    };
  });

  const sidebarMap = await readJson<SidebarMapFile>(sources.sidebarMap);
  const ctx: VerifyContext = {
    factsById: new Map(facts.map((fact) => [fact.id, fact])),
    unitsById: new Map(units.map((unit) => [unit.id, unit])),
    exampleTitles: sidebarMap.sheetTitles,
  };

  // the What's New pages are planned from the change facts the other sections collected
  const { pages: docPages, plan } = await runStage(3, null, async (progress) => {
    const planned = await planDocumentation(
      featureId,
      projectName,
      pages,
      facts,
      sources.internalNames ?? [],
      progress
    );
    const value = whatsNewPages(pages, planned);
    await writeJson(artifact("plan.json"), value.plan);
    const sections = value.plan.pages.flatMap((page) => page.sections);
    const stubs = sections.filter((section) => section.stub).length;
    const topics = sections.reduce((sum, s) => sum + (s.stub ? 0 : s.topics.length), 0);
    const excluded = value.plan.pages.reduce(
      (sum, page) => sum + page.excluded.length,
      0
    );
    const changes = sections.reduce((sum, s) => sum + s.changeFacts.length, 0);
    return {
      value,
      summary: `${sections.length - stubs} sections (${topics} topics) to write, ${stubs} left out for lack of facts, ${excluded} fact exclusions, ${changes} changes for What's New.`,
    };
  });

  const draft = await runStage(4, null, async (progress) => {
    const result = await writeDocumentation(
      featureId,
      projectName,
      docPages,
      plan,
      ctx,
      progress
    );
    return {
      value: result.model,
      summary: `${result.failedSections} section(s) not written (listed in needs-review.md).`,
    };
  });

  const model = await runStage(5, artifact("document.json"), async (progress) => {
    const result = await reviewDocumentation(featureId, draft, plan, ctx, progress);
    return {
      value: result.model,
      summary: `${result.clean} topics passed the checks, ${result.fixed} fixed, ${result.open} still with problems (listed in needs-review.md).`,
    };
  });

  await runStage(6, null, async (progress) => {
    const report = verifyDocument(model, plan, ctx);
    // every written section is published; what a person must fix goes to a to-do list
    await writeText(
      artifact("needs-review.md"),
      needsReview(model, report, ctx, uiMapRejected)
    );

    const rendered = await renderDocumentation(featureId, model, ctx, progress);
    return {
      value: undefined,
      summary: `${report.errors} errors, ${report.warnings} warnings (see needs-review.md); ${rendered.files} files in ${genDocsDir(featureId)}, ${rendered.removed} stale files removed.`,
    };
  });

  log(chalk.cyan.bold("\nLLM usage (estimated at Haiku 5.5 list prices)"));
  log(usageReport());
  const problems = runProblems();
  if (problems.length) {
    log(
      chalk.yellow.bold(
        `\n${problems.length} failed call(s) did not stop the run; re-run to retry them:`
      )
    );
    for (const p of problems.slice(0, 10))
      log(chalk.yellow(`  ${p.stage}: ${p.message.slice(0, 160)}`));
  }
  log(chalk.green.bold("\nPipeline complete."));
}
