// ============================================================
// WARZONE COLLISION — shared types
// ============================================================

import type { WeatherSetting } from "./weather";
import type { AdsMode, CalloutKind, ColorblindMode } from "@/lib/accessibility";
import { defaultKeybinds, type Keybinds } from "@/lib/keybinds";
import type { PingKind } from "@/lib/pings";
import type { SquadCallout } from "./ai/squads";

export type GamePhase =
  | "menu"
  | "deploy"      // loading / plane intro
  | "infil"       // in plane, can jump
  | "drop"        // freefall / parachute
  | "combat"      // boots on ground
  | "spectate"
  | "dead"
  | "victory"
  | "defeat";

export type SquadMode = "solo" | "duo" | "squad";

export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary";

export const RARITY_COLORS: Record<Rarity, string> = {
  common: "#9aa3a7",
  uncommon: "#4ade80",
  rare: "#3b82f6",
  epic: "#a855f7",
  legendary: "#f59e0b",
};

export const RARITY_ORDER: Rarity[] = ["common", "uncommon", "rare", "epic", "legendary"];

export type Caliber = "9mm" | "556" | "762" | "12g" | "338";

/** Weapon finishes. Ids are stable: they are persisted in loadouts. */
export type CamoId = "carbon" | "desert" | "woodland" | "arctic" | "crimson" | "gold";

export interface CamoDef {
  id: CamoId;
  name: string;
  /** Body / receiver colour. */
  primary: string;
  /** Secondary panels (grips, handguard). */
  secondary: string;
  /** Rail / trim highlight. */
  accent: string;
  metallic: number;
  roughness: number;
  /** Career level required before the camo may be equipped. */
  unlockLevel: number;
}

export type WeaponClass = "pistol" | "smg" | "ar" | "dmr" | "sniper" | "shotgun" | "lmg";

export type AttachSlot = "optic" | "muzzle" | "mag" | "under";

export interface AttachmentDef {
  id: string;
  name: string;
  slot: AttachSlot;
  desc: string;
}

export interface WeaponDef {
  id: string;
  name: string;
  cls: WeaponClass;
  caliber: Caliber;
  damage: number;
  headMult: number;
  rpm: number;
  magSize: number;
  reloadTime: number;
  auto: boolean;
  pellets: number;          // >1 for shotguns
  spreadHip: number;        // degrees
  spreadAds: number;
  recoilV: number;
  recoilH: number;
  range: [number, number];  // damage falloff start/end meters
  minDmgMult: number;
  zoom: number;             // ads fov divisor-ish
  moveMult: number;
  bulletSpeed: number;      // visual tracer speed (hitscan still)
  rarityDmgBonus: number[]; // per rarity index mult
}

export interface Attachments {
  optic?: string;
  muzzle?: string;
  mag?: string;
  under?: string;
}

export interface WeaponInstance {
  defId: string;
  rarity: Rarity;
  attachments: Attachments;
  magAmmo: number;
  /** Cosmetic finish; `undefined` means the bare factory look. */
  camo?: CamoId;
}

export type ItemKind =
  | "weapon"
  | "ammo"
  | "plate"
  | "bandage"
  | "medkit"
  | "grenade"
  | "attachment";

export interface LootSpec {
  kind: ItemKind;
  weapon?: WeaponInstance;
  caliber?: Caliber;
  amount?: number;
  attachmentId?: string;
  rarity?: Rarity; // for display of non-weapon loot
}

export interface DamageEvent {
  dirX: number; // world direction to source
  dirZ: number;
  amount: number;
}

export interface KillEntry {
  id: number;
  killer: string;
  victim: string;
  weapon: string;
  headshot: boolean;
  teamKill?: boolean;
  /** True when either side is a real human operator (online rooms only). */
  human?: boolean;
  t: number;
}

export interface ContractState {
  id: string;
  name: string;
  desc: string;
  progress: number;
  target: number;
  done: boolean;
  rewardClaimed: boolean;
  /**
   * How `progress` is measured: a unit count (default) or seconds of match
   * time. The HUD formats `time` as `m:ss` instead of `12/180`.
   */
  unit?: "count" | "time";
  // ---- Phase 5E: chain stages and the live threat meter ----
  /** Current stage of a chain contract (1-based); absent for single-bar ones. */
  stage?: number;
  /** How many stages the chain has; absent/1 for single-bar contracts. */
  stages?: number;
  /** 0..1 proximity of the nearest hostile, for bounty-style contracts. */
  threat?: number;
}

