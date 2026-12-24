import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  boardResponseSchema,
  labelsResponseSchema,
  membersResponseSchema,
  moveTicketResponseSchema,
  projectsResponseSchema,
  ticketCardSchema,
  ticketDetailSchema,
  type BoardResponse,
  type CreateTicketBody,
  type MoveTicketBody,
  type TicketCard,
  type TicketStatus,
} from "@shared/schemas";
import { useMe } from "@/features/auth/me";
import { apiGet, apiPost } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { neighboursIn, toastMovedToDone } from "@/features/ticket/queries";
import { filtersToParams, type BoardFilters } from "./filters";
import { markJustDone } from "./just-done";

export type { BoardFilters } from "./filters";

export const projectsQuery = queryOptions({
  queryKey: queryKeys.projects,
  queryFn: ({ signal }) => apiGet("/api/projects", projectsResponseSchema, { signal }),
  select: (data) => data.projects,
});

export const membersQuery = queryOptions({
  queryKey: queryKeys.members,
  queryFn: ({ signal }) => apiGet("/api/members", membersResponseSchema, { signal }),
});

export const labelsQuery = (projectId: string) =>
  queryOptions({
    queryKey: queryKeys.labels(projectId),
    queryFn: ({ signal }) =>
      apiGet(`/api/projects/${projectId}/labels`, labelsResponseSchema, { signal }),
    select: (data) => data.labels,
  });

export const boardQuery = (projectId: string, filters: BoardFilters) =>
  queryOptions({
    queryKey: queryKeys.board(projectId, filters),
    queryFn: ({ signal }) => {
      const qs = filtersToParams(filters).toString();
      return apiGet(`/api/projects/${projectId}/board${qs ? `?${qs}` : ""}`, boardResponseSchema, {
        signal,
      });
    },
  });

/** Cards created by QuickAdd that the server hasn't confirmed yet. */
export const isPendingCard = (id: string) => id.startsWith("pending:");

function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong.";
}

export function mapColumns(
  board: BoardResponse,
  fn: (cards: TicketCard[], status: TicketStatus) => TicketCard[],
): BoardResponse {
  const c = board.columns;
  return {
    ...board,
    columns: {
      todo: fn(c.todo, "todo"),
      in_progress: fn(c.in_progress, "in_progress"),
      in_review: fn(c.in_review, "in_review"),
      done: fn(c.done, "done"),
    },
  };
}

type MoveVars = {
  ticketId: string;
  body: MoveTicketBody;
  /** The board as it should look after the move (applied optimistically). */
  next: BoardResponse;
};

/** Drag-and-drop move: optimistic, rolled back with an error toast if the server says no. */
export function useMoveTicket(projectId: string, filters: BoardFilters) {
  const queryClient = useQueryClient();
  const key = queryKeys.board(projectId, filters);

  const mutation = useMutation({
    mutationFn: ({ ticketId, body }: MoveVars) =>
      apiPost(`/api/tickets/${ticketId}/move`, moveTicketResponseSchema, body),
    onMutate: async ({ ticketId, body, next }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.boards(projectId) });
      const previous = queryClient.getQueryData<BoardResponse>(key);
      const card = previous
        ? Object.values(previous.columns)
            .flat()
            .find((c) => c.id === ticketId)
        : undefined;
      const back = neighboursIn(queryClient, projectId, ticketId);
      if (body.status === "done" && card?.status !== "done") markJustDone(ticketId);
      queryClient.setQueryData(key, next);
      return { previous, card, back };
    },
    onSuccess: (res, { body }, { card, back }) => {
      if (card && body.status === "done" && card.status !== "done") {
        toastMovedToDone(queryClient, card, card.status, back);
      }
      // The server picked the final rank (and maybe re-numbered the whole column).
      const ranks = new Map((res.rebalanced ?? []).map((r) => [r.id, r.rank]));
      ranks.set(res.id, res.rank);
      queryClient.setQueryData<BoardResponse>(key, (old) =>
        old
          ? mapColumns(old, (cards) =>
              cards.map((t) => {
                const rank = ranks.get(t.id);
                return rank === undefined ? t : { ...t, rank };
              }),
            )
          : old,
      );
    },
    onError: (err, vars, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards(projectId) });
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

