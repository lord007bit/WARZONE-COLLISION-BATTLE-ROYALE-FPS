// ============================================================
// ACCESSIBILITY — colourblind palettes, ADS mode, subtitle callouts (task 3.5)
// ============================================================
//
// The palettes are the one part of accessibility that cannot be checked by
// types: what matters is that every preset defines every colour the HUD asks
// for, that no preset relies on a red/green difference, and that an unknown
// value degrades to the default instead of crashing the HUD.

import assert from "node:assert/strict";
import {
  ADS_MODES,
  ADS_MODE_LABELS,
  CALLOUT_KINDS,
  CALLOUT_LABELS,
  CALLOUT_LIMIT,
  CALLOUT_TTL,
  COLORBLIND_LABELS,
  COLORBLIND_MODES,
  HUD_PALETTES,
  adsModeOf,
  paletteFor,
  subtitlesOf,
  type HudPalette,
} from "../../../src/lib/accessibility";
import { suite, section, test } from "../harness";

suite("accessibility");

const PALETTE_KEYS: (keyof HudPalette)[] = [
  "danger",
  "good",
  "hazard",
  "info",
  "crosshair",
  "hit",
  "headshot",
  "kill",
  "victim",
  "arc",
];

const COLOR = /^(#[0-9a-f]{6}|rgba?\([\d.,\s]+\))$/i;

section("palettes");

test("all four presets are present and labelled", () => {
  assert.deepEqual([...COLORBLIND_MODES], ["default", "deuteranopia", "protanopia", "tritanopia"]);
  for (const mode of COLORBLIND_MODES) {
    assert.ok(mode in HUD_PALETTES, `${mode} has no palette`);
    assert.ok(COLORBLIND_LABELS[mode].length > 0, `${mode} has no label`);
  }
});

test("every preset defines every colour the HUD reads, as a real colour", () => {
  for (const mode of COLORBLIND_MODES) {
    const palette = HUD_PALETTES[mode];
    assert.deepEqual(Object.keys(palette).sort(), [...PALETTE_KEYS].sort(), `${mode} has the wrong key set`);
    for (const key of PALETTE_KEYS) {
      assert.match(palette[key], COLOR, `${mode}.${key} is not a colour: ${palette[key]}`);
    }
  }
});

test("the presets actually differ where colour vision fails", () => {
  const base = HUD_PALETTES.default;
  for (const mode of ["deuteranopia", "protanopia", "tritanopia"] as const) {
    const palette = HUD_PALETTES[mode];
    assert.notEqual(palette.danger, base.danger, `${mode} must move the danger colour`);
    assert.notEqual(palette.good, base.good, `${mode} must move the success colour`);
    // Danger and success must never be the same colour in any preset, and must
    // not be the classic red/green pair the presets exist to avoid.
    assert.notEqual(palette.danger.toLowerCase(), palette.good.toLowerCase(), `${mode} danger == good`);
  }
  // Danger is what the player must never confuse with the safe-zone blue.
  for (const mode of COLORBLIND_MODES) {
    const palette = HUD_PALETTES[mode];
    assert.notEqual(palette.danger.toLowerCase(), palette.info.toLowerCase(), `${mode} danger == info`);
  }
});

test("the default palette is the one the CSS already themes with", () => {
  assert.equal(HUD_PALETTES.default.danger, "#ff453a");
  assert.equal(HUD_PALETTES.default.good, "#3aff72");
  assert.equal(HUD_PALETTES.default.hazard, "#ffd23f");
  assert.equal(HUD_PALETTES.default.info, "#4aa8ff");
  assert.equal(HUD_PALETTES.default.hit, "#ffffff");
});

test("paletteFor is lenient and never returns undefined", () => {
  for (const value of [undefined, null, 0, "", "DEUTERANOPIA", "junk", {}, []]) {
    assert.equal(paletteFor(value), HUD_PALETTES.default, `paletteFor(${String(value)})`);
  }
  for (const mode of COLORBLIND_MODES) {
    assert.equal(paletteFor(mode), HUD_PALETTES[mode]);
  }
});

section("aim-down-sights mode");

test("adsModeOf treats anything but `toggle` as hold", () => {
  assert.deepEqual([...ADS_MODES], ["hold", "toggle"]);
  assert.equal(adsModeOf("toggle"), "toggle");
  assert.equal(adsModeOf("hold"), "hold");
  for (const value of [undefined, null, "", "HOLD", "click", 1, true]) {
    assert.equal(adsModeOf(value), "hold", `adsModeOf(${String(value)})`);
  }
  assert.ok(ADS_MODE_LABELS.hold.length > 0 && ADS_MODE_LABELS.toggle.length > 0);
});

test("subtitlesOf only accepts a literal true", () => {
  assert.equal(subtitlesOf(true), true);
  for (const value of [false, undefined, null, 1, "true", {}]) {
    assert.equal(subtitlesOf(value), false, `subtitlesOf(${String(value)})`);
  }
});

section("callouts");

test("the callout vocabulary is complete and documented", () => {
  assert.ok(CALLOUT_KINDS.length >= 7);
  assert.equal(new Set(CALLOUT_KINDS).size, CALLOUT_KINDS.length);
  for (const kind of CALLOUT_KINDS) {
    const label = CALLOUT_LABELS[kind];
    assert.ok(label.length > 0, `${kind} has no label`);
    assert.equal(label, label.toUpperCase(), `${kind} should read as a bracketed callout`);
  }
  // The four the task names must exist with the exact wording.
  assert.equal(CALLOUT_LABELS["zone-closing"], "ZONE CLOSING");
  assert.equal(CALLOUT_LABELS.supply, "SUPPLY DROP INBOUND");
  assert.equal(CALLOUT_LABELS.thunder, "THUNDER");
  assert.equal(CALLOUT_LABELS.gunfire, "GUNFIRE NEARBY");
});

test("the strip is bounded in time and width", () => {
  assert.equal(CALLOUT_LIMIT, 3);
  assert.equal(CALLOUT_TTL, 4.5);
  assert.ok(Number.isFinite(CALLOUT_LIMIT) && CALLOUT_LIMIT > 0);
  assert.ok(Number.isFinite(CALLOUT_TTL) && CALLOUT_TTL > 0);
});
