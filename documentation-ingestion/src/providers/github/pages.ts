import { posix } from "node:path";

import pLimit from "p-limit";

import { pageUrl } from "@/helpers/page-id";
import { type ParsedMarkdown, parseMarkdown } from "@/helpers/parse-markdown";
import { type RenderedPage, renderPage } from "@/helpers/render-page";
import type { GitHubConfig } from "@/lib/sources";
import {
  fetchFileContent,
  fileUrl,
  rawFileUrl,
} from "@/providers/github/fetcher";

/** Files fetched at the same time. */
const CONCURRENCY = 5;

export interface MarkdownPage extends RenderedPage {
  frontmatter: ParsedMarkdown["frontmatter"];
  path: string;
}

export interface MarkdownPages {
  complete: boolean;
  /** In the order the paths were given. */
  pages: MarkdownPage[];
}

/**
 * Fetches and renders Markdown files. A file that fails is logged and left
 * out, and `complete` is false.
 */
export async function fetchMarkdownPages(
  sourceId: string,
  config: GitHubConfig,
  paths: string[]
): Promise<MarkdownPages> {
  const known = new Set(paths);
  const limit = pLimit(CONCURRENCY);

  const pages = await Promise.all(
    paths.map((path) =>
      limit(async () => {
        try {
          const raw = await fetchFileContent(config, path);
          const { frontmatter, tree } = parseMarkdown(raw);
          const rendered = renderPage(tree, (url, kind) =>
            resolveFileUrl(url, kind, path, known, sourceId, config)
          );
          return { ...rendered, frontmatter, path };
        } catch (error) {
          console.warn(`[GitHub] Skipped ${path}:`, error);
          return null;
        }
      })
    )
  );
  return {
    complete: !pages.includes(null),
    pages: pages.filter((page) => page !== null),
  };
}

/** Points relative links at the portal, or at GitHub for other files. */
export function resolveFileUrl(
  url: string,
  kind: "image" | "link",
  from: string,
  pages: Set<string>,
  sourceId: string,
  config: GitHubConfig
): string {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#|$)/i.test(url)) {
    return url;
  }
  const [, pathname = "", hash = ""] = /^([^?#]*)[^#]*(#.*)?$/.exec(url) ?? [];
  const base = pathname.startsWith("/") ? config.basePath : posix.dirname(from);
  const target = posix
    .join(base, safeDecode(pathname))
    .replace(/^(?:\.?\/)+|\/$/g, "");

  if (kind === "image") {
    return rawFileUrl(config, target);
  }
  const page = [
    target,
    `${target}.md`,
    `${target}/README.md`,
    `${target}/index.md`,
  ].find((path) => pages.has(path));
  return page ? pageUrl(sourceId, page) + hash : fileUrl(config, target) + hash;
}

export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
