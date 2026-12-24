/** Emails a ticket to its new assignee through Zoho CPaaS (formerly ZeptoMail). */
import type { StatusNames, TicketDetail } from "@shared/schemas";
import { tiptapToText } from "@shared/tiptap";
import type { Db } from "../db/client";
import { env } from "../env";
import { loadStatusNames } from "../routes/settings";
import { getProject } from "./permissions";
import { loadDetail } from "./tickets";

/** The request that assigns the ticket waits for the send, so don't let a slow Zoho hold it up. */
const SEND_TIMEOUT_MS = 5_000;

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
/** Titles can contain line breaks; mail headers can't. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** `2026-12-31` → `31 Dec 2026`. */
const formatDate = (date: string) =>
  new Date(date).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

type AssignmentEmailInput = {
  ticket: TicketDetail;
  project: { key: string; name: string };
  statusNames: StatusNames;
  /** Who assigned the ticket. */
  assignedBy: string;
  appUrl: string;
};

export function buildAssignmentEmail({
  ticket,
  project,
  statusNames,
  assignedBy,
  appUrl,
}: AssignmentEmailInput) {
  const url = new URL(`/p/${project.key}/t/${ticket.key}`, appUrl).href;
  const description = tiptapToText(ticket.descriptionJson) || "No description.";
  const details: [label: string, value: string][] = [
    ["Project", `${project.name} (${project.key})`],
    ["Type", capitalize(ticket.type)],
    ["Status", statusNames[ticket.status]],
    ["Priority", capitalize(ticket.priority)],
    ["Due date", ticket.dueDate ? formatDate(ticket.dueDate) : "Not set"],
    ["Labels", ticket.labels.map((l) => l.name).join(", ") || "None"],
    ["Reporter", ticket.reporter.name],
    ["Assigned by", assignedBy],
  ];
  if (ticket.parent) details.push(["Parent", `${ticket.parent.key} ${ticket.parent.title}`]);
  if (ticket.subtaskList.length > 0) {
    details.push(["Subtasks", ticket.subtaskList.map((t) => `${t.key} ${t.title}`).join("\n")]);
  }
  if (ticket.attachments.length > 0) {
    details.push(["Attachments", ticket.attachments.map((a) => a.fileName).join("\n")]);
  }

  const intro = `${assignedBy} assigned ${ticket.key} to you`;
  const multiline = (text: string) => escapeHtml(text).replace(/\n/g, "<br>");
  // Mail clients don't support CSS variables: these are the light "Calm" tokens.
  const rows = details
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#6B6560;vertical-align:top;white-space:nowrap">${label}</td>` +
        `<td style="padding:4px 0;vertical-align:top">${multiline(value)}</td></tr>`,
    )
    .join("");
  const html = `<div style="background:#FAFAF9;padding:24px;font-family:Inter,Arial,sans-serif;font-size:14px;line-height:1.5;color:#1C1917">
<div style="max-width:600px;margin:0 auto;padding:24px;background:#FFFFFF;border:1px solid #E7E5E4;border-radius:8px">
<p style="margin:0 0 8px;color:#6B6560">${escapeHtml(intro)}</p>
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3">${escapeHtml(ticket.title)}</h1>
<table role="presentation" style="border-collapse:collapse;font-size:14px">${rows}</table>
<h2 style="margin:20px 0 8px;font-size:14px">Description</h2>
<p style="margin:0 0 24px">${multiline(description)}</p>
<a href="${escapeHtml(url)}" style="display:inline-block;padding:8px 16px;background:#4F46E5;color:#FFFFFF;border-radius:6px;text-decoration:none">Open ticket</a>
</div>
</div>`;
  const text = [
    `${intro}: ${ticket.title}`,
    details.map(([label, value]) => `${label}: ${value.replace(/\n/g, ", ")}`).join("\n"),
    `Description:\n${description}`,
    `Open ticket: ${url}`,
  ].join("\n\n");

  return {
    fromName: oneLine(`Ticket Desk - ${assignedBy}`),
    subject: oneLine(`[${ticket.key}] ${ticket.title}`),
    html,
    text,
  };
}

/**
 * Email the ticket to the person it was just assigned to. Like in-app notifications, assigning
 * yourself sends nothing. Call it after the change is committed: a failed send is logged and never
 * fails the change.
 */
export async function emailAssignee(
  db: Db,
  {
    orgId,
    ticketId,
    actorId,
    assigneeId,
  }: { orgId: string; ticketId: string; actorId: string; assigneeId: string },
): Promise<void> {
  if (assigneeId === actorId) return;
  const { ZOHO_CPAAS_API_KEY, ZOHO_CPAAS_API_URL, ASSIGNMENT_EMAIL_FROM, APP_URL } = env();
  if (!ZOHO_CPAAS_API_KEY) return;
  if (!ASSIGNMENT_EMAIL_FROM) {
    console.warn("ASSIGNMENT_EMAIL_FROM is not set: assignment email not sent.");
    return;
  }
  try {
    const ticket = await loadDetail(db, orgId, ticketId);
    const { assignee, assignedBy } = ticket;
    // Reassigned in the meantime: that change sends its own email.
    if (assignee?.id !== assigneeId || !assignedBy) return;
    const [project, statusNames] = await Promise.all([
      getProject(db, orgId, ticket.projectId),
      loadStatusNames(db, orgId),
    ]);
    const email = buildAssignmentEmail({
      ticket,
      project,
      statusNames,
      assignedBy: assignedBy.name,
      appUrl: APP_URL,
    });
    const res = await fetch(ZOHO_CPAAS_API_URL, {
      method: "POST",
      headers: {
        Authorization: ZOHO_CPAAS_API_KEY,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        from: { address: ASSIGNMENT_EMAIL_FROM, name: email.fromName },
        to: [{ email_address: { address: assignee.email, name: assignee.name } }],
        subject: email.subject,
        htmlbody: email.html,
        textbody: email.text,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Zoho CPaaS answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
  } catch (err) {
    console.error(`Assignment email for ticket ${ticketId} failed:`, err);
  }
}
