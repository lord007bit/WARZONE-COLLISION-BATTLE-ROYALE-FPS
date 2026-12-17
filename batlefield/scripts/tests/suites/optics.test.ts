// ============================================================
// OPTICS — the sight picture's data and maths (Phase 5A)
// ============================================================
//
// The overlay, the camera FOV and the sway model all read `lib/optics.ts`. If
// those three disagree, the player aims at something the bullet does not hit —
// the single worst bug an FPS can ship. These checks keep them in one place:
//
//   • every optic is a complete spec, distinct from its neighbours;
//   • magnification agrees with the legacy `weaponsData.opticZoom` table, so old
//     attachment data keeps its meaning;
//   • the scope on a sniper is 6×, everything else is what it says on the tin;
//   • FOV never goes below the 14° floor, and a bigger magnification is a
//     smaller FOV at every base value;
//   • parallax and aperture are clamped, monotonic and finite.

import assert from "node:assert/strict";
import {
  OPTIC_IDS,
  RETICLE_KINDS,
  adsFov,
  isOpticId,
  opticFor,
  opticMagnification,
  opticSteadiness,
  parallaxOffset,
  scopeAperture,
  type OpticId,
} from "../../../src/lib/optics";
import { opticZoom } from "../../../src/game/weaponsData";
import { suite, section, test } from "../harness";

suite("optics");

const ALL: readonly OpticId[] = ["iron", ...OPTIC_IDS];

section("the spec table");

test("every optic is complete and self-consistent", () => {
  for (const id of ALL) {
    const spec = opticFor(null, id);
    assert.equal(spec.id, id, `${id} resolves to itself`);
    assert.ok(spec.label.length > 0, `${id} has a label`);
    assert.ok(spec.magnification >= 1 && spec.magnification <= 8, `${id} magnification ${spec.magnification}`);
    assert.ok((RETICLE_KINDS as readonly string[]).includes(spec.reticle), `${id} reticle ${spec.reticle}`);
    assert.ok(spec.vignette >= 0 && spec.vignette <= 1, `${id} vignette`);
    assert.ok(spec.parallax >= 0 && spec.parallax <= 1, `${id} parallax`);
    assert.ok(spec.size >= 16 && spec.size <= 120, `${id} size`);
    assert.ok(spec.illumination >= 0 && spec.illumination <= 1, `${id} illumination`);
    assert.ok(spec.steadiness >= 1 && spec.steadiness <= 1.6, `${id} steadiness`);
  }
});

test("magnification is monotonic across the optics ladder", () => {
  const ladder = (["iron", "reflex", "holo2x", "scope4x"] as const).map((id) => opticFor("ar", id).magnification);
  for (let i = 1; i < ladder.length; i += 1) {
    assert.ok(ladder[i] > ladder[i - 1], `step ${i} magnifies more than step ${i - 1}`);
  }
});

test("a sniper's 4x scope is quoted as 6x, and nothing else changes", () => {
  const rifle = opticFor("ar", "scope4x");
  const sniper = opticFor("sniper", "scope4x");
  assert.equal(rifle.magnification, 4);
  assert.equal(sniper.magnification, 6);
  assert.ok(sniper.steadiness > rifle.steadiness, "the bigger scope steadies more");
  assert.ok(sniper.vignette > rifle.vignette, "and closes the periphery further");
  assert.equal(sniper.id, "scope4x", "it is still the same optic id");
});

test("an unknown optic or class falls back to irons instead of throwing", () => {
  for (const junk of [null, undefined, "", "red_dot", "acog", "SCOPE4X", 42 as unknown as string]) {
    const spec = opticFor("ar", junk);
    assert.equal(spec.id, "iron", `${String(junk)} falls back to irons`);
  }
  assert.equal(opticFor("spaceship", "reflex").id, "reflex", "an unknown class still gets its optic");
});

