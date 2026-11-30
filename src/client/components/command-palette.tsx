import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { History, Moon, Plus, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { searchResponseSchema, type Project } from "@shared/schemas";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useMe } from "@/features/auth/me";
import { readRecentTickets } from "@/features/ticket/recent-tickets";
import { projectKeyOf } from "@/features/ticket/ticket-utils";
import { STATUS_META } from "@/features/board/ticket-meta";
import { apiGet } from "@/lib/api";
import { useDebounced } from "@/lib/hooks/use-debounced";
import { useTheme } from "@/lib/hooks/use-theme";
import { markOpenedFromBoard, useProjectKey, useSearch, withSearch } from "@/lib/navigation";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

const SEARCH_DELAY_MS = 150;

/** Ctrl/Cmd+K palette: jump to a ticket, switch project, create a ticket, toggle theme (§6.8). */
export function CommandPalette({
  open,
  onOpenChange,
  projects,
  onNewTicket,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: Project[];
  onNewTicket: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Search tickets by key or title, switch project, or run an action.
        </DialogDescription>
        {/* Mounted only while open, so every opening starts empty. */}
        {open ? (
          <Palette
            projects={projects}
            onClose={() => {
              onOpenChange(false);
            }}
            onNewTicket={onNewTicket}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const matches = (q: string, ...texts: string[]) =>
  q === "" || texts.some((t) => t.toLowerCase().includes(q.toLowerCase()));

function Palette({
  projects,
  onClose,
  onNewTicket,
}: {
  projects: Project[];
  onClose: () => void;
  onNewTicket: () => void;
}) {
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), SEARCH_DELAY_MS);
  const router = useRouter();
  const currentSearch = useSearch();
  const currentKey = useProjectKey();
  const { resolvedTheme, toggle } = useTheme();
  const { organization, user, statusNames } = useMe();
  const [recent] = useState(() =>
    readRecentTickets({ organizationId: organization.id, userId: user.id }),
  );

  const search = useQuery({
    queryKey: queryKeys.search(q),
    queryFn: ({ signal }) =>
      apiGet(`/api/search?q=${encodeURIComponent(q)}`, searchResponseSchema, { signal }),
    enabled: q.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });

  const shownProjects = projects.filter((p) => matches(text.trim(), p.key, p.name));
  const actions = [
    {
      id: "new",
      label: "Create ticket",
      keywords: "new ticket",
      icon: Plus,
      hint: "C",
      run: onNewTicket,
    },
    {
      id: "theme",
      label: resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme",
      keywords: "toggle theme dark light mode",
      icon: resolvedTheme === "dark" ? Sun : Moon,
      hint: undefined,
      run: toggle,
    },
  ].filter((a) => matches(text.trim(), a.label, a.keywords));

  const results = q.length > 0 ? (search.data ?? []) : [];

  function openTicket(key: string, projectKey: string) {
    onClose();
    // Same project: keep the board's filters under the panel.
    const path = `/p/${projectKey}/t/${key}`;
    markOpenedFromBoard(path);
    router.push(withSearch(path, projectKey === currentKey ? currentSearch : ""));
  }

  return (
    <Command shouldFilter={false} label="Command palette" className="rounded-none">
      <CommandInput
        value={text}
        onValueChange={setText}
        placeholder="Search tickets by key or title, or type a command…"
        className="h-11"
      />
      <CommandList className="max-h-96">
        <CommandEmpty>
          {search.isFetching || text.trim() !== q
            ? "Searching…"
            : `Nothing found for “${text.trim()}”.`}
        </CommandEmpty>

        {search.isError && q.length > 0 ? (
          <p role="alert" className="px-3 py-2 text-sm text-destructive">
            Couldn't search tickets. {search.error.message}
          </p>
        ) : null}

        {text.trim() === "" && recent.length > 0 ? (
          <CommandGroup heading="Recent">
            {recent.map((t) => (
              <CommandItem
                key={t.key}
                value={`recent:${t.key}`}
                onSelect={() => {
                  openTicket(t.key, projectKeyOf(t.key));
                }}
              >
                <History className="text-muted-foreground" aria-hidden />
                <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">
                  {t.key}
                </span>
                <span className="truncate">{t.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {results.length > 0 ? (
          <CommandGroup heading="Tickets">
            {results.map((t) => (
              <CommandItem
                key={t.id}
                value={`ticket:${t.id}`}
                onSelect={() => {
                  openTicket(t.key, t.projectKey);
                }}
              >
                <span
                  className={cn("size-2 shrink-0 rounded-full", STATUS_META[t.status].dot)}
                  aria-hidden
                />
                <span className="sr-only">{statusNames[t.status]}:</span>
                <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">
                  {t.key}
                </span>
                <span className="truncate">{t.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {shownProjects.length > 0 ? (
          <CommandGroup heading="Projects">
            {shownProjects.map((p) => (
              <CommandItem
                key={p.id}
                value={`project:${p.id}`}
                onSelect={() => {
                  onClose();
                  router.push(`/p/${p.key}`);
                }}
              >
                <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">
                  {p.key}
                </span>
                <span className="truncate">Go to {p.name}</span>
                {p.key === currentKey ? (
                  <span className="ml-auto text-xs text-muted-foreground">Current</span>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {actions.length > 0 ? (
          <CommandGroup heading="Actions">
            {actions.map((a) => (
              <CommandItem
                key={a.id}
                value={`action:${a.id}`}
                onSelect={() => {
                  onClose();
                  a.run();
                }}
              >
                <a.icon className="text-muted-foreground" aria-hidden />
                {a.label}
                {a.hint ? (
                  <kbd className="ml-auto font-mono text-xs text-muted-foreground">{a.hint}</kbd>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
      </CommandList>
    </Command>
  );
}
