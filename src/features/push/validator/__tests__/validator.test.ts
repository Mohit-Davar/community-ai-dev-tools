import type { DocumentEdit } from "@src/features/push/generator";
import {
  validateEdits,
  validateNewDocument,
} from "@src/features/push/validator";
import { describe, expect, it } from "vitest";

const edit = (fields: Partial<DocumentEdit>): DocumentEdit => ({
  content: null,
  operation: "replace",
  replace: null,
  search: null,
  ...fields,
});

describe("validateEdits", () => {
  it("applies replace and append edits in order", () => {
    const result = validateEdits(
      "Port is 80.",
      [
        edit({ replace: "90", search: "80" }),
        edit({ content: "New section", operation: "append" }),
      ],
      "diff"
    );
    expect(result.updatedContent).toBe("Port is 90.\n\nNew section");
  });

  it.each([
    ["missing text", edit({ replace: "x", search: "nope" })],
    ["repeated text", edit({ replace: "x", search: "a" })],
    ["an empty search", edit({ replace: "x", search: "" })],
    ["a missing replacement", edit({ search: "b" })],
    ["an empty append", edit({ operation: "append" })],
    ["an unclosed code block", edit({ replace: "```", search: "b" })],
  ])("rejects %s", (_, invalid) => {
    expect(validateEdits("a b a", [invalid], "diff").isValid).toBe(false);
  });
});

describe("validateNewDocument", () => {
  it("rejects empty pages and unclosed code blocks", () => {
    expect(validateNewDocument(" ").isValid).toBe(false);
    expect(validateNewDocument("# A\n```js").isValid).toBe(false);
    expect(validateNewDocument("# A").isValid).toBe(true);
  });
});
