// ============================================================
// WARZONE COLLISION — Core Shared Types
// ============================================================

export type GamePhase =
  | "menu"
  | "infil"
  | "drop"
  | "combat"
  | "dead"
  | "spectate"
  | "victory"
  | "defeat";

export type SquadMode = "solo" | "duo" | "squad";
export type BotDifficultySetting = "mixed" | "recruit" | "regular" | "veteran";
export type DropRule = "classic" | "loadout";
export type WeatherSetting = "dynamic" | "clear" | "dusk" | "rain" | "fog";
export type WeatherKind = "clear" | "dusk" | "rain" | "fog";
export type QualitySetting = "low" | "medium" | "high";

export type Rarity = "common" | "uncommon" | "rare" | "epic" | "legendary";

export const RARITY_ORDER: Rarity[] = [
  "common",
  "uncommon",
  "rare",
  "epic",
  "legendary",
];

export const RARITY_COLORS: Record<Rarity, string> = {
  common: "#9ca3af",
  uncommon: "#22c55e",
  rare: "#38bdf8",
  epic: "#c084fc",
  legendary: "#f59e0b",
};

export const RARITY_LABELS: Record<Rarity, string> = {
  common: "COMMON",
  uncommon: "UNCOMMON",
  rare: "RARE",
  epic: "EPIC",
  legendary: "LEGENDARY",
};

export type Caliber = "9mm" | "556" | "762" | "12g" | "338";
export type WeaponClass = "ar" | "smg" | "shotgun" | "lmg" | "dmr" | "sniper" | "pistol";
export type FireMode = "auto" | "burst" | "semi";
export type AttachSlot = "optic" | "muzzle" | "barrel" | "under" | "mag";

export interface Attachments {
  optic?: string;
  muzzle?: string;
  barrel?: string;
  under?: string;
  mag?: string;
}

export interface AttachmentDef {
  id: string;
  name: string;
  shortName: string;
  slot: AttachSlot;
  desc: string;
  pros: string[];
  cons?: string[];
  unlockLevel: number;
  zoom?: number;
  reticle?: "dot" | "holo" | "acog" | "sniper";
  recoilVMult?: number;
  recoilHMult?: number;
  crouchRecoilMult?: number;
  hipSpreadMult?: number;
  adsSpreadMult?: number;
  rangeMult?: number;
  adsSpeedMult?: number;
  moveMult?: number;
  magMult?: number;
  reloadMult?: number;
  suppressed?: boolean;
  laser?: boolean;
}

export interface CamoDef {
  id: string;
  name: string;
  primary: string;
  secondary: string;
  accent: string;
  metallic: number;
  roughness: number;
  unlockLevel: number;
}

export interface PerkDef {
  id: string;
  name: string;
  desc: string;
  unlockLevel: number;
}

export interface OperatorDef {
  id: string;
  name: string;
  role: string;
  faction: string;
  suitColor: number;
  vestColor: number;
  accentHex: string;
  helmetColor: number;
  unlockLevel: number;
}

export interface WeaponDef {
  id: string;
  name: string;
  shortName: string;
  cls: WeaponClass;
  caliber: Caliber;
  damage: number;
  headMult: number;
  limbMult: number;
  rpm: number;
  magSize: number;
  reloadTime: number;
  fireModes: FireMode[];
  pellets: number;
  spreadHip: number;     // degrees
  spreadAds: number;     // degrees
  recoilV: number;       // degrees per shot
  recoilH: number;       // degrees per shot
  recoilPattern: number[]; // horizontal bias sequence (-1..1)
  range: [number, number]; // meters start/end falloff
  minDmgMult: number;
  adsZoom: number;
  adsTime: number;       // seconds
  moveMult: number;
  bulletSpeed: number;
  action?: "pump" | "bolt";
  unlockLevel: number;
  desc: string;
  lootWeight: number;
  defaultOpticReticle?: "sniper";
}

export interface WeaponInstance {
  uid: string;
  defId: string;
  rarity: Rarity;
  attachments: Attachments;
  camo?: string;
  magAmmo: number;
  fireMode?: FireMode;
  customName?: string;
}

export interface LoadoutWeaponConfig {
  defId: string;
  attachments: Attachments;
  camo: string;
}

export interface LoadoutConfig {
  id: string;
  name: string;
  primary: LoadoutWeaponConfig;
  secondary: LoadoutWeaponConfig;
  perk: string;
  lethal: "frag";
  tactical: "smoke";
}

