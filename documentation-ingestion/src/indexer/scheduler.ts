import { syncSource } from "@/indexer/service";
import { db } from "@/lib/db-client";
import { env } from "@/lib/env";

const HOUR = 60 * 60 * 1000;

/** Keeps sources fresh in case a webhook is missed or was never set up. */
export function startScheduler(): void {
  // Syncs that were cut off by a restart will never finish
  db.query(
    `UPDATE sync_log
     SET status = 'error', error_message = 'Interrupted', completed_at = ?
     WHERE status = 'started'`
  ).run(Date.now());

  void syncStaleSources();
  if (env.SYNC_INTERVAL_HOURS > 0) {
    setInterval(syncStaleSources, Math.min(env.SYNC_INTERVAL_HOURS, 1) * HOUR);
  }
}

/** Syncs, one at a time, the sources that are older than the interval. */
async function syncStaleSources(): Promise<void> {
  const oldest =
    env.SYNC_INTERVAL_HOURS > 0
      ? Date.now() - env.SYNC_INTERVAL_HOURS * HOUR
      : 0;
  const sources = db
    .query(
      `SELECT id FROM sources
       WHERE last_synced_at IS NULL OR last_synced_at <= ?`
    )
    .all(oldest) as { id: string }[];

  for (const { id } of sources) {
    await syncSource(id, "schedule");
  }
}
