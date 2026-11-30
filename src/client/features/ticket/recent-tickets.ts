import { z } from "zod";

/**
 * The last tickets this person opened, shown in the command palette before they type
 * Kept in this browser, per organization + user.
 */
const MAX_RECENT = 5;

const recentSchema = z.array(z.object({ key: z.string(), title: z.string() })).max(MAX_RECENT);
export type RecentTicket = z.infer<typeof recentSchema>[number];

export type RecentScope = { organizationId: string; userId: string };

const storageKey = (s: RecentScope) => `ticket-desk.recentTickets.${s.organizationId}.${s.userId}`;

export function readRecentTickets(scope: RecentScope): RecentTicket[] {
  try {
    const parsed = recentSchema.safeParse(
      JSON.parse(localStorage.getItem(storageKey(scope)) ?? "[]"),
    );
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function write(scope: RecentScope, list: RecentTicket[]) {
  try {
    localStorage.setItem(storageKey(scope), JSON.stringify(list));
  } catch {
    // Storage can be unavailable (private mode); the palette then shows no recent tickets.
  }
}

/** Puts the ticket first (and refreshes its title). */
export function rememberRecentTicket(scope: RecentScope, ticket: RecentTicket) {
  const rest = readRecentTickets(scope).filter((t) => t.key !== ticket.key);
  write(scope, [{ key: ticket.key, title: ticket.title }, ...rest].slice(0, MAX_RECENT));
}

/** Drops a ticket that no longer exists. */
export function forgetRecentTicket(scope: RecentScope, key: string) {
  const list = readRecentTickets(scope);
  if (list.some((t) => t.key === key))
    write(
      scope,
      list.filter((t) => t.key !== key),
    );
}
