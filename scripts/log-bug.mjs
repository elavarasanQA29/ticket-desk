import { readFileSync } from "node:fs";

const { TICKET_DESK_API_URL: url, TICKET_DESK_API_KEY: key } = process.env;
if (!url || !key) {
  console.error("Set TICKET_DESK_API_URL and TICKET_DESK_API_KEY first.");
  process.exit(1);
}

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/log-bug.mjs bug.json");
  process.exit(1);
}

let body;
try {
  body = readFileSync(file, "utf8");
} catch {
  console.error("Couldn't read the bug report file.");
  process.exit(1);
}

let res;
try {
  res = await fetch(new URL("/api/v1/tickets", url), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body,
    redirect: "error",
  });
} catch {
  console.error("Couldn't reach Ticket Desk. Check TICKET_DESK_API_URL and your connection.");
  process.exit(1);
}

const data = await res.json().catch(() => null);
if (!res.ok) {
  const message = data?.error?.message;
  console.error(
    `Failed (${res.status}): ${typeof message === "string" ? message.replaceAll(key, "[redacted]") : "Unknown error"}`,
  );
  process.exit(1);
}
if (typeof data?.key !== "string" || typeof data.url !== "string") {
  console.error("Ticket Desk sent an unexpected response.");
  process.exit(1);
}
console.log(`Created ${data.key}: ${data.url}`);
