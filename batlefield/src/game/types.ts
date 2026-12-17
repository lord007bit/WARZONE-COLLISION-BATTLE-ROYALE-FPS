// ============================================================
// WARZONE COLLISION — shared types
// ============================================================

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
  speed: number; // m/s
  altitude: number;
  canJump: boolean;
  parachute: boolean;
  downed: boolean;
  bleedout: number;
  beingRevived: boolean;
  spectating: string | null;
  contracts: ContractState[];
  teammates: { name: string; hp: number; alive: boolean; downed: boolean }[];
  hitmark: number; // timestamp of last hitmarker
  headshotMark: boolean;
  adsZoom: number; // 0 none
  suppressed: boolean;
  lookMode: LookMode;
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
  quality: "low" | "medium" | "high";
  invertY: boolean;
  weather: "random" | "clear" | "rain" | "dusk" | "fog";
}

export const DEFAULT_SETTINGS: SettingsData = {
  sensitivity: 1,
  fov: 78,
  volumeMaster: 0.8,
  volumeSfx: 0.9,
  volumeMusic: 0.5,
  quality: "high",
  invertY: false,
  weather: "random",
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
  | { type: "announce"; title: string; sub?: string; tone?: "info" | "warn" | "good" }
  | { type: "killConfirm"; victim: string; headshot: boolean }
  | { type: "contract"; contracts: ContractState[] }
  | { type: "inventory"; items: UiInventoryItem[] }
  | { type: "shotHit"; headshot: boolean; killed: boolean };

export interface UiInventoryItem {
  id: string; // instance id
  label: string;
  sub: string;
  color: string;
  action: "equip" | "use" | "attach";
  slotIndex?: number;
}
