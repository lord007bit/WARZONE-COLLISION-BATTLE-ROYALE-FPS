// ============================================================
// KEYBINDS — the one typed table of what every key does (task 3.5)
// ============================================================
//
// The engine used to compare `KeyboardEvent.code` strings inline
// (`input.keys.has("KeyW")` in the player, the vehicles, the game loop and the
// React shell). That made rebinding impossible and let four files disagree
// about what a key meant.
//
// Now there is exactly one map:
//
//   • `Keybinds` is a `Record<KeyAction, KeyCode>` — every action always has a
//     code, so the engine never has to handle "unbound";
//   • the engine reads bindings through `held()` / `pressed()` instead of
//     string literals, so a rebind takes effect on the next frame;
//   • untrusted maps (localStorage, `POST /api/profile`, a `jsonb` column) go
//     through `sanitizeKeybinds` (lenient, always playable) or `parseKeybinds`
//     (strict, used by the API to reject malformed payloads with a 400);
//   • `findConflicts` reports two actions sharing a code so the settings modal
//     can warn instead of silently stealing a key from the player.
//
// Pure module: no React, no three.js, no DOM — unit-tested head-lessly.

/** Every rebindable action. Ids are stable: they are persisted. */
export const KEY_ACTIONS = [
  "forward",
  "back",
  "left",
  "right",
  "sprint",
  "crouch",
  "jump",
  "reload",
  "interact",
  "use",
  "grenade",
  "armorPlate",
  "heal",
  "medkit",
  "map",
  "inventory",
  "fireMode",
  "slot1",
  "slot2",
  "slot3",
  // ---- Phase 5A ----
  /** Play the weapon inspect animation. Never `I`: inventory owns that key. */
  "inspect",
  /** Hold to steady the aim while ADS. Shares `Shift` with sprint by design. */
  "holdBreath",
  /** Cycle the carried throwable (frag → smoke → flash → incendiary). */
  "grenadeCycle",
  /** Skip the insertion cinematic and go straight to the jump (task 5D). */
  "skipCinematic",
  /**
   * Squad ping wheel (task 5H). `KeyX` is bound to nothing else, and in
   * particular not to `KeyQ`/`KeyE` — spectating hard-codes those two for the
   * target cycle, and a ping wheel that stole one would be unshippable. The
   * suite asserts the shipped map has no conflicts at all.
   */
  "ping",
  // ---- Phase 5J: driving context ----
  /**
   * Handbrake. Shares `Space` with jump because the two never coexist: on foot
   * Space jumps, at the wheel it locks the rears. `SHARED_KEY_GROUPS` says so,
   * which keeps `findConflicts` empty for the shipped map.
   */
  "handbrake",
  /** Boost. Shares `Shift` with sprint/hold-breath for the same reason. */
  "boost",
  /** Horn — one short blast per press. */
  "horn",
  /** Cycle the occupied seat (driver → passenger → gunner → driver). */
  "swapSeat",
  /** Cycle the radio: off → station 1 → station 2 → off. */
  "radio",
] as const;

export type KeyAction = (typeof KEY_ACTIONS)[number];

/** A `KeyboardEvent.code` value (`"KeyW"`, `"ShiftLeft"`, `"Digit1"`…). */
export type KeyCode = string;

export type Keybinds = Record<KeyAction, KeyCode>;

export const DEFAULT_KEYBINDS: Keybinds = {
  forward: "KeyW",
  back: "KeyS",
  left: "KeyA",
  right: "KeyD",
  sprint: "ShiftLeft",
  crouch: "KeyC",
  jump: "Space",
  reload: "KeyR",
  interact: "KeyE",
  use: "KeyF",
  grenade: "KeyG",
  armorPlate: "Digit4",
  heal: "Digit5",
  medkit: "Digit6",
  map: "KeyM",
  inventory: "KeyI",
  fireMode: "KeyB",
  slot1: "Digit1",
  slot2: "Digit2",
  slot3: "Digit3",
  inspect: "KeyY",
  holdBreath: "ShiftLeft",
  grenadeCycle: "KeyV",
  skipCinematic: "Backspace",
  ping: "KeyX",
  handbrake: "Space",
  boost: "ShiftLeft",
  horn: "KeyH",
  swapSeat: "KeyN",
  radio: "KeyJ",
};

