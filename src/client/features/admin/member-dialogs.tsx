import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import { toast } from "sonner";
import { okResponseSchema } from "@shared/api";
import { PASSWORD_MIN, type AssignableRole, type Member } from "@shared/schemas";
import { FormError } from "@/features/auth/auth-layout";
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
import { apiDelete, apiPost } from "@/lib/api";
import { authClient, unwrap } from "@/lib/auth-client";
import { queryKeys } from "@/lib/query-keys";
import { copyInviteLink, inviteLink } from "./invite-link";

// ---------- Invite ----------

export function InviteDialog({
  open,
  onOpenChange,
  organizationId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  organizationId: string;
}) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AssignableRole>("member");
  const [copied, setCopied] = useState(false);

  const invite = useMutation({
    mutationFn: () =>
      unwrap(authClient.organization.inviteMember({ email: email.trim(), role, organizationId })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.invitations }),
  });

  function reset() {
    setEmail("");
    setRole("member");
    setCopied(false);
    invite.reset();
  }

  function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    invite.mutate();
  }

  async function onCopy(id: string) {
    await copyInviteLink(id);
    setCopied(true);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="sm:max-w-md">
        {invite.isSuccess ? (
          <>
            <DialogHeader>
              <DialogTitle>Invite created</DialogTitle>
              <DialogDescription>
                Send this link to {invite.data.email}. It works once and expires in 7 days.
              </DialogDescription>
            </DialogHeader>
            <div className="flex gap-2">
              <Input
                readOnly
                aria-label="Invite link"
                value={inviteLink(invite.data.id)}
                onFocus={(e) => {
                  e.currentTarget.select();
                }}
                className="font-mono text-xs"
              />
              <Button
                variant="outline"
                size="icon"
                aria-label="Copy invite link"
                onClick={() => void onCopy(invite.data.id)}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              </Button>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={reset}>
                Invite someone else
              </Button>
              <Button
                onClick={() => {
                  onOpenChange(false);
                  reset();
                }}
              >
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
            <DialogHeader>
              <DialogTitle>Invite a teammate</DialogTitle>
              <DialogDescription>You'll get a link to send them.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="invite-email">Email</Label>
              <Input
                id="invite-email"
                type="email"
                autoComplete="off"
                required
                autoFocus
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="invite-role">Role</Label>
              <Select
                value={role}
                onValueChange={(v) => {
                  setRole(v === "admin" ? "admin" : "member");
                }}
              >
                <SelectTrigger id="invite-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="member">Member</SelectItem>
                  <SelectItem value="admin">Admin</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <FormError message={invite.isError ? invite.error.message : null} />
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  onOpenChange(false);
                  reset();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={invite.isPending || !email.trim()}>
                {invite.isPending ? "Creating…" : "Create invite link"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------- Temporary password ----------

export function SetPasswordDialog({
  member,
  onClose,
}: {
  member: Member | null;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");

  const setPasswordMutation = useMutation({
    mutationFn: (m: Member) =>
      apiPost(`/api/members/${encodeURIComponent(m.id)}/password`, okResponseSchema, {
        password,
      }),
    onSuccess: (_data, m) => {
      toast.success(`Temporary password set for ${m.name}. Their other sessions were logged out.`);
      close();
    },
  });

  function close() {
    setPassword("");
    setPasswordMutation.reset();
    onClose();
  }

  return (
    <Dialog
      open={member !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (member) setPasswordMutation.mutate(member);
          }}
        >
          <DialogHeader>
            <DialogTitle>Set a temporary password</DialogTitle>
            <DialogDescription>
              For {member?.name}. Share it with them privately. They'll be logged out everywhere.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="temp-password">New password</Label>
            <Input
              id="temp-password"
              type="password"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              className="font-mono"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
              }}
              aria-describedby="temp-password-hint"
            />
            <p id="temp-password-hint" className="text-xs text-muted-foreground">
              At least {PASSWORD_MIN} characters.
            </p>
          </div>
          <FormError
            message={setPasswordMutation.isError ? setPasswordMutation.error.message : null}
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={setPasswordMutation.isPending || password.length < PASSWORD_MIN}
            >
              {setPasswordMutation.isPending ? "Saving…" : "Set password"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Remove ----------

export function RemoveMemberDialog({
  member,
  onClose,
}: {
  member: Member | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: (m: Member) =>
      apiDelete(`/api/members/${encodeURIComponent(m.id)}`, okResponseSchema),
    onSuccess: async (_data, m) => {
      toast.success(`${m.name} was removed.`);
      onClose();
      await queryClient.invalidateQueries({ queryKey: queryKeys.members });
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  return (
    <AlertDialog
      open={member !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {member?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            They lose access right away. Their tickets and comments stay.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={(e) => {
              e.preventDefault();
              if (member) remove.mutate(member);
            }}
          >
            {remove.isPending ? "Removing…" : "Remove"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
