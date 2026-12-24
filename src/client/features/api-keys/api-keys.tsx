import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { useRef, useState, type SubmitEvent } from "react";
import { toast } from "sonner";
import { okResponseSchema } from "@shared/api";
import {
  allApiKeysResponseSchema,
  apiKeysResponseSchema,
  createApiKeyBodySchema,
  createApiKeyResponseSchema,
  type ApiKeyMetadata,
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SettingsNav } from "@/features/admin/settings-nav";
import { isAdmin, useMe } from "@/features/auth/me";
import { formatDateTime } from "@/features/ticket/ticket-utils";
import { apiDelete, apiGet, apiPost } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const PATH = "/api/api-keys";
const focusInput = (input: HTMLInputElement | null) => input?.focus();

/** Revoke a key (own key, or any key for admins). Refreshes both key lists. */
function useRevokeKey() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`${PATH}/${id}`, okResponseSchema),
    onSuccess: () => {
      toast.success("API key revoked.");
      return queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys });
    },
    onError: (err) => toast.error(err.message),
  });
}

function RevokeKeyButton({ apiKey }: { apiKey: ApiKeyMetadata }) {
  const revoke = useRevokeKey();
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={`Revoke ${apiKey.name}`}
          disabled={revoke.isPending}
        >
          Revoke
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Revoke API key?</AlertDialogTitle>
          <AlertDialogDescription>
            Tools using “{apiKey.name}” will lose access immediately.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              revoke.mutate(apiKey.id);
            }}
          >
            Revoke key
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function KeyListStates({
  query,
  children,
}: {
  query: { isPending: boolean; isError: boolean; error: Error | null; refetch: () => unknown };
  children: React.ReactNode;
}) {
  if (query.isPending) {
    return (
      <div className="grid gap-3" aria-busy="true" aria-label="Loading API keys" role="status">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <ErrorState
        title="Couldn't load API keys"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  return children;
}

const lastUsed = (key: ApiKeyMetadata) =>
  key.lastUsedAt === null ? "Never" : formatDateTime(key.lastUsedAt);
const accessLabel = (key: ApiKeyMetadata) => (key.bugWorkflow ? "Bug workflow" : "Bug logging");

/** Profile → API keys: create, list and revoke your own keys. */
export function MyApiKeys() {
  const queryClient = useQueryClient();
  const keys = useQuery({
    queryKey: queryKeys.apiKeysMine,
    queryFn: ({ signal }) => apiGet(PATH, apiKeysResponseSchema, { signal }),
  });
  const [name, setName] = useState("");
  const [bugWorkflow, setBugWorkflow] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  async function create(e: SubmitEvent) {
    e.preventDefault();
    if (creating) return;
    const input = createApiKeyBodySchema.safeParse({ name, bugWorkflow });
    if (!input.success) {
      setCreateError(input.error.issues[0]?.message ?? "Check the key name.");
      return;
    }
    setCreateError(null);
    setCreating(true);
    try {
      // Keep the raw key in this screen's local state only: it is never fetched again.
      const result = await apiPost(PATH, createApiKeyResponseSchema, input.data);
      setRevealedKey(result.key);
      setName("");
      setBugWorkflow(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys });
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Couldn't create the API key.");
    } finally {
      setCreating(false);
    }
  }

  async function copyKey(key: string) {
    try {
      await navigator.clipboard.writeText(key);
      toast.success("API key copied.");
    } catch {
      toast.error("Couldn't copy the key. Select and copy it from the field.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {revealedKey ? (
        <div className="flex flex-col gap-3 rounded-card border bg-surface p-4">
          <Label htmlFor="new-api-key">New API key</Label>
          <p id="new-api-key-help" className="text-sm text-muted-foreground">
            Copy your key now. It’s shown only once.
          </p>
          <Input
            id="new-api-key"
            aria-describedby="new-api-key-help"
            value={revealedKey}
            readOnly
            ref={focusInput}
            className="font-mono"
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => void copyKey(revealedKey)}>
              Copy key
            </Button>
            <Button
              onClick={() => {
                setRevealedKey(null);
                requestAnimationFrame(() => nameInput.current?.focus());
              }}
            >
              Done
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void create(e)} className="flex flex-col gap-2">
          <Label htmlFor="api-key-name">Key name</Label>
          <div className="flex flex-wrap items-start gap-2">
            <Input
              ref={nameInput}
              id="api-key-name"
              className="min-w-40 flex-1"
              placeholder="API key"
              required
              maxLength={80}
              value={name}
              aria-invalid={Boolean(createError)}
              aria-describedby={createError ? "api-key-create-error" : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setCreateError(null);
              }}
              readOnly={creating}
            />
            <Button type="submit" disabled={creating}>
              {creating ? "Creating…" : "Create API key"}
            </Button>
          </div>
          <div className="grid gap-1">
            <div className="flex items-center gap-2">
              <Checkbox
                id="api-key-bug-workflow"
                checked={bugWorkflow}
                disabled={creating}
                aria-describedby="api-key-bug-workflow-help"
                onCheckedChange={(checked) => {
                  setBugWorkflow(checked === true);
                }}
              />
              <Label htmlFor="api-key-bug-workflow">Bug workflow access</Label>
            </div>
            <p id="api-key-bug-workflow-help" className="text-sm text-muted-foreground">
              Lets the key read, edit, comment on, claim, and send bugs to review. Without it, the
              key can only file bugs.
            </p>
          </div>
          {createError ? (
            <p id="api-key-create-error" role="alert" className="text-sm text-destructive">
              {createError}
            </p>
          ) : null}
        </form>
      )}
      <KeyListStates query={keys}>
        {keys.data?.keys.length === 0 ? (
          <p className="text-sm text-muted-foreground">You have no API keys yet.</p>
        ) : (
          <div className="rounded-card border bg-surface">
            <Table aria-label="Your API keys">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Name</TableHead>
                  <TableHead scope="col">Access</TableHead>
                  <TableHead scope="col">Created</TableHead>
                  <TableHead scope="col">Last used</TableHead>
                  <TableHead scope="col" className="text-right">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {keys.data?.keys.map((key) => (
                  <TableRow key={key.id}>
                    <TableCell className="max-w-48 wrap-break-word whitespace-normal">
                      {key.name}
                    </TableCell>
                    <TableCell>{accessLabel(key)}</TableCell>
                    <TableCell>{formatDateTime(key.createdAt)}</TableCell>
                    <TableCell>{lastUsed(key)}</TableCell>
                    <TableCell className="text-right">
                      <RevokeKeyButton apiKey={key} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </KeyListStates>
    </div>
  );
}

/** `/settings/api-keys` — admins see and revoke every key in the organization. */
export function AllApiKeysPage() {
  const { role } = useMe();
  if (!isAdmin(role)) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
        <ShieldAlert className="size-6 text-muted-foreground" aria-hidden />
        <h1 className="text-lg font-semibold tracking-tight">Admins only</h1>
        <p className="text-muted-foreground">
          Only admins can see everyone’s API keys. Manage your own keys in your Profile.
        </p>
      </div>
    );
  }
  return <AllApiKeys />;
}

function AllApiKeys() {
  const keys = useQuery({
    queryKey: queryKeys.apiKeysAll,
    queryFn: ({ signal }) => apiGet(`${PATH}/all`, allApiKeysResponseSchema, { signal }),
  });
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
      <div>
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Settings
        </p>
        <h1 className="text-xl font-semibold tracking-tight">API Keys</h1>
        <p className="text-muted-foreground">
          Every active key in the workspace. People create their own keys in their Profile.
        </p>
      </div>
      <SettingsNav />
      <KeyListStates query={keys}>
        {keys.data?.keys.length === 0 ? (
          <p className="rounded-card border bg-surface p-4 text-sm text-muted-foreground">
            No API keys yet.
          </p>
        ) : (
          <div className="rounded-card border bg-surface">
            <Table aria-label="All API keys">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Name</TableHead>
                  <TableHead scope="col">Access</TableHead>
                  <TableHead scope="col">Owner</TableHead>
                  <TableHead scope="col">Created</TableHead>
                  <TableHead scope="col">Last used</TableHead>
                  <TableHead scope="col" className="text-right">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {keys.data?.keys.map((key) => (
                  <TableRow key={key.id}>
                    <TableCell className="max-w-48 wrap-break-word whitespace-normal">
                      {key.name}
                    </TableCell>
                    <TableCell>{accessLabel(key)}</TableCell>
                    <TableCell>{key.owner.name}</TableCell>
                    <TableCell>{formatDateTime(key.createdAt)}</TableCell>
                    <TableCell>{lastUsed(key)}</TableCell>
                    <TableCell className="text-right">
                      <RevokeKeyButton apiKey={key} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </KeyListStates>
    </div>
  );
}
