import { parse } from "node-html-parser";
import type { HTMLElement as NhpHTMLElement } from "node-html-parser";

import type { SourceTable } from "@/types/index";

// Macros that represent transient editing state or boilerplate rather than content.
const STRIP_MACROS = new Set([
  "status", // Draft / in-progress badges
  "toc", // Redundant auto-generated table of contents
  "jira", // Embedded issue tracker cards (keys extracted as metadata)
  "view-file", // Raw file embed wrappers
  "drawio", // Binary diagram macros
  "inc-drawio",
  "attachments", // Attachment index tables
]);

export interface ParsedConfluencePage {
  title: string;
  sourceUrl: string;
  jiraKeys: string[];
  /** Markdown in which each top-level table is replaced by a `[[table:Tn]]` marker. */
  markdown: string;
  tables: SourceTable[];
}

export const TABLE_MARKER = /\[\[table:(T\d+)\]\]/g;

// Collects top-level tables while one page is converted. Nested tables stay
// inline as text because a table cell cannot hold a structured table.
let tableSink: SourceTable[] | null = null;
let tableDepth = 0;

function extractJiraKeys(root: NhpHTMLElement): string[] {
  const keys: string[] = [];
  for (const macro of root.querySelectorAll("ac\\:structured-macro[ac\\:name='jira']")) {
    const keyParam = macro.querySelector("ac\\:parameter[ac\\:name='key']");
    if (keyParam?.text) {
      keys.push(keyParam.text.trim());
    }
  }
  return keys;
}

function extractSourceUrl(root: NhpHTMLElement): string {
  for (const p of root.querySelectorAll("p")) {
    if (p.text.trim().startsWith("Source:")) {
      const anchor = p.querySelector("a");
      const url = anchor?.getAttribute("href") ?? "";
      p.remove();
      return url;
    }
  }
  return "";
}

function convertElement(el: NhpHTMLElement, depth = 0): string {
  const tag = el.tagName?.toLowerCase() ?? "";

  if (tag === "ac:structured-macro") {
    const macroName = el.getAttribute("ac:name")?.toLowerCase() ?? "";

    if (STRIP_MACROS.has(macroName)) {
      return "";
    }

    if (macroName === "code") {
      const langParam =
        el.querySelector("ac\\:parameter[ac\\:name='language']")?.text.trim() ?? "";
      const codeBody = el.querySelector("ac\\:plain-text-body")?.text ?? el.text ?? "";
      return `\n\`\`\`${langParam}\n${codeBody.trim()}\n\`\`\`\n\n`;
    }

    if (["info", "note", "warning", "tip", "panel"].includes(macroName)) {
      const body = el.querySelector("ac\\:rich-text-body") ?? el;
      const innerText = convertChildren(body as NhpHTMLElement, depth).trim();
      const label = macroName.charAt(0).toUpperCase() + macroName.slice(1);
      return innerText ? `\n> **${label}:** ${innerText.replace(/\n/g, "\n> ")}\n\n` : "";
    }

    if (macroName === "expand") {
      const title =
        el.querySelector("ac\\:parameter[ac\\:name='title']")?.text.trim() ?? "Details";
      const body = el.querySelector("ac\\:rich-text-body") ?? el;
      const innerText = convertChildren(body as NhpHTMLElement, depth).trim();
      return `\n### ${title}\n\n${innerText}\n\n`;
    }

    return el.text.trim() ? `${el.text.trim()}\n\n` : "";
  }

  if (tag === "ri:user" || (tag === "ac:link" && el.querySelector("ri\\:user"))) {
    return "";
  }

  if (tag === "ac:inline-comment-marker") {
    return convertChildren(el, depth);
  }

  if (tag === "ac:adf-extension") {
    const items = el.querySelectorAll(
      "ac\\:adf-node[type='decision-item'] ac\\:adf-content"
    );
    if (items.length) {
      return items.map((i) => `> **Decision:** ${i.text.trim()}`).join("\n") + "\n\n";
    }
    const fallback = el.querySelector("ac\\:adf-fallback");
    return fallback ? convertElement(fallback as NhpHTMLElement, depth) : "";
  }

  if (tag === "time") {
    return el.getAttribute("datetime") ?? el.text.trim();
  }

  if (/^h[1-6]$/.test(tag)) {
    const level = parseInt(tag[1]!, 10);
    const hashes = "#".repeat(level);
    const headingText = el.text.trim();
    return headingText ? `\n${hashes} ${headingText}\n\n` : "";
  }

  if (tag === "p") {
    const inner = convertChildren(el, depth).trim();
    return inner ? `${inner}\n\n` : "";
  }

  if (tag === "br") return "\n";
  if (tag === "strong" || tag === "b") return `**${convertChildren(el, depth).trim()}**`;
  if (tag === "em" || tag === "i") return `_${convertChildren(el, depth).trim()}_`;
  if (tag === "code") return `\`${el.text.trim()}\``;
  if (tag === "pre") return `\n\`\`\`\n${el.text.trim()}\n\`\`\`\n\n`;

  if (tag === "a") {
    const href = el.getAttribute("href") ?? "";
    const text = convertChildren(el, depth).trim();
    if (href && !href.startsWith("#")) {
      return `[${text || href}](${href})`;
    }
    return text;
  }

  if (tag === "ul") return convertList(el, false, depth);
  if (tag === "ol") return convertList(el, true, depth);
  if (tag === "li") {
    return convertChildren(el, depth + 1).trim();
  }

  if (tag === "table") return convertTable(el);
  if (tag === "tbody" || tag === "thead" || tag === "colgroup" || tag === "col") {
    return convertChildren(el, depth);
  }

  if (tag === "hr") return "\n---\n\n";

  return convertChildren(el, depth);
}

