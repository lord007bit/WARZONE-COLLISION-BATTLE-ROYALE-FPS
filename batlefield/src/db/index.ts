import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

/**
 * PostgreSQL access layer.
 *
 * Design notes:
 *  - Nothing here throws at import time. A missing DATABASE_URL must not stop
 *    the dev server or the game from booting: the API routes check
 *    `isDatabaseConfigured()` and fall back to an explicit "offline" response,
 *    which the client already understands (local profile + local XP).
 *  - The pool is created on first use and cached on `globalThis` so Next.js
 *    hot reloads (and route handlers in the same process) reuse a single pool
 *    instead of opening a new one per module evaluation.
 *  - `getDb()` throws when the database is not configured; callers are expected
 *    to have checked `isDatabaseConfigured()` first.
 */

export type Database = NodePgDatabase<Record<string, never>>;

type DbGlobals = typeof globalThis & {
  __warzonePool?: Pool;
  __warzoneDb?: Database;
};

const globalForDb = globalThis as DbGlobals;

const CONNECTION_TIMEOUT_MS = 5_000;
const IDLE_TIMEOUT_MS = 30_000;
const MAX_POOL_CLIENTS = 4;

/** True when a connection string is configured. Cheap, safe to call in hot paths. */
export function isDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL;
  return typeof url === "string" && url.trim().length > 0;
}

/**
 * Returns the shared Drizzle client, creating the pool on first call.
 * @throws when DATABASE_URL is not configured.
 */
export function getDb(): Database {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || databaseUrl.trim().length === 0) {
    throw new Error(
      "DATABASE_URL is not configured — database access is unavailable (offline mode).",
    );
  }

  if (!globalForDb.__warzoneDb) {
    const pool =
      globalForDb.__warzonePool ??
      new Pool({
        connectionString: databaseUrl,
        max: MAX_POOL_CLIENTS,
        connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
        idleTimeoutMillis: IDLE_TIMEOUT_MS,
        allowExitOnIdle: true,
      });
    // An idle client that loses its connection (database restarted, network
    // dropped) emits 'error' on the pool. Without a listener Node treats it as
    // an unhandled error and prints a stack dump; the route handlers already
    // translate the failure into an offline response, so log one line and move
    // on. The pool reconnects by itself on the next query.
    pool.on("error", (error: Error) => {
      console.warn("[db] idle client error:", error.message);
    });
    globalForDb.__warzonePool = pool;
    globalForDb.__warzoneDb = drizzle(pool);
  }

  return globalForDb.__warzoneDb;
}
