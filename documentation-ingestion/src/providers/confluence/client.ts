import { env } from "@/lib/env.ts";

/** Public spaces can be read without credentials. */
function getAuthHeader(): Record<string, string> {
  if (!env.CONFLUENCE_EMAIL || !env.CONFLUENCE_API_TOKEN) {
    return {};
  }
  const credentials = Buffer.from(
    `${env.CONFLUENCE_EMAIL}:${env.CONFLUENCE_API_TOKEN}`
  ).toString("base64");
  return { Authorization: `Basic ${credentials}` };
}

export async function confluenceGet<T>(path: string): Promise<T> {
  const url = new URL(path, env.CONFLUENCE_BASE_URL).toString();
  const response = await fetch(url, {
    headers: { Accept: "application/json", ...getAuthHeader() },
    signal: AbortSignal.timeout(60_000),
  });

  if (!response.ok) {
    throw new Error(
      `Confluence API error ${response.status} ${response.statusText} for ${url}`
    );
  }

  return response.json() as Promise<T>;
}

interface CursorResponse<T> {
  _links?: { next?: string };
  results?: T[];
}

export async function fetchAllCursor<T>(initialPath: string): Promise<T[]> {
  const results: T[] = [];
  let currentPath: string | undefined = initialPath;

  while (currentPath) {
    const data: CursorResponse<T> = await confluenceGet(currentPath);
    results.push(...(data.results ?? []));
    currentPath = data._links?.next;
  }

  return results;
}
