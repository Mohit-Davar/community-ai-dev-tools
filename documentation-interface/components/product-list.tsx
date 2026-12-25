import Link from "next/link";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { productStyle } from "@/lib/product-styles";
import type { Product } from "@/lib/types";

interface ProductListProps {
  /** Appended to each product link, e.g. "?audience=users". */
  linkSuffix?: string;
  pageCount: (product: Product) => number;
  products: Product[];
}

export function ProductList({
  linkSuffix = "",
  pageCount,
  products,
}: ProductListProps) {
  if (products.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        There is no documentation here yet.
      </p>
    );
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {products.map((product) => {
        const { color, icon: Icon } = productStyle(product.id);
        const count = pageCount(product);
        return (
          <Link key={product.id} href={`/product/${product.id}${linkSuffix}`}>
            <Card className="hover:border-primary/50 h-full transition-all hover:shadow-sm">
              <CardHeader className="gap-3">
                <div
                  className={`flex size-10 items-center justify-center rounded-lg text-white ${color}`}
                >
                  <Icon className="size-5" />
                </div>
                <CardTitle>{product.name}</CardTitle>
                <CardDescription>{product.description}</CardDescription>
                <p className="text-muted-foreground text-xs">
                  {count} {count === 1 ? "page" : "pages"}
                </p>
              </CardHeader>
            </Card>
          </Link>
        );
      })}
    </div>
  );
}
