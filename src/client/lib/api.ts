import { apiErrorSchema } from "@shared/api";
import type { z } from "zod";

/** Thrown by the api helpers. Carries the `{ error: { code, message } }` payload from the API. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = "ApiRequestError";
  }
}

async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Accept", "application/json");

  let res: Response;
  try {
    res = await fetch(path, { credentials: "same-origin", ...init, headers });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiRequestError(0, "network_error", "Can't reach the server. Check your connection.");
  }

  const body: unknown = await res.json().catch(() => null);

  if (!res.ok) {
    const parsed = apiErrorSchema.safeParse(body);
    if (parsed.success) {
      throw new ApiRequestError(res.status, parsed.data.error.code, parsed.data.error.message);
    }
    throw new ApiRequestError(res.status, "http_error", `Request failed (${res.status})`);
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiRequestError(
      res.status,
      "invalid_response",
      "The server sent an unexpected response.",
    );
  }
  return parsed.data;
}

export function apiGet<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  return request(path, schema, { ...init, method: "GET" });
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

export function apiPost<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
  return request(path, schema, jsonInit("POST", body));
}

export function apiPatch<T>(path: string, schema: z.ZodType<T>, body: unknown): Promise<T> {
  return request(path, schema, jsonInit("PATCH", body));
}

export function apiDelete<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  return request(path, schema, { method: "DELETE" });
}
