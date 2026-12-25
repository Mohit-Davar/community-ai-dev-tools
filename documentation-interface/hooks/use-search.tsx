import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { AudienceId, SearchResult } from "@/lib/types";

/** Wait this long after the last keystroke before searching. */
const DEBOUNCE_MS = 200;

type SearchStatus = "error" | "idle" | "loading";

/**
 * Custom hook that manages documentation search functionality.
 *
 * Features:
 * - Global Ctrl+K / Cmd+K shortcut
 * - Search across every documentation source, with an audience filter
 * - Keyboard navigation
 * - Navigation to selected documentation page
 */
export function useSearch() {
  // Current search query entered by the user.
  const [query, setQuery] = useState("");
  // Controls whether the search dropdown is visible.
  const [isOpen, setIsOpen] = useState(false);
  // Index of the currently highlighted search result.
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  // Limits results to one audience when set.
  const [audience, setAudience] = useState<AudienceId>();
  const [results, setResults] = useState<SearchResult[]>([]);
  const [status, setStatus] = useState<SearchStatus>("idle");

  // Search shortly after the user stops typing, and drop outdated requests.
  useEffect(() => {
    const controller = new AbortController();
    const search = async () => {
      if (!query.trim()) {
        setResults([]);
        setStatus("idle");
        return;
      }
      setStatus("loading");
      try {
        const params = new URLSearchParams({ q: query });
        if (audience) {
          params.set("audience", audience);
        }
        const response = await fetch(`/api/search?${params}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Search failed with status ${response.status}`);
        }
        const data: { results: SearchResult[] } = await response.json();
        setResults(data.results);
        setStatus("idle");
      } catch {
        if (!controller.signal.aborted) {
          setResults([]);
          setStatus("error");
        }
      }
    };
    const timer = setTimeout(search, query.trim() ? DEBOUNCE_MS : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [audience, query]);

  /**
   * Opens a documentation page and resets the search state.
   */
  const handleNavigate = useCallback(
    (pageId: string) => {
      router.push(`/doc/${pageId}`);
      setIsOpen(false);
      setQuery("");
    },
    [router],
  );

  // Registers a global keyboard shortcut (Ctrl+K / Cmd+K) to focus and open the search input from anywhere in the application.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        setIsOpen(true);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    // Remove the event listener when the hook is unmounted.
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  /**
   * Handles keyboard interactions while the search
   * dropdown is open.
   *
   * Supported keys:
   * - ArrowDown: Move to next result
   * - ArrowUp: Move to previous result
   * - Enter: Open selected result
   * - Escape: Close search
   */
  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        // Move to the next result, wrapping to the first item.
        setSelectedIndex((prev) =>
          results.length > 0 ? (prev + 1) % results.length : 0,
        );
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        // Move to the previous result, wrapping to the last item.
        setSelectedIndex((prev) =>
          results.length > 0 ? (prev - 1 + results.length) % results.length : 0,
        );
      } else if (e.key === "Enter") {
        e.preventDefault();
        // Navigate to the currently selected result.
        if (results[selectedIndex]) {
          handleNavigate(results[selectedIndex].id);
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        // Close the search dropdown, remove focus and clean the query.
        inputRef.current?.blur();
        setQuery("");
        setIsOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    // Clean up the event listener when dependencies change
    // or when the component unmounts.
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleNavigate, isOpen, results, selectedIndex]);

  return {
    query,
    setQuery,
    isOpen,
    setIsOpen,
    selectedIndex,
    setSelectedIndex,
    results,
    status,
    audience,
    setAudience,
    inputRef,
    handleNavigate,
  };
}
