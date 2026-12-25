import type { Element, ElementContent, Root } from "hast";
import { toString } from "hast-util-to-string";
import rehypeParse from "rehype-parse";
import { unified } from "unified";

export interface StorageLinks {
  attachmentUrl(filename: string): string;
  pageUrl(title: string, spaceKey?: string): string;
}

const CALLOUT_MACROS = new Set(["info", "note", "panel", "tip", "warning"]);
const CODE_MACROS = new Set(["code", "noformat"]);

/** Elements that carry settings or ids rather than content. */
const DROPPED_ELEMENTS = new Set([
  "ac:emoticon",
  "ac:parameter",
  "ac:placeholder",
  "ac:task-id",
  "ac:task-status",
]);

/**
 * Converts Confluence storage format (XHTML with `ac:` and `ri:` elements)
 * to a regular HTML tree.
 */
export function parseConfluenceStorage(
  storage: string,
  links: StorageLinks
): Root {
  const tree = unified()
    .use(rehypeParse, { fragment: true })
    .parse(toParsableHtml(storage));
  return {
    ...tree,
    children: convertAll(tree.children as ElementContent[], links),
  };
}

/** An HTML parser knows neither CDATA nor self-closing custom elements. */
function toParsableHtml(storage: string): string {
  return storage
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text: string) =>
      text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    )
    .replace(
      /<((?:ac|at|ri):[\w-]+)((?:\s+[\w:-]+="[^"]*")*)\s*\/>/g,
      "<$1$2></$1>"
    );
}

function convertAll(
  nodes: ElementContent[],
  links: StorageLinks
): ElementContent[] {
  return nodes.flatMap((node) =>
    node.type === "element" ? convert(node, links) : [node]
  );
}

function convert(node: Element, links: StorageLinks): ElementContent[] {
  if (DROPPED_ELEMENTS.has(node.tagName)) {
    return [];
  }
  switch (node.tagName) {
    case "ac:image":
      return convertImage(node, links);
    case "ac:link":
      return convertLink(node, links);
    case "ac:structured-macro":
      return convertMacro(node, links);
    case "ac:task":
      return [element("li", convertAll(node.children, links))];
    case "ac:task-list":
      return [element("ul", convertAll(node.children, links))];
    case "time":
      return [{ type: "text", value: String(node.properties.dateTime ?? "") }];
  }
  const children = convertAll(node.children, links);
  // Layouts, task bodies and comment markers only wrap their content
  return /^(ac|at|ri):/.test(node.tagName) ? children : [{ ...node, children }];
}

function convertMacro(node: Element, links: StorageLinks): ElementContent[] {
  const name = attribute(node, "ac:name") ?? "";
  if (CODE_MACROS.has(name)) {
    const language = parameter(node, "language");
    const code = element(
      "code",
      [{ type: "text", value: textOf(node, "ac:plain-text-body") }],
      language ? { className: [`language-${language}`] } : {}
    );
    return [element("pre", [code])];
  }

  // Macros without a body, such as a table of contents, are drawn by Confluence
  const body = child(node, "ac:rich-text-body");
  if (!body) {
    return [];
  }
  const children = convertAll(body.children, links);
  const title = parameter(node, "title");
  if (title) {
    children.unshift(
      element("p", [element("strong", [{ type: "text", value: title }])])
    );
  }
  return CALLOUT_MACROS.has(name)
    ? [element("blockquote", children)]
    : children;
}

function convertLink(node: Element, links: StorageLinks): ElementContent[] {
  const page = child(node, "ri:page");
  const attachment = child(node, "ri:attachment");
  const title = page && attribute(page, "ri:content-title");
  const filename = attachment && attribute(attachment, "ri:filename");
  const anchor = attribute(node, "ac:anchor");

  const richBody = child(node, "ac:link-body");
  const label = richBody
    ? convertAll(richBody.children, links)
    : [
        {
          type: "text" as const,
          value:
            textOf(node, "ac:plain-text-link-body") ||
            title ||
            filename ||
            anchor ||
            "",
        },
      ];

  if (title) {
    const href = links.pageUrl(title, attribute(page, "ri:space-key"));
    return [element("a", label, { href })];
  }
  if (filename) {
    return [element("a", label, { href: links.attachmentUrl(filename) })];
  }
  // Mentions of people and links to whole spaces keep only their text
  return label;
}

function convertImage(node: Element, links: StorageLinks): ElementContent[] {
  const attachment = child(node, "ri:attachment");
  const external = child(node, "ri:url");
  const filename = attachment && attribute(attachment, "ri:filename");
  const src = filename
    ? links.attachmentUrl(filename)
    : external && attribute(external, "ri:value");
  if (!src) {
    return [];
  }
  const alt = attribute(node, "ac:alt") ?? filename ?? "";
  return [element("img", [], { alt, src })];
}

function element(
  tagName: string,
  children: ElementContent[],
  properties: Element["properties"] = {}
): Element {
  return { children, properties, tagName, type: "element" };
}

function child(node: Element, tagName: string): Element | undefined {
  return node.children.find(
    (item): item is Element =>
      item.type === "element" && item.tagName === tagName
  );
}

function attribute(node: Element, name: string): string | undefined {
  const value = node.properties[name];
  return typeof value === "string" ? value : undefined;
}

function textOf(node: Element, tagName: string): string {
  const match = child(node, tagName);
  return match ? toString(match) : "";
}

function parameter(node: Element, name: string): string | undefined {
  const match = node.children.find(
    (item): item is Element =>
      item.type === "element" &&
      item.tagName === "ac:parameter" &&
      attribute(item, "ac:name") === name
  );
  return match && toString(match);
}
