"use client";

import { useState } from "react";
import { LeftSidebar } from "@/components/left-sidebar";
import { Navbar } from "@/components/navbar";
import {
  RightSidebar,
  type TableOfContentsItem,
} from "@/components/right-sidebar";
import type { Product } from "@/lib/types";

interface AppShellProps {
  children: React.ReactNode;
  products: Product[];
  tableOfContents?: TableOfContentsItem[];
}

/** Navbar and sidebars around the page content. */
export function AppShell({
  children,
  products,
  tableOfContents = [],
}: AppShellProps) {
  // Unset until the menu button is used: open on desktop, closed on mobile.
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>();

  return (
    <div className="bg-background text-foreground flex h-screen flex-col overflow-hidden">
      <Navbar
        onMenuClick={() =>
          setIsSidebarOpen(
            (open) =>
              !(open ?? window.matchMedia("(min-width: 768px)").matches),
          )
        }
      />
      <div className="flex flex-1 overflow-hidden">
        <LeftSidebar
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
          products={products}
        />
        {/* Main content area */}
        <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
        {tableOfContents.length > 0 && <RightSidebar items={tableOfContents} />}
      </div>
    </div>
  );
}
