import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Paperclip, TriangleAlert, X } from "lucide-react";
import { useId, useRef, useState, type SubmitEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import {
  FILE_TOO_LARGE_MESSAGE,
  formatBytes,
  MAX_ATTACHMENT_BYTES,
  MAX_FILES_PER_UPLOAD,
} from "@shared/attachments";
import {
  createTicketBodySchema,
  DEFAULT_TICKET_TYPES,
  searchResponseSchema,
  TICKET_PRIORITIES,
  type TicketPriority,
  type TicketType,
} from "@shared/schemas";
import { MicButton } from "@/components/mic-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { AttachmentDropzone } from "@/features/attachments/attachment-dropzone";
import { namePasted } from "@/features/attachments/attachment-utils";
import { uploadFilesWithToast } from "@/features/attachments/upload-queue";
import { useMe } from "@/features/auth/me";
import { apiGet } from "@/lib/api";
import { useDebounced } from "@/lib/hooks/use-debounced";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { labelsQuery, membersQuery, projectsQuery, useCreateTicket } from "./queries";
import { isoDate, LABEL_CLASSES, PRIORITY_META, TYPE_META } from "./ticket-meta";

const UNASSIGNED = "none";
const DUE_CHIPS = [
  { label: "Today", days: 0 },
  { label: "Tomorrow", days: 1 },
  { label: "Next week", days: 7 },
] as const;

/** Wait for a pause in typing, and skip very short titles, so the duplicate check stays quiet. */
const SIMILAR_DELAY_MS = 400;
const SIMILAR_MIN_CHARS = 6;

/**
 * "Similar: WEB-12, WEB-30" under the title. Silent while loading or on error: it's only a hint.
 * Links open in a new tab so the half-filled form isn't lost.
 */
function SimilarTickets({ projectId, title }: { projectId: string; title: string }) {
  const q = useDebounced(title.trim(), SIMILAR_DELAY_MS);
  const similar = useQuery({
    queryKey: queryKeys.similarTickets(projectId, q),
    queryFn: ({ signal }) =>
      apiGet(
        `/api/projects/${projectId}/tickets/similar?q=${encodeURIComponent(q)}`,
        searchResponseSchema,
        { signal },
      ),
    enabled: !!projectId && q.length >= SIMILAR_MIN_CHARS,
    staleTime: 10_000,
  });
  const matches = title.trim().length >= SIMILAR_MIN_CHARS ? (similar.data ?? []) : [];

  return (
    <div aria-live="polite">
      {matches.length > 0 ? (
        <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
          <TriangleAlert className="size-3.5 text-due-soon" aria-hidden />
          <span>Similar:</span>
          {matches.map((t, i) => (
            <span key={t.id}>
              <a
                href={`/p/${t.projectKey}/t/${t.key}`}
                target="_blank"
                rel="noopener noreferrer"
                title={t.title}
                aria-label={`${t.key}: ${t.title} (opens in a new tab)`}
                className="rounded-sm font-mono text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {t.key}
              </a>
              {i < matches.length - 1 ? "," : null}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** "New ticket" modal. Opened with `C` or the top bar button. */
export function NewTicketDialog({
  open,
  onOpenChange,
  defaultProjectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultProjectId: string | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {/* Mounted only while open, so every opening starts with a fresh form. */}
        {open ? (
          <NewTicketForm
            defaultProjectId={defaultProjectId}
            onDone={() => {
              onOpenChange(false);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function NewTicketForm({
  defaultProjectId,
  onDone,
}: {
  defaultProjectId: string | undefined;
  onDone: () => void;
}) {
  const { user, defaultTicketType } = useMe();
  const ids = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const projects = useQuery(projectsQuery);
  const members = useQuery(membersQuery);
  const create = useCreateTicket();

  const [projectId, setProjectId] = useState(defaultProjectId ?? "");
  const [type, setType] = useState<TicketType>(defaultTicketType);
  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("medium");
  const [assigneeId, setAssigneeId] = useState(UNASSIGNED);
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [createAnother, setCreateAnother] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fall back to the first project once the list has loaded.
  const effectiveProjectId = projectId || projects.data?.[0]?.id || "";
  const labels = useQuery({ ...labelsQuery(effectiveProjectId), enabled: !!effectiveProjectId });
  const others = (members.data?.members ?? []).filter((m) => m.id !== user.id);

  function submit() {
    if (create.isPending) return;
    const parsed = createTicketBodySchema.safeParse({
      title,
      type,
      priority,
      assigneeId: assigneeId === UNASSIGNED ? null : assigneeId,
      labelIds,
      dueDate: dueDate || null,
    });
    if (!effectiveProjectId) {
      setError("Pick a project.");
      return;
    }
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the form.");
      titleRef.current?.focus();
      return;
    }
    setError(null);
    create.mutate(
      { projectId: effectiveProjectId, body: parsed.data },
      {
        onSuccess: (ticket) => {
          toast.success(`Created ${ticket.key}`);
          // The upload needs the ticket id, so files go up now; the modal doesn't wait for them.
          uploadFilesWithToast(
            { ticketId: ticket.id, ticketKey: ticket.key, projectId: ticket.projectId },
            files,
          );
          if (createAnother) {
            setTitle("");
            setFiles([]);
            titleRef.current?.focus();
          } else {
            onDone();
          }
        },
        onError: (err) => {
          setError(err.message);
        },
      },
    );
  }

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    submit();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  }

  const selectedLabels = (labels.data ?? []).filter((l) => labelIds.includes(l.id));

  function addFiles(picked: File[]) {
    const ok = picked.filter((f) => {
      if (f.size > MAX_ATTACHMENT_BYTES) {
        toast.error(FILE_TOO_LARGE_MESSAGE, { description: f.name });
        return false;
      }
      return f.size > 0;
    });
    const next = [...files, ...ok];
    if (next.length > MAX_FILES_PER_UPLOAD) {
      toast.error(`You can attach up to ${MAX_FILES_PER_UPLOAD} files at once.`);
      return;
    }
    setFiles(next);
  }

  return (
    <AttachmentDropzone
      onFiles={(picked) => {
        addFiles(picked.map(namePasted));
      }}
    >
      <form onSubmit={handleSubmit} onKeyDown={handleKeyDown} className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>New ticket</DialogTitle>
          <DialogDescription>Only the title is required.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-project`}>Project</Label>
            <Select
              value={effectiveProjectId}
              onValueChange={(v) => {
                setProjectId(v);
                setLabelIds([]);
              }}
            >
              <SelectTrigger id={`${ids}-project`} className="w-full">
                <SelectValue placeholder={projects.isPending ? "Loading…" : "Pick a project"} />
              </SelectTrigger>
              <SelectContent>
                {(projects.data ?? []).map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    <span className="font-mono text-xs text-muted-foreground">{p.key}</span>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-type`}>Type</Label>
            <Select
              value={type}
              onValueChange={(v) => {
                setType(v as TicketType);
              }}
            >
              <SelectTrigger id={`${ids}-type`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DEFAULT_TICKET_TYPES.map((t) => {
                  const meta = TYPE_META[t];
                  return (
                    <SelectItem key={t} value={t}>
                      <meta.icon className={meta.color} aria-hidden />
                      {meta.label}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${ids}-title`}>Title</Label>
          <div className="flex gap-1.5">
            <Input
              ref={titleRef}
              id={`${ids}-title`}
              autoFocus
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              placeholder="What needs doing?"
              maxLength={200}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${ids}-error` : undefined}
            />
            <MicButton value={title} onChange={setTitle} maxLength={200} />
          </div>
          <SimilarTickets projectId={effectiveProjectId} title={title} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-priority`}>Priority</Label>
            <Select
              value={priority}
              onValueChange={(v) => {
                setPriority(v as TicketPriority);
              }}
            >
              <SelectTrigger id={`${ids}-priority`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TICKET_PRIORITIES.map((p) => {
                  const meta = PRIORITY_META[p];
                  return (
                    <SelectItem key={p} value={p}>
                      <meta.icon className={meta.color} aria-hidden />
                      {meta.label}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-assignee`}>Assignee</Label>
            <Select value={assigneeId} onValueChange={setAssigneeId}>
              <SelectTrigger id={`${ids}-assignee`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
                <SelectItem value={user.id}>Me ({user.name})</SelectItem>
                {others.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${ids}-labels`}>Labels</Label>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                id={`${ids}-labels`}
                type="button"
                variant="outline"
                className="h-auto min-h-9 justify-between font-normal"
                disabled={!effectiveProjectId}
              >
                <span className="flex flex-wrap gap-1">
                  {selectedLabels.length === 0 ? (
                    <span className="text-muted-foreground">None</span>
                  ) : (
                    selectedLabels.map((l) => (
                      <span
                        key={l.id}
                        className={cn(
                          "rounded-sm px-1.5 py-px text-xs font-medium",
                          LABEL_CLASSES[l.color],
                        )}
                      >
                        {l.name}
                      </span>
                    ))
                  )}
                </span>
                <ChevronDown className="text-muted-foreground" aria-hidden />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-1">
              {labels.isPending ? (
                <p className="p-2 text-muted-foreground">Loading labels…</p>
              ) : labels.isError ? (
                <p className="p-2 text-destructive">Couldn't load labels.</p>
              ) : labels.data.length === 0 ? (
                <p className="p-2 text-muted-foreground">This project has no labels yet.</p>
              ) : (
                <ul className="flex flex-col">
                  {labels.data.map((l) => (
                    <li key={l.id}>
                      <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 hover:bg-accent">
                        <Checkbox
                          checked={labelIds.includes(l.id)}
                          onCheckedChange={(checked) => {
                            setLabelIds((prev) =>
                              checked === true ? [...prev, l.id] : prev.filter((id) => id !== l.id),
                            );
                          }}
                        />
                        <span
                          className={cn(
                            "rounded-sm px-1.5 py-px text-xs font-medium",
                            LABEL_CLASSES[l.color],
                          )}
                        >
                          {l.name}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </PopoverContent>
          </Popover>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${ids}-due`}>Due date</Label>
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              id={`${ids}-due`}
              type="date"
              value={dueDate}
              onChange={(e) => {
                setDueDate(e.target.value);
              }}
              className="w-40"
            />
            {DUE_CHIPS.map((chip) => (
              <Button
                key={chip.label}
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  setDueDate(isoDate(chip.days));
                }}
              >
                {chip.label}
              </Button>
            ))}
            {dueDate ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  setDueDate("");
                }}
              >
                Clear
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor={`${ids}-files`}>Attachments</Label>
            <Button
              id={`${ids}-files`}
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip aria-hidden />
              Add files
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              aria-hidden
              tabIndex={-1}
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </div>
          {files.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Paste a screenshot ({isMac ? "⌘V" : "Ctrl+V"}) or drop files here.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {files.map((f, i) => (
                <li
                  key={`${f.name}-${i}`}
                  className="flex items-center gap-2 rounded-input border px-2 py-1 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatBytes(f.size)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => {
                      setFiles((prev) => prev.filter((_, j) => j !== i));
                    }}
                  >
                    <X aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {error ? (
          <p id={`${ids}-error`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}

        <DialogFooter className="items-center sm:justify-between">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={createAnother}
              onCheckedChange={(checked) => {
                setCreateAnother(checked === true);
              }}
            />
            Create another
          </label>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create ticket"}
            <kbd className="font-mono text-xs opacity-70">{isMac ? "⌘↵" : "Ctrl+↵"}</kbd>
          </Button>
        </DialogFooter>
      </form>
    </AttachmentDropzone>
  );
}
