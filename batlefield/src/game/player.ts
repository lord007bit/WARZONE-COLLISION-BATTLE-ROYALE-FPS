// ============================================================
// PLAYER — FPS controller, inventory, health, weapon handling
// ============================================================
import * as THREE from "three";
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
}

const EYE_STAND = 1.62;
const EYE_CROUCH = 1.05;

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
  dead = false;
  reviveProgress = 0;

  kills = 0;
  damageDealt = 0;

  // parachute: off | freefall | chute
  chute: "off" | "freefall" | "chute" = "off";
  inVehicle = false;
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
      !this.inVehicle && this.chute === "off"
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
      locked && !this.downed && this.chute === "off" && !this.inVehicle &&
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
    if (locked && pressed(input.justPressed, this.binds, "grenade") && this.grenades > 0 && !this.inVehicle && this.chute === "off" && !this.downed) {
      this.grenades--;
      const dir = this.shotDir.set(0, 0, -1).applyEuler(this.shotEuler.set(this.pitch, this.yaw, 0, "YXZ"));
      hooks.throwGrenade(this.eyePos, dir);
    }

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

    // ---- bleedout ----
    if (this.downed) {
      this.bleedout -= dt;
      this.hp = Math.max(this.hp, 1);
    }

    // ---- interact ----
    if (locked && pressed(input.justPressed, this.binds, "interact")) hooks.interactPressed();
    if (locked && pressed(input.justPressed, this.binds, "use")) hooks.toggleFire();

    // ================= MOVEMENT =================
    if (this.chute !== "off" || this.inVehicle) return; // game drives those

    const fwd = (held(input.keys, this.binds, "forward") ? 1 : 0) - (held(input.keys, this.binds, "back") ? 1 : 0);
    const strafe = (held(input.keys, this.binds, "right") ? 1 : 0) - (held(input.keys, this.binds, "left") ? 1 : 0);
    const sprinting = held(input.keys, this.binds, "sprint") && fwd > 0 && this.adsAmt < 0.4 && !this.crouched;
    this.crouched = held(input.keys, this.binds, "crouch") || this.downed;
    this.isSprinting = sprinting && !this.downed;
    // Sprint-to-fire: the penalty starts the frame a sprint ends, and its
    // length depends on the weapon class (a sniper takes 0.42 s to settle).
    if (this.isSprinting) {
      this.sprintLockArmed = true;
    } else if (this.sprintLockArmed) {
      this.sprintLockArmed = false;
      this.sprintFire = SPRINT_TO_FIRE[this.weaponClass] ?? SPRINT_TO_FIRE.ar;
    }

    let speed = this.downed ? 1.3 : this.crouched ? 2.4 : sprinting ? 6.8 : 4.4;
    speed *= this.speedMult();
    if (this.adsAmt > 0.5) speed *= 0.55;
    if (this.healKind) speed *= 0.5;
    const surf = surfaceAt(this.pos.x, this.pos.z);
    if (surf === "water") speed *= 0.55;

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
    this.vel.y -= 21 * dt;
    if (locked && pressed(input.justPressed, this.binds, "jump") && this.grounded && !this.downed) {
      this.vel.y = 6.4;
      this.grounded = false;
    }

    const stepUp = 0.56;
    const halfW = 0.36;
    const height = this.crouched ? 1.3 : 1.75;
    this.eyeH = damp(this.eyeH, this.crouched ? EYE_CROUCH : EYE_STAND, 14, dt);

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
    let nx = this.pos.x + this.vel.x * dt;
    for (const i of near) {
      const c = world.colliders[i];
      if (c.max.y <= this.pos.y + stepUp) continue;
      if (overlaps(nx, this.pos.y, this.pos.z, i)) {
        nx = this.vel.x > 0 ? c.min.x - halfW - 0.001 : c.max.x + halfW + 0.001;
        this.vel.x = 0;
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
      }
    }
    this.pos.x = clamp(nx, -620, 620);
    this.pos.z = clamp(nz, -620, 620);

    // Y
    this.pos.y += this.vel.y * dt;
    const ground = world.groundHeight(this.pos.x, this.pos.z, this.pos.y + 0.1, stepUp);
    this.wasGrounded = this.grounded;
    if (this.pos.y <= ground + 0.02 && this.vel.y <= 0) {
      if (!this.wasGrounded && this.vel.y < -13) {
        hooks.landDamage(Math.floor((-this.vel.y - 13) * 6));
        this.landDip = 0.35;
      } else if (!this.wasGrounded && this.vel.y < -4) {
        this.landDip = 0.12;
      }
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
    // water floor safety
    const th = terrainHeight(this.pos.x, this.pos.z);
    if (this.pos.y < th) { this.pos.y = th; this.vel.y = 0; this.grounded = true; }

    // footsteps
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (this.grounded && hSpeed > 1) {
      this.stepAcc += hSpeed * dt;
      const strideLen = sprinting ? 2.6 : 2.0;
      if (this.stepAcc > strideLen) {
        this.stepAcc = 0;
        // The surface is passed through untouched: grass, hard, sand and water
        // each have their own footstep voice (task 3.1).
        hooks.footstep(surf, sprinting ? 1.2 : 0.8);
      }
    }

    // land dip recovery
    if (this.landDip > 0) this.landDip = Math.max(0, this.landDip - dt * 1.6);
  }

  getLandDip() { return this.landDip; }
}
