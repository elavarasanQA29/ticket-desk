import {
  queryOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { toast } from "sonner";
import {
  moveTicketResponseSchema,
  ticketCardSchema,
  ticketDetailSchema,
  type BoardResponse,
  type TicketCard,
  type TicketDetail,
  type TicketStatus,
  type UpdateTicketBody,
} from "@shared/schemas";
import { okResponseSchema } from "@shared/api";
import { markJustDone } from "@/features/board/just-done";
import { isPendingCard, mapColumns } from "@/features/board/queries";
import { apiDelete, apiGet, apiPatch, apiPost, ApiRequestError } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export const ticketQuery = (key: string) =>
  queryOptions({
    queryKey: queryKeys.ticket(key),
    queryFn: ({ signal }) =>
      apiGet(`/api/tickets/${encodeURIComponent(key)}`, ticketDetailSchema, { signal }),
  });

/** The card-level fields of a ticket (zod drops the detail-only fields). */
export const toCard = (detail: TicketDetail): TicketCard => ticketCardSchema.parse(detail);
const cardPatchSchema = ticketCardSchema.partial();

function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong.";
}

// ---------- Cache helpers ----------
// Every board query of the project (all filter combinations) is patched in place, so the card
// changes the moment a field changes, with no refetch.

type Snapshot = [QueryKey, unknown][];

function snapshot(qc: QueryClient, keys: QueryKey[]): Snapshot {
  return keys.flatMap((queryKey) => qc.getQueriesData({ queryKey }));
}

function restore(qc: QueryClient, snap: Snapshot) {
  for (const [key, data] of snap) qc.setQueryData(key, data);
}

export function patchBoards(
  qc: QueryClient,
  projectId: string,
  fn: (board: BoardResponse) => BoardResponse,
) {
  qc.setQueriesData<BoardResponse>({ queryKey: queryKeys.boards(projectId) }, (old) =>
    old ? fn(old) : old,
  );
}

export const patchCardIn =
  (match: (card: TicketCard) => boolean, patch: (card: TicketCard) => TicketCard) =>
  (board: BoardResponse) =>
    mapColumns(board, (cards) => cards.map((c) => (match(c) ? patch(c) : c)));

const removeCardFrom = (id: string) => (board: BoardResponse) =>
  mapColumns(board, (cards) => cards.filter((c) => c.id !== id));

export function patchDetail(
  qc: QueryClient,
  key: string,
  fn: (detail: TicketDetail) => TicketDetail,
) {
  qc.setQueryData<TicketDetail>(queryKeys.ticket(key), (old) => (old ? fn(old) : old));
}

/** Keeps the parent's "done/total" (on its card and in its panel) in step with a subtask change. */
function patchParentCounts(
  qc: QueryClient,
  projectId: string,
  parentKey: string,
  delta: { done: number; total: number },
) {
  const bump = (s: TicketCard["subtasks"]) => ({
    done: Math.max(0, s.done + delta.done),
    total: Math.max(0, s.total + delta.total),
  });
  patchBoards(
    qc,
    projectId,
    patchCardIn(
      (c) => c.key === parentKey,
      (c) => ({ ...c, subtasks: bump(c.subtasks) }),
    ),
  );
  patchDetail(qc, parentKey, (d) => ({ ...d, subtasks: bump(d.subtasks) }));
}

// ---------- Field edits ----------

/** Someone else changed the title/description after this editor started (409 EDIT_CONFLICT). */
export const isEditConflict = (err: unknown): err is ApiRequestError =>
  err instanceof ApiRequestError && err.code === "EDIT_CONFLICT";

type UpdateVars = {
  body: UpdateTicketBody;
  /** How the ticket should look right away (applied to the panel and the board card). */
  optimistic: Partial<TicketDetail>;
};

