"use client";

import { useState } from "react";
import { Check, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Copies the address of the current page. */
export function ShareButton() {
  const [copied, setCopied] = useState(false);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard access was denied, so there is nothing to confirm
    }
  };

  return (
    <Button variant="outline" size="sm" className="gap-2" onClick={copyLink}>
      {copied ? <Check className="size-4" /> : <Share2 className="size-4" />}
      <span className="hidden sm:inline">
        {copied ? "Link copied" : "Copy link"}
      </span>
    </Button>
  );
}
