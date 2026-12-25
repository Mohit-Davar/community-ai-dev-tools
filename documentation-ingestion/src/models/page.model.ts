import type { Heading } from "@/helpers/render-page";
import { db } from "@/lib/db-client";
import { filterParams, FILTERS, type PageFilters } from "@/models/filters";

export interface PageSummary {
  audience: string;
  id: string;
  parent_id: string | null;
  product_id: string;
  source_id: string;
  source_name: string;
  summary: string;
  title: string;
}

export interface PageLink {
  id: string;
  summary: string;
  title: string;
}

export interface PageDetails extends PageSummary {
  children: PageLink[];
  headings: Heading[];
  html: string;
  last_modified: number | null;
  next: PageLink | null;
  parent: PageLink | null;
  previous: PageLink | null;
  product_name: string;
  provider: string;
  source_url: string;
}

const PAGE_COLUMNS = `
  p.id, p.title, p.summary,
  s.id AS source_id, s.name AS source_name,
  s.product_id, s.audience_id AS audience,
  (SELECT to_page_id FROM page_relationships
   WHERE from_page_id = p.id AND relationship_type = 'parent') AS parent_id
`;

/** Lists pages in reading order, source by source. */
export function getPagesQuery(filters: PageFilters): PageSummary[] {
  return db
    .query(
      `SELECT ${PAGE_COLUMNS}
       FROM pages p JOIN sources s ON p.source_id = s.id
       WHERE ${FILTERS}
       ORDER BY s.rowid, p.position`
    )
    .all(filterParams(filters)) as PageSummary[];
}

/** Returns a page with links to the pages around it. */
export function getPageByIdQuery(pageId: string): PageDetails | null {
  const page = db
    .query(
      `SELECT ${PAGE_COLUMNS}, p.html, p.headings, p.last_modified,
              p.source_url, pr.name AS provider, product.name AS product_name
       FROM pages p
       JOIN sources s        ON p.source_id = s.id
       JOIN providers pr     ON s.provider_id = pr.id
       JOIN products product ON s.product_id = product.id
       WHERE p.id = ?`
    )
    .get(pageId) as
    (Omit<PageDetails, "headings"> & { headings: string }) | null;
  if (!page) {
    return null;
  }

  const links = db
    .query(
      `SELECT p.id, p.title, p.summary, r.relationship_type AS type
       FROM page_relationships r JOIN pages p ON r.to_page_id = p.id
       WHERE r.from_page_id = ?`
    )
    .all(pageId) as (PageLink & { type: string })[];
  const linkTo = (type: string): PageLink | null => {
    const link = links.find((item) => item.type === type);
    return link
      ? { id: link.id, summary: link.summary, title: link.title }
      : null;
  };
  const children = db
    .query(
      `SELECT p.id, p.title, p.summary
       FROM page_relationships r JOIN pages p ON r.from_page_id = p.id
       WHERE r.to_page_id = ? AND r.relationship_type = 'parent'
       ORDER BY p.position`
    )
    .all(pageId) as PageLink[];

  return {
    ...page,
    children,
    headings: JSON.parse(page.headings),
    next: linkTo("next"),
    parent: linkTo("parent"),
    previous: linkTo("previous"),
  };
}