/** PATCH a ticket: optimistic in the panel and on the board, rolled back with a Retry toast. */
export function useUpdateTicket(
  ticket: Pick<TicketCard, "id" | "key" | "projectId" | "parentKey">,
) {
  const qc = useQueryClient();
  const mutationKey = queryKeys.ticketSave(ticket.id);
  const detailKey = queryKeys.ticket(ticket.key);

  const mutation = useMutation({
    mutationKey,
    mutationFn: ({ body }: UpdateVars) =>
      apiPatch(`/api/tickets/${ticket.id}`, ticketDetailSchema, body),
    onMutate: async ({ optimistic }) => {
      const keys = [detailKey, queryKeys.boards(ticket.projectId)];
      if (ticket.parentKey) keys.push(queryKeys.ticket(ticket.parentKey));
      await Promise.all(keys.map((queryKey) => qc.cancelQueries({ queryKey })));
      const snap = snapshot(qc, keys);

      const cardPatch = cardPatchSchema.parse(optimistic);
      patchDetail(qc, ticket.key, (d) => ({ ...d, ...optimistic }));
      patchBoards(
        qc,
        ticket.projectId,
        patchCardIn(
          (c) => c.id === ticket.id,
          (c) => ({ ...c, ...cardPatch }),
        ),
      );
      if (ticket.parentKey) {
        patchDetail(qc, ticket.parentKey, (d) => ({
          ...d,
          subtaskList: d.subtaskList.map((s) => (s.id === ticket.id ? { ...s, ...cardPatch } : s)),
        }));
      }
      return { snap };
    },
    onSuccess: (detail) => {
      if (detail.parentKey !== ticket.parentKey) {
        // Becoming (or no longer being) a subtask moves the card on/off the board and changes
        // two parents' counts: rare enough to simply reload those.
        void qc.invalidateQueries({ queryKey: queryKeys.boards(ticket.projectId) });
        for (const key of [ticket.parentKey, detail.parentKey]) {
          if (key) void qc.invalidateQueries({ queryKey: queryKeys.ticket(key) });
        }
      }
      // Only the last save in flight writes the server's copy back; an earlier response would
      // undo a newer optimistic change.
      if (qc.isMutating({ mutationKey }) > 1) return;
      qc.setQueryData(detailKey, detail);
      const card = toCard(detail);
      patchBoards(
        qc,
        ticket.projectId,
        patchCardIn(
          (c) => c.id === ticket.id,
          () => card,
        ),
      );
    },
    onSettled: (_data, _error, { body }) => {
      void qc.invalidateQueries({ queryKey: queryKeys.activity(ticket.id) });
      if (body.claimUnassigned) void qc.invalidateQueries({ queryKey: detailKey });
    },
    onError: (err, vars, context) => {
      if (context) restore(qc, context.snap);
      void qc.invalidateQueries({ queryKey: detailKey });
      // The panel shows its own message (with Keep mine) for edit conflicts.
      if (isEditConflict(err)) return;
      toast.error(`Couldn't save. ${errorMessage(err)}`, {
        action: {
          label: "Retry",
          onClick: () => {
            mutation.mutate(vars);
          },
        },
      });
    },
  });
  return mutation;
}

// ---------- Status ----------

type StatusTarget = Pick<TicketCard, "id" | "key" | "projectId" | "status" | "parentKey">;

/**
 * Status change from the panel (or a subtask checkbox in it): POST /move with no neighbours, so the
 * server puts the card at the bottom of the target column.
 */
export function useSetStatus(panelTicketId: string) {
  const qc = useQueryClient();

  const mutation = useMutation({
    // Counts toward the open panel's "Saving… / Saved ✓" hint.
    mutationKey: queryKeys.ticketSave(panelTicketId),
    mutationFn: ({ ticket, status }: { ticket: StatusTarget; status: TicketStatus }) =>
      apiPost(`/api/tickets/${ticket.id}/move`, moveTicketResponseSchema, {
        status,
        beforeRank: null,
        afterRank: null,
      }),
    onMutate: async ({ ticket, status }) => {
      const keys = [queryKeys.ticket(ticket.key), queryKeys.boards(ticket.projectId)];
      if (ticket.parentKey) keys.push(queryKeys.ticket(ticket.parentKey));
      await Promise.all(keys.map((queryKey) => qc.cancelQueries({ queryKey })));
      const snap = snapshot(qc, keys);
      const back = neighboursIn(qc, ticket.projectId, ticket.id);

      const completedAt = status === "done" ? Date.now() : null;
      if (status === "done") markJustDone(ticket.id);
      patchDetail(qc, ticket.key, (d) => ({ ...d, status, completedAt }));
      // Move the card to the bottom of its new column.
      patchBoards(qc, ticket.projectId, (board) => {
        const card = Object.values(board.columns)
          .flat()
          .find((c) => c.id === ticket.id);
        if (!card) return board;
        return mapColumns(board, (cards, s) => {
          const rest = cards.filter((c) => c.id !== ticket.id);
          return s === status ? [...rest, { ...card, status, completedAt }] : rest;
        });
      });
      if (ticket.parentKey) {
        const wasDone = ticket.status === "done";
        const isDone = status === "done";
        if (wasDone !== isDone) {
          patchParentCounts(qc, ticket.projectId, ticket.parentKey, {
            done: isDone ? 1 : -1,
            total: 0,
          });
        }
        patchDetail(qc, ticket.parentKey, (d) => ({
          ...d,
          subtaskList: d.subtaskList.map((s) =>
            s.id === ticket.id ? { ...s, status, completedAt } : s,
          ),
        }));
      }
      return { snap, back };
    },
    onSuccess: (res, { ticket, status }, context) => {
      void qc.invalidateQueries({ queryKey: queryKeys.activity(ticket.id) });
      if (status === "done" && ticket.status !== "done") {
        toastMovedToDone(qc, ticket, ticket.status, context.back);
      }
      const ranks = new Map((res.rebalanced ?? []).map((r) => [r.id, r.rank]));
      ranks.set(res.id, res.rank);
      patchBoards(
        qc,
        ticket.projectId,
        patchCardIn(
          (c) => ranks.has(c.id),
          (c) => ({ ...c, rank: ranks.get(c.id) ?? c.rank }),
        ),
      );
    },
    onError: (err, vars, context) => {
      if (context) restore(qc, context.snap);
      toast.error(`Couldn't save. ${errorMessage(err)}`, {
        action: {
          label: "Retry",
          onClick: () => {
            mutation.mutate(vars);
          },
        },
      });
    },
  });
  return mutation;
}

