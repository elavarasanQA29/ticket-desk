import { isAPIError } from "better-auth/api";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { getDb } from "./db/client";
import { getAuth } from "./lib/auth";
import { errorJson, HttpError } from "./lib/errors";
import { apiKeyRoutes } from "./routes/api-keys";
import { attachmentsRoutes } from "./routes/attachments";
import { bugAttachmentRoutes } from "./routes/bug-attachments";
import { bugTicketRoutes } from "./routes/bug-tickets";
import { bugProjectRoutes, bugWorkflowRoutes } from "./routes/bug-workflow";
import { commentsRoutes } from "./routes/comments";
import { dashboardRoutes } from "./routes/dashboard";
import { healthRoutes } from "./routes/health";
import { invitationsRoutes } from "./routes/invitations";
import { labelsRoutes } from "./routes/labels";
import { meRoutes } from "./routes/me";
import { membersRoutes } from "./routes/members";
import { myWorkRoutes } from "./routes/my-work";
import { notificationsRoutes } from "./routes/notifications";
import { projectsRoutes } from "./routes/projects";
import { searchRoutes } from "./routes/search";
import { settingsRoutes } from "./routes/settings";
import { ticketsRoutes } from "./routes/tickets";
import type { AppEnv } from "./types";

const app = new Hono<AppEnv>().basePath("/api");

// Shared Drizzle client + Better Auth instance (one per server process).
app.use(async (c, next) => {
  // Keep per-user API responses out of shared caches.
  c.header("Cache-Control", "no-store");
  c.set("db", getDb());
  c.set("auth", getAuth());
  await next();
});

app.on(["GET", "POST"], "/auth/*", (c) => c.var.auth.handler(c.req.raw));

app.route("/health", healthRoutes);
app.route("/me", meRoutes);
app.route("/members", membersRoutes);
app.route("/invitations", invitationsRoutes);
app.route("/projects", projectsRoutes);
app.route("/tickets", ticketsRoutes);
app.route("/labels", labelsRoutes);
app.route("/attachments", attachmentsRoutes);
app.route("/comments", commentsRoutes);
app.route("/notifications", notificationsRoutes);
app.route("/my-work", myWorkRoutes);
app.route("/dashboard", dashboardRoutes);
app.route("/search", searchRoutes);
app.route("/settings", settingsRoutes);
app.route("/api-keys", apiKeyRoutes);
app.route("/v1/tickets/:key/attachments", bugAttachmentRoutes);
app.route("/v1/tickets", bugTicketRoutes);
app.route("/v1/tickets", bugWorkflowRoutes);
app.route("/v1/projects", bugProjectRoutes);

app.notFound((c) => errorJson(c, 404, "NOT_FOUND", "Route not found"));

app.onError((err, c) => {
  if (err instanceof HttpError) {
    return errorJson(c, err.status, err.code, err.message, err.issues);
  }
  // Errors thrown by Better Auth server calls (auth.api.*), e.g. permission checks.
  if (isAPIError(err)) {
    const status = (
      err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500
    ) as ContentfulStatusCode;
    return errorJson(c, status, err.body?.code ?? "AUTH_ERROR", err.body?.message ?? err.message);
  }
  if (err instanceof HTTPException) {
    return errorJson(c, err.status, "HTTP_ERROR", err.message || "Request failed");
  }
  console.error(err);
  return errorJson(c, 500, "INTERNAL", "Something went wrong");
});

export default app;
