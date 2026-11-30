import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { okResponseSchema } from "@shared/api";
import { invitationPreviewSchema, PASSWORD_MIN, type InvitationPreview } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiRequestError, apiGet, apiPost } from "@/lib/api";
import { queryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-keys";
import { AuthLayout, FormError } from "./auth-layout";

const ROLE_LABEL = { admin: "an Admin", member: "a Member" } as const;

export function AcceptInvitePage() {
  const { id } = useParams<{ id: string }>();
  const preview = useQuery({
    queryKey: queryKeys.invitePreview(id),
    queryFn: ({ signal }) =>
      apiGet(`/api/invitations/${encodeURIComponent(id)}`, invitationPreviewSchema, { signal }),
    staleTime: Infinity,
  });

  if (preview.isPending) {
    return (
      <AuthLayout title="Join Ticket Desk">
        <div className="flex flex-col gap-3" aria-busy="true">
          <span className="sr-only">Loading invite…</span>
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      </AuthLayout>
    );
  }

  if (preview.isError) {
    const invalid = preview.error instanceof ApiRequestError && preview.error.status === 404;
    return (
      <AuthLayout
        title={invalid ? "Invite not valid" : "Couldn't load the invite"}
        subtitle={preview.error.message}
      >
        <div className="flex gap-2">
          {invalid ? null : (
            <Button variant="outline" onClick={() => void preview.refetch()}>
              Retry
            </Button>
          )}
          <Button variant="ghost" asChild>
            <Link href="/login">Go to log in</Link>
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return <AcceptForm invite={preview.data} />;
}

function AcceptForm({ invite }: { invite: InvitationPreview }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const accept = useMutation({
    mutationFn: () =>
      apiPost(`/api/invitations/${encodeURIComponent(invite.id)}/accept`, okResponseSchema, {
        ...(invite.existingAccount ? {} : { name: name.trim() }),
        password,
      }),
    onSuccess: () => {
      queryClient.clear();
      router.replace("/");
    },
  });

  function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    const problem = invite.existingAccount
      ? null
      : !name.trim()
        ? "Enter your name."
        : password.length < PASSWORD_MIN
          ? `Use at least ${PASSWORD_MIN} characters for your password.`
          : password !== confirm
            ? "The passwords don't match."
            : null;
    setFormError(problem);
    if (!problem) accept.mutate();
  }

  const error = formError ?? (accept.isError ? accept.error.message : null);

  return (
    <AuthLayout
      title={`Join ${invite.organizationName}`}
      subtitle={
        <>
          {invite.inviterName} invited{" "}
          <span className="font-medium text-foreground">{invite.email}</span> to join as{" "}
          {ROLE_LABEL[invite.role]}.
          {invite.existingAccount
            ? " This email already has an account, so enter its password."
            : null}
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
        {invite.existingAccount ? null : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="name">Your name</Label>
            <Input
              id="name"
              autoComplete="name"
              required
              autoFocus
              maxLength={80}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">
            {invite.existingAccount ? "Password" : "Choose a password"}
          </Label>
          <Input
            id="password"
            type="password"
            autoComplete={invite.existingAccount ? "current-password" : "new-password"}
            required
            autoFocus={invite.existingAccount}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
            }}
            aria-describedby={invite.existingAccount ? undefined : "password-hint"}
          />
          {invite.existingAccount ? null : (
            <p id="password-hint" className="text-xs text-muted-foreground">
              At least {PASSWORD_MIN} characters.
            </p>
          )}
        </div>
        {invite.existingAccount ? null : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="confirm">Confirm password</Label>
            <Input
              id="confirm"
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => {
                setConfirm(e.target.value);
              }}
            />
          </div>
        )}
        <FormError message={error} />
        <Button type="submit" disabled={accept.isPending}>
          {accept.isPending ? "Joining…" : "Join"}
        </Button>
      </form>
    </AuthLayout>
  );
}
