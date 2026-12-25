import * as core from "@actions/core";
import {
  type DocumentEdit,
  generateDocumentEdits,
  generateNewDocument,
} from "@src/features/push/generator";
import { publishDocumentUpdate } from "@src/features/push/publisher";
import { retrieveDocumentContent } from "@src/features/push/retriever";
import {
  loadFailedDocuments,
  saveFailedDocuments,
} from "@src/features/push/retry-state";
import {
  type RoutedDocument,
  selectDocuments,
} from "@src/features/push/select-documents";
import type { ProcessResult } from "@src/features/push/types";
import {
  validateEdits,
  validateNewDocument,
  type ValidationResult,
} from "@src/features/push/validator";
import {
  describeError,
  expectError,
  filterDiffByFiles,
  getConfig,
  getPRContext,
  type PlatformCredentials,
  type PRContext,
} from "@src/shared";
import pLimit from "p-limit";

const MAX_CONCURRENT_DOCUMENTS = 3;

interface MergeParams {
  credentials: PlatformCredentials;
  owner: string;
  prNumber: number;
  repo: string;
  /** Only retry the documents that failed in an earlier attempt. */
  retryFailed: boolean;
  token: string;
}

/** Narrows the pull request to the files that matter for one document. */
function focusContext(prContext: PRContext, doc: RoutedDocument): PRContext {
  const diff = filterDiffByFiles(prContext.diff, doc.relatedFiles);
  // Fall back to the full diff if the LLM named files that aren't in it.
  return diff ? { ...prContext, diff } : prContext;
}

/** Writes the new content of a document and checks it. */
async function draftDocument(
  prContext: PRContext,
  doc: RoutedDocument,
  credentials: PlatformCredentials
): Promise<ValidationResult & { edits: DocumentEdit[] }> {
  if (doc.action === "create") {
    const content = await generateNewDocument(prContext, doc);
    return { ...validateNewDocument(content), edits: [] };
  }
  const currentContent = await retrieveDocumentContent(doc, credentials);
  const edits = await generateDocumentEdits(prContext, doc, currentContent);
  if (edits.length === 0) {
    return { edits, isValid: false, reason: "The document is up to date." };
  }
  return { ...validateEdits(currentContent, edits, prContext.diff), edits };
}

async function processDocument(
  prContext: PRContext,
  doc: RoutedDocument,
  { credentials, owner, prNumber, repo, token }: MergeParams
): Promise<ProcessResult> {
  try {
    const draft = await draftDocument(
      focusContext(prContext, doc),
      doc,
      credentials
    );
    if (!draft.isValid || !draft.updatedContent) {
      return { doc, reason: draft.reason, status: "skipped" };
    }
    const url = await publishDocumentUpdate({
      codeOwner: owner,
      codePrNumber: prNumber,
      codeRepo: repo,
      codeToken: token,
      content: draft.updatedContent,
      credentials,
      doc,
      edits: draft.edits,
    });
    return { doc, status: "published", url };
  } catch (error) {
    return {
      doc,
      error: error instanceof Error ? error : new Error(String(error)),
      status: "failed",
    };
  }
}

/**
 * Updates the documentation after a pull request is merged.
 *
 * Picks the affected documents, drafts and checks each change, then publishes
 * it. One failing document doesn't stop the others: failures are saved, and
 * re-running the job retries only those.
 *
 * @throws If a document failed, so the job is marked as failed and can be re-run.
 */
export async function handleMerge(params: MergeParams): Promise<void> {
  const { credentials, owner, prNumber, repo, retryFailed, token } = params;

  const documentation = getConfig().documentation;
  if (!documentation?.documents.length || documentation.enabled === false) {
    core.info("Documentation updates are not configured.");
    return;
  }

  const [contextError, prContext] = await expectError(
    getPRContext({ owner, prNumber, repo, token })
  );
  if (contextError) {
    throw new Error("Failed to collect pull request context", {
      cause: contextError,
    });
  }

  const prKey = `${owner}/${repo}#${prNumber}`;
  let documents = retryFailed ? loadFailedDocuments(prKey) : null;
  if (documents) {
    core.info(`Retrying ${documents.length} failed document(s).`);
  } else {
    const [selectionError, selected] = await expectError(
      selectDocuments(prContext, documentation.documents, credentials)
    );
    if (selectionError) {
      throw new Error("Failed to select relevant documents", {
        cause: selectionError,
      });
    }
    documents = selected;
  }
  if (documents.length === 0) {
    core.info("No documentation updates required.");
    return;
  }

  const limit = pLimit(MAX_CONCURRENT_DOCUMENTS);
  const results = await Promise.all(
    documents.map((doc) => limit(() => processDocument(prContext, doc, params)))
  );

  const failed: RoutedDocument[] = [];
  for (const result of results) {
    if (result.status === "published") {
      core.info(`Published ${result.doc.path}: ${result.url}`);
    } else if (result.status === "skipped") {
      core.info(`Skipped ${result.doc.path}: ${result.reason}`);
    } else {
      core.error(`${result.doc.path}: ${describeError(result.error)}`);
      failed.push(result.doc);
    }
  }
  saveFailedDocuments(prKey, failed);
  if (failed.length > 0) {
    throw new Error(
      `${failed.length} of ${results.length} document(s) failed. Re-run the job to retry them.`
    );
  }
}
