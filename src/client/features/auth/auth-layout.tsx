"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/theme-toggle";

/** Centered card used by the login and accept-invite pages. */
export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-14 items-center justify-between px-6">
        <div className="flex items-center gap-2">
          <Image
            src="/ticket-desk-mark.png"
            alt=""
            width={28}
            height={28}
            unoptimized
            className="size-7 shrink-0 rounded-md"
          />
          <span className="font-semibold tracking-tight">Ticket Desk</span>
        </div>
        <ThemeToggle />
      </header>
      <main className="flex flex-1 items-start justify-center px-6 pt-[12vh] pb-16">
        <div className="w-full max-w-sm rounded-card border bg-surface p-6">
          <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
          {subtitle ? <p className="mt-1 text-muted-foreground">{subtitle}</p> : null}
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-input bg-destructive/10 px-3 py-2 text-destructive">
      {message}
    </p>
  );
}
