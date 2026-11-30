/**
 * Seed the database once per environment:
 *   organization "Demo Studio" (slug demo-studio), the owner user, project WEB with default labels.
 *
 * Usage (runs against DATABASE_URL, from the environment, .env.local or .env; migrate first):
 *   npm run db:seed -- --email owner@example.test --name "Your Name" --password "..."
 * Values can also come from SEED_OWNER_EMAIL / SEED_OWNER_NAME / SEED_OWNER_PASSWORD.
 *
 * Safe to re-run: rows that already exist are left alone (an existing owner keeps their password).
 *
 * `--demo` (dev databases only) also adds sample tickets to WEB, assigned round-robin to the
 * org's members. They are added only while WEB has no other tickets, so re-running never
 * duplicates them.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { hashPassword } from "better-auth/crypto";
import { generateNKeysBetween } from "fractional-indexing";
import postgres from "postgres";
import type { LabelColor } from "../src/shared/labels";
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  TICKET_STATUSES,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
} from "../src/shared/schemas";

const ORG = { name: "Demo Studio", slug: "demo-studio" };
const PROJECT = { key: "WEB", name: "Website Launch" };
const LABELS: { name: string; color: LabelColor }[] = [
  { name: "frontend", color: "blue" },
  { name: "backend", color: "purple" },
  { name: "bug-fix", color: "red" },
  { name: "ui", color: "pink" },
  { name: "urgent", color: "orange" },
];

function fail(message: string): never {
  console.error(`seed: ${message}`);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    password: { type: "string" },
    demo: { type: "boolean", default: false },
  },
  strict: true,
});

// Same files as Next.js: .env.local first, then .env (existing variables are never overwritten).
for (const file of [".env.local", ".env"]) {
  if (!process.env.DATABASE_URL && existsSync(file)) process.loadEnvFile(file);
}
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) fail("set DATABASE_URL (see .env.example).");

const email = (values.email ?? process.env.SEED_OWNER_EMAIL ?? "").trim().toLowerCase();
const name = (values.name ?? process.env.SEED_OWNER_NAME ?? "").trim();
const password = values.password ?? process.env.SEED_OWNER_PASSWORD ?? "";

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("pass a valid --email for the owner.");
if (!name) fail("pass the owner's --name.");
if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
  fail(`--password must be ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`);
}

/** SQL string literal. */
const q = (value: string) => `'${value.replaceAll("'", "''")}'`;

const now = Date.now();
const hash = await hashPassword(password);
const userByEmail = `(SELECT id FROM "user" WHERE email = ${q(email)})`;
const orgBySlug = `(SELECT id FROM organization WHERE slug = ${q(ORG.slug)})`;
const projectByKey = `(SELECT id FROM projects WHERE organization_id = ${orgBySlug} AND key = ${q(PROJECT.key)})`;

const statements = [
  // Owner user (email is UNIQUE) + credential account. Better Auth's tables use timestamps.
  `INSERT INTO "user" (id, name, email, email_verified, role, banned, created_at, updated_at)
   VALUES (${q(randomUUID())}, ${q(name)}, ${q(email)}, true, 'user', false, now(), now())
   ON CONFLICT DO NOTHING;`,
  `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
   SELECT ${q(randomUUID())}, u.id, 'credential', u.id, ${q(hash)}, now(), now()
   FROM "user" u WHERE u.email = ${q(email)}
     AND NOT EXISTS (SELECT 1 FROM account a WHERE a.user_id = u.id AND a.provider_id = 'credential');`,
  // Organization (slug is UNIQUE) + owner membership.
  `INSERT INTO organization (id, name, slug, created_at)
   VALUES (${q(randomUUID())}, ${q(ORG.name)}, ${q(ORG.slug)}, now())
   ON CONFLICT DO NOTHING;`,
  `INSERT INTO member (id, organization_id, user_id, role, created_at)
   SELECT ${q(randomUUID())}, ${orgBySlug}, ${userByEmail}, 'owner', now()
   WHERE NOT EXISTS (SELECT 1 FROM member WHERE organization_id = ${orgBySlug} AND user_id = ${userByEmail});`,
  // Project WEB (UNIQUE organization_id + key) and its labels (UNIQUE project_id + name).
  `INSERT INTO projects (id, organization_id, key, name, ticket_counter, created_by, created_at)
   VALUES (${q(randomUUID())}, ${orgBySlug}, ${q(PROJECT.key)}, ${q(PROJECT.name)}, 0, ${userByEmail}, ${now})
   ON CONFLICT DO NOTHING;`,
  ...LABELS.map(
    (l) =>
      `INSERT INTO labels (id, organization_id, project_id, name, color, created_at)
       VALUES (${q(randomUUID())}, ${orgBySlug}, ${projectByKey}, ${q(l.name)}, ${q(l.color)}, ${now})
       ON CONFLICT DO NOTHING;`,
  ),
];

