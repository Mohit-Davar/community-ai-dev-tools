import { env } from "@/lib/env";
import type { GitHubConfig } from "@/lib/sources";
import { getOctokit } from "@/providers/github/client";

/** Lists every file in the repository. */
export async function fetchFilePaths({
  owner,
  ref,
  repo,
}: GitHubConfig): Promise<Set<string>> {
  const { data } = await getOctokit().rest.git.getTree({
    owner,
    recursive: "1",
    repo,
    tree_sha: ref,
  });
  if (data.truncated) {
    console.warn(
      `[GitHub] ${owner}/${repo} is too large to list completely. Some pages may be missing.`
    );
  }
  return new Set(
    data.tree.filter((item) => item.type === "blob").map((item) => item.path)
  );
}

/** Reads a file without using up the GitHub API rate limit. */
export async function fetchFileContent(
  config: GitHubConfig,
  path: string
): Promise<string> {
  const response = await fetch(rawFileUrl(config, path), {
    headers: env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` }
      : {},
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(
      `Could not read ${config.owner}/${config.repo}/${path}: ${response.status} ${response.statusText}`
    );
  }
  return response.text();
}

export function rawFileUrl(config: GitHubConfig, path: string): string {
  const { owner, ref, repo } = config;
  return `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${encodeURI(path)}`;
}

export function fileUrl(config: GitHubConfig, path: string): string {
  const { owner, ref, repo } = config;
  return `https://github.com/${owner}/${repo}/blob/${ref}/${encodeURI(path)}`;
}
