import {
  pgTable,
  text,
  integer,
  boolean,
  jsonb,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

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
  bestPlacement: integer("best_placement"),
  settings: jsonb("settings").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const matches = pgTable("matches", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: text("profile_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),
  mode: text("mode").notNull().default("solo"),
  placement: integer("placement").notNull(),
  kills: integer("kills").notNull().default(0),
  damage: integer("damage").notNull().default(0),
  won: boolean("won").notNull().default(false),
  durationSec: integer("duration_sec").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type Profile = typeof profiles.$inferSelect;
export type MatchRow = typeof matches.$inferSelect;
