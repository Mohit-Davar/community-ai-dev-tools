import path from "path";

import { writeText, ensureDir } from "@/utils/files";
import { toSlug } from "@/utils/units";

import type { Audience, SidebarItem } from "@/types/index";

export interface SidebarLeaf {
  /** `${audience}:${slug}`; the identity used by the committed sidebar map. */
  key: string;
  item: SidebarItem;
  breadcrumb: string[];
  sectionSlug: string;
}

export interface SidebarPage {
  audience: Audience;
  title: string;
  route: string;
  slug: string;
  subDir: string;
  sidebarRoutes: string[];
  sidebarPath: string[];
  leaves: SidebarLeaf[];
}

/** Minimal shape needed to build navigation. */
export interface NavPage {
  title: string;
  route: string;
  sidebarRoutes: string[];
  sidebarPath: string[];
}

function routeSegments(slug: string | undefined, breadcrumb: string[]): string[] {
  const segments = slug
    ? slug.replace(/^\/+|\/+$/g, "").split("/")
    : breadcrumb.map(toSlug);

  if (
    segments.length === 0 ||
    segments.some((segment) => !segment || !/^[a-zA-Z0-9_-]+$/.test(segment))
  ) {
    throw new Error(`Invalid sidebar slug "${slug ?? breadcrumb.join("/")}"`);
  }
  return segments;
}

function leafKey(audience: Audience, item: SidebarItem, breadcrumb: string[]): string {
  const slug = item.slug?.replace(/^\/+|\/+$/g, "") || breadcrumb.map(toSlug).join("/");
  return `${audience}:${slug}`;
}

/**
 * Turns one audience tree into pages. The second level of the sidebar is a
 * page and every leaf below it is a section of that page.
 */
export function collectSidebarPages(
  groups: SidebarItem[],
  audience: Audience
): SidebarPage[] {
  const pages: SidebarPage[] = [];

  for (const group of groups) {
    const pageItems = group.items?.length ? group.items : [group];
    for (const page of pageItems) {
      const pagePath = page === group ? [group.title] : [group.title, page.title];
      const segments = routeSegments(page.slug, pagePath);
      const leaves: SidebarLeaf[] = [];

      const collect = (items: SidebarItem[], breadcrumb: string[]) => {
        for (const item of items) {
          const itemPath = [...breadcrumb, item.title];
          if (item.items?.length) {
            collect(item.items, itemPath);
            continue;
          }
          leaves.push({
            key: leafKey(audience, item, itemPath),
            item,
            breadcrumb: itemPath,
            sectionSlug: toSlug(itemPath.slice(pagePath.length).join("--") || item.title),
          });
        }
      };

      if (page.items?.length) collect(page.items, pagePath);
      else
        leaves.push({
          key: leafKey(audience, page, pagePath),
          item: page,
          breadcrumb: pagePath,
          sectionSlug: toSlug(page.title),
        });

      pages.push({
        audience,
        title: page.title,
        route: segments.join("/"),
        slug: segments[segments.length - 1]!,
        subDir: segments.slice(0, -1).join(path.sep),
        sidebarRoutes: segments.map((_, i) => segments.slice(0, i + 1).join("/")),
        sidebarPath: pagePath,
        leaves,
      });
    }
  }

  const routes = new Set<string>();
  for (const page of pages) {
    if (routes.has(page.route)) {
      throw new Error(`Duplicate sidebar route "${page.route}" in "${audience}"`);
    }
    routes.add(page.route);
    const slugs = new Set<string>();
    for (const leaf of page.leaves) {
      if (slugs.has(leaf.sectionSlug)) {
        throw new Error(
          `Duplicate section "${leaf.sectionSlug}" in page "${page.route}"`
        );
      }
      slugs.add(leaf.sectionSlug);
    }
  }

  return pages;
}

export interface NavNode {
  title: string;
  route: string;
  page?: NavPage;
  children: Map<string, NavNode>;
}

export function createPageTree(pages: NavPage[]): NavNode[] {
  const roots = new Map<string, NavNode>();
  for (const page of pages) {
    let siblings = roots;
    let node: NavNode | undefined;
    // routes may start with folders that have no sidebar title (such as a shared parent folder);
    // the tree starts at the first titled level
    const offset = page.sidebarRoutes.length - page.sidebarPath.length;
    for (let index = Math.max(offset, 0); index < page.sidebarRoutes.length; index++) {
      const route = page.sidebarRoutes[index]!;
      const title = page.sidebarPath[index - offset] ?? page.title;
      node = siblings.get(route);
      if (!node) {
        node = { title, route, children: new Map() };
        siblings.set(route, node);
      }
      siblings = node.children;
    }
    if (node) node.page = page;
  }
  return [...roots.values()];
}

const pageLink = (node: NavNode) =>
  node.page ? `${node.route}.md` : `${node.route}/README.md`;

const escapeLinkText = (text: string) => text.replace(/([\\[\]])/g, "\\$1");

function renderPageTree(nodes: NavNode[], depth = 0): string[] {
  return nodes.flatMap((node) => [
    `${"  ".repeat(depth)}* [${escapeLinkText(node.title)}](${pageLink(node)})`,
    ...renderPageTree([...node.children.values()], depth + 1),
  ]);
}

/** Writes SUMMARY.md and landing pages; returns every file path written. */
export async function writeSummary(
  pages: NavPage[],
  outputDir: string
): Promise<string[]> {
  await ensureDir(outputDir);
  const tree = createPageTree(pages);
  const written: string[] = [];

  const summaryPath = path.join(outputDir, "SUMMARY.md");
  await writeText(
    summaryPath,
    [
      "# Table of contents",
      "",
      "* [Overview](README.md)",
      "",
      ...renderPageTree(tree),
      "",
    ].join("\n")
  );
  written.push(summaryPath);

  const writeLandingPages = async (nodes: NavNode[]): Promise<void> => {
    for (const node of nodes) {
      if (node.children.size > 0) {
        const landingPath = path.join(outputDir, ...node.route.split("/"), "README.md");
        const children = [...node.children.values()]
          .map(
            (child) =>
              `- [${escapeLinkText(child.title)}](${path.posix.relative(node.route, pageLink(child))})`
          )
          .join("\n");
        await writeText(landingPath, `# ${node.title}\n\n${children}\n`);
        written.push(landingPath);
      }
      await writeLandingPages([...node.children.values()]);
    }
  };
  await writeLandingPages(tree);

  return written;
}

export function renderPageTreeMarkdown(pages: NavPage[]): string {
  return renderPageTree(createPageTree(pages)).join("\n");
}
