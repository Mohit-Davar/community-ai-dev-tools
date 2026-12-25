import {
  type DocumentEdit,
  DocumentEditsSchema,
  NEW_DOCUMENT_PROMPT,
  NewDocumentSchema,
  SYSTEM_PROMPT,
} from "@src/features/push/generator";
import type { RoutedDocument } from "@src/features/push/select-documents";
import { callWithRetry, type PRContext } from "@src/shared";

function describeDocument(doc: RoutedDocument): string {
  const format =
    doc.platform === "confluence"
      ? "Confluence storage format (XHTML)"
      : "Markdown";
  return [
    "# Document",
    `Audience: ${doc.audience}`,
    `Format: ${format}`,
    `Reason for the change: ${doc.reason}`,
  ].join("\n");
}

function describePullRequest(prContext: PRContext): string {
  const commits = prContext.commits.map((commit) => `- ${commit}`).join("\n");
  return [
    "# Pull Request Context",
    `## Title\n${prContext.title}`,
    `## Description\n${prContext.description || "(none)"}`,
    `## Commits\n${commits || "(none)"}`,
    `## Net Diff\n${prContext.diff}`,
  ].join("\n\n");
}

/**
 * Works out the edits an existing document needs.
 *
 * @param prContext - Pull request metadata, with the diff narrowed to the files
 *   that matter for this document.
 * @param doc - The document being updated.
 * @param currentContent - Current document contents.
 * @returns Replace and append operations, or an empty list if nothing changes.
 */
export async function generateDocumentEdits(
  prContext: PRContext,
  doc: RoutedDocument,
  currentContent: string
): Promise<DocumentEdit[]> {
  const { edits } = await callWithRetry({
    schema: DocumentEditsSchema,
    schemaName: "document_edits",
    systemPrompt: SYSTEM_PROMPT,
    userMessage: [
      describePullRequest(prContext),
      describeDocument(doc),
      `## Current Content\n\n${currentContent}`,
    ].join("\n\n"),
  });
  return edits;
}

/** Writes the content of a page that does not exist yet. */
export async function generateNewDocument(
  prContext: PRContext,
  doc: RoutedDocument
): Promise<string> {
  const { content } = await callWithRetry({
    schema: NewDocumentSchema,
    schemaName: "new_document",
    systemPrompt: NEW_DOCUMENT_PROMPT,
    userMessage: [
      describePullRequest(prContext),
      describeDocument(doc),
      `Title: ${doc.title}`,
    ].join("\n\n"),
  });
  return content;
}
