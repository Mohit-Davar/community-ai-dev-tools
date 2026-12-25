import {
  type ResolvedSource,
  routeDocument,
  type SelectedDocument,
} from "@src/features/push/select-documents";
import { describe, expect, it } from "vitest";

const sources: ResolvedSource[] = [
  {
    config: {
      audience: "user",
      branch: "main",
      path: "docs",
      platform: "gitbook",
      purpose: "Guides",
      repo: "o/r",
    },
    listing: ["/o/r/docs/a.md"],
    root: "/o/r/docs",
  },
  {
    config: {
      audience: "developer",
      platform: "confluence",
      purpose: "Wiki",
      spaceKey: "DEV",
    },
    listing: ["42: Setup"],
    root: "DEV",
  },
];
const route = (fields: Partial<SelectedDocument>) =>
  routeDocument(
    {
      action: "update",
      path: "",
      reason: "r",
      relatedFiles: [],
      source: 1,
      title: null,
      ...fields,
    },
    sources
  );

describe("routeDocument", () => {
  it("adds the source settings to a valid document", () => {
    expect(route({ path: "/o/r/docs/a.md" })).toMatchObject({
      audience: "user",
      branch: "main",
      platform: "gitbook",
    });
    expect(route({ path: "42", source: 2 })).toMatchObject({
      audience: "developer",
      platform: "confluence",
    });
  });

  it("accepts new pages inside a directory or space", () => {
    const create = { action: "create", title: "B" } as const;
    expect(route({ ...create, path: "/o/r/docs/b.md" })).not.toBeNull();
    expect(route({ ...create, path: "DEV", source: 2 })).not.toBeNull();
  });

  it.each<[string, Partial<SelectedDocument>]>([
    ["an unknown file", { path: "/o/r/docs/made-up.md" }],
    ["an unknown source", { path: "/o/r/docs/a.md", source: 9 }],
    [
      "a page that exists",
      { action: "create", path: "/o/r/docs/a.md", title: "A" },
    ],
    ["another repository", { action: "create", path: "/x/y/b.md", title: "B" }],
    [
      "a path that climbs out",
      { action: "create", path: "/o/r/docs/../b.md", title: "B" },
    ],
    [
      "a non-document file",
      { action: "create", path: "/o/r/docs/b.sh", title: "B" },
    ],
    [
      "a new page without a title",
      { action: "create", path: "/o/r/docs/b.md" },
    ],
  ])("rejects %s", (_, fields) => {
    expect(route(fields)).toBeNull();
  });
});
