import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { getOctokit } from "@actions/github";
import { handleMerge } from "@src/features/push/handler";
import { callWithRetry } from "@src/shared/llm/call-with-retry";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("@actions/github", () => ({ getOctokit: vi.fn() }));
vi.mock("@src/shared/llm/call-with-retry", () => ({ callWithRetry: vi.fn() }));

const files: Record<string, string> = {
  "docs/a.md": "Port is 80.",
  "docs/b.md": "Unrelated.",
  "docs/SUMMARY.md": "* [A](a.md)\n",
};
const codeDiff = ["src/port.ts", "src/other.ts"]
  .map((file) => `diff --git a/${file} b/${file}\n+changed ${file}\n`)
  .join("");

const commits: { content: string; path: string }[] = [];
const createPullRequest = vi.fn();
const octokit = {
  paginate: vi.fn(async () => []),
  rest: {
    git: {
      createRef: vi.fn(async () => ({})),
      deleteRef: vi.fn(async () => ({})),
      getRef: vi.fn(async () => ({ data: { object: { sha: "base" } } })),
      getTree: vi.fn(async () => ({
        data: {
          tree: Object.keys(files).map((file) => ({
            path: file,
            type: "blob",
          })),
        },
      })),
    },
    pulls: {
      create: createPullRequest,
      get: vi.fn(async ({ headers }: { headers?: object }) => ({
        data: headers
          ? codeDiff
          : { body: "", labels: [], title: "Change port" },
      })),
      listCommits: vi.fn(),
      listFiles: vi.fn(),
    },
    repos: {
      createOrUpdateFileContents: vi.fn(
        async (file: { content: string; path: string }) => {
          const content = Buffer.from(file.content, "base64").toString();
          commits.push({ content, path: file.path });
        }
      ),
      getBranch: vi.fn(async () => ({ data: { commit: { sha: "base" } } })),
      getContent: vi.fn(async ({ path: file }: { path: string }) => {
        if (!(file in files)) {
          throw Object.assign(new Error("Not Found"), { status: 404 });
        }
        const content = Buffer.from(files[file]!).toString("base64");
        return { data: { content, sha: `sha-${file}`, type: "file" } };
      }),
    },
  },
};

const select = (fields: object) => ({
  action: "update",
  reason: "r",
  relatedFiles: ["src/port.ts"],
  source: 1,
  title: null,
  ...fields,
});
const merge = (retryFailed = false) =>
  handleMerge({
    credentials: { docsGithubToken: "t" },
    owner: "o",
    prNumber: 7,
    repo: "app",
    retryFailed,
    token: "t",
  });

let workspace: string;

beforeAll(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "mifos-hawk-"));
  fs.writeFileSync(
    path.join(workspace, ".mifoshawk.yml"),
    `documentation:
  documents:
    - platform: gitbook
      repo: o/docs
      branch: main
      path: docs
      audience: user
      purpose: Guides
`
  );
  vi.stubEnv("GITHUB_WORKSPACE", workspace);
});

afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(workspace, { force: true, recursive: true });
});

beforeEach(() => {
  commits.length = 0;
  vi.mocked(callWithRetry).mockReset();
  createPullRequest.mockReset();
  createPullRequest.mockResolvedValue({ data: { html_url: "url" } });
  vi.mocked(getOctokit).mockReturnValue(
    octokit as unknown as ReturnType<typeof getOctokit>
  );
});

it("updates a document using only the relevant part of the diff", async () => {
  vi.mocked(callWithRetry)
    .mockResolvedValueOnce({
      documents: [select({ path: "/o/docs/docs/a.md" })],
    })
    .mockResolvedValueOnce({
      edits: [
        { content: null, operation: "replace", replace: "90", search: "80" },
      ],
    });

  await merge();

  expect(commits).toEqual([{ content: "Port is 90.", path: "docs/a.md" }]);
  const { userMessage } = vi.mocked(callWithRetry).mock.calls[1]![0];
  expect(userMessage).toContain("changed src/port.ts");
  expect(userMessage).not.toContain("changed src/other.ts");
});

it("creates a page and adds it to the index", async () => {
  vi.mocked(callWithRetry)
    .mockResolvedValueOnce({
      documents: [
        select({ action: "create", path: "/o/docs/docs/new.md", title: "New" }),
      ],
    })
    .mockResolvedValueOnce({ content: "# New" });

  await merge();

  expect(commits).toEqual([
    { content: "# New", path: "docs/new.md" },
    { content: "* [A](a.md)\n* [New](new.md)\n", path: "docs/SUMMARY.md" },
  ]);
});

it("retries only the documents that failed", async () => {
  const edits = (search: string) => ({
    edits: [{ content: null, operation: "replace", replace: "x", search }],
  });
  vi.mocked(callWithRetry).mockImplementation(async ({ userMessage }) => {
    if (userMessage.includes("# Documentation Sources")) {
      return {
        documents: [
          select({ path: "/o/docs/docs/a.md" }),
          select({ path: "/o/docs/docs/b.md" }),
        ],
      };
    }
    return userMessage.includes("Port is 80.")
      ? edits("80")
      : edits("Unrelated");
  });
  createPullRequest.mockImplementation(async ({ title }) => {
    if (title.includes("b.md")) {
      throw new Error("GitHub is down");
    }
    return { data: { html_url: "url" } };
  });

  await expect(merge()).rejects.toThrow("1 of 2 document(s) failed");
  expect(octokit.rest.git.deleteRef).toHaveBeenCalledTimes(1);

  commits.length = 0;
  createPullRequest.mockResolvedValue({ data: { html_url: "url" } });
  await merge(true);

  expect(commits.map((commit) => commit.path)).toEqual(["docs/b.md"]);
});
