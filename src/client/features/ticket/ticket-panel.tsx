import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileQuestion, Link2, MoreHorizontal, Trash2, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  TICKET_STATUSES,
  type BoardResponse,
  type Project,
  type TicketDetail,
  type TicketStatus,
  type TiptapDoc,
} from "@shared/schemas";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MENTION_LIST_ATTR } from "@/components/editor/mention";
import { AttachmentDropzone } from "@/features/attachments/attachment-dropzone";
import { AttachmentsSection } from "@/features/attachments/attachments-section";
import { uploadFiles } from "@/features/attachments/upload-queue";
import { useMe } from "@/features/auth/me";
import { CommentsTab } from "@/features/comments/comments-tab";
import { boardQuery, isPendingCard, type BoardFilters } from "@/features/board/queries";
import { TYPE_META } from "@/features/board/ticket-meta";
import { ApiRequestError } from "@/lib/api";
import { hasOpenLayer, isPlainKey, isTyping } from "@/lib/keyboard";
import { carryPanelMode, useSearch, withSearch } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { DescriptionEditor } from "./description-editor";
import { HistoryTab } from "./history-tab";
import { PropertySidebar } from "./property-sidebar";
import { forgetRecentTicket, rememberRecentTicket } from "./recent-tickets";
import {
  isEditConflict,
  ticketQuery,
  toCard,
  useDeleteTicket,
  useSetStatus,
  useUpdateTicket,
} from "./queries";
import { SaveIndicator } from "./save-indicator";
import { Subtasks } from "./subtasks";
import { TicketTitle } from "./ticket-title";
import { copyTicketLink, ticketPath } from "./ticket-utils";

/** Passed from the board route to `/p/:projectKey/t/:ticketKey`. */
export type TicketRouteContextValue = {
  project: Project;
  filters: BoardFilters;
  /** `panel` = slides in over the board (opened from it); `page` = direct load, full page. */
  mode: "panel" | "page";
};

export const TicketRouteContext = createContext<TicketRouteContextValue | null>(null);

