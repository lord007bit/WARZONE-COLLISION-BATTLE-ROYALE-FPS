import "dotenv/config";

import type { Config } from "drizzle-kit";

/**
 * drizzle-kit configuration (schema push / migrations / studio).
 *
 * Credentials come from the `DATABASE_URL` environment variable only — nothing
 * secret is committed. `dotenv/config` loads `batlefield/.env` when present so
 * the same value drives both the Next.js API routes (see `src/db/index.ts`)
 * and the CLI.
 *
 * Usage: `npm run db:push` (apply schema), `npm run db:generate` (write SQL
 * migrations into ./drizzle), `npm run db:studio` (browse data).
 */
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error(
    "DATABASE_URL is not set. Copy .env.example to .env and point it at a PostgreSQL instance before running drizzle-kit.",
  );
}

export default {
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: databaseUrl },
  strict: true,
  verbose: true,
} satisfies Config;