// ---------- --demo sample tickets ----------

type DemoTicket = {
  title: string;
  type: TicketType;
  status: TicketStatus;
  priority: TicketPriority;
  labels?: string[];
  /** Index (in DEMO) of the parent, for subtasks. */
  parent?: number;
  /** Days from today; negative = overdue. */
  due?: number;
  /** Done tickets: completed this many days ago. */
  doneDaysAgo?: number;
  /** Index into the org's members (round-robin); undefined = unassigned. */
  assignee?: number;
  description?: string;
};

const DEMO: DemoTicket[] = [
  {
    title: "Mobile menu covers the search field",
    type: "bug",
    status: "todo",
    priority: "high",
    labels: ["frontend", "bug-fix"],
    description:
      "Open the mobile menu at 390 px, then tap Search. The search field is hidden under the menu. Close the menu first so the input can receive focus.",
  },
  {
    title: "Add keyboard shortcuts to the gallery",
    type: "story",
    status: "todo",
    priority: "medium",
    labels: ["ui", "frontend"],
  },
  {
    title: "Write the launch announcement",
    type: "task",
    status: "todo",
    priority: "low",
    due: 7,
  },
  {
    title: "Build the project gallery",
    type: "story",
    status: "in_progress",
    priority: "high",
    labels: ["frontend"],
    assignee: 0,
    due: 3,
    description:
      "Show the six featured projects in a responsive grid. Each card should link to its case study and show a caption when focused.",
  },
  {
    title: "Add captions to gallery images",
    type: "subtask",
    status: "in_progress",
    priority: "medium",
    labels: ["ui"],
    parent: 3,
    assignee: 0,
  },
  {
    title: "Add a preview image for shared links",
    type: "task",
    status: "in_progress",
    priority: "low",
    labels: ["frontend"],
  },
  {
    title: "Keep focus inside the image viewer",
    type: "bug",
    status: "in_review",
    priority: "high",
    labels: ["ui", "bug-fix"],
    assignee: 0,
  },
  {
    title: "Review project page copy",
    type: "task",
    status: "in_review",
    priority: "medium",
    due: 5,
  },
  {
    title: "Check the page at tablet widths",
    type: "task",
    status: "in_review",
    priority: "low",
    labels: ["ui"],
  },
  {
    title: "Set up the preview site",
    type: "task",
    status: "done",
    priority: "medium",
    labels: ["backend"],
    doneDaysAgo: 1,
  },
  {
    title: "Fix the contact form success message",
    type: "bug",
    status: "done",
    priority: "medium",
    labels: ["frontend", "bug-fix"],
    doneDaysAgo: 2,
  },
  {
    title: "Create the flexible page grid",
    type: "story",
    status: "done",
    priority: "low",
    labels: ["ui"],
    doneDaysAgo: 3,
  },
];

