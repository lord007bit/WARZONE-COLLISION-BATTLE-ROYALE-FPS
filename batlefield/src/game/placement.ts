// ============================================================
// PLACEMENT — pure battle-royale ranking maths
// ============================================================
//
// Kept free of three.js and DOM so the same function the engine runs can be
// exercised head-lessly by `scripts/verify-logic.ts`.
//
// The bug being fixed: the old code returned `teamsAlive` when the player was
// dead, which ranked a player who died with four teams still fighting as #4
// instead of #5, and ranked a player who died as the runner-up as #1.
//
// The rule is simple and always the same: the player finishes one place below
// every team that is still standing. With `E` enemy teams alive the placement
// is `E + 1` — 4 teams alive → #5, 1 team alive → #2, 0 teams alive → #1.

import type { SquadMode } from "./types";

/** Combatants in a full lobby (AI included). */
export const TOTAL_COMBATANTS = 60;

/** Members per team for each mode. */
export function squadSizeForMode(mode: SquadMode): number {
  switch (mode) {
    case "duo":
      return 2;
    case "squad":
      return 4;
    default:
      return 1;
  }
}

/** Number of teams in a full lobby for each mode (60 / 30 / 15). */
export function teamCountForMode(mode: SquadMode): number {
  return Math.floor(TOTAL_COMBATANTS / squadSizeForMode(mode));
}

/**
 * Final placement for the player.
 *
 * @param enemyTeamsAlive Teams still standing, excluding the player's own team.
 * @param totalTeams      Teams that started the match (`teamCountForMode`).
 */
export function computePlacement(enemyTeamsAlive: number, totalTeams: number): number {
  const teams = Number.isFinite(totalTeams) ? Math.trunc(totalTeams) : 1;
  const maxTeams = Math.max(teams, 1);
  const enemies = Number.isFinite(enemyTeamsAlive) ? Math.trunc(enemyTeamsAlive) : 0;
  const place = Math.max(enemies, 0) + 1;
  return Math.min(Math.max(place, 1), maxTeams);
}

/**
 * Placement as it is recorded for a finished match.
 *
 * A victory is always first. A defeat can never be first place, because that
 * would mean the player out-ranked a team that was still standing when they
 * died — the "#1 on defeat" bug. The natural `E + 1` rule is therefore floored
 * at 2 for losses and clamped to the lobby size.
 */
export function finalPlacement(
  won: boolean,
  enemyTeamsAlive: number,
  totalTeams: number,
): number {
  if (won) return 1;
  const teams = Number.isFinite(totalTeams) ? Math.max(1, Math.trunc(totalTeams)) : 1;
  const natural = computePlacement(enemyTeamsAlive, teams);
  return Math.min(Math.max(natural, 2), teams);
}
