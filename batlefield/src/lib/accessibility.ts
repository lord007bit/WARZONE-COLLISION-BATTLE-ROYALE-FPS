// ============================================================
// ACCESSIBILITY — colour-blind palettes, ADS mode, callout vocabulary (3.5)
// ============================================================
//
// Three player-facing options that all have to survive a round trip through
// `localStorage` and `POST /api/profile`, and all have to degrade to something
// playable when an older profile (or a hand-edited one) arrives:
//
//   `adsMode`     hold-to-aim (the default) or a toggle;
//   `colorblind`  a HUD palette preset — the HUD repaints itself from
//                 `paletteFor()`, never from hard-coded hex values;
//   `subtitles`   the visual callout strip, so audio is never the only channel
//                 that carries [ZONE CLOSING] or [THUNDER].
//
// Pure module: no React, no DOM. The palettes are plain strings, which is what
// lets the HUD apply them as CSS custom properties and lets the unit suite
// assert contrast-preserving invariants without a browser.

/** Selectable palette presets. `default` is the shipped HUD. */
export const COLORBLIND_MODES = ["default", "deuteranopia", "protanopia", "tritanopia"] as const;
export type ColorblindMode = (typeof COLORBLIND_MODES)[number];

/** How aim-down-sights behaves. */
/**
 * Ceiling for camera shake when the player's OS asks for reduced motion.
 *
 * Not zero: a completely frozen frame loses the hit feedback that a shake is
 * meant to carry, so the build keeps a third of the motion.
 */
export const REDUCED_MOTION_SHAKE = 0.35;

export const ADS_MODES = ["hold", "toggle"] as const;
export type AdsMode = (typeof ADS_MODES)[number];

export const ADS_MODE_LABELS: Record<AdsMode, string> = {
  hold: "HOLD",
  toggle: "TOGGLE",
};

export const COLORBLIND_LABELS: Record<ColorblindMode, string> = {
  default: "DEFAULT",
  deuteranopia: "DEUTERANOPIA",
  protanopia: "PROTANOPIA",
  tritanopia: "TRITANOPIA",
};

/**
 * Every colour the in-match HUD needs.
 *
 * `danger` / `good` / `hazard` / `info` mirror the four CSS custom properties
 * the whole app already themes with, so overriding them on the HUD root
 * recolours panels, bars and contract rows in one place. The remaining entries
 * are the elements that were hard-coded white/red before (crosshair, hit
 * markers, the victim name in the killfeed and the damage arc).
 */
export interface HudPalette {
  danger: string;
  good: string;
  hazard: string;
  info: string;
  /** Reticle colour; white by default so it reads on any surface. */
  crosshair: string;
  /** Hit marker that did not kill. */
  hit: string;
  /** Headshot hit marker. */
  headshot: string;
  /** Kill-confirming hit marker. */
  kill: string;
  /** Victim name in the killfeed. */
  victim: string;
  /** Damage-direction arc. */
  arc: string;
}

/**
 * Palettes tuned per deficiency.
 *
 * The four accent colours are kept distinguishable on the two axes that are
 * always available (lightness and blue–yellow), so a preset never relies on a
 * red/green difference the player cannot see. Redundant cues are untouched and
 * still carry the meaning (icons, text labels, `[HUMAN]` tags, hit-marker shape).
 */
export const HUD_PALETTES: Record<ColorblindMode, HudPalette> = {
  default: {
    danger: "#ff453a",
    good: "#3aff72",
    hazard: "#ffd23f",
    info: "#4aa8ff",
    crosshair: "rgba(255,255,255,0.92)",
    hit: "#ffffff",
    headshot: "#ffd23f",
    kill: "#ff453a",
    victim: "#f87171",
    arc: "rgba(255,60,40,0.85)",
  },
  // Green cones damaged: red↔green collapses, so danger becomes magenta and
  // success becomes blue. Hazard stays yellow (intact), info becomes cyan.
  deuteranopia: {
    danger: "#ff5fa2",
    good: "#59c8ff",
    hazard: "#ffd400",
    info: "#8fd4ff",
    crosshair: "rgba(255,255,255,0.95)",
    hit: "#ffffff",
    headshot: "#ffd400",
    kill: "#ff5fa2",
    victim: "#ff8fc0",
    arc: "rgba(255,95,162,0.85)",
  },
  // Red cones damaged: red reads dark, so danger is pushed to orange-magenta
  // and success to a bright cyan-blue that keeps its lightness separation.
  protanopia: {
    danger: "#ff8a3d",
    good: "#43d9ff",
    hazard: "#ffe066",
    info: "#7cc4ff",
    crosshair: "rgba(255,255,255,0.95)",
    hit: "#ffffff",
    headshot: "#ffe066",
    kill: "#ff8a3d",
    victim: "#ffb37a",
    arc: "rgba(255,138,61,0.85)",
  },
  // Blue cones damaged: blue reads dark, so info shifts to teal-green and the
  // danger/hazard pair moves to magenta/amber.
  tritanopia: {
    danger: "#ff4d7d",
    good: "#5ce65c",
    hazard: "#ffbf3f",
    info: "#3fe0c0",
    crosshair: "rgba(255,255,255,0.95)",
    hit: "#ffffff",
    headshot: "#ffbf3f",
    kill: "#ff4d7d",
    victim: "#ff97b0",
    arc: "rgba(255,77,125,0.85)",
  },
};

/** Lenient palette lookup: an unknown preset is the default, never a crash. */
export function paletteFor(mode: unknown): HudPalette {
  return typeof mode === "string" && (COLORBLIND_MODES as readonly string[]).includes(mode)
    ? HUD_PALETTES[mode as ColorblindMode]
    : HUD_PALETTES.default;
}

/** Lenient ADS lookup; anything that is not `toggle` is hold-to-aim. */
export function adsModeOf(value: unknown): AdsMode {
  return value === "toggle" ? "toggle" : "hold";
}

/** Lenient boolean for the subtitle strip. */
export function subtitlesOf(value: unknown): boolean {
  return value === true;
}

/**
 * The callout vocabulary the HUD can print.
 *
 * The engine posts these as `CalloutLine`s; keeping the text in one table means
 * a subtitle and an on-screen announcement can never disagree about wording.
 */
export const CALLOUT_KINDS = [
  "zone-closing",
  "supply",
  "thunder",
  "gunfire",
  "explosion",
  "insertion",
  "down",
  // 5K: the diegetic cues that carry information (a mask, a heartbeat, a
  // bullet's crack) each get a subtitle, so audio is never the only channel.
  "mask",
  "heartbeat",
  "crack",
] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

export const CALLOUT_LABELS: Record<CalloutKind, string> = {
  "zone-closing": "ZONE CLOSING",
  supply: "SUPPLY DROP INBOUND",
  thunder: "THUNDER",
  gunfire: "GUNFIRE NEARBY",
  explosion: "EXPLOSION",
  insertion: "INSERTION",
  down: "SQUADMATE DOWN",
  mask: "GAS MASK ON",
  heartbeat: "LAST FEW ALIVE",
  crack: "ROUNDS INCOMING",
};

/** Maximum live callouts kept on the strip. */
export const CALLOUT_LIMIT = 3;
/** Seconds a callout stays on the strip. */
export const CALLOUT_TTL = 4.5;
