import { z } from "zod";

/**
 * Server-only settings, read from process.env (locally `.env.local`; on Amplify the build writes
 * them to `.env.production`, see amplify.yml). Parsed once, on first use, so `next build` doesn't
 * need them.
 */
const envSchema = z.object({
  /** Supabase Postgres, transaction pooler (port 6543). */
  DATABASE_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  /** Public URL people open, e.g. https://tickets.example.com. */
  APP_URL: z.url(),
  /** Cloudflare R2 over its S3 API (R2 → bucket → Settings → S3 API; keys from Manage API tokens). */
  R2_S3_API_ENDPOINT: z.url(),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
  R2_BUCKET: z.string().min(1),
});

export type ServerEnv = z.infer<typeof envSchema>;

let cached: ServerEnv | undefined;

export function env(): ServerEnv {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Missing or invalid server environment variables: ${names}`);
  }
  cached = parsed.data;
  return cached;
}
