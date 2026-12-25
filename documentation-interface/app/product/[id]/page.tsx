import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MainLayout } from "@/components/main-layout";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { getPages, getProducts } from "@/lib/api";
import { audienceLabel, AUDIENCES } from "@/lib/audiences";
import { productStyle } from "@/lib/product-styles";
import type { PageSummary } from "@/lib/types";

type Props = PageProps<"/product/[id]">;

async function findProduct(params: Props["params"]) {
  const { id } = await params;
  const products = await getProducts();
  return products.find((product) => product.id === id) ?? notFound();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { description, name } = await findProduct(params);
  return { description, title: name };
}

export default async function ProductPage({ params, searchParams }: Props) {
  const product = await findProduct(params);
  const { audience: slug } = await searchParams;
  const audience = AUDIENCES.find((item) => item.slug === slug);
  const pages = await getPages(product.id, audience?.id);
  const sources = Map.groupBy(pages, (page) => page.source_id);
  const { color, icon: Icon } = productStyle(product.id);

  return (
    <MainLayout>
      <PageHeader
        breadcrumbs={[{ href: "/docs", label: "Docs" }]}
        current={product.name}
      >
        <div className="flex items-center gap-4">
          <div
            className={`flex size-14 shrink-0 items-center justify-center rounded-xl text-white shadow-xs ${color}`}
          >
            <Icon className="size-7" />
          </div>
          <h1 className="text-foreground text-3xl font-bold tracking-tight md:text-4xl">
            {product.name}
          </h1>
        </div>
        <p className="text-muted-foreground md:text-lg">
          {product.description}
        </p>
      </PageHeader>

      <div className="mx-auto max-w-4xl space-y-10 px-4 py-8 md:px-8 md:py-12">
        {/* Audience filter */}
        <nav
          aria-label="Filter by audience"
          className="border-border flex flex-wrap gap-2 border-b pb-4"
        >
          <FilterLink
            active={!audience}
            href={`/product/${product.id}`}
            label={`All (${product.pages})`}
          />
          {AUDIENCES.filter((item) => product.audiences[item.id]).map(
            (item) => (
              <FilterLink
                key={item.id}
                active={item === audience}
                href={`/product/${product.id}?audience=${item.slug}`}
                label={`${item.label} (${product.audiences[item.id]})`}
              />
            ),
          )}
        </nav>

        {pages.length === 0 && (
          <p className="text-muted-foreground text-sm">
            There is no documentation here yet.
          </p>
        )}
        {[...sources].map(([sourceId, sourcePages]) => (
          <section key={sourceId} className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-foreground text-xl font-bold tracking-tight">
                {sourcePages[0].source_name}
              </h2>
              <Badge variant="secondary">
                {audienceLabel(sourcePages[0].audience)}
              </Badge>
            </div>
            <PageTree pages={sourcePages} parentId={null} />
          </section>
        ))}
      </div>
    </MainLayout>
  );
}

function FilterLink({
  active,
  href,
  label,
}: {
  active: boolean;
  href: string;
  label: string;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "true" : undefined}
      className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"
      }`}
    >
      {label}
    </Link>
  );
}

function PageTree({
  pages,
  parentId,
}: {
  pages: PageSummary[];
  parentId: string | null;
}) {
  const children = pages.filter((page) => page.parent_id === parentId);
  return (
    <ul className={parentId ? "border-border ml-3 border-l pl-3" : ""}>
      {children.map((page) => {
        const link = (
          <Link
            href={`/doc/${page.id}`}
            className="text-foreground hover:text-primary text-sm"
          >
            {page.title}
          </Link>
        );
        return (
          <li key={page.id} className="py-1">
            {pages.some((item) => item.parent_id === page.id) ? (
              <details open={!parentId}>
                <summary className="marker:text-muted-foreground cursor-pointer">
                  {link}
                </summary>
                <PageTree pages={pages} parentId={page.id} />
              </details>
            ) : (
              link
            )}
          </li>
        );
      })}
    </ul>
  );
}
