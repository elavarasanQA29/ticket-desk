import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  commentSchema,
  commentsResponseSchema,
  type CommentDto,
  type CommentsResponse,
  type TicketDetail,
  type TiptapDoc,
  type UserLite,
} from "@shared/schemas";
import { okResponseSchema } from "@shared/api";
import { patchBoards, patchCardIn, patchDetail } from "@/features/ticket/queries";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export const commentsQuery = (ticketId: string) =>
  queryOptions({
    queryKey: queryKeys.comments(ticketId),
    queryFn: ({ signal }) =>
      apiGet(`/api/tickets/${ticketId}/comments`, commentsResponseSchema, { signal }),
    select: (data) => data.comments,
  });

/** Comments posted but not confirmed by the server yet. */
export const isPendingComment = (id: string) => id.startsWith("pending:");

type Ticket = Pick<TicketDetail, "id" | "key" | "projectId">;

function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong.";
}

function patchComments(
  qc: QueryClient,
  ticketId: string,
  fn: (comments: CommentDto[]) => CommentDto[],
) {
  qc.setQueryData<CommentsResponse>(queryKeys.comments(ticketId), (old) =>
    old ? { comments: fn(old.comments) } : old,
  );
}

/** The speech-bubble count on the card and in the panel. */
function bumpCount(qc: QueryClient, ticket: Ticket, delta: number) {
  patchDetail(qc, ticket.key, (d) => ({
    ...d,
    commentCount: Math.max(0, d.commentCount + delta),
  }));
  patchBoards(
    qc,
    ticket.projectId,
    patchCardIn(
      (c) => c.id === ticket.id,
      (c) => ({ ...c, commentCount: Math.max(0, c.commentCount + delta) }),
    ),
  );
}

const refreshHistory = (qc: QueryClient, ticketId: string) =>
  qc.invalidateQueries({ queryKey: queryKeys.activity(ticketId) });

/** Post a comment: it shows at once (dimmed until saved) and the card count goes up. */
export function useAddComment(ticket: Ticket, me: UserLite) {
  const qc = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ bodyJson }: { bodyJson: TiptapDoc; tempId: string }) =>
      apiPost(`/api/tickets/${ticket.id}/comments`, commentSchema, { bodyJson }),
    onMutate: async ({ bodyJson, tempId }) => {
      await qc.cancelQueries({ queryKey: queryKeys.comments(ticket.id) });
      const pending: CommentDto = {
        id: tempId,
        ticketId: ticket.id,
        author: me,
        bodyJson,
        createdAt: Date.now(),
        editedAt: null,
      };
      patchComments(qc, ticket.id, (list) => [...list, pending]);
      bumpCount(qc, ticket, 1);
    },
    onSuccess: (comment, { tempId }) => {
      patchComments(qc, ticket.id, (list) => list.map((c) => (c.id === tempId ? comment : c)));
      void refreshHistory(qc, ticket.id);
    },
    onError: (err, vars) => {
      patchComments(qc, ticket.id, (list) => list.filter((c) => c.id !== vars.tempId));
      bumpCount(qc, ticket, -1);
      toast.error(`Couldn't post the comment. ${errorMessage(err)}`, {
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

/** Edit your own comment: the new text shows at once, rolled back if the save fails. */
export function useEditComment(ticket: Ticket) {
  const qc = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ comment, bodyJson }: { comment: CommentDto; bodyJson: TiptapDoc }) =>
      apiPatch(`/api/comments/${comment.id}`, commentSchema, { bodyJson }),
    onMutate: async ({ comment, bodyJson }) => {
      await qc.cancelQueries({ queryKey: queryKeys.comments(ticket.id) });
      patchComments(qc, ticket.id, (list) =>
        list.map((c) => (c.id === comment.id ? { ...c, bodyJson, editedAt: Date.now() } : c)),
      );
    },
    onSuccess: (saved) => {
      patchComments(qc, ticket.id, (list) => list.map((c) => (c.id === saved.id ? saved : c)));
    },
    onError: (err, vars) => {
      patchComments(qc, ticket.id, (list) =>
        list.map((c) => (c.id === vars.comment.id ? vars.comment : c)),
      );
      toast.error(`Couldn't save the comment. ${errorMessage(err)}`, {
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

/** Delete a comment (author or admin). It leaves the list at once. */
export function useDeleteComment(ticket: Ticket) {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (comment: CommentDto) => apiDelete(`/api/comments/${comment.id}`, okResponseSchema),
    onMutate: async (comment) => {
      await qc.cancelQueries({ queryKey: queryKeys.comments(ticket.id) });
      const before = qc.getQueryData<CommentsResponse>(queryKeys.comments(ticket.id));
      patchComments(qc, ticket.id, (list) => list.filter((c) => c.id !== comment.id));
      bumpCount(qc, ticket, -1);
      return { before };
    },
    onSuccess: () => {
      void refreshHistory(qc, ticket.id);
    },
    onError: (err, _comment, context) => {
      if (context?.before) qc.setQueryData(queryKeys.comments(ticket.id), context.before);
      bumpCount(qc, ticket, 1);
      toast.error(`Couldn't delete the comment. ${errorMessage(err)}`);
    },
  });
}
