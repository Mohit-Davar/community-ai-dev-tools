import { posix } from "node:path";

import type { Link, List, ListItem, Root } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";

import type {
  FlattenedPage,
  SummaryNode,
} from "@/providers/github/gitbook/types";
import { safeDecode } from "@/providers/github/pages";

/**
 * Iterates through Markdown list items (`<li>`) and converts them into `SummaryNode`s.
 *
 * @param list - The mdast `List` AST node to process.
 * @returns Array of successfully parsed `SummaryNode` objects.
 */
function parseList(list: List): SummaryNode[] {
  return list.children.flatMap(parseListItem);
}

/**
 * Parses an individual Markdown `ListItem` (`<li>`) to extract the link, text, and sub-lists.
 *
 * @param item - The mdast `ListItem` AST node to parse.
 * @returns The page with its sub-pages. An item that is only a label, or links to another
 *          site, isn't a page itself, so its sub-pages are returned in its place.
 */
function parseListItem(item: ListItem): SummaryNode[] {
  let link: Link | undefined;
  const children: SummaryNode[] = [];
  for (const child of item.children) {
    if (child.type === "list") {
      children.push(...parseList(child));
      continue;
    }
    visit(child, "link", (node: Link) => {
      link ??= node;
    });
  }
  if (!link || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(link.url)) {
    return children;
  }
  // Concatenate all text inside the link (handles inline code, bold, italics, etc.)
  let title = "";
  visit(link, (node) => {
    if (node.type === "text" || node.type === "inlineCode") {
      title += node.value;
    }
  });
  const path = posix
    .normalize(safeDecode(link.url.replace(/[?#].*$/, "")))
    .replace(/^\//, "");
  return [{ children, path, title }];
}

/**
 * Parses the raw string contents of a GitBook-style `SUMMARY.md` file into a flattened
 * array of page references, each with a link to its parent.
 *
 * @param content - The raw Markdown string content of `SUMMARY.md`.
 * @returns The pages in reading order.
 */
export function parseSummaryMd(content: string): FlattenedPage[] {
  // Parse Markdown string into an MDAST (Markdown Abstract Syntax Tree)
  const tree = unified().use(remarkParse).parse(content) as Root;
  const rootNodes: SummaryNode[] = [];
  // Extract all root-level lists from the document tree
  for (const node of tree.children) {
    if (node.type !== "list") {
      continue;
    }
    rootNodes.push(...parseList(node));
  }
  // Ensure a `README.md` entry exists as the home/introduction page.
  // If not explicitly present in `SUMMARY.md`, prepends a default introduction entry.
  if (!rootNodes.some((node) => node.path.toLowerCase() === "readme.md")) {
    rootNodes.unshift({
      children: [],
      path: "README.md",
      title: "Introduction",
    });
  }
  // Flatten the hierarchical tree into a 1D sequence using depth-first search (DFS)
  const pages: FlattenedPage[] = [];
  const seen = new Set<string>();
  const flatten = (node: SummaryNode, parentPath: string | null) => {
    // A page can be listed twice; the first entry decides where it goes
    if (seen.has(node.path)) {
      return;
    }
    seen.add(node.path);
    pages.push({
      parentPath,
      path: node.path,
      title: node.title,
    });
    for (const child of node.children) {
      flatten(child, node.path);
    }
  };
  for (const node of rootNodes) {
    flatten(node, null);
  }
  return pages;
}
