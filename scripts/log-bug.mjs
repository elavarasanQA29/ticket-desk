import { createReadStream, readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";

const maxAttachmentBytes = 25 * 1024 * 1024;
const evidenceTypes = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".mp4", "video/mp4"],
  [".webm", "video/webm"],
]);
const usage = "Usage: node scripts/log-bug.mjs <bug.json|-> [--attach <file>]...";
const retryUsage = "       node scripts/log-bug.mjs --ticket <key> --attach <file>...";
const ticketsPath = "/api/v1/tickets";
const unknownTicket = "Ticket creation could not be confirmed. Check Ticket Desk before retrying.";

const { TICKET_DESK_API_URL: url, TICKET_DESK_API_KEY: key } = process.env;
if (!url || !key) {
  console.error("Set TICKET_DESK_API_URL and TICKET_DESK_API_KEY first.");
  process.exit(1);
}

function parseCommandLine() {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: {
        attach: { type: "string", multiple: true },
        ticket: { type: "string" },
      },
    });
    const paths = values.attach ?? [];
    if (values.ticket?.trim() && positionals.length === 0 && paths.length > 0) {
      return { ticketKey: values.ticket.trim(), paths };
    }
    if (values.ticket === undefined && positionals.length === 1) {
      return { source: positionals[0], paths };
    }
  } catch {
    // Print usage without echoing command arguments.
  }
  console.error(usage);
  console.error(retryUsage);
  process.exit(1);
}

async function readReport(source) {
  try {
    return source === "-" ? await text(process.stdin) : readFileSync(source, "utf8");
  } catch {
    throw new Error(
      source === "-"
        ? "Couldn't read the bug report from stdin."
        : "Couldn't read the bug report file.",
    );
  }
}

function privateUrl(value, message) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(message);
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (
    (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(message);
  }
  return parsed;
}

function evidenceFile(path) {
  const fileName = basename(path);
  const contentType = evidenceTypes.get(extname(fileName).toLowerCase());
  if (!contentType) throw new Error(`Unsupported evidence file: ${fileName}.`);
  const file = statSync(path, { throwIfNoEntry: false });
  if (!file?.isFile()) throw new Error(`Couldn't read evidence file: ${fileName}.`);
  if (file.size === 0 || file.size > maxAttachmentBytes) {
    throw new Error(`Evidence file must be between 1 byte and 25 MB: ${fileName}.`);
  }
  return { path, fileName, contentType, sizeBytes: file.size };
}

function reportError(error) {
  const message = error instanceof Error ? error.message : "Unknown error";
  console.error(message.replaceAll(key, "[redacted]"));
  process.exitCode = 1;
}

async function post(path, body) {
  const base = privateUrl(url, "TICKET_DESK_API_URL must use HTTPS or be a local test URL.");
  let response;
  try {
    response = await fetch(new URL(path, base), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body,
      redirect: "error",
    });
  } catch {
    if (path === ticketsPath) throw new Error(unknownTicket);
    throw new Error("Couldn't reach Ticket Desk. Check TICKET_DESK_API_URL and your connection.");
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (path === ticketsPath && response.status >= 500) throw new Error(unknownTicket);
    const message = data?.error?.message;
    throw new Error(
      `Failed (${response.status}): ${typeof message === "string" ? message : "Unknown error"}`,
    );
  }
  return data;
}

async function attachEvidence(ticketKey, { path, fileName, contentType, sizeBytes }) {
  const endpoint = `${ticketsPath}/${encodeURIComponent(ticketKey)}/attachments`;
  const upload = await post(
    `${endpoint}/uploads`,
    JSON.stringify({ fileName, contentType, sizeBytes }),
  );
  if (
    typeof upload?.uploadId !== "string" ||
    typeof upload.uploadUrl !== "string" ||
    upload.contentType !== contentType
  ) {
    throw new Error("Ticket Desk sent an unexpected upload response.");
  }

  const storage = privateUrl(upload.uploadUrl, "Ticket Desk sent an invalid storage URL.");
  const stream = createReadStream(path);
  try {
    // The signed storage request uses its own authorization. Never forward the Ticket Desk API key.
    const response = await fetch(storage, {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(sizeBytes),
        "If-None-Match": "*",
      },
      body: stream,
      duplex: "half",
      redirect: "error",
    });
    if (!response.ok) throw new Error(`Storage rejected the upload (${response.status}).`);
  } finally {
    stream.destroy();
  }

  const attachment = await post(endpoint, JSON.stringify({ uploadId: upload.uploadId, fileName }));
  if (attachment?.id !== upload.uploadId || typeof attachment.fileName !== "string") {
    throw new Error("Ticket Desk sent an unexpected attachment response.");
  }
  console.log(`Attached ${attachment.fileName.replaceAll(key, "[redacted]")}`);
}

async function main() {
  const { source, paths, ticketKey } = parseCommandLine();
  // Reject bad paths, extensions and sizes before creating a ticket.
  const files = paths.map(evidenceFile);
  let target = ticketKey;
  if (source !== undefined) {
    const data = await post(ticketsPath, await readReport(source));
    if (typeof data?.key !== "string" || typeof data.url !== "string") {
      throw new Error(unknownTicket);
    }
    target = data.key;
    console.log(`Created ${target}: ${data.url}`.replaceAll(key, "[redacted]"));
  }

  for (const file of files) {
    try {
      await attachEvidence(target, file);
    } catch (error) {
      reportError(
        new Error(
          `Ticket ${target}: attachment ${file.fileName} was not confirmed: ${error.message}`,
        ),
      );
    }
  }
}

await main().catch(reportError);
