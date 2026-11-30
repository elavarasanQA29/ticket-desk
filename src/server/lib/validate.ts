import type { Context } from "hono";
import type { z } from "zod";
import { HttpError, validationError } from "./errors";

/** Parse and validate the JSON body. Throws a 400 VALIDATION error on bad input. */
export async function parseJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HttpError(400, "VALIDATION", "Request body must be JSON.");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw validationError(parsed.error);
  return parsed.data;
}
