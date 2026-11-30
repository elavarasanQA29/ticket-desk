import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderKanban, Pencil, Plus, ShieldAlert, Tag, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type SubmitEvent } from "react";
import { toast } from "sonner";
import { LABEL_COLORS, type LabelColor } from "@shared/labels";
import { labelSchema, type LabelDto, type Project } from "@shared/schemas";
import { ErrorState } from "@/components/error-state";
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
import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { isAdmin, useMe } from "@/features/auth/me";
import { readLastProject } from "@/features/board/last-project";
import { labelsQuery, projectsQuery } from "@/features/board/queries";
import { LABEL_CLASSES } from "@/features/board/ticket-meta";
import { apiDelete, apiPatch, apiPost } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { z } from "zod";
import { SettingsNav } from "./settings-nav";

const okSchema = z.object({ ok: z.literal(true) });
const colorName = (c: LabelColor) => c.charAt(0).toUpperCase() + c.slice(1);

/** `/settings/labels` — Admins add, rename, recolour and delete each project's labels (§6.8). */
export function LabelsPage() {
  const { role } = useMe();
  const projects = useQuery(projectsQuery);
  const params = useSearchParams();
  const router = useRouter();

  if (!isAdmin(role)) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
        <ShieldAlert className="size-6 text-muted-foreground" aria-hidden />
        <h1 className="text-lg font-semibold tracking-tight">Admins only</h1>
        <p className="text-muted-foreground">Only admins can manage labels.</p>
      </div>
    );
  }

  // `?project=WEB` picks the project; else the last board you opened; else the first project.
  const list = projects.data ?? [];
  const wanted = (params.get("project") ?? readLastProject() ?? "").toUpperCase();
  const project = list.find((p) => p.key === wanted) ?? list[0];

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
      <div>
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Settings
        </p>
        <h1 className="text-xl font-semibold tracking-tight">Labels</h1>
      </div>
      <SettingsNav />

      {projects.isPending ? (
        <ListSkeleton />
      ) : projects.isError ? (
        <ErrorState
          title="Couldn't load projects"
          error={projects.error}
          onRetry={() => void projects.refetch()}
        />
      ) : !project ? (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <FolderKanban className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-muted-foreground">Labels belong to a project. Create one first.</p>
          <Button asChild variant="outline" size="sm">
            <Link href="/projects">Go to projects</Link>
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="labels-project">Project</Label>
            <Select
              value={project.key}
              onValueChange={(key) => {
                router.replace(`/settings/labels?project=${encodeURIComponent(key)}`);
              }}
            >
              <SelectTrigger id="labels-project" className="w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {list.map((p) => (
                  <SelectItem key={p.id} value={p.key}>
                    <span className="font-mono text-xs text-muted-foreground">{p.key}</span>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <ProjectLabels key={project.id} project={project} />
        </>
      )}
    </div>
  );
}

/** After any label change: refresh labels, boards and open tickets that show them. */
function useInvalidateLabels(projectId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.labels(projectId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.boards(projectId) }),
      queryClient.invalidateQueries({ queryKey: ["ticket"] }),
      queryClient.invalidateQueries({ queryKey: queryKeys.myWork }),
    ]);
}

