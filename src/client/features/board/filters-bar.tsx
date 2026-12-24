import { useQuery } from "@tanstack/react-query";
import { ChevronDown, GitBranch, Search, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { TICKET_PRIORITIES, TICKET_TYPES, type Member, type Project } from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useMe } from "@/features/auth/me";
import { cn } from "@/lib/utils";
import { clearedFilters, hasActiveFilters, toggleIn, type BoardFilters } from "./filters";
import { labelsQuery, membersQuery } from "./queries";
import { LABEL_CLASSES, PRIORITY_META, TYPE_META } from "./ticket-meta";

/** Id of the search box; the `/` shortcut in the app shell focuses it. */
export const BOARD_SEARCH_ID = "board-search";

const SEARCH_DELAY_MS = 250;
const MAX_AVATARS = 5;

export type UpdateFilters = (update: (current: BoardFilters) => BoardFilters) => void;

/** Filters bar above the board. Every change goes to the URL. */
export function FiltersBar({
  project,
  filters,
  onChange,
}: {
  project: Project;
  filters: BoardFilters;
  onChange: UpdateFilters;
}) {
  const active = hasActiveFilters(filters);
  const mine = filters.assignee.includes("me");

  return (
    <div
      role="group"
      aria-label="Board filters"
      className="flex min-w-0 grow basis-60 flex-wrap items-center gap-2"
    >
      <SearchBox value={filters.q} onChange={onChange} />
      <AssigneeAvatars
        selected={filters.assignee}
        relatedToMe={filters.relatedToMe}
        onChange={onChange}
      />
      <MultiSelect
        label="Type"
        selectedCount={filters.type.length}
        options={TICKET_TYPES.map((t) => {
          const meta = TYPE_META[t];
          return {
            value: t,
            checked: filters.type.includes(t),
            content: (
              <>
                <meta.icon className={meta.color} aria-hidden />
                {meta.label}
              </>
            ),
          };
        })}
        onToggle={(t) => {
          onChange((f) => ({ ...f, type: toggleIn(f.type, t) }));
        }}
      />
      <MultiSelect
        label="Priority"
        selectedCount={filters.priority.length}
        options={TICKET_PRIORITIES.map((p) => {
          const meta = PRIORITY_META[p];
          return {
            value: p,
            checked: filters.priority.includes(p),
            content: (
              <>
                <meta.icon className={meta.color} aria-hidden />
                {meta.label}
              </>
            ),
          };
        })}
        onToggle={(p) => {
          onChange((f) => ({ ...f, priority: toggleIn(f.priority, p) }));
        }}
      />
      <LabelsSelect projectId={project.id} selected={filters.label} onChange={onChange} />
      <ToggleButton
        pressed={mine}
        onClick={() => {
          onChange((f) => ({ ...f, assignee: toggleIn(f.assignee, "me") }));
        }}
      >
        <UserRound aria-hidden />
        Assigned to me
      </ToggleButton>
      <ToggleButton
        pressed={filters.subtasks}
        onClick={() => {
          onChange((f) => ({ ...f, subtasks: !f.subtasks }));
        }}
      >
        <GitBranch aria-hidden />
        Show subtasks
      </ToggleButton>
      {active ? (
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() => {
            onChange(clearedFilters);
          }}
        >
          <X aria-hidden />
          Clear
        </Button>
      ) : null}
    </div>
  );
}

/** Text search. Typing updates the URL after a short pause, so each key press isn't a request. */
function SearchBox({ value, onChange }: { value: string; onChange: UpdateFilters }) {
  const [text, setText] = useState(value);
  const sent = useRef(value);

  // The URL changed from outside (Clear, back button, pasted link): show that.
  useEffect(() => {
    if (value !== sent.current) {
      sent.current = value;
      setText(value);
    }
  }, [value]);

  useEffect(() => {
    const q = text.trim();
    if (q === sent.current) return;
    const timer = setTimeout(() => {
      sent.current = q;
      onChange((f) => ({ ...f, q }));
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text, onChange]);

  return (
    <div className="relative w-56 max-w-full shrink-0">
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        id={BOARD_SEARCH_ID}
        type="search"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          // First Esc clears, second leaves the box (and never closes an open ticket panel).
          e.stopPropagation();
          if (text) setText("");
          else e.currentTarget.blur();
        }}
        placeholder="Search tickets"
        aria-label="Search tickets"
        aria-keyshortcuts="/"
        className="h-8 pr-8 pl-8"
      />
      <kbd
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border px-1 font-mono text-[10px] text-muted-foreground"
      >
        /
      </kbd>
    </div>
  );
}

