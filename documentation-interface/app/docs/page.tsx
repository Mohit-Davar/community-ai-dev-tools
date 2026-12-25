import type { Metadata } from "next";
import { MainLayout } from "@/components/main-layout";
import { PageHeader } from "@/components/page-header";
import { ProductList } from "@/components/product-list";
import { getProducts } from "@/lib/api";

export const metadata: Metadata = { title: "All documentation" };

export default async function DocsPage() {
  const products = await getProducts();

  return (
    <MainLayout>
      <PageHeader
        breadcrumbs={[{ href: "/", label: "Home" }]}
        current="All documentation"
      >
        <h1 className="text-foreground text-3xl font-bold tracking-tight md:text-4xl">
          All documentation
        </h1>
        <p className="text-muted-foreground">
          Pick a product to see its documentation.
        </p>
      </PageHeader>
      <div className="mx-auto max-w-4xl px-4 py-8 md:px-8 md:py-12">
        <ProductList
          products={products}
          pageCount={(product) => product.pages}
        />
      </div>
    </MainLayout>
  );
}
