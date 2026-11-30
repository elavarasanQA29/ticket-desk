import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { okResponseSchema } from "@shared/api";
import type { AttachmentDto, TicketDetail } from "@shared/schemas";
import { patchBoards, patchCardIn, patchDetail } from "@/features/ticket/queries";
import { apiDelete } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

/** Soft delete. The file leaves the grid and the card count drops right away; rolled back on error. */
export function useDeleteAttachment(ticket: Pick<TicketDetail, "id" | "key" | "projectId">) {
  const qc = useQueryClient();

  const bump = (delta: number) => {
    patchBoards(
      qc,
      ticket.projectId,
      patchCardIn(
        (c) => c.id === ticket.id,
        (c) => ({ ...c, attachmentCount: Math.max(0, c.attachmentCount + delta) }),
      ),
    );
  };

  return useMutation({
    mutationFn: (attachment: AttachmentDto) =>
      apiDelete(`/api/attachments/${attachment.id}`, okResponseSchema),
    onMutate: async (attachment) => {
      await qc.cancelQueries({ queryKey: queryKeys.ticket(ticket.key) });
      const previous = qc.getQueryData<TicketDetail>(queryKeys.ticket(ticket.key));
      patchDetail(qc, ticket.key, (d) => ({
        ...d,
        attachments: d.attachments.filter((a) => a.id !== attachment.id),
        attachmentCount: Math.max(0, d.attachmentCount - 1),
      }));
      bump(-1);
      return { previous };
    },
    onSuccess: (_res, attachment) => {
      void qc.invalidateQueries({ queryKey: queryKeys.activity(ticket.id) });
      toast(`Deleted ${attachment.fileName}`);
    },
    onError: (err, _attachment, context) => {
      if (context?.previous) qc.setQueryData(queryKeys.ticket(ticket.key), context.previous);
      bump(1);
      toast.error(`Couldn't delete. ${err.message}`);
    },
  });
}