export interface HudState {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  plates: number;
  bandages: number;
  medkits: number;
  grenades: number;
  weaponName: string;
  weaponRarity: Rarity;
  magAmmo: number;
  magSize: number;
  reserveAmmo: number;
  slotIndex: number;
  slots: { name: string; rarity: Rarity; active: boolean }[];
  reloading: boolean;
  aliveCount: number;
  teamCount: number;
  kills: number;
  zonePhase: number;
  zoneState: "waiting" | "shrinking";
  zoneTime: number;
  zoneDist: number;
  inZone: boolean;
  compass: number; // yaw radians
  interacting: string | null;
  healing: string | null;
  healProgress: number;
  inVehicle: boolean;
  vehicleHp: number;
  /** 5J: what the player is driving, for the dashboard strip. */
  vehicleKind: string;
  vehicleLabel: string;
  /** Boost charge 0..1 (empty = the nitro is spent). */
  boost: number;
  boostActive: boolean;
  /** Hull damage stage: 0 intact, 1 smoke, 2 fire, 3 critical. */
  vehicleStage: number;
  /** Seat name (DRIVER / PASSENGER / GUNNER / HELM / THWART / PINTLE GUN). */
  seat: string;
  seatIndex: number;
  /** True when the occupied seat has the mounted gun. */
  onGun: boolean;
  /** Seconds left before a wrecked hull detonates (0 = not dying). */
  fuseLeft: number;
  /** 0 = radio off, 1..2 = station. */
  radioStation: number;
  speed: number; // m/s
  altitude: number;
  canJump: boolean;
  parachute: boolean;
  downed: boolean;
  bleedout: number;
  beingRevived: boolean;
  spectating: string | null;
  /** Detailed spectator target (null outside the spectate phase). */
  spectate: SpectateInfo | null;
  contracts: ContractState[];
  // ---- Phase 5E: economy read-outs ----
  /** Spendable cash (the ledger's balance). */
  cash: number;
  /** Cash gained in the last ~1.5 s, for the HUD's animated delta. */
  cashDelta: number;
  /** Seconds of UAV sweep left (0 = none). */
  uav: number;
  /** Seconds until the called airstrike lands (0 = none inbound). */
  airstrikeWarn: number;
  /** True while the player is the MOST WANTED target. */
  wanted: boolean;
  // ---- Phase 5F: gas mask, self-revive and the final circle ----
  /** The mask bar, or `visible: false` when the player owns no mask. */
  mask: { visible: boolean; fraction: number; tone: "ok" | "low" | "empty"; active: boolean };
  /** 0..1 through the self-revive channel (0 when not channelling). */
  selfRevive: number;
  /** Seconds left on the self-revive channel. */
  selfReviveSeconds: number;
  /** Chain-of-custody counter: "X LEFT" is shouted from three alive onward. */
  finalCircle: boolean;
  /**
   * The player's squad.
   *
   * `role` and `isAi` are 5I: the squad panel must be able to say what job each
   * member has *and* that the member is a bot. `isAi` is typed as the literal
   * `true` so nothing can render a bot without the disclosure.
   */
  teammates: { name: string; hp: number; alive: boolean; downed: boolean; role: string; isAi: true }[];
  /** 5I: squad callouts (always AI-authored), newest last. */
  squadPings: SquadCallout[];
  hitmark: number; // timestamp of last hitmarker
  headshotMark: boolean;
  adsZoom: number; // 0 none
  suppressed: boolean;
  lookMode: LookMode;
  /** Live online read-out; `null` in offline play. */
  net: NetState | null;
  /** Recent engine callouts for the subtitle strip (newest last). */
  callouts: CalloutLine[];
  // ---- Phase 5A feel read-outs ----
  /** Remaining steady-aim breath, 0..1 (1 = full). */
  breath: number;
  /** True while the breath is actively being held. */
  holdingBreath: boolean;
  /** 0..1 inspect animation progress (0 = idle). */
  inspect: number;
  /** 0..1 sprint-to-fire penalty remaining, for the "settling" pip. */
  sprintLock: number;
  /** Sight picture the overlay should draw, or `null` when not aiming. */
  optic: OpticView | null;
  // ---- Phase 5B locomotion read-outs ----
  /** Tactical-sprint budget, 0..1 (1 = full). */
  stamina: number;
  /** True while the second gear is engaged. */
  tacSprint: boolean;
  /** True while sliding. */
  sliding: boolean;
  /** True while a mantle/vault is playing. */
  mantling: boolean;
  /** Current locomotion state, for the mode label. */
  moveMode: string;
  // ---- Phase 5C throwables ----
  /** Selected throwable id. */
  grenadeKind: string;
  /** Seconds the current throwable has been cooking (0 when not cooking). */
  cook: number;
  /** Safe cook window for the selected throwable. */
  cookMax: number;
  /** 0..1 smoke between the player's eye and their aim point. */
  smoke: number;
  /** Seconds of flash blindness left. */
  flash: number;
  // ---- Phase 5D insertion ----
  /** Live insertion read-out; `null` outside the infil/drop phases. */
  insertion: InsertionReadout | null;
  /** Drop point chosen on the map before the jump, in world XZ. */
  dropPoint: DropPoint | null;
  // ---- Phase 5H: interiors, wetness and pings ----
  /** Interaction prompt for a door/window/ladder/chest in reach (or null). */
  interiorPrompt: string | null;
  /** Live ping markers, already projected to screen space. */
  markers: MarkerReadout[];
  /** True while the ping wheel is open. */
  pingWheel: boolean;
  /** The ping kind the wheel currently highlights. */
  pingKind: PingKind | null;
  /** 0..1 how wet the world is right now (HUD pip + audio). */
  wetness: number;
}

