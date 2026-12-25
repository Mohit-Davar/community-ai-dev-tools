import type { DocumentConfig, PRContext } from "@src/shared";

/** Asks the LLM which documents a merged pull request affects. */
export const SYSTEM_PROMPT = `
Your task is to decide which documentation should change because of a merged pull request.

You receive the pull request (title, description, commits, changed files) and a numbered list of documentation sources. A source is either a single document, or a GitHub directory or Confluence space with its existing files or pages listed.

Deciding:
- Work out what changed in functionality, behaviour, API, configuration, workflow or user experience.
- Look at each source separately, keeping its audience and purpose in mind.
- Be conservative. Leave a document out unless it is reasonably likely to need a change.
- Ignore formatting, refactoring, renames, comments, dependency bumps, tests and CI, unless they change documented behaviour.

Use action "update" when an existing document covers the topic:
- "path" is the exact file path, or the numeric page ID for Confluence, copied from the source.
- "title" is null.

Use action "create" only when the pull request adds something substantial that no listed document covers, and the source is a directory or space:
- For GitHub, "path" is the full path of the new Markdown file inside that directory, named like its neighbours.
- For Confluence, "path" is the space key.
- "title" is the title of the new page.

For every document also give:
- "source": the number of the source it belongs to.
- "reason": one short sentence.
- "relatedFiles": the paths from "Changed Files" that matter for this document.

Never return a directory or space as an update. If nothing needs to change, return an empty list.
`.trim();

function renderList(items: string[]): string {
  return items.map((item) => `- ${item}`).join("\n") || "(none)";
}

function renderSource(
  source: DocumentConfig,
  index: number,
  location: string,
  listing: string[] | null
): string {
  const lines = [
    `## Source ${index + 1}`,
    `Platform: ${source.platform}`,
    `Audience: ${source.audience}`,
    `Purpose: ${source.purpose}`,
    location,
  ];
  if (listing) {
    lines.push("Existing documents:", renderList(listing));
  }
  return lines.join("\n");
}

/** Builds the user message for document selection. */
export function buildSelectionMessage(
  prContext: PRContext,
  sources: {
    config: DocumentConfig;
    listing: string[] | null;
    location: string;
  }[]
): string {
  return [
    "# Pull Request",
    `## Title\n${prContext.title}`,
    `## Description\n${prContext.description || "(none)"}`,
    `## Commits\n${renderList(prContext.commits)}`,
    `## Changed Files\n${renderList(
      prContext.changedFiles.map((file) => `${file.path} (${file.status})`)
    )}`,
    "# Documentation Sources",
    ...sources.map(({ config, listing, location }, index) =>
      renderSource(config, index, location, listing)
    ),
  ].join("\n\n");
}
