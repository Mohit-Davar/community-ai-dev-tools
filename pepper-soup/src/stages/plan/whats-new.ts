import type { DocPage, DocPlan, DocSection, PagePlan, SectionPlan } from "@/types/index";

export const WHATS_NEW_ROUTE = "whats-new";
const WHATS_NEW_TITLE = "What's New";

/**
 * Builds each audience's What's New page from the change facts Plan placed:
 * one section per page of the guide that has changes, linking to the sections
 * the changes are about. The page comes first in the sidebar.
 */
export function whatsNewPages(
  pages: DocPage[],
  plan: DocPlan
): { pages: DocPage[]; plan: DocPlan } {
  const planByKey = new Map(
    plan.pages.flatMap((p) => p.sections.map((s) => [s.key, s] as const))
  );
  const extraPages: DocPage[] = [];
  const extraPlans: PagePlan[] = [];
  for (const audience of ["end_user", "contributor"] as const) {
    const owner = new Set<string>();
    const sections: DocSection[] = [];
    const sectionPlans: SectionPlan[] = [];
    for (const page of pages.filter((p) => p.audience === audience)) {
      const linked = page.sections.filter(
        (s) => planByKey.get(s.key)?.changeFacts.length
      );
      const facts = linked
        .flatMap((s) => planByKey.get(s.key)!.changeFacts)
        .filter((id) => !owner.has(id) && !!owner.add(id));
      if (!facts.length) continue;
      const slug = page.route.replace(/\//g, "--");
      const key = `${audience}:${WHATS_NEW_ROUTE}#${slug}`;
      sections.push({
        key,
        slug,
        title: page.title,
        leaf: key,
        epicId: "",
        kind: "whats_new",
        unitIds: [],
      });
      sectionPlans.push({
        key,
        owned: facts,
        topics: [{ title: null, factIds: facts }],
        exampleFacts: [],
        changeFacts: [],
        crossRefs: [],
        links: linked.map((s) => s.key),
        stub: false,
      });
    }
    if (!sections.length) continue;
    extraPages.push({
      audience,
      title: WHATS_NEW_TITLE,
      route: WHATS_NEW_ROUTE,
      slug: WHATS_NEW_ROUTE,
      subDir: "",
      sidebarRoutes: [WHATS_NEW_ROUTE],
      sidebarPath: [WHATS_NEW_TITLE],
      sections,
    });
    extraPlans.push({
      audience,
      route: WHATS_NEW_ROUTE,
      sections: sectionPlans,
      excluded: [],
    });
  }
  return {
    pages: [...extraPages, ...pages],
    plan: { pages: [...extraPlans, ...plan.pages] },
  };
}
