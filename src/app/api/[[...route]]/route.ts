/** Every /api/* request goes to the Hono app (src/server). */
import app from "@server/index";

// Per-user data and a database connection: never prerender or cache.
export const dynamic = "force-dynamic";
// postgres-js needs Node.js (not the edge runtime).
export const runtime = "nodejs";

const handler = (request: Request) => app.fetch(request);

export const GET = handler;
export const POST = handler;
export const PATCH = handler;
export const PUT = handler;
export const DELETE = handler;
export const OPTIONS = handler;
