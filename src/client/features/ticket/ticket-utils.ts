import { toast } from "sonner";

import { ticketPath } from "@shared/ticket-keys";

export { projectKeyOf, ticketPath } from "@shared/ticket-keys";

export async function copyTicketLink(ticketKey: string) {
  const url = `${window.location.origin}${ticketPath(ticketKey)}`;
  try {
    await navigator.clipboard.writeText(url);
    toast.success(`Link to ${ticketKey} copied`);
  } catch {
    toast.error("Couldn't copy the link. Copy it from the address bar instead.");
  }
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600_000],
  ["month", 30 * 24 * 3600_000],
  ["week", 7 * 24 * 3600_000],
  ["day", 24 * 3600_000],
  ["hour", 3600_000],
  ["minute", 60_000],
];

/** "3 hours ago", "yesterday", "just now". */
export function formatRelative(ms: number) {
  const diff = ms - Date.now();
  for (const [unit, size] of UNITS) {
    if (Math.abs(diff) >= size) return relative.format(Math.round(diff / size), unit);
  }
  return "just now";
}

export function formatDateTime(ms: number) {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
