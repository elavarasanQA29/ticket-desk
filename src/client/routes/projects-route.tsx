import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, FolderKanban, MoreHorizontal, Pencil, Plus } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  projectSchema,
  projectsResponseSchema,
  type CreateProjectBody,
  type Project,
  type UpdateProjectBody,
} from "@shared/schemas";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { isAdmin, useMe } from "@/features/auth/me";
import { projectsQuery } from "@/features/board/queries";
import { apiGet, apiPatch, apiPost } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const archivedProjectsQuery = queryOptions({
  queryKey: queryKeys.archivedProjects,
  queryFn: ({ signal }) => apiGet("/api/projects?archived=1", projectsResponseSchema, { signal }),
  select: (data) => data.projects,
});

/** `/projects` — every active project. Admins also create, edit, archive and restore (§5.6). */
export function ProjectsRoute() {
  const { role } = useMe();
  const admin = isAdmin(role);
  const projects = useQuery(projectsQuery);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);
  const [archiving, setArchiving] = useState<Project | null>(null);

  const openCreate = () => {
    setCreating(true);
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold tracking-tight">Projects</h1>
        {admin ? (
          <Button size="sm" onClick={openCreate}>
            <Plus aria-hidden />
            New project
          </Button>
        ) : null}
      </div>
      {projects.isPending ? (
        <ul className="grid gap-3 sm:grid-cols-2" aria-busy="true" aria-label="Loading projects">
          {[0, 1].map((i) => (
            <li key={i}>
              <Skeleton className="h-20 rounded-card" />
            </li>
          ))}
        </ul>
      ) : projects.isError ? (
        <ErrorState
          title="Couldn't load projects"
          error={projects.error}
          onRetry={() => void projects.refetch()}
        />
      ) : projects.data.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-card border border-dashed px-6 py-12 text-center">
          <FolderKanban className="size-6 text-muted-foreground" aria-hidden />
          {admin ? (
            <>
              <p className="text-muted-foreground">No projects yet. Create the first one.</p>
              <Button variant="outline" size="sm" onClick={openCreate}>
                <Plus aria-hidden />
                New project
              </Button>
            </>
          ) : (
            <p className="text-muted-foreground">No projects yet. Ask an admin to create one.</p>
          )}
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {projects.data.map((project) => (
            <li key={project.id} className="relative">
              <Link
                href={`/p/${project.key}`}
                className="flex h-full flex-col gap-1 rounded-card border bg-surface p-4 pr-12 transition-shadow hover:shadow-hover"
              >
                <span className="flex items-center gap-2">
                  <span className="rounded-sm bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                    {project.key}
                  </span>
                  <span className="truncate font-medium">{project.name}</span>
                </span>
                {project.description ? (
                  <span className="line-clamp-2 text-muted-foreground">{project.description}</span>
                ) : null}
              </Link>
              {admin ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="absolute top-3 right-3"
                      aria-label={`Actions for project ${project.name}`}
                    >
                      <MoreHorizontal aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => {
                        setEditing(project);
                      }}
                    >
                      <Pencil aria-hidden />
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        setArchiving(project);
                      }}
                    >
                      <Archive aria-hidden />
                      Archive
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {admin ? <ArchivedProjects /> : null}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="sm:max-w-md">
          {creating ? (
            <CreateProjectForm
              onDone={() => {
                setCreating(false);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          {editing ? (
            <EditProjectForm
              key={editing.id}
              project={editing}
              onDone={() => {
                setEditing(null);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
      <ArchiveProjectDialog
        project={archiving}
        onClose={() => {
          setArchiving(null);
        }}
      />
    </div>
  );
}

/** PATCH a project, then refresh both project lists (the switcher reads the active one). */
function useUpdateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateProjectBody }) =>
      apiPatch(`/api/projects/${id}`, projectSchema, body),
    onError: (err) => {
      toast.error(err.message);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.projects }),
  });
}

function CreateProjectForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const create = useMutation({
    mutationFn: (body: CreateProjectBody) => apiPost("/api/projects", projectSchema, body),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects });
      toast.success(`Project ${project.key} created.`);
      onDone();
      router.push(`/p/${project.key}`);
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  const keyOk = /^[A-Z]{2,6}$/.test(key);
  const canSubmit = keyOk && name.trim() !== "" && !create.isPending;

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    create.mutate({ key, name: name.trim(), description: description.trim() || undefined });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>New project</DialogTitle>
        <DialogDescription>Each project gets its own board.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-name">Name</Label>
        <Input
          id="project-name"
          value={name}
          maxLength={80}
          placeholder="e.g. Quality"
          autoFocus
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-key">Key</Label>
        <Input
          id="project-key"
          value={key}
          maxLength={6}
          placeholder="e.g. QA"
          className="font-mono uppercase"
          aria-describedby="project-key-hint"
          onChange={(e) => {
            setKey(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""));
          }}
        />
        <p id="project-key-hint" className="text-xs text-muted-foreground">
          2–6 letters. Tickets will be {key || "KEY"}-1, {key || "KEY"}-2… It can't be changed
          later.
        </p>
      </div>
      <DescriptionField value={description} onChange={setDescription} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          {create.isPending ? "Creating…" : "Create project"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function EditProjectForm({ project, onDone }: { project: Project; onDone: () => void }) {
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? "");
  const update = useUpdateProject();

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedDescription = description.trim();
    if (!trimmedName || update.isPending) return;
    const body: UpdateProjectBody = {
      ...(trimmedName !== project.name && { name: trimmedName }),
      ...(trimmedDescription !== (project.description ?? "") && {
        description: trimmedDescription || null,
      }),
    };
    if (Object.keys(body).length === 0) {
      onDone();
      return;
    }
    update.mutate(
      { id: project.id, body },
      {
        onSuccess: () => {
          toast.success("Project saved.");
          onDone();
        },
      },
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Edit project</DialogTitle>
        <DialogDescription>
          The key <span className="font-mono">{project.key}</span> can't be changed.
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="edit-project-name">Name</Label>
        <Input
          id="edit-project-name"
          value={name}
          maxLength={80}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </div>
      <DescriptionField value={description} onChange={setDescription} />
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

function DescriptionField({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="project-description">
        Description <span className="font-normal text-muted-foreground">(optional)</span>
      </Label>
      <Textarea
        id="project-description"
        value={value}
        maxLength={500}
        rows={3}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </div>
  );
}

function ArchiveProjectDialog({
  project,
  onClose,
}: {
  project: Project | null;
  onClose: () => void;
}) {
  const update = useUpdateProject();

  return (
    <AlertDialog
      open={project !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Archive {project?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Its board is hidden for everyone. Tickets are kept, and you can restore it any time from
            “Archived projects”.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={update.isPending}
            onClick={(e) => {
              // Keep the dialog open until the server answers.
              e.preventDefault();
              if (!project) return;
              update.mutate(
                { id: project.id, body: { archived: true } },
                {
                  onSuccess: () => {
                    toast.success(`Project ${project.key} archived.`);
                    onClose();
                  },
                },
              );
            }}
          >
            {update.isPending ? "Archiving…" : "Archive project"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Admins only: a closed section that loads archived projects when opened. */
function ArchivedProjects() {
  const [open, setOpen] = useState(false);
  const archived = useQuery({ ...archivedProjectsQuery, enabled: open });
  const update = useUpdateProject();

  return (
    <section aria-labelledby="archived-heading" className="flex flex-col gap-3 pt-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="archived-heading" className="font-medium">
          Archived projects
        </h2>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls="archived-list"
          onClick={() => {
            setOpen((o) => !o);
          }}
        >
          {open ? "Hide" : "Show"}
        </Button>
      </div>
      {open ? (
        <div id="archived-list" className="rounded-card border bg-surface">
          {archived.isPending ? (
            <div className="flex flex-col divide-y" aria-busy="true">
              <span className="sr-only">Loading…</span>
              {[0, 1].map((i) => (
                <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                  <Skeleton className="h-5 w-10" />
                  <Skeleton className="h-4 w-32" />
                </div>
              ))}
            </div>
          ) : archived.isError ? (
            <ErrorState
              title="Couldn't load archived projects"
              error={archived.error}
              onRetry={() => void archived.refetch()}
            />
          ) : archived.data.length === 0 ? (
            <p className="p-6 text-center text-muted-foreground">No archived projects.</p>
          ) : (
            <ul className="divide-y">
              {archived.data.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="rounded-sm bg-surface-2 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                    {p.key}
                  </span>
                  <span className="truncate">{p.name}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                    disabled={update.isPending}
                    onClick={() => {
                      update.mutate(
                        { id: p.id, body: { archived: false } },
                        {
                          onSuccess: () => {
                            toast.success(`Project ${p.key} restored.`);
                          },
                        },
                      );
                    }}
                  >
                    <ArchiveRestore aria-hidden />
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
