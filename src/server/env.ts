import { z } from "zod";

/**
 * Server-only settings, read from the runtime environment or local `.env.local`.
 * Parsed on first use so `next build` can run without credentials.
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
  /**
   * Zoho CPaaS (formerly ZeptoMail) agent API key, including its `Zoho-enczapikey ` prefix.
   * Without it the app works but sends no assignment emails.
   */
  ZOHO_CPAAS_API_KEY: z.string().optional(),
  /** Keys only work in their own data center (default: India). Tests use a local server. */
  ZOHO_CPAAS_API_URL: z.url().default("https://cpaas.zoho.in/v1.1/email"),
  /** Sender of assignment emails. Its domain must be verified for the key's agent in Zoho CPaaS. */
  ASSIGNMENT_EMAIL_FROM: z.email().optional(),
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
