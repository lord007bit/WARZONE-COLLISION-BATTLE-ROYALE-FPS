// ============================================================
// KEYBINDS — defaults, strict/lenient parsing, conflicts, live lookups
// ============================================================
//
// A binding map arrives from `localStorage`, the settings modal and the API, so
// it needs both a lenient reader (a corrupt cache must never leave the player
// unable to move) and a strict one (a hand-written payload must be rejected,
// not repaired). Both directions are pinned here.

import assert from "node:assert/strict";
import {
  DEFAULT_KEYBINDS,
  KEY_ACTIONS,
  KEY_ACTION_LABELS,
  KEY_GROUPS,
  RESERVED_CODES,
  bindingHint,
  defaultKeybinds,
  describeKey,
  findConflicts,
  SHARED_KEY_GROUPS,
  held,
  isBindableCode,
  keybindsEqual,
  parseKeybinds,
  pressed,
  sanitizeKeybinds,
  withBinding,
  type KeyAction,
} from "../../../src/lib/keybinds";
import { suite, section, test } from "../harness";

suite("keybinds");

section("the shipped defaults");

test("every action has a unique, bindable default", () => {
  assert.equal(new Set(KEY_ACTIONS).size, KEY_ACTIONS.length, "action ids must be unique");
  const byCode = new Map<string, string[]>();
  for (const action of KEY_ACTIONS) {
    const code = DEFAULT_KEYBINDS[action];
    assert.ok(code, `${action} has no default`);
    assert.ok(isBindableCode(code), `${action} defaults to unbindable ${code}`);
    byCode.set(code, [...(byCode.get(code) ?? []), action]);
  }
  // Two actions may ship on one key only when they are declared as a shared
  // group (sprint + hold breath on Shift): the engine resolves the pair from
  // context, so the player never has to pick.
  for (const [code, actions] of byCode) {
    if (actions.length === 1) continue;
    assert.ok(
      SHARED_KEY_GROUPS.some((group) => actions.every((action) => group.includes(action as KeyAction))),
      `${code} is shared by ${actions.join(" + ")} without a declared group`,
    );
  }
  assert.deepEqual(findConflicts(DEFAULT_KEYBINDS), [], "the shipped defaults must never conflict");
});

test("inspect is not on the inventory key", () => {
  // Inventory owns I; the inspects animation must never steal it.
  assert.equal(DEFAULT_KEYBINDS.inspect, "KeyY");
  assert.notEqual(DEFAULT_KEYBINDS.inspect, DEFAULT_KEYBINDS.inventory);
  assert.equal(DEFAULT_KEYBINDS.holdBreath, "ShiftLeft", "breath hold shares shift with sprint");
});

test("the movement defaults are the ones the engine reads", () => {
  assert.equal(DEFAULT_KEYBINDS.forward, "KeyW");
  assert.equal(DEFAULT_KEYBINDS.back, "KeyS");
  assert.equal(DEFAULT_KEYBINDS.left, "KeyA");
  assert.equal(DEFAULT_KEYBINDS.right, "KeyD");
  assert.equal(DEFAULT_KEYBINDS.jump, "Space");
  assert.equal(DEFAULT_KEYBINDS.map, "KeyM");
  assert.equal(DEFAULT_KEYBINDS.inventory, "KeyI");
});

test("labels and groups cover every action exactly once", () => {
  const grouped: string[] = [];
  for (const group of KEY_GROUPS) {
    assert.ok(group.title.length > 0);
    for (const action of group.actions) grouped.push(action);
  }
  assert.deepEqual([...grouped].sort(), [...KEY_ACTIONS].sort(), "the modal must show every action");
  assert.equal(new Set(grouped).size, grouped.length, "no action may be listed twice");
  for (const action of KEY_ACTIONS) assert.ok(KEY_ACTION_LABELS[action].length > 0, `${action} has no label`);
});

section("code helpers");

test("isBindableCode accepts real keys and refuses the reserved ones", () => {
  for (const code of ["KeyW", "Space", "ArrowUp", "ShiftLeft", "Digit1", "Numpad4", "Backquote", "F1"]) {
    assert.equal(isBindableCode(code), true, `${code} should be bindable`);
  }
  for (const code of RESERVED_CODES) {
    assert.equal(isBindableCode(code), false, `${code} is reserved (the UI needs it)`);
  }
  for (const code of ["", "keyw", "KeyWW", "Mouse0", "Keyé", "Digit10", 42, null, undefined]) {
    assert.equal(isBindableCode(code), false, `${String(code)} is not a key code`);
  }
});

test("describeKey prints short labels", () => {
  assert.equal(describeKey("KeyW"), "W");
  assert.equal(describeKey("Digit1"), "1");
  assert.equal(describeKey("Numpad4"), "NUM4");
  assert.equal(describeKey("ShiftLeft"), "L-SHIFT");
  assert.equal(describeKey("ControlRight"), "R-CTRL");
  assert.equal(describeKey("ArrowUp"), "↑");
  assert.equal(describeKey("Space"), "SPACE");
  assert.equal(bindingHint(DEFAULT_KEYBINDS, "map"), "M");
});

