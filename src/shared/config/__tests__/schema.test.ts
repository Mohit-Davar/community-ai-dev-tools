import { ConfigSchema } from "@src/shared";
import { describe, expect, it } from "vitest";

describe("ConfigSchema", () => {
  it("rejects a custom rule with an invalid pattern", () => {
    const rule = { description: "d", id: "i", pattern: "(", severity: "high" };
    expect(
      ConfigSchema.safeParse({ review: { security: { rules: [rule] } } })
        .success
    ).toBe(false);
  });

  it("rejects a Confluence source with both a page and a space", () => {
    const source = {
      audience: "user",
      pageId: "1",
      platform: "confluence",
      purpose: "p",
      spaceKey: "A",
    };
    expect(
      ConfigSchema.safeParse({ documentation: { documents: [source] } }).success
    ).toBe(false);
  });
});
