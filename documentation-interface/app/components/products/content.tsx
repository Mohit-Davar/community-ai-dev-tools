import React from "react";

export function ProjectContent({
  eyebrow,
  body,
  stats,
}: {
  eyebrow: string;
  body: React.ReactNode;
  stats: { label: string; value: string }[];
  category?: string;
  title?: string;
}) {
  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Eyebrow Tag */}
      {eyebrow && (
        <div className="bg-primary/10 text-primary border-primary/20 inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold">
          {eyebrow}
        </div>
      )}

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-6">
        {/* Overview */}
        <div className="space-y-2 md:col-span-2">
          <h4 className="text-foreground text-sm font-semibold sm:text-base">
            Overview
          </h4>
          <div className="text-muted-foreground text-xs leading-relaxed sm:text-sm md:text-base">
            {body}
          </div>
        </div>

        {/* Key Information 2-column on mobile */}
        {stats && stats.length > 0 && (
          <div className="col-span-1 space-y-2">
            <h4 className="text-foreground text-sm font-semibold sm:text-base">
              Key Information
            </h4>
            <div className="grid grid-cols-1 gap-2">
              {stats.map((stat) => (
                <div
                  key={stat.label}
                  className="border-border/60 bg-muted/40 space-y-0.5 rounded-lg border p-2.5"
                >
                  <p className="text-muted-foreground text-[10px] font-medium tracking-wider uppercase sm:text-xs">
                    {stat.label}
                  </p>
                  <p className="text-foreground text-xs leading-tight sm:text-sm">
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
