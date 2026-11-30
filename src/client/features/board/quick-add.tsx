import { useState, type RefObject, type KeyboardEvent } from "react";
import { ticketTitleSchema, type TicketStatus } from "@shared/schemas";
import { MicButton } from "@/components/mic-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/features/auth/me";

/**
 * Inline create under the column heading.
 * Enter = create, Shift+Enter = new line, Esc = close. Stays open for the next one.
 */
export function QuickAdd({
  inputRef,
  status,
  onCreate,
  onClose,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  status: TicketStatus;
  onCreate: (title: string) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const columnName = useMe().statusNames[status];
  const [error, setError] = useState<string | null>(null);
  const errorId = `quick-add-error-${status}`;

  function submit() {
    if (!title.trim()) return;
    const parsed = ticketTitleSchema.safeParse(title);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the title.");
      return;
    }
    onCreate(parsed.data);
    inputRef.current?.focus();
    setTitle("");
    setError(null);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        ref={inputRef}
        autoFocus
        rows={2}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={handleKeyDown}
        placeholder="What needs doing?"
        aria-label={`New ticket title in ${columnName}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="min-h-0 resize-none bg-surface"
      />
      {error ? (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-1.5">
        <Button size="xs" onClick={submit} disabled={!title.trim()}>
          Add
        </Button>
        <Button size="xs" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <MicButton
          value={title}
          onChange={setTitle}
          maxLength={200}
          size="icon-xs"
          variant="ghost"
        />
        <span className="ml-auto text-[11px] text-muted-foreground">Enter to add</span>
      </div>
    </div>
  );
}