/** QuickAdd: the card shows at the bottom of the column right away, then turns into the real one. */
export function useQuickAddTicket(projectId: string, filters: BoardFilters) {
  const queryClient = useQueryClient();
  const key = queryKeys.board(projectId, filters);
  const { defaultTicketType } = useMe();

  const mutation = useMutation({
    mutationFn: ({ body }: { body: CreateTicketBody & { status: TicketStatus }; tempId: string }) =>
      apiPost(`/api/projects/${projectId}/tickets`, ticketDetailSchema, body),
    onMutate: async ({ body, tempId }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.boards(projectId) });
      const now = Date.now();
      const pending: TicketCard = {
        id: tempId,
        key: "",
        number: 0,
        projectId,
        type: body.type ?? defaultTicketType,
        title: body.title,
        status: body.status,
        priority: "medium",
        assignee: null,
        labels: [],
        dueDate: null,
        rank: "",
        commentCount: 0,
        attachmentCount: 0,
        subtasks: { done: 0, total: 0 },
        parentKey: null,
        updatedAt: now,
        completedAt: body.status === "done" ? now : null,
      };
      queryClient.setQueryData<BoardResponse>(key, (old) =>
        old
          ? mapColumns(old, (cards, status) =>
              status === body.status ? [...cards, pending] : cards,
            )
          : old,
      );
    },
    onSuccess: (detail, { tempId }) => {
      const card = ticketCardSchema.parse(detail);
      queryClient.setQueryData<BoardResponse>(key, (old) =>
        old ? mapColumns(old, (cards) => cards.map((t) => (t.id === tempId ? card : t))) : old,
      );
    },
    onError: (err, vars) => {
      queryClient.setQueryData<BoardResponse>(key, (old) =>
        old ? mapColumns(old, (cards) => cards.filter((t) => t.id !== vars.tempId)) : old,
      );
      toast.error(`Couldn't create “${vars.body.title}”. ${errorMessage(err)}`, {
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

/** New ticket modal: waits for the server, then refreshes that project's board. */
export function useCreateTicket() {
  const { user } = useMe();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, body }: { projectId: string; body: CreateTicketBody }) =>
      apiPost(`/api/projects/${projectId}/tickets`, ticketDetailSchema, body),
    onSuccess: (detail, { projectId }) => {
      const card = ticketCardSchema.parse(detail);
      const prefix = queryKeys.boards(projectId);
      for (const [key] of queryClient.getQueriesData<BoardResponse>({ queryKey: prefix })) {
        const filters = key[2] as BoardFilters;
        const matchesPerson =
          filters.assignee.some((id) => (id === "me" ? user.id : id) === card.assignee?.id) ||
          (filters.relatedToMe &&
            [card.assignee?.id, detail.reporter.id, detail.assignedBy?.id].includes(user.id));
        if (
          (!filters.subtasks && card.type === "subtask") ||
          (filters.type.length && !filters.type.includes(card.type)) ||
          (filters.priority.length && !filters.priority.includes(card.priority)) ||
          (filters.label.length &&
            !card.labels.some((label) => filters.label.includes(label.id))) ||
          ((filters.assignee.length > 0 || filters.relatedToMe) && !matchesPerson) ||
          (filters.q &&
            !card.title.toLowerCase().includes(filters.q.toLowerCase()) &&
            card.key.toLowerCase() !== filters.q.toLowerCase())
        )
          continue;

        queryClient.setQueryData<BoardResponse>(key, (old) => {
          if (!old) return old;
          const cards = old.columns[card.status];
          if (cards.some((existing) => existing.id === card.id)) return old;
          const index = cards.findIndex((existing) => existing.rank > card.rank);
          const next = cards.slice();
          next.splice(index < 0 ? next.length : index, 0, card);
          return { ...old, columns: { ...old.columns, [card.status]: next } };
        });
      }
      void queryClient.invalidateQueries({ queryKey: prefix });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboards });
    },
  });
}
