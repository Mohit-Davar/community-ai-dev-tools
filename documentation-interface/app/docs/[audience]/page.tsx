import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MainLayout } from "@/components/main-layout";
import { PageHeader } from "@/components/page-header";
import { ProductList } from "@/components/product-list";
import { getProducts } from "@/lib/api";
import { AUDIENCES } from "@/lib/audiences";

type Props = PageProps<"/docs/[audience]">;

async function findAudience(params: Props["params"]) {
  const { audience: slug } = await params;
  return AUDIENCES.find((audience) => audience.slug === slug) ?? notFound();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { label } = await findAudience(params);
  return { title: `Documentation for ${label.toLowerCase()}` };
}

export default async function AudiencePage({ params }: Props) {
  const { description, id, label, slug } = await findAudience(params);
  const products = await getProducts();

  return (
    <MainLayout>
      <PageHeader
        breadcrumbs={[{ href: "/docs", label: "Docs" }]}
        current={label}
      >
        <h1 className="text-foreground text-3xl font-bold tracking-tight md:text-4xl">
          Documentation for {label.toLowerCase()}
        </h1>
        <p className="text-muted-foreground">{description}</p>
      </PageHeader>
      <div className="mx-auto max-w-4xl px-4 py-8 md:px-8 md:py-12">
        <ProductList
          linkSuffix={`?audience=${slug}`}
          pageCount={(product) => product.audiences[id] ?? 0}
          products={products.filter((product) => product.audiences[id])}
        />
      </div>
    </MainLayout>
  );
}
