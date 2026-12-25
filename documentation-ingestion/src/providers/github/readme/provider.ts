import { posix } from "node:path";

import type { GitHubConfig } from "@/lib/sources";
import {
  fetchFileContent,
  fetchFilePaths,
  fileUrl,
} from "@/providers/github/fetcher";
import { fetchMarkdownPages } from "@/providers/github/pages";
import { parseOrderYaml } from "@/providers/github/readme/parser";
import type { FetchResult, IDocProvider } from "@/providers/interface";

/** File names, in display order, for each folder that has an `_order.yaml`. */
export type OrderMap = Map<string, string[]>;

/**
 * Reads a folder of Markdown files, as synced by ReadMe. Pages are sorted by
 * the `_order.yaml` in each folder, or by name when there is none.
 */
export class ReadMeProvider implements IDocProvider {
  constructor(
    private readonly sourceId: string,
    private readonly config: GitHubConfig
  ) {}

  async fetchAll(): Promise<FetchResult> {
    const { config, sourceId } = this;
    const prefix = config.basePath ? `${config.basePath}/` : "";
    const files = [...(await fetchFilePaths(config))].filter((path) =>
      path.startsWith(prefix)
    );

    const order: OrderMap = new Map();
    await Promise.all(
      files
        .filter((path) => posix.basename(path) === "_order.yaml")
        .map(async (path) => {
          const content = await fetchFileContent(config, path);
          order.set(posix.dirname(path), parseOrderYaml(content));
        })
    );

    const paths = sortPaths(
      files.filter((path) => path.endsWith(".md")),
      order
    );
    const result = await fetchMarkdownPages(sourceId, config, paths);
    const pages = result.pages.filter(
      (page) => page.frontmatter.hidden !== true
    );
    if (pages.length === 0) {
      throw new Error(`No Markdown pages found for source '${sourceId}'`);
    }

    const known = new Set(pages.map((page) => page.path));
    return {
      complete: result.complete,
      pages: pages.map(({ frontmatter, path, title, ...page }, index) => ({
        ...page,
        externalId: path,
        lastModified: null,
        nextExternalId: pages[index + 1]?.path ?? null,
        parentExternalId: findParent(path, known),
        previousExternalId: pages[index - 1]?.path ?? null,
        sourcePath: path,
        sourceUrl: fileUrl(config, path),
        title:
          (typeof frontmatter.title === "string" && frontmatter.title) ||
          title ||
          posix.basename(path, ".md"),
      })),
    };
  }
}

/** Sorts files folder by folder, with a folder's index page first. */
export function sortPaths(paths: string[], order: OrderMap): string[] {
  const rank = (folder: string, name: string) => {
    if (isIndex(name)) {
      return -1;
    }
    const index = order.get(folder)?.indexOf(name.replace(/\.md$/, "")) ?? -1;
    return index === -1 ? Infinity : index;
  };
  return paths.toSorted((a, b) => {
    const [left, right] = [a.split("/"), b.split("/")];
    // Compare the first segment that differs, inside the folder they share
    const depth = left.findIndex((segment, i) => segment !== right[i]);
    if (depth === -1) {
      return 0;
    }
    const folder = left.slice(0, depth).join("/") || ".";
    const [x, y] = [left[depth] ?? "", right[depth] ?? ""];
    const [rankX, rankY] = [rank(folder, x), rank(folder, y)];
    return rankX === rankY ? x.localeCompare(y) : rankX - rankY;
  });
}

function isIndex(name: string): boolean {
  return /^(?:index|readme)\.md$/i.test(name);
}

/** The index page of the closest folder above, if there is one. */
function findParent(path: string, pages: Set<string>): string | null {
  let folder = posix.dirname(path);
  if (isIndex(posix.basename(path))) {
    folder = posix.dirname(folder);
  }
  while (true) {
    for (const name of ["index.md", "README.md", "readme.md"]) {
      const candidate = posix.join(folder, name);
      if (candidate !== path && pages.has(candidate)) {
        return candidate;
      }
    }
    if (folder === ".") {
      return null;
    }
    folder = posix.dirname(folder);
  }
}