section("lenient parsing");

test("junk input still yields a fully playable map", () => {
  const cases: unknown[] = [null, undefined, 42, "KeyW", [], {}, { forward: 7 }, { forward: "Escape" }];
  for (const input of cases) {
    const binds = sanitizeKeybinds(input);
    assert.equal(keybindsEqual(binds, DEFAULT_KEYBINDS), true, `input ${JSON.stringify(input) ?? "undefined"}`);
  }
});

test("valid overrides survive and unknown actions are dropped", () => {
  const binds = sanitizeKeybinds({
    forward: "ArrowUp",
    jump: "KeyJ",
    notAnAction: "KeyZ",
    back: "invalid-code",
  });
  assert.equal(binds.forward, "ArrowUp");
  assert.equal(binds.jump, "KeyJ");
  assert.equal(binds.back, DEFAULT_KEYBINDS.back, "an invalid code falls back to the default");
  assert.equal("notAnAction" in binds, false, "unknown actions are not persisted");
});

section("strict parsing");

test("a partial map is legal and is completed from the defaults", () => {
  const result = parseKeybinds({ forward: "ArrowUp" });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.forward, "ArrowUp");
  assert.equal(result.value.back, DEFAULT_KEYBINDS.back);
  assert.equal(keybindsEqual(result.value, sanitizeKeybinds({ forward: "ArrowUp" })), true);
});

test("an empty map is valid and means the defaults", () => {
  const result = parseKeybinds({});
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(keybindsEqual(result.value, DEFAULT_KEYBINDS), true);
});

test("malformed payloads are rejected with a message, never repaired", () => {
  const cases: unknown[] = [
    null,
    "KeyW",
    ["forward"],
    { notAnAction: "KeyZ" },
    { forward: "Escape" },
    { forward: 7 },
    { forward: null },
  ];
  for (const input of cases) {
    const result = parseKeybinds(input);
    assert.equal(result.ok, false, `input ${JSON.stringify(input) ?? "undefined"} should be rejected`);
    if (!result.ok) assert.ok(result.error.length > 0, "an error message must explain the failure");
  }
  const unknown = parseKeybinds({ notAnAction: "KeyZ" });
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.match(unknown.error, /notAnAction/, "the message names the offending action");
});

section("conflicts, editing and live lookups");

test("findConflicts reports every shared code in action order", () => {
  const binds = withBinding(DEFAULT_KEYBINDS, "crouch", "ShiftLeft"); // collides with sprint
  const conflicts = findConflicts(binds);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].code, "ShiftLeft");
  assert.deepEqual(
    conflicts[0].actions,
    ["sprint", "crouch", "holdBreath", "boost"],
    "actions are in KEY_ACTIONS order; a group only excuses its own members",
  );

  const triple = withBinding(withBinding(DEFAULT_KEYBINDS, "heal", "KeyG"), "medkit", "KeyG");
  const grouped = findConflicts(triple);
  assert.equal(grouped.length, 1);
  assert.deepEqual(grouped[0].actions, ["grenade", "heal", "medkit"]);
});

test("withBinding replaces one action without mutating the original", () => {
  const original = defaultKeybinds();
  const edited = withBinding(original, "sprint", "ShiftRight");
  assert.equal(edited.sprint, "ShiftRight");
  assert.equal(original.sprint, "ShiftLeft", "the input map must not be mutated");
  assert.equal(withBinding(original, "sprint", "Escape").sprint, "ShiftLeft", "reserved codes are ignored");
  assert.equal(keybindsEqual(original, defaultKeybinds()), true);
});

test("defaultKeybinds returns a fresh copy every time", () => {
  const a = defaultKeybinds();
  const b = defaultKeybinds();
  assert.notEqual(a, b, "callers must not share the module's object");
  assert.equal(keybindsEqual(a, b), true);
  a.forward = "ArrowUp";
  assert.equal(b.forward, "KeyW");
  assert.equal(DEFAULT_KEYBINDS.forward, "KeyW", "the exported default must stay untouchable");
});

test("held/pressed read the rebound key, not the hard-coded one", () => {
  const binds = withBinding(DEFAULT_KEYBINDS, "sprint", "ControlLeft");
  const down = new Set(["ControlLeft"]);
  const justPressed = new Set(["ControlLeft"]);
  assert.equal(held(down, binds, "sprint"), true);
  assert.equal(pressed(justPressed, binds, "sprint"), true);
  assert.equal(held(new Set(["ShiftLeft"]), binds, "sprint"), false, "the old key must stop working");
  assert.equal(pressed(new Set(["ShiftLeft"]), binds, "sprint"), false);
  assert.equal(held(new Set(), binds, "forward"), false);
  assert.equal(pressed(new Set(["KeyW"]), binds, "forward"), true);
});
