import { Check, ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type PickerOption = {
  value: string;
  label: string;
  /** Rendered instead of the plain label (icon + text, label chip…). */
  content?: ReactNode;
  /** Extra search words (e.g. an email). */
  keywords?: string[];
};

export type PickerGroup = { heading?: string; options: PickerOption[] };

/** Plain substring search on the visible words (item values are ids, which must not match). */
function matchKeywords(_value: string, search: string, keywords?: string[]) {
  const q = search.trim().toLowerCase();
  if (!q) return 1;
  return (keywords ?? []).some((k) => k.toLowerCase().includes(q)) ? 1 : 0;
}

/** One row of the property sidebar: label left, value right. */
export function PropertyRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-h-8 grid-cols-[88px_minmax(0,1fr)] items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The value button that opens a picker. Quiet until hovered, like the rest of the metadata. */
export function PropertyButton({
  label,
  valueText,
  children,
  disabled,
  ...props
}: React.ComponentProps<typeof Button> & { label: string; valueText: string }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-auto min-h-8 w-full justify-start px-2 py-1 font-normal disabled:opacity-100"
      aria-label={`${label}: ${valueText}`}
      disabled={disabled}
      {...props}
    >
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-left">
        {children}
      </span>
      {disabled ? null : <ChevronDown className="text-muted-foreground" aria-hidden />}
    </Button>
  );
}

/**
 * PropertyPicker — popover with search, keyboard navigation and the current value checked.
 * Single-select closes on pick; `multiple` stays open so several values can be toggled.
 */
export function PropertyPicker({
  label,
  valueText,
  trigger,
  groups,
  selected,
  onSelect,
  multiple = false,
  disabled = false,
  searchPlaceholder = "Search…",
  emptyText = "No matches.",
  footer,
  open: openProp,
  onOpenChange,
}: {
  label: string;
  valueText: string;
  trigger: ReactNode;
  groups: PickerGroup[];
  selected: string[];
  onSelect: (value: string) => void;
  multiple?: boolean;
  disabled?: boolean;
  searchPlaceholder?: string;
  emptyText?: ReactNode;
  footer?: ReactNode;
  /** Controlled open state (used by keyboard shortcuts); uncontrolled when omitted. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  const visibleGroups = groups.filter((g) => g.options.length > 0);

  return (
    // `modal` gives the popover its own scroll lock, so its list scrolls inside the panel.
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <PropertyButton label={label} valueText={valueText} disabled={disabled}>
          {trigger}
        </PropertyButton>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-(--radix-popover-content-available-height) w-64 flex-col p-0"
      >
        <Command label={label} filter={matchKeywords} className="h-auto min-h-0">
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList className="min-h-0">
            <CommandEmpty>{emptyText}</CommandEmpty>
            {visibleGroups.map((group, i) => (
              <div key={group.heading ?? i}>
                {i > 0 ? <CommandSeparator /> : null}
                <CommandGroup heading={group.heading}>
                  {group.options.map((option) => {
                    const checked = selected.includes(option.value);
                    return (
                      <CommandItem
                        key={option.value}
                        value={option.value}
                        keywords={[option.label, ...(option.keywords ?? [])]}
                        onSelect={() => {
                          onSelect(option.value);
                          if (!multiple) setOpen(false);
                        }}
                        aria-checked={checked}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2">
                          {option.content ?? <span className="truncate">{option.label}</span>}
                        </span>
                        <Check
                          className={cn("size-4", checked ? "opacity-100" : "opacity-0")}
                          aria-hidden
                        />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </div>
            ))}
          </CommandList>
          {footer}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
