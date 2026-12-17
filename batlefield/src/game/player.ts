// ============================================================
// PLAYER — FPS controller, inventory, health, weapon handling
// ============================================================
import * as THREE from "three";
import { MASK, createMask, maskMoveScale, stepMask, type MaskState, type MaskStep } from "./gasmask";
import {
  beginSelfRevive,
  cancelSelfRevive,
  createSelfRevive,
  grantSelfReviveKit,
  reviveSecondsLeft,
  stepSelfRevive,
  type SelfReviveState,
} from "./revive";
import { terrainHeight, surfaceAt, WATER_Y } from "./world";
import { WeaponInstance, Caliber, LootSpec, Rarity, type WeaponClass } from "./types";
import { WEAPONS, magSizeWith, CALIBER_NAMES } from "./weaponsData";
import {
  BREATH,
  BURST_RESET,
  CAMERA_FEEL,
  INSPECT,
  PERMANENT_CLIMB,
  SPRINT_TO_FIRE,
  SWAY,
  cameraPunch,
  recoilStep,
  stepBreath,
  swayScale,
  sprintToFirePenalty,
  type BreathState,
} from "./feel";
import { opticMagnification, opticSteadiness } from "@/lib/optics";
import {
  LANDING,
  MANTLE,
  MOVE,
  SLIDE,
  landingImpact,
  mantlePoint,
  planMantle,
  slideCanCancel,
  slideEyeHeight,
  baseSpeed,
  slideSpeed,
  startSlide,
  stepTacSprint,
  type MantleState,
  type MoveMode,
  type SlideState,
  type StaminaState,
} from "./locomotion";
import { CARRY_LIMITS, stowAttachment } from "./inventory";
import { clamp, lerp, damp, mulberry32, type AABB } from "./utils";
import { DEFAULT_KEYBINDS, held, pressed, type Keybinds } from "@/lib/keybinds";
import type { AdsMode } from "@/lib/accessibility";
import type { FootstepSurface } from "./audio";

/**
 * The slice of the world the controller needs.
 *
 * Structural on purpose: `World` satisfies it, and so does the head-less stub
 * the soak test and the benchmark use, which is what makes the controller
 * testable without WebGL.
 */
export interface PlayerWorld {
  colliders: AABB[];
  collidersNear(x: number, z: number, r: number, out: number[]): number[];
  groundHeight(x: number, z: number, footY: number, step?: number): number;
}

export interface InputState {
  keys: Set<string>;
  lmb: boolean;
  rmb: boolean;
  lookDX: number;
  lookDY: number;
  wheel: number;
  justPressed: Set<string>;
}

/** Health a self-revive stands the player up with (mirrors `revive.ts`). */
const SELF_REVIVE_HP = 35;

export interface PlayerHooks {
  fire: (origin: THREE.Vector3, dir: THREE.Vector3, w: WeaponInstance) => void;
  throwGrenade: (origin: THREE.Vector3, dir: THREE.Vector3) => void;
  reloadSound: (stage: 0 | 1 | 2) => void;
  equipSound: () => void;
  footstep: (surface: FootstepSurface, vol: number) => void;
  healSound: (kind: string) => void;
  landDamage: (dmg: number) => void;
  interactPressed: () => void;
  toggleFire: () => void;
  /**
   * Optional: one beat of the weapon-inspect animation (task 5A). Optional so
   * the soak stub and older call sites keep working — an inspect with no audio
   * is still an inspect.
   */
  inspectBeat?: (beat: number) => void;
  /** Optional: dust/quibble thrown up by a heavy landing (task 5B). */
  landDust?: (x: number, y: number, z: number, strength: number) => void;
  /**
   * Optional: the self-revive channel finished (task 5F). The engine announces
   * it and refunds nothing — the kit is spent by the time this fires.
   */
  selfRevived?: () => void;
  /** Optional: the scrape of a slide starting (task 5B). */
  slideSound?: () => void;
  /** Optional: the cloth/glove sound of a mantle being grabbed (task 5B). */
  mantleSound?: () => void;
}

// Eye heights and the speed ladder now live in `locomotion.ts` (task 5B); these
// aliases keep the rest of the controller readable.
const EYE_STAND = MOVE.eyeStand;
const EYE_CROUCH = MOVE.eyeCrouch;

/**
 * The gear a match starts with.
 *
 * Built by `Game.startMatch` from the player's chosen loadout, so a match can
 * begin with anything from a bare sidearm to a fully kitted M4. `Player` itself
 * has no opinion about loadouts — it only knows how to hold a kit.
 */
export interface StartingKit {
  /** Slot 0 = primary, 1 = secondary, 2 = sidearm. `null` slots stay empty. */
  weapons: (WeaponInstance | null)[];
  slot: number;
  reserve: Record<Caliber, number>;
  plates: number;
  bandages: number;
  medkits: number;
  grenades: number;
}

/** The emergency kit used when no loadout is supplied (tests, legacy paths). */
export function bareKit(): StartingKit {
  return {
    weapons: [null, null, { defId: "p9", rarity: "common", attachments: {}, magAmmo: 15 }],
    slot: 2,
    reserve: { "9mm": 60, "556": 0, "762": 0, "12g": 0, "338": 0 },
    plates: 0,
    bandages: 0,
    medkits: 0,
    grenades: 1,
  };
}

export class Player {
  pos = new THREE.Vector3(0, 100, 0); // feet
  vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  recoilP = 0;
  recoilY = 0;
  crouched = false;
  grounded = false;
  eyeH = EYE_STAND;

  hp = 100;
  maxHp = 100;
  armor = 0;
  maxArmor = 150;
  plates = 0;
  bandages = 0;
  medkits = 0;
  grenades = 0;

  weapons: (WeaponInstance | null)[] = [null, null, null];
  slot = 0;
  reserve: Record<Caliber, number> = { "9mm": 0, "556": 0, "762": 0, "12g": 0, "338": 0 };
  /** Mods carried but not mounted, in pickup order (see `game/inventory.ts`). */
  looseAttachments: string[] = [];

