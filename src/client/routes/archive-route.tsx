import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Archive, ArrowLeft, FolderX, RotateCcw, Search, SearchX } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import {
  archiveResponseSchema,
  DONE_RECENT_DAYS,
  moveTicketResponseSchema,
  type Project,
  type TicketCard,
} from "@shared/schemas";
import { ErrorState } from "@/components/error-state";
import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/features/auth/me";
import { projectsQuery } from "@/features/board/queries";
import { TYPE_META } from "@/features/board/ticket-meta";
import { ticketPath } from "@/features/ticket/ticket-utils";
import { apiGet, apiPost } from "@/lib/api";
import { useDebounced } from "@/lib/hooks/use-debounced";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

/** `/p/:projectKey/archive` — Done tickets that left the board (finished over 14 days ago). */
export function ArchiveRoute() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const projects = useQuery(projectsQuery);
  const project = projects.data?.find((p) => p.key === projectKey.toUpperCase());

  if (projects.isPending) return <ArchiveSkeleton />;
  if (projects.isError) {
    return (
      <ErrorState
        title="Couldn't load projects"
        error={projects.error}
        onRetry={() => void projects.refetch()}
      />
    );
  }
  if (!project) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
        <FolderX className="size-6 text-muted-foreground" aria-hidden />
        <h1 className="font-semibold">No project called {projectKey.toUpperCase()}</h1>
        <p className="text-muted-foreground">It may have been archived, or the link is wrong.</p>
        <Button asChild variant="outline" size="sm">
          <Link href="/projects">See all projects</Link>
        </Button>
      </div>
    );
  }
  return <ProjectArchive key={project.id} project={project} />;
}

function ProjectArchive({ project }: { project: Project }) {
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 250);
  const archive = useInfiniteQuery({
    queryKey: queryKeys.archive(project.id, q),
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ offset: String(pageParam) });
      if (q) params.set("q", q);
      return apiGet(`/api/projects/${project.id}/archive?${params}`, archiveResponseSchema, {
        signal,
      });
    },
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset ?? undefined,
    placeholderData: keepPreviousData,
  });
  const reopen = useReopenTicket(project.id);
  const tickets = archive.data?.pages.flatMap((page) => page.tickets) ?? [];
  const total = archive.data?.pages[0]?.total ?? 0;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-col gap-2">
        <Link
          href={`/p/${project.key}`}
          className="flex w-fit items-center gap-1 rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ArrowLeft className="size-4" aria-hidden />
          {project.name} board
        </Link>
        <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          Archive
          {archive.data ? (
            <span className="text-sm font-normal text-muted-foreground">{total}</span>
          ) : null}
        </h1>
        <p className="text-muted-foreground">
          Done tickets move here {DONE_RECENT_DAYS} days after they are finished. Nothing is
          deleted.
        </p>
      </div>

      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
          placeholder="Search by title, description or key"
          aria-label="Search the archive"
          className="pl-8"
        />
      </div>

      {archive.isPending ? (
        <ArchiveRowsSkeleton />
      ) : archive.isError && !archive.data ? (
        <ErrorState
          title="Couldn't load the archive"
          error={archive.error}
          onRetry={() => void archive.refetch()}
        />
      ) : tickets.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-card border border-dashed px-6 py-12 text-center">
          {q ? (
            <>
              <SearchX className="size-6 text-muted-foreground" aria-hidden />
              <p className="text-muted-foreground">No archived tickets match “{q}”.</p>
            </>
          ) : (
            <>
              <Archive className="size-6 text-muted-foreground" aria-hidden />
              <p className="text-muted-foreground">Nothing in the archive yet.</p>
            </>
          )}
        </div>
      ) : (
        <div
          className={cn(
            "flex flex-col gap-3 transition-opacity",
            archive.isPlaceholderData && "opacity-60",
          )}
          aria-busy={archive.isFetching}
        >
          <ul
            aria-label="Archived tickets"
            className="flex flex-col divide-y rounded-card border bg-surface"
          >
            {tickets.map((t) => (
              <li key={t.id} className="flex items-center gap-1 pr-2">
                <ArchiveRow ticket={t} />
                <Button
                  variant="ghost"
                  size="xs"
                  className="shrink-0 text-muted-foreground"
                  aria-label={`Reopen ${t.key}`}
                  disabled={reopen.isPending && reopen.variables.id === t.id}
                  onClick={() => {
                    reopen.mutate(t);
                  }}
                >
                  <RotateCcw aria-hidden />
                  Reopen
                </Button>
              </li>
            ))}
          </ul>
          {archive.hasNextPage ? (
            <Button
              variant="outline"
              size="sm"
              className="self-center"
              disabled={archive.isFetchingNextPage}
              onClick={() => void archive.fetchNextPage()}
            >
              {archive.isFetchingNextPage ? "Loading…" : "Load more"}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ArchiveRow({ ticket }: { ticket: TicketCard }) {
  const type = TYPE_META[ticket.type];
  return (
    <Link
      href={ticketPath(ticket.key)}
      className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-3 py-2 transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
    >
      <type.icon className={cn("size-4 shrink-0", type.color)} aria-label={type.label} />
      <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">{ticket.key}</span>
      <span className="min-w-0 flex-1 truncate">{ticket.title}</span>
      {ticket.completedAt ? (
        <span className="shrink-0 text-xs text-muted-foreground">
          Done {formatDay(ticket.completedAt)}
        </span>
      ) : null}
      {ticket.assignee ? <UserAvatar user={ticket.assignee} className="size-5 shrink-0" /> : null}
    </Link>
  );
}

const formatDay = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Reopen = move back to the bottom of To Do (POST /move with no neighbours). */
function useReopenTicket(projectId: string) {
  const queryClient = useQueryClient();
  const { statusNames } = useMe();
  return useMutation({
    mutationFn: (ticket: TicketCard) =>
      apiPost(`/api/tickets/${ticket.id}/move`, moveTicketResponseSchema, {
        status: "todo",
        beforeRank: null,
        afterRank: null,
      }),
    onSuccess: (_moved, ticket) => {
      toast(`Moved ${ticket.key} back to ${statusNames.todo}`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.archives(projectId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boards(projectId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.ticket(ticket.key) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myWork });
    },
    onError: (err, ticket) => {
      toast.error(
        `Couldn't reopen ${ticket.key}. ${err instanceof Error ? err.message : "Something went wrong."}`,
      );
    },
  });
}

function ArchiveRowsSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading archive">
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-11 w-full rounded-card" />
      ))}
    </div>
  );
}

function ArchiveSkeleton() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-9 w-full" />
      <ArchiveRowsSkeleton />
    </div>
  );
}
