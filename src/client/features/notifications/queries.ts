import {
  infiniteQueryOptions,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { okResponseSchema } from "@shared/api";
import { notificationsResponseSchema, type NotificationsResponse } from "@shared/schemas";
import { apiGet, apiPost } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

/** poll every 30 s and on window focus (real-time later). */
const POLL_MS = 30_000;
const PAGE_SIZE = 20;

const fetchPage = (cursor: string | null, signal: AbortSignal) =>
  apiGet(
    `/api/notifications?limit=${PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    notificationsResponseSchema,
    { signal },
  );

/** Latest 20 + unread count: the bell and the sidebar badge. */
export const latestNotificationsQuery = queryOptions({
  queryKey: queryKeys.notificationsLatest,
  queryFn: ({ signal }) => fetchPage(null, signal),
  refetchInterval: POLL_MS,
  refetchOnWindowFocus: "always",
});

/** Badge text: 1–9, then "9+". */
export const badgeText = (count: number) => (count > 9 ? "9+" : String(count));

/** Unread count for the sidebar badge (shares the bell's polled query). */
export function useUnreadCount() {
  return useQuery({ ...latestNotificationsQuery, select: (d) => d.unreadCount }).data ?? 0;
}

/** Every notification, page by page: the Notifications page. */
export const allNotificationsQuery = infiniteQueryOptions({
  queryKey: queryKeys.notificationsAll,
  queryFn: ({ pageParam, signal }) => fetchPage(pageParam, signal),
  initialPageParam: null as string | null,
  getNextPageParam: (last) => last.nextCursor,
  refetchInterval: POLL_MS,
  refetchOnWindowFocus: "always",
});

/** Mark notifications read in both caches (`id` = one, null = all). */
function markRead(qc: QueryClient, id: string | null) {
  const now = Date.now();
  const patch = (page: NotificationsResponse): NotificationsResponse => {
    let changed = 0;
    const notifications = page.notifications.map((n) => {
      if (n.readAt !== null || (id !== null && n.id !== id)) return n;
      changed++;
      return { ...n, readAt: now };
    });
    return {
      ...page,
      notifications,
      unreadCount: id === null ? 0 : Math.max(0, page.unreadCount - changed),
    };
  };
  qc.setQueryData<NotificationsResponse>(queryKeys.notificationsLatest, (old) =>
    old ? patch(old) : old,
  );
  qc.setQueryData<InfiniteData<NotificationsResponse>>(queryKeys.notificationsAll, (old) =>
    old ? { ...old, pages: old.pages.map(patch) } : old,
  );
}

/** Mark one notification read (optimistic). */
export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiPost(`/api/notifications/${id}/read`, okResponseSchema),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: queryKeys.notifications });
      markRead(qc, id);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.notifications }),
  });
}

/** Mark every notification read (optimistic). */
export function useMarkAllRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost("/api/notifications/read-all", okResponseSchema),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: queryKeys.notifications });
      markRead(qc, null);
    },
    onError: (err) => {
      toast.error(`Couldn't mark them as read. ${err.message}`);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.notifications }),
  });
}
