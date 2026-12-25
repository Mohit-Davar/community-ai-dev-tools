import { posix } from "node:path";

import type { GitHubConfig } from "@/lib/sources";
import { fetchFileContent, fetchFilePaths } from "@/providers/github/fetcher";
import { fileUrl } from "@/providers/github/fetcher";
import { parseSummaryMd } from "@/providers/github/gitbook/parser";
import { fetchMarkdownPages } from "@/providers/github/pages";
import type { FetchResult, IDocProvider } from "@/providers/interface";

/**
 * Reads a GitBook repository. `SUMMARY.md` decides which pages exist, their
 * titles, and the reading order.
 */
export class GitBookProvider implements IDocProvider {
  constructor(
    private readonly sourceId: string,
    private readonly config: GitHubConfig
  ) {}

  async fetchAll(): Promise<FetchResult> {
    const { config, sourceId } = this;
    const [summary, files] = await Promise.all([
      fetchFileContent(config, this.fullPath("SUMMARY.md")),
      fetchFilePaths(config),
    ]);

    // SUMMARY.md may list pages that have since been deleted
    const listed = new Map(
      parseSummaryMd(summary)
        .map((page) => [this.fullPath(page.path), page] as const)
        .filter(([path]) => files.has(path))
    );
    const { complete, pages } = await fetchMarkdownPages(sourceId, config, [
      ...listed.keys(),
    ]);

    return {
      complete,
      pages: pages.map(({ path, title, ...page }, index) => {
        const parentPath = listed.get(path)?.parentPath;
        return {
          ...page,
          externalId: path,
          lastModified: null,
          nextExternalId: pages[index + 1]?.path ?? null,
          parentExternalId: parentPath ? this.fullPath(parentPath) : null,
          previousExternalId: pages[index - 1]?.path ?? null,
          sourcePath: path,
          sourceUrl: fileUrl(config, path),
          title:
            listed.get(path)?.title || title || posix.basename(path, ".md"),
        };
      }),
    };
  }

  /** Paths in SUMMARY.md are relative to the folder it is in. */
  private fullPath(path: string): string {
    return posix.join(this.config.basePath, path);
  }
}
