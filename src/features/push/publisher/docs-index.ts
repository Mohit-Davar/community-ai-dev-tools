import * as path from "node:path/posix";

/** Name of the index file each GitHub-backed platform reads its sidebar from. */
export const INDEX_FILES = {
  gitbook: "SUMMARY.md",
  readme: "_order.yaml",
} as const;

/**
 * Adds a page to a GitBook `SUMMARY.md`. The entry goes below the last page
 * from the same folder, or at the end when the folder has no entries yet.
 *
 * @param summary - Current contents of `SUMMARY.md`.
 * @param pagePath - Path of the new page, relative to `SUMMARY.md`.
 * @param title - Title shown in the sidebar.
 */
export function addToSummary(
  summary: string,
  pagePath: string,
  title: string
): string {
  if (summary.includes(`(${pagePath})`)) {
    return summary;
  }
  const lines = summary.trimEnd().split("\n");
  let position = lines.length;
  let indent = "";
  lines.forEach((line, index) => {
    const entry = line.match(/^(\s*)[*-] \[.*\]\(([^)]+)\)/);
    // A folder's README is its parent entry, so it doesn't set the indent.
    if (
      entry &&
      path.dirname(entry[2]!) === path.dirname(pagePath) &&
      path.basename(entry[2]!).toLowerCase() !== "readme.md"
    ) {
      position = index + 1;
      indent = entry[1]!;
    }
  });
  const safeTitle = title.replace(/[[\]]/g, "");
  lines.splice(position, 0, `${indent}* [${safeTitle}](${pagePath})`);
  return `${lines.join("\n")}\n`;
}

/** Adds a page slug to a ReadMe `_order.yaml`. */
export function addToOrderFile(order: string, pagePath: string): string {
  const slug = path.basename(pagePath, path.extname(pagePath));
  const lines = order.trimEnd().split("\n").filter(Boolean);
  if (lines.some((line) => line.replace(/^-\s*/, "").trim() === slug)) {
    return order;
  }
  return `${[...lines, `- ${slug}`].join("\n")}\n`;
}
