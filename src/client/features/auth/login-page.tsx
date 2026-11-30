import { useState, type SubmitEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { queryClient } from "@/lib/query-client";
import { AuthLayout, FormError } from "./auth-layout";
import { safeNext } from "./me";

export function LoginPage() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [showForgot, setShowForgot] = useState(false);

  async function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const { error: signInError } = await authClient.signIn.email({ email, password });
    setPending(false);
    if (signInError) {
      setError(
        signInError.status === 401
          ? "Wrong email or password."
          : (signInError.message ?? "Couldn't log in. Try again."),
      );
      return;
    }
    queryClient.clear();
    router.replace(safeNext(params.get("next")));
  }

  return (
    <AuthLayout title="Log in" subtitle="Welcome back to Ticket Desk.">
      <form className="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)} noValidate>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            autoFocus
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
            }}
          />
        </div>
        <FormError message={error} />
        <Button type="submit" disabled={pending || !email || !password}>
          {pending ? "Logging in…" : "Log in"}
        </Button>
        <div className="text-center">
          <Button
            type="button"
            variant="link"
            size="sm"
            aria-expanded={showForgot}
            onClick={() => {
              setShowForgot((v) => !v);
            }}
          >
            Forgot password?
          </Button>
          {showForgot ? (
            <p className="text-muted-foreground" role="status">
              Ask your admin to reset it.
            </p>
          ) : null}
        </div>
      </form>
    </AuthLayout>
  );
}
