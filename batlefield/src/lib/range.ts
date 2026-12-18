// ============================================================
// FIRING RANGE — the ballistics readout, head-less (task 5L)
// ============================================================
//
// The range tab promises that "the damage matches the ballistics table exactly",
// which is only credible if the range and the game *are the same maths*. They
// are: this module calls the shipped `weaponStats`, `rarityDmgMult` and the same
// falloff interpolation `game.ts` applies to a bullet, so a dummy at 63 m takes
// exactly what a bot at 63 m takes.
//
// Pure: no three.js, no React, no DOM, so `range.test.ts` can compare every
// weapon at every distance against the engine's formula.

import { WEAPONS, rarityDmgMult } from "@/game/weaponsData";
import type { Attachments, Rarity, WeaponClass } from "@/game/types";
import { weaponStats } from "@/lib/loadouts";
import { clamp, lerp } from "@/game/utils";

/** A player's health, which is what "shots to kill" is measured against. */
export const DUMMY_HP = 100;
/** The range's dummy can be armoured; one plate absorbs this much. */
export const DUMMY_PLATE = 50;

export const RANGE_MIN_METERS = 5;
export const RANGE_MAX_METERS = 200;

export interface RangeQuery {
  defId: string;
  attachments?: Attachments;
  rarity?: Rarity;
  distance: number;
  headshot: boolean;
  /** Whether the dummy has a plate on (150 effective HP instead of 100). */
  plated?: boolean;
}

export interface RangeShot {
  /** Damage of one bullet (or one pellet, for a shotgun) at this distance. */
  damage: number;
  /** Damage of the whole trigger pull (pellets included). */
  burst: number;
  /** Pellets per trigger pull. */
  pellets: number;
  headshot: boolean;
  /** 0..1 multiplier applied for distance. */
  falloff: number;
  /** M/s of the interval between shots. */
  shotsPerSecond: number;
  /** Seconds from the first shot to the killing one (including the last one). */
  ttk: number;
  /** Trigger pulls needed to kill the dummy. */
  shotsToKill: number;
  /** Damage the dummy will actually take from `shotsToKill` pulls. */
  effectiveHp: number;
}

/** The engine's own falloff curve, exposed so the range cannot drift from it. */
export function damageAtDistance(defId: string, distance: number, rarity: Rarity = "common"): number {
  const def = WEAPONS[defId];
  if (!def) return 0;
  const d = clamp(Number.isFinite(distance) ? distance : 0, 0, RANGE_MAX_METERS);
  const base = def.damage * rarityDmgMult(rarity, def);
  const t = clamp((d - def.range[0]) / Math.max(1e-6, def.range[1] - def.range[0]), 0, 1);
  return base * lerp(1, def.minDmgMult, t);
}

/**
 * One trigger pull at a distance.
 *
 * `ttk` counts from the first shot: a weapon that kills in two pulls at 600 rpm
 * kills in 0.1 s, not 0.2 s, because the first pull is the start of the clock.
 */
export function rangeShot(query: RangeQuery): RangeShot {
  const def = WEAPONS[query.defId] ?? WEAPONS[Object.keys(WEAPONS)[0]];
  const stats = weaponStats(def.id, query.attachments ?? {}, query.rarity ?? "common");
  const d = clamp(Number.isFinite(query.distance) ? query.distance : 0, RANGE_MIN_METERS, RANGE_MAX_METERS);
  const falloff = def.range[1] > def.range[0] ? clamp((d - def.range[0]) / (def.range[1] - def.range[0]), 0, 1) : 1;
  const perPellet = damageAtDistance(def.id, d, query.rarity ?? "common") * (query.headshot ? def.headMult : 1);
  const burst = perPellet * Math.max(1, def.pellets);
  const hp = DUMMY_HP + (query.plated ? DUMMY_PLATE : 0);
  const pulls = Math.max(1, Math.ceil(hp / Math.max(0.01, burst)));
  const sps = Math.max(0.01, stats.rpm / 60);
  return {
    damage: round2(perPellet),
    burst: round2(burst),
    pellets: Math.max(1, def.pellets),
    headshot: query.headshot,
    falloff: round2(1 - lerp(0, 1 - def.minDmgMult, falloff)),
    shotsPerSecond: round2(sps),
    ttk: round3((pulls - 1) / sps),
    shotsToKill: pulls,
    effectiveHp: hp,
  };
}

/** Which class a weapon is, for the range's target grouping. */
export function classOf(defId: string): WeaponClass {
  return WEAPONS[defId]?.cls ?? "ar";
}

/** Time-to-kill table across the whole range, for the little spark line. */
export function ttkCurve(defId: string, headshot: boolean, step = 20): { distance: number; ttk: number }[] {
  const out: { distance: number; ttk: number }[] = [];
  for (let d = RANGE_MIN_METERS; d <= RANGE_MAX_METERS; d += step) {
    out.push({ distance: d, ttk: rangeShot({ defId, distance: d, headshot }).ttk });
  }
  return out;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
