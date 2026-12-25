import { parseGitDiff } from "@src/features/pr/git-diff";
import { type Config, getConfig } from "@src/shared/config";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@src/shared/config", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getConfig: vi.fn(),
}));

const section = (file: string) =>
  `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,2 @@\n kept\n+added\n`;

function reviewedFiles(config: Config, files: string[]) {
  vi.mocked(getConfig).mockReturnValue(config);
  return parseGitDiff(files.map(section).join("")).map(({ file }) => file);
}

beforeEach(() => vi.mocked(getConfig).mockReset());

describe("parseGitDiff", () => {
  it("skips tests, docs, lock files and binaries", () => {
    const files = [
      "src/app.ts",
      "src/app.test.ts",
      "app/src/test/java/A.kt",
      "docs/guide.html",
      "README.md",
      "bun.lock",
      "logo.png",
    ];
    expect(reviewedFiles({}, files)).toEqual(["src/app.ts"]);
  });

  it("applies include and exclude patterns", () => {
    const review = { files: { exclude: ["src/gen/**"], include: ["src/**"] } };
    expect(
      reviewedFiles({ review }, ["src/a.ts", "src/gen/b.ts", "lib/c.ts"])
    ).toEqual(["src/a.ts"]);
  });

  it("always scans dependency manifests", () => {
    const review = { files: { include: ["src/**"] } };
    expect(reviewedFiles({ review }, ["package.json"])).toEqual([
      "package.json",
    ]);
  });

  it("records the line numbers of added lines", () => {
    vi.mocked(getConfig).mockReturnValue({});
    expect(parseGitDiff(section("a.ts"))[0]!.added).toEqual([
      { content: "added", lineNumber: 2 },
    ]);
  });

  it("ignores deleted files", () => {
    vi.mocked(getConfig).mockReturnValue({});
    const deleted =
      "diff --git a/a.ts b/a.ts\ndeleted file mode 100644\n--- a/a.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone\n";
    expect(parseGitDiff(deleted)).toEqual([]);
  });
});
