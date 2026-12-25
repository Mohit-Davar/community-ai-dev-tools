// Responses of the documentation-ingestion API

export type AudienceId = "developer" | "implementer" | "user";

export interface Product {
  /** Number of pages for each audience. */
  audiences: Partial<Record<AudienceId, number>>;
  description: string;
  id: string;
  name: string;
  pages: number;
}

export interface PageLink {
  id: string;
  summary: string;
  title: string;
}

export interface PageSummary extends PageLink {
  audience: AudienceId;
  parent_id: string | null;
  product_id: string;
  source_id: string;
  source_name: string;
}

export interface Page extends PageSummary {
  children: PageLink[];
  headings: { depth: number; id: string; text: string }[];
  /** Already sanitised by the API. */
  html: string;
  last_modified: number | null;
  next: PageLink | null;
  parent: PageLink | null;
  previous: PageLink | null;
  product_name: string;
  provider: string;
  source_url: string;
}

export interface SearchResult {
  audience: AudienceId;
  id: string;
  product_id: string;
  product_name: string;
  /** Plain text in which matches are wrapped in <mark> and </mark>. */
  snippet: string;
  source_name: string;
  title: string;
}
