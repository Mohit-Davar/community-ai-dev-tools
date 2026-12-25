import type { RoutedDocument } from "@src/features/push/select-documents";

/** What happened to one document. */
export type ProcessResult =
  | { doc: RoutedDocument; status: "published"; url: string }
  | { doc: RoutedDocument; reason: string; status: "skipped" }
  | { doc: RoutedDocument; error: Error; status: "failed" };
