import { AudienceSchema } from "@src/shared";
import { z } from "zod";

/** A document the LLM picked, before it is checked against the configuration. */
export const SelectedDocumentSchema = z.object({
  /** Whether to change an existing document or write a new one. */
  action: z.enum(["update", "create"]),
  /** GitHub path, Confluence page ID, or (for new Confluence pages) space key. */
  path: z.string(),
  /** Why the document needs work. */
  reason: z.string(),
  /** Changed code files that matter for this document. */
  relatedFiles: z.array(z.string()),
  /** Number of the source, as listed in the prompt. */
  source: z.number().int(),
  /** Title of the new page. Null for updates. */
  title: z.string().nullable(),
});

export const SelectedDocumentsSchema = z.object({
  documents: z.array(SelectedDocumentSchema),
});

export type SelectedDocument = z.infer<typeof SelectedDocumentSchema>;

/**
 * A selected document combined with the settings of the source it belongs to.
 * Failed documents are saved to disk in this shape so they can be retried.
 */
export const RoutedDocumentSchema = SelectedDocumentSchema.omit({
  source: true,
}).extend({
  audience: AudienceSchema,
  /** Branch to read from and open the PR against. Empty for Confluence. */
  branch: z.string(),
  platform: z.enum(["gitbook", "readme", "confluence"]),
});

export type RoutedDocument = z.infer<typeof RoutedDocumentSchema>;

/** A cached directory or page listing. */
export interface CacheEntry {
  /** Cached file or page entries. */
  files: string[];
  /** Unix timestamp (milliseconds) when the entry was cached. */
  timestamp: number;
}

/** Contents of the on-disk cache file. */
export interface CacheData {
  /** Cached listings by cache key. */
  listings: Record<string, CacheEntry>;
}
