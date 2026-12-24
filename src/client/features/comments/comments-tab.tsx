import { generateHTML, type JSONContent } from "@tiptap/react";
import { useQuery } from "@tanstack/react-query";
import { MessageSquare, Pencil, Trash2 } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import type { CommentDto, TicketDetail } from "@shared/schemas";
import { findTicketKeys, linkTicketKeys, TICKET_LINK_CLASS } from "@shared/ticket-keys";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/user-avatar";
import { Lightbox } from "@/features/attachments/lightbox";
import { isAdmin, useMe } from "@/features/auth/me";
import { useOpenTicketKey, useProjectKeys } from "@/features/ticket/ticket-links";
import { formatDateTime, formatRelative } from "@/features/ticket/ticket-utils";
import { cn } from "@/lib/utils";
import { CommentEditor } from "./comment-editor";
import { savedCommentExtensions } from "./comment-extensions";
import {
  commentsQuery,
  isPendingComment,
  useAddComment,
  useDeleteComment,
  useEditComment,
} from "./queries";

/** Comments tab: oldest first, newest at the bottom, the composer below the list. */
export function CommentsTab({ ticket }: { ticket: TicketDetail }) {
  const { user: me } = useMe();
  const comments = useQuery(commentsQuery(ticket.id));
  const add = useAddComment(ticket, me);
  const target = { ticketId: ticket.id, ticketKey: ticket.key, projectId: ticket.projectId };
  const draftKey = `ticket-desk.comment-draft:${me.id}:${ticket.id}`;

  // Scroll a comment you just posted into view.
  const endRef = useRef<HTMLDivElement>(null);
  const count = comments.data?.length ?? 0;
  const lastCount = useRef(count);
  useEffect(() => {
    if (count > lastCount.current) endRef.current?.scrollIntoView({ block: "nearest" });
    lastCount.current = count;
  }, [count]);

  return (
    <div className="flex flex-col gap-4">
      {comments.isPending ? (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading comments">
          {[0, 1].map((i) => (
            <div key={i} className="flex gap-3">
              <Skeleton className="size-7 rounded-full" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-10 w-full" />
              </div>
            </div>
          ))}
        </div>
      ) : comments.isError ? (
        <ErrorState
          title="Couldn't load comments"
          error={comments.error}
          onRetry={() => void comments.refetch()}
        />
      ) : comments.data.length === 0 ? (
        <div className="flex items-center gap-2 py-2 text-muted-foreground">
          <MessageSquare className="size-4" aria-hidden />
          <p>No comments yet. Start the conversation.</p>
        </div>
      ) : (
        <ol className="flex flex-col gap-4" aria-label="Comments">
          {comments.data.map((c) => (
            <li key={c.id}>
              <CommentItem comment={c} ticket={ticket} />
            </li>
          ))}
        </ol>
      )}
      <div ref={endRef} />
      <CommentEditor
        key={draftKey}
        target={target}
        draftKey={draftKey}
        submitLabel="Comment"
        onSubmit={(bodyJson) => {
          add.mutate({ bodyJson, tempId: `pending:${crypto.randomUUID()}` });
          return true;
        }}
      />
    </div>
  );
}

