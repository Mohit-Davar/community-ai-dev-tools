import { db } from "@/lib/db-client";

export interface Product {
  /** Number of pages for each audience. */
  audiences: Record<string, number>;
  description: string;
  id: string;
  name: string;
  pages: number;
}

export function getProductsQuery(): Product[] {
  const products = db
    .query("SELECT id, name, description FROM products ORDER BY position")
    .all() as Omit<Product, "audiences" | "pages">[];
  const counts = db
    .query(
      `SELECT s.product_id, s.audience_id, COUNT(*) AS pages
       FROM pages p JOIN sources s ON p.source_id = s.id
       GROUP BY s.product_id, s.audience_id`
    )
    .all() as { audience_id: string; pages: number; product_id: string }[];

  return products.map((product) => {
    const own = counts.filter((row) => row.product_id === product.id);
    return {
      ...product,
      audiences: Object.fromEntries(
        own.map((row) => [row.audience_id, row.pages])
      ),
      pages: own.reduce((total, row) => total + row.pages, 0),
    };
  });
}