/** One squad marker, projected by the engine so the HUD does no maths. */
export interface MarkerReadout {
  id: string;
  kind: PingKind;
  /** Screen position in CSS pixels. */
  x: number;
  y: number;
  /** Metres from the camera. */
  distance: number;
  /** 0..1 fade (age, distance and occlusion already applied). */
  alpha: number;
  /** Pixel size of the chip. */
  scale: number;
  label: string;
  /** False when the marker is behind the camera (the HUD points at the edge). */
  onscreen: boolean;
}

/** What the insertion HUD needs, all of it derived from `insertion.ts`. */
export interface InsertionReadout {
  /** Altitude in metres. */
  alt: number;
  /** Airspeed in m/s. */
  spd: number;
  /** Compass heading, degrees. */
  hdg: number;
  /** Which camera the montage is using. */
  view: "cabin" | "ramp" | "wing";
  canJump: boolean;
  /** True in the last stretch of the window, when the prompt pulses. */
  closing: boolean;
  /** 0..1 through the jump window. */
  windowProgress: number;
  /** Seconds before the plane forces the jump. */
  secondsLeft: number;
  /** Metres from the plane to the chosen drop point (null when none). */
  targetDist: number | null;
  /** Estimated seconds from the jump to the ground at the target. */
  targetEta: number | null;
}

/** A drop point chosen on the tactical map before the jump. */
export interface DropPoint {
  x: number;
  z: number;
}

/** One line of the buy station's terminal. */
export interface BuyStationItemView {
  id: string;
  label: string;
  price: number;
  blurb: string;
  /** False when the row is dimmed and refuses the click. */
  ok: boolean;
  /** Why it is refused (`not enough cash`, `plates full`, …). */
  reason: string;
}

/** The terminal's whole state, emitted when it opens and after every purchase. */
export interface BuyStationView {
  /** The site's display name, so the panel can say *where* you are. */
  site: string;
  cash: number;
  items: BuyStationItemView[];
}

/** The optic overlay's input: which reticle, how far into the sight, how big. */
export interface OpticView {
  /** Optic id (`reflex`, `holo2x`, `scope4x`) or `iron`. */
  id: string;
  /** Weapon class, because a sniper's irons are not an SMG's. */
  cls: string;
  /** 0..1 ADS blend. */
  ads: number;
  /** Player's reticle-size setting, 0.6 - 1.4. */
  scale: number;
  /** Smoothed look velocity, −1..1, for the optic's parallax drift. */
  px: number;
  py: number;
}

/**
 * One line of the accessibility subtitle strip.
 *
 * The engine posts these for events that were previously audio-only (zone
 * closing, thunder, nearby gunfire, supply drops), so a deaf or muted player
 * gets the same information. `id` is monotonic so React keys never collide.
 */
export interface CalloutLine {
  id: number;
  kind: CalloutKind;
  /** Short label, e.g. `ZONE CLOSING`. */
  text: string;
  /** Optional detail, e.g. a compass bearing or a distance. */
  detail?: string;
  /** Engine time (seconds) when it was posted, for expiry. */
  t: number;
}

/**
 * Network chip data for the HUD. `humans` counts every human in the room,
 * including the local player, and never includes the AI backfill.
 */
export interface NetState {
  pingMs: number;
  humans: number;
  peers: number;
}

