import { describe, expect, it } from "bun:test";

import { pageUrl } from "@/helpers/page-id";
import type { ConfluencePage } from "@/providers/confluence/fetcher";
import { sortPages } from "@/providers/confluence/provider";
import { parseSummaryMd } from "@/providers/github/gitbook/parser";
import { resolveFileUrl } from "@/providers/github/pages";
import { sortPaths } from "@/providers/github/readme/provider";

describe("parseSummaryMd", () => {
  it("reads pages in order with their parents", () => {
    const pages = parseSummaryMd(`# Summary

* [Home](README.md)
* [Loans](./loans/README.md)
  * [Create \`now\`](loans/create%20loan.md#top)
* [Website](https://mifos.org)
  * [Nested](nested.md)
* Label only
  * [Under label](label.md)
* [Home again](README.md)
`);
    expect(pages).toEqual([
      { parentPath: null, path: "README.md", title: "Home" },
      { parentPath: null, path: "loans/README.md", title: "Loans" },
      {
        parentPath: "loans/README.md",
        path: "loans/create loan.md",
        title: "Create now",
      },
      { parentPath: null, path: "nested.md", title: "Nested" },
      { parentPath: null, path: "label.md", title: "Under label" },
    ]);
  });
});

describe("sortPaths", () => {
  it("follows _order.yaml, then file names", () => {
    const order = new Map([["docs", ["setup", "api"]]]);
    expect(
      sortPaths(
        [
          "docs/zebra.md",
          "docs/api/b.md",
          "docs/setup.md",
          "docs/api/index.md",
          "docs/extra.md",
        ],
        order
      )
    ).toEqual([
      "docs/setup.md",
      "docs/api/index.md",
      "docs/api/b.md",
      "docs/extra.md",
      "docs/zebra.md",
    ]);
  });
});

describe("resolveFileUrl", () => {
  const config = { basePath: "docs", owner: "o", ref: "HEAD", repo: "r" };
  const resolve = (url: string, kind: "image" | "link" = "link") =>
    resolveFileUrl(
      url,
      kind,
      "docs/guide/a.md",
      new Set(["docs/b.md", "docs/c/README.md"]),
      "s",
      config
    );

  it("links pages inside the portal", () => {
    expect(resolve("../b.md#x")).toBe(`${pageUrl("s", "docs/b.md")}#x`);
    expect(resolve("/c/")).toBe(pageUrl("s", "docs/c/README.md"));
  });

  it("links everything else to GitHub", () => {
    expect(resolve("../../src/x.ts")).toBe(
      "https://github.com/o/r/blob/HEAD/src/x.ts"
    );
    expect(resolve("img/a.png", "image")).toBe(
      "https://raw.githubusercontent.com/o/r/HEAD/docs/guide/img/a.png"
    );
  });

  it("leaves absolute addresses and anchors alone", () => {
    for (const url of ["https://mifos.org", "#top", "mailto:a@b.c"]) {
      expect(resolve(url)).toBe(url);
    }
  });
});

describe("sortPages", () => {
  const page = (id: string, parentId: string | null, position = 0) =>
    ({ id, parentId, position }) as ConfluencePage;
  const pages = [
    page("c", "a", 2),
    page("a", null),
    page("b", "a", 1),
    page("d", "b"),
    page("e", "archived"),
  ];
  const ids = (rootId: string | null) =>
    sortPages(pages, rootId).map(({ id }) => id);

  it("lists children after their parent", () => {
    expect(ids(null)).toEqual(["a", "b", "d", "c", "e"]);
  });

  it("limits the result to one part of the tree", () => {
    expect(ids("b")).toEqual(["b", "d"]);
  });
});
