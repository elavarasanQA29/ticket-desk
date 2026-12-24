# Ticket Desk

Ticket Desk is a Kanban-first issue tracker for small teams. It brings planning, ticket updates, and team discussions into one workspace.

- Drag cards between columns, or use a sortable list with filters you can share by URL.
- Open a ticket to see its description, priority, assignee, labels, subtasks, comments, and history.
- Use team roles, invite links, and scoped API keys for automated bug reports. Keys with bug workflow access can also read, claim, comment on, and send bugs to review.

![Ticket Desk with the fictional Website Launch board and its four status columns](docs/website-launch-demo.png)

## Run the local demo

You'll need Node.js 22.13 or later, npm, and an empty PostgreSQL database. The database user must own the tables created by the migrations.

1. Run `npm ci` and copy `.env.example` to `.env.local`.
2. Set `DATABASE_URL` to your empty database and use the output of this command as `BETTER_AUTH_SECRET`.

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

3. Apply the migrations, seed the fictional Demo Studio workspace, and start the server.

   ```sh
   npm run db:migrate
   npm run db:seed -- --demo --email demo@example.test --name "Demo Owner" --password "local-demo-only-123"
   npm run dev -- --hostname 127.0.0.1
   ```

4. Open [localhost:3000](http://localhost:3000) and sign in with the demo credentials from the seed command. These credentials are for the local demo only.

   If port 3000 is in use, set `APP_URL` in `.env.local` to the origin you want to use. For example, set it to `http://localhost:3201` and start with `npm run dev -- --hostname 127.0.0.1 --port 3201`.

The **Website Launch** board has 12 sample tickets, including one subtask. Open **Build the project gallery** to see its subtask. Drag **Mobile menu covers the search field** from **To Do** to **In Progress**, or right-click the card and choose **Change status** → **In Progress**. Open the ticket's **History** to see the update, then switch to **List** to explore the same tickets in a different view.

The board demo runs with the example storage settings. To try attachments, configure the four `R2_*` variables for a private Cloudflare R2 bucket. Allow your app origin in the bucket's CORS policy for `GET`, `PUT`, and `HEAD` with the `Content-Type` header.

Assignment emails are off by default. To send them, set `ZOHO_CPAAS_API_KEY` and `ASSIGNMENT_EMAIL_FROM` for your own Zoho CPaaS account.

To file a bug from a script, create an API key in **Personal settings**, set `TICKET_DESK_API_URL` and `TICKET_DESK_API_KEY`, and run `node scripts/log-bug.mjs bug.json --attach screenshot.png`.

## Set up your own workspace

Follow steps 1 and 2 above with a fresh PostgreSQL database for your workspace. Add these settings to your private `.env.local` with your own values. Use a unique, strong password from a password manager.

```dotenv
SEED_OWNER_EMAIL=you@example.com
SEED_OWNER_NAME="Your Name"
SEED_OWNER_PASSWORD="replace-with-your-own-password"
```

Run these commands once against the new database. If your shell already sets `DATABASE_URL`, clear it first so both commands use the database in `.env.local`.

```sh
npm run db:migrate
npm run db:seed
```

The seed creates the first owner and a starter board. Remove the three `SEED_OWNER_*` settings after seeding. Start the app, sign in with your owner account, and invite teammates from **Settings → Members**.

## Deploy with runtime secrets

Build with `npm ci` and `npm run build` before supplying credentials. Use a Node.js host that can inject the database, auth, and storage credentials into the server process at runtime. The required variable names are in `.env.example`. Set `APP_URL` to your HTTPS origin, run `npm run db:migrate` against your deployment database, and start the server with `npm start`. Use a private storage bucket and unique credentials for this deployment.

For an internet-facing instance, apply per-IP request limits to sign-in and invite acceptance at your hosting proxy or firewall, using the client address it observes. Ticket Desk also limits existing-account password checks across all of that account's invite links.

## How it works

Next.js serves the React interface and mounts a Hono API. Better Auth manages sessions and organization membership. Drizzle maps the PostgreSQL schema, and TanStack Query handles client-side fetching and updates.

Card positions use fractional ranks. Moving one card can assign a rank between its neighbors without renumbering the whole column. The API checks access before issuing short-lived upload and download URLs, so attachment bytes go directly between the browser and storage.

## Working with main

Create a branch for each change. Push that branch and open a pull request into `main`.
Run the checks below and review the diff before merging through GitHub.

Install the push guard once per clone from the repository root in Git Bash.
Use `git config --get core.hooksPath` to check for an override.
If you already use a custom hooks directory or a pre-push hook, integrate the guard with your existing hook first.

```sh
cp -n scripts/pre-push .git/hooks/pre-push
chmod +x .git/hooks/pre-push
```

The local hook rejects the entire push if any destination is `main`, including force pushes and deletions.
It cannot enforce reviews or tests on GitHub. Other clones need their own installation.

## Verify locally

```sh
npm run typecheck
npm run lint
npm run build
```

For Playwright, install Chromium with `npx playwright install chromium`. Copy `.env.example` to `.env.test`, give it a separate empty database and a generated auth secret, and set `APP_URL=http://localhost:5199`. Use a separate R2 test bucket to cover attachment storage. The suite skips storage checks when that bucket is unreachable. Without a bucket, `node test/support/run-bug-evidence-tests.mjs` runs the bug evidence checks against temporary local storage.

Test migrations and Playwright read their database target from `.env.test`, even when your shell has a different `DATABASE_URL`.

```sh
npm run db:migrate:test
npm test
```

See [HTTP examples](docs/http/README.md) for API requests you can run locally.
