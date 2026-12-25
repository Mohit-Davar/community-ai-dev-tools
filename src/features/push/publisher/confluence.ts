import { getOctokit } from "@actions/github";
import type { DocumentEdit } from "@src/features/push/generator";
import type { RoutedDocument } from "@src/features/push/select-documents";

/** GitHub rejects comments above 65,536 characters. */
const MAX_CONTENT_LENGTH = 60_000;

/** Uses a longer fence than the content does, so the block can't end early. */
function codeBlock(content: string): string {
  const longestRun = Math.max(
    2,
    ...Array.from(content.matchAll(/`+/g), ([run]) => run.length)
  );
  const fence = "`".repeat(longestRun + 1);
  return `${fence}html\n${content}\n${fence}`;
}

function renderEdits(edits: DocumentEdit[]): string {
  return edits
    .map((edit) =>
      edit.operation === "append"
        ? `**Add to the end**\n\n${codeBlock(edit.content ?? "")}`
        : `**Find**\n\n${codeBlock(edit.search ?? "")}\n\n**Replace with**\n\n${codeBlock(edit.replace ?? "")}`
    )
    .join("\n\n");
}

/**
 * Suggests a Confluence change as a comment on the source pull request.
 *
 * Confluence pages have no review step, so nothing is written to the wiki
 * directly. Someone reads the comment and applies the change.
 *
 * @param params.codeOwner - Owner of the code repository.
 * @param params.codePrNumber - Pull request to comment on.
 * @param params.codeRepo - Name of the code repository.
 * @param params.codeToken - Token for the code repository.
 * @param params.confluenceBaseUrl - Base URL of the Confluence site.
 * @param params.content - Full new content of the page.
 * @param params.doc - The page to update or create.
 * @param params.edits - Edits behind `content`. Shown on their own when the
 *   whole page is too long for a comment. Empty for new pages.
 * @returns URL of the comment.
 */
export async function publishConfluenceUpdate({
  codeOwner,
  codePrNumber,
  codeRepo,
  codeToken,
  confluenceBaseUrl,
  content,
  doc,
  edits,
}: {
  codeOwner: string;
  codePrNumber: number;
  codeRepo: string;
  codeToken: string;
  confluenceBaseUrl: string;
  content: string;
  doc: RoutedDocument;
  edits: DocumentEdit[];
}): Promise<string> {
  const isNew = doc.action === "create";
  const pageUrl = isNew
    ? new URL(`/wiki/spaces/${doc.path}`, confluenceBaseUrl)
    : new URL(
        `/wiki/pages/viewpage.action?pageId=${doc.path}`,
        confluenceBaseUrl
      );

  const proposal =
    content.length <= MAX_CONTENT_LENGTH || edits.length === 0
      ? codeBlock(content)
      : renderEdits(edits);
  if (proposal.length > MAX_CONTENT_LENGTH + 100) {
    throw new Error(
      `The proposed change to "${doc.path}" is too long for a GitHub comment.`
    );
  }

  const { data: comment } = await getOctokit(
    codeToken
  ).rest.issues.createComment({
    body: [
      `### Documentation ${isNew ? "page" : "update"} suggested`,
      "",
      isNew
        ? `**New page:** ${doc.title} (in [${doc.path}](${pageUrl}))`
        : `**Page:** [${doc.path}](${pageUrl})`,
      `**Why:** ${doc.reason}`,
      `**Audience:** ${doc.audience}`,
      "",
      "<details>",
      "<summary>Proposed content (Confluence storage format)</summary>",
      "",
      proposal,
      "",
      "</details>",
      "",
      "To apply it, open the page editor, choose **View storage format** and paste the content.",
      "",
      "---",
      "_Posted by Mifos Hawk._",
    ].join("\n"),
    issue_number: codePrNumber,
    owner: codeOwner,
    repo: codeRepo,
  });
  return comment.html_url;
}
