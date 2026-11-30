import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, MoreHorizontal, ShieldAlert, UserMinus, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { membersResponseSchema, type Member, type Role } from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { isAdmin, useMe } from "@/features/auth/me";
import { apiGet } from "@/lib/api";
import { authClient, unwrap } from "@/lib/auth-client";
import { queryKeys } from "@/lib/query-keys";
import { copyInviteLink } from "./invite-link";
import { InviteDialog, RemoveMemberDialog, SetPasswordDialog } from "./member-dialogs";
import { SettingsNav } from "./settings-nav";

const ROLE_LABEL: Record<Role, string> = { owner: "Owner", admin: "Admin", member: "Member" };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

export function MembersPage() {
  const { role, organization } = useMe();
  const [inviteOpen, setInviteOpen] = useState(false);

  if (!isAdmin(role)) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
        <ShieldAlert className="size-6 text-muted-foreground" aria-hidden />
        <h1 className="text-lg font-semibold tracking-tight">Admins only</h1>
        <p className="text-muted-foreground">Only admins can manage members.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-8 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Settings
          </p>
          <h1 className="text-xl font-semibold tracking-tight">Members</h1>
        </div>
        <Button
          onClick={() => {
            setInviteOpen(true);
          }}
        >
          <UserPlus aria-hidden />
          Invite
        </Button>
      </div>
      <SettingsNav />

      <MembersSection />
      <InvitationsSection organizationId={organization.id} />

      <InviteDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        organizationId={organization.id}
      />
    </div>
  );
}

// ---------- Members ----------

function MembersSection() {
  const me = useMe();
  const queryClient = useQueryClient();
  const [passwordFor, setPasswordFor] = useState<Member | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);

  const members = useQuery({
    queryKey: queryKeys.members,
    queryFn: ({ signal }) => apiGet("/api/members", membersResponseSchema, { signal }),
  });

  const changeRole = useMutation({
    mutationFn: ({ member, role }: { member: Member; role: "admin" | "member" }) =>
      unwrap(
        authClient.organization.updateMemberRole({
          memberId: member.memberId,
          role,
          organizationId: me.organization.id,
        }),
      ),
    onSuccess: (_data, { member, role }) => {
      toast.success(`${member.name} is now ${role === "admin" ? "an Admin" : "a Member"}.`);
    },
    onError: (err) => {
      toast.error(err.message);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.members }),
  });

  /** Owners can't be changed here, and nobody edits their own row. */
  const canManage = (m: Member) => m.role !== "owner" && m.id !== me.user.id;

  return (
    <section aria-labelledby="members-heading" className="flex flex-col gap-3">
      <h2 id="members-heading" className="font-medium">
        People{" "}
        {members.data ? (
          <span className="text-muted-foreground">· {members.data.members.length}</span>
        ) : null}
      </h2>
      <div className="rounded-card border bg-surface">
        {members.isPending ? (
          <TableSkeleton rows={3} />
        ) : members.isError ? (
          <ErrorState message={members.error.message} onRetry={() => void members.refetch()} />
        ) : members.data.members.length === 0 ? (
          <p className="p-6 text-center text-muted-foreground">No members yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead className="w-36">Role</TableHead>
                <TableHead className="hidden w-32 sm:table-cell">Joined</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.data.members.map((m) => (
                <TableRow key={m.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <UserAvatar user={m} />
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {m.name}
                          {m.id === me.user.id ? (
                            <span className="font-normal text-muted-foreground"> (you)</span>
                          ) : null}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">{m.email}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    {canManage(m) ? (
                      <Select
                        value={m.role}
                        disabled={changeRole.isPending}
                        onValueChange={(v) => {
                          const role = v === "admin" ? "admin" : "member";
                          if (role !== m.role) changeRole.mutate({ member: m, role });
                        }}
                      >
                        <SelectTrigger size="sm" aria-label={`Role for ${m.name}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="member">Member</SelectItem>
                          <SelectItem value="admin">Admin</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : (
                      <Badge variant={m.role === "member" ? "outline" : "secondary"}>
                        {ROLE_LABEL[m.role]}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground sm:table-cell">
                    {dateFormat.format(m.joinedAt)}
                  </TableCell>
                  <TableCell>
                    {canManage(m) ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Actions for ${m.name}`}
                          >
                            <MoreHorizontal aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={() => {
                              setPasswordFor(m);
                            }}
                          >
                            <KeyRound aria-hidden />
                            Set temporary password
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              setRemoving(m);
                            }}
                          >
                            <UserMinus aria-hidden />
                            Remove from workspace
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      <SetPasswordDialog
        member={passwordFor}
        onClose={() => {
          setPasswordFor(null);
        }}
      />
      <RemoveMemberDialog
        member={removing}
        onClose={() => {
          setRemoving(null);
        }}
      />
    </section>
  );
}

// ---------- Pending invitations ----------

function InvitationsSection({ organizationId }: { organizationId: string }) {
  const queryClient = useQueryClient();

  const invitations = useQuery({
    queryKey: queryKeys.invitations,
    queryFn: async () => {
      const all = await unwrap(
        authClient.organization.listInvitations({ query: { organizationId } }),
      );
      const now = Date.now();
      return all
        .filter((i) => i.status === "pending" && new Date(i.expiresAt).getTime() > now)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    },
  });

  const revoke = useMutation({
    mutationFn: (invitationId: string) =>
      unwrap(authClient.organization.cancelInvitation({ invitationId })),
    onSuccess: () => {
      toast.success("Invite revoked. The link no longer works.");
    },
    onError: (err) => {
      toast.error(err.message);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations }),
  });

  return (
    <section aria-labelledby="invites-heading" className="flex flex-col gap-3">
      <h2 id="invites-heading" className="font-medium">
        Pending invites
      </h2>
      <div className="rounded-card border bg-surface">
        {invitations.isPending ? (
          <TableSkeleton rows={2} />
        ) : invitations.isError ? (
          <ErrorState
            message={invitations.error.message}
            onRetry={() => void invitations.refetch()}
          />
        ) : invitations.data.length === 0 ? (
          <p className="p-6 text-center text-muted-foreground">
            No pending invites. Use <span className="font-medium text-foreground">Invite</span> to
            add a teammate.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead className="w-28">Role</TableHead>
                <TableHead className="hidden w-32 sm:table-cell">Expires</TableHead>
                <TableHead className="w-24">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.data.map((inv) => (
                <TableRow key={inv.id}>
                  <TableCell className="max-w-0 truncate">{inv.email}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{inv.role === "admin" ? "Admin" : "Member"}</Badge>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground sm:table-cell">
                    {dateFormat.format(new Date(inv.expiresAt))}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Copy invite link for ${inv.email}`}
                        title="Copy invite link"
                        onClick={() => void copyInviteLink(inv.id)}
                      >
                        <Copy aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Revoke invite for ${inv.email}`}
                        title="Revoke invite"
                        disabled={revoke.isPending}
                        onClick={() => {
                          revoke.mutate(inv.id);
                        }}
                      >
                        <X aria-hidden />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </section>
  );
}

// ---------- States ----------

function TableSkeleton({ rows }: { rows: number }) {
  return (
    <div className="flex flex-col divide-y" aria-busy="true">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 p-3">
          <Skeleton className="size-7 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-56" />
          </div>
          <Skeleton className="h-7 w-24" />
        </div>
      ))}
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 p-6 text-center" role="alert">
      <p className="text-muted-foreground">Couldn't load this list. {message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}
