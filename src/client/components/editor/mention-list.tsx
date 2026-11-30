import type { SuggestionProps } from "@tiptap/suggestion";
import { useImperativeHandle, useState, type Ref } from "react";
import type { Member } from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import { cn } from "@/lib/utils";

export type MentionAttrs = { id: string; label: string };
export type MentionListHandle = { onKeyDown: (event: KeyboardEvent) => boolean };
export type MentionListProps = SuggestionProps<Member, MentionAttrs> & {
  ref?: Ref<MentionListHandle>;
};

/** The `@` popup: matching members, arrow keys + Enter/Tab to pick, or click. */
export function MentionList({ items, command, query, loading, ref }: MentionListProps) {
  const [active, setActive] = useState(0);
  const [lastQuery, setLastQuery] = useState(query);
  // A new query starts at the first match again.
  if (query !== lastQuery) {
    setLastQuery(query);
    setActive(0);
  }

  const pick = (index: number) => {
    const m = items[index];
    if (m) command({ id: m.id, label: m.name });
  };

  useImperativeHandle(ref, () => ({
    onKeyDown: (event) => {
      if (items.length === 0) return false;
      if (event.key === "ArrowDown") {
        setActive((i) => (i + 1) % items.length);
        return true;
      }
      if (event.key === "ArrowUp") {
        setActive((i) => (i - 1 + items.length) % items.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        pick(active);
        return true;
      }
      return false;
    },
  }));

  return (
    <div
      role="listbox"
      aria-label="Mention someone"
      className="w-60 overflow-hidden rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
    >
      {items.length === 0 ? (
        <p className="px-2 py-1.5 text-muted-foreground">
          {loading ? "Loading…" : "No one matches."}
        </p>
      ) : (
        items.map((m, i) => (
          <button
            key={m.id}
            type="button"
            role="option"
            aria-selected={i === active}
            className={cn(
              "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left",
              i === active && "bg-accent text-accent-foreground",
            )}
            // Keep focus (and the cursor) in the editor.
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onMouseEnter={() => {
              setActive(i);
            }}
            onClick={() => {
              pick(i);
            }}
          >
            <UserAvatar user={m} className="size-5 text-[9px]" />
            <span className="truncate">{m.name}</span>
          </button>
        ))
      )}
    </div>
  );
}
