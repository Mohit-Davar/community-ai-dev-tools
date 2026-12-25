import type { Element, Root } from "hast";
import { toString } from "hast-util-to-string";
import { toText } from "hast-util-to-text";
import rehypeSanitize from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import { visit } from "unist-util-visit";

const SUMMARY_LENGTH = 200;

export interface Heading {
  depth: number;
  id: string;
  text: string;
}

export interface RenderedPage {
  content: string;
  headings: Heading[];
  html: string;
  summary: string;
  /** Text of the H1 the page started with, if any. */
  title: string | null;
}

/** Turns a link or image address in the source into one that works in the portal. */
export type ResolveUrl = (url: string, kind: "image" | "link") => string;

const processor = unified()
  .use(rehypeSanitize)
  .use(rehypeSlug)
  .use(rehypeStringify);

/**
 * Produces everything the portal stores for a page: safe HTML, plain text for
 * search, a summary and the headings for the table of contents.
 */
export function renderPage(tree: Root, resolveUrl: ResolveUrl): RenderedPage {
  const title = takeTitle(tree);
  demoteHeadings(tree);

  visit(tree, "element", (node: Element) => {
    const { href, src } = node.properties;
    if (node.tagName === "a" && typeof href === "string") {
      node.properties.href = resolveUrl(href, "link");
    }
    if (node.tagName === "img" && typeof src === "string") {
      node.properties.src = resolveUrl(src, "image");
    }
  });

  const safeTree = processor.runSync(tree) as Root;
  return {
    content: toText(safeTree).trim(),
    headings: collectHeadings(safeTree),
    html: processor.stringify(safeTree),
    summary: summarise(safeTree),
    title,
  };
}

/** Removes a leading H1, since the portal already shows the page title. */
function takeTitle(tree: Root): string | null {
  const index = tree.children.findIndex(
    (node) => node.type === "element" && toString(node).trim() !== ""
  );
  const first = tree.children[index];
  if (first?.type !== "element" || first.tagName !== "h1") {
    return null;
  }
  tree.children.splice(index, 1);
  return toString(first).trim();
}

/** Shifts headings down a level when the page uses H1 for its sections. */
function demoteHeadings(tree: Root): void {
  const headings: Element[] = [];
  visit(tree, "element", (node: Element) => {
    if (/^h[1-6]$/.test(node.tagName)) {
      headings.push(node);
    }
  });
  if (headings.some((node) => node.tagName === "h1")) {
    for (const node of headings) {
      node.tagName = `h${Math.min(Number(node.tagName[1]) + 1, 6)}`;
    }
  }
}

function collectHeadings(tree: Root): Heading[] {
  const headings: Heading[] = [];
  visit(tree, "element", (node: Element) => {
    const text = toString(node).trim();
    if (/^h[2-4]$/.test(node.tagName) && text) {
      headings.push({
        depth: Number(node.tagName[1]),
        id: String(node.properties.id),
        text,
      });
    }
  });
  return headings;
}

function summarise(tree: Root): string {
  let summary = "";
  visit(tree, "element", (node: Element) => {
    if (!summary && node.tagName === "p") {
      summary = toString(node).replace(/\s+/g, " ").trim();
    }
  });
  return summary.length > SUMMARY_LENGTH
    ? `${summary.slice(0, SUMMARY_LENGTH - 3).trimEnd()}...`
    : summary;
}