/** Human labels for the settings rows. */
export const KEY_ACTION_LABELS: Record<KeyAction, string> = {
  forward: "MOVE FORWARD",
  back: "MOVE BACK",
  left: "STRAFE LEFT",
  right: "STRAFE RIGHT",
  sprint: "SPRINT",
  crouch: "CROUCH",
  jump: "JUMP / PARACHUTE",
  reload: "RELOAD",
  interact: "PICK UP / TAKE",
  use: "VEHICLE / REVIVE",
  grenade: "THROW FRAG",
  armorPlate: "ARMOR PLATE",
  heal: "BANDAGE",
  medkit: "MEDKIT",
  map: "TACTICAL MAP",
  inventory: "BACKPACK",
  fireMode: "FIRE MODE",
  slot1: "WEAPON SLOT 1",
  slot2: "WEAPON SLOT 2",
  slot3: "SIDEARM SLOT",
  inspect: "INSPECT WEAPON",
  holdBreath: "HOLD BREATH",
  grenadeCycle: "CYCLE THROWABLE",
  skipCinematic: "SKIP CINEMATIC",
  ping: "SQUAD PING",
  handbrake: "HANDBRAKE",
  boost: "NITRO BOOST",
  horn: "HORN",
  swapSeat: "SWAP SEAT",
  radio: "RADIO",
};

/** Display grouping in the settings modal. */
export const KEY_GROUPS: readonly { title: string; actions: readonly KeyAction[] }[] = [
  { title: "MOVEMENT", actions: ["forward", "back", "left", "right", "sprint", "crouch", "jump"] },
  { title: "COMBAT", actions: ["reload", "fireMode", "grenade", "grenadeCycle", "interact", "use", "holdBreath"] },
  { title: "GEAR", actions: ["armorPlate", "heal", "medkit", "slot1", "slot2", "slot3"] },
  { title: "INTERFACE", actions: ["map", "inventory", "inspect", "skipCinematic", "ping"] },
  { title: "DRIVING", actions: ["handbrake", "boost", "horn", "swapSeat", "radio"] },
];

/** Codes the UI and the browser own; rebinding them would break the modal. */
export const RESERVED_CODES: readonly KeyCode[] = ["Escape", "Tab", "F5", "F11", "F12", "Enter"];

/**
 * The standard `KeyboardEvent.code` vocabulary. Anything outside it is junk
 * arriving from a corrupt cache or a hand-written payload.
 */
const CODE_PATTERN =
  /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|F([1-9]|1[0-2])|Arrow(Up|Down|Left|Right)|(Shift|Control|Alt)(Left|Right)|Space|Tab|Enter|Escape|Backspace|CapsLock|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Insert|Delete|Home|End|PageUp|PageDown)$/;

/** True when `code` is a real key we are willing to bind. */
export function isBindableCode(code: unknown): code is KeyCode {
  return typeof code === "string" && CODE_PATTERN.test(code) && !RESERVED_CODES.includes(code);
}

/** Short, human-readable label for a code: `KeyW → W`, `ShiftLeft → L-SHIFT`. */
export function describeKey(code: KeyCode): string {
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code.startsWith("Numpad")) return `NUM${code.slice(6)}`;
  if (code === "ShiftLeft") return "L-SHIFT";
  if (code === "ShiftRight") return "R-SHIFT";
  if (code === "ControlLeft") return "L-CTRL";
  if (code === "ControlRight") return "R-CTRL";
  if (code === "AltLeft") return "L-ALT";
  if (code === "AltRight") return "R-ALT";
  if (code === "ArrowUp") return "↑";
  if (code === "ArrowDown") return "↓";
  if (code === "ArrowLeft") return "←";
  if (code === "ArrowRight") return "→";
  return code.toUpperCase();
}

/**
 * Actions that intentionally share a key.
 *
 * `holdBreath` lives on the same key as `sprint` because both are "hold shift":
 * the engine picks from context (aiming vs moving) and the settings modal must
 * not warn about a pair the game ships that way. `findConflicts` reports a
 * shared code only when the actions on it do not belong to one group.
 */
export const SHARED_KEY_GROUPS: readonly (readonly KeyAction[])[] = [
  ["sprint", "holdBreath", "boost"],
  ["jump", "handbrake"],
];

