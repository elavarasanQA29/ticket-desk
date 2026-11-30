import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ticketStatusSchema, type NotificationDto, type StatusNames } from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import { useMe } from "@/features/auth/me";
import {
  formatDateTime,
  formatRelative,
  projectKeyOf,
  ticketPath,
} from "@/features/ticket/ticket-utils";
import { markOpenedFromBoard } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { useMarkRead } from "./queries";

const B = ({ children }: { children: ReactNode }) => (
  <strong className="font-medium text-foreground">{children}</strong>
);

/** "assigned you WEB-12", "moved WEB-12 to In Review", … */
function sentence(n: NotificationDto, statusNames: StatusNames): ReactNode {
  const key = <B>{n.ticket.key}</B>;
  switch (n.type) {
    case "assigned":
      return <>assigned you {key}</>;
    case "commented":
      return <>commented on {key}</>;
    case "mentioned":
      return n.data?.in === "description" ? (
        <>mentioned you in the description of {key}</>
      ) : (
        <>mentioned you in a comment on {key}</>
      );
    case "status_changed": {
      const to = ticketStatusSchema.safeParse(n.data?.to);
      return (
        <>
          moved {key} to <B>{to.success ? statusNames[to.data] : "another status"}</B>
        </>
      );
    }
  }
}

/** One notification. Clicking it opens the ticket and marks it read. */
export function NotificationItem({
  notification: n,
  onOpen,
  className,
}: {
  notification: NotificationDto;
  /** Called after a click (e.g. to close the bell popover). */
  onOpen?: () => void;
  className?: string;
}) {
  const markRead = useMarkRead();
  const { statusNames } = useMe();
  const pathname = usePathname();
  const unread = n.readAt === null;
  // Already on this project's board: open the ticket as the panel over it.
  const onBoard = pathname.startsWith(`/p/${projectKeyOf(n.ticket.key)}`);

  return (
    <Link
      href={ticketPath(n.ticket.key)}
      onClick={() => {
        if (onBoard) markOpenedFromBoard(ticketPath(n.ticket.key));
        if (unread) markRead.mutate(n.id);
        onOpen?.();
      }}
      className={cn(
        "flex items-start gap-3 rounded-md px-3 py-2.5 transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        className,
      )}
    >
      <UserAvatar user={n.actor} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-muted-foreground">
          <B>{n.actor.name}</B> {sentence(n, statusNames)}
        </span>
        <span className="truncate text-muted-foreground">{n.ticket.title}</span>
        <time
          dateTime={new Date(n.createdAt).toISOString()}
          title={formatDateTime(n.createdAt)}
          className="text-xs text-muted-foreground"
        >
          {formatRelative(n.createdAt)}
        </time>
      </span>
      {unread ? (
        <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />
      ) : null}
    </Link>
  );
}