export type ItemKind =
  | "weapon"
  | "ammo"
  | "plate"
  | "bandage"
  | "medkit"
  | "frag"
  | "smoke"
  | "attachment"
  | "cash"
  | "gasmask"
  | "selfrevive";

export interface LootSpec {
  kind: ItemKind;
  weapon?: WeaponInstance;
  caliber?: Caliber;
  amount?: number;
  attachmentId?: string;
  rarity?: Rarity;
}

export type ContractKind = "bounty" | "scavenger" | "recon";

export interface ActiveContract {
  id: string;
  kind: ContractKind;
  title: string;
  objective: string;
  progress: number;
  target: number;
  timeLeft: number;
  rewardCash: number;
  rewardXp: number;
  targetX: number;
  targetZ: number;
  targetName?: string;
  capturePct?: number;
}

export interface KillEntry {
  id: number;
  killer: string;
  killerIsBot: boolean;
  victim: string;
  victimIsBot: boolean;
  weapon: string;
  headshot: boolean;
  downedOnly?: boolean;
  distance?: number;
  t: number;
}

export interface WorldMarker {
  id: string;
  kind: "ping" | "contract" | "bounty" | "supply" | "loadout" | "buy" | "ally" | "allyDown" | "recon" | "scav" | "grenade";
  label: string;
  dist: number;
  sx: number; // 0..1 screen X
  sy: number; // 0..1 screen Y
  color: string;
  behind: boolean;
}

export interface CompassBlip {
  deg: number; // 0..360
  kind: "shot" | "ping" | "contract" | "supply" | "ally" | "bounty" | "zone";
  color: string;
}

export interface InteractPrompt {
  keyHint: string;
  title: string;
  subtitle?: string;
  rarity?: Rarity;
  accent?: string;
  kind: "loot" | "weapon" | "crate" | "supply" | "loadout" | "vehicle" | "buy" | "contract" | "revive";
  compare?: {
    dmgDiff: number;
    rpmDiff: number;
    rangeDiff: number;
    attachments: string[];
  };
}

export interface InventorySnapshot {
  weapons: (WeaponInstance | null)[];
  activeSlot: number;
  backpackAttachments: string[];
  reserve: Record<Caliber, number>;
  plates: number;
  maxPlates: number;
  bandages: number;
  medkits: number;
  frags: number;
  smokes: number;
  gasMask: number; // 0..100
  hasSelfRevive: boolean;
  hasAirstrike: boolean;
  hasUav: boolean;
  cash: number;
  perk: string;
  nearby: {
    id: number;
    label: string;
    sub: string;
    color: string;
    kind: ItemKind;
  }[];
}

export interface TeammateHud {
  id: string;
  name: string;
  isBot: boolean;
  hp: number;
  armor: number;
  alive: boolean;
  downed: boolean;
  inVehicle: boolean;
  color: string;
  dist: number;
}

export interface SpectateHud {
  targetName: string;
  isBot: boolean;
  isFriendly: boolean;
  hp: number;
  armor: number;
  kills: number;
  weaponName: string;
  index: number;
  total: number;
}

export interface DeathInfo {
  killerName: string;
  killerIsBot: boolean;
  weaponName: string;
  headshot: boolean;
  distance: number;
  placement: number;
  totalTeams: number;
  squadStillAlive: boolean;
  kills: number;
  damage: number;
}

