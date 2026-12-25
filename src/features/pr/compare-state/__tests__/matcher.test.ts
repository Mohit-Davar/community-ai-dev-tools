import {
  matchFindings,
  type StoredFinding,
} from "@src/features/pr/compare-state";
import type { Review } from "@src/features/pr/llm-call";
import type { ParsedFileDiff } from "@src/shared";
import { describe, expect, it } from "vitest";

const diffWith = (content: string): ParsedFileDiff[] => [
  {
    added: [{ content, lineNumber: 5 }],
    changes: [],
    context: [],
    file: "a.ts",
    removed: [],
  },
];
const review: Review = {
  file: "a.ts",
  line: 5,
  problem: "p",
  prompt: "",
  severity: "high",
  solution: "s",
};
const stored = (snippet: string): StoredFinding => ({
  commentId: 1,
  file: "a.ts",
  fingerprint: `llm:a.ts:${snippet}`,
  line: 2,
  severity: "high",
  source: "llm",
});
const state = (...findings: StoredFinding[]) => ({
  findings,
  version: 1 as const,
});

describe("matchFindings", () => {
  it("marks a finding as new the first time", () => {
    const { fixed, matched } = matchFindings([review], diffWith("x"), state());
    expect(matched[0]!.status).toBe("new");
    expect(fixed).toEqual([]);
  });

  it("recognises the same finding after it moves, so it isn't posted twice", () => {
    const line = "db.query(`select * from users where id=${id}`)";
    const { fixed, matched } = matchFindings(
      [review],
      diffWith(line),
      state(stored(line))
    );
    expect(matched[0]).toMatchObject({
      previous: { commentId: 1 },
      status: "active",
    });
    expect(fixed).toEqual([]);
  });

  it("reports a finding as fixed once it is gone", () => {
    const { fixed } = matchFindings([], [], state(stored("x")));
    expect(fixed).toHaveLength(1);
  });
});
