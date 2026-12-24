import { expect, test } from "@playwright/test";
import type { NextConfig } from "next";
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
  PHASE_PRODUCTION_SERVER,
} from "next/constants.js";
import nextConfig from "../../next.config";

function outputDirectory(config: NextConfig | ((phase: string) => NextConfig), phase: string) {
  return (typeof config === "function" ? config(phase) : config).distDir;
}

test("local development, production and Playwright use separate Next.js output", () => {
  const originalFlag = process.env.TICKET_DESK_TEST_BUILD;

  try {
    delete process.env.TICKET_DESK_TEST_BUILD;
    expect(outputDirectory(nextConfig, PHASE_DEVELOPMENT_SERVER)).toBe(".next-dev");
    expect(outputDirectory(nextConfig, PHASE_PRODUCTION_BUILD)).toBe(".next");
    expect(outputDirectory(nextConfig, PHASE_PRODUCTION_SERVER)).toBe(".next");

    process.env.TICKET_DESK_TEST_BUILD = "1";
    expect(outputDirectory(nextConfig, PHASE_DEVELOPMENT_SERVER)).toBe(".next-test");
  } finally {
    if (originalFlag === undefined) delete process.env.TICKET_DESK_TEST_BUILD;
    else process.env.TICKET_DESK_TEST_BUILD = originalFlag;
  }
});
