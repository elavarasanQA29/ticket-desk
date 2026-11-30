import { useQuery } from "@tanstack/react-query";
import { Bell, BellOff } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { NotificationItem } from "./notification-item";
import { badgeText, latestNotificationsQuery, useMarkAllRead } from "./queries";

/** NotificationBell: badge, latest 20 in a popover, "Mark all as read". */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const latest = useQuery(latestNotificationsQuery);
  const markAll = useMarkAllRead();
  const unread = latest.data?.unreadCount ?? 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="relative"
          aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        >
          <Bell aria-hidden />
          {unread > 0 ? (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-destructive-foreground"
            >
              {badgeText(unread)}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[360px] max-w-[calc(100vw-2rem)] p-0">
        <div className="flex h-11 items-center justify-between border-b px-3">
          <h2 className="font-semibold">Notifications</h2>
          <Button
            variant="ghost"
            size="xs"
            disabled={unread === 0}
            onClick={() => {
              markAll.mutate();
            }}
          >
            Mark all as read
          </Button>
        </div>
        <div className="max-h-[min(480px,70vh)] overflow-y-auto p-1">
          {latest.isPending ? (
            <div className="flex flex-col gap-1 p-2" aria-busy="true" aria-label="Loading">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex gap-3 py-1.5">
                  <Skeleton className="size-7 rounded-full" />
                  <div className="flex flex-1 flex-col gap-1.5">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : latest.isError ? (
            <div role="alert" className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <p className="text-muted-foreground">Couldn't load notifications.</p>
              <Button variant="outline" size="xs" onClick={() => void latest.refetch()}>
                Retry
              </Button>
            </div>
          ) : latest.data.notifications.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-muted-foreground">
              <BellOff className="size-5" aria-hidden />
              <p>You're all caught up.</p>
            </div>
          ) : (
            <ul aria-label="Latest notifications">
              {latest.data.notifications.map((n) => (
                <li key={n.id}>
                  <NotificationItem
                    notification={n}
                    onOpen={() => {
                      setOpen(false);
                    }}
                    className={cn(n.readAt === null && "bg-surface-2")}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="border-t p-1">
          <Link
            href="/notifications"
            onClick={() => {
              setOpen(false);
            }}
            className="flex h-8 items-center justify-center rounded-md text-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            See all notifications
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