export interface HudState {
  phase: GamePhase;
  mode: SquadMode;
  pointerLocked: boolean;
  pointerFallback: boolean;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  plates: number;
  maxPlates: number;
  bandages: number;
  medkits: number;
  frags: number;
  smokes: number;
  gasMask: number; // 0 = none, 1..100 durability
  gasMaskActive: boolean;
  hasSelfRevive: boolean;
  hasAirstrike: boolean;
  hasUav: boolean;
  uavTimeLeft: number;
  cash: number;
  weaponName: string;
  weaponClass: WeaponClass | null;
  weaponRarity: Rarity;
  fireMode: FireMode;
  canToggleFireMode: boolean;
  magAmmo: number;
  magSize: number;
  reserveAmmo: number;
  caliber: Caliber | null;
  slotIndex: number;
  slots: {
    name: string;
    rarity: Rarity;
    mag: number;
    active: boolean;
    empty: boolean;
  }[];
  reloading: boolean;
  reloadProgress: number;
  adsAmt: number;
  adsReticle: "none" | "dot" | "holo" | "acog" | "sniper";
  adsZoom: number;
  crosshairGap: number; // px
  holdingBreath: boolean;
  crouched: boolean;
  sliding: boolean;
  sprinting: boolean;
  aliveCount: number;
  humanCount: number;
  botCount: number;
  teamCount: number;
  kills: number;
  damage: number;
  zonePhase: number;
  zoneState: "waiting" | "shrinking" | "done";
  zoneTime: number;
  zoneDist: number; // negative when outside
  inZone: boolean;
  zoneDps: number;
  compassDeg: number;
  compassBlips: CompassBlip[];
  poiName: string;
  weatherLabel: string;
  interact: InteractPrompt | null;
  actionLabel: string | null;
  actionProgress: number;
  inVehicle: boolean;
  vehicleName: string;
  vehicleHpPct: number;
  vehicleBoostPct: number;
  vehicleFpp: boolean;
  speedKmh: number;
  altitudeAgl: number;
  fallSpeedMs: number;
  canJump: boolean;
  chuteState: "off" | "freefall" | "chute";
  downed: boolean;
  bleedout: number;
  beingRevived: boolean;
  selfReviving: boolean;
  activeContract: ActiveContract | null;
  teammates: TeammateHud[];
  markers: WorldMarker[];
  spectate: SpectateHud | null;
  roomCode: string | null;
  pingMs: number;
  fps: number;
  lootToast: string | null;
  suppression: number; // 0..1
  inBunker: boolean;
  matchTime: number;
}

export interface MatchEndStats {
  won: boolean;
  mode: SquadMode;
  placement: number;
  totalTeams: number;
  kills: number;
  headshots: number;
  downs: number;
  damage: number;
  contracts: number;
  revives: number;
  accuracy: number;
  distanceM: number;
  durationSec: number;
  isOnline: boolean;
  killerName?: string;
  killerIsBot?: boolean;
  killerWeapon?: string;
  xpBreakdown: { label: string; xp: number }[];
  totalXp: number;
}

export interface SettingsData {
  sensitivity: number;
  adsSensitivity: number;
  fov: number;
  volumeMaster: number;
  volumeSfx: number;
  volumeMusic: number;
  quality: QualitySetting;
  invertY: boolean;
  weather: WeatherSetting;
  rotateMinimap: boolean;
  showFps: boolean;
  showDamageNumbers: boolean;
  autoSprint: boolean;
}

export const DEFAULT_SETTINGS: SettingsData = {
  sensitivity: 1.0,
  adsSensitivity: 0.65,
  fov: 84,
  volumeMaster: 0.8,
  volumeSfx: 0.9,
  volumeMusic: 0.35,
  quality: "high",
  invertY: false,
  weather: "dynamic",
  rotateMinimap: true,
  showFps: false,
  showDamageNumbers: true,
  autoSprint: false,
};

export interface MatchLaunchOptions {
  mode: SquadMode;
  botDifficulty: BotDifficultySetting;
  dropRule: DropRule;
  weather: WeatherSetting;
  selectedLoadoutIndex: number;
  loadouts: LoadoutConfig[];
  operatorId: string;
  callsign: string;
  seed?: number;
  roomCode?: string | null;
  playerId?: string;
  selfTeam?: number;
  fillBots?: boolean;
}

export interface BuyStationItem {
  id: string;
  name: string;
  desc: string;
  cost: number;
  category: "gear" | "killstreak" | "squad";
}

export type UIEvent =
  | { type: "hud"; hud: HudState }
  | { type: "phase"; phase: GamePhase }
  | { type: "killfeed"; entry: KillEntry }
  | { type: "damageArc"; angle: number; amount: number; armorHit: boolean }
  | { type: "hitmark"; kind: "body" | "armor" | "crack" | "head" | "down" | "kill"; dmg: number }
  | { type: "killBanner"; title: string; victim: string; isBot: boolean; sub: string }
  | { type: "announce"; title: string; sub?: string; tone: "info" | "warn" | "good" | "gold" }
  | { type: "death"; info: DeathInfo }
  | { type: "matchEnd"; stats: MatchEndStats }
  | { type: "openOverlay"; overlay: "none" | "buy" | "loadout" | "inventory" | "map" | "pause" }
  | { type: "inventory"; snapshot: InventorySnapshot }
  | { type: "pointerLock"; locked: boolean; fallback: boolean };
