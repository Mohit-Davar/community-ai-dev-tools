"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Sidebar, SidebarBody } from "@/components/ui/sidebar";
import { AUDIENCES } from "@/lib/audiences";
import { productStyle } from "@/lib/product-styles";
import type { Product } from "@/lib/types";
import { cn } from "@/lib/utils";

interface LeftSidebarProps {
  /** Undefined means open on desktop and closed on mobile. */
  isOpen?: boolean;
  onClose: () => void;
  products: Product[];
}

const LINK_CLASSES =
  "text-foreground hover:bg-accent hover:text-accent-foreground flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors";

export function LeftSidebar({ isOpen, onClose, products }: LeftSidebarProps) {
  const pathname = usePathname();
  const linkClasses = (href: string) =>
    cn(LINK_CLASSES, pathname === href && "bg-muted");

  return (
    <Sidebar open={isOpen} onClose={onClose}>
      <SidebarBody className="border-border bg-sidebar text-sidebar-foreground justify-between gap-8 border-r">
        <nav className="flex flex-1 flex-col gap-6 overflow-y-auto">
          <div className="space-y-1">
            <h3 className="text-muted-foreground px-2 pb-1 text-xs font-semibold tracking-wider uppercase">
              Products
            </h3>
            {products.length === 0 && (
              <p className="text-muted-foreground px-2 text-sm">
                No products to show right now.
              </p>
            )}
            {products.map((product) => (
              <Link
                key={product.id}
                href={`/product/${product.id}`}
                className={linkClasses(`/product/${product.id}`)}
              >
                <div
                  className={cn(
                    "h-2.5 w-2.5 shrink-0 rounded-full shadow-xs",
                    productStyle(product.id).color,
                  )}
                />
                <span className="truncate">{product.name}</span>
              </Link>
            ))}
          </div>
          <div className="space-y-1">
            <h3 className="text-muted-foreground px-2 pb-1 text-xs font-semibold tracking-wider uppercase">
              Audiences
            </h3>
            {AUDIENCES.map(({ icon: Icon, label, slug }) => (
              <Link
                key={slug}
                href={`/docs/${slug}`}
                className={linkClasses(`/docs/${slug}`)}
              >
                <Icon className="size-4 shrink-0" />
                <span className="truncate">{label}</span>
              </Link>
            ))}
          </div>
        </nav>
      </SidebarBody>
    </Sidebar>
  );
}
