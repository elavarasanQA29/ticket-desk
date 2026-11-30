import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the dev tools badge clear of the sidebar's theme toggle.
  devIndicators: { position: "bottom-right" },
  // `npm run typecheck` and `npm run lint` are separate steps (and run in CI / amplify.yml).
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
  // postgres-js stays a plain Node dependency instead of being bundled.
  serverExternalPackages: ["postgres"],
  // This folder is the app (a stray package-lock.json higher up must not be taken as the root).
  outputFileTracingRoot: process.cwd(),
};

export default nextConfig;
