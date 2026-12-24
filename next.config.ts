import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

export default function nextConfig(phase: string): NextConfig {
  // Local dev and Playwright must never write to the production build directory.
  const testBuild = process.env.TICKET_DESK_TEST_BUILD === "1";
  let distDir = ".next";
  if (testBuild) {
    distDir = ".next-test";
  } else if (phase === PHASE_DEVELOPMENT_SERVER) {
    distDir = ".next-dev";
  }

  return {
    distDir,
    // Keep the routes warmed by Playwright available throughout the suite.
    onDemandEntries: testBuild ? { maxInactiveAge: 60 * 60_000, pagesBufferLength: 20 } : undefined,
    // Keep the dev tools badge clear of the sidebar's theme toggle.
    devIndicators: { position: "bottom-right" },
    // `npm run typecheck` and `npm run lint` are separate steps.
    typescript: { ignoreBuildErrors: true },
    eslint: { ignoreDuringBuilds: true },
    // postgres-js stays a plain Node dependency instead of being bundled.
    serverExternalPackages: ["postgres"],
    // This folder is the app (a stray package-lock.json higher up must not be taken as the root).
    outputFileTracingRoot: process.cwd(),
  };
}
