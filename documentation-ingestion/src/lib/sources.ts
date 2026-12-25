import { readFileSync } from "node:fs";

import { z } from "zod";

import { db } from "@/lib/db-client";
import { env } from "@/lib/env";

const AUDIENCES = {
  developer: "Developers",
  implementer: "Implementers",
  user: "End users",
} as const;

const PROVIDERS = {
  confluence: "Confluence",
  gitbook: "GitBook",
  readme: "ReadMe",
} as const;

const GitHubConfigSchema = z.object({
  basePath: z
    .string()
    .default("")
    .transform((path) => path.replace(/^\/+|\/+$/g, "")),
  owner: z.string(),
  ref: z.string().default("HEAD"),
  repo: z.string(),
});

const ConfluenceConfigSchema = z.union([
  z.object({ pageId: z.string() }).strict(),
  z.object({ spaceKey: z.string() }).strict(),
]);

const SourceFields = {
  audience: z.enum(["developer", "implementer", "user"]),
  id: z.string(),
  name: z.string(),
  product: z.string(),
};

const SourceSchema = z.discriminatedUnion("provider", [
  z.object({
    ...SourceFields,
    config: ConfluenceConfigSchema,
    provider: z.literal("confluence"),
  }),
  z.object({
    ...SourceFields,
    config: GitHubConfigSchema,
    provider: z.literal("gitbook"),
  }),
  z.object({
    ...SourceFields,
    config: GitHubConfigSchema,
    provider: z.literal("readme"),
  }),
]);

export const SourcesFileSchema = z.object({
  products: z.array(
    z.object({ description: z.string(), id: z.string(), name: z.string() })
  ),
  sources: z.array(SourceSchema),
});

export type ConfluenceConfig = z.infer<typeof ConfluenceConfigSchema>;
export type GitHubConfig = z.infer<typeof GitHubConfigSchema>;
export type SourcesFile = z.infer<typeof SourcesFileSchema>;

export function readSourcesFile(): SourcesFile {
  return SourcesFileSchema.parse(
    JSON.parse(readFileSync(env.SOURCES_PATH, "utf8"))
  );
}

/**
 * Makes the database match sources.json. A source that was removed from the
 * file is deleted together with its pages.
 */
export function registerSources({ products, sources }: SourcesFile): void {
  db.transaction(() => {
    for (const [table, rows] of [
      ["audiences", AUDIENCES],
      ["providers", PROVIDERS],
    ] as const) {
      for (const [id, name] of Object.entries(rows)) {
        db.query(`INSERT OR IGNORE INTO ${table} (id, name) VALUES (?, ?)`).run(
          id,
          name
        );
      }
    }

    for (const [position, product] of products.entries()) {
      db.query(
        `INSERT INTO products (id, name, description, position)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           position = excluded.position`
      ).run(product.id, product.name, product.description, position);
    }

    for (const source of sources) {
      // A changed config points somewhere else, so clear last_synced_at to
      // have the source synced again on startup.
      db.query(
        `INSERT INTO sources (id, provider_id, product_id, audience_id, name, config)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           provider_id = excluded.provider_id,
           product_id = excluded.product_id,
           audience_id = excluded.audience_id,
           name = excluded.name,
           last_synced_at = CASE
             WHEN config = excluded.config THEN last_synced_at
           END,
           config = excluded.config`
      ).run(
        source.id,
        source.provider,
        source.product,
        source.audience,
        source.name,
        JSON.stringify(source.config)
      );
    }

    const keep = {
      products: new Set(products.map(({ id }) => id)),
      sources: new Set(sources.map(({ id }) => id)),
    };
    for (const table of ["sources", "products"] as const) {
      const rows = db.query(`SELECT id FROM ${table}`).all() as {
        id: string;
      }[];
      for (const { id } of rows) {
        if (!keep[table].has(id)) {
          db.query(`DELETE FROM ${table} WHERE id = ?`).run(id);
        }
      }
    }
  })();
}
