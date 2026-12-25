import type { Root as HastRoot } from "hast";
import yaml from "js-yaml";
import rehypeRaw from "rehype-raw";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";

export interface ParsedMarkdown {
  frontmatter: Record<string, unknown>;
  tree: HastRoot;
}

const processor = unified()
  .use(remarkParse)
  .use(remarkFrontmatter, ["yaml"])
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw);

export function parseMarkdown(raw: string): ParsedMarkdown {
  const mdast = processor.parse(convertGitBookTags(raw));
  const [first] = mdast.children;
  return {
    frontmatter: first?.type === "yaml" ? parseFrontmatter(first.value) : {},
    tree: processor.runSync(mdast) as HastRoot,
  };
}

function parseFrontmatter(value: string): Record<string, unknown> {
  try {
    const data = yaml.load(value);
    return data && typeof data === "object"
      ? (data as Record<string, unknown>)
      : {};
  } catch {
    // Broken frontmatter shouldn't keep the page out of the portal
    return {};
  }
}

/** GitBook wraps content in `{% %}` tags that plain Markdown doesn't know. */
function convertGitBookTags(markdown: string): string {
  return markdown
    .replace(/^[ \t]*\{%\s*hint\b.*?%\}[ \t]*$/gm, "\n<blockquote>\n")
    .replace(/^[ \t]*\{%\s*endhint\s*%\}[ \t]*$/gm, "\n</blockquote>\n")
    .replace(/^[ \t]*\{%\s*embed\s+url="([^"]+)".*?%\}[ \t]*$/gm, "\n<$1>\n")
    .replace(/^[ \t]*\{%.*?%\}[ \t]*$/gm, "");
}
