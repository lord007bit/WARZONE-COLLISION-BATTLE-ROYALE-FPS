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
/**
 * Drizzle needs a `dbCredentials.url` even for commands that never connect, so
 * the placeholder below is only ever used by `drizzle-kit generate` (a purely
 * local, offline operation that reads `schema.ts`). Every command that talks to
 * a database refuses to run without a real URL, with an actionable message.
 */
const PLACEHOLDER_URL = "postgresql://placeholder@127.0.0.1:5432/placeholder";

/** Commands that only touch the local filesystem. */
const OFFLINE_COMMANDS = new Set(["generate", "check", "up"]);

const command = process.argv.slice(2).find((arg) => !arg.startsWith("-"));
const databaseUrl = process.env.DATABASE_URL;
const offline = command !== undefined && OFFLINE_COMMANDS.has(command);

if (!databaseUrl && !offline) {
  throw new Error(
    "DATABASE_URL is not set. Copy .env.example to .env and point it at a PostgreSQL instance before running drizzle-kit (npm run db:push / db:migrate / db:studio). `npm run db:generate` works without it.",
  );
}

export default {
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: databaseUrl ?? PLACEHOLDER_URL },
  strict: true,
  verbose: true,
} satisfies Config;