// ---------- Subtasks ----------

/** Add a subtask inline: the row shows right away and the parent's count goes up. */
export function useCreateSubtask(parent: TicketDetail) {
  const qc = useQueryClient();

  const mutation = useMutation({
    mutationKey: queryKeys.ticketSave(parent.id),
    mutationFn: ({ title }: { title: string; tempId: string }) =>
      apiPost(`/api/projects/${parent.projectId}/tickets`, ticketDetailSchema, {
        title,
        type: "subtask",
        parentId: parent.id,
      }),
    onMutate: async ({ title, tempId }) => {
      await qc.cancelQueries({ queryKey: queryKeys.ticket(parent.key) });
      const now = Date.now();
      const pending: TicketCard = {
        id: tempId,
        key: "",
        number: 0,
        projectId: parent.projectId,
        type: "subtask",
        title,
        status: "todo",
        priority: "medium",
        assignee: null,
        labels: [],
        dueDate: null,
        rank: "",
        commentCount: 0,
        attachmentCount: 0,
        subtasks: { done: 0, total: 0 },
        parentKey: parent.key,
        updatedAt: now,
        completedAt: null,
      };
      patchDetail(qc, parent.key, (d) => ({ ...d, subtaskList: [...d.subtaskList, pending] }));
      patchParentCounts(qc, parent.projectId, parent.key, { done: 0, total: 1 });
    },
    onSuccess: (detail, { tempId }) => {
      const card = toCard(detail);
      patchDetail(qc, parent.key, (d) => ({
        ...d,
        subtaskList: d.subtaskList.map((s) => (s.id === tempId ? card : s)),
      }));
    },
    onError: (err, vars) => {
      patchDetail(qc, parent.key, (d) => ({
        ...d,
        subtaskList: d.subtaskList.filter((s) => s.id !== vars.tempId),
      }));
      patchParentCounts(qc, parent.projectId, parent.key, { done: 0, total: -1 });
      toast.error(`Couldn't add “${vars.title}”. ${errorMessage(err)}`, {
        action: {
          label: "Retry",
          onClick: () => {
            mutation.mutate({ ...vars, tempId: `pending:${crypto.randomUUID()}` });
          },
        },
      });
    },
  });
  return mutation;
}

// ---------- Move to Done + Undo ----------

const UNDO_MS = 5000;

type Neighbours = { beforeRank: string | null; afterRank: string | null };

/** Ranks of the cards just above and below a ticket in its board column (null at the ends). */
export function neighboursIn(qc: QueryClient, projectId: string, ticketId: string): Neighbours {
  for (const [, board] of qc.getQueriesData<BoardResponse>({
    queryKey: queryKeys.boards(projectId),
  })) {
    for (const cards of Object.values(board?.columns ?? {})) {
      const saved = cards.filter((c) => !isPendingCard(c.id));
      const i = saved.findIndex((c) => c.id === ticketId);
      if (i >= 0) {
        return { beforeRank: saved[i - 1]?.rank ?? null, afterRank: saved[i + 1]?.rank ?? null };
      }
    }
  }
  return { beforeRank: null, afterRank: null };
}

