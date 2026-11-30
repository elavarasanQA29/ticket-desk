import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LogOut, Monitor, Moon, Sun } from "lucide-react";
import { useState, type ReactNode, type SubmitEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { okResponseSchema } from "@shared/api";
import { DEFAULT_TICKET_TYPES, defaultTicketTypeSchema, PASSWORD_MAX, PASSWORD_MIN, personNameSchema } from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import { TYPE_META } from "@/features/board/ticket-meta";
import { MyApiKeys } from "@/features/api-keys/api-keys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiPatch } from "@/lib/api";
import { authClient, unwrap } from "@/lib/auth-client";
import { useTheme, type ThemePreference } from "@/lib/hooks/use-theme";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { FormError } from "./auth-layout";
import { logOut, useMe } from "./me";

/** `/profile` — your name, password, theme, and log out everywhere. */
export function ProfilePage() {
  const { user } = useMe();
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-8 px-4 py-8 sm:px-6">
      <div className="flex items-center gap-3">
        <UserAvatar user={user} className="size-10 text-sm" />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight">{user.name}</h1>
          <p className="truncate text-muted-foreground">{user.email}</p>
        </div>
      </div>
      <NameSection />
      <TicketTypeSection />
      <PasswordSection />
      <ThemeSection />
      <Section
        title="API keys"
        description="Let AI tools log bug tickets for you. Tickets they create show you as the reporter."
      >
        <MyApiKeys />
      </Section>
      <SessionsSection />
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const id = `profile-section-${title.toLowerCase().replaceAll(" ", "-")}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 border-t pt-6">
      <div>
        <h2 id={id} className="font-semibold">
          {title}
        </h2>
        {description ? <p className="text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

function NameSection() {
  const { user } = useMe();
  const qc = useQueryClient();
  const [name, setName] = useState(user.name);
  const [formError, setFormError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (next: string) => apiPatch("/api/me", okResponseSchema, { name: next }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: queryKeys.me }),
        qc.invalidateQueries({ queryKey: queryKeys.members }),
      ]);
      toast.success("Name saved.");
    },
  });

  function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    const parsed = personNameSchema.safeParse(name);
    setFormError(parsed.success ? null : (parsed.error.issues[0]?.message ?? "Check your name."));
    if (parsed.success) save.mutate(parsed.data);
  }

  const error = formError ?? (save.isError ? save.error.message : null);
  const unchanged = name.trim() === user.name;

  return (
    <Section title="Name" description="Shown on tickets, comments and mentions.">
      <form className="flex flex-col gap-3" onSubmit={onSubmit} noValidate>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="profile-name">Your name</Label>
          <Input
            id="profile-name"
            autoComplete="name"
            maxLength={80}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </div>
        <FormError message={error} />
        <Button type="submit" className="self-start" disabled={save.isPending || unchanged}>
          {save.isPending ? "Saving…" : "Save name"}
        </Button>
      </form>
    </Section>
  );
}

function TicketTypeSection() {
  const { defaultTicketType } = useMe();
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (type: typeof defaultTicketType) =>
      apiPatch("/api/me", okResponseSchema, { defaultTicketType: type }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: queryKeys.me });
      toast.success("Default ticket type saved.");
    },
  });

  return (
    <Section title="Default ticket type" description="Used for your new tickets, including Quick Add.">
      <select
        aria-label="Default ticket type"
        className="h-9 self-start rounded-input border bg-surface px-3 focus-visible:ring-2 focus-visible:ring-ring"
        value={save.isPending ? save.variables : defaultTicketType}
        disabled={save.isPending}
        onChange={(event) => {
          save.mutate(defaultTicketTypeSchema.parse(event.target.value));
        }}
      >
        {DEFAULT_TICKET_TYPES.map((type) => (
          <option key={type} value={type}>{TYPE_META[type].label}</option>
        ))}
      </select>
      <FormError message={save.isError ? save.error.message : null} />
    </Section>
  );
}

function PasswordSection() {
  const { user } = useMe();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: () =>
      unwrap(
        authClient.changePassword({
          currentPassword: current,
          newPassword: next,
          revokeOtherSessions: signOutOthers,
        }),
      ),
    onSuccess: () => {
      setCurrent("");
      setNext("");
      setConfirm("");
      toast.success(
        signOutOthers ? "Password changed. Other devices are logged out." : "Password changed.",
      );
    },
  });

  function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    const problem = !current
      ? "Enter your current password."
      : next.length < PASSWORD_MIN
        ? `Use at least ${PASSWORD_MIN} characters for the new password.`
        : next.length > PASSWORD_MAX
          ? `Use at most ${PASSWORD_MAX} characters for the new password.`
          : next !== confirm
            ? "The new passwords don't match."
            : null;
    setFormError(problem);
    if (!problem) change.mutate();
  }

  const error =
    formError ??
    (change.isError
      ? // Better Auth's wording for a wrong current password.
        change.error.message === "Invalid password"
        ? "That's not your current password."
        : change.error.message
      : null);

  return (
    <Section title="Password">
      <form className="flex flex-col gap-3" onSubmit={onSubmit} noValidate>
        {/* Lets password managers match the saved login. */}
        <input type="hidden" autoComplete="username" value={user.email} readOnly />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="current-password">Current password</Label>
          <Input
            id="current-password"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => {
              setCurrent(e.target.value);
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="new-password">New password</Label>
          <Input
            id="new-password"
            type="password"
            autoComplete="new-password"
            aria-describedby="new-password-hint"
            value={next}
            onChange={(e) => {
              setNext(e.target.value);
            }}
          />
          <p id="new-password-hint" className="text-xs text-muted-foreground">
            At least {PASSWORD_MIN} characters.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="confirm-password">Confirm new password</Label>
          <Input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
            }}
          />
        </div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={signOutOthers}
            onChange={(e) => {
              setSignOutOthers(e.target.checked);
            }}
          />
          Log out my other devices
        </label>
        <FormError message={error} />
        <Button type="submit" className="self-start" disabled={change.isPending}>
          {change.isPending ? "Changing…" : "Change password"}
        </Button>
      </form>
    </Section>
  );
}

const THEMES: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

function ThemeSection() {
  const { preference, setPreference } = useTheme();
  return (
    <Section title="Theme" description="System follows your device's light or dark setting.">
      <div role="radiogroup" aria-label="Theme" className="flex flex-wrap gap-2">
        {THEMES.map((t) => (
          <label
            key={t.value}
            className={cn(
              "flex h-9 cursor-pointer items-center gap-2 rounded-input border px-3 transition-colors hover:bg-accent has-focus-visible:ring-2 has-focus-visible:ring-ring",
              preference === t.value && "border-primary bg-accent font-medium",
            )}
          >
            <input
              type="radio"
              name="theme"
              value={t.value}
              className="sr-only"
              checked={preference === t.value}
              onChange={() => {
                setPreference(t.value);
              }}
            />
            <t.icon className="size-4" aria-hidden />
            {t.label}
          </label>
        ))}
      </div>
    </Section>
  );
}

function SessionsSection() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function logOutEverywhere() {
    setBusy(true);
    try {
      await logOut({ everywhere: true });
      router.replace("/login");
      toast.success("Logged out on every device.");
    } catch {
      setBusy(false);
      toast.error("Couldn't log out. Try again.");
    }
  }

  return (
    <Section
      title="Devices"
      description="Lost a phone or used a shared computer? End every session, this one included."
    >
      <Button
        variant="outline"
        className="self-start"
        disabled={busy}
        onClick={() => void logOutEverywhere()}
      >
        <LogOut aria-hidden />
        {busy ? "Logging out…" : "Log out everywhere"}
      </Button>
    </Section>
  );
}
