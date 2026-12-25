"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

export interface TableOfContentsItem {
  id: string;
  title: string;
  /** Heading level, from 2 to 4. */
  depth: number;
}

interface RightSidebarProps {
  items: TableOfContentsItem[];
}

export function RightSidebar({ items }: RightSidebarProps) {
  const [activeId, setActiveId] = useState<string>("");

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id);
          }
        });
      },
      { rootMargin: "0px 0px -80% 0px" },
    );

    items.forEach(({ id }) => {
      const element = document.getElementById(id);
      if (element) observer.observe(element);
    });

    return () => observer.disconnect();
  }, [items]);

  return (
    <aside className="border-border bg-sidebar text-sidebar-foreground hidden h-full w-60 shrink-0 overflow-y-auto border-l p-5 lg:block">
      <div className="space-y-6">
        <div>
          <h3 className="text-muted-foreground mb-3 text-xs font-semibold tracking-wider uppercase">
            On this page
          </h3>

          <nav className="space-y-1">
            {items.map((item) => (
              <Link
                key={item.id}
                href={`#${item.id}`}
                className={`block rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
                  activeId === item.id
                    ? "text-primary bg-accent font-semibold"
                    : "text-muted-foreground hover:text-foreground hover:bg-accent/50"
                } ${item.depth === 3 ? "pl-5" : ""} ${
                  item.depth === 4 ? "pl-8" : ""
                }`}
              >
                {item.title}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </aside>
  );
}
