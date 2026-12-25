import { filterDiffByFiles } from "@src/shared";
import { describe, expect, it } from "vitest";

const section = (from: string, to = from) =>
  `diff --git a/${from} b/${to}\n--- a/${from}\n+++ b/${to}\n@@ -1 +1 @@\n-old\n+new\n`;
const diff =
  section("src/a.ts") + section("src/b.ts") + section("old.ts", "new.ts");

describe("filterDiffByFiles", () => {
  it("keeps only the requested files", () => {
    const result = filterDiffByFiles(diff, ["./src/b.ts"]);
    expect(result).toContain("b/src/b.ts");
    expect(result).not.toContain("src/a.ts");
  });

  it("matches renamed files on both paths", () => {
    expect(filterDiffByFiles(diff, ["new.ts"])).toContain("a/old.ts");
    expect(filterDiffByFiles(diff, ["old.ts"])).toContain("b/new.ts");
  });

  it("returns nothing when no file matches", () => {
    expect(filterDiffByFiles(diff, ["missing.ts"])).toBe("");
    expect(filterDiffByFiles(diff, [])).toBe("");
  });
});
