import * as fs from "node:fs";
import * as path from "node:path";

import * as core from "@actions/core";
import {
  type RoutedDocument,
  RoutedDocumentSchema,
} from "@src/features/push/select-documents";
import { getWorkspacePath } from "@src/shared";
import { z } from "zod";

/** Failed documents, keyed by `owner/repo#number`. */
const RetryStateSchema = z.record(z.string(), z.array(RoutedDocumentSchema));

function getStatePath(): string {
  return path.join(getWorkspacePath(), ".mifoshawk", "failed-documents.json");
}

function readState(): z.infer<typeof RetryStateSchema> {
  const statePath = getStatePath();
  if (!fs.existsSync(statePath)) {
    return {};
  }
  try {
    return RetryStateSchema.parse(
      JSON.parse(fs.readFileSync(statePath, "utf8"))
    );
  } catch (error) {
    core.warning(`Ignoring unreadable retry state: ${error}`);
    return {};
  }
}

/** Documents that failed for this pull request, or null if none are recorded. */
export function loadFailedDocuments(prKey: string): RoutedDocument[] | null {
  return readState()[prKey] ?? null;
}

/**
 * Records which documents failed, so the next attempt can retry just those.
 * An empty list clears the entry.
 */
export function saveFailedDocuments(
  prKey: string,
  documents: RoutedDocument[]
): void {
  const state = readState();
  if (documents.length > 0) {
    state[prKey] = documents;
  } else {
    delete state[prKey];
  }
  const statePath = getStatePath();
  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), "utf8");
  } catch (error) {
    core.warning(`Could not save retry state: ${error}`);
  }
}