function ProjectLabels({ project }: { project: Project }) {
  const labels = useQuery(labelsQuery(project.id));
  const [editing, setEditing] = useState<LabelDto | null>(null);
  const [deleting, setDeleting] = useState<LabelDto | null>(null);

  return (
    <section aria-labelledby="labels-heading" className="flex flex-col gap-3">
      <h2 id="labels-heading" className="font-medium">
        {project.name} labels{" "}
        {labels.data ? <span className="text-muted-foreground">· {labels.data.length}</span> : null}
      </h2>

      <CreateLabelForm projectId={project.id} />

      <div className="rounded-card border bg-surface">
        {labels.isPending ? (
          <ListSkeleton />
        ) : labels.isError ? (
          <ErrorState
            title="Couldn't load labels"
            error={labels.error}
            onRetry={() => void labels.refetch()}
          />
        ) : labels.data.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-8 text-center">
            <Tag className="size-5 text-muted-foreground" aria-hidden />
            <p className="text-muted-foreground">No labels yet. Add the first one above.</p>
          </div>
        ) : (
          <ul className="divide-y">
            {labels.data.map((l) => (
              <li key={l.id} className="flex items-center gap-3 px-3 py-2">
                <LabelPill name={l.name} color={l.color} />
                <span className="text-xs text-muted-foreground">{colorName(l.color)}</span>
                <div className="ml-auto flex gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Edit label ${l.name}`}
                    onClick={() => {
                      setEditing(l);
                    }}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete label ${l.name}`}
                    onClick={() => {
                      setDeleting(l);
                    }}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <EditLabelDialog
        projectId={project.id}
        label={editing}
        onClose={() => {
          setEditing(null);
        }}
      />
      <DeleteLabelDialog
        projectId={project.id}
        label={deleting}
        onClose={() => {
          setDeleting(null);
        }}
      />
    </section>
  );
}

function CreateLabelForm({ projectId }: { projectId: string }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<LabelColor>("blue");
  const invalidate = useInvalidateLabels(projectId);

  const create = useMutation({
    mutationFn: (body: { name: string; color: LabelColor }) =>
      apiPost(`/api/projects/${projectId}/labels`, labelSchema, body),
    onSuccess: (label) => {
      toast.success(`Label “${label.name}” added.`);
      setName("");
    },
    onError: (err) => {
      toast.error(err.message);
    },
    onSettled: invalidate,
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || create.isPending) return;
    create.mutate({ name: trimmed, color });
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-card border bg-surface p-3"
      aria-label="Add a label"
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <Label htmlFor="new-label-name">New label</Label>
          <Input
            id="new-label-name"
            value={name}
            maxLength={30}
            placeholder="e.g. backend"
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </div>
        <LabelPill name={name.trim() || "Preview"} color={color} />
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          <Plus aria-hidden />
          {create.isPending ? "Adding…" : "Add label"}
        </Button>
      </div>
      <ColorPicker name="new-label-color" value={color} onChange={setColor} />
    </form>
  );
}

function EditLabelDialog({
  projectId,
  label,
  onClose,
}: {
  projectId: string;
  label: LabelDto | null;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={label !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        {label ? (
          <EditLabelForm key={label.id} projectId={projectId} label={label} onDone={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function EditLabelForm({
  projectId,
  label,
  onDone,
}: {
  projectId: string;
  label: LabelDto;
  onDone: () => void;
}) {
  const [name, setName] = useState(label.name);
  const [color, setColor] = useState<LabelColor>(label.color);
  const invalidate = useInvalidateLabels(projectId);

  const update = useMutation({
    mutationFn: (body: { name?: string; color?: LabelColor }) =>
      apiPatch(`/api/labels/${label.id}`, labelSchema, body),
    onSuccess: () => {
      toast.success("Label saved.");
      onDone();
    },
    onError: (err) => {
      toast.error(err.message);
    },
    onSettled: invalidate,
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || update.isPending) return;
    const body = {
      ...(trimmed !== label.name && { name: trimmed }),
      ...(color !== label.color && { color }),
    };
    if (Object.keys(body).length === 0) {
      onDone();
      return;
    }
    update.mutate(body);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Edit label</DialogTitle>
        <DialogDescription>Changes show on every ticket that has this label.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="edit-label-name">Name</Label>
        <Input
          id="edit-label-name"
          value={name}
          maxLength={30}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </div>
      <ColorPicker name="edit-label-color" value={color} onChange={setColor} />
      <div>
        <LabelPill name={name.trim() || label.name} color={color} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim() || update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function DeleteLabelDialog({
  projectId,
  label,
  onClose,
}: {
  projectId: string;
  label: LabelDto | null;
  onClose: () => void;
}) {
  const invalidate = useInvalidateLabels(projectId);
  const remove = useMutation({
    mutationFn: (l: LabelDto) => apiDelete(`/api/labels/${l.id}`, okSchema),
    onSuccess: (_res, l) => {
      toast.success(`Label “${l.name}” deleted.`);
      onClose();
    },
    onError: (err) => {
      toast.error(err.message);
    },
    onSettled: invalidate,
  });

  return (
    <AlertDialog
      open={label !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{label?.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            It will be removed from every ticket that has it. This can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={(e) => {
              // Keep the dialog open until the server answers.
              e.preventDefault();
              if (label) remove.mutate(label);
            }}
          >
            {remove.isPending ? "Deleting…" : "Delete label"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The 10 palette colours as radio buttons (arrow keys move between them). */
function ColorPicker({
  name,
  value,
  onChange,
}: {
  name: string;
  value: LabelColor;
  onChange: (color: LabelColor) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">Colour</legend>
      <div className="flex flex-wrap gap-1.5">
        {LABEL_COLORS.map((c) => (
          <label key={c} className="relative cursor-pointer" title={colorName(c)}>
            <input
              type="radio"
              name={name}
              value={c}
              checked={value === c}
              onChange={() => {
                onChange(c);
              }}
              className="peer sr-only"
            />
            <span className="sr-only">{colorName(c)}</span>
            <span
              aria-hidden
              className={cn(
                "flex size-7 items-center justify-center rounded-full text-[11px] font-semibold ring-offset-2 ring-offset-background transition-shadow peer-checked:ring-2 peer-checked:ring-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
                LABEL_CLASSES[c],
              )}
            >
              Aa
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function LabelPill({ name, color }: { name: string; color: LabelColor }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 max-w-48 items-center truncate rounded px-2 text-xs font-medium",
        LABEL_CLASSES[color],
      )}
    >
      {name}
    </span>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col divide-y" aria-busy="true">
      <span className="sr-only">Loading…</span>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-2.5">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-3 w-12" />
        </div>
      ))}
    </div>
  );
}
