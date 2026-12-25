import { generatePageId } from "@/helpers/page-id";
import { SyncMonitor, type SyncTrigger } from "@/indexer/sync-monitor";
import { db } from "@/lib/db-client";
import type { ConfluenceConfig, GitHubConfig } from "@/lib/sources";
import { ConfluenceProvider } from "@/providers/confluence/provider";
import { GitBookProvider } from "@/providers/github/gitbook/provider";
import { ReadMeProvider } from "@/providers/github/readme/provider";
import type { FetchResult, IDocProvider, RawPage } from "@/providers/interface";

interface SourceRow {
  config: string;
  id: string;
  provider_id: string;
}

// Syncs of the same source never overlap. Requests that arrive while one is
// running share a single follow-up sync.
const running = new Map<string, Promise<boolean>>();
const queued = new Map<string, Promise<boolean>>();

/**
 * Fetches every page of a source and updates the database to match.
 *
 * @returns Whether the sync succeeded. Errors are logged, not thrown.
 */
export function syncSource(
  sourceId: string,
  trigger: SyncTrigger
): Promise<boolean> {
  const waiting = queued.get(sourceId);
  if (waiting) {
    return waiting;
  }
  const current = running.get(sourceId);
  if (current) {
    const next = current.then(() => {
      queued.delete(sourceId);
      return startSync(sourceId, trigger);
    });
    queued.set(sourceId, next);
    return next;
  }
  return startSync(sourceId, trigger);
}

function startSync(sourceId: string, trigger: SyncTrigger): Promise<boolean> {
  const sync = runSync(sourceId, trigger).finally(() =>
    running.delete(sourceId)
  );
  running.set(sourceId, sync);
  return sync;
}

async function runSync(
  sourceId: string,
  trigger: SyncTrigger
): Promise<boolean> {
  const monitor = new SyncMonitor(sourceId, trigger);
  monitor.start();
  try {
    const result = await getProvider(sourceId).fetchAll();
    savePages(sourceId, result, monitor);
    monitor.complete();
    return true;
  } catch (error) {
    console.error(`[Indexer] Sync failed for '${sourceId}':`, error);
    monitor.fail(error instanceof Error ? error : new Error(String(error)));
    return false;
  }
}

function getProvider(sourceId: string): IDocProvider {
  const source = db
    .query("SELECT id, provider_id, config FROM sources WHERE id = ?")
    .get(sourceId) as SourceRow | null;
  if (!source) {
    throw new Error(`Source '${sourceId}' not found`);
  }

  const config: unknown = JSON.parse(source.config);
  switch (source.provider_id) {
    case "confluence":
      return new ConfluenceProvider(sourceId, config as ConfluenceConfig);
    case "gitbook":
      return new GitBookProvider(sourceId, config as GitHubConfig);
    case "readme":
      return new ReadMeProvider(sourceId, config as GitHubConfig);
    default:
      throw new Error(`Unknown provider '${source.provider_id}'`);
  }
}

/** Syncs every GitHub source that reads from the branch that was pushed to. */
export function syncPushedSources(
  owner: string,
  repo: string,
  branch: string,
  defaultBranch: string
): void {
  const sources = db
    .query(
      "SELECT id, config FROM sources WHERE provider_id IN ('gitbook', 'readme')"
    )
    .all() as Pick<SourceRow, "config" | "id">[];

  for (const source of sources) {
    const config = JSON.parse(source.config) as GitHubConfig;
    const ref = config.ref === "HEAD" ? defaultBranch : config.ref;
    if (
      config.owner.toLowerCase() === owner.toLowerCase() &&
      config.repo.toLowerCase() === repo.toLowerCase() &&
      ref === branch
    ) {
      void syncSource(source.id, "webhook");
    }
  }
}

/** Writes the fetched pages and deletes the ones that no longer exist. */
export function savePages(
  sourceId: string,
  { complete, pages }: FetchResult,
  monitor: SyncMonitor
): void {
  db.transaction(() => {
    const existing = new Map(
      (
        db
          .query("SELECT id, title, html FROM pages WHERE source_id = ?")
          .all(sourceId) as { html: string; id: string; title: string }[]
      ).map((row) => [row.id, row])
    );
    const upsert = db.query(`
      INSERT INTO pages (id, source_id, title, summary, content, html, headings,
                         source_path, source_url, position, last_modified)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title         = excluded.title,
        summary       = excluded.summary,
        content       = excluded.content,
        html          = excluded.html,
        headings      = excluded.headings,
        source_path   = excluded.source_path,
        source_url    = excluded.source_url,
        position      = excluded.position,
        last_modified = excluded.last_modified
    `);

    const saved = new Set<string>();
    for (const [position, page] of pages.entries()) {
      const id = generatePageId(sourceId, page.externalId);
      saved.add(id);
      upsert.run(
        id,
        sourceId,
        page.title,
        page.summary,
        page.content,
        page.html,
        JSON.stringify(page.headings),
        page.sourcePath,
        page.sourceUrl,
        position,
        page.lastModified
      );

      const previous = existing.get(id);
      if (!previous) {
        monitor.addStat("pagesAdded");
      } else if (previous.html !== page.html || previous.title !== page.title) {
        monitor.addStat("pagesUpdated");
      }
    }

    // A page that failed to download still exists, so keep the old copy
    if (complete) {
      for (const id of existing.keys()) {
        if (!saved.has(id)) {
          db.query("DELETE FROM pages WHERE id = ?").run(id);
          monitor.addStat("pagesRemoved");
        }
      }
    }
    saveRelationships(sourceId, pages);
  })();
}

function saveRelationships(sourceId: string, pages: RawPage[]): void {
  db.query(
    `DELETE FROM page_relationships
     WHERE from_page_id IN (SELECT id FROM pages WHERE source_id = ?)`
  ).run(sourceId);

  const insert = db.query(
    `INSERT INTO page_relationships (from_page_id, to_page_id, relationship_type)
     SELECT ?, id, ? FROM pages WHERE id = ?`
  );
  for (const page of pages) {
    const links = {
      next: page.nextExternalId,
      parent: page.parentExternalId,
      previous: page.previousExternalId,
    };
    for (const [type, externalId] of Object.entries(links)) {
      if (externalId) {
        insert.run(
          generatePageId(sourceId, page.externalId),
          type,
          generatePageId(sourceId, externalId)
        );
      }
    }
  }
}
