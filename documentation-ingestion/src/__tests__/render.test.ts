import { describe, expect, it } from "bun:test";

import { parseMarkdown } from "@/helpers/parse-markdown";
import { renderPage } from "@/helpers/render-page";
import { parseConfluenceStorage } from "@/providers/confluence/parser";

const markdown = (raw: string) =>
  renderPage(parseMarkdown(raw).tree, (url) => url);

const confluence = (storage: string) =>
  renderPage(
    parseConfluenceStorage(storage, {
      attachmentUrl: (name) => `/files/${name}`,
      pageUrl: (title, space) => `/pages/${space ?? "here"}/${title}`,
    }),
    (url) => url
  );

describe("Markdown pages", () => {
  it("collects the title, headings, summary and text", () => {
    const page = markdown(
      "---\ntitle: X\n---\n# Loans\n\nHow loans work.\n\n## Create a loan\n\nStep one.\n\n## Create a loan"
    );
    expect(page.title).toBe("Loans");
    expect(page.summary).toBe("How loans work.");
    expect(page.headings).toEqual([
      { depth: 2, id: "create-a-loan", text: "Create a loan" },
      { depth: 2, id: "create-a-loan-1", text: "Create a loan" },
    ]);
    expect(page.html).toContain('<h2 id="create-a-loan">');
    expect(page.content).toContain("Step one.");
    expect(page.content).not.toContain("title: X");
  });

  it("removes scripts and unsafe links", () => {
    const { html } = markdown(
      '<script>alert(1)</script>\n\n<img src="x.png" onerror="alert(1)">\n\n[a](javascript:alert(1))'
    );
    expect(html).not.toContain("alert");
    expect(html).toContain('<img src="x.png">');
  });

  it("renders tables and GitBook hints", () => {
    const { html } = markdown(
      '| a |\n| - |\n| 1 |\n\n{% hint style="info" %}\nBe **careful**\n{% endhint %}'
    );
    expect(html).toContain("<table>");
    expect(html).toContain("<strong>careful</strong>");
    expect(html).toContain("<blockquote>");
    expect(html).not.toContain("{%");
  });

  it("survives broken frontmatter", () => {
    expect(parseMarkdown("---\na: [\n---\ntext").frontmatter).toEqual({});
  });
});

describe("Confluence pages", () => {
  it("converts code macros", () => {
    const { html } = confluence(
      '<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">java</ac:parameter><ac:plain-text-body><![CDATA[List<String> a = b && c;]]></ac:plain-text-body></ac:structured-macro>'
    );
    expect(html).toContain('<pre><code class="language-java">');
    expect(html).toContain("List&#x3C;String> a = b &#x26;&#x26; c;");
  });

  it("converts links and images", () => {
    const { html } = confluence(
      '<p><ac:image><ri:attachment ri:filename="a.png" /></ac:image><ac:link><ri:page ri:content-title="Loans" /><ac:plain-text-link-body><![CDATA[see loans]]></ac:plain-text-link-body></ac:link> after</p>'
    );
    expect(html).toBe(
      '<p><img alt="a.png" src="/files/a.png"><a href="/pages/here/Loans">see loans</a> after</p>'
    );
  });

  it("keeps the body of macros but not their settings", () => {
    const { content, html } = confluence(
      '<ac:structured-macro ac:name="toc"><ac:parameter ac:name="maxLevel">3</ac:parameter></ac:structured-macro><ac:structured-macro ac:name="info"><ac:parameter ac:name="icon">false</ac:parameter><ac:rich-text-body><p>Back up first</p></ac:rich-text-body></ac:structured-macro>'
    );
    expect(content).toBe("Back up first");
    expect(html).toBe("<blockquote><p>Back up first</p></blockquote>");
  });

  it("moves sections below the page title", () => {
    const { headings } = confluence("<p>Intro</p><h1>One</h1><h2>Two</h2>");
    expect(headings.map(({ depth }) => depth)).toEqual([2, 3]);
  });
});
