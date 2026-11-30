import { useRef, useState } from "react";
import { ticketTitleSchema } from "@shared/schemas";
import { MicButton } from "@/components/mic-button";

/**
 * Title: click to edit inline. Enter or clicking away saves, Esc cancels.
 * `onSave` also gets the ticket's `updatedAt` from when editing started (edit conflict check).
 */
export function TicketTitle({
  title,
  updatedAt,
  onSave,
}: {
  title: string;
  updatedAt: number;
  onSave: (title: string, baseUpdatedAt: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const base = useRef(updatedAt);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // The textarea can fire blur while it unmounts after Enter/Esc: handle only the first finish.
  const finished = useRef(false);

  function finish(save: boolean, refocus: boolean) {
    if (finished.current) return;
    finished.current = true;
    setEditing(false);
    if (save) {
      const parsed = ticketTitleSchema.safeParse(draft);
      // An empty title is not allowed: fall back to the old one.
      if (parsed.success && parsed.data !== title) onSave(parsed.data, base.current);
    }
    if (refocus) requestAnimationFrame(() => buttonRef.current?.focus());
  }

  if (editing) {
    return (
      <div
        className="flex items-start gap-1.5"
        // Moving focus between the textarea and the mic button is not "clicking away".
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) finish(true, false);
        }}
      >
        <textarea
          autoFocus
          aria-label="Title"
          // Esc cancels the edit instead of closing the panel.
          data-esc-local
          value={draft}
          maxLength={200}
          rows={1}
          onChange={(e) => {
            setDraft(e.target.value.replace(/\n/g, " "));
          }}
          onFocus={(e) => {
            e.currentTarget.select();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              finish(true, true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              finish(false, true);
            }
          }}
          className="field-sizing-content w-full resize-none rounded-input border bg-surface px-2 py-1 text-xl leading-snug font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <MicButton value={draft} onChange={setDraft} maxLength={200} variant="ghost" />
      </div>
    );
  }

  return (
    <h2 className="text-xl leading-snug font-semibold">
      <button
        ref={buttonRef}
        type="button"
        title="Click to edit"
        className="w-full cursor-text rounded-input border border-transparent px-2 py-1 text-left break-words hover:border-border focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={() => {
          finished.current = false;
          base.current = updatedAt;
          setDraft(title);
          setEditing(true);
        }}
      >
        {title}
        <span className="sr-only"> (edit title)</span>
      </button>
    </h2>
  );
}
