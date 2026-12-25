import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, Calendar, ExternalLink } from "lucide-react";
import { MainLayout } from "@/components/main-layout";
import { PageHeader } from "@/components/page-header";
import { ShareButton } from "@/components/share-button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getPage } from "@/lib/api";
import { audienceLabel } from "@/lib/audiences";
import type { PageLink } from "@/lib/types";

type Props = PageProps<"/doc/[id]">;

async function findPage(params: Props["params"]) {
  const { id } = await params;
  return (await getPage(id)) ?? notFound();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { summary, title } = await findPage(params);
  return { description: summary, title };
}

export default async function DocPage({ params }: Props) {
  const page = await findPage(params);

  return (
    <MainLayout
      tableOfContents={page.headings.map(({ depth, id, text }) => ({
        id,
        depth,
        title: text,
      }))}
    >
      <PageHeader
        breadcrumbs={[
          { href: "/docs", label: "Docs" },
          { href: `/product/${page.product_id}`, label: page.product_name },
          ...(page.parent
            ? [{ href: `/doc/${page.parent.id}`, label: page.parent.title }]
            : []),
        ]}
        current={page.title}
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="default">{page.source_name}</Badge>
            <Badge variant="outline">{audienceLabel(page.audience)}</Badge>
          </div>
          <ShareButton />
        </div>
        <h1 className="text-foreground text-3xl font-bold tracking-tight md:text-4xl">
          {page.title}
        </h1>
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          {page.last_modified && (
            <span className="flex items-center gap-1.5">
              <Calendar className="size-3.5" />
              Updated{" "}
              {new Date(page.last_modified).toLocaleDateString("en", {
                dateStyle: "medium",
                timeZone: "UTC",
              })}
            </span>
          )}
          <a
            href={page.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground flex items-center gap-1.5"
          >
            <ExternalLink className="size-3.5" />
            Open in {page.provider === "Confluence" ? "Confluence" : "GitHub"}
          </a>
        </div>
      </PageHeader>

      <div className="mx-auto max-w-4xl space-y-12 px-4 py-8 md:px-8 md:py-12">
        {page.html ? (
          <article
            className="prose dark:prose-invert prose-headings:scroll-mt-20 prose-table:block prose-table:overflow-x-auto prose-img:rounded-lg max-w-none break-words"
            // The API only stores sanitised HTML
            dangerouslySetInnerHTML={{ __html: page.html }}
          />
        ) : (
          <p className="text-muted-foreground">This page has no text.</p>
        )}

        {page.children.length > 0 && (
          <section className="border-border space-y-4 border-t pt-8">
            <h2 className="text-foreground text-xl font-bold tracking-tight">
              In this section
            </h2>
            <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {page.children.map((child) => (
                <li key={child.id}>
                  <Link
                    href={`/doc/${child.id}`}
                    className="text-foreground hover:text-primary text-sm font-medium"
                  >
                    {child.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Prev / Next Navigation */}
        {(page.previous || page.next) && (
          <nav
            aria-label="Previous and next page"
            className="border-border grid gap-4 border-t pt-8 sm:grid-cols-2"
          >
            {page.previous ? (
              <NeighbourLink label="Previous" page={page.previous} />
            ) : (
              <div />
            )}
            {page.next && <NeighbourLink label="Next" page={page.next} />}
          </nav>
        )}
      </div>
    </MainLayout>
  );
}

function NeighbourLink({
  label,
  page,
}: {
  label: "Next" | "Previous";
  page: PageLink;
}) {
  const isNext = label === "Next";
  const Arrow = isNext ? ArrowRight : ArrowLeft;
  return (
    <Link href={`/doc/${page.id}`} className="group">
      <Card className="border-border hover:border-primary/50 h-full transition-all hover:shadow-sm">
        <CardContent
          className={`flex items-center gap-3 ${isNext ? "flex-row-reverse text-right" : ""}`}
        >
          <Arrow className="text-muted-foreground size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-muted-foreground text-xs">{label}</div>
            <div className="text-foreground group-hover:text-primary truncate text-sm font-semibold">
              {page.title}
            </div>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}