function demoStatements(): string[] {
  const DAY = 24 * 60 * 60 * 1000;
  const ids = DEMO.map(() => randomUUID());
  const idList = ids.map(q).join(", ");
  // Only while WEB holds no tickets other than this run's demo tickets.
  const projectEmpty = `(SELECT count(*) FROM tickets WHERE project_id = ${projectByKey} AND id NOT IN (${idList})) = 0`;
  const memberCount = `(SELECT count(*) FROM member WHERE organization_id = ${orgBySlug})`;
  const memberAt = (i: number) =>
    `COALESCE((SELECT user_id FROM member WHERE organization_id = ${orgBySlug} ORDER BY created_at, id LIMIT 1 OFFSET (${i} % ${memberCount})), ${userByEmail})`;
  const iso = (offsetDays: number) => new Date(now + offsetDays * DAY).toISOString().slice(0, 10);

  const ranks = new Map<TicketStatus, string[]>(
    TICKET_STATUSES.map((s) => [
      s,
      generateNKeysBetween(null, null, DEMO.filter((t) => t.status === s).length),
    ]),
  );

  const statements: string[] = [];
  DEMO.forEach((t, i) => {
    const id = q(ids[i] ?? "");
    const createdAt = now - (DEMO.length - i) * DAY;
    const rank = ranks.get(t.status)?.shift() ?? "a0";
    const completedAt = t.status === "done" ? now - (t.doneDaysAgo ?? 0) * DAY : null;
    const assignee = t.assignee === undefined ? "NULL" : memberAt(t.assignee);
    const doc = t.description
      ? JSON.stringify({
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: t.description }] }],
        })
      : null;
    const parent = t.parent === undefined ? "NULL" : q(ids[t.parent] ?? "");
    statements.push(
      `INSERT INTO tickets (id, organization_id, project_id, number, type, parent_id, title, description_json, description_text,
         status, priority, assignee_id, assigned_by_id, assigned_at, reporter_id, created_by, due_date, rank, completed_at,
         created_at, updated_at)
       SELECT ${id}, ${orgBySlug}, ${projectByKey}, ${i + 1}, ${q(t.type)}, ${parent}, ${q(t.title)},
         ${doc ? q(doc) : "NULL"}, ${t.description ? q(t.description) : "NULL"}, ${q(t.status)}, ${q(t.priority)},
         ${assignee}, ${t.assignee === undefined ? "NULL" : userByEmail}, ${t.assignee === undefined ? "NULL" : createdAt},
         ${userByEmail}, ${userByEmail}, ${t.due === undefined ? "NULL" : q(iso(t.due))}, ${q(rank)},
         ${completedAt ?? "NULL"}, ${createdAt}, ${completedAt ?? createdAt}
       WHERE ${projectEmpty};`,
      // History row for the creation, plus label links (both only if the ticket was inserted).
      `INSERT INTO activity (id, organization_id, ticket_id, actor_id, action, created_at)
       SELECT ${q(randomUUID())}, organization_id, id, created_by, 'created', created_at FROM tickets WHERE id = ${id};`,
      ...(t.labels ?? []).map(
        (name) =>
          `INSERT INTO ticket_labels (ticket_id, label_id)
           SELECT t.id, l.id FROM tickets t JOIN labels l ON l.project_id = t.project_id AND l.name = ${q(name)}
           WHERE t.id = ${id}
           ON CONFLICT DO NOTHING;`,
      ),
    );
  });
  statements.push(
    `UPDATE projects SET ticket_counter = GREATEST(ticket_counter,
       (SELECT COALESCE(MAX(number), 0) FROM tickets WHERE project_id = ${projectByKey}))
     WHERE id = ${projectByKey};`,
  );
  return statements;
}

if (values.demo) statements.push(...demoStatements());

const sql = postgres(databaseUrl, { prepare: false, max: 1, onnotice: () => {} });
try {
  console.log(`Seeding ${new URL(databaseUrl).host} (owner ${email})…`);
  // All or nothing.
  await sql.begin(async (tx) => {
    for (const statement of statements) await tx.unsafe(statement);
  });
  console.log("Done. Log in with the owner email and password.");
} catch (err) {
  fail(`${err instanceof Error ? err.message : String(err)} (did you run \`npm run db:migrate\`?)`);
} finally {
  await sql.end();
}
