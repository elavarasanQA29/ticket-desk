import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Paperclip, TriangleAlert, X } from "lucide-react";
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type SubmitEvent,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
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
import type { LabelColor } from "@shared/labels";
import { textToTiptap } from "@shared/tiptap";
import { MicButton } from "@/components/mic-button";
import { LocalAttachmentPreview } from "@/features/attachments/local-attachment-preview";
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
import { Textarea } from "@/components/ui/textarea";
import { AttachmentDropzone } from "@/features/attachments/attachment-dropzone";
import { namePasted } from "@/features/attachments/attachment-utils";
import { uploadFilesWithToast } from "@/features/attachments/upload-queue";
import { useMe } from "@/features/auth/me";
import { apiGet } from "@/lib/api";
import { useDebounced } from "@/lib/hooks/use-debounced";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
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
    // Always one line high, so the hint never moves the form.
    <div aria-live="polite" className="h-5">
      {matches.length > 0 ? (
        <p className="flex h-full items-center gap-x-1 text-xs whitespace-nowrap text-muted-foreground">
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

/** The picked labels on one line: those that fit, then "+N". */
function LabelChips({ labels }: { labels: { id: string; name: string; color: LabelColor }[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [hidden, setHidden] = useState(0);

  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    const count = () => {
      // Chips that don't fit wrap onto lines below, which are cut off.
      const chips = Array.from(row.children) as HTMLElement[];
      setHidden(chips.filter((c) => c.offsetTop !== chips[0]?.offsetTop).length);
    };
    count();
    const observer = new ResizeObserver(count);
    observer.observe(row);
    return () => {
      observer.disconnect();
    };
  }, [labels]);

  return (
    <span className="flex min-w-0 flex-1 items-center gap-1">
      <span ref={ref} className="flex h-4.5 min-w-0 flex-1 flex-wrap gap-1 overflow-hidden">
        {labels.map((l) => (
          <span
            key={l.id}
            className={cn(
              "max-w-full truncate rounded-sm px-1.5 py-px text-xs font-medium",
              LABEL_CLASSES[l.color],
            )}
          >
            {l.name}
          </span>
        ))}
      </span>
      {/* Keeps its width when empty, so counting can't change what fits. */}
      <span className="w-7 shrink-0 text-xs text-muted-foreground">
        {hidden > 0 ? `+${hidden}` : null}
      </span>
    </span>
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
      {/*
        From md up: two columns in a fixed-size pop-up that never scrolls. Below: one scrolling
        column, where the bottom scroll padding keeps focused fields clear of the pinned footer.
      */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] scroll-pb-36 overflow-y-auto sm:max-w-lg md:h-[min(32rem,100dvh-1rem)] md:max-h-none md:max-w-[min(56rem,100%-1rem)] md:scroll-pb-3 md:grid-cols-[minmax(0,1fr)] md:grid-rows-[minmax(23rem,1fr)] md:[@media(max-height:30rem)]:h-[calc(100dvh-0.5rem)] md:[@media(max-height:30rem)]:p-2.5 md:[@media(min-height:40rem)]:h-[36rem]">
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
  // Two columns have their own DOM order, so the keyboard follows what is on screen.
  const wide = useMediaQuery("(min-width: 48rem)");
  const ids = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const projects = useQuery(projectsQuery);
  const members = useQuery(membersQuery);
  const create = useCreateTicket();

  const [projectId, setProjectId] = useState(defaultProjectId ?? "");
  const [type, setType] = useState<TicketType>(defaultTicketType);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const [priority, setPriority] = useState<TicketPriority>("medium");
  const [assigneeId, setAssigneeId] = useState(UNASSIGNED);
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [dueDate, setDueDate] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [createAnother, setCreateAnother] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [descriptionInvalid, setDescriptionInvalid] = useState(false);

  // Keep the newest dictated words in view.
  const dictateDescription = useCallback((value: string) => {
    flushSync(() => {
      setDescription(value);
    });
    const el = descriptionRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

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
      descriptionJson: textToTiptap(description),
    });
    setDescriptionInvalid(false);
    if (!effectiveProjectId) {
      setError("Pick a project.");
      return;
    }
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the form.");
      const inDescription = parsed.error.issues[0]?.path[0] === "descriptionJson";
      setDescriptionInvalid(inDescription);
      (inDescription ? descriptionRef : titleRef).current?.focus();
      return;
    }
    setError(null);
    create.mutate(
      { projectId: effectiveProjectId, body: parsed.data },
      {
        onSuccess: (ticket) => {
          // With the form staying open, keep the toast off the Create button.
          toast.success(
            `Created ${ticket.key}`,
            createAnother ? { position: "bottom-left" } : undefined,
          );
          // The upload needs the ticket id, so files go up now; the modal doesn't wait for them.
          uploadFilesWithToast(
            { ticketId: ticket.id, ticketKey: ticket.key, projectId: ticket.projectId },
            files,
          );
          if (createAnother) {
            setTitle("");
            setDescription("");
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
  const labelNames = selectedLabels.map((l) => l.name).join(", ");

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

  const projectAndType = (
    <div className="grid grid-cols-2 gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${ids}-project`}>Project</Label>
        <Select
          value={effectiveProjectId}
          onValueChange={(v) => {
            setProjectId(v);
            setLabelIds([]);
          }}
        >
          <SelectTrigger
            id={`${ids}-project`}
            className="w-full min-w-0 *:data-[slot=select-value]:min-w-0"
          >
            <SelectValue placeholder={projects.isPending ? "Loading…" : "Pick a project"} />
          </SelectTrigger>
          <SelectContent>
            {(projects.data ?? []).map((p) => (
              <SelectItem key={p.id} value={p.id}>
                <span className="font-mono text-xs text-muted-foreground">{p.key}</span>
                <span className="truncate">{p.name}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${ids}-type`}>Type</Label>
        <Select
          value={type}
          onValueChange={(v) => {
            setType(v as TicketType);
          }}
        >
          <SelectTrigger
            id={`${ids}-type`}
            className="w-full min-w-0 *:data-[slot=select-value]:min-w-0"
          >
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
  );

  const titleField = (
    <div className="flex flex-col gap-1.5 md:[@media(max-height:30rem)]:gap-1">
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
          aria-invalid={error && !descriptionInvalid ? true : undefined}
          aria-describedby={error && !descriptionInvalid ? `${ids}-error` : undefined}
        />
        <MicButton value={title} onChange={setTitle} maxLength={200} />
      </div>
      <SimilarTickets projectId={effectiveProjectId} title={title} />
    </div>
  );

  const descriptionField = (
    <div className="flex flex-col gap-1.5 md:min-h-0 md:flex-1 md:[@media(max-height:30rem)]:gap-1">
      <Label htmlFor={`${ids}-description`}>Description</Label>
      <div className="flex items-start gap-1.5 md:min-h-[4.875rem] md:flex-1">
        <Textarea
          ref={descriptionRef}
          id={`${ids}-description`}
          rows={5}
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            if (error) setError(null);
          }}
          className="field-sizing-fixed min-w-0 resize-none md:h-full md:min-h-0"
          aria-invalid={error && descriptionInvalid ? true : undefined}
          aria-describedby={error && descriptionInvalid ? `${ids}-error` : undefined}
        />
        <MicButton value={description} onChange={dictateDescription} label="Dictate description" />
      </div>
    </div>
  );

  const priorityAndAssignee = (
    <div className="grid grid-cols-2 gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${ids}-priority`}>Priority</Label>
        <Select
          value={priority}
          onValueChange={(v) => {
            setPriority(v as TicketPriority);
          }}
        >
          <SelectTrigger
            id={`${ids}-priority`}
            className="w-full min-w-0 *:data-[slot=select-value]:min-w-0"
          >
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
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${ids}-assignee`}>Assignee</Label>
        <Select value={assigneeId} onValueChange={setAssigneeId}>
          <SelectTrigger
            id={`${ids}-assignee`}
            className="w-full min-w-0 *:data-[slot=select-value]:min-w-0"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
            <SelectItem value={user.id}>
              <span className="truncate">Me ({user.name})</span>
            </SelectItem>
            {others.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                <span className="truncate">{m.name}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );

  const labelsField = (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`${ids}-labels`}>Labels</Label>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            id={`${ids}-labels`}
            type="button"
            variant="outline"
            className="min-w-0 justify-between font-normal"
            title={labelNames || undefined}
            aria-label={labelNames ? `Labels: ${labelNames}` : undefined}
            disabled={!effectiveProjectId}
          >
            {selectedLabels.length === 0 ? (
              <span className="text-muted-foreground">None</span>
            ) : (
              <LabelChips labels={selectedLabels} />
            )}
            <ChevronDown className="text-muted-foreground" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="max-h-(--radix-popover-content-available-height) w-64 overflow-y-auto p-1"
        >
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
  );

  const dueField = (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <Label htmlFor={`${ids}-due`}>Due date</Label>
        {dueDate ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            // Taller than the label: the negative margin stops the row growing.
            className="-my-1.25"
            onClick={() => {
              setDueDate("");
            }}
          >
            Clear
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 md:flex-nowrap">
        <Input
          id={`${ids}-due`}
          type="date"
          value={dueDate}
          onChange={(e) => {
            setDueDate(e.target.value);
          }}
          className="w-40 md:min-w-0 md:shrink"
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
      </div>
    </div>
  );

  const attachmentsField = (
    <div className="flex shrink-0 flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <Label htmlFor={`${ids}-files`}>
          Attachments{files.length > 0 ? ` (${files.length})` : null}
        </Label>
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
        <ul className="flex flex-col gap-1 md:max-h-20 md:overflow-y-auto md:p-0.75 md:[@media(max-height:30rem)]:max-h-[4.875rem] md:[@media(min-height:40rem)]:max-h-40">
          {files.map((f, i) => (
            <li
              key={`${f.name}-${i}`}
              className="flex items-center gap-2 rounded-input border px-2 py-1 text-sm"
            >
              <LocalAttachmentPreview file={f} />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(f.size)}</span>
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
  );

  const errorMessage = error ? (
    <p
      id={`${ids}-error`}
      role="alert"
      title={error}
      className="text-sm text-destructive md:truncate"
    >
      {error}
    </p>
  ) : null;

  return (
    <AttachmentDropzone
      className="md:flex md:min-h-0 md:flex-col"
      onFiles={(picked) => {
        addFiles(picked.map(namePasted));
      }}
    >
      <form
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
        className="flex flex-col gap-4 md:min-h-0 md:flex-1 md:[@media(max-height:30rem)]:gap-2"
      >
        <DialogHeader className="md:flex-row md:items-baseline md:gap-3">
          <DialogTitle>New ticket</DialogTitle>
          <DialogDescription>Only the title is required.</DialogDescription>
        </DialogHeader>

        {wide ? (
          <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[minmax(0,1fr)] gap-4">
            <div className="flex min-h-0 min-w-0 flex-col gap-3 [@media(max-height:30rem)]:gap-1.5">
              {titleField}
              {descriptionField}
              {attachmentsField}
            </div>
            <div className="flex min-w-0 flex-col gap-4 [@media(max-height:30rem)]:gap-3">
              {projectAndType}
              {priorityAndAssignee}
              {labelsField}
              {dueField}
            </div>
          </div>
        ) : (
          <>
            {projectAndType}
            {titleField}
            {descriptionField}
            {priorityAndAssignee}
            {labelsField}
            {dueField}
            {attachmentsField}
          </>
        )}

        {/* Below md: pinned over the dialog's bottom padding, so the rest scrolls behind it. */}
        <div className="sticky -bottom-6 -mx-1 -mt-2 -mb-6 flex flex-col gap-4 bg-background px-1 pt-2 pb-6 md:static md:m-0 md:p-0">
          {wide ? null : errorMessage}

          <DialogFooter className="items-center sm:justify-between">
            <label className="flex shrink-0 items-center gap-2 text-sm">
              <Checkbox
                checked={createAnother}
                onCheckedChange={(checked) => {
                  setCreateAnother(checked === true);
                }}
              />
              Create another
            </label>
            {wide ? <div className="min-w-0 flex-1 text-center">{errorMessage}</div> : null}
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "Creating…" : "Create ticket"}
              <kbd className="font-mono text-xs opacity-70">{isMac ? "⌘↵" : "Ctrl+↵"}</kbd>
            </Button>
          </DialogFooter>
        </div>
      </form>
    </AttachmentDropzone>
  );
}
