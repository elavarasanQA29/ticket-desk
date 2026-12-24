import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Columns3, FolderX, List, SearchX, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { TICKET_STATUSES, type Project } from "@shared/schemas";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Board } from "@/features/board/board";
import {
  isBoardView,
  readBoardView,
  rememberBoardView,
  type BoardView,
} from "@/features/board/board-view";
import {
  clearedFilters,
  filtersFromParams,
  hasActiveFilters,
  withFilters,
} from "@/features/board/filters";
import { FiltersBar, type UpdateFilters } from "@/features/board/filters-bar";
import { rememberProject } from "@/features/board/last-project";
import { listSortFromParams, type ListSort } from "@/features/board/list-sort";
import { ListSortSelect, ListView } from "@/features/board/list-view";
import { boardQuery, projectsQuery, type BoardFilters } from "@/features/board/queries";
import { isOpenedFromBoard, withSearch } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { TicketRouteContext, type TicketRouteContextValue } from "@/features/ticket/ticket-panel";

const BOARD_REFRESH_MS = 30_000;

/**
 * `/p/:projectKey` — one project's tickets as a Kanban board or a list (`?view=list`).
 * `children` is the ticket route (`/p/:projectKey/t/:ticketKey`), or nothing on the board itself.
 */
export function BoardRoute({ children }: { children: ReactNode }) {
  const { projectKey } = useParams<{ projectKey: string }>();
  const projects = useQuery(projectsQuery);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = useMemo(() => filtersFromParams(params), [params]);
  /** Change the query string without a new history entry: the URL is for sharing, not for Back. */
  const setParams = useCallback(
    (update: (prev: URLSearchParams) => URLSearchParams) => {
      const next = update(new URLSearchParams(params.toString()));
      router.replace(withSearch(pathname, next.toString()), { scroll: false });
    },
    [params, pathname, router],
  );
  const updateFilters = useCallback<UpdateFilters>(
    (update) => {
      setParams((prev) => withFilters(prev, update(filtersFromParams(prev))));
    },
    [setParams],
  );
  const viewParam = params.get("view");
  // No `view` in the URL: use the view this browser picked last.
  const view: BoardView = isBoardView(viewParam) ? viewParam : readBoardView();
  const project = projects.data?.find((p) => p.key === projectKey.toUpperCase());
  const ticketMatch = /^\/p\/[^/]+\/t\/[^/]+$/.test(pathname);
  const fromBoard = isOpenedFromBoard(pathname);

  useEffect(() => {
    if (project) rememberProject(project.key);
  }, [project]);

  useEffect(() => {
    if (isBoardView(viewParam)) rememberBoardView(viewParam);
  }, [viewParam]);

  if (projects.isPending) return view === "list" ? <ListSkeleton /> : <BoardSkeleton />;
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

  // A ticket link loaded directly (not opened from the board) shows as a full page.
  if (ticketMatch && !fromBoard) {
    return (
      <TicketRouteContext
        value={{ project, filters, mode: "page" } satisfies TicketRouteContextValue}
      >
        {children}
      </TicketRouteContext>
    );
  }

  return (
    <ProjectBoard
      key={project.id}
      project={project}
      filters={filters}
      view={view}
      sort={listSortFromParams(params)}
      onSortChange={(value) => {
        setParams((prev) => {
          if (value === "board") prev.delete("sort");
          else prev.set("sort", value);
          return prev;
        });
      }}
      onFiltersChange={updateFilters}
      ticketRoute={children}
      onViewChange={(next) => {
        rememberBoardView(next);
        setParams((prev) => {
          if (next === "list") prev.set("view", "list");
          else prev.delete("view");
          return prev;
        });
      }}
    />
  );
}

