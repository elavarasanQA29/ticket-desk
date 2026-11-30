import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig } from "drizzle-kit";

// `npm run db:generate` writes SQL migrations into /migrations (no database needed).
// `npm run db:migrate` applies them to DATABASE_URL: from the environment, else .env.local / .env.
// For migrations use Supabase's session pooler or direct connection (port 5432).
// Same files as Next.js: .env.local first, then .env (existing variables are never overwritten).
let databaseUrl: string;
if (process.env.TICKET_DESK_TEST_DB === "1") {
  const testEnv = parseEnv(readFileSync(".env.test", "utf8"));
  if (!testEnv.DATABASE_URL) throw new Error("Set DATABASE_URL in .env.test (see .env.example).");
  databaseUrl = testEnv.DATABASE_URL;
} else {
  for (const file of [".env.local", ".env"]) {
    if (!process.env.DATABASE_URL && existsSync(file)) process.loadEnvFile(file);
  }
  databaseUrl = process.env.DATABASE_URL ?? "";
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./migrations",
  dbCredentials: { url: databaseUrl },
});