test("isOpticId accepts exactly the mountable ids", () => {
  for (const id of OPTIC_IDS) assert.equal(isOpticId(id), true);
  // `iron` is a valid *sight* but not a mountable optic id, and it is accepted
  // so a saved `iron` attachment hydrates instead of falling back silently.
  assert.equal(isOpticId("iron"), true);
  for (const junk of ["", "red_dot", "acog", null, undefined, 7, {}]) assert.equal(isOpticId(junk), false);
});

section("magnification compatibility");

test("the legacy attachment table and the optic table agree", () => {
  for (const id of OPTIC_IDS) {
    const legacy = opticZoom(id);
    const modern = opticFor("ar", id).magnification;
    assert.equal(modern, legacy, `${id}: ${modern} != ${legacy}`);
    assert.equal(opticMagnification(id, "ar"), legacy, `${id} keeps its historical value`);
  }
  assert.equal(opticZoom(undefined), 1, "no optic means no zoom");
  assert.equal(opticMagnification(undefined, "ar"), 1);
});

test("a weapon's own fallback zoom still wins when it is higher", () => {
  // The sniper's `zoom` on the weapon itself is 4; the optic table's 6 wins.
  assert.equal(opticMagnification("scope4x", "sniper"), 6);
  // Irons report the legacy 1, so `Player.adsZoom` can take the weapon maximum.
  assert.equal(opticMagnification("iron", "sniper"), 1);
});

section("field of view");

test("adsFov narrows with magnification and never drops below the floor", () => {
  const base = 78;
  let previous = Infinity;
  for (const mag of [1, 1.25, 2, 4, 6, 12]) {
    const fov = adsFov(base, mag);
    assert.ok(fov <= previous, `magnification ${mag} must not widen the view`);
    assert.ok(fov >= 14, `magnification ${mag} hit the floor: ${fov}`);
    previous = fov;
  }
  assert.equal(adsFov(base, 1), base, "1x changes nothing");
});

test("adsFov is finite for junk input", () => {
  for (const [base, mag] of [[0, 0], [-40, 2], [NaN, 2], [78, NaN], [78, -3], [200, 100]] as const) {
    const fov = adsFov(base, mag);
    assert.ok(Number.isFinite(fov), `fov(${base}, ${mag}) = ${fov}`);
  }
});

section("parallax and aperture");

test("parallax is small, signed and clamped", () => {
  const spec = opticFor("sniper", "scope4x");
  const still = parallaxOffset(spec, 0, 0);
  assert.ok(still.x === 0 && still.y === 0, "no look, no offset");
  const right = parallaxOffset(spec, 1, 0);
  assert.ok(right.x < 0, "looking right drags the reticle left against the glass");
  const down = parallaxOffset(spec, 0, 1);
  assert.ok(down.y > 0);
  for (const v of [-40, -1, 1, 40, NaN]) {
    const o = parallaxOffset(spec, v, v);
    assert.ok(Math.abs(o.x) <= 6 && Math.abs(o.y) <= 6, `parallax stays inside the glass (${v})`);
    assert.ok(Number.isFinite(o.x) && Number.isFinite(o.y), "parallax is always finite");
  }
});

test("aperture shrinks as the vignette grows", () => {
  assert.equal(scopeAperture(opticFor("ar", "iron")), 1, "irons are not a tube");
  const reflex = scopeAperture(opticFor("ar", "reflex"));
  const holo = scopeAperture(opticFor("ar", "holo2x"));
  const scope = scopeAperture(opticFor("sniper", "scope4x"));
  assert.ok(reflex > holo && holo > scope, "the sight picture narrows up the ladder");
  assert.ok(scope >= 0.4 && scope <= 0.6, `6x aperture ${scope} keeps a readable centre`);
});

section("steadiness");

test("steadiness rises with the optic and is never below 1", () => {
  const ladder = (["iron", "reflex", "holo2x", "scope4x"] as const).map((id) => opticSteadiness(id, "ar"));
  for (let i = 0; i < ladder.length; i += 1) {
    assert.ok(ladder[i] >= 1, `${i} steadies, never destabilises`);
    if (i > 0) assert.ok(ladder[i] >= ladder[i - 1], `${i} steadies at least as much as the one below`);
  }
});
