// ============================================================
// OPTICS — the sight picture, as data (Phase 5A)
// ============================================================
//
// Before this module the game had one crosshair for nine weapons, and aiming
// simply hid it. A player could not tell an ACOG from a red dot except by how
// much the world zoomed.
//
// Everything about a sight picture now lives here as pure data and pure maths:
//
//   • magnification and the ADS field of view derived from it;
//   • which reticle to draw (post, dot, circle-dot, chevron, mil-dot);
//   • the scope vignette and the parallax shift that sells it as glass;
//   • the illuminated colour strength, which the HUD applies through the
//     colourblind palette so a reticle is never the only cue.
//
// No DOM, no three.js, no React — the HUD, the Armory preview, the settings
// modal and the tests all read the same table, so a sight cannot look one way in
// the menu and another in a match.

import { opticZoom } from "@/game/weaponsData";

/** The reticle glyph families. One SVG renderer per family. */
export const RETICLE_KINDS = ["post", "dot", "circle-dot", "chevron", "mil-dot"] as const;
export type ReticleKind = (typeof RETICLE_KINDS)[number];

/** Optic ids that can be mounted (mirrors `weaponsData.ATTACHMENTS`). */
export const OPTIC_IDS = ["reflex", "holo2x", "scope4x"] as const;
export type OpticId = (typeof OPTIC_IDS)[number] | "iron";

export interface OpticSpec {
  id: OpticId;
  /** Menu label. */
  label: string;
  /** World magnification while fully aimed. */
  magnification: number;
  reticle: ReticleKind;
  /**
   * Scope vignette, 0 (none) → 1 (full). The HUD turns this into a radial mask
   * radius: a 1× dot leaves the screen alone, a 4× scope closes it down.
   */
  vignette: number;
  /**
   * Parallax in CSS pixels per degree of look over the reticle. Real glass
   * shifts its reticle against the target when the eye moves; a tiny amount of
   * it is the single cheapest "this is an optic" cue in the game.
   */
  parallax: number;
  /** Reticle size in CSS pixels at 1× HUD scale. */
  size: number;
  /** 0..1 — how hot the illuminated point burns. */
  illumination: number;
  /** Sway reduction while aiming through this optic (1 = no help). */
  steadiness: number;
}

const IRON: OpticSpec = {
  id: "iron",
  label: "IRON SIGHTS",
  magnification: 1,
  reticle: "post",
  vignette: 0,
  parallax: 0,
  size: 26,
  illumination: 0,
  steadiness: 1,
};

const SPECS: Record<Exclude<OpticId, "iron">, OpticSpec> = {
  reflex: {
    id: "reflex",
    label: "REFLEX",
    magnification: 1.25,
    reticle: "dot",
    vignette: 0.06,
    parallax: 0.35,
    size: 24,
    illumination: 1,
    steadiness: 1.06,
  },
  holo2x: {
    id: "holo2x",
    label: "HOLO 2×",
    magnification: 2,
    reticle: "circle-dot",
    vignette: 0.18,
    parallax: 0.5,
    size: 34,
    illumination: 0.9,
    steadiness: 1.14,
  },
  scope4x: {
    id: "scope4x",
    label: "4× SCOPE",
    magnification: 4,
    reticle: "mil-dot",
    vignette: 0.72,
    parallax: 0.75,
    size: 62,
    illumination: 0.75,
    steadiness: 1.3,
  },
};

/** A scope on a sniper is 6×, not 4×: the optic id is a class of glass. */
const SNIPER_SCOPE: OpticSpec = {
  ...SPECS.scope4x,
  id: "scope4x",
  label: "6× SCOPE",
  magnification: 6,
  vignette: 0.86,
  parallax: 0.9,
  size: 78,
  steadiness: 1.38,
};

export function isOpticId(value: unknown): value is OpticId {
  return value === "iron" || (typeof value === "string" && (OPTIC_IDS as readonly string[]).includes(value));
}

/**
 * The sight picture for a weapon.
 *
 * A weapon with no optic gets iron sights, and a sniper's `scope4x` resolves to
 * the 6× glass it actually ships with. `magnification` never falls below 1 and
 * never exceeds 8, which keeps the ADS FOV solver safe for any future optic.
 */
export function opticFor(cls: string | null | undefined, opticId: string | null | undefined): OpticSpec {
  if (!isOpticId(opticId) || opticId === "iron") return IRON;
  if (opticId === "scope4x" && (cls === "sniper" || cls === "dmr")) return SNIPER_SCOPE;
  return SPECS[opticId];
}

/** ADS FOV for a base FOV and an optic. */
export function adsFov(baseFov: number, magnification: number): number {
  // Defensive: this feeds `camera.updateProjectionMatrix()` every frame, so a
  // NaN from a corrupt setting must not blank the world.
  const base = Number.isFinite(baseFov) && baseFov > 0 ? baseFov : 90;
  const zoom = Number.isFinite(magnification) ? Math.max(1, Math.min(magnification, 8)) : 1;
  const fov = base / zoom;
  // Below ~14° the projection starts to look like a telephoto smear rather than
  // a scope, so the solver floors it — but never above the hip-fire FOV.
  return Math.max(Math.min(14, base), Math.min(fov, base));
}

/**
 * Parallax offset of the reticle, in CSS pixels.
 *
 * `lookX`/`lookY` are normalised look deltas (−1..1) since the last frame; the
 * offset is clamped so a fast flick cannot throw the reticle off the glass.
 */
export function parallaxOffset(spec: OpticSpec, lookX: number, lookY: number): { x: number; y: number } {
  const limit = 6;
  const lx = Number.isFinite(lookX) ? lookX : 0;
  const ly = Number.isFinite(lookY) ? lookY : 0;
  const x = Math.max(-limit, Math.min(limit, -lx * spec.parallax * 2.4));
  const y = Math.max(-limit, Math.min(limit, ly * spec.parallax * 2.4));
  return { x, y };
}

/**
 * Screen radius of the scope's clear aperture, 0..1 of the short axis.
 *
 * 1 means "no vignette at all". The HUD uses it as a radial-gradient stop, so a
 * scope closes the periphery without touching the centre.
 */
export function scopeAperture(spec: OpticSpec): number {
  const v = Math.max(0, Math.min(1, spec.vignette));
  return 1 - v * 0.62;
}

/** Steady-aim multiplier: how much this optic tames idle sway. */
export function opticSteadiness(opticId: string | null | undefined, cls: string | null | undefined): number {
  return opticFor(cls, opticId).steadiness;
}

/** Magnification the legacy attachment helper reports — kept in sync here. */
export function opticMagnification(opticId: string | null | undefined, cls: string | null | undefined): number {
  const spec = opticFor(cls, opticId);
  // `weaponsData.opticZoom` is the historical source of truth for the three
  // mountable optics; assert-compatibility is covered by `optics.test.ts`.
  return spec.id === "iron" ? opticZoom(opticId ?? undefined) : Math.max(spec.magnification, opticZoom(opticId ?? undefined));
}
