import {
  pgTable,
  text,
  integer,
  boolean,
  jsonb,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Schema notes (Phase 1):
 *
 *  - Every Phase 1 change is *additive*: new columns carry a `default`, so an
 *    existing database can be pushed/migrated without touching a single row.
 *  - `profiles` holds career aggregates only. Field names match
 *    `CareerProfile` in `src/lib/progression.ts`, which is the single place the
 *    rollup maths lives — the route maps a row to that shape and back.
 *  - `matches.clientMatchId` is the client's idempotency key. It is nullable so
 *    legacy rows stay valid, and unique so a retried write cannot double-count.
 *  - Accuracy is stored per match in whole percent; summing percentages across
 *    matches is meaningless, so the career table deliberately has no `accuracy`
 *    column (a career hit rate is derived from kills/damage in Phase 2 UI).
 *  - `profiles.loadouts` (Phase 2A) is a second nullable `jsonb` blob holding
 *    `{ loadouts: [...], activeIndex }`. It is additive and optional: a row
 *    without it simply uses the defaults in `src/lib/loadouts.ts`.
 */
export const profiles = pgTable("profiles", {
  id: text("id").primaryKey(),
  callsign: text("callsign").notNull().default("OPERATOR"),
  level: integer("level").notNull().default(1),
  xp: integer("xp").notNull().default(0),
  kills: integer("kills").notNull().default(0),
  deaths: integer("deaths").notNull().default(0),
  wins: integer("wins").notNull().default(0),
  topFives: integer("top_fives").notNull().default(0),
  matchesPlayed: integer("matches_played").notNull().default(0),
  damageDealt: integer("damage_dealt").notNull().default(0),
  headshots: integer("headshots").notNull().default(0),
  contracts: integer("contracts").notNull().default(0),
  revives: integer("revives").notNull().default(0),
  bestPlacement: integer("best_placement"),
  settings: jsonb("settings").$type<Record<string, unknown>>(),
  /** Chosen kits + active slot; validated by `parseLoadouts` before it is written. */
  loadouts: jsonb("loadouts").$type<Record<string, unknown>>(),
  /**
   * Medals, daily challenges, perks and the calling card (5L).
   *
   * Nullable and defaulted so a pre-5L row is valid as-is; the route validates
   * with `parseCareerMeta` before writing and `sanitizeCareerMeta` on read, so
   * the column can only ever hold the exact envelope `toCareerJson` builds.
   */
  career: jsonb("career").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const matches = pgTable("matches", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Client-supplied idempotency key (see note above). */
  clientMatchId: text("client_match_id").unique(),
  profileId: text("profile_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),
  mode: text("mode").notNull().default("solo"),
  placement: integer("placement").notNull(),
  /** Teams that started the match, so `#N of M` stays truthful in history. */
  totalTeams: integer("total_teams").notNull().default(0),
  kills: integer("kills").notNull().default(0),
  damage: integer("damage").notNull().default(0),
  headshots: integer("headshots").notNull().default(0),
  contracts: integer("contracts").notNull().default(0),
  revives: integer("revives").notNull().default(0),
  /** Hit rate in whole percent (0–100). */
  accuracy: integer("accuracy").notNull().default(0),
  /** True only when the player actually died (never on a win). */
  died: boolean("died").notNull().default(false),
  won: boolean("won").notNull().default(false),
  durationSec: integer("duration_sec").notNull().default(0),
  xpGained: integer("xp_gained").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type Profile = typeof profiles.$inferSelect;
export type MatchRow = typeof matches.$inferSelect;
