import { Download, Paperclip, RotateCw, Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { formatBytes, previewKind } from "@shared/attachments";
import type { AttachmentDto, TicketDetail } from "@shared/schemas";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { LocalAttachmentPreview } from "@/features/attachments/local-attachment-preview";
import { Button } from "@/components/ui/button";
import { isAdmin, useMe } from "@/features/auth/me";
import { cn } from "@/lib/utils";
import { downloadUrl, FILE_ICONS, fileIconKind, isViewable } from "./attachment-utils";
import { Lightbox } from "./lightbox";
import { useDeleteAttachment } from "./queries";
import { cancelUpload, retryUpload, useUploads, type UploadItem } from "./upload-queue";

/** Attachments grid on the ticket panel: thumbnails, file tiles, uploads in progress. */
export function AttachmentsSection({
  ticket,
  onAttach,
}: {
  ticket: TicketDetail;
  onAttach: (files: File[]) => void;
}) {
  const { user, role } = useMe();
  const uploads = useUploads(ticket.id);
  const remove = useDeleteAttachment(ticket);
  const inputRef = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [confirming, setConfirming] = useState<AttachmentDto | null>(null);

  const viewable = ticket.attachments.filter(isViewable);
  const canDelete = (a: AttachmentDto) => a.uploadedBy.id === user.id || isAdmin(role);
  const empty = ticket.attachments.length === 0 && uploads.length === 0;

  return (
    <section aria-labelledby={`attachments-${ticket.id}`} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <h2 id={`attachments-${ticket.id}`} className="text-sm font-semibold">
          Attachments
          {ticket.attachments.length > 0 ? (
            <span className="ml-1.5 font-normal text-muted-foreground">
              {ticket.attachments.length}
            </span>
          ) : null}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="ml-auto"
          onClick={() => inputRef.current?.click()}
        >
          <Paperclip aria-hidden />
          Attach
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            onAttach(files);
          }}
        />
      </div>

      {empty ? (
        <p className="rounded-input border border-dashed px-3 py-3 text-center text-sm text-muted-foreground">
          No files yet. Drop, paste or attach files here.
        </p>
      ) : null}

      {uploads.length > 0 ? (
        <ul className="flex flex-col gap-1.5" aria-label="Uploads">
          {uploads.map((u) => (
            <UploadRow key={u.id} item={u} />
          ))}
        </ul>
      ) : null}

      {ticket.attachments.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {ticket.attachments.map((a) => (
            <li key={a.id}>
              <AttachmentTile
                attachment={a}
                canDelete={canDelete(a)}
                onOpen={
                  isViewable(a)
                    ? () => {
                        setViewing(viewable.findIndex((v) => v.id === a.id));
                      }
                    : undefined
                }
                onDelete={() => {
                  setConfirming(a);
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}

      <Lightbox items={viewable} index={viewing} onIndexChange={setViewing} />

      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this file?</AlertDialogTitle>
            <AlertDialogDescription>
              “{confirming?.fileName}” will be removed from {ticket.key} for everyone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirming) remove.mutate(confirming);
                setConfirming(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** UploadItem: name, progress bar, cancel ×; error state with Retry. */
function UploadRow({ item }: { item: UploadItem }) {
  const percent = Math.round(item.progress * 100);
  const failed = item.status === "error";
  return (
    <li className="flex items-center gap-2 rounded-input border bg-surface-2 px-2.5 py-1.5 text-sm">
      <LocalAttachmentPreview file={item.file} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 truncate">{item.file.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {failed
              ? formatBytes(item.file.size)
              : item.status === "queued"
                ? "Waiting…"
                : `${percent}%`}
          </span>
        </div>
        {failed ? (
          <p role="alert" className="text-xs text-destructive">
            {item.error}
          </p>
        ) : (
          <div
            role="progressbar"
            aria-label={`Uploading ${item.file.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 overflow-hidden rounded-full bg-border"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          </div>
        )}
      </div>
      {failed ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`Retry ${item.file.name}`}
          title="Retry"
          onClick={() => {
            retryUpload(item.id);
          }}
        >
          <RotateCw aria-hidden />
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={failed ? `Remove ${item.file.name}` : `Cancel upload of ${item.file.name}`}
        title={failed ? "Remove" : "Cancel"}
        onClick={() => {
          cancelUpload(item.id);
        }}
      >
        <X aria-hidden />
      </Button>
    </li>
  );
}

function AttachmentTile({
  attachment: a,
  canDelete,
  onOpen,
  onDelete,
}: {
  attachment: AttachmentDto;
  canDelete: boolean;
  /** Set for images, video and audio (they open in the lightbox). */
  onOpen: (() => void) | undefined;
  onDelete: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const kind = previewKind(a.contentType);
  const thumbnail = kind === "image" && !broken;
  const Icon = FILE_ICONS[fileIconKind(a)];
  const label = `${a.fileName}, ${formatBytes(a.sizeBytes)}`;

  const face = thumbnail ? (
    <img
      src={a.url}
      alt=""
      loading="lazy"
      onError={() => {
        setBroken(true);
      }}
      className="size-full object-cover"
    />
  ) : (
    <span className="flex size-full flex-col items-center justify-center gap-1 p-2 text-center">
      <Icon className="size-6 shrink-0 text-muted-foreground" aria-hidden />
      <span className="line-clamp-2 w-full text-xs break-all">{a.fileName}</span>
      <span className="text-[11px] text-muted-foreground">{formatBytes(a.sizeBytes)}</span>
    </span>
  );
  const faceClass =
    "block size-24 overflow-hidden rounded-input border bg-surface-2 hover:border-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

  return (
    <div className="group relative" title={label}>
      {onOpen ? (
        <button type="button" className={faceClass} aria-label={`Open ${label}`} onClick={onOpen}>
          {face}
        </button>
      ) : kind === "pdf" ? (
        // PDFs open in the browser's own viewer in a new tab.
        <a
          href={a.url}
          target="_blank"
          rel="noopener"
          className={faceClass}
          aria-label={`Open ${label} in a new tab`}
        >
          {face}
        </a>
      ) : (
        <a
          href={downloadUrl(a)}
          download={a.fileName}
          className={faceClass}
          aria-label={`Download ${label}`}
        >
          {face}
        </a>
      )}

      <div
        className={cn(
          "absolute top-1 right-1 flex gap-0.5 rounded-md bg-surface/90 p-0.5 shadow-sm",
          "opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none",
        )}
      >
        <Button asChild variant="ghost" size="icon-xs">
          <a href={downloadUrl(a)} download={a.fileName} aria-label={`Download ${a.fileName}`}>
            <Download aria-hidden />
          </a>
        </Button>
        {canDelete ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Delete ${a.fileName}`}
            onClick={onDelete}
          >
            <Trash2 aria-hidden />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
