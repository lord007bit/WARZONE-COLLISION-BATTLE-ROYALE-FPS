import { sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/health
 *
 * Liveness + database readiness probe.
 *  - 200 `{ ok: true, configured: true }`            database reachable
 *  - 503 `{ ok: false, configured: false }`          DATABASE_URL not set (offline mode)
 *  - 503 `{ ok: false, configured: true, error }`    configured but unreachable
 *
 * The game itself does not depend on this endpoint: offline mode is supported.
 */
export async function GET() {
  if (!isDatabaseConfigured()) {
    return Response.json(
      { ok: false, configured: false, error: "DATABASE_URL is not set (offline mode)" },
      { status: 503 },
    );
  }

  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ ok: true, configured: true });
  } catch {
    return Response.json(
      { ok: false, configured: true, error: "database unreachable" },
      { status: 503 },
    );
  }
}
