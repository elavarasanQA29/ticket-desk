import { isAdmin, useMe } from "@/features/auth/me";
import { NavLink } from "@/lib/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/profile", label: "Personal settings" },
  { to: "/settings/members", label: "Members", adminOnly: true },
  { to: "/settings/labels", label: "Labels", adminOnly: true },
  { to: "/settings/columns", label: "Columns", adminOnly: true },
  { to: "/settings/api-keys", label: "API Keys", adminOnly: true },
] satisfies ReadonlyArray<{ to: string; label: string; adminOnly?: boolean }>;

export function SettingsNav() {
  const { role } = useMe();
  const tabs = TABS.filter((tab) => !tab.adminOnly || isAdmin(role));

  return (
    <nav aria-label="Settings" className="flex flex-wrap gap-1 border-b">
      {tabs.map((tab) => (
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
