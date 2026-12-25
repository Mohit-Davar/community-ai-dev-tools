import { db } from "@/lib/db-client";
import { filterParams, FILTERS, type PageFilters } from "@/models/filters";

export interface SearchParams extends PageFilters {
  limit: number;
  q: string;
}

export interface SearchResult {
  audience: string;
  id: string;
  product_id: string;
  product_name: string;
  /** Plain text in which matches are wrapped in <mark> and </mark>. */
  snippet: string;
  source_name: string;
  title: string;
}

/** Full-text search over titles and content. Title matches rank higher. */
export function searchQuery({
  limit,
  q,
  ...filters
}: SearchParams): SearchResult[] {
  const query = toFtsQuery(q);
  if (!query) {
    return [];
  }
  return db
    .query(
      `SELECT p.id, p.title, s.name AS source_name, s.product_id,
              s.audience_id AS audience, product.name AS product_name,
              snippet(page_search, 1, '<mark>', '</mark>', '...', 24) AS snippet
       FROM page_search
       JOIN pages p          ON page_search.rowid = p.rowid
       JOIN sources s        ON p.source_id = s.id
       JOIN products product ON s.product_id = product.id
       WHERE page_search MATCH $query AND ${FILTERS}
       ORDER BY bm25(page_search, 10, 1)
       LIMIT $limit`
    )
    .all({
      ...filterParams(filters),
      $limit: limit,
      $query: query,
    }) as SearchResult[];
}

/**
 * Quotes every word so that characters such as `-` or `"` aren't read as
 * search operators. The last word also matches as a prefix, for search as you type.
 */
export function toFtsQuery(q: string): string {
  const words = q.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.length > 0
    ? `${words.map((word) => `"${word}"`).join(" ")}*`
    : "";
}
