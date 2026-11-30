/**
 * Config entry for the Better Auth CLI only (never bundled into the app).
 * Regenerate the auth tables after changing auth plugins:
 *   npm run auth:generate && npm run db:generate
 */
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { authOptions } from "../src/server/lib/auth-options";

export const auth = betterAuth(
  authOptions({
    // Schema generation reads the plugin config only; it never connects to the database.
    database: drizzleAdapter({}, { provider: "pg" }),
    secret: "better-auth-cli-schema-generation-only",
    baseURL: "http://localhost:3000",
  }),
);