  fireCooldown = 0;
  reloading = 0;
  reloadTotal = 1;
  switchTimer = 0;
  private pendingSlot = 0;
  healTimer = 0;
  healTotal = 1;
  healKind: "" | "plate" | "bandage" | "medkit" = "";

  downed = false;
  bleedout = 0;
  // ---- Phase 5F: gas mask and self-revive ----
  /**
   * The mask's own state. It lives on the player because wearing one is a
   * *movement* and *sway* cost as well as a damage filter, and both of those are
   * applied inside `update`.
   */
  readonly mask: MaskState = createMask(false);
  /** The self-revive channel and its kits. */
  readonly selfRevive: SelfReviveState = createSelfRevive(0);

  /** True once a mask has been acquired (station, loot or a loadout drop). */
  get hasMask(): boolean {
    return this.mask.owned;
  }
  set hasMask(v: boolean) {
    this.mask.owned = v;
    if (v && this.mask.durability <= 0) this.mask.durability = MASK.maxDurability;
  }
  get maskDurability(): number {
    return this.mask.durability;
  }
  set maskDurability(v: number) {
    this.mask.durability = Math.max(0, Math.min(MASK.maxDurability, v));
    if (this.mask.durability > 0) this.mask.owned = true;
  }
  get maskOn(): boolean {
    return this.mask.on;
  }
  get selfRevives(): number {
    return this.selfRevive.kits;
  }
  set selfRevives(v: number) {
    this.selfRevive.kits = Math.max(0, Math.floor(v));
  }
  /** 0..1 through the self-revive channel (the HUD ring reads this). */
  get selfReviveProgress(): number {
    if (!this.selfRevive.active) return 0;
    const total = 12 + this.selfRevive.penalty;
    return Math.max(0, Math.min(1, this.selfRevive.progress / total));
  }
  get selfReviving(): boolean {
    return this.selfRevive.active;
  }

  /** Advances the mask. Returns the step so the engine can play its sounds. */
  updateMask(dt: number, inGas: boolean, phase: number): MaskStep {
    return stepMask(this.mask, dt, { inGas, phase });
  }

  /** Starts the self-revive channel (F while downed, with a kit). */
  startSelfRevive(): boolean {
    if (this.selfRevive.active) return false;
    const next = beginSelfRevive(this.selfRevive, this.downed, this.dead);
    if (next === this.selfRevive) return false;
    this.selfRevive.active = next.active;
    this.selfRevive.progress = next.progress;
    this.selfRevive.attempts = next.attempts;
    return this.selfRevive.active;
  }

  /** Cancels the channel (the same key again, or any other action). */
  stopSelfRevive(): void {
    const next = cancelSelfRevive(this.selfRevive);
    this.selfRevive.active = next.active;
    this.selfRevive.progress = next.progress;
  }

  /** Grants one kit (the station's buyback of a life). */
  giveSelfReviveKit(): void {
    const next = grantSelfReviveKit(this.selfRevive);
    this.selfRevive.kits = next.kits;
  }

  /** Seconds left on the channel, for the HUD. */
  selfReviveSecondsLeft(): number {
    return reviveSecondsLeft(this.selfRevive);
  }

  /**
   * Channelling takes over the player's own tick: a downed player with a kit is
   * choosing to get up rather than waiting for a squadmate, and nothing else they
   * do should fight the channel.
   */
  private tickSelfRevive(dt: number, interrupted: boolean): boolean {
    const step = stepSelfRevive(this.selfRevive, dt, {
      downed: this.downed,
      dead: this.dead,
      interrupted,
    });
    this.selfRevive.active = step.state.active;
    this.selfRevive.progress = step.state.progress;
    this.selfRevive.kits = step.state.kits;
    this.selfRevive.penalty = step.state.penalty;
    return step.revived;
  }
  dead = false;
  reviveProgress = 0;

  kills = 0;
  damageDealt = 0;

  // parachute: off | freefall | chute
  chute: "off" | "freefall" | "chute" = "off";
  inVehicle = false;
  /**
   * Leaning out of a moving vehicle (task 5J).
   *
   * Only ever set by the game, and only while the player rides in a passenger or
   * gunner seat: it re-enables the weapon from inside a hull. The driver cannot
   * do it — that is the trade for having the wheel.
   */
  leanOut = false;
  lastGroundY = 0;
  fallPeak = 0;
  stepAcc = 0;
  adsAmt = 0;

  // ================= Phase 5A: gunfeel state =================
  /**
   * Shot index within the current burst. Recoil is a function of this number
   * (`feel.recoilStep`), so the tenth bullet of a spray always goes where the
   * player learned it goes; a pause longer than `BURST_RESET` resets it.
   */
  burstIndex = 0;
  private burstTimer = 0;
  /** Camera punch in radians — added to the camera, never to the aim. */
  punchP = 0;
  punchY = 0;
  punchRoll = 0;
  /** Seconds of sprint-to-fire accuracy penalty left. */
  sprintFire = 0;
  private sprintLockArmed = false;
  /** Steady-aim budget (1 = full breath) and whether it is being held now. */
  breath: BreathState = { amount: 1, holding: false };
  /** Seconds of inspect animation left, and the last beat that fired. */
  inspectT = 0;
  private inspectBeat = 0;
  /** 0..1 slide/bolt reciprocation for the view model (1 = fully to the rear). */
  bolt = 0;
  /** Idle sway, radians — the reason a 6× scope needs a held breath. */
  swayPitch = 0;
  swayYaw = 0;
  private swayT = 0;
  /** Settings mirrors, pushed in by `Game.bindSettings` (task 5A). */
  cameraShake = 1;
  recoilScale = 1;

  // ================= Phase 5B: locomotion state =================
  /** Tactical-sprint budget. A gear, not a key: it engages after 0.55 s of sprint. */
  stamina: StaminaState = { amount: 1, engaged: false };
  /** Seconds the sprint key has been continuously held, for the tac-sprint gate. */
  private sprintT = 0;
  /** Active slide, or `null` when standing/sprinting normally. */
  slide: SlideState | null = null;
  /** Active mantle/vault, or `null`. Owns the position while it runs. */
  mantle: MantleState | null = null;
  private mantleCooldown = 0;
  private mantleDip = 0;
  /** Seconds of post-landing slow left, and the impact that caused it. */
  private landSlow = 0;
  /** Last landing band, for the HUD's impact read-out. */
  lastLanding: "soft" | "firm" | "heavy" | "crushing" | "" = "";
  /**
   * Deterministic RNG for spread and horizontal jitter. Seeded per player, so
   * a match replays identically instead of depending on `Math.random()`.
   */
  private readonly rand: () => number;

