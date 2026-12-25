import {
  Cloud,
  CreditCard,
  Globe,
  Package,
  Server,
  Smartphone,
  type LucideIcon,
} from "lucide-react";

interface ProductStyle {
  color: string;
  icon: LucideIcon;
}

const STYLES: Record<string, ProductStyle> = {
  "apache-fineract": { color: "bg-cyan-600", icon: Server },
  "mifos-gazelle": { color: "bg-violet-600", icon: Cloud },
  "mifos-mobile": { color: "bg-purple-600", icon: Smartphone },
  "mifos-web-app": { color: "bg-emerald-600", icon: Globe },
  "mifos-x": { color: "bg-sky-600", icon: Package },
  "payment-hub-ee": { color: "bg-orange-600", icon: CreditCard },
};

export function productStyle(id: string): ProductStyle {
  return STYLES[id] ?? { color: "bg-slate-600", icon: Package };
}
