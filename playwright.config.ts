import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig, devices } from "@playwright/test";

// Use the test file even if the shell already has credentials for another environment.
const testEnv = parseEnv(readFileSync(".env.test", "utf8"));
for (const key of [
  "DATABASE_URL",
  "APP_URL",
  "BETTER_AUTH_SECRET",
  "R2_S3_API_ENDPOINT",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
]) {
  if (!testEnv[key]) throw new Error(`Set ${key} in .env.test (see .env.example).`);
}
Object.assign(process.env, testEnv);

/** The e2e dev server (`npm run test:server`): own port, own database and bucket from .env.test. */
const BASE_URL = "http://localhost:5199";

export default defineConfig({
  testDir: "./test",
  fullyParallel: true,
  // Keep the development server responsive while Chromium and database tests run together.
  workers: 3,
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  // Navigation in the dev build can include both compilation and client-side loading.
  expect: { timeout: 25_000 },
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "unit", testDir: "./test/unit" },
    { name: "api", testDir: "./test/api" },
    { name: "warm-up", testDir: "./test/ui", testMatch: /warm-up\.setup\.ts$/ },
    {
      name: "ui",
      testDir: "./test/ui",
      dependencies: ["warm-up"],
      // Real browsers and the development server compete for resources on local machines.
      workers: 1,
      timeout: 120_000,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "npm run test:server",
    url: `${BASE_URL}/api/health`,
    // Always start our own server: a reused one could be someone else's dev server on this port.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
