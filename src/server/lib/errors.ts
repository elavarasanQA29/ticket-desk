import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ZodError } from "zod";
import type { ApiError } from "@shared/api";

type Issue = { path: string; message: string };

/** Throw from any route to return `{ error: { code, message } }` with the given status. */
export class HttpError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly issues: Issue[] | undefined;

  constructor(status: ContentfulStatusCode, code: string, message: string, issues?: Issue[]) {
    super(message);
    this.status = status;
    this.code = code;
    this.issues = issues;
    this.name = "HttpError";
  }
}

export function errorJson(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
  issues?: Issue[],
) {
  const body: ApiError = { error: issues ? { code, message, issues } : { code, message } };
  return c.json(body, status);
}

export function validationError(error: ZodError): HttpError {
  const issues = error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  return new HttpError(400, "VALIDATION", issues[0]?.message ?? "Invalid input", issues);
}

export const unauthenticated = () =>
  new HttpError(401, "UNAUTHENTICATED", "Please log in to continue.");
export const forbidden = (message = "You don't have access to this.") =>
  new HttpError(403, "FORBIDDEN", message);
export const notFound = (message = "Not found.") => new HttpError(404, "NOT_FOUND", message);