export interface MatchEndStats {
  placement: number;
  totalTeams: number;
  kills: number;
  damage: number;
  won: boolean;
  /** True only when the player actually died this match (never on a win). */
  died: boolean;
  /** Eliminations scored with a headshot. */
  headshots: number;
  /** Contracts completed during the match. */
  contracts: number;
  /** Squadmates the player revived. */
  revives: number;
  /** Hit rate in whole percent (0–100). */
  accuracy: number;
  durationSec: number;
  xpBreakdown: { label: string; xp: number }[];
  totalXp: number;
  /** Career level at deploy time, so the end screen can animate the crossing. */
  levelBefore: number;
  /** Xp that was banked towards the next level when the match started. */
  xpBefore: number;
}

/**
 * One line of the K.I.A. damage recap: who hurt the player and for how much.
 * Only the last few hits are kept — it is a death summary, not a combat log.
 */
export interface DamageRecapEntry {
  source: string;
  amount: number;
}

/**
 * Everything the death card needs, emitted once when the player is eliminated.
 * `distance` is in metres and is 0 for environmental causes (zone, gravity,
 * bleed-out) where there is no shooter position to measure from.
 */
export interface DeathInfo {
  killer: string;
  killerIsAi: boolean;
  weapon: string;
  weaponRarity: Rarity;
  distance: number;
  headshot: boolean;
  recap: DamageRecapEntry[];
  squadmatesAlive: number;
  /** True when there is a squadmate left to spectate. */
  canSpectate: boolean;
}

/** Live read-out for the spectator HUD bar. */
export interface SpectateInfo {
  name: string;
  hp: number;
  maxHp: number;
  armor: number;
  weaponName: string;
  weaponRarity: Rarity;
  kills: number;
  downed: boolean;
  /** 1-based position in the living-squadmate roster, and the roster size. */
  index: number;
  total: number;
  teamsAlive: number;
}

/**
 * How the player is looking around.
 *  - `pointer` — native pointer lock is engaged (the normal desktop path).
 *  - `drag`    — pointer lock was denied or is unsupported (sandboxed iframe,
 *                permission prompt refused, browser without the API), so the
 *                game falls back to drag-to-look with a captured pointer.
 */
export type LookMode = "pointer" | "drag";

export interface SettingsData {
  sensitivity: number;   // 0.1 - 3
  fov: number;           // 60 - 110
  volumeMaster: number;  // 0 - 1
  volumeSfx: number;
  volumeMusic: number;
  /** Ambience bus (rain, wind, engines, the insertion plane). */
  volumeAmbience: number;
  quality: "low" | "medium" | "high";
  invertY: boolean;
  /**
   * `dynamic` runs the mid-match weather scheduler; `clear|rain|dusk|fog` lock
   * that exact preset for the whole match. `random` is the legacy value of the
   * pre-2B build: still accepted (and treated as `dynamic`) so a saved profile
   * never loses its setting.
   */
  weather: WeatherSetting;
  /** Hold right mouse to aim, or tap to toggle (task 3.5). */
  adsMode: AdsMode;
  /** HUD/crosshair/killfeed palette preset. */
  colorblind: ColorblindMode;
  /** Print engine callouts as a subtitle strip (audio is never the only cue). */
  subtitles: boolean;
  /**
   * Camera-shake multiplier, 0 – 1.5 (task 5A). 1 is the shipped "punchy but
   * readable" feel; 0 disables shake entirely for players who feel motion sick,
   * and `prefers-reduced-motion` caps it at {@link REDUCED_MOTION_SHAKE} no
   * matter what this says.
   */
  cameraShake: number;
  /** Reticle/optic overlay scale, 0.6 – 1.4. Does not change spread, only pixels. */
  reticleScale: number;
  /** Recoil punch multiplier, 0.5 – 1.5. Client-side feel only: the server's hit rules are unchanged. */
  recoilScale: number;
  /**
   * Brightness/exposure multiplier applied over the weather preset's exposure,
   * 0.70 – 1.20, default 1.00 (task 5G.0). It changes the *grade* only: the
   * lighting rig, the bloom threshold and every quality tier are untouched, so
   * the three presets keep matching each other in brightness.
   */
  exposure: number;
  /**
   * Skip the insertion cinematic automatically (task 5D). Default **off**: the
   * flight is the match's opening shot, and only the player may decide they have
   * seen it enough.
   */
  autoSkipInsertion: boolean;
  /**
   * Let the engine drop or raise the quality tier on its own when frames miss
   * the budget (task 5N). Default **on**; turning it off pins whatever tier is
   * selected, which is the "Settings lock" the stepper respects.
   */
  autoQuality: boolean;
  /** Per-action key map; always complete (see `lib/keybinds.ts`). */
  keybinds: Keybinds;
}

