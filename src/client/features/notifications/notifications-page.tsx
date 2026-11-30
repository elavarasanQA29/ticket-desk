import { useInfiniteQuery } from "@tanstack/react-query";
import { BellOff } from "lucide-react";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { NotificationItem } from "./notification-item";
import { allNotificationsQuery, useMarkAllRead } from "./queries";

/** `/notifications` — every notification, newest first, 20 at a time. */
export function NotificationsPage() {
  const all = useInfiniteQuery(allNotificationsQuery);
  const markAll = useMarkAllRead();
  const unread = all.data?.pages[0]?.unreadCount ?? 0;
  const items = all.data?.pages.flatMap((p) => p.notifications) ?? [];

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-8 sm:px-6">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-semibold tracking-tight">
          Notifications
          {unread > 0 ? (
            <span className="ml-2 text-sm font-normal text-muted-foreground">{unread} unread</span>
          ) : null}
        </h1>
        <Button
          variant="outline"
          size="sm"
          disabled={unread === 0}
          onClick={() => {
            markAll.mutate();
          }}
        >
          Mark all as read
        </Button>
      </div>

      {all.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading notifications">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 w-full rounded-card" />
          ))}
        </div>
      ) : all.isError ? (
        <ErrorState
          title="Couldn't load notifications"
          error={all.error}
          onRetry={() => void all.refetch()}
        />
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-card border border-dashed px-6 py-12 text-center">
          <BellOff className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-muted-foreground">
            No notifications yet. You'll hear about tickets assigned to you, mentions and comments.
          </p>
        </div>
      ) : (
        <>
          <ul
            className="flex flex-col divide-y rounded-card border bg-surface"
            aria-label="Notifications"
          >
            {items.map((n) => (
              <li key={n.id}>
                <NotificationItem
                  notification={n}
                  className={cn("rounded-none", n.readAt === null && "bg-surface-2")}
                />
              </li>
            ))}
          </ul>
          {all.hasNextPage ? (
            <Button
              variant="outline"
              size="sm"
              className="self-center"
              disabled={all.isFetchingNextPage}
              onClick={() => void all.fetchNextPage()}
            >
              {all.isFetchingNextPage ? "Loading…" : "Show older"}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
