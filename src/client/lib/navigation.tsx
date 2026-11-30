"use client";

/** Small helpers on top of next/link and next/navigation, shared by the app's links. */
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ComponentProps } from "react";
import { cn } from "./utils";

/** The current query string without the leading `?` ("" when there is none). */
export function useSearch(): string {
  return useSearchParams().toString();
}

/** `path` with the query string `search` (no leading `?`) appended, if any. */
export function withSearch(path: string, search: string): string {
  return search ? `${path}?${search}` : path;
}

/** The project key of the current `/p/:projectKey/...` URL, upper case. */
export function useProjectKey(): string | undefined {
  const match = /^\/p\/([^/]+)/.exec(usePathname());
  return match?.[1] ? decodeURIComponent(match[1]).toUpperCase() : undefined;
}

/**
 * A ticket opened from the board shows as a panel over it; loaded directly, as a full page.
 * Next.js has no per-entry history state, so the path opened from the board is kept here.
 * A reload starts empty, so a ticket link loaded directly is always a page.
 */
let panelPath: string | null = null;
const normalise = (path: string) => (path.split("?")[0] ?? "").toUpperCase();

export function markOpenedFromBoard(path: string) {
  panelPath = normalise(path);
}

export function isOpenedFromBoard(pathname: string): boolean {
  return panelPath !== null && panelPath === normalise(pathname);
}

/** Going from one ticket to another (parent, subtask, J/K) keeps it a panel if it was one. */
export function carryPanelMode(nextPath: string) {
  if (isOpenedFromBoard(window.location.pathname)) markOpenedFromBoard(nextPath);
}

type NavLinkProps = Omit<ComponentProps<typeof Link>, "className" | "href"> & {
  href: string;
  /** Active only on an exact match (not on child paths). */
  end?: boolean;
  className?: string | ((state: { isActive: boolean }) => string | undefined);
};

/** A link that knows whether it points at the current page (sets aria-current). */
export function NavLink({ href, end = false, className, ...props }: NavLinkProps) {
  const pathname = usePathname().toLowerCase();
  const target = href.toLowerCase();
  const isActive = pathname === target || (!end && pathname.startsWith(`${target}/`));
  return (
    <Link
      href={href}
      aria-current={isActive ? "page" : undefined}
      className={cn(typeof className === "function" ? className({ isActive }) : className)}
      {...props}
    />
  );
}
