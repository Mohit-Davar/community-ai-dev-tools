import { connection } from "next/server";
import type {
  AudienceId,
  Page,
  PageSummary,
  Product,
  SearchResult,
} from "@/lib/types";

const API_URL = process.env.DOCS_API_URL || "http://localhost:3001";

/** Seconds a response is reused before it is fetched again. */
const CACHE_SECONDS = 60;

/** Returns null when the API answers with 404. */
async function request<T>(
  path: string,
  params: Record<string, string | undefined> = {},
): Promise<T | null> {
  // Render when a page is requested, so a build doesn't need the API running
  await connection();

  const url = new URL(path, API_URL);
  for (const [name, value] of Object.entries(params)) {
    if (value) {
      url.searchParams.set(name, value);
    }
  }
  const response = await fetch(url, {
    next: { revalidate: CACHE_SECONDS },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(
      `Documentation API returned ${response.status} for ${path}`,
    );
  }
  return response.json();
}

export async function getProducts(): Promise<Product[]> {
  const data = await request<{ products: Product[] }>("/api/products");
  return data?.products ?? [];
}

export async function getPages(
  product: string,
  audience?: AudienceId,
): Promise<PageSummary[]> {
  const data = await request<{ pages: PageSummary[] }>("/api/pages", {
    audience,
    product,
  });
  return data?.pages ?? [];
}

export function getPage(id: string): Promise<Page | null> {
  return request(`/api/pages/${encodeURIComponent(id)}`);
}

export async function searchPages(
  q: string,
  audience?: string,
): Promise<SearchResult[]> {
  const data = await request<{ results: SearchResult[] }>("/api/search", {
    audience,
    q,
  });
  return data?.results ?? [];
}
