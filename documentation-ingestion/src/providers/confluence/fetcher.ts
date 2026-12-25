import { confluenceGet, fetchAllCursor } from "@/providers/confluence/client";

export interface ConfluencePage {
  _links: {
    webui: string;
  };
  body?: {
    storage?: {
      value: string;
    };
  };
  id: string;
  parentId: string | null;
  position: number | null;
  spaceId: string;
  status: string;
  title: string;
  version: {
    createdAt: string;
  };
}

export async function fetchSpaceId(spaceKey: string): Promise<string> {
  const [space] = await fetchAllCursor<{ id: string }>(
    `/wiki/api/v2/spaces?keys=${encodeURIComponent(spaceKey)}`
  );
  if (!space) {
    throw new Error(`Confluence space '${spaceKey}' not found`);
  }
  return space.id;
}

export async function fetchPage(pageId: string): Promise<ConfluencePage> {
  return confluenceGet(`/wiki/api/v2/pages/${encodeURIComponent(pageId)}`);
}

/** Fetches every published page of a space, including its content. */
export async function fetchPagesInSpace(
  spaceId: string
): Promise<ConfluencePage[]> {
  const pages = await fetchAllCursor<ConfluencePage>(
    `/wiki/api/v2/spaces/${spaceId}/pages?limit=250&body-format=storage`
  );
  return pages.filter((page) => page.status === "current");
}
