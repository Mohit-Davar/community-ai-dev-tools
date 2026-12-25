import Link from "next/link";
import { ChevronRight } from "lucide-react";

interface PageHeaderProps {
  /** Links shown before the current page. */
  breadcrumbs: { href: string; label: string }[];
  children: React.ReactNode;
  current: string;
}

export function PageHeader({
  breadcrumbs,
  children,
  current,
}: PageHeaderProps) {
  return (
    <>
      <nav
        aria-label="Breadcrumb"
        className="border-border bg-card/40 border-b px-4 py-3 md:px-8"
      >
        <div className="text-muted-foreground mx-auto flex max-w-4xl flex-wrap items-center gap-1.5 text-xs">
          {breadcrumbs.map(({ href, label }) => (
            <span key={href} className="flex items-center gap-1.5">
              <Link href={href} className="hover:text-foreground">
                {label}
              </Link>
              <ChevronRight className="size-3.5" />
            </span>
          ))}
          <span className="text-foreground font-medium">{current}</span>
        </div>
      </nav>
      <header className="border-border bg-card/60 border-b p-6 md:p-10">
        <div className="mx-auto max-w-4xl space-y-5">{children}</div>
      </header>
    </>
  );
}
