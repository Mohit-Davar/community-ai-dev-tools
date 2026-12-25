import { connection } from "next/server";
import { AppShell } from "@/components/app-shell";
import type { TableOfContentsItem } from "@/components/right-sidebar";
import { getProducts } from "@/lib/api";

interface MainLayoutProps {
  /** Content to render inside the main layout. */
  children: React.ReactNode;
  /** Headings of the current page, for the table of contents. */
  tableOfContents?: TableOfContentsItem[];
}

/**
 * Main application layout shared across documentation pages.
 */
export async function MainLayout({
  children,
  tableOfContents,
}: MainLayoutProps) {
  // Next.js uses an error to switch to dynamic rendering, which the catch
  // below would hide
  await connection();

  // The rest of the page is still useful without the product list
  const products = await getProducts().catch((error) => {
    console.error("Could not load products:", error);
    return [];
  });

  return (
    <AppShell products={products} tableOfContents={tableOfContents}>
      {children}
    </AppShell>
  );
}
