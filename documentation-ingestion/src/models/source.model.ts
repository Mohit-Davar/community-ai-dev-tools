import { db } from "@/lib/db-client";

export interface Source {
  audience: string;
  id: string;
  last_sync_error: string | null;
  /** Null until the first sync starts. */
  last_sync_status: "error" | "started" | "success" | null;
  last_synced_at: number | null;
  name: string;
  pages: number;
  product_id: string;
  provider: string;
}

/** Lists sources with the result of their latest sync. */
export function getSourcesQuery(): Source[] {
  return db
    .query(
      `SELECT s.id, s.name, s.provider_id AS provider, s.product_id,
              s.audience_id AS audience, s.last_synced_at,
              l.status AS last_sync_status, l.error_message AS last_sync_error,
              (SELECT COUNT(*) FROM pages WHERE source_id = s.id) AS pages
       FROM sources s
       LEFT JOIN sync_log l ON l.rowid = (
         SELECT rowid FROM sync_log
         WHERE source_id = s.id ORDER BY started_at DESC, rowid DESC LIMIT 1
       )`
    )
    .all() as Source[];
}

export function getSourceByIdQuery(sourceId: string) {
  return db
    .query("SELECT id, provider_id FROM sources WHERE id = ?")
    .get(sourceId) as { id: string; provider_id: string } | null;
}
