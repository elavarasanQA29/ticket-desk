import { NavLink } from "@/lib/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/profile", label: "Personal settings" },
  { to: "/settings/members", label: "Members" },
  { to: "/settings/labels", label: "Labels" },
  { to: "/settings/columns", label: "Columns" },
  { to: "/settings/api-keys", label: "API Keys" },
] as const;

/** Tabs between the Settings pages (admin only). */
export function SettingsNav() {
  return (
    <nav aria-label="Settings" className="flex flex-wrap gap-1 border-b">
      {TABS.map((tab) => (
        <NavLink
          key={tab.to}
          href={tab.to}
          className={({ isActive }) =>
            cn(
              "-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              isActive && "border-primary font-medium text-foreground",
            )
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