function convertChildren(el: NhpHTMLElement, depth = 0): string {
  return el.childNodes
    .map((node) => {
      if (node.nodeType === 3) {
        return (node as { text: string }).text ?? "";
      }
      return convertElement(node as NhpHTMLElement, depth);
    })
    .join("");
}

function convertList(el: NhpHTMLElement, ordered: boolean, depth: number): string {
  const indent = "  ".repeat(depth);
  let counter = 1;
  const lines: string[] = [];

  for (const child of el.childNodes) {
    const childEl = child as NhpHTMLElement;
    if (childEl.tagName?.toLowerCase() !== "li") continue;

    const nestedList = childEl.querySelector("ul, ol");
    let itemText = "";

    if (nestedList) {
      const clone = childEl.clone() as NhpHTMLElement;
      clone.querySelector("ul, ol")?.remove();
      itemText = convertChildren(clone, depth).trim();
    } else {
      itemText = convertChildren(childEl, depth).trim();
    }

    const bullet = ordered ? `${counter++}.` : "-";
    if (itemText) {
      lines.push(`${indent}${bullet} ${itemText}`);
    }

    if (nestedList) {
      lines.push(
        convertList(nestedList as NhpHTMLElement, nestedList.tagName === "OL", depth + 1)
      );
    }
  }

  return lines.join("\n") + "\n\n";
}

function convertTable(tableEl: NhpHTMLElement): string {
  tableDepth++;
  try {
    return convertTableInner(tableEl);
  } finally {
    tableDepth--;
  }
}

function convertTableInner(tableEl: NhpHTMLElement): string {
  const rows = tableEl.querySelectorAll("tr");
  if (!rows.length) return "";

  const tableData: string[][] = [];
  let maxCols = 0;

  for (const row of rows) {
    const cells = row.querySelectorAll("th, td");
    if (!cells.length) continue;

    const rowValues: string[] = [];
    for (const cell of cells) {
      const val = convertChildren(cell as NhpHTMLElement)
        .trim()
        .replace(/\|/g, "\\|")
        .replace(/\n+/g, " ");
      rowValues.push(val);

      const colspanAttr = (cell as NhpHTMLElement).getAttribute("colspan");
      const colspan = colspanAttr ? parseInt(colspanAttr, 10) : 1;
      if (colspan > 1) {
        for (let i = 1; i < colspan; i++) {
          rowValues.push("");
        }
      }
    }

    if (rowValues.length > maxCols) {
      maxCols = rowValues.length;
    }
    tableData.push(rowValues);
  }

  if (tableData.length === 0 || maxCols === 0) return "";

  if (tableSink && tableDepth === 1) {
    const id = `T${tableSink.length + 1}`;
    const pad = (row: string[]) => {
      const cells = row.slice(0, maxCols).map((cell) => cell.replace(/\\\|/g, "|"));
      while (cells.length < maxCols) cells.push("");
      return cells;
    };
    tableSink.push({
      id,
      headers: pad(tableData[0]!).map((header, i) => header || `Column ${i + 1}`),
      rows: tableData
        .slice(1)
        .map((row, i) => ({ ref: `${id}.R${i + 1}`, cells: pad(row) })),
    });
    return `\n\n[[table:${id}]]\n\n`;
  }

  const mdRows: string[] = [];
  const header = tableData[0]!;

  while (header.length < maxCols) header.push("");
  mdRows.push(`| ${header.join(" | ")} |`);
  mdRows.push(`| ${header.map(() => ":---").join(" | ")} |`);

  for (let i = 1; i < tableData.length; i++) {
    const row = tableData[i]!;
    while (row.length < maxCols) row.push("");
    mdRows.push(`| ${row.slice(0, maxCols).join(" | ")} |`);
  }

  return mdRows.join("\n") + "\n\n";
}

function sanitizeConfluenceMarkdown(raw: string): string {
  let cleaned = raw;

  cleaned = cleaned.replace(
    /##\s*Meeting Recordings[\s\S]*?(?=##|\n\nComplete details|$)/gi,
    ""
  );
  cleaned = cleaned.replace(
    /- Goal is to migrate these products to Fineract[\s\S]*?(?=- Allen and Shannon|##|$)/gi,
    ""
  );
  cleaned = cleaned.replace(/##\s*Gap Analysis Documents:[\s\S]*$/gi, "");

  return cleaned.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Converts a Confluence HTML export into Markdown prose plus structured tables.
 * Status markers such as "- GAP" are kept because they carry implementation status.
 */
export function parseConfluenceHtml(html: string): ParsedConfluencePage {
  const root = parse(html, {
    comment: false,
    blockTextElements: { script: false, style: false },
  });

  const title = root.querySelector("title")?.text.trim() ?? "";
  const jiraKeys = extractJiraKeys(root);
  const sourceUrl = extractSourceUrl(root);

  const body = root.querySelector("body") ?? root;

  const firstH1 = body.querySelector("h1");
  if (firstH1 && firstH1.text.trim().toLowerCase() === title.toLowerCase()) {
    firstH1.remove();
  }

  const tables: SourceTable[] = [];
  tableSink = tables;
  tableDepth = 0;
  let rawMarkdown: string;
  try {
    rawMarkdown = convertElement(body as NhpHTMLElement);
  } finally {
    tableSink = null;
  }

  const markdown = sanitizeConfluenceMarkdown(rawMarkdown);
  const kept = new Set([...markdown.matchAll(TABLE_MARKER)].map((match) => match[1]));

  return {
    title,
    sourceUrl,
    jiraKeys,
    markdown,
    tables: tables.filter((table) => kept.has(table.id)),
  };
}