/** True when every action in `actions` belongs to one shared-bind group. */
function isSharedGroup(actions: readonly KeyAction[]): boolean {
  return SHARED_KEY_GROUPS.some((group) => actions.every((action) => group.includes(action)));
}

/**
 * Lenient: always returns a complete, bindable map.
 *
 * Unknown action names are ignored, unknown/invalid codes fall back to the
 * default for that action, and a missing entry is simply the default. This is
 * what keeps a corrupt `localStorage` blob from leaving the player unable to
 * move.
 */
export function sanitizeKeybinds(input: unknown): Keybinds {
  const out: Keybinds = { ...DEFAULT_KEYBINDS };
  if (typeof input !== "object" || input === null || Array.isArray(input)) return out;
  const record = input as Record<string, unknown>;
  for (const action of KEY_ACTIONS) {
    const value = record[action];
    if (isBindableCode(value)) out[action] = value;
  }
  return out;
}

export type KeybindParseResult =
  | { ok: true; value: Keybinds }
  | { ok: false; error: string };

/**
 * Strict: validates a binding map sent to the API.
 *
 * - the payload must be an object;
 * - an unknown action name is rejected (a typo must not silently vanish);
 * - every value must be a bindable `KeyboardEvent.code`;
 * - missing actions keep their default, so a partial map is legal;
 * - duplicates are *allowed* (two actions on one key is a legitimate, if odd,
 *   choice) and are surfaced by `findConflicts` in the UI instead.
 */
export function parseKeybinds(input: unknown): KeybindParseResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: "keybinds must be an object" };
  }
  const record = input as Record<string, unknown>;
  const known = new Set<string>(KEY_ACTIONS);
  const out: Keybinds = { ...DEFAULT_KEYBINDS };
  for (const [action, value] of Object.entries(record)) {
    if (!known.has(action)) return { ok: false, error: `unknown keybind action "${action}"` };
    if (!isBindableCode(value)) {
      return { ok: false, error: `keybinds.${action} must be a bindable key code` };
    }
    out[action as KeyAction] = value;
  }
  return { ok: true, value: out };
}

export interface KeyConflict {
  code: KeyCode;
  /** The actions sharing `code`, in `KEY_ACTIONS` order. */
  actions: KeyAction[];
}

/** Every code bound to more than one action. Empty means a clean map. */
export function findConflicts(binds: Keybinds): KeyConflict[] {
  const byCode = new Map<KeyCode, KeyAction[]>();
  for (const action of KEY_ACTIONS) {
    const code = binds[action];
    const list = byCode.get(code);
    if (list) list.push(action);
    else byCode.set(code, [action]);
  }
  const conflicts: KeyConflict[] = [];
  for (const [code, actions] of byCode) {
    if (actions.length > 1 && !isSharedGroup(actions)) conflicts.push({ code, actions });
  }
  return conflicts;
}

/** Replaces one action's key, leaving the rest untouched. */
export function withBinding(binds: Keybinds, action: KeyAction, code: KeyCode): Keybinds {
  const next: Keybinds = { ...binds };
  if (isBindableCode(code)) next[action] = code;
  return next;
}

/** A fresh copy of the shipped defaults (never the shared object). */
export function defaultKeybinds(): Keybinds {
  return { ...DEFAULT_KEYBINDS };
}

export function keybindsEqual(a: Keybinds, b: Keybinds): boolean {
  for (const action of KEY_ACTIONS) if (a[action] !== b[action]) return false;
  return true;
}

/** True while any key bound to `action` is held down. */
export function held(keys: ReadonlySet<string>, binds: Keybinds, action: KeyAction): boolean {
  return keys.has(binds[action]);
}

/** True on the frame a key bound to `action` was first pressed. */
export function pressed(justPressed: ReadonlySet<string>, binds: Keybinds, action: KeyAction): boolean {
  return justPressed.has(binds[action]);
}

/**
 * `"W"`-style hint for the HUD, e.g. `bindingHint(binds, "map")` → `"M"`.
 * Kept here so the HUD and the settings rows never format keys differently.
 */
export function bindingHint(binds: Keybinds, action: KeyAction): string {
  return describeKey(binds[action]);
}
