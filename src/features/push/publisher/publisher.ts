import type { DocumentEdit } from "@src/features/push/generator";
import {
  publishConfluenceUpdate,
  publishGitHubUpdate,
} from "@src/features/push/publisher";
import type { RoutedDocument } from "@src/features/push/select-documents";
import type { PlatformCredentials } from "@src/shared";

/**
 * Publishes a document on the platform it belongs to.
 *
 * @param params.codeOwner - Owner of the code repository.
 * @param params.codePrNumber - Pull request the change came from.
 * @param params.codeRepo - Name of the code repository.
 * @param params.codeToken - Token for the code repository.
 * @param params.content - Full new content of the document.
 * @param params.credentials - Credentials for the documentation platforms.
 * @param params.doc - The document to publish.
 * @param params.edits - Edits behind `content`. Empty for new pages.
 * @returns URL of the pull request or comment.
 */
export async function publishDocumentUpdate({
  codeToken,
  credentials,
  edits,
  ...update
}: {
  codeOwner: string;
  codePrNumber: number;
  codeRepo: string;
  codeToken: string;
  content: string;
  credentials: PlatformCredentials;
  doc: RoutedDocument;
  edits: DocumentEdit[];
}): Promise<string> {
  if (update.doc.platform === "confluence") {
    if (!credentials.confluence) {
      throw new Error("Missing Confluence credentials.");
    }
    return publishConfluenceUpdate({
      ...update,
      codeToken,
      confluenceBaseUrl: credentials.confluence.baseUrl,
      edits,
    });
  }
  if (!credentials.docsGithubToken) {
    throw new Error('Missing the "docs-token" input.');
  }
  return publishGitHubUpdate({
    ...update,
    docsGithubToken: credentials.docsGithubToken,
  });
}
