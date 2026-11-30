/**
 * Tickets the user just moved to Done, so their card can play the small check animation
 * Kept outside React because the card may remount in the Done column.
 * Reduced motion: the global rule in theme.css shortens the animation to nothing.
 */
const justDone = new Set<string>();

export function markJustDone(ticketId: string) {
  justDone.add(ticketId);
  setTimeout(() => {
    justDone.delete(ticketId);
  }, 1500);
}

export const isJustDone = (ticketId: string) => justDone.has(ticketId);