/** CommentItem: avatar, name, relative time, "edited", body, hover actions for own comments. */
function CommentItem({ comment, ticket }: { comment: CommentDto; ticket: TicketDetail }) {
  const { user: me, role } = useMe();
  const edit = useEditComment(ticket);
  const remove = useDeleteComment(ticket);
  const [editing, setEditing] = useState(false);
  const pending = isPendingComment(comment.id);
  const mine = comment.author.id === me.id;
  const canDelete = mine || isAdmin(role);

  return (
    <article
      className={cn("group flex gap-3", pending && "opacity-60")}
      aria-label={`Comment by ${comment.author.name}`}
    >
      <UserAvatar user={comment.author} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-h-6 items-center gap-2">
          <span className="truncate font-medium">{comment.author.name}</span>
          <time
            dateTime={new Date(comment.createdAt).toISOString()}
            title={formatDateTime(comment.createdAt)}
            className="shrink-0 text-xs text-muted-foreground"
          >
            {pending ? "Sending…" : formatRelative(comment.createdAt)}
          </time>
          {comment.editedAt !== null ? (
            <span
              className="shrink-0 text-xs text-muted-foreground"
              title={`Edited ${formatDateTime(comment.editedAt)}`}
            >
              (edited)
            </span>
          ) : null}
          {!pending && !editing && (mine || canDelete) ? (
            <span className="ml-auto flex shrink-0 gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
              {mine ? (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Edit comment"
                  title="Edit"
                  onClick={() => {
                    setEditing(true);
                  }}
                >
                  <Pencil aria-hidden />
                </Button>
              ) : null}
              {canDelete ? (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Delete comment"
                  title="Delete"
                  onClick={() => {
                    if (window.confirm("Delete this comment?")) remove.mutate(comment);
                  }}
                >
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
            </span>
          ) : null}
        </div>
        {editing ? (
          <CommentEditor
            target={{ ticketId: ticket.id, ticketKey: ticket.key, projectId: ticket.projectId }}
            commentId={comment.id}
            initial={comment.bodyJson}
            submitLabel="Save"
            autoFocus
            onCancel={() => {
              setEditing(false);
            }}
            onSubmit={(bodyJson) => {
              if (JSON.stringify(bodyJson) !== JSON.stringify(comment.bodyJson)) {
                edit.mutate({ comment, bodyJson });
              }
              setEditing(false);
              return false;
            }}
          />
        ) : (
          <CommentBody bodyJson={comment.bodyJson} />
        )}
      </div>
    </article>
  );
}

/**
 * Saved comment as HTML. ProseMirror builds it from the document (text is escaped, links are
 * checked by the Link extension, and the server only accepts images of our own attachments).
 */
const CommentBody = memo(function CommentBody({ bodyJson }: { bodyJson: unknown }) {
  const projectKeys = useProjectKeys();
  const openTicketKey = useOpenTicketKey();
  const [images, setImages] = useState<ComponentProps<typeof Lightbox>["items"]>([]);
  const [viewing, setViewing] = useState<number | null>(null);
  const html = useMemo(() => {
    try {
      // Ticket keys (WEB-42) become links when shown; the saved comment is not changed.
      // Keep the HTML object stable so opening the viewer doesn't replace its focus target.
      return {
        __html: generateHTML(
          linkTicketKeys(bodyJson, projectKeys) as JSONContent,
          savedCommentExtensions,
        ),
      };
    } catch {
      return null;
    }
  }, [bodyJson, projectKeys]);
  if (html === null) {
    return <p className="text-muted-foreground italic">This comment can't be shown.</p>;
  }

  /** Opens the lightbox on an inline image, with ← → through the comment's other images. */
  const openImage = (body: HTMLElement, target: EventTarget) => {
    if (!(target instanceof HTMLImageElement)) return false;
    const all = Array.from(body.querySelectorAll("img"));
    setImages(
      all.map((img, i) => ({
        id: String(i),
        url: img.getAttribute("src") ?? "",
        fileName: img.alt || "Image",
        // The editor only puts images inline, so any image type picks the right viewer.
        contentType: "image/png",
      })),
    );
    setViewing(all.indexOf(target));
    return true;
  };

  return (
    <>
      <div
        className="tiptap-content break-words"
        // A plain click opens an image in the lightbox and a ticket key link in the app;
        // modified clicks keep the browser's own behaviour (new tab, etc.).
        onClick={(e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          if (openImage(e.currentTarget, e.target)) return;
          const link =
            e.target instanceof Element
              ? e.target.closest<HTMLAnchorElement>(`a.${TICKET_LINK_CLASS}`)
              : null;
          const text = link?.textContent;
          if (!text || findTicketKeys(text, projectKeys)[0]?.key !== text) return;
          e.preventDefault();
          openTicketKey(text);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          if (openImage(e.currentTarget, e.target)) e.preventDefault();
        }}
        // Safe: generated by ProseMirror's serializer from the document, never raw user HTML.
        dangerouslySetInnerHTML={html}
      />
      <Lightbox items={images} index={viewing} onIndexChange={setViewing} />
    </>
  );
});
