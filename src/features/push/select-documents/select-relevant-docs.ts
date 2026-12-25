import * as core from "@actions/core";
import {
  buildSelectionMessage,
  fetchDirectoryListing,
  fetchSpaceListing,
  isDocumentPath,
  type RoutedDocument,
  type SelectedDocument,
  SelectedDocumentsSchema,
  SYSTEM_PROMPT,
} from "@src/features/push/select-documents";
import {
  callWithRetry,
  type DocumentConfig,
  type PlatformCredentials,
  type PRContext,
} from "@src/shared";

/** A configured source together with the documents that exist in it. */
export interface ResolvedSource {
  config: DocumentConfig;
  /** File paths or `<pageId>: <title>` entries. Null for a single document. */
  listing: string[] | null;
  /** The document, directory or space this source points to. */
  root: string;
}

/** Joins `owner/repo` and a path inside it into `/owner/repo/path`. */
function resolveGitHubPath(repo: string, path: string): string {
  const cleanPath = path.replace(/^\/+|\/+$/g, "");
  return cleanPath ? `/${repo}/${cleanPath}` : `/${repo}`;
}

/** Looks up what a source contains. Returns null if it can't be read. */
async function resolveSource(
  config: DocumentConfig,
  credentials: PlatformCredentials
): Promise<ResolvedSource | null> {
  if (config.platform === "confluence") {
    if (config.pageId) {
      return { config, listing: null, root: config.pageId };
    }
    if (!config.spaceKey || !credentials.confluence) {
      core.warning("Skipping a Confluence source: credentials are missing.");
      return null;
    }
    const listing = await fetchSpaceListing(
      config.spaceKey,
      credentials.confluence
    );
    return listing && { config, listing, root: config.spaceKey };
  }

  const root = resolveGitHubPath(config.repo, config.path);
  if (isDocumentPath(root)) {
    return { config, listing: null, root };
  }
  if (!credentials.docsGithubToken) {
    core.warning(`Skipping "${root}": the "docs-token" input is missing.`);
    return null;
  }
  const listing = await fetchDirectoryListing(
    root,
    credentials.docsGithubToken,
    config.branch
  );
  return listing && { config, listing, root };
}

function describeLocation({ config, listing, root }: ResolvedSource): string {
  if (config.platform === "confluence") {
    return listing ? `Space key: ${root}` : `Page ID: ${root}`;
  }
  return listing ? `Directory: ${root}` : `File: ${root}`;
}

/**
 * Checks a document picked by the LLM against its source, so a made-up path
 * never reaches a docs repository.
 *
 * @returns The document with its source settings, or null if it isn't valid.
 */
export function routeDocument(
  { source: sourceNumber, ...document }: SelectedDocument,
  sources: ResolvedSource[]
): RoutedDocument | null {
  const source = sources[sourceNumber - 1];
  if (!source) {
    return null;
  }
  const { config, listing, root } = source;
  const isConfluence = config.platform === "confluence";
  const existing = listing
    ? listing.map((entry) => (isConfluence ? entry.split(":")[0]! : entry))
    : [root];

  let isValid: boolean;
  if (document.action === "update") {
    isValid = existing.includes(document.path);
  } else if (!listing || !document.title) {
    isValid = false;
  } else if (isConfluence) {
    isValid = document.path === root;
  } else {
    isValid =
      document.path.startsWith(`${root}/`) &&
      !document.path.split("/").includes("..") &&
      isDocumentPath(document.path) &&
      !existing.includes(document.path);
  }

  return isValid
    ? {
        ...document,
        audience: config.audience,
        branch: isConfluence ? "" : config.branch,
        platform: config.platform,
      }
    : null;
}

/**
 * Picks the documents that a merged pull request affects.
 *
 * The contents of directories and spaces are listed up front so the LLM can
 * choose specific files or pages. Only names are sent, not their content.
 *
 * @param prContext - The merged pull request.
 * @param documents - Documentation sources from `.mifoshawk.yml`.
 * @param credentials - Credentials for the documentation platforms.
 */
export async function selectDocuments(
  prContext: PRContext,
  documents: DocumentConfig[],
  credentials: PlatformCredentials
): Promise<RoutedDocument[]> {
  const resolved = await Promise.all(
    documents
      .filter((document) => document.enabled !== false)
      .map((document) => resolveSource(document, credentials))
  );
  const sources = resolved.filter((source) => source !== null);
  if (sources.length === 0) {
    return [];
  }

  const { documents: selected } = await callWithRetry({
    schema: SelectedDocumentsSchema,
    schemaName: "selected_documents",
    systemPrompt: SYSTEM_PROMPT,
    userMessage: buildSelectionMessage(
      prContext,
      sources.map((source) => ({
        config: source.config,
        listing: source.listing,
        location: describeLocation(source),
      }))
    ),
  });

  const routed = new Map<string, RoutedDocument>();
  for (const document of selected) {
    const result = routeDocument(document, sources);
    if (!result) {
      core.warning(
        `Ignoring "${document.path}": it does not match a configured source.`
      );
      continue;
    }
    routed.set(`${result.path}:${result.title ?? ""}`, result);
  }
  return [...routed.values()];
}
