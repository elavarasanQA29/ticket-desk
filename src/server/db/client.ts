import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../env";
import * as schema from "./schema";

/** Create a Drizzle client for a Postgres connection string. */
export function createDb(url: string) {
  // Supabase's transaction pooler doesn't support prepared statements.
  return drizzle(postgres(url, { prepare: false, max: 5 }), { schema });
}

export type Db = ReturnType<typeof createDb>;
/** A transaction inside `db.transaction(...)`; it has the same query builders as `Db`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Either one: helpers that write take this, so they run inside the caller's transaction. */
export type Executor = Db | Tx;

let db: Db | undefined;

/** One pool per server process. */
export function getDb(): Db {
  db ??= createDb(env().DATABASE_URL);
  return db;
}
