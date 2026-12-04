import type { BoardFilters } from "@/features/board/queries";

/** Central TanStack Query keys. Add new keys here so invalidation stays consistent. */
export const queryKeys = {
  health: ["health"] as const,
  me: ["me"] as const,
  members: ["members"] as const,
  invitations: ["invitations"] as const,
  invitePreview: (id: string) => ["invite-preview", id] as const,
  /** Prefix of both project lists (active + archived). */
  projects: ["projects"] as const,
  archivedProjects: ["projects", "archived"] as const,
  labels: (projectId: string) => ["labels", projectId] as const,
  /** Every board query of a project (all filter combinations). */
  boards: (projectId: string) => ["board", projectId] as const,
  board: (projectId: string, filters: BoardFilters) => ["board", projectId, filters] as const,
  /** Every Archive page query of a project (all searches). */
  archives: (projectId: string) => ["archive", projectId] as const,
  archive: (projectId: string, q: string) => ["archive", projectId, q] as const,
  /** Ticket detail, by key (keys are case-insensitive, so always upper-cased). */
  ticket: (key: string) => ["ticket", key.toUpperCase()] as const,
  /** Mutation key shared by every save of one ticket (drives the "Saving… / Saved ✓" hint). */
  ticketSave: (ticketId: string) => ["ticket-save", ticketId] as const,
  comments: (ticketId: string) => ["comments", ticketId] as const,
  activity: (ticketId: string) => ["activity", ticketId] as const,
  /** Prefix of both notification queries (bell + full page). */
  notifications: ["notifications"] as const,
  notificationsLatest: ["notifications", "latest"] as const,
  notificationsAll: ["notifications", "all"] as const,
  myWork: ["my-work"] as const,
  dashboards: ["dashboard"] as const,
  dashboard: (start: number, end: number) => ["dashboard", start, end] as const,
  dashboardTickets: (view: "all" | "urgent", page: number) =>
    ["dashboard", "tickets", view, page] as const,
  /** Prefix of both API key lists (yours in Profile, everyone's in Settings). */
  apiKeys: ["api-keys"] as const,
  apiKeysMine: ["api-keys", "mine"] as const,
  apiKeysAll: ["api-keys", "all"] as const,
  /** Command palette ticket search. */
  search: (q: string) => ["search", q] as const,
  /** Duplicate warning in the New ticket modal. */
  similarTickets: (projectId: string, q: string) => ["similar-tickets", projectId, q] as const,
};
