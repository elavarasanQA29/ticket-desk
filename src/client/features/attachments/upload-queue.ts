/**
 * Client upload queue: the file goes straight to R2 with XHR (so
 * we get progress and cancel), at most
 * 3 uploads at a time. It lives outside React so uploads keep going after the panel or the
 * New ticket modal closes.
 */
import { useMemo, useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
  FILE_TOO_LARGE_MESSAGE,
  MAX_ATTACHMENT_BYTES,
  MAX_FILES_PER_UPLOAD,
  previewKind,
} from "@shared/attachments";
import { attachmentSchema, startUploadResponseSchema, type AttachmentDto } from "@shared/schemas";
import { patchBoards, patchCardIn, patchDetail } from "@/features/ticket/queries";
import { apiPost, ApiRequestError } from "@/lib/api";
import { queryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-keys";

const PARALLEL = 3;

/** The ticket the files go to. */
export type UploadTarget = { ticketId: string; ticketKey: string; projectId: string };

export type UploadItem = UploadTarget & {
  id: string;
  file: File;
  commentId: string | undefined;
  status: "queued" | "uploading" | "error";
  /** 0–1 */
  progress: number;
  error: string | null;
};

type Waiter = (result: AttachmentDto | null) => void;

let items: UploadItem[] = [];
const listeners = new Set<() => void>();
const requests = new Map<string, XMLHttpRequest>();
/** Resolved when an item finishes (attachment) or is cancelled (null). */
const waiters = new Map<string, Waiter>();

function set(next: UploadItem[]) {
  items = next;
  for (const l of listeners) l();
}

function update(id: string, patch: Partial<UploadItem>) {
  set(items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
}

function finish(id: string, result: AttachmentDto | null) {
  requests.delete(id);
  set(items.filter((i) => i.id !== id));
  waiters.get(id)?.(result);
  waiters.delete(id);
  pump();
}

/** The new attachment shows in the open panel and on the board card without a refetch. */
function addToCaches(item: UploadItem, attachment: AttachmentDto) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.activity(item.ticketId) });
  patchDetail(queryClient, item.ticketKey, (d) =>
    d.attachments.some((a) => a.id === attachment.id)
      ? d
      : {
          ...d,
          attachments: [...d.attachments, attachment],
          attachmentCount: d.attachmentCount + 1,
        },
  );
  patchBoards(
    queryClient,
    item.projectId,
    patchCardIn(
      (c) => c.id === item.ticketId,
      (c) => ({ ...c, attachmentCount: c.attachmentCount + 1 }),
    ),
  );
}

async function imageSize(file: File): Promise<{ width: number; height: number } | null> {
  if (previewKind(file.type) !== "image") return null;
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

const isQueued = (id: string) => items.some((i) => i.id === id);

/** PUT the file straight to R2 (signed URL), with progress. Resolves false if cancelled. */
function putToStorage(item: UploadItem, url: string, contentType: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    requests.set(item.id, xhr);
    xhr.open("PUT", url);
    // Must match what the URL was signed for.
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) update(item.id, { progress: e.loaded / e.total });
    };
    xhr.onload = () => {
      requests.delete(item.id);
      if (xhr.status >= 200 && xhr.status < 300) resolve(true);
      else reject(new Error(`Upload failed (${xhr.status}).`));
    };
    xhr.onerror = () => {
      requests.delete(item.id);
      reject(new Error("Upload failed. Check your connection."));
    };
    xhr.onabort = () => {
      requests.delete(item.id);
      resolve(false);
    };
    xhr.send(item.file);
  });
}

/**
 * Three steps: ask the API for a signed URL, PUT the file to R2,
 * then tell the API it's there. File bytes never go through the app server.
 */