  constructor(seed = 0x5eed1e) {
    this.rand = mulberry32(seed);
  }

  /** Key map for this match (rebindable in settings, task 3.5). */
  binds: Keybinds = DEFAULT_KEYBINDS;
  /** Hold or toggle aim-down-sights. */
  adsMode: AdsMode = "hold";
  /** Latched ADS state, only used when `adsMode === "toggle"`. */
  private adsToggle = false;
  /** `single` forces one shot per click even on an automatic weapon. */
  fireMode: "auto" | "single" = "auto";
  /** Reused scratch so firing never allocates (task 3.3). */
  private readonly shotDir = new THREE.Vector3();
  private readonly shotEuler = new THREE.Euler(0, 0, 0, "YXZ");
  /** Reused collider list for the per-frame movement resolve. */
  private readonly nearColliders: number[] = [];
  /** True while sprinting (the view model reads it for the weapon bob). */
  isSprinting = false;
  fovMult = 1;
  spreadBloom = 0; // grows with sustained fire
  private wasGrounded = true;
  private landDip = 0;

  get eyePos(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + this.eyeH, this.pos.z);
  }

  get weapon(): WeaponInstance | null {
    return this.weapons[this.slot];
  }
  get weaponDef() {
    return this.weapon ? WEAPONS[this.weapon.defId] : null;
  }

  speedMult(): number {
    const def = this.weaponDef;
    return def ? def.moveMult : 1;
  }

  /** What the locomotion state machine is doing this frame (HUD/flavour). */
  get moveMode(): MoveMode {
    if (this.downed) return "downed";
    if (this.mantle) return "mantle";
    if (this.slide) return "slide";
    if (this.chute !== "off") return "air";
    if (!this.grounded) return "air";
    if (this.isSprinting) return this.stamina.engaged ? "tac-sprint" : "sprint";
    return this.crouched ? "crouch" : "walk";
  }

  /** True while a slide is in progress. */
  get sliding(): boolean {
    return this.slide !== null;
  }

  /** True while a mantle/vault is running (input is ignored). */
  get mantling(): boolean {
    return this.mantle !== null;
  }

  adsZoom(): number {
    const def = this.weaponDef;
    if (!def || this.adsAmt < 0.5) return 1;
    // Magnification lives in `lib/optics.ts`, where the sniper's 4x scope
    // resolves to 6x. The weapon's own fallback zoom still applies for irons.
    return Math.max(def.zoom, opticMagnification(this.weapon?.attachments.optic, def.cls));
  }

  /** Class of the held weapon, for recoil patterns and sprint-to-fire timing. */
  get weaponClass(): WeaponClass {
    return this.weaponDef?.cls ?? "pistol";
  }

  /** Optic id of the held weapon (`"iron"` when none is fitted). */
  get opticId(): string {
    return this.weapon?.attachments.optic ?? "iron";
  }

  /** 0..1 progress through the inspect animation (0 when idle). */
  getInspectProgress(): number {
    if (this.inspectT <= 0) return 0;
    return clamp(1 - this.inspectT / INSPECT.duration, 0, 1);
  }

  /** 0..1 sprint-to-fire penalty remaining, for the HUD's "settling" pip. */
  getSprintLock(): number {
    const total = SPRINT_TO_FIRE[this.weaponClass] ?? SPRINT_TO_FIRE.ar;
    return total > 0 ? clamp(this.sprintFire / total, 0, 1) : 0;
  }

  /**
   * Resets the player for a new match.
   *
   * Without a kit the player deploys with the bare sidearm (the pre-Phase-2
   * behaviour); the game always passes the loadout the player chose in the
   * lobby, so that path is only used by tests and defensive fallbacks.
   */
  reset(kit: StartingKit = bareKit()) {
    this.hp = this.maxHp;
    this.armor = 0;
    this.plates = kit.plates;
    this.bandages = kit.bandages;
    this.medkits = kit.medkits;
    this.grenades = kit.grenades;
    // Weapons are copied so a live match can never mutate the loadout itself.
    this.weapons = kit.weapons.map((w) =>
      w === null
        ? null
        : { ...w, attachments: { ...w.attachments } },
    );
    this.slot = Math.min(Math.max(kit.slot, 0), this.weapons.length - 1);
    this.reserve = { ...kit.reserve };
    this.looseAttachments = [];
    this.downed = false;
    this.dead = false;
    this.kills = 0;
    this.damageDealt = 0;
    this.reloading = 0;
    this.healTimer = 0;
    this.healKind = "";
    this.inVehicle = false;
    this.vel.set(0, 0, 0);
    this.chute = "off";
    this.bleedout = 0;
    // Phase 5F: a fresh match starts with no mask and no kit. Both are bought or
    // found during the match, and neither may survive a redeploy.
    this.mask.owned = false;
    this.mask.durability = 0;
    this.mask.on = false;
    this.mask.equip = 1;
    this.mask.filtered = 0;
    this.selfRevive.kits = 0;
    this.selfRevive.progress = 0;
    this.selfRevive.active = false;
    this.selfRevive.penalty = 0;
    this.selfRevive.attempts = 0;
    this.adsToggle = false;
    this.adsAmt = 0;
    this.fireMode = "auto";
    // Phase 5A feel state: a fresh match never inherits last match's spray.
    this.burstIndex = 0;
    this.burstTimer = 0;
    this.punchP = 0;
    this.punchY = 0;
    this.punchRoll = 0;
    this.sprintFire = 0;
    this.sprintLockArmed = false;
    this.breath = { amount: 1, holding: false };
    this.inspectT = 0;
    this.inspectBeat = 0;
    this.bolt = 0;
    this.swayPitch = 0;
    this.swayYaw = 0;
    this.swayT = 0;
    // Phase 5B locomotion
    this.stamina = { amount: 1, engaged: false };
    this.sprintT = 0;
    this.slide = null;
    this.mantle = null;
    this.mantleCooldown = 0;
    this.mantleDip = 0;
    this.landSlow = 0;
    this.lastLanding = "";
  }

  // ---------------- inventory ----------------
  giveLoot(spec: LootSpec): string | null {
    switch (spec.kind) {
      case "ammo": {
        const cal = spec.caliber!;
        this.reserve[cal] = Math.min(this.reserve[cal] + (spec.amount ?? 30), 400);
        return `+${spec.amount} ${CALIBER_NAMES[cal]}`;
      }
      case "plate":
        if (this.plates >= CARRY_LIMITS.plates) return null;
        this.plates++;
        return "+1 ARMOR PLATE";
      case "bandage":
        if (this.bandages >= CARRY_LIMITS.bandages) return null;
        this.bandages++;
        return "+1 BANDAGE";
      case "medkit":
        if (this.medkits >= CARRY_LIMITS.medkits) return null;
        this.medkits++;
        return "+1 MEDKIT";
      case "grenade":
        if (this.grenades >= CARRY_LIMITS.grenades) return null;
        this.grenades++;
        return "+1 FRAG";
      case "weapon": {
        const w = spec.weapon!;
        // pistols go to slot 2, else slot 0/1
        const def = WEAPONS[w.defId];
        let target: number;
        if (def.cls === "pistol") target = 2;
        else if (!this.weapons[0]) target = 0;
        else if (!this.weapons[1]) target = 1;
        else target = this.slot === 2 ? 0 : this.slot;
        const replaced = this.weapons[target];
        this.weapons[target] = w;
        this.slot = target;
        this.switchTimer = 0.35;
        this.reloading = 0;
        // grant some ammo for the new weapon
        this.reserve[def.caliber] = Math.min(this.reserve[def.caliber] + def.magSize, 400);
        return replaced
          ? `${def.name} ⇄ ${WEAPONS[replaced.defId].name}`
          : def.name;
      }
      case "attachment": {
        // Mounted on the active weapon when the slot is free, otherwise stowed.
        const id = spec.attachmentId;
        if (!id) return null;
        return stowAttachment(this, id);
      }
    }
    return null;
  }

  startHeal(kind: "plate" | "bandage" | "medkit"): boolean {
    if (this.healKind || this.reloading > 0 || this.downed) return false;
    if (kind === "plate" && (this.plates <= 0 || this.armor >= this.maxArmor)) return false;
    if (kind === "bandage" && (this.bandages <= 0 || this.hp >= this.maxHp)) return false;
    if (kind === "medkit" && (this.medkits <= 0 || this.hp >= this.maxHp)) return false;
    this.healKind = kind;
    this.healTotal = kind === "plate" ? 2.2 : kind === "bandage" ? 2.8 : 4.5;
    this.healTimer = this.healTotal;
    return true;
  }

  // ---------------- damage ----------------
  applyDamage(dmg: number): { broke: boolean; died: boolean } {
    let broke = false;
    let remaining = dmg;
    if (this.armor > 0) {
      const absorbed = Math.min(this.armor, remaining * 0.65);
      this.armor -= absorbed;
      remaining -= absorbed;
      if (this.armor <= 0.01) { this.armor = 0; broke = true; }
    }
    this.hp -= remaining;
    this.damageDealt += 0; // (damage taken tracked separately if needed)
    if (this.healKind) { this.healKind = ""; this.healTimer = 0; }
    // Taking a hit breaks a self-revive channel (task 5F): interruption applies the
    // penalty to the *next* attempt, so getting shot while channelling costs time.
    if (this.selfRevive.active) {
      const step = stepSelfRevive(this.selfRevive, 0, { downed: this.downed, dead: false, interrupted: true });
      this.selfRevive.active = step.state.active;
      this.selfRevive.progress = step.state.progress;
      this.selfRevive.penalty = step.state.penalty;
    }
    const died = this.hp <= 0;
    return { broke, died };
  }

  // ---------------- update ----------------
  update(dt: number, input: InputState, world: PlayerWorld, hooks: PlayerHooks, locked: boolean) {
    if (this.dead) return;
    const def = this.weaponDef;
    // Cleared every frame; the movement block below is the only place that
    // sets it, so it can never be stale after landing, dying or mounting up.
    this.isSprinting = false;

    // ---- look ----
    if (locked) {
      const sens = 0.0021;
      this.yaw -= input.lookDX * sens;
      this.pitch -= input.lookDY * sens;
      this.pitch = clamp(this.pitch, -1.45, 1.45);
    }
    // recoil recovery: the aim kick returns, the permanent climb in `pitch` does not
    this.recoilP = damp(this.recoilP, 0, 7, dt);
    this.recoilY = damp(this.recoilY, 0, 7, dt);

    // ---- Phase 5A timers ----
    if (this.burstTimer > 0) {
      this.burstTimer -= dt;
      if (this.burstTimer <= 0) this.burstIndex = 0;
    }
    if (this.sprintFire > 0) this.sprintFire = Math.max(0, this.sprintFire - dt);
    this.punchP = damp(this.punchP, 0, CAMERA_FEEL.punchRecovery, dt);
    this.punchY = damp(this.punchY, 0, CAMERA_FEEL.punchRecovery, dt);
    this.punchRoll = damp(this.punchRoll, 0, CAMERA_FEEL.rollRecovery, dt);
    const cycle = def ? Math.min(0.18, 60 / def.rpm) : 0.1;
    if (this.bolt > 0) this.bolt = Math.max(0, this.bolt - dt / cycle);

    // ---- ADS (hold or toggle, per settings) ----
    if (locked && this.adsMode === "toggle" && input.justPressed.has("__rmb")) {
      this.adsToggle = !this.adsToggle;
      hooks.equipSound();
    }
    const adsHeld = this.adsMode === "toggle" ? this.adsToggle : input.rmb;
    const wantAds =
      adsHeld && !!def && !this.downed && this.chute === "off" && !this.inVehicle &&
      this.reloading <= 0 && this.inspectT <= 0;
    this.adsAmt = damp(this.adsAmt, wantAds ? 1 : 0, 12, dt);

    // ---- weapon inspect (task 5A) ----
    // Bound to `inspect` (default Y). `I` is inventory and stays that way.
    if (
      locked && pressed(input.justPressed, this.binds, "inspect") && this.inspectT <= 0 &&
      this.reloading <= 0 && this.healKind === "" && !this.inVehicle && this.chute === "off" &&
      !this.downed && !this.isSprinting && !!this.weapon
    ) {
      this.inspectT = INSPECT.duration;
      this.inspectBeat = 0;
      this.adsToggle = false;
      hooks.inspectBeat?.(0);
    }
    if (this.inspectT > 0) {
      this.inspectT = Math.max(0, this.inspectT - dt);
      const elapsed = INSPECT.duration - this.inspectT;
      while (
        this.inspectBeat + 1 < INSPECT.beats.length &&
        elapsed >= INSPECT.beats[this.inspectBeat + 1]
      ) {
        this.inspectBeat += 1;
        hooks.inspectBeat?.(this.inspectBeat);
      }
    }

    // ---- breath hold (task 5A) ----
    // Shares Shift with sprint by design: it only drains while the sight is up,
    // and the sprint check below requires `adsAmt < 0.4`, so the two can never
    // both be true on the same frame.
    const wantsBreath =
      locked && this.adsAmt > 0.55 && held(input.keys, this.binds, "holdBreath") &&
      this.weaponClass !== "shotgun" && this.chute === "off";
    stepBreath(this.breath, dt, wantsBreath, this.adsAmt > 0.35 && !this.isSprinting);

    // ---- idle sway ----
    // Breathing sway, scaled by optic steadiness, movement and the held breath.
    // It is added to the camera only: the shot direction uses the unswayed aim,
    // so sway is a readability cost, never a hit-registration cost.
    this.swayT += dt;
    const steadiness = opticSteadiness(this.opticId, this.weaponClass);
    const swayAmp = swayScale(this.breath, steadiness, Math.hypot(this.vel.x, this.vel.z), this.adsAmt);
    const swayAds = this.adsAmt;
    this.swayPitch = Math.sin(this.swayT * SWAY.rate) * SWAY.vertical * swayAmp * lerp(1, SWAY.adsMult, swayAds) * swayAds;
    this.swayYaw = Math.cos(this.swayT * SWAY.rate * 0.78) * SWAY.horizontal * swayAmp * lerp(1, SWAY.adsMult, swayAds) * swayAds;

    // ---- weapon switching ----
    if (locked && !this.inVehicle && this.chute === "off") {
      for (const [action, idx] of [["slot1", 0], ["slot2", 1], ["slot3", 2]] as const) {
        if (pressed(input.justPressed, this.binds, action) && this.weapons[idx] && idx !== this.slot) {
          this.pendingSlot = idx;
          this.switchTimer = 0.32;
          this.reloading = 0;
          hooks.equipSound();
        }
      }
      if (input.wheel !== 0) {
        const order = [0, 1, 2].filter((i) => this.weapons[i]);
        if (order.length > 1) {
          const cur = order.indexOf(this.slot);
          const next = order[(cur + (input.wheel > 0 ? 1 : order.length - 1)) % order.length];
          this.pendingSlot = next;
          this.switchTimer = 0.32;
          this.reloading = 0;
          hooks.equipSound();
        }
        input.wheel = 0;
      }
    }
    if (this.switchTimer > 0) {
      this.switchTimer -= dt;
      if (this.switchTimer <= 0) this.slot = this.pendingSlot;
    }

    // ---- reload ----
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0 && this.weapon) {
        const d = WEAPONS[this.weapon.defId];
        const cap = magSizeWith(d, this.weapon.attachments.mag);
        const need = cap - this.weapon.magAmmo;
        const take = Math.min(need, this.reserve[d.caliber]);
        this.weapon.magAmmo += take;
        this.reserve[d.caliber] -= take;
        hooks.reloadSound(2);
      }
    }
    if (
      locked && pressed(input.justPressed, this.binds, "reload") && this.weapon && this.reloading <= 0 &&
      (!this.inVehicle || this.leanOut) && this.chute === "off"
    ) {
      const d = WEAPONS[this.weapon.defId];
      const cap = magSizeWith(d, this.weapon.attachments.mag);
      if (this.weapon.magAmmo < cap && this.reserve[d.caliber] > 0) {
        this.reloading = this.reloadTotal = d.reloadTime;
        hooks.reloadSound(0);
        setTimeout(() => hooks.reloadSound(1), d.reloadTime * 500);
      }
    }

    // ---- firing ----
    if (this.fireCooldown > 0) this.fireCooldown -= dt;
    this.spreadBloom = damp(this.spreadBloom, 0, 3.5, dt);
    const canFire =
      locked && !this.downed && this.chute === "off" && (!this.inVehicle || this.leanOut) &&
      this.reloading <= 0 && this.switchTimer <= 0 && !!this.weapon && this.healKind === "";
    // ---- fire mode ----
    // Additive convenience: automatic weapons can be toggled to one shot per
    // click. The default (`auto`) is exactly the previous behaviour.
    if (locked && def?.auto && pressed(input.justPressed, this.binds, "fireMode")) {
      this.fireMode = this.fireMode === "auto" ? "single" : "auto";
      hooks.equipSound();
    }
    if (canFire && def) {
      const isAuto = def.auto && this.fireMode === "auto";
      const wantsFire = isAuto ? input.lmb : input.justPressed.has("__lmb");
      if (wantsFire && this.fireCooldown <= 0) {
        // Firing interrupts an inspect animation — the animation is a flourish,
        // never a lockout.
        if (this.inspectT > 0) this.inspectT = 0;
        if (this.weapon!.magAmmo <= 0) {
          // dry fire → auto reload
          if (this.reserve[def.caliber] > 0) {
            this.reloading = this.reloadTotal = def.reloadTime;
            hooks.reloadSound(0);
          }
        } else {
          this.weapon!.magAmmo--;
          this.fireCooldown = 60 / def.rpm;
          this.spreadBloom = Math.min(this.spreadBloom + 0.14, 1);
          const under = this.weapon!.attachments.under;
          const muzzle = this.weapon!.attachments.muzzle;

          // ---- patterned recoil (task 5A) ----
          // The kick is a pure function of (class, shot index, attachment, ads),
          // so it is learnable, identical on a replay and testable head-lessly.
          if (this.burstTimer <= 0) this.burstIndex = 0;
          const step = recoilStep(def.cls, this.burstIndex, this.adsAmt, {
            compensator: muzzle === "compensator",
            suppressor: muzzle === "suppressor",
            grip: under === "grip",
            scale: this.recoilScale,
          });
          this.burstIndex += 1;
          this.burstTimer = BURST_RESET;
          const kick = (step.pitch * Math.PI) / 180;
          this.recoilP += kick;
          this.recoilY += (step.yaw * Math.PI) / 180;
          // Part of the climb is permanent: the player still has to pull down.
          this.pitch += kick * PERMANENT_CLIMB;
          this.bolt = 1; // slide/bolt cycles with the shot

          // ---- camera punch (clamped so a long burst cannot spin the frame) ----
          const punch = cameraPunch(step, this.cameraShake);
          this.punchP = clamp(this.punchP + punch.pitch, -CAMERA_FEEL.punchMax, CAMERA_FEEL.punchMax);
          this.punchY = clamp(this.punchY + punch.yaw, -CAMERA_FEEL.punchMax, CAMERA_FEEL.punchMax);
          this.punchRoll = clamp(this.punchRoll + punch.roll, -CAMERA_FEEL.rollMax, CAMERA_FEEL.rollMax);

          // compute shot direction
          const origin = this.eyePos;
          // Sprint-to-fire and held breath both move the cone, not the camera.
          const settle = sprintToFirePenalty(this.sprintFire, def.cls) * (this.breath.holding ? BREATH.spreadMult : 1);
          const spreadDeg = lerp(def.spreadHip * (under === "laser" ? 0.6 : 1), def.spreadAds, this.adsAmt)
            * (1 + this.spreadBloom * 1.6) * settle;
          const dir = this.shotDir
            .set(0, 0, -1)
            .applyEuler(this.shotEuler.set(this.pitch + this.recoilP, this.yaw + this.recoilY, 0, "YXZ"));
          const spreadRad = (spreadDeg * Math.PI) / 180;
          // Seeded, not `Math.random()`: the same seed replays the same match.
          dir.x += (this.rand() - 0.5) * spreadRad * 2;
          dir.y += (this.rand() - 0.5) * spreadRad * 2;
          dir.z += (this.rand() - 0.5) * spreadRad * 2;
          dir.normalize();
          hooks.fire(origin, dir, this.weapon!);
        }
      }
    }

    // ---- grenade ----
    // Throwing moved to `Game.updateThrowables` in Phase 5C: a throwable is now
    // held to cook and released to throw, and only the match layer knows the
    // fuse, the arc preview and the smoke field it feeds.

    // ---- heals ----
    if (locked && !this.inVehicle && this.chute === "off") {
      if (pressed(input.justPressed, this.binds, "armorPlate")) this.startHeal("plate") && hooks.healSound("plate");
      if (pressed(input.justPressed, this.binds, "heal")) this.startHeal("bandage") && hooks.healSound("bandage");
      if (pressed(input.justPressed, this.binds, "medkit")) this.startHeal("medkit") && hooks.healSound("medkit");
    }
    if (this.healKind) {
      this.healTimer -= dt;
      if (this.healTimer <= 0) {
        if (this.healKind === "plate") { this.plates--; this.armor = Math.min(this.armor + 50, this.maxArmor); hooks.healSound("plate"); }
        if (this.healKind === "bandage") { this.bandages--; this.hp = Math.min(this.hp + 30, this.maxHp); hooks.healSound("bandage"); }
        if (this.healKind === "medkit") { this.medkits--; this.hp = this.maxHp; hooks.healSound("medkit"); }
        this.healKind = "";
      }
    }

    // ---- bleedout and the self-revive channel ----
    if (this.downed) {
      this.bleedout -= dt;
      this.hp = Math.max(this.hp, 1);
      if (this.selfRevive.active) {
        if (this.tickSelfRevive(dt, false)) {
          // Standing up: enough health to fight, no kit left, bleedout cleared.
          this.downed = false;
          this.hp = SELF_REVIVE_HP;
          this.bleedout = 0;
          hooks.selfRevived?.();
        }
      }
    }

    // ---- interact ----
    if (locked && pressed(input.justPressed, this.binds, "interact")) hooks.interactPressed();
    if (locked && pressed(input.justPressed, this.binds, "use")) hooks.toggleFire();

    // ================= MOVEMENT =================
    if (this.chute !== "off" || this.inVehicle) return; // game drives those

    // ---- mantle/vault: a scripted motion that owns the position until it ends ----
    // Checked before input because a mantle is not steerable; cancelling one
    // mid-air is how players end up inside geometry.
    if (this.mantleCooldown > 0) this.mantleCooldown = Math.max(0, this.mantleCooldown - dt);
    if (this.landSlow > 0) this.landSlow = Math.max(0, this.landSlow - dt);
    if (this.mantle) {
      this.mantle.t += dt;
      const step = mantlePoint(this.mantle);
      this.pos.set(step.x, step.y, step.z);
      this.mantleDip = step.dip;
      this.vel.set(0, 0, 0);
      this.isSprinting = false;
      this.eyeH = damp(this.eyeH, MOVE.eyeStand, 10, dt);
      if (step.done) {
        this.mantle = null;
        this.mantleDip = 0;
        this.mantleCooldown = MANTLE.cooldown;
        this.grounded = true;
        this.lastGroundY = this.pos.y;
      }
      return;
    }

    const fwd = (held(input.keys, this.binds, "forward") ? 1 : 0) - (held(input.keys, this.binds, "back") ? 1 : 0);
    const strafe = (held(input.keys, this.binds, "right") ? 1 : 0) - (held(input.keys, this.binds, "left") ? 1 : 0);
    const crouchHeld = held(input.keys, this.binds, "crouch") || this.downed;

    // ---- slide start ----
    // Crouch while moving fast enough: a committed burst, not a speed boost you
    // can hold. Tactical sprint is what makes it worth using.
    if (
      !this.slide && this.grounded && !this.downed && this.mantleCooldown <= 0 &&
      this.adsAmt < 0.5 && pressed(input.justPressed, this.binds, "crouch")
    ) {
      const flat = Math.hypot(this.vel.x, this.vel.z);
      const sprintingNow = held(input.keys, this.binds, "sprint") && fwd > 0;
      if ((sprintingNow || this.stamina.engaged) && flat >= SLIDE.minEntrySpeed) {
        const plan = startSlide(flat, this.vel.x, this.vel.z);
        if (plan) {
          this.slide = plan;
          this.stamina.engaged = false;
          hooks.slideSound?.();
        }
      }
    }

    // ---- slide physics ----
    // While sliding the velocity is owned by the slide curve; steering is
    // limited to a gentle arc so a slide cannot be used to corner like a car.
    if (this.slide) {
      this.slide.t += dt;
      const speed = slideSpeed(this.slide.t, this.slide.duration);
      const steer = Math.max(-0.55, Math.min(0.55, strafe * 0.55));
      const sinY = Math.sin(this.yaw);
      const cosY = Math.cos(this.yaw);
      const dirX = this.slide.dirX - sinY * steer * dt * 1.4;
      const dirZ = this.slide.dirZ - cosY * steer * dt * 1.4;
      const len = Math.hypot(dirX, dirZ) || 1;
      this.slide.dirX = dirX / len;
      this.slide.dirZ = dirZ / len;
      this.vel.x = this.slide.dirX * speed;
      this.vel.z = this.slide.dirZ * speed;
      this.crouched = true;
      this.isSprinting = false;
      this.eyeH = slideEyeHeight(this.slide.t, this.slide.duration);
      // Exit conditions: the slide is spent, crouch was released after the
      // cancel window, or the player raised the sights into a slide-cancel.
      const spent = this.slide.t >= this.slide.duration;
      const cancelled = !crouchHeld && slideCanCancel(this.slide.t, this.slide.duration);
      const adsCancel = this.adsAmt > 0.2 && this.slide.t >= SLIDE.adsCancelAfter;
      if (spent || cancelled || adsCancel) {
        this.slide = null;
      }
    } else {
      const sprinting = held(input.keys, this.binds, "sprint") && fwd > 0 && this.adsAmt < 0.4 && !this.crouched;
      this.crouched = crouchHeld;
      this.isSprinting = sprinting && !this.downed;

      // ---- tactical sprint: a second gear after 0.55 s of continuous sprint ----
      this.sprintT = this.isSprinting ? this.sprintT + dt : 0;
      stepTacSprint(this.stamina, dt, this.isSprinting, this.sprintT);

      // Sprint-to-fire: the penalty starts the frame a sprint ends, and its
      // length depends on the weapon class (a sniper takes 0.42 s to settle).
      if (this.isSprinting) {
        this.sprintLockArmed = true;
      } else if (this.sprintLockArmed) {
        this.sprintLockArmed = false;
        this.sprintFire = SPRINT_TO_FIRE[this.weaponClass] ?? SPRINT_TO_FIRE.ar;
      }

      const mode: MoveMode = this.downed
        ? "downed"
        : this.crouched
          ? "crouch"
          : this.stamina.engaged
            ? "tac-sprint"
            : this.isSprinting
              ? "sprint"
              : "walk";
      let speed = baseSpeed(mode, this.stamina);
      speed *= this.speedMult();
      if (this.adsAmt > 0.5) speed *= MOVE.adsMult;
      if (this.healKind) speed *= 0.5;
      if (this.landSlow > 0) speed *= LANDING.slowMult;
      const surf0 = surfaceAt(this.pos.x, this.pos.z);
      if (surf0 === "water") speed *= 0.55;

      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      const wishX = (-sin * fwd + cos * strafe);
      const wishZ = (-cos * fwd - sin * strafe);
      const wishLen = Math.hypot(wishX, wishZ) || 1;

      const accel = this.grounded ? 26 : 6;
      const targetVX = (wishX / wishLen) * speed * (fwd || strafe ? 1 : 0);
      const targetVZ = (wishZ / wishLen) * speed * (fwd || strafe ? 1 : 0);
      this.vel.x = damp(this.vel.x, targetVX, accel / 3, dt);
      this.vel.z = damp(this.vel.z, targetVZ, accel / 3, dt);

      // gravity & jump
      this.vel.y -= MOVE.gravity * dt;
      if (locked && pressed(input.justPressed, this.binds, "jump") && this.grounded && !this.downed) {
        this.vel.y = MOVE.jump;
        this.grounded = false;
      }

      this.eyeH = damp(this.eyeH, this.crouched ? EYE_CROUCH : EYE_STAND, 14, dt);
    }
    const stepUp = MOVE.stepUp;
    const halfW = MOVE.halfWidth;
    const height = this.crouched ? MOVE.crouchHeight : MOVE.standHeight;
    const surf = surfaceAt(this.pos.x, this.pos.z);

    // integrate + collide per axis
    const near = world.collidersNear(this.pos.x, this.pos.z, 3, this.nearColliders);
    const overlaps = (px: number, py: number, pz: number, i: number): boolean => {
      const c = world.colliders[i];
      return (
        px + halfW > c.min.x && px - halfW < c.max.x &&
        pz + halfW > c.min.z && pz - halfW < c.max.z &&
        py + height > c.min.y && py + 0.05 < c.max.y
      );
    };

    // X
    let blocked = false;
    let nx = this.pos.x + this.vel.x * dt;
    for (const i of near) {
      const c = world.colliders[i];
      if (c.max.y <= this.pos.y + stepUp) continue;
      if (overlaps(nx, this.pos.y, this.pos.z, i)) {
        nx = this.vel.x > 0 ? c.min.x - halfW - 0.001 : c.max.x + halfW + 0.001;
        this.vel.x = 0;
        blocked = true;
      }
    }
    // Z
    let nz = this.pos.z + this.vel.z * dt;
    for (const i of near) {
      const c = world.colliders[i];
      if (c.max.y <= this.pos.y + stepUp) continue;
      if (overlaps(nx, this.pos.y, nz, i)) {
        nz = this.vel.z > 0 ? c.min.z - halfW - 0.001 : c.max.z + halfW + 0.001;
        this.vel.z = 0;
        blocked = true;
      }
    }
    this.pos.x = clamp(nx, -620, 620);
    this.pos.z = clamp(nz, -620, 620);

    // ---- mantle/vault ----
    // Only when forward motion was actually blocked: a player who walks into a
    // chest-high wall pulls themselves over instead of grinding against it.
    if (blocked && (fwd > 0 || strafe !== 0) && this.grounded) {
      const sinM = Math.sin(this.yaw);
      const cosM = Math.cos(this.yaw);
      if (this.tryMantle(world, near, -sinM * fwd + cosM * strafe, -cosM * fwd - sinM * strafe, hooks)) {
        return;
      }
    }

    // Y
    this.pos.y += this.vel.y * dt;
    const ground = world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.1, stepUp);
    this.wasGrounded = this.grounded;
    if (this.pos.y <= ground + 0.02 && this.vel.y <= 0) {
      if (!this.wasGrounded) this.registerLanding(-this.vel.y, hooks);
      this.pos.y = ground;
      this.vel.y = 0;
      this.grounded = true;
    } else {
      this.grounded = this.pos.y <= ground + 0.05;
    }
    // head bump
    for (const i of near) {
      const c = world.colliders[i];
      if (overlaps(this.pos.x, this.pos.y, this.pos.z, i) && this.vel.y > 0) {
        this.pos.y = c.min.y - height - 0.01;
        this.vel.y = 0;
      }
    }
    // Terrain floor safety.
    //
    // This used to be a silent clamp: a fall that ended on terrain above the
    // collider floor (which is most of the island) landed with no dip, no dust
    // and no damage at all. It is a landing, so it goes through the same table.
    const th = terrainHeight(this.pos.x, this.pos.z);
    if (this.pos.y < th) {
      if (!this.wasGrounded && !this.grounded) this.registerLanding(-this.vel.y, hooks);
      this.pos.y = th;
      this.vel.y = 0;
      this.grounded = true;
    }

    // footsteps
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (this.grounded && hSpeed > 1) {
      this.stepAcc += hSpeed * dt;
      const strideLen = this.isSprinting ? 2.6 : 2.0;
      if (this.stepAcc > strideLen) {
        this.stepAcc = 0;
        // The surface is passed through untouched: grass, hard, sand and water
        // each have their own footstep voice (task 3.1).
        hooks.footstep(surf, this.isSprinting ? 1.2 : 0.8);
      }
    }

    // land dip recovery
    if (this.landDip > 0) this.landDip = Math.max(0, this.landDip - dt * 1.6);
  }

  /**
   * Attempts a mantle/vault over whatever is directly in front of the player.
   *
   * Called only when forward motion was actually blocked this frame, so it costs
   * nothing while running in the open. The band is `MANTLE.minHeight` (anything
   * lower is a step) to `MANTLE.maxHeight` (1.35 m), and the ledge must have
   * standing room above it — mantling into a ceiling is how players clip.
   */
  private tryMantle(
    world: PlayerWorld,
    near: readonly number[],
    dirX: number,
    dirZ: number,
    hooks: PlayerHooks,
  ): boolean {
    if (!SLIDE.chainMantle || this.mantleCooldown > 0 || this.downed) return false;
    const len = Math.hypot(dirX, dirZ);
    if (len < 1e-4) return false;
    const px = this.pos.x + (dirX / len) * 0.55;
    const pz = this.pos.z + (dirZ / len) * 0.55;
    const halfW = MOVE.halfWidth;
    for (const i of near) {
      const c = world.colliders[i];
      const rise = c.max.y - this.pos.y;
      if (rise < MANTLE.minHeight || rise > MANTLE.maxHeight) continue;
      if (px + halfW < c.min.x || px - halfW > c.max.x || pz + halfW < c.min.z || pz - halfW > c.max.z) continue;
      // Standing room above the ledge: no collider may occupy the body box.
      let blocked = false;
      for (const j of near) {
        const o = world.colliders[j];
        if (j === i) continue;
        if (o.max.x <= c.min.x || o.min.x >= c.max.x || o.max.z <= c.min.z || o.min.z >= c.max.z) continue;
        if (o.min.y < c.max.y + MOVE.standHeight && o.max.y > c.max.y + 0.1) { blocked = true; break; }
      }
      if (blocked) continue;
      const plan = planMantle(this.pos.x, this.pos.y, this.pos.z, rise, dirX, dirZ);
      if (!plan) continue;
      this.mantle = plan;
      this.slide = null;
      this.isSprinting = false;
      this.stamina.engaged = false;
      this.vel.set(0, 0, 0);
      hooks.mantleSound?.();
      return true;
    }
    return false;
  }

  /**
   * Applies one landing: camera dip, movement slow, dust and fall damage.
   *
   * Everything comes from `landingImpact()`, so the two ways to touch the ground
   * (a collider floor and the terrain itself) can never disagree.
   */
  /**
   * Public landing entry for a descent the player did not walk into (task 5D).
   *
   * The parachute phase moves the player outside `Player.update`, so the 5B
   * landing model has to be told about the touchdown explicitly — otherwise the
   * first landing of the match is the only silent one.
   */
  landFromDrop(impactSpeed: number, hooks: PlayerHooks): void {
    this.registerLanding(impactSpeed, hooks);
  }

  private registerLanding(impactSpeed: number, hooks: PlayerHooks): void {
    const impact = landingImpact(impactSpeed);
    this.landDip = impact.dip;
    this.lastLanding = impact.band;
    if (impact.slow > 0) this.landSlow = impact.slow;
    if (impact.damage > 0) hooks.landDamage(impact.damage);
    if (impact.dust > 0) hooks.landDust?.(this.pos.x, this.pos.y, this.pos.z, impact.dust);
  }

  getLandDip() { return this.landDip + this.mantleDip; }
}
