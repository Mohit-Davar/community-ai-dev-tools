import crypto from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";

import { app } from "@/app";
import { generatePageId } from "@/helpers/page-id";
import { savePages, syncSource } from "@/indexer/service";
import { SyncMonitor } from "@/indexer/sync-monitor";
import { db } from "@/lib/db-client";
import { registerSources, SourcesFileSchema } from "@/lib/sources";
import type { RawPage } from "@/providers/interface";

const file = SourcesFileSchema.parse({
  products: [
    { description: "", id: "mifos-x", name: "Mifos X" },
    { description: "", id: "mobile", name: "Mobile" },
  ],
  sources: [
    {
      audience: "user",
      config: { spaceKey: "docs" },
      id: "guide",
      name: "Guide",
      product: "mifos-x",
      provider: "confluence",
    },
    {
      audience: "developer",
      config: { owner: "openMF", repo: "mobile" },
      id: "mobile-docs",
      name: "Mobile docs",
      product: "mobile",
      provider: "readme",
    },
  ],
});

const page = (
  externalId: string,
  content: string,
  links: Partial<RawPage> = {}
): RawPage => ({
  content,
  externalId,
  headings: [],
  html: `<p>${content}</p>`,
  lastModified: null,
  nextExternalId: null,
  parentExternalId: null,
  previousExternalId: null,
  sourcePath: externalId,
  sourceUrl: `https://wiki.test/${externalId}`,
  summary: content,
  title: `Page ${externalId}`,
  ...links,
});

const save = (source: string, pages: RawPage[], complete = true) =>
  savePages(source, { complete, pages }, new SyncMonitor(source, "manual"));

/** The parts of the API responses that the tests look at. */
interface Body {
  pages: { title: string }[];
  products: object[];
  results: { snippet: string }[];
  sources: object[];
}

let server: Server;
let base: string;

async function get(path: string) {
  const response = await fetch(base + path);
  return { body: (await response.json()) as Body, status: response.status };
}

beforeAll(async () => {
  registerSources(file);
  save("guide", [
    page("1", "Disburse a mifos-x loan", { nextExternalId: "2" }),
    page("2", "Close an account", {
      parentExternalId: "1",
      previousExternalId: "1",
    }),
  ]);
  save("mobile-docs", [page("a.md", "Build the loan screen")]);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

describe("API", () => {
  it("counts pages by product and audience", async () => {
    const { body } = await get("/api/products");
    expect(body.products).toMatchObject([
      { audiences: { user: 2 }, id: "mifos-x", pages: 2 },
      { audiences: { developer: 1 }, id: "mobile", pages: 1 },
    ]);
  });

  it("filters pages", async () => {
    const titles = async (query: string) =>
      (await get(`/api/pages?${query}`)).body.pages.map((p) => p.title);
    expect(await titles("product=mifos-x")).toEqual(["Page 1", "Page 2"]);
    expect(await titles("audience=developer")).toEqual(["Page a.md"]);
    expect(await titles("provider=confluence&audience=developer")).toEqual([]);
  });

  it("returns a page with the pages around it", async () => {
    const { body } = await get(`/api/pages/${generatePageId("guide", "1")}`);
    expect(body).toMatchObject({
      children: [{ title: "Page 2" }],
      next: { title: "Page 2" },
      previous: null,
      product_name: "Mifos X",
      provider: "Confluence",
    });
    expect((await get("/api/pages/missing")).status).toBe(404);
  });

  it("searches all sources, with filters", async () => {
    const search = async (query: string) =>
      (await get(`/api/search?${query}`)).body.results;
    expect(await search("q=loans")).toHaveLength(2);
    expect(await search("q=loan&product=mobile")).toHaveLength(1);
    expect(await search("q=loan&audience=user&source=guide")).toHaveLength(1);
    expect((await search("q=disb"))[0]?.snippet).toContain(
      "<mark>Disburse</mark>"
    );
  });

  it("treats search operators as text", async () => {
    for (const q of ["mifos-x", '"', "loan AND", "a:b", "*", "NEAR("]) {
      const { status } = await get(`/api/search?q=${encodeURIComponent(q)}`);
      expect(status).toBe(200);
    }
    expect((await get("/api/search?q=mifos-x")).body.results).toHaveLength(1);
    expect((await get("/api/search")).status).toBe(400);
  });
});

describe("savePages", () => {
  const titles = () =>
    (
      db
        .query(
          "SELECT source_path FROM pages WHERE source_id = 'mobile-docs' ORDER BY position"
        )
        .all() as { source_path: string }[]
    ).map((row) => row.source_path);

  it("keeps old pages when a download failed, and removes them otherwise", () => {
    save("mobile-docs", [page("b.md", "new")], false);
    expect(titles().toSorted()).toEqual(["a.md", "b.md"]);
    save("mobile-docs", [page("b.md", "new")]);
    expect(titles()).toEqual(["b.md"]);
    save("mobile-docs", [page("a.md", "Build the loan screen")]);
  });
});

describe("webhooks", () => {
  const push = (ref: string, signature?: string) => {
    const body = JSON.stringify({
      ref: `refs/heads/${ref}`,
      repository: {
        default_branch: "main",
        name: "mobile",
        owner: { login: "openMF" },
      },
    });
    const hmac = crypto.createHmac("sha256", "secret").update(body);
    return fetch(`${base}/webhooks/github`, {
      body,
      headers: {
        "content-type": "application/json",
        "x-github-event": "push",
        "x-hub-signature-256": signature ?? `sha256=${hmac.digest("hex")}`,
      },
      method: "POST",
    });
  };
  const syncs = (source: string) =>
    db.query("SELECT id FROM sync_log WHERE source_id = ?").all(source).length;

  it("rejects bad signatures and tokens", async () => {
    expect((await push("main", "short")).status).toBe(401);
    expect((await push("main", `sha256=${"0".repeat(64)}`)).status).toBe(401);
    for (const path of [
      "/webhooks/confluence/guide",
      "/api/sources/guide/sync",
    ]) {
      const response = await fetch(base + path, { method: "POST" });
      expect(response.status).toBe(401);
    }
    expect(syncs("guide")).toBe(0);
  });

  it("syncs a source when its branch is pushed to", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    const realFetch = globalThis.fetch;
    const offline = spyOn(globalThis, "fetch").mockImplementation(((
      url: string,
      init: RequestInit
    ) =>
      String(url).startsWith(base)
        ? realFetch(url, init)
        : Promise.reject(new Error("offline"))) as typeof fetch);
    try {
      expect((await push("feature")).status).toBe(202);
      expect(syncs("mobile-docs")).toBe(0);
      expect((await push("main")).status).toBe(202);
      expect(syncs("mobile-docs")).toBe(1);

      // Two more requests during a sync share one follow-up
      await Promise.all([
        syncSource("guide", "manual"),
        syncSource("guide", "manual"),
        syncSource("guide", "manual"),
      ]);
      expect(syncs("guide")).toBe(2);
      const { body } = await get("/api/sources");
      expect(body.sources[0]).toMatchObject({
        last_sync_error: "offline",
        last_sync_status: "error",
        pages: 2,
      });
    } finally {
      offline.mockRestore();
      error.mockRestore();
    }
  });
});

describe("registerSources", () => {
  it("deletes sources that were removed from the file", () => {
    registerSources({ ...file, sources: file.sources.slice(0, 1) });
    expect(
      db.query("SELECT id FROM pages WHERE source_id = 'mobile-docs'").all()
    ).toEqual([]);
  });
});
