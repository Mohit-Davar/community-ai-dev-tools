import { createHash } from "node:crypto";

/** The id a page keeps across syncs, so links to it stay valid. */
export function generatePageId(sourceId: string, externalId: string): string {
  return createHash("sha256")
    .update(`${sourceId}:${externalId}`)
    .digest("hex")
    .slice(0, 16);
}

/** Where the portal shows a page. */
export function pageUrl(sourceId: string, externalId: string): string {
  return `/doc/${generatePageId(sourceId, externalId)}`;
}