/** Toast after a move to Done; Undo puts the ticket back in its old column and spot. */
export function toastMovedToDone(
  qc: QueryClient,
  ticket: StatusTarget,
  from: TicketStatus,
  back: Neighbours,
) {
  toast(`Moved ${ticket.key} to Done`, {
    duration: UNDO_MS,
    action: {
      label: "Undo",
      onClick: () => {
        void undoMoveToDone(qc, ticket, from, back);
      },
    },
  });
}

/** A plain function, not a hook: the board or panel may have unmounted by the time of Undo. */
async function undoMoveToDone(
  qc: QueryClient,
  ticket: StatusTarget,
  from: TicketStatus,
  back: Neighbours,
) {
  const move = (ranks: Neighbours) =>
    apiPost(`/api/tickets/${ticket.id}/move`, moveTicketResponseSchema, { status: from, ...ranks });
  try {
    // The old neighbours may have moved in the meantime; then fall back to the column's end.
    await move(back).catch(() => move({ beforeRank: null, afterRank: null }));
  } catch (err) {
    toast.error(`Couldn't undo. ${errorMessage(err)}`);
  }
  const keys: QueryKey[] = [
    queryKeys.boards(ticket.projectId),
    queryKeys.ticket(ticket.key),
    queryKeys.activity(ticket.id),
    queryKeys.myWork,
  ];
  if (ticket.parentKey) keys.push(queryKeys.ticket(ticket.parentKey));
  for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
}

// ---------- Delete + Undo ----------

/** Insert a card into its column, keeping the column sorted by rank. */
function insertByRank(board: BoardResponse, card: TicketCard): BoardResponse {
  return mapColumns(board, (cards, s) => {
    if (s !== card.status || cards.some((c) => c.id === card.id)) return cards;
    const i = cards.findIndex((c) => c.rank > card.rank);
    return i < 0 ? [...cards, card] : [...cards.slice(0, i), card, ...cards.slice(i)];
  });
}

/**
 * Undo from the toast. A plain function, not a hook: the panel that deleted the ticket has
 * closed (unmounted) by the time someone clicks Undo.
 */
async function restoreDeleted(qc: QueryClient, ticket: TicketCard) {
  try {
    const detail = await apiPost(`/api/tickets/${ticket.id}/restore`, ticketDetailSchema);
    qc.setQueryData(queryKeys.ticket(detail.key), detail);
    if (ticket.parentKey) {
      patchParentCounts(qc, ticket.projectId, ticket.parentKey, {
        done: ticket.status === "done" ? 1 : 0,
        total: 1,
      });
      void qc.invalidateQueries({ queryKey: queryKeys.ticket(ticket.parentKey) });
    } else {
      const card = toCard(detail);
      patchBoards(qc, ticket.projectId, (board) => insertByRank(board, card));
    }
    toast.success(`Restored ${detail.key}`);
  } catch (err) {
    toast.error(`Couldn't restore. ${errorMessage(err)}`);
  }
}

/** Soft delete with a 5-second Undo toast. The card leaves the board right away. */
export function useDeleteTicket() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (ticket: TicketCard) => apiDelete(`/api/tickets/${ticket.id}`, okResponseSchema),
    onMutate: async (ticket) => {
      const keys: QueryKey[] = [queryKeys.boards(ticket.projectId)];
      if (ticket.parentKey) keys.push(queryKeys.ticket(ticket.parentKey));
      await Promise.all(keys.map((queryKey) => qc.cancelQueries({ queryKey })));
      const snap = snapshot(qc, keys);
      patchBoards(qc, ticket.projectId, removeCardFrom(ticket.id));
      if (ticket.parentKey) {
        patchDetail(qc, ticket.parentKey, (d) => ({
          ...d,
          subtaskList: d.subtaskList.filter((s) => s.id !== ticket.id),
        }));
        patchParentCounts(qc, ticket.projectId, ticket.parentKey, {
          done: ticket.status === "done" ? -1 : 0,
          total: -1,
        });
      }
      return { snap };
    },
    onSuccess: (_res, ticket) => {
      qc.removeQueries({ queryKey: queryKeys.ticket(ticket.key) });
      toast(`Deleted ${ticket.key}`, {
        duration: UNDO_MS,
        action: {
          label: "Undo",
          onClick: () => {
            void restoreDeleted(qc, ticket);
          },
        },
      });
    },
    onError: (err, _ticket, context) => {
      if (context) restore(qc, context.snap);
      toast.error(`Couldn't delete. ${errorMessage(err)}`);
    },
  });
}
