import { BookOpen, Code2, Wrench, type LucideIcon } from "lucide-react";
import type { AudienceId } from "@/lib/types";

interface Audience {
  description: string;
  icon: LucideIcon;
  id: AudienceId;
  label: string;
  /** Used in URLs, e.g. /docs/users. */
  slug: string;
}

export const AUDIENCES: Audience[] = [
  {
    description: "Guides for people who use Mifos applications day to day.",
    icon: BookOpen,
    id: "user",
    label: "Users",
    slug: "users",
  },
  {
    description: "How to deploy, configure and integrate Mifos products.",
    icon: Wrench,
    id: "implementer",
    label: "Implementers",
    slug: "implementers",
  },
  {
    description: "How the projects are built, and how to contribute to them.",
    icon: Code2,
    id: "developer",
    label: "Contributors",
    slug: "contributors",
  },
];

export function audienceLabel(id: AudienceId): string {
  return AUDIENCES.find((audience) => audience.id === id)?.label ?? id;
}
