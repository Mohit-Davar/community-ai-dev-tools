"use client";

import { Button } from "@/components/ui/button";
import { CloudOff } from "lucide-react";
import { useEffect } from "react";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  useEffect(() => console.error(error), [error]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <CloudOff className="text-primary size-11" />
      <h1 className="text-foreground text-2xl font-bold">
        The documentation can&apos;t be loaded right now
      </h1>
      <p className="text-muted-foreground">Please try again in a moment.</p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
