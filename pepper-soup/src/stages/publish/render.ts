import { existsSync } from "fs";
import fs from "fs/promises";
import { Marked, Renderer } from "marked";
import path from "path";
import { confluenceDocsDir, genDocsDir, gitbookDocsDir } from "@/config/index";
import { AUDIENCE_DOC_TYPE } from "@/types/index";
import type { Audience, Block, DocumentModel, PageDoc, SectionDoc } from "@/types/index";
import { toMermaid } from "@/utils/diagram";
import { readJson, writeJson, writeText } from "@/utils/files";
import { renderPageTreeMarkdown, writeSummary } from "@/utils/sidebar";
import type { VerifyContext } from "@/stages/publish/verify";

const MANIFEST = ".render-manifest.json";

const escapeCell = (value: string) => value.replace(/\|/g, "\\|").replace(/\n+/g, " ");

/** GitBook/GitHub-style heading anchor. */
function anchor(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** Verbs that continue a lead-in ("The charge-off transaction:" + "Is created for ..."). */
const CONTINUES =
  /^(?:is|are|was|has|have|can|cannot|does|do|must|may|uses|includes|shows|appears|applies|stays|remains)\b/i;

/** Lead-ins that read straight on into their item ("is calculated as", "returns"). */
const RUNS_ON =
  /\b(?:as|where|through|by|when|if|returns|includes|displays|shows|on|based on)$/i;

/** A lead-in with one bullet, written as plain sentences. */
export function oneItem(leadIn: string | undefined, item: string): string {
  const lead = leadIn?.trim().replace(/:$/, "");
  if (!lead) return item;
  const lower = (s: string) =>
    /^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s;
  const end = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
  // "Undoing a breach reset:" + "Is supported ..." is one sentence split in two
  if (CONTINUES.test(item)) return end(`${lead} ${lower(item)}`);
  // "The system displays:" + "The preview schedule ..."
  if (RUNS_ON.test(lead)) return end(`${lead} ${lower(item)}`);
  // the item carries its own condition, so the lead adds nothing
  if (/^(?:If|When)\b/.test(item)) return item;
  // "If the refund is larger ...:" + "The excess ..." is one conditional sentence
  if (
    /^(?:If|When|At|After|Before|During|Once|Unless)\b/.test(lead) &&
    !lead.includes(",")
  )
    return end(`${lead}, ${lower(item)}`);
  if (/\b(?:following \w+|as follows)$/i.test(lead)) return end(`${lead}: ${item}`);
  const words = item.split(/\s+/);
  const sentence = /^[A-Z][a-z]/.test(item) && words.length >= 5 && /[.!?]$/.test(item);
  if (!sentence) return end(RUNS_ON.test(lead) ? `${lead} ${item}` : `${lead}: ${item}`);
  // a full sentence that repeats the lead's subject, or follows a heading-like lead, stands alone
  const leadWords = lead.toLowerCase().split(/\s+/);
  const repeats = words
    .slice(0, 3)
    .some((w) => w.length > 3 && leadWords.includes(w.toLowerCase()));
  return repeats || leadWords.length < 6 ? item : `${end(lead)} ${item}`;
}

/** "The figures are illustrative" once per section, as a note, instead of in every example. */
const ILLUSTRATIVE =
  /\s*(?:The |All )?(?:figures|numbers|values|amounts)(?: (?:in|used in) (?:this|these|the) examples?)? (?:are|is) illustrative\.?/gi;

function renderBlock(block: Block, headingLevel = 3): string {
  switch (block.type) {
    case "paragraph":
      return block.text ?? "";
    case "note":
      return `> **Note:** ${block.text ?? ""}`;
    case "steps":
    case "bullets": {
      // "The transaction:" over one bullet reads as a fragment; one item is a sentence
      if (block.type === "bullets" && block.items?.length === 1)
        return oneItem(block.text, block.items[0]!);
      const items = (block.items ?? []).map((item, i) =>
        block.type === "steps" ? `${i + 1}. ${item}` : `- ${item}`
      );
      return [block.text, items.join("\n")].filter(Boolean).join("\n\n");
    }
    case "table": {
      const headers = block.headers ?? [];
      const table = [
        `| ${headers.map(escapeCell).join(" | ")} |`,
        `| ${headers.map(() => "---").join(" | ")} |`,
        ...(block.rows ?? []).map((row) => `| ${row.map(escapeCell).join(" | ")} |`),
      ].join("\n");
      return [block.text, table].filter(Boolean).join("\n\n");
    }
    case "diagram":
      return block.diagram
        ? ["```mermaid", toMermaid(block.diagram), "```"].join("\n")
        : "";
    case "heading":
      return `${"#".repeat(headingLevel)} ${block.text ?? ""}`;
  }
}

interface LinkTarget {
  route: string;
  pageTitle: string;
  sectionTitle: string;
  /** The section is the page's only one, so there is no section heading to anchor to. */
  wholePage?: boolean;
}

type LinkMaker = (fromRoute: string, target: LinkTarget) => string;

function relativeLink(fromRoute: string, target: LinkTarget): string {
  const hash = target.wholePage ? "" : `#${anchor(target.sectionTitle)}`;
  if (fromRoute === target.route) return hash;
  const relative = path.posix.relative(path.posix.dirname(fromRoute), target.route);
  return `${relative}.md${hash}`;
}

function renderSection(
  page: PageDoc,
  section: SectionDoc,
  targets: Map<string, LinkTarget>,
  link: LinkMaker
): string {
  // a page with one section shows only the page title; its topics move up a level
  const single = page.sections.length === 1;
  const parts = single ? [] : [`## ${section.title}`];

  let noted = false;
  for (const block of section.blocks) {
    if (block.illustrative && !noted) {
      parts.push("> **Note:** The figures in these examples are illustrative.");
      noted = true;
    }
    const shown =
      block.illustrative && block.text
        ? { ...block, text: block.text.replace(ILLUSTRATIVE, "").trim() }
        : block;
    const body = renderBlock(shown, single ? 2 : 3).trim();
    // fact citations live in evidence-map.json, not in the published page
    if (body) parts.push(body);
  }

  const links = section.seeAlso
    .map((key) => targets.get(key))
    .filter(
      (target): target is LinkTarget =>
        !!target && !(target.wholePage && target.route === page.route)
    )
    .map((target) => {
      // "Buy-Down Fees: Buy-Down Fees" says the page name twice; one is enough
      const label =
        target.route === page.route || target.pageTitle === target.sectionTitle
          ? target.sectionTitle
          : `${target.pageTitle}: ${target.sectionTitle}`;
      return `[${label.replace(/([\\[\]])/g, "\\$1")}](${link(page.route, target)})`;
    });
  if (links.length) parts.push(`See also: ${links.join(", ")}.`);

  return parts.join("\n\n");
}

function renderPage(
  page: PageDoc,
  targets: Map<string, LinkTarget>,
  link: LinkMaker
): string {
  return (
    [
      `# ${page.title}`,
      ...page.sections.map((section) => renderSection(page, section, targets, link)),
    ].join("\n\n") + "\n"
  );
}

/** Confluence links address another page by title; the section is the anchor. */
const CONFLUENCE_LINK = "confluence-link:";
function confluenceLink(_fromRoute: string, target: LinkTarget): string {
  const hash = target.wholePage ? "" : `#${anchor(target.sectionTitle)}`;
  return `${CONFLUENCE_LINK}${encodeURIComponent(target.pageTitle)}${hash}`;
}

const xmlAttr = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const confluenceRenderer = new Renderer();
confluenceRenderer.link = ({ href, text }) => {
  if (!href.startsWith(CONFLUENCE_LINK)) return `<a href="${xmlAttr(href)}">${text}</a>`;
  const [title, anchorName] = href.slice(CONFLUENCE_LINK.length).split("#");
  const anchorAttr = anchorName ? ` ac:anchor="${xmlAttr(anchorName)}"` : "";
  return `<ac:link${anchorAttr}><ri:page ri:content-title="${xmlAttr(decodeURIComponent(title!))}"/><ac:plain-text-link-body><![CDATA[${text.replace(/<[^>]*>/g, "")}]]></ac:plain-text-link-body></ac:link>`;
};
confluenceRenderer.html = ({ text }) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
confluenceRenderer.code = ({ text, lang }) => {
  const language = lang
    ?.trim()
    .split(/\s+/)[0]
    ?.replace(/[^A-Za-z0-9_+#.-]/g, "");
  // Confluence's code macro has no Mermaid language, so diagrams keep their
  // source under a title; a Mermaid app on the space can render it.
  const languageParam =
    language === "mermaid"
      ? `<ac:parameter ac:name="title">Diagram (Mermaid)</ac:parameter>`
      : language
        ? `<ac:parameter ac:name="language">${language}</ac:parameter>`
        : "";
  const code = text.replace(/\]\]>/g, "]]]]><![CDATA[>");
  return `<ac:structured-macro ac:name="code">${languageParam}<ac:plain-text-body><![CDATA[${code}]]></ac:plain-text-body></ac:structured-macro>\n`;
};
const confluenceMarkdown = new Marked({ gfm: true, renderer: confluenceRenderer });

function docTitle(projectName: string, audience: Audience): string {
  return audience === "contributor"
    ? `${projectName}: Developer Reference`
    : `${projectName}: User Guide`;
}

/**
 * Renders the verified document model to GitBook Markdown and Confluence
 * storage format, writes an evidence map, and removes files this pipeline
 * wrote on a previous run that are no longer produced.
 */
export async function renderDocumentation(
  featureId: string,
  fullModel: DocumentModel,
  ctx: VerifyContext,
  onProgress?: (message: string) => void
): Promise<{ files: number; removed: number }> {
  // Readers never see placeholders: sections without text and pages without
  // sections are left out (links to them are dropped with them). needs-review.md
  // lists every one of them.
  const model: DocumentModel = {
    ...fullModel,
    pages: fullModel.pages
      .map((page) => ({
        ...page,
        sections: page.sections.filter(
          (section) => !section.stub && section.blocks.length > 0
        ),
      }))
      .filter((page) => page.sections.length > 0),
  };
  const root = genDocsDir(featureId);
  const written: string[] = [];
  const write = async (filePath: string, content: string) => {
    await writeText(filePath, content);
    written.push(filePath);
  };

  const targets = new Map<string, LinkTarget>(
    model.pages.flatMap((page) =>
      page.sections.map(
        (section) =>
          [
            section.key,
            {
              route: page.route,
              pageTitle: page.title,
              sectionTitle: section.title,
              wholePage: page.sections.length === 1,
            },
          ] as const
      )
    )
  );

  for (const audience of ["end_user", "contributor"] as const) {
    const docType = AUDIENCE_DOC_TYPE[audience];
    const pages = model.pages.filter((page) => page.audience === audience);
    const title = docTitle(model.projectName, audience);
    const gitbookDir = gitbookDocsDir(featureId, docType);
    const confluenceDir = confluenceDocsDir(featureId, docType);
    onProgress?.(`Rendering ${pages.length} ${docType} pages...`);

    for (const page of pages) {
      const pageFile = path.join(page.subDir, `${page.slug}`);
      await write(
        path.join(gitbookDir, `${pageFile}.md`),
        renderPage(page, targets, relativeLink)
      );

      const plain = renderPage(page, targets, confluenceLink);
      await write(path.join(confluenceDir, `${pageFile}.md`), plain);
      await write(
        path.join(confluenceDir, `${pageFile}.xml`),
        (await confluenceMarkdown.parse(plain.replace(/^# .*\n+/, ""))).trim()
      );
    }

    await write(
      path.join(gitbookDir, "README.md"),
      `# ${title}\n\nUse the table of contents to browse the documentation.\n`
    );
    written.push(...(await writeSummary(pages, gitbookDir)));
    await write(path.join(confluenceDir, "README.md"), `# ${title}\n`);
    await write(
      path.join(confluenceDir, "index.md"),
      `# ${title}\n\n## Page tree\n\n${renderPageTreeMarkdown(pages)}\n`
    );
  }

  // Evidence map: block → facts → source span, kept beside the published docs.
  const evidence: Record<string, unknown> = {};
  for (const page of model.pages) {
    for (const section of page.sections) {
      evidence[section.key] = {
        page: page.title,
        section: section.title,
        stub: section.stub,
        blocks: section.blocks.map((block, index) => ({
          index: index + 1,
          type: block.type,
          facts: block.factIds.map((id) => {
            const fact = ctx.factsById.get(id);
            const unit = fact ? ctx.unitsById.get(fact.unitId) : undefined;
            return {
              id,
              statement: fact?.statement,
              status: fact?.status,
              unitId: fact?.unitId,
              unitTitle: unit?.title,
              origin: unit?.origin,
              quote: fact?.span.quote,
              rowRefs: fact?.span.rowRefs,
            };
          }),
        })),
      };
    }
  }
  const evidencePath = path.join(root, "evidence-map.json");
  await writeJson(evidencePath, evidence);
  written.push(evidencePath);

  // Reconcile run-owned output only: delete what the previous run wrote and this run did not.
  const manifestPath = path.join(root, MANIFEST);
  const relWritten = new Set(
    written.map((file) => path.relative(root, file).replace(/\\/g, "/"))
  );
  let removed = 0;
  if (existsSync(manifestPath)) {
    const previous = await readJson<{ files: string[] }>(manifestPath);
    for (const rel of previous.files ?? []) {
      if (relWritten.has(rel)) continue;
      const abs = path.resolve(root, rel);
      const inside = path.relative(root, abs);
      // a hand-edited manifest ("a/../../x") must not delete outside the output folder
      if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) continue;
      await fs.rm(abs, { force: true });
      removed++;
    }
  }
  await writeJson(manifestPath, { files: [...relWritten].sort() });

  return { files: relWritten.size, removed };
}
