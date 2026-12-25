import { addToOrderFile, addToSummary } from "@src/features/push/publisher";
import { describe, expect, it } from "vitest";

const summary = `# Table of contents

* [Welcome](README.md)
* [Loans](loans/README.md)
  * [Create a loan](loans/create.md)
* [Savings](savings/README.md)
`;

describe("addToSummary", () => {
  it("places a page after its siblings", () => {
    expect(addToSummary(summary, "loans/close.md", "Close a loan")).toContain(
      "  * [Create a loan](loans/create.md)\n  * [Close a loan](loans/close.md)\n* [Savings]"
    );
  });

  it("appends a page from an unlisted folder", () => {
    expect(
      addToSummary(summary, "api/auth.md", "Auth").endsWith(
        "* [Auth](api/auth.md)\n"
      )
    ).toBe(true);
  });

  it("does not list a page twice", () => {
    expect(addToSummary(summary, "loans/create.md", "Again")).toBe(summary);
  });
});

describe("addToOrderFile", () => {
  it("adds the page slug once", () => {
    const updated = addToOrderFile("- intro\n", "webhooks.md");
    expect(updated).toBe("- intro\n- webhooks\n");
    expect(addToOrderFile(updated, "webhooks.md")).toBe(updated);
  });
});
