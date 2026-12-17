import { defineConfig, globalIgnores } from "eslint/config";
import nextCoreWebVitals from "eslint-config-next/core-web-vitals";

export default defineConfig([
  // Keep the starter on the flat config export that actually runs under the pinned ESLint/Next toolchain.
  ...nextCoreWebVitals,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Quarantined v2 rewrite (see REPOSITORY_AUDIT.md, recovery decision D2):
    // reference code excluded from lint until it is reconciled in Phase 4.
    "src/engine/**",
    "src/components/Overlays.tsx",
    "src/components/Gunsmith.tsx",
    "src/components/Barracks.tsx",
    "src/components/weaponIcon.tsx",
    "src/lib/rooms.ts",
  ]),
]);