export const DEFAULT_SETTINGS: SettingsData = {
  sensitivity: 1,
  fov: 78,
  volumeMaster: 0.8,
  volumeSfx: 0.9,
  volumeMusic: 0.5,
  volumeAmbience: 0.8,
  quality: "high",
  invertY: false,
  weather: "dynamic",
  adsMode: "hold",
  colorblind: "default",
  subtitles: true,
  cameraShake: 1,
  reticleScale: 1,
  recoilScale: 1,
  exposure: 1,
  autoSkipInsertion: false,
  autoQuality: true,
  keybinds: defaultKeybinds(),
};

export interface ProfileData {
  id: string;
  callsign: string;
  level: number;
  xp: number;
  xpForLevel: number;
  kills: number;
  deaths: number;
  wins: number;
  topFives: number;
  matchesPlayed: number;
  damageDealt: number;
  bestPlacement: number | null;
}

export interface MatchHistoryRow {
  id: string;
  mode: string;
  placement: number;
  kills: number;
  damage: number;
  won: boolean;
  createdAt: string;
}

// UI bridge: game -> react
export type UIEvent =
  | { type: "hud"; hud: HudState }
  | { type: "phase"; phase: GamePhase }
  | { type: "pause"; paused: boolean }
  | { type: "killfeed"; entry: KillEntry }
  | { type: "damageFlash"; ev: DamageEvent }
  | { type: "matchEnd"; stats: MatchEndStats }
  /** The auto-quality stepper moved the tier (5N); `reason` is always "auto". */
  | { type: "quality"; quality: "low" | "medium" | "high"; reason: "auto" }
  | { type: "announce"; title: string; sub?: string; tone?: "info" | "warn" | "good" }
  | { type: "killConfirm"; victim: string; headshot: boolean }
  | { type: "contract"; contracts: ContractState[] }
  | { type: "inventory"; snapshot: InventorySnapshot }
  | { type: "death"; info: DeathInfo }
  | { type: "shotHit"; headshot: boolean; killed: boolean }
  // ---- Phase 5C: combat feedback ----
  /** One damage number, in world space; the HUD projects it. */
  | { type: "damageNumber"; amount: number; headshot: boolean; x: number; y: number; z: number }
  /** A flashbang blinded the player for `seconds`, coming from `angle`. */
  | { type: "flash"; seconds: number; angle: number }
  /** A bullet cracked past the player's head; `angle` is its bearing. */
  | { type: "nearMiss"; angle: number }
  /** Two or more kills inside the multi-kill window. */
  | { type: "multiKill"; count: number }
  // ---- Phase 5E: economy ----
  /** The buy-station terminal opened, refreshed, or closed (`null`). */
  | { type: "buyStation"; station: BuyStationView | null };

/** One attached mod, as the backpack lists it. */
export interface InventoryAttachmentView {
  slot: AttachSlot;
  id: string;
  name: string;
}

/** One carried weapon, as the backpack lists it. */
export interface InventoryWeaponView {
  slotIndex: number;
  defId: string;
  name: string;
  cls: WeaponClass;
  rarity: Rarity;
  camo: CamoId | null;
  magAmmo: number;
  magSize: number;
  reserve: number;
  caliber: Caliber;
  caliberLabel: string;
  attachments: InventoryAttachmentView[];
  /** Attachment slots still free on this weapon. */
  emptySlots: AttachSlot[];
  active: boolean;
}

/** A loose mod in the backpack, waiting to be fitted to a weapon. */
export interface LooseAttachmentView {
  index: number;
  id: string;
  name: string;
  slot: AttachSlot;
  desc: string;
}

/**
 * The payload of the `inventory` UI event: everything the backpack panel needs
 * to render, without handing React live engine objects.
 */
export interface InventorySnapshot {
  weapons: InventoryWeaponView[];
  loose: LooseAttachmentView[];
  carry: { plates: number; bandages: number; medkits: number; grenades: number };
  limits: { plates: number; bandages: number; medkits: number; grenades: number; loose: number };
  ammo: { caliber: Caliber; label: string; count: number }[];
  /** Whether a heal/plate is currently valid (drives the button states). */
  canHeal: boolean;
  canPlate: boolean;
}
