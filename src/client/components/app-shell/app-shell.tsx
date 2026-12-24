import { useQuery } from "@tanstack/react-query";
import {
  Bell,
  ChevronsUpDown,
  FolderKanban,
  Inbox,
  LayoutDashboard,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import type { Project } from "@shared/schemas";
import { CommandPalette } from "@/components/command-palette";
import { ShortcutsDialog } from "@/components/shortcuts-dialog";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isAdmin, useMe } from "@/features/auth/me";
import { BOARD_SEARCH_ID } from "@/features/board/filters-bar";
import { NewTicketDialog } from "@/features/board/new-ticket-dialog";
import { projectsQuery } from "@/features/board/queries";
import { NotificationBell } from "@/features/notifications/notification-bell";
import { badgeText, useUnreadCount } from "@/features/notifications/queries";
import { hasOpenLayer, isTyping } from "@/lib/keyboard";
import { NavLink, useProjectKey } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { UserMenu } from "./user-menu";

const COLLAPSED_KEY = "ticket-desk.sidebar.collapsed";
const APP_TITLE = "Ticket Desk";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

type NavItem = { to: string; label: string; icon: LucideIcon; end?: boolean; badge?: number };

function useNavItems(unread: number): NavItem[] {
  const { role } = useMe();
  return [
    { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { to: "/my-work", label: "My work", icon: Inbox },
    { to: "/notifications", label: "Notifications", icon: Bell, badge: unread },
    { to: "/projects", label: "Projects", icon: FolderKanban, end: true },
    { to: isAdmin(role) ? "/settings" : "/profile", label: "Settings", icon: Settings },
  ];
}

function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Sidebar (240px, collapsible to 56px) + top bar + main area. */
export function AppShell({ children }: { children: ReactNode }) {
  const unread = useUnreadCount();
  const items = useNavItems(unread);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const projects = useQuery(projectsQuery);
  const projectKey = useProjectKey();
  const currentProject = projects.data?.find((p) => p.key === projectKey);
  const [newTicketOpen, setNewTicketOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    document.title = unread > 0 ? `(${unread}) ${APP_TITLE}` : APP_TITLE;
    return () => {
      document.title = APP_TITLE;
    };
  }, [unread]);

  // `C` opens the New ticket modal from anywhere.
  // `/` focuses the board search (or opens the palette off the board); Ctrl/Cmd+K opens the palette.
  // `?` shows the shortcuts list (§6.10).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.repeat || e.defaultPrevented) return;
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || hasOpenLayer()) return;
      // `?` (Shift+/ on most layouts) also works over the ticket panel, to look up its keys.
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      // Don't stack anything else on top of another open dialog.
      if (e.shiftKey || document.querySelector('[role="dialog"]')) return;
      if (e.key === "/") {
        e.preventDefault();
        const search = document.getElementById(BOARD_SEARCH_ID);
        if (search) search.focus();
        else setPaletteOpen(true);
        return;
      }
      if (e.key.toLowerCase() !== "c") return;
      e.preventDefault();
      setNewTicketOpen(true);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // Storage can be unavailable (private mode); the choice still applies for this visit.
      }
      return next;
    });
  }

  return (
    <div className="flex h-dvh bg-background">
      <aside
        className={cn(
          "hidden shrink-0 flex-col border-r bg-surface transition-[width] duration-150 md:flex",
          collapsed ? "w-14" : "w-60",
        )}
        aria-label="Main"
      >
        <div
          className={cn(
            "flex h-14 shrink-0 items-center gap-2 px-3",
            collapsed && "h-16 flex-col justify-center gap-0.5 px-0",
          )}
        >
          <Image
            src="/ticket-desk-mark.png"
            alt={collapsed ? APP_TITLE : ""}
            width={24}
            height={24}
            unoptimized
            className="size-6 shrink-0 rounded-md"
          />
          {collapsed ? null : (
            <span className="truncate font-semibold tracking-tight">{APP_TITLE}</span>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className={collapsed ? undefined : "ml-auto"}
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
          >
            {collapsed ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
          </Button>
        </div>
        <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2">
          {items.map((item) => (
            <NavLink
              key={item.to}
              href={item.to}
              end={item.end}
              title={collapsed ? item.label : undefined}
              aria-label={
                item.badge
                  ? `${item.label}, ${item.badge} unread`
                  : collapsed
                    ? item.label
                    : undefined
              }
              className={({ isActive }) =>
                cn(
                  "relative flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                  isActive && "bg-accent font-medium text-foreground",
                  collapsed && "justify-center px-0",
                )
              }
            >
              <item.icon className="size-4 shrink-0" aria-hidden />
              {collapsed ? null : <span className="truncate">{item.label}</span>}
              {item.badge ? (
                <span
                  aria-hidden
                  className={cn(
                    "flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground",
                    collapsed ? "absolute top-0 right-1" : "ml-auto",
                  )}
                >
                  {badgeText(item.badge)}
                </span>
              ) : null}
            </NavLink>
          ))}
          {projects.data && projects.data.length > 0 ? (
            <ul className={cn("flex flex-col gap-0.5", !collapsed && "pl-4")} aria-label="Projects">
              {projects.data.map((p) => (
                <li key={p.id}>
                  <NavLink
                    href={`/p/${p.key}`}
                    title={collapsed ? p.name : undefined}
                    className={({ isActive }) =>
                      cn(
                        "flex h-8 items-center gap-2 rounded-md px-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                        isActive && "bg-accent font-medium text-foreground",
                        collapsed && "justify-center px-0",
                      )
                    }
                  >
                    <span className="font-mono text-[11px]">{p.key}</span>
                    {collapsed ? null : <span className="truncate">{p.name}</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          ) : null}
        </nav>
        <div
          className={cn("flex shrink-0 items-center border-t p-2", collapsed && "justify-center")}
        >
          <ThemeToggle />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-surface px-4">
          <MobileNav items={items} projects={projects.data ?? []} />
          <ProjectSwitcher current={currentProject} projects={projects.data ?? []} />
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="text-muted-foreground"
              onClick={() => {
                setPaletteOpen(true);
              }}
              aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"}
              title={`Search and commands (${isMac ? "⌘K" : "Ctrl+K"})`}
            >
              <Search aria-hidden />
              <span className="hidden sm:inline">Search…</span>
              <span className="sr-only sm:hidden">Search and commands</span>
              <kbd className="hidden font-mono text-xs opacity-70 lg:inline">
                {isMac ? "⌘K" : "Ctrl K"}
              </kbd>
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setNewTicketOpen(true);
              }}
              aria-keyshortcuts="C"
              title="New ticket (C)"
            >
              <Plus aria-hidden />
              <span className="hidden sm:inline">New</span>
              <span className="sr-only sm:hidden">New ticket</span>
              <kbd className="hidden font-mono text-xs opacity-70 sm:inline">C</kbd>
            </Button>
            <NotificationBell />
            <span className="md:hidden">
              <ThemeToggle />
            </span>
            <UserMenu
              onShowShortcuts={() => {
                setShortcutsOpen(true);
              }}
            />
          </div>
        </header>
        {/* relative: hidden absolute inputs (sr-only radios, checkbox inputs) stay inside this
            scroll area instead of stretching the window and adding a second scrollbar. */}
        <main className="relative min-h-0 flex-1 overflow-auto">{children}</main>
      </div>
      <NewTicketDialog
        open={newTicketOpen}
        onOpenChange={setNewTicketOpen}
        defaultProjectId={currentProject?.id}
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        projects={projects.data ?? []}
        onNewTicket={() => {
          setNewTicketOpen(true);
        }}
      />
    </div>
  );
}

/** Top bar "Project name ▾": jump to another project's board. */
function ProjectSwitcher({
  current,
  projects,
}: {
  current: { key: string; name: string } | undefined;
  projects: { id: string; key: string; name: string }[];
}) {
  const { organization } = useMe();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="min-w-0 font-medium">
          <span className="truncate">{current ? current.name : organization.name}</span>
          <ChevronsUpDown className="text-muted-foreground" aria-hidden />
          <span className="sr-only">Switch project</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {projects.map((p) => (
          <DropdownMenuItem key={p.id} asChild>
            <Link href={`/p/${p.key}`} aria-current={p.key === current?.key ? "page" : undefined}>
              <span className="w-10 font-mono text-xs text-muted-foreground">{p.key}</span>
              <span className="truncate">{p.name}</span>
            </Link>
          </DropdownMenuItem>
        ))}
        {projects.length > 0 ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem asChild>
          <Link href="/projects">All projects</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Phones: the sidebar becomes a bottom sheet, opened from the menu button in the top bar. */
function MobileNav({ items, projects }: { items: NavItem[]; projects: Project[] }) {
  const [open, setOpen] = useState(false);
  const close = () => {
    setOpen(false);
  };
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      "flex h-11 items-center gap-3 rounded-md px-3 text-muted-foreground hover:bg-accent hover:text-foreground",
      isActive && "bg-accent font-medium text-foreground",
    );
  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger asChild>
        <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Open menu">
          <Menu aria-hidden />
        </Button>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-xl border-t bg-surface pb-[env(safe-area-inset-bottom)] outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom"
        >
          <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border" aria-hidden />
          <div className="flex items-center justify-between px-4 pt-2">
            <DialogPrimitive.Title className="flex items-center gap-2 font-semibold">
              <Image
                src="/ticket-desk-mark.png"
                alt=""
                width={24}
                height={24}
                unoptimized
                className="size-6 shrink-0 rounded-md"
              />
              {APP_TITLE}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Close menu">
                <X aria-hidden />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <nav aria-label="Main" className="flex flex-col gap-0.5 overflow-y-auto p-2">
            {items.map((item) => (
              <NavLink
                key={item.to}
                href={item.to}
                end={item.end}
                className={linkClass}
                onClick={close}
              >
                <item.icon className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{item.label}</span>
                {item.badge ? (
                  <span className="ml-auto rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
                    {badgeText(item.badge)}
                    <span className="sr-only"> unread</span>
                  </span>
                ) : null}
              </NavLink>
            ))}
            {projects.length > 0 ? (
              <ul className="flex flex-col gap-0.5 pl-4" aria-label="Projects">
                {projects.map((p) => (
                  <li key={p.id}>
                    <NavLink href={`/p/${p.key}`} className={linkClass} onClick={close}>
                      <span className="font-mono text-[11px]">{p.key}</span>
                      <span className="truncate">{p.name}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            ) : null}
            <NavLink href="/profile" className={linkClass} onClick={close}>
              <UserRound className="size-4 shrink-0" aria-hidden />
              Profile
            </NavLink>
          </nav>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
