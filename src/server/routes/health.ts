import { Hono } from "hono";
import type { HealthResponse } from "@shared/api";
import type { AppEnv } from "../types";

export const healthRoutes = new Hono<AppEnv>().get("/", (c) => {
  const body: HealthResponse = { ok: true };
  return c.json(body);
});
