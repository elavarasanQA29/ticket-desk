import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const mod =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl";

const GROUPS: { title: string; items: { keys: string[]; label: string }[] }[] = [
  {
    title: "Anywhere",
    items: [
      { keys: ["C"], label: "Create a ticket" },
      { keys: ["/"], label: "Search the board" },
      { keys: [mod, "K"], label: "Command palette" },
      { keys: ["?"], label: "Show these shortcuts" },
    ],
  },
  {
    title: "Ticket panel",
    items: [
      { keys: ["I"], label: "Assign to me" },
      { keys: ["J"], label: "Next ticket in the column" },
      { keys: ["K"], label: "Previous ticket in the column" },
      { keys: ["1–4"], label: "Move to To Do … Done" },
      { keys: ["Esc"], label: "Close the panel" },
    ],
  },
  {
    title: "Writing",
    items: [
      { keys: [mod, "Enter"], label: "Create ticket / send comment" },
      { keys: ["Enter"], label: "Quick add: create the card" },
      { keys: ["Shift", "Enter"], label: "Quick add: new line" },
    ],
  },
];

/** `?` — the list of keyboard shortcuts. */
export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Single-key shortcuts work when you're not typing.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {GROUPS.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{group.title}</h3>
              <dl className="flex flex-col gap-1">
                {group.items.map((item) => (
                  <div key={item.label} className="flex items-center justify-between gap-4">
                    <dt>{item.label}</dt>
                    <dd className="flex shrink-0 gap-1">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="min-w-6 rounded-sm border bg-surface-2 px-1.5 py-0.5 text-center font-mono text-xs"
                        >
                          {k}
                        </kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
