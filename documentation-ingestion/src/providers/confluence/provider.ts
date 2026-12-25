import { pageUrl } from "@/helpers/page-id";
import { renderPage } from "@/helpers/render-page";
import { env } from "@/lib/env";
import type { ConfluenceConfig } from "@/lib/sources";
import {
  type ConfluencePage,
  fetchPage,
  fetchPagesInSpace,
  fetchSpaceId,
} from "@/providers/confluence/fetcher";
import { parseConfluenceStorage } from "@/providers/confluence/parser";
import type { FetchResult, IDocProvider, RawPage } from "@/providers/interface";

/**
 * Reads a whole Confluence space (`spaceKey`), or one page and everything
 * below it (`pageId`).
 */
export class ConfluenceProvider implements IDocProvider {
  constructor(
    private readonly sourceId: string,
    private readonly config: ConfluenceConfig
  ) {}

  async fetchAll(): Promise<FetchResult> {
    const rootId = "pageId" in this.config ? this.config.pageId : null;
    const spaceId =
      "pageId" in this.config
        ? (await fetchPage(this.config.pageId)).spaceId
        : await fetchSpaceId(this.config.spaceKey);

    const spacePages = await fetchPagesInSpace(spaceId);
    const pages = sortPages(spacePages, rootId);
    if (pages.length === 0) {
      throw new Error(`No published pages found for source '${this.sourceId}'`);
    }

    const included = new Set(pages.map((page) => page.id));
    const byTitle = new Map(spacePages.map((page) => [page.title, page]));
    return {
      complete: true,
      pages: pages.map((page, index) => ({
        ...this.toRawPage(page, included, byTitle),
        nextExternalId: pages[index + 1]?.id ?? null,
        previousExternalId: pages[index - 1]?.id ?? null,
      })),
    };
  }

  private toRawPage(
    page: ConfluencePage,
    included: Set<string>,
    byTitle: Map<string, ConfluencePage>
  ): Omit<RawPage, "nextExternalId" | "previousExternalId"> {
    const tree = parseConfluenceStorage(page.body?.storage?.value ?? "", {
      attachmentUrl: (filename) =>
        wikiUrl(
          `/download/attachments/${page.id}/${encodeURIComponent(filename)}`
        ),
      pageUrl: (title, spaceKey) => {
        const target = spaceKey ? undefined : byTitle.get(title);
        if (target) {
          return wikiUrl(target._links.webui);
        }
        return spaceKey
          ? wikiUrl(`/display/${spaceKey}/${encodeURIComponent(title)}`)
          : wikiUrl(`/search?text=${encodeURIComponent(title)}`);
      },
    });

    const rendered = renderPage(tree, (url) => {
      const absolute = url.startsWith("/")
        ? new URL(url, env.CONFLUENCE_BASE_URL).toString()
        : url;
      const id = absolute.startsWith(env.CONFLUENCE_BASE_URL)
        ? /\/pages\/(\d+)/.exec(absolute)?.[1]
        : undefined;
      return id && included.has(id) ? pageUrl(this.sourceId, id) : absolute;
    });

    return {
      ...rendered,
      externalId: page.id,
      lastModified: new Date(page.version.createdAt).getTime(),
      parentExternalId:
        page.parentId && included.has(page.parentId) ? page.parentId : null,
      sourcePath: page._links.webui,
      sourceUrl: wikiUrl(page._links.webui),
      title: page.title,
    };
  }
}

function wikiUrl(path: string): string {
  return new URL(`/wiki${path}`, env.CONFLUENCE_BASE_URL).toString();
}

/**
 * Puts pages in the order of the page tree, each one followed by its children.
 * With a `rootId`, only that page and its descendants are returned.
 */
export function sortPages(
  pages: ConfluencePage[],
  rootId: string | null
): ConfluencePage[] {
  const ids = new Set(pages.map((page) => page.id));
  const children = new Map<string | null, ConfluencePage[]>();
  for (const page of pages) {
    // The parent can be missing: it may be archived, or a folder
    const parent =
      page.parentId && ids.has(page.parentId) ? page.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), page]);
  }

  const sorted: ConfluencePage[] = [];
  const add = (page: ConfluencePage) => {
    sorted.push(page);
    const below = children.get(page.id) ?? [];
    below
      .toSorted(
        (a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || 0
      )
      .forEach(add);
  };
  const roots = rootId
    ? pages.filter((page) => page.id === rootId)
    : (children.get(null) ?? []);
  roots.forEach(add);
  return sorted;
}
