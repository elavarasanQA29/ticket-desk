/** True when the key press is someone typing, not a shortcut. */
export function isTyping(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

/** True for a plain key press (no Ctrl/Cmd/Alt; Shift allowed only when `allowShift`). */
export function isPlainKey(
  e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean },
  allowShift = false,
) {
  return !e.metaKey && !e.ctrlKey && !e.altKey && (allowShift || !e.shiftKey);
}

/** A popover, menu or listbox is open on top of the page: let it have the keyboard. */
export function hasOpenLayer() {
  return (
    document.querySelector(
      '[data-radix-popper-content-wrapper], [role="menu"], [role="listbox"]',
    ) !== null
  );
}
