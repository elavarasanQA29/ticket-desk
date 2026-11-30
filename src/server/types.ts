import type { Role } from "@shared/schemas";
import type { Db } from "./db/client";
import type { Auth } from "./lib/auth";

type AuthSession = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;

/** Hono environment shared by every route. */
export type AppEnv = {
  Variables: {
    db: Db;
    auth: Auth;
    /** Set by requireSession. */
    user: AuthSession["user"];
    session: AuthSession["session"];
    orgId: string;
    role: Role;
    memberId: string;
  };
};
