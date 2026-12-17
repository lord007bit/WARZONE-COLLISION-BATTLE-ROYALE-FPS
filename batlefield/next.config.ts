import type { NextConfig } from "next";

/**
 * Next.js configuration.
 *
 * Two things matter here:
 *
 * 1. This file is `next.config.ts` (not `.js`) so it is type-checked by the same
 *    strict TypeScript pass as the rest of the project. The original
 *    `next.config.js` contained TypeScript syntax inside a JavaScript file,
 *    which made Next.js fail to load the config and blocked both `dev` and
 *    `build`.
 * 2. Keep it free of build-time side effects: the game must be playable in
 *    offline mode (no DATABASE_URL) and must build with no network access.
 */

/**
 * Origins allowed to request dev-only assets (`/_next/*`, HMR socket).
 *
 * Next.js 16 answers cross-origin requests to its dev asset/HMR endpoints with
 * HTTP 403. When the dev server is reached through a proxy or tunnel — for
 * example the Arena preview URL `https://<port>-<sandbox>.e2b.app` — the
 * browser sends that proxied origin, so without an allow-list the page loads
 * but its hot-reload socket and origin-bearing asset requests are refused.
 *
 * Comma-separated override via `ALLOWED_DEV_ORIGINS`; wildcards are supported.
 * Development only: has no effect on `next start` or the production build.
 */
const DEFAULT_DEV_ORIGINS = "*.e2b.app";

const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? DEFAULT_DEV_ORIGINS)
  .split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

const nextConfig: NextConfig = {
  // The header is pure noise for a self-hosted game build.
  poweredByHeader: false,
  allowedDevOrigins,
};

export default nextConfig;