function focusCard(ticketKey: string) {
  const card = document.querySelector<HTMLElement>(`[data-ticket-key="${CSS.escape(ticketKey)}"]`);
  card?.focus();
  card?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** `/p/:projectKey/t/:ticketKey` — the ticket detail panel. */
export function TicketRoute() {
  const { ticketKey } = useParams<{ ticketKey: string }>();
  const context = use(TicketRouteContext);
  if (!context) throw new Error("TicketRoute must be rendered inside the board route.");
  const { project, filters, mode } = context;
  const router = useRouter();
  const search = useSearch();
  const contentRef = useRef<HTMLDivElement>(null);
  const key = ticketKey.toUpperCase();

  const close = () => {
    router.push(withSearch(`/p/${project.key}`, search));
  };
  const goTo = (nextKey: string) => {
    carryPanelMode(ticketPath(nextKey));
    router.replace(withSearch(ticketPath(nextKey), search));
  };

  const view = (
    <TicketView
      ticketKey={key}
      project={project}
      filters={filters}
      mode={mode}
      onClose={close}
      onGoTo={goTo}
    />
  );

  if (mode === "page") return <PageFrame onClose={close}>{view}</PageFrame>;

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/20 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          ref={contentRef}
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l bg-surface shadow-drag outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-right-8 motion-reduce:animate-none md:w-[640px] lg:w-[720px]"
          onEscapeKeyDown={(e) => {
            // Esc inside the title, editor or an inline input belongs to that field first.
            const local = e.target instanceof Element ? e.target.closest("[data-esc-local]") : null;
            if (!local) return;
            e.preventDefault();
            if (local instanceof HTMLElement && local.isContentEditable)
              contentRef.current?.focus();
          }}
          onInteractOutside={(e) => {
            // Clicking a toast (Undo / Retry) or the @mention list must not close the panel.
            const target = e.target instanceof Element ? e.target : null;
            if (target?.closest(`[data-sonner-toaster], [${MENTION_LIST_ATTR}]`)) {
              e.preventDefault();
            }
          }}
          onCloseAutoFocus={(e) => {
            // Back to the card of the ticket on screen (after J/K that's not the one clicked).
            e.preventDefault();
            focusCard(key);
          }}
        >
          <DialogPrimitive.Title className="sr-only">Ticket {key}</DialogPrimitive.Title>
          {view}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Direct load: the ticket as a full page; Esc (or ×) goes to the board. */
function PageFrame({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || isTyping(e.target) || hasOpenLayer()) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      closeRef.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col border-x bg-surface">{children}</div>
  );
}

function TicketView({
  ticketKey,
  project,
  filters,
  mode,
  onClose,
  onGoTo,
}: {
  ticketKey: string;
  project: Project;
  filters: BoardFilters;
  mode: "panel" | "page";
  onClose: () => void;
  onGoTo: (key: string) => void;
}) {
  const { organization, user } = useMe();
  const ticket = useQuery(ticketQuery(ticketKey));
  // Cached already when the panel opens over the board; used for J/K, recent assignees, parents.
  const board = useQuery(boardQuery(project.id, filters));

  const openedKey = ticket.data?.key;
  const openedTitle = ticket.data?.title;
  useEffect(() => {
    const scope = { organizationId: organization.id, userId: user.id };
    if (ticket.error instanceof ApiRequestError && ticket.error.status === 404) {
      forgetRecentTicket(scope, ticketKey);
    } else if (openedKey && openedTitle !== undefined) {
      rememberRecentTicket(scope, { key: openedKey, title: openedTitle });
    }
  }, [organization.id, user.id, ticketKey, openedKey, openedTitle, ticket.error]);

  if (ticket.isPending) return <TicketSkeleton onClose={onClose} />;
  if (ticket.isError) {
    if (ticket.error instanceof ApiRequestError && ticket.error.status === 404) {
      return (
        <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
          <FileQuestion className="size-6 text-muted-foreground" aria-hidden />
          <h2 className="font-semibold">No ticket called {ticketKey}</h2>
          <p className="text-muted-foreground">It may have been deleted, or the link is wrong.</p>
          <Button variant="outline" size="sm" onClick={onClose}>
            Back to the board
          </Button>
        </div>
      );
    }
    return (
      <ErrorState
        title="Couldn't load the ticket"
        error={ticket.error}
        onRetry={() => void ticket.refetch()}
      />
    );
  }
  return (
    <TicketBody
      key={ticket.data.id}
      ticket={ticket.data}
      board={board.data}
      mode={mode}
      onClose={onClose}
      onGoTo={onGoTo}
    />
  );
}

function TicketBody({
  ticket,
  board,
  mode,
  onClose,
  onGoTo,
}: {
  ticket: TicketDetail;
  board: BoardResponse | undefined;
  mode: "panel" | "page";
  onClose: () => void;
  onGoTo: (key: string) => void;
}) {
  const { user: me } = useMe();
  const search = useSearch();
  const update = useUpdateTicket(ticket);
  const setStatus = useSetStatus(ticket.id);
  const remove = useDeleteTicket();
  const [waiting, setWaiting] = useState(false);
  const type = TYPE_META[ticket.type];
  const boardCards = board ? TICKET_STATUSES.flatMap((s) => board.columns[s]) : [];
  const qc = useQueryClient();
  // What the description editor started from: its content and the ticket version (edit conflict
  // check). It moves only when a conflict is resolved; `key` remounts the editor with their text.
  const [descriptionStart, setDescriptionStart] = useState({
    json: ticket.descriptionJson,
    base: ticket.updatedAt,
    key: 0,
  });
  const [descriptionConflict, setDescriptionConflict] = useState<string | null>(null);

  const saveTitle = (title: string, baseUpdatedAt?: number) => {
    update.mutate(
      { body: { title, baseUpdatedAt }, optimistic: { title } },
      {
        onError: (err) => {
          if (!isEditConflict(err)) return;
          toast.error(err.message, {
            description: `Your title “${title}” was not saved.`,
            action: {
              label: "Keep mine",
              onClick: () => {
                saveTitle(title);
              },
            },
          });
        },
      },
    );
  };

  const saveDescription = (doc: TiptapDoc | null, baseUpdatedAt?: number) => {
    update.mutate(
      { body: { descriptionJson: doc, baseUpdatedAt }, optimistic: { descriptionJson: doc } },
      {
        onSuccess: (detail) => {
          if (baseUpdatedAt !== undefined) return;
          // Kept mine: later saves are checked against this version.
          setDescriptionStart((s) => ({ ...s, base: detail.updatedAt }));
          setDescriptionConflict(null);
        },
        onError: (err) => {
          if (isEditConflict(err)) setDescriptionConflict(err.message);
        },
      },
    );
  };

  const loadTheirDescription = async () => {
    try {
      const fresh = await qc.query({ ...ticketQuery(ticket.key), staleTime: 0 });
      setDescriptionStart((s) => ({
        json: fresh.descriptionJson,
        base: fresh.updatedAt,
        key: s.key + 1,
      }));
      setDescriptionConflict(null);
    } catch (err) {
      toast.error(`Couldn't load their version. ${err instanceof Error ? err.message : ""}`);
    }
  };

  const changeStatus = (status: TicketStatus) => {
    setStatus.mutate({ ticket, status });
  };
  const canClaimBug =
    ticket.type === "bug" &&
    ticket.assignee === null &&
    (ticket.status === "todo" || ticket.status === "in_progress");
  const assignToMe = () => {
    if (ticket.assignee?.id === me.id) return;
    update.mutate({
      body: canClaimBug ? { assigneeId: me.id, claimUnassigned: true } : { assigneeId: me.id },
      optimistic: canClaimBug
        ? {}
        : { assignee: { id: me.id, name: me.name, email: me.email, image: me.image } },
    });
  };
  const deleteTicket = () => {
    remove.mutate(toCard(ticket));
    onClose();
  };
  const attach = (files: File[]) =>
    uploadFiles({ ticketId: ticket.id, ticketKey: ticket.key, projectId: ticket.projectId }, files);

  // Panel shortcuts: J/K next/previous card in the same column, 1–4 status, I assign to me.
  const shortcuts = useRef({ changeStatus, assignToMe, onGoTo, ticket, board });
  useEffect(() => {
    shortcuts.current = { changeStatus, assignToMe, onGoTo, ticket, board };
  });
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.repeat || !isPlainKey(e) || isTyping(e.target)) return;
      if (hasOpenLayer()) return;
      // Another dialog (e.g. the `?` shortcuts list) is on top: the keys belong to it.
      const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length;
      if (dialogs > (mode === "panel" ? 1 : 0)) return;
      const s = shortcuts.current;
      const k = e.key.toLowerCase();
      if (k === "j" || k === "k") {
        const column = s.board?.columns[s.ticket.status] ?? [];
        const index = column.findIndex((c) => c.id === s.ticket.id);
        const next = index < 0 ? undefined : column[index + (k === "j" ? 1 : -1)];
        if (next && !isPendingCard(next.id)) {
          e.preventDefault();
          s.onGoTo(next.key);
        }
      } else if (/^[1-4]$/.test(k)) {
        const status = TICKET_STATUSES[Number(k) - 1];
        if (status && status !== s.ticket.status) {
          e.preventDefault();
          s.changeStatus(status);
        }
      } else if (k === "i") {
        e.preventDefault();
        s.assignToMe();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mode]);

  return (
    <AttachmentDropzone className="flex min-h-0 flex-1 flex-col" onFiles={attach}>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <type.icon className={cn("size-4 shrink-0", type.color)} aria-label={type.label} />
        <button
          type="button"
          title="Copy link"
          className="rounded-sm font-mono text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          onClick={() => {
            void copyTicketLink(ticket.key);
          }}
        >
          {ticket.key}
          <span className="sr-only">, copy link</span>
        </button>
        {ticket.parent ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            in{" "}
            <Link
              href={withSearch(ticketPath(ticket.parent.key), search)}
              onClick={() => {
                if (ticket.parent) carryPanelMode(ticketPath(ticket.parent.key));
              }}
              className="font-mono hover:text-foreground hover:underline"
              title={ticket.parent.title}
            >
              {ticket.parent.key}
            </Link>
          </span>
        ) : null}
        <SaveIndicator ticketId={ticket.id} waiting={waiting} />

        <div className="ml-auto flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="More actions">
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem
                onSelect={() => {
                  void copyTicketLink(ticket.key);
                }}
              >
                <Link2 aria-hidden />
                Copy link
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={deleteTicket}>
                <Trash2 aria-hidden />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={mode === "panel" ? "Close" : "Back to the board"}
            title="Close (Esc)"
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid gap-6 p-4 md:grid-cols-[minmax(0,1fr)_232px]">
          <div className="flex min-w-0 flex-col gap-4">
            <TicketTitle title={ticket.title} updatedAt={ticket.updatedAt} onSave={saveTitle} />
            {canClaimBug && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="self-start"
                disabled={update.isPending}
                onClick={assignToMe}
              >
                Assign to me
              </Button>
            )}
            <DescriptionEditor
              key={descriptionStart.key}
              descriptionJson={descriptionStart.json}
              type={ticket.type}
              onWaitingChange={setWaiting}
              onUploadFiles={attach}
              onSave={(doc) => {
                saveDescription(doc, descriptionStart.base);
              }}
              conflict={descriptionConflict}
              onKeepMine={(doc) => {
                saveDescription(doc);
              }}
              onUseTheirs={() => void loadTheirDescription()}
            />
            <AttachmentsSection ticket={ticket} onAttach={attach} />
            {ticket.type === "subtask" ? null : <Subtasks ticket={ticket} setStatus={setStatus} />}
            <Tabs defaultValue="comments" className="mt-2">
              <TabsList aria-label="Comments and history">
                <TabsTrigger value="comments">
                  Comments
                  {ticket.commentCount > 0 ? (
                    <span className="text-xs text-muted-foreground">{ticket.commentCount}</span>
                  ) : null}
                </TabsTrigger>
                <TabsTrigger value="history">History</TabsTrigger>
              </TabsList>
              <TabsContent value="comments">
                <CommentsTab ticket={ticket} />
              </TabsContent>
              <TabsContent value="history">
                <HistoryTab ticket={ticket} />
              </TabsContent>
            </Tabs>
          </div>
          <aside aria-label="Properties">
            <PropertySidebar
              ticket={ticket}
              boardCards={boardCards}
              update={update}
              onStatus={changeStatus}
            />
          </aside>
        </div>
      </div>
    </AttachmentDropzone>
  );
}

function TicketSkeleton({ onClose }: { onClose: () => void }) {
  return (
    <div aria-busy="true" aria-label="Loading ticket" className="flex flex-col">
      <header className="flex h-12 items-center gap-2 border-b px-4">
        <Skeleton className="h-4 w-20" />
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-auto"
          aria-label="Close"
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </header>
      <div className="grid gap-6 p-4 md:grid-cols-[minmax(0,1fr)_232px]">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-7 w-3/4" />
          <Skeleton className="h-24 w-full" />
        </div>
        <div className="flex flex-col gap-2">
          {Array.from({ length: 7 }, (_, i) => (
            <Skeleton key={i} className="h-7 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}
