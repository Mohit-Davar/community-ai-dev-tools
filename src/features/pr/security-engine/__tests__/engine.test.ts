import { runSecurityEngine } from "@src/features/pr/security-engine";
import { type Config, getConfig, type ParsedFileDiff } from "@src/shared";
import { describe, expect, it, vi } from "vitest";

vi.mock("@src/shared/config", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getConfig: vi.fn(),
}));

function scan(file: string, content: string, config: Config = {}) {
  vi.mocked(getConfig).mockReturnValue(config);
  const diff: ParsedFileDiff = {
    added: [{ content, lineNumber: 7 }],
    changes: [],
    context: [],
    file,
    removed: [],
  };
  return runSecurityEngine([diff]);
}

describe("runSecurityEngine", () => {
  it("flags exposed keys in any file", () => {
    const key = `AKIA${"A".repeat(16)}`;
    expect(scan("deploy.sh", `export KEY=${key}`)).toMatchObject([
      { line: 7, severity: "high" },
    ]);
  });

  it("only applies a rule to its file extensions", () => {
    expect(scan("a.ts", "eval(input)")).toHaveLength(1);
    expect(scan("a.py", "eval(input)")).toHaveLength(0);
  });

  it("runs custom rules from the config", () => {
    const rule = {
      description: "No debug flags",
      id: "debug",
      pattern: "DEBUG=1",
      severity: "low" as const,
    };
    const config = { review: { security: { rules: [rule] } } };
    expect(scan("a.env", "DEBUG=1", config)).toMatchObject([
      { description: "No debug flags" },
    ]);
  });
});