function ProjectBoard({
  project,
  filters,
  view,
  sort,
  onSortChange,
  onViewChange,
  onFiltersChange,
  ticketRoute,
}: {
  project: Project;
  filters: BoardFilters;
  view: BoardView;
  sort: ListSort;
  onSortChange: (value: string) => void;
  onViewChange: (view: BoardView) => void;
  onFiltersChange: UpdateFilters;
  ticketRoute: ReactNode;
}) {
  const queryClient = useQueryClient();
  const [dragging, setDragging] = useState(false);
  const query = boardQuery(project.id, filters);
  const board = useQuery({
    ...query,
    placeholderData: keepPreviousData,
    refetchInterval: dragging ? false : BOARD_REFRESH_MS,
    refetchOnWindowFocus: !dragging,
    refetchOnReconnect: !dragging,
  });

  function onDragActivityChange(active: boolean) {
    setDragging(active);
    // A refresh started just before pickup could replace cards mid-drag.
    if (active) void queryClient.cancelQueries({ queryKey: query.queryKey, exact: true });
  }

  if (board.isPending) return view === "list" ? <ListSkeleton /> : <BoardSkeleton />;

  const filtered = hasActiveFilters(filters);
  const noMatches =
    filtered &&
    board.data !== undefined &&
    board.data.doneHiddenCount === 0 &&
    TICKET_STATUSES.every((s) => board.data.columns[s].length === 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <h1 className="sr-only">
        {project.name} {view === "list" ? "list" : "board"}
      </h1>
      <div className="flex shrink-0 flex-wrap items-start gap-3 px-4 pt-3">
        <FiltersBar project={project} filters={filters} onChange={onFiltersChange} />
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {view === "list" ? <ListSortSelect sort={sort} onChange={onSortChange} /> : null}
          <ViewToggle
            view={view}
            onChange={(next) => {
              setDragging(false);
              onViewChange(next);
            }}
          />
        </div>
      </div>
      {/* Errors stay under the filters bar, so a filter that broke the board can be cleared. */}
      <div
        className={cn("min-h-0 flex-1 transition-opacity", board.isPlaceholderData && "opacity-60")}
        aria-busy={board.isFetching}
      >
        {board.data === undefined ? (
          <ErrorState
            title="Couldn't load the board"
            error={board.error}
            onRetry={() => void board.refetch()}
          />
        ) : noMatches ? (
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
            <SearchX className="size-6 text-muted-foreground" aria-hidden />
            <p className="text-muted-foreground">No tickets match these filters.</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onFiltersChange(clearedFilters);
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : view === "list" ? (
          <ListView project={project} board={board.data} sort={sort} />
        ) : (
          <Board
            project={project}
            board={board.data}
            filters={filters}
            onDragActivityChange={onDragActivityChange}
          />
        )}
      </div>
      <TicketRouteContext
        value={{ project, filters, mode: "panel" } satisfies TicketRouteContextValue}
      >
        {ticketRoute}
      </TicketRouteContext>
    </div>
  );
}

const VIEWS: { value: BoardView; label: string; icon: LucideIcon }[] = [
  { value: "board", label: "Board", icon: Columns3 },
  { value: "list", label: "List", icon: List },
];

/** Board | List switch above the tickets. */
function ViewToggle({ view, onChange }: { view: BoardView; onChange: (view: BoardView) => void }) {
  return (
    <div role="group" aria-label="View" className="flex rounded-md border bg-surface p-0.5">
      {VIEWS.map((v) => (
        <Button
          key={v.value}
          variant="ghost"
          size="xs"
          aria-pressed={view === v.value}
          className={cn(
            "text-muted-foreground",
            view === v.value && "bg-accent text-foreground hover:bg-accent",
          )}
          onClick={() => {
            if (view !== v.value) onChange(v.value);
          }}
        >
          <v.icon aria-hidden />
          {v.label}
        </Button>
      ))}
    </div>
  );
}

const SKELETON_CARDS = [3, 2, 1, 2] as const;

function BoardSkeleton() {
  return (
    <div className="flex gap-3 overflow-hidden p-4" aria-busy="true" aria-label="Loading board">
      {TICKET_STATUSES.map((status, i) => (
        <div
          key={status}
          className="flex w-[300px] shrink-0 flex-col gap-2 rounded-card bg-surface-2 p-2"
        >
          <Skeleton className="m-1 h-4 w-24 bg-border" />
          {Array.from({ length: SKELETON_CARDS[i] ?? 1 }, (_, j) => (
            <Skeleton key={j} className="h-20 rounded-card bg-surface" />
          ))}
        </div>
      ))}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-6 p-4 pt-14" aria-busy="true" aria-label="Loading list">
      {SKELETON_CARDS.map((rows, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          {Array.from({ length: rows }, (_, j) => (
            <Skeleton key={j} className="h-11 w-full rounded-card" />
          ))}
        </div>
      ))}
    </div>
  );
}
