import * as path from "node:path/posix";

import * as core from "@actions/core";
import { getOctokit } from "@actions/github";
import {
  addToOrderFile,
  addToSummary,
  INDEX_FILES,
} from "@src/features/push/publisher/docs-index";
import { parseGitHubPath } from "@src/features/push/retriever";
import type { RoutedDocument } from "@src/features/push/select-documents";

type Octokit = ReturnType<typeof getOctokit>;

interface RepoRef {
  branch: string;
  owner: string;
  repo: string;
}

interface RepoFile {
  content: string;
  sha: string;
}

/** Reads a file, or returns null if it does not exist. */
async function readFile(
  octokit: Octokit,
  { branch, owner, repo }: RepoRef,
  filePath: string
): Promise<RepoFile | null> {
  try {
    const { data } = await octokit.rest.repos.getContent({
      owner,
      path: filePath,
      ref: branch,
      repo,
    });
    if (Array.isArray(data) || data.type !== "file") {
      throw new Error(`"${filePath}" is not a file.`);
    }
    return {
      content: Buffer.from(data.content, "base64").toString("utf8"),
      sha: data.sha,
    };
  } catch (error) {
    if (error instanceof Error && "status" in error && error.status === 404) {
      return null;
    }
    throw error;
  }
}

async function commitFile(
  octokit: Octokit,
  { branch, owner, repo }: RepoRef,
  filePath: string,
  content: string,
  sha: string | undefined
): Promise<void> {
  await octokit.rest.repos.createOrUpdateFileContents({
    branch,
    content: Buffer.from(content).toString("base64"),
    message: `docs: ${sha ? "update" : "add"} ${filePath} [skip ci]`,
    owner,
    path: filePath,
    repo,
    sha,
  });
}

/**
 * Lists a new page in the platform's index, so it shows up in the sidebar.
 *
 * GitBook keeps one `SUMMARY.md` in the page's folder or a parent folder.
 * ReadMe keeps an `_order.yaml` next to the page.
 *
 * @returns Path of the index file, or null if the repository has none.
 */
async function updateIndex(
  octokit: Octokit,
  ref: RepoRef,
  filePath: string,
  { platform, title }: RoutedDocument
): Promise<string | null> {
  if (platform === "confluence") {
    return null;
  }
  let directory = path.dirname(filePath);
  for (;;) {
    const indexPath = path.join(directory, INDEX_FILES[platform]);
    const index = await readFile(octokit, ref, indexPath);
    if (index) {
      const relativePath = path.relative(directory, filePath);
      const updated =
        platform === "gitbook"
          ? addToSummary(index.content, relativePath, title ?? relativePath)
          : addToOrderFile(index.content, relativePath);
      if (updated === index.content) {
        return null;
      }
      await commitFile(octokit, ref, indexPath, updated, index.sha);
      return indexPath;
    }
    if (platform === "readme" || directory === ".") {
      core.warning(
        `No ${INDEX_FILES[platform]} found for "${filePath}". Add the page to the navigation by hand.`
      );
      return null;
    }
    directory = path.dirname(directory);
  }
}

/**
 * Publishes a document by opening a pull request in its docs repository.
 * New pages are also added to the platform's index file.
 *
 * @param params.codeOwner - Owner of the repository the change came from.
 * @param params.codePrNumber - Pull request the change came from.
 * @param params.codeRepo - Name of the repository the change came from.
 * @param params.content - Full new content of the document.
 * @param params.doc - The document to publish.
 * @param params.docsGithubToken - Token with write access to the docs repository.
 * @returns URL of the pull request.
 */
export async function publishGitHubUpdate({
  codeOwner,
  codePrNumber,
  codeRepo,
  content,
  doc,
  docsGithubToken,
}: {
  codeOwner: string;
  codePrNumber: number;
  codeRepo: string;
  content: string;
  doc: RoutedDocument;
  docsGithubToken: string;
}): Promise<string> {
  const octokit = getOctokit(docsGithubToken);
  const { filePath, owner, repo } = parseGitHubPath(doc.path, 3);

  const existing = await readFile(
    octokit,
    { branch: doc.branch, owner, repo },
    filePath
  );
  if (doc.action === "create" && existing) {
    throw new Error(`Cannot create "${doc.path}": the file already exists.`);
  }
  if (doc.action === "update" && !existing) {
    throw new Error(`Cannot update "${doc.path}": the file no longer exists.`);
  }

  const { data: base } = await octokit.rest.git.getRef({
    owner,
    ref: `heads/${doc.branch}`,
    repo,
  });
  const slug = path.basename(filePath).replace(/[^\w-]+/g, "-");
  const branch = `mifos-hawk/pr-${codePrNumber}-${slug}-${Date.now()}`;
  await octokit.rest.git.createRef({
    owner,
    ref: `refs/heads/${branch}`,
    repo,
    sha: base.object.sha,
  });

  try {
    const target = { branch, owner, repo };
    await commitFile(octokit, target, filePath, content, existing?.sha);
    const changedFiles = [filePath];
    if (doc.action === "create") {
      const indexPath = await updateIndex(octokit, target, filePath, doc);
      if (indexPath) {
        changedFiles.push(indexPath);
      }
    }

    const { data: pullRequest } = await octokit.rest.pulls.create({
      base: doc.branch,
      body: [
        `Follows [${codeOwner}/${codeRepo}#${codePrNumber}](https://github.com/${codeOwner}/${codeRepo}/pull/${codePrNumber}).`,
        "",
        `**Why:** ${doc.reason}`,
        `**Audience:** ${doc.audience}`,
        "",
        "**Files**",
        ...changedFiles.map((file) => `- \`${file}\``),
        "",
        "---",
        "_Opened by Mifos Hawk. Please check the wording before merging._",
      ].join("\n"),
      head: branch,
      owner,
      repo,
      title: `docs: ${doc.action} ${path.basename(filePath)} for ${codeRepo}#${codePrNumber}`,
    });
    return pullRequest.html_url;
  } catch (error) {
    // Don't leave a stray branch behind when the pull request can't be opened.
    await octokit.rest.git
      .deleteRef({ owner, ref: `heads/${branch}`, repo })
      .catch(() => core.warning(`Could not delete branch "${branch}".`));
    throw error;
  }
}
