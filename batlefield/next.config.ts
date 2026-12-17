import type { NextConfig } from "next";

/**
 * Next.js configuration.
 *
 * Written as `next.config.ts` (not `.js`) so the config is type-checked by the
 * same strict TypeScript pass as the rest of the project — the previous
 * `next.config.js` contained TypeScript syntax inside a JavaScript file, which
 * made Next.js fail to load the config and prevented both `dev` and `build`.
 *
 * Keep this file free of build-time side effects: the game must be playable in
 * offline mode (no DATABASE_URL) for local playtesting.
 */
const nextConfig: NextConfig = {
  // The header is pure noise for a self-hosted game build.
  poweredByHeader: false,
};

export default nextConfig;
