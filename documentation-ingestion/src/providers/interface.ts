import type { RenderedPage } from "@/helpers/render-page";

export interface RawPage extends Omit<RenderedPage, "title"> {
  /** Unique within the source, e.g. a file path or a Confluence page id. */
  externalId: string;
  /** Unix time in milliseconds, or null when the source doesn't say. */
  lastModified: number | null;
  nextExternalId: string | null;
  parentExternalId: string | null;
  previousExternalId: string | null;
  /** Shown in search results, e.g. "guides/setup.md". */
  sourcePath: string;
  /** Address of the original page. */
  sourceUrl: string;
  title: string;
}

export interface FetchResult {
  /** False when a page could not be fetched, so nothing should be deleted. */
  complete: boolean;
  /** In reading order. */
  pages: RawPage[];
}

export interface IDocProvider {
  fetchAll(): Promise<FetchResult>;
}