/** First few people as avatar toggles, the rest in a "+N" menu. Several can be picked. */
function AssigneeAvatars({
  selected,
  relatedToMe,
  onChange,
}: {
  selected: string[];
  relatedToMe: boolean;
  onChange: UpdateFilters;
}) {
  const { user } = useMe();
  const members = useQuery(membersQuery);
  if (!members.data) return null;

  // You first, then everyone else by name.
  const people: Member[] = [...members.data.members].sort((a, b) =>
    a.id === user.id ? -1 : b.id === user.id ? 1 : a.name.localeCompare(b.name),
  );
  const shown = people.slice(0, MAX_AVATARS);
  const rest = people.slice(MAX_AVATARS);
  const toggle = (id: string) => {
    onChange((f) => {
      if (id !== user.id) return { ...f, assignee: toggleIn(f.assignee, id) };
      return {
        ...f,
        // Older links can select your own ID as an assignee.
        assignee: f.assignee.filter((selectedId) => selectedId !== id),
        relatedToMe: !f.relatedToMe && !f.assignee.includes(id),
      };
    });
  };
  const restSelected = rest.filter((m) => selected.includes(m.id)).length;

  return (
    <div className="flex shrink-0 items-center" role="group" aria-label="People">
      {shown.map((m) => {
        const isMe = m.id === user.id;
        const assigned = selected.includes(m.id);
        const on = assigned || (isMe && relatedToMe);
        const label =
          isMe && (!assigned || relatedToMe)
            ? `Tickets related to ${m.name} (you)`
            : `Assigned to ${m.name}`;
        return (
          <button
            key={m.id}
            type="button"
            aria-pressed={on}
            aria-label={label}
            title={m.name}
            onClick={() => {
              toggle(m.id);
            }}
            className={cn(
              "-ml-1 rounded-full ring-2 ring-background transition-transform outline-none first:ml-0 hover:z-10 hover:-translate-y-0.5 focus-visible:z-10 focus-visible:ring-ring",
              on && "z-10 ring-primary",
            )}
          >
            <UserAvatar user={m} />
          </button>
        );
      })}
      {rest.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={`${rest.length} more people`}
              className={cn(
                "-ml-1 flex size-7 items-center justify-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground ring-2 ring-background outline-none hover:text-foreground focus-visible:ring-ring",
                restSelected > 0 && "text-foreground ring-primary",
              )}
            >
              +{rest.length}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-72 w-56 overflow-y-auto">
            {rest.map((m) => (
              <DropdownMenuCheckboxItem
                key={m.id}
                checked={selected.includes(m.id)}
                onSelect={(e) => {
                  e.preventDefault();
                }}
                onCheckedChange={() => {
                  toggle(m.id);
                }}
              >
                <UserAvatar user={m} className="size-5 text-[9px]" />
                <span className="truncate">{m.name}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}

function LabelsSelect({
  projectId,
  selected,
  onChange,
}: {
  projectId: string;
  selected: string[];
  onChange: UpdateFilters;
}) {
  const labels = useQuery(labelsQuery(projectId));
  return (
    <MultiSelect
      label="Labels"
      selectedCount={selected.length}
      empty={
        labels.isPending
          ? "Loading labels…"
          : labels.isError
            ? "Couldn't load labels."
            : "No labels in this project yet."
      }
      options={(labels.data ?? []).map((l) => ({
        value: l.id,
        checked: selected.includes(l.id),
        content: (
          <span
            className={cn(
              "truncate rounded px-1.5 py-0.5 text-xs font-medium",
              LABEL_CLASSES[l.color],
            )}
          >
            {l.name}
          </span>
        ),
      }))}
      onToggle={(id) => {
        onChange((f) => ({ ...f, label: toggleIn(f.label, id) }));
      }}
    />
  );
}

/** A dropdown of checkboxes that stays open while you tick several. */
function MultiSelect<T extends string>({
  label,
  selectedCount,
  options,
  onToggle,
  empty,
}: {
  label: string;
  selectedCount: number;
  options: { value: T; checked: boolean; content: ReactNode }[];
  onToggle: (value: T) => void;
  empty?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(selectedCount > 0 && "border-primary text-foreground")}
          aria-label={selectedCount > 0 ? `${label}, ${selectedCount} selected` : label}
        >
          {label}
          {selectedCount > 0 ? (
            <span
              aria-hidden
              className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground"
            >
              {selectedCount}
            </span>
          ) : null}
          <ChevronDown className="text-muted-foreground" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 w-52 overflow-y-auto">
        {options.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">{empty}</p>
        ) : (
          options.map((o) => (
            <DropdownMenuCheckboxItem
              key={o.value}
              checked={o.checked}
              onSelect={(e) => {
                e.preventDefault();
              }}
              onCheckedChange={() => {
                onToggle(o.value);
              }}
            >
              {o.content}
            </DropdownMenuCheckboxItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ToggleButton({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(pressed && "border-primary bg-accent text-foreground")}
    >
      {children}
    </Button>
  );
}