async function start(item: UploadItem) {
  update(item.id, { status: "uploading", progress: 0, error: null });
  try {
    const size = await imageSize(item.file);
    const upload = await apiPost(
      `/api/tickets/${item.ticketId}/attachments/uploads`,
      startUploadResponseSchema,
      { fileName: item.file.name, contentType: item.file.type, sizeBytes: item.file.size },
    );
    // Cancelled while waiting.
    if (!isQueued(item.id)) return;
    if (!(await putToStorage(item, upload.uploadUrl, upload.contentType))) {
      finish(item.id, null);
      return;
    }
    if (!isQueued(item.id)) return;
    const attachment = await apiPost(
      `/api/tickets/${item.ticketId}/attachments`,
      attachmentSchema,
      {
        uploadId: upload.uploadId,
        fileName: item.file.name,
        commentId: item.commentId,
        width: size?.width,
        height: size?.height,
      },
    );
    addToCaches(item, attachment);
    finish(item.id, attachment);
  } catch (err) {
    if (!isQueued(item.id)) return;
    const message =
      err instanceof ApiRequestError && err.status === 413
        ? FILE_TOO_LARGE_MESSAGE
        : err instanceof Error
          ? err.message
          : "Upload failed.";
    update(item.id, { status: "error", error: message });
    pump();
  }
}

function pump() {
  let active = items.filter((i) => i.status === "uploading").length;
  for (const item of items) {
    if (active >= PARALLEL) break;
    if (item.status === "queued") {
      active++;
      void start(item);
    }
  }
}

/**
 * Check and queue files for a ticket. Rejected files get a friendly toast. Returns each queued
 * file's id and a promise: the attachment once uploaded, or null if it was cancelled.
 */
export function uploadFiles(
  target: UploadTarget,
  files: File[],
  { commentId }: { commentId?: string } = {},
): { id: string; file: File; done: Promise<AttachmentDto | null> }[] {
  if (files.length === 0) return [];
  if (files.length > MAX_FILES_PER_UPLOAD) {
    toast.error(`You can attach up to ${MAX_FILES_PER_UPLOAD} files at once.`);
    return [];
  }
  const accepted: UploadItem[] = [];
  for (const file of files) {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      toast.error(FILE_TOO_LARGE_MESSAGE, { description: file.name });
    } else if (file.size === 0) {
      toast.error("That file is empty.", { description: file.name });
    } else {
      accepted.push({
        ...target,
        id: crypto.randomUUID(),
        file,
        commentId,
        status: "queued",
        progress: 0,
        error: null,
      });
    }
  }
  if (accepted.length === 0) return [];
  const queued = accepted.map((item) => ({
    id: item.id,
    file: item.file,
    done: new Promise<AttachmentDto | null>((resolve) => waiters.set(item.id, resolve)),
  }));
  set([...items, ...accepted]);
  pump();
  return queued;
}

export function cancelUpload(id: string) {
  const xhr = requests.get(id);
  if (xhr) xhr.abort();
  else finish(id, null);
}

export function retryUpload(id: string) {
  update(id, { status: "queued", progress: 0, error: null });
  pump();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Uploads waiting, running or failed for one ticket. */
export function useUploads(ticketId: string): UploadItem[] {
  const all = useSyncExternalStore(subscribe, () => items);
  return useMemo(() => all.filter((i) => i.ticketId === ticketId), [all, ticketId]);
}

/**
 * Upload with progress in a toast, for when no panel is open (files picked in the New ticket
 * modal, which closes right away).
 */
export function uploadFilesWithToast(target: UploadTarget, files: File[]) {
  const queued = uploadFiles(target, files);
  if (queued.length === 0) return;
  const ids = new Set(queued.map((q) => q.id));
  const toastId = `upload-${crypto.randomUUID()}`;
  const total = queued.length;
  const noun = total === 1 ? "file" : "files";

  const show = () => {
    const mine = items.filter((i) => ids.has(i.id));
    const failed = mine.filter((i) => i.status === "error").length;
    const running = mine.filter((i) => i.status !== "error");
    if (running.length === 0) {
      unsubscribe();
      if (failed === 0) {
        toast.success(`Attached ${total} ${noun} to ${target.ticketKey}`, { id: toastId });
      } else {
        toast.error(`${failed} of ${total} ${noun} didn't upload to ${target.ticketKey}`, {
          id: toastId,
          description: "Open the ticket to retry.",
        });
      }
      return;
    }
    const loaded = running.reduce((sum, i) => sum + i.progress * i.file.size, 0);
    const size = running.reduce((sum, i) => sum + i.file.size, 0);
    const percent = size > 0 ? Math.round((loaded / size) * 100) : 0;
    toast.loading(`Uploading ${running.length} of ${total} to ${target.ticketKey}… ${percent}%`, {
      id: toastId,
    });
  };
  const unsubscribe = subscribe(show);
  show();
}
