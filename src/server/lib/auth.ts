import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { getDb } from "../db/client";
import * as schema from "../db/schema";
import { env } from "../env";
import { authOptions } from "./auth-options";

function createAuth() {
  const { BETTER_AUTH_SECRET, APP_URL } = env();
  return betterAuth(
    authOptions({
      database: drizzleAdapter(getDb(), { provider: "pg", schema }),
      secret: BETTER_AUTH_SECRET,
      baseURL: APP_URL,
    }),
  );
}

export type Auth = ReturnType<typeof createAuth>;

let auth: Auth | undefined;

/** One Better Auth instance per server process. */
export function getAuth(): Auth {
  auth ??= createAuth();
  return auth;
}
