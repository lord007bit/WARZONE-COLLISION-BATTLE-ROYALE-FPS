// ============================================================
// GAME — match orchestration, combat resolution, all systems
// ============================================================
import * as THREE from "three";
import { MAP_SIZE, World, terrainHeight, POIS, ISLAND_R, WATER_Y } from "./world";
import { SkyEnv } from "./sky";
import { AmbientDirector } from "./ambient";
import { chainDamage, INTERIOR_SITES, planChain, stepLadder, type LadderState } from "./interiors";
import { landmarkById } from "./landmarks";
import { createWetness, stepWetness, type WetnessState } from "./wetness";
import {
  PING,
  PING_KINDS,
  addPing,
  canPing,
  createPing,
  pingLabel,
  pingPosition,
  poolMarkers,
  stepPings,
  toWire,
  type Ping,
  type PingKind,
  type ScreenMarker,
} from "@/lib/pings";
import { CoverField } from "./ai/cover";
import { PERCEPTION, suppressionSpread, suppress } from "./ai/perception";
import { SQUAD, type SquadCallout } from "./ai/squads";
import { contourLines, footprintsFrom, subAreaAt, visibleSubAreas, type ContourLine, type Footprint } from "./cartography";
import { AUTO_QUALITY, RenderPipeline, createQualityState, skyKindFor, stepQuality, type QualityStepState } from "./pipeline";
import {
  WEATHERS,
  buildWeatherTimeline,
  normalizeWeatherSetting,
  weatherLabel,
  weatherParams,
  weatherParamsAt,
  type WeatherKind,
  type WeatherParams,
  type WeatherTimeline,
} from "./weather";
import { ParticleFX } from "./particles";
import { LootManager, LootEntity } from "./loot";
import { Bot, BotManager, BotSensors, BotHooks, TargetInfo, Difficulty, BOT_NAMES } from "./bots";
import { disposeSoldierLibrary } from "./soldierRig";
import { VehicleManager, Vehicle, seatLabel, VEHICLE } from "./vehicles";
import { BoatManager, Boat, BOAT } from "./boats";
import { ChaseCamera } from "./vehicleCamera";
import { Zone } from "./zone";
import { Player, InputState, PlayerHooks } from "./player";
import { PerfMonitor } from "./perf";
import { Aircraft } from "./aircraft";
import {
  FLIGHT,
  advance as advanceInsertion,
  airspeed,
  altimeter,
  atPathEnd,
  canSkip,
  createInsertion,
  dropEta,
  flightPath,
  freefallFov,
  headingOf,
  insertionView,
  jumpWindow,
  normaliseDeg,
  type InsertionState,
} from "./insertion";
import { distanceToRay, type ViewFrame } from "@/lib/project";
import { chainOnKill, chainTick, isNearMiss, nearMissPan } from "./feedback";
import {
  CASH,
  BUY_ITEMS,
  MAX_MATCH_CASH,
  canBuy,
  credit,
  formatCash,
  isBuyItemId,
  newLedger,
  payoutFor,
  purchase,
  type Ledger,
} from "@/lib/economy";
import { CashProps, STATION_RADIUS, StationProps, activeSites, nearestSite, placeCashBundles } from "./stations";
import { hasThreatMeter, threatLevel } from "./contracts";
import { maskBar } from "./gasmask";
import { SELF_REVIVE } from "./revive";
import {
  FLASH,
  FIRE,
  GRENADES,
  blastDamage,
  cookState,
  fireDamage,
  flashBlind,
  isGrenadeKind,
  nextGrenade,
  solveThrowArc,
  throwVelocity,
  type GrenadeKind,
  throwReadout,
} from "./grenades";
import { SmokeField } from "./smoke";
import { GrenadeArc, ARC_COLORS } from "./grenadeArc";
import { adsFov, opticFor, opticMagnification, type OpticSpec } from "@/lib/optics";
import { CAMERA_SHAKE_GAIN } from "./feel";
import { REDUCED_MOTION_SHAKE } from "@/lib/accessibility";
import { ViewModel } from "./viewmodel";
import {
  GamePhase, SquadMode, HudState, KillEntry, ContractState, MatchEndStats, InsertionReadout,
  BuyStationView,
  SettingsData, UIEvent, Rarity, RARITY_ORDER, WeaponInstance, DamageEvent, LookMode,
  AttachSlot, DeathInfo, InventorySnapshot, LootSpec, SpectateInfo, NetState, CalloutLine,
} from "./types";
import { WEAPONS, ATTACHMENTS, magSizeWith, rarityDmgMult } from "./weaponsData";
import { clamp, lerp, damp, mulberry32, raySphere, rayAABB, pick, fmtTime } from "./utils";
import { audio, type LoopHandle } from "./audio";
import { PointerControl, type FallbackReason } from "./controls";
import { GameInitError } from "./capabilities";
import {
  advanceContract,
  atReconTarget,
  rollContracts,
  tickContracts,
  type ContractId,
  type ContractPoi,
} from "./contracts";
import { finalPlacement, squadSizeForMode, teamCountForMode } from "./placement";
import { accuracyPercent, placementXp } from "@/lib/progression";
import {
  activeLoadout, cloneLoadouts, DEFAULT_LOADOUTS, startingReserve, toWeaponInstances,
  type Loadout,
} from "@/lib/loadouts";
import {
  CARRY_LIMITS, attachToWeapon, canMount, clearWeaponSlot, detachFromWeapon,
  freeAttachmentSlots, moveAttachment, snapshotInventory, takeLoose,
} from "./inventory";
import {
  eliminationDistance, recapEntries, recordRecap, type DamageRecap,
} from "./deathRecap";
import { PeerRenderer } from "./peers";
import { DEFAULT_KEYBINDS, bindingHint, held, pressed, type Keybinds } from "@/lib/keybinds";
import { CALLOUT_LABELS, CALLOUT_LIMIT, CALLOUT_TTL, type CalloutKind } from "@/lib/accessibility";
import {
  ACOUSTICS,
  type AcousticVolume,
  type AcousticZone,
  airAbsorb,
  heartbeatBpm,
  occlusion,
  volumeAt,
  zoneAt,
} from "./acoustics";
import type {
  LocalStateWire, NetEventType, NetEventWire, PeerWire,
} from "@/lib/netcode";

type Emit = (ev: UIEvent) => void;

interface Grenade {
  kind: GrenadeKind;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  /** Seconds until detonation; the fuse already has any cooking removed. */
  timer: number;
  mesh: THREE.Mesh;
  byPlayer: boolean;
  /** True once the fuse is spent (or it hit a body) and the effect is applied. */
  spent: boolean;
}

/** A burning patch left by an incendiary. */
interface FireZone {
  x: number;
  y: number;
  z: number;
  radius: number;
  remaining: number;
  /** Damage accumulator, so a zone ticks on a fixed cadence. */
  tick: number;
}

/**
 * How the player was killed. Every death path builds one of these, so the death
 * card never has to guess and no elimination can be reported without a cause.
 */
interface DeathCause {
  killer: string;
  /** The weapon that landed the blow, when there was one. */
  weapon: WeaponInstance | null;
  headshot: boolean;
  /** True when the killer is an AI combatant (drives the card's tag). */
  isAi?: boolean;
  /** Shooter position, for the elimination-distance read-out. */
  origin?: THREE.Vector3;
}

/** Everything `startMatch` needs from the lobby. */
export interface MatchStartOptions {
  loadout?: Loadout;
  /**
   * Deterministic world/weather seed. An online room broadcasts one seed so
   * every client builds the same bots and the same weather schedule.
   */
  seed?: number;
  /**
   * Human operators in the room (including the local player). Used to leave
   * squad slots free for them instead of filling them with AI, and to keep the
   * "all hostiles are AI" disclosure honest.
   */
  humans?: number;
  /** Career level, used for camo unlocking. */
  level?: number;
  /** Banked XP, echoed back to the end screen for the progress animation. */
  xp?: number;
}

/** Damage stage of a hull for the HUD: 0 intact, 1 smoke, 2 fire, 3 critical. */
export function hullStageOf(hull: { hp: number; maxHp: number; dead: boolean }): number {
  if (hull.dead || hull.hp <= 0) return 3;
  const frac = hull.hp / hull.maxHp;
  if (frac <= 0.3) return 2;
  if (frac <= 0.6) return 1;
  return 0;
}

export class Game {
  canvas: HTMLCanvasElement;
  emit: Emit;
  renderer: THREE.WebGLRenderer;
  pipeline: RenderPipeline;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  world: World;
  sky: SkyEnv;
  /** Living-world director: birds, dust, tracers, thunder (task 5G). */
  ambient: AmbientDirector;
  fx: ParticleFX;
  loot: LootManager;
  bots: BotManager;
  vehicles: VehicleManager;
  /** 5J: the coastal patrol boats. */
  boats: BoatManager;
  /** The boat the player is in, if any (never both a boat and a vehicle). */
  drivenBoat: Boat | null = null;
  /** 5J: the third-person chase rig used while driving. */
  private readonly chase = new ChaseCamera();
  /** Hull heading last frame, and the smoothed yaw rate the boom leads with. */
  private camHullHeading = 0;
  private camYawRate = 0;
  /** 5J: procedural radio. 0 = off, 1..2 = station. */
  private radioStation: 0 | 1 | 2 = 0;
  /** Rate limit for the tyre-screech cue. */
  private skidT = 0;
  zone: Zone;
  player: Player;
  vm: ViewModel;
  settings: SettingsData;
  /** Live key map, mirrored into the player and the vehicles when settings change. */
  binds: Keybinds = DEFAULT_KEYBINDS;
  callsign = "OPERATOR";

  phase: GamePhase = "menu";
  mode: SquadMode = "solo";
  input: InputState = { keys: new Set(), lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0, justPressed: new Set() };
  /** Pointer lock with an automatic drag-to-look fallback (see controls.ts). */
  controls: PointerControl;
  /** Teams that started this match, for `#N of M` and the placement clamp. */
  totalTeams = 60;
  /** True when the player paused deliberately (Escape or the pause menu). */
  private pausedByUser = false;
  /** Mirrors the last emitted pause state so the UI only hears about edges. */
  private lastPaused = false;
  /** True while a modal overlay owns the keyboard and mouse. */
  private uiBlocking = false;
  /** Per-match stats the API needs; reset in `startMatch`. */
  private stats = { died: false, headshots: 0, revives: 0, shotsFired: 0, shotsHit: 0 };
  /** POI the recon contract is bound to for the current match. */
  private reconPoi: ContractPoi = { name: "DOWNTOWN", x: -250, z: -150 };
  /** Throttles contract HUD events to ~1 Hz. */
  private contractTickAcc = 0;
  /** Accessibility subtitle strip contents (see `callouts` in HudState). */
  private callouts: CalloutLine[] = [];
  private calloutId = 1;
  /** Per-kind throttle so a firefight cannot flood the strip. */
  private calloutGate = new Map<CalloutKind, number>();

  time = 0;
  matchTime = 0;
  lastFrame = 0;
  raf = 0;
  hudAcc = 0;
  /** Frame budget meter behind the F1 overlay (task 5A). */
  readonly perf = new PerfMonitor();
  /** True while the F1 overlay is on screen. Not persisted: it is a dev tool. */
  perfVisible = false;
  /** Called by the F1 overlay toggle so React can re-render its HUD layer. */
  onPerfToggle: ((visible: boolean) => void) | null = null;
  /** Audio-thread telemetry, surfaced by the F1 overlay (5N). */
  get audioTelemetry() {
    return audio.telemetry;
  }
  /**
   * The 5N auto-quality stepper. It sees every frame, moves at most one tier
   * per cooldown and never touches the lighting rig — `applyQuality` does the
   * work and it is the same path a player's Settings change takes.
   */
  private qualityState: QualityStepState = createQualityState("high");
  /** Last automatic step, for the overlay ("AUTO → MEDIUM"). */
  autoQualityNotice: { quality: string; at: number } | null = null;
  /** What the optic overlay should draw this frame (published to the HUD). */
  opticFx: { spec: OpticSpec; ads: number; scale: number } | null = null;
  /** Scratch Euler for aiming a throw without allocating (task 5C). */
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, "YXZ");
  /** Damped look velocity, for the reticle's parallax drift (task 5A). */
  private opticPX = 0;
  private opticPY = 0;
  killId = 1;

  // match state
  plane = new THREE.Group();
  /** The hero C-130 and its wingmen (task 5D); null outside a match. */
  aircraft: Aircraft | null = null;
  /** Insertion clock + path + drop-point choice (task 5D). */
  insertion: InsertionState | null = null;
  /** Drop point chosen on the tactical map before the jump. */
  dropPointX: number | null = null;
  dropPointZ: number | null = null;
  // ---- Phase 5E: economy ----
  /** The only writer of cash. Everything reads this. */
  ledger: Ledger = newLedger();
  /** Cash picked up in the last second, for the HUD's animated delta. */
  cashDelta = 0;
  private cashDeltaT = 0;
  /** Buy stations: props once, visibility by zone phase. */
  stations: StationProps | null = null;
  cashProps: CashProps | null = null;
  /** True while the terminal overlay owns the screen. */
  stationOpen = false;
  private stationSite = "";
  /** UAV sweep: seconds left, pulses remaining, and the reveal radius. */
  private uavT = 0;
  private uavPulseT = 0;
  private uavPulses = 0;
  /** Pending airstrike: where, when, and how many bombs have landed. */
  private airstrike: { x: number; z: number; t: number; warn: number; bombs: number } | null = null;
  /** MOST WANTED: true once the player is the marked target. */
  private wanted = false;
  // ---- Phase 5F: gas mask, gas grade and the final-circle heartbeat ----
  /** The mask's breathing loop (null when not masked). */
  private maskLoop: LoopHandle | null = null;
  /** Gas damage multiplier from a working filter (1 = unprotected). */
  private gasScale = 1;
  /** 0..1 exposure, fed to the pipeline's red-shift. */
  private gasExposure = 0;
  // ---- Phase 5H: wetness, interiors and pings ----
  /** Rain wetness, damped at 3.5 s (`wetness.ts`). */
  private wetness: WetnessState = createWetness();
  /** Live squad pings (oldest is pooled out at `PING.maxMarkers`). */
  private pings: Ping[] = [];
  /** Reused projection buffer: the marker layer never allocates per frame. */
  private markerScratch: ScreenMarker[] = [];
  private pingWheelOpen = false;
  private pingKind: PingKind = "enemy";
  private lastPingAt = Number.NEGATIVE_INFINITY;
  /** The ladder being climbed, and where the player grabbed it. */
  private ladder: { state: LadderState; x: number; z: number } | null = null;
  /** Cached map layers (the terrain and the colliders never move). */
  private contourCache: ContourLine[] | null = null;
  private footprintCache: Footprint[] | null = null;
  /** Heartbeat cadence in the final circles. */
  private heartbeatT = 0;
  /** Direction the plane is travelling (unit, XZ). */
  planeDir = new THREE.Vector3(0, 0, 1);
  private cabinLoop: { stop: () => void } | null = null;
  /** Freefall wind rush (task 5D). Distinct from the weather `windLoop`. */
  private dropWindLoop: { stop: () => void; setLevel?: (v: number) => void } | null = null;
  private insertionHornPlayed = false;
  planeFrom = new THREE.Vector3();
  planeTo = new THREE.Vector3();
  planeT = 0;
  canJump = false;
  grenades: Grenade[] = [];
  /** Live smoke volumes. The occlusion the player sees is the one the AI obeys. */
  readonly smoke = new SmokeField();
  /** Predicted throw arc + landing ring (task 5C). */
  grenadeArc: GrenadeArc | null = null;
  /** Selected throwable and the cook timer while the key is held. */
  grenadeKind: GrenadeKind = "frag";
  cookT = 0;
  private cooking = false;
  /** Burning ground from incendiaries. */
  private fireZones: FireZone[] = [];
  /** Seconds of flash blindness the player is under, for the HUD. */
  flashT = 0;
  /** Smoke-puff cadence, so the field does not refill the particle pool. */
  private smokePuffAcc = 0;
  /** Kills inside the multi-kill window, and its remaining time. */
  private killStreak = 0;
  private killStreakT = 0;
  contracts: ContractState[] = [];
  supplyTimer = 0;
  camShake = 0;
  hitFlashT = 0;
  headshotFlash = false;
  spectateTarget: Bot | null = null;
  /** Structured K.I.A. payload for the death card (null outside a match). */
  deathInfo: DeathInfo | null = null;
  /** The kit this match was deployed with (null for defensive fallbacks). */
  private loadout: Loadout | null = null;
  /** Career level at deploy, so cosmetics unlock consistently mid-match. */
  private playerLevel = 1;
  /** Banked XP at deploy, echoed in `MatchEndStats` for the end-screen bar. */
  private xpAtDeploy = 0;
  /** Last few hits the player took, for the K.I.A. damage recap. */
  private recentDamage: DamageRecap[] = [];
  /** True while the backpack overlay owns the pointer. */
  private inventoryOpen = false;
  drivenVehicle: Vehicle | null = null;
  reviveTarget: Bot | null = null;
  reviveT = 0;
  lootMessage = "";
  lootMessageT = 0;
  skirmishT = 8;
  engineLoop: { stop: () => void; setParam?: (k: string, v: number) => void } | null = null;
  /** 5J: the procedural radio loop (one of the two stations). */
  private radioLoop: { stop: () => void; setLevel?: (l: number) => void } | null = null;
  windLoop: { stop: () => void; setParam?: (k: string, v: number) => void; setLevel?: (l: number) => void } | null = null;
  rainLoop: { stop: () => void; setParam?: (k: string, v: number) => void; setLevel?: (l: number) => void } | null = null;
  /** Dynamic weather schedule for this match (pure data — see weather.ts). */
  private weatherTimeline: WeatherTimeline = buildWeatherTimeline("clear", 1);
  /** Last blended weather actually applied to the scene. */
  private weatherNow: WeatherParams = weatherParams("clear");
  /** Dominant condition, for lightning and the shift announcement. */
  private weatherKind: WeatherKind = "clear";
  /** Throttle for the weather driver (10 Hz is plenty for a 20 s blend). */
  private weatherAcc = 0;
  /** Human operators in this match (1 = offline/solo; drives the HUD chip). */
  private onlineHumans = 1;
  /** Remote human peers in the world (owned renderer, disposed with the game). */
  private peerNet: PeerRenderer;
  /** Latest peer list from the poller, reused by combat and audio. */
  private onlinePeers: PeerWire[] = [];
  /** Local operator id inside an online room (null offline). */
  private onlineSelfId: string | null = null;
  /** Last measured round-trip time, shown on the HUD. */
  private netPingMs = 0;
  /** True while a poller is feeding this game (drives the HUD chip + events). */
  private netActive = false;
  /** Sink for outgoing combat events (set by the multiplayer session). */
  private netEventSink: ((type: NetEventType, data: Record<string, unknown>) => void) | null = null;
  planeLoop: { stop: () => void } | null = null;
  private rng = mulberry32(Date.now() % 100000);
  /** 5I: the baked cover field (built once per match, 1 600 points max). */
  private cover: CoverField | null = null;
  /** 5I: live squad callouts, oldest first, capped for the HUD. */
  private squadPings: SquadCallout[] = [];
  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private tmpV3 = new THREE.Vector3();
  // Camera-space temporaries: `renderCamera` used to build four `Vector3`s on
  // every frame, which was pure garbage per second (task 3.3).
  /** Scratch Euler for the mounted-gun aim (5J). */
  private readonly camAimEuler = new THREE.Euler(0, 0, 0, "YXZ");
  private readonly camA = new THREE.Vector3();
  private readonly camB = new THREE.Vector3();
  private readonly camC = new THREE.Vector3();
  private menuAngle = 0;
  private disposed = false;
  onMatchEnd: ((stats: MatchEndStats) => void) | null = null;

  constructor(canvas: HTMLCanvasElement, emit: Emit, settings: SettingsData) {
    this.canvas = canvas;
    this.emit = emit;
    this.settings = settings;
    // Seed the stepper at the tier the profile ships with, locked if the player
    // has auto-adjust off.
    this.qualityState = createQualityState(settings.quality, !settings.autoQuality);
    this.controls = new PointerControl(canvas, {
      onLook: (dx, dy) => this.applyLook(dx, dy),
      onModeChange: (mode) => this.onLookModeChange(mode),
      onFallback: (reason) => this.onLookFallback(reason),
    });
    this.camera = new THREE.PerspectiveCamera(settings.fov, 1, 0.08, 2600);
    this.scene.add(this.camera);
    // The world owns the asset cache, so the pipeline shares its textures and
    // HDRIs instead of decoding them twice.
    this.world = new World();
    this.pipeline = Game.createPipeline(canvas, settings, this.scene, this.camera, this.world.assets);
    this.renderer = this.pipeline.renderer;
    this.sky = new SkyEnv(this.scene, settings.quality);
    this.ambient = new AmbientDirector(this.scene);
    this.ambient.build(settings.quality);
    this.fx = new ParticleFX(this.scene, settings.quality);
    this.loot = new LootManager(this.scene);
    this.bots = new BotManager(this.scene);
    this.vehicles = new VehicleManager(this.scene, this.world.materials);
    this.boats = new BoatManager(this.scene, this.world.materials);
    this.zone = new Zone(this.scene, this.rng);
    this.peerNet = new PeerRenderer(this.scene);
    this.player = new Player();
    // Sharing the world's MaterialLibrary gives the view model real PBR maps
    // (metal, polymer, wood, fabric) without a second upload: the materials it
    // holds are clones, so camo tinting never touches the world's surfaces.
    this.vm = new ViewModel(this.camera, this.world.materials);
    this.zone.wall.visible = false;
    this.bindSettings(settings);
    this.buildPlane();
    // Economy props are built once and reused across matches: eight terminals
    // and one instanced bundle mesh cost nothing to keep resident.
    this.stations = new StationProps(activeSites(0));
    this.scene.add(this.stations.group);
    this.cashProps = new CashProps([]);
    this.scene.add(this.cashProps.group);
  }

  /**
   * Builds the render pipeline (renderer + IBL + post-processing) with a typed
   * error instead of letting a three.js exception bubble up as a black screen.
   */
  private static createPipeline(
    canvas: HTMLCanvasElement,
    settings: SettingsData,
    scene: THREE.Scene,
    camera: THREE.Camera,
    assets: World["assets"],
  ): RenderPipeline {
    try {
      return new RenderPipeline({ canvas, quality: settings.quality, assets, scene, camera });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown renderer failure";
      throw new GameInitError("renderer-failed", message);
    }
  }

  init() {
    this.applyQuality();
    this.world.build(this.settings.quality);
    // 5K: the acoustic map only exists once the world's colliders do.
    this.acousticVolumes = this.buildAcousticMap();
    this.acousticZone = "open";
    audio.setAcousticZone("open");
    this.blockerCache = null;
    this.scene.add(this.world.group);
    // bunker interior light
    const bl = new THREE.PointLight(0xffd9a0, 14, 26, 1.8);
    bl.position.copy(this.world.bunkerLightPos);
    this.scene.add(bl);
    const bl2 = new THREE.PointLight(0xffd9a0, 8, 18, 1.8);
    bl2.position.set(this.world.bunkerLightPos.x + 12, 4, this.world.bunkerLightPos.z);
    this.scene.add(bl2);
    this.sky.setWeather(WEATHERS.clear);
    // Image-based lighting: the HDRI is decoded and pre-filtered once, then
    // reused for every weather change. Until it arrives the shader dome stays
    // visible, which is why the background swap is checked in the frame loop.
    this.pipeline.setEnvironment(
      skyKindFor("clear"),
      this.weatherNow.envIntensity,
      true,
      this.weatherNow.bgIntensity,
    );
    this.pipeline.setExposure(this.weatherNow.exposure);
    this.grenadeArc = new GrenadeArc(this.scene);
    this.attachInput();
    this.resize();
    window.addEventListener("resize", this.resize);
    this.lastFrame = performance.now();
    this.loop();
    this.setPhase("menu");
  }

  dispose() {
    this.disposed = true;
    this.ambient.dispose();
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    this.detachInput();
    this.controls.dispose();
    this.vm.dispose();
    this.peerNet.dispose();
    this.bots.clear();
    disposeSoldierLibrary();
    this.netEventSink = null;
    audio.stopAllLoops();
    audio.cancelPending();
    this.grenadeArc?.dispose();
    this.grenadeArc = null;
    this.cabinLoop?.stop();
    this.cabinLoop = null;
    this.dropWindLoop?.stop();
    this.dropWindLoop = null;
    this.maskLoop?.stop();
    this.maskLoop = null;
    // 5K loops: the tension bed and the chest hum are the two that outlive a
    // single frame, so they are stopped by handle as well as by `stopAllLoops`.
    this.heartBed?.stop();
    this.heartBed = null;
    this.supplyHum?.stop();
    this.supplyHum = null;
    this.aircraft?.dispose();
    this.aircraft = null;
    // Economy props own merged geometry, an instanced mesh and two materials.
    this.stations?.dispose();
    this.stations = null;
    this.cashProps?.dispose();
    this.cashProps = null;
    this.sky.dispose();
    // The zone owns a shader material and a cylinder geometry; both are per-Game.
    this.zone.dispose();
    this.insertion = null;
    this.fx.dispose();
    this.world.dispose();
    this.pipeline.dispose();
  }

  resize = () => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.pipeline.setSize(w, h, this.pixelRatioFor(this.settings.quality));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  /** Device pixel ratio for a quality preset (low renders below native). */
  private pixelRatioFor(quality: string): number {
    if (quality === "low") return 0.7;
    if (quality === "high") return Math.min(window.devicePixelRatio, 1.6);
    return 1;
  }

  applyQuality() {
    const q = this.settings.quality;
    this.pipeline.applyQuality(q);
    this.pipeline.setSize(
      this.canvas.clientWidth || window.innerWidth,
      this.canvas.clientHeight || window.innerHeight,
      this.pixelRatioFor(q),
    );
    this.sky.applyShadowQuality(q);
    this.ambient.build(q);
  }

  setSettings(s: SettingsData) {
    this.settings = s;
    // A manual tier choice re-seeds the stepper at that tier: the player's
    // choice is the new baseline, and an unlock clears the accumulated drift.
    if (this.qualityState.quality !== s.quality) {
      this.qualityState = { ...createQualityState(s.quality, !s.autoQuality), steps: this.qualityState.steps };
    }
    this.qualityState.locked = !s.autoQuality;
    this.applyQuality();
    if (this.phase === "menu") this.camera.fov = s.fov;
    this.camera.updateProjectionMatrix();
    audio.volumes.master = s.volumeMaster;
    audio.volumes.sfx = s.volumeSfx;
    audio.volumes.music = s.volumeMusic;
    audio.volumes.ambience = s.volumeAmbience;
    audio.applyVolumes();
    this.bindSettings(s);
  }

  /**
   * Mirrors the player-facing settings into the systems that read them.
   *
   * Separate from `setSettings` because the constructor runs it before any
   * settings were applied, and because a rebind must take effect on the very
   * next frame (the player reads its own `binds`).
   */
  private bindSettings(s: SettingsData): void {
    this.binds = s.keybinds;
    this.player.binds = s.keybinds;
    this.player.adsMode = s.adsMode;
    // Phase 5A feel settings. Camera shake is clamped by the OS-level
    // reduced-motion preference: the slider can only make it gentler than that.
    this.player.cameraShake = this.shakeScale(s);
    this.player.recoilScale = s.recoilScale;
    // Phase 5G.0: brightness is a multiplier *on* the weather exposure, written
    // through the pipeline's single exposure path so a weather transition and a
    // slider move can never fight over `renderer.toneMappingExposure`.
    this.pipeline.setExposureScale(s.exposure);
  }

  /**
   * Effective camera-shake multiplier.
   *
   * `prefers-reduced-motion` is a medical-ish signal, so it is a ceiling, not a
   * suggestion: a player who asks the OS for less motion never gets more than
   * {@link REDUCED_MOTION_SHAKE}, whatever the slider says. Read lazily and
   * guarded, because `matchMedia` does not exist in the head-less tests.
   */
  /** Arm/disarm the frame-budget overlay (F1). */
  setPerfVisible(visible: boolean): void {
    if (visible === this.perfVisible) return;
    this.perfVisible = visible;
    this.perf.reset();
    this.onPerfToggle?.(visible);
  }

  private shakeScale(s: SettingsData = this.settings): number {
    const base = Math.max(0, Math.min(1.5, s.cameraShake));
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return base;
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? Math.min(base, REDUCED_MOTION_SHAKE)
        : base;
    } catch {
      return base;
    }
  }

  // ============================================================
  // INPUT
  // ============================================================
  private onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat) return;
    this.input.keys.add(e.code);
    this.input.justPressed.add(e.code);
    // Swallow the browser defaults for the keys the game actually owns.
    if (this.ownsKey(e.code)) e.preventDefault();
    // F1 is the frame-budget overlay. It works even while a modal owns the
    // keyboard, because measuring the frame you are stuck on is the point.
    if (e.code === "F1") {
      e.preventDefault();
      this.setPerfVisible(!this.perfVisible);
      return;
    }
    if (this.uiBlocking) return;

    // Escape pauses from every playable phase (infil, drop, combat, spectate),
    // in both the native and the fallback control mode.
    if (e.code === "Escape" && this.isInMatch() && !this.uiBlocking) {
      e.preventDefault();
      this.setPaused(!this.pausedByUser);
      return;
    }
    if (this.phase === "spectate") {
      // Spectating is a reading-mode: the arrows always work, and the two
      // dedicated spectate keys stay fixed so they cannot collide with a
      // rebinding the player made for movement or interact.
      if (e.code === "KeyQ" || e.code === "ArrowLeft") this.cycleSpectate(-1);
      if (e.code === "KeyE" || e.code === "ArrowRight") this.cycleSpectate(1);
      return;
    }

    // Phase 5H: the ping wheel. `X` opens it; 1–4 pick an intent, and the same
    // keys fall through to the weapon slots when the wheel is closed, so the
    // wheel never steals a bind.
    if (e.code === this.binds.ping && this.phase === "combat") {
      e.preventDefault();
      this.togglePingWheel();
      return;
    }
    // Phase 5J: the driving context. These three only exist behind the wheel,
    // so they can never shadow a bind that matters on foot.
    if (this.phase === "combat" && (this.drivenVehicle !== null || this.drivenBoat !== null)) {
      if (e.code === this.binds.swapSeat) {
        e.preventDefault();
        this.swapSeat();
        return;
      }
      if (e.code === this.binds.radio) {
        e.preventDefault();
        this.cycleRadio();
        return;
      }
    }
    if (this.pingWheelOpen) {
      const digit = ["Digit1", "Digit2", "Digit3", "Digit4"].indexOf(e.code);
      if (digit >= 0) {
        e.preventDefault();
        this.setPingKind(PING_KINDS[digit]);
        this.placePing(PING_KINDS[digit]);
        return;
      }
      if (e.code === "Escape") {
        this.closePingWheel();
        return;
      }
    }
    // The loud way into a locked building: the use key kicks the door in reach.
    if (e.code === this.binds.use && this.phase === "combat") {
      if (this.kickDoor()) e.preventDefault();
    }
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.input.keys.delete(e.code);
  };
  private onMouseDown = (e: MouseEvent) => {
    audio.ensure();
    if (this.uiBlocking) return;
    // Clicks on HUD buttons must not fire the weapon; while locked the pointer
    // has no target, so every click belongs to the game.
    if (e.target !== this.canvas && !this.controls.isLocked) return;

    if (e.button === 0) {
      this.input.lmb = true;
      this.input.justPressed.add("__lmb");
      // Re-request on click: browsers only grant pointer lock from a gesture.
      if (!this.controls.isLocked && this.isInMatch()) this.controls.request();
    }
    if (e.button === 2) {
      this.input.rmb = true;
      // Edge for toggle-to-aim (task 3.5); hold mode ignores it.
      this.input.justPressed.add("__rmb");
    }
  };
  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.input.lmb = false;
    if (e.button === 2) this.input.rmb = false;
  };
  private onWheel = (e: WheelEvent) => {
    this.input.wheel = e.deltaY;
  };
  private onCtx = (e: Event) => e.preventDefault();

  private attachInput() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("wheel", this.onWheel);
    this.canvas.addEventListener("contextmenu", this.onCtx);
  }
  private detachInput() {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("mousedown", this.onMouseDown);
    window.removeEventListener("mouseup", this.onMouseUp);
    window.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("contextmenu", this.onCtx);
  }

  setPhase(p: GamePhase) {
    this.phase = p;
    if (!this.isInMatch()) {
      this.pausedByUser = false;
      this.lastPaused = false;
    }
    this.emit({ type: "phase", phase: p });
  }

  /** True for every phase in which the simulation is running a match. */
  private isInMatch(): boolean {
    return (
      this.phase === "combat" ||
      this.phase === "drop" ||
      this.phase === "infil" ||
      this.phase === "spectate" ||
      this.phase === "dead"
    );
  }

  /**
   * Phases in which the player is actively controlling the character.
   *
   * Only here does losing native pointer lock mean "the player alt-tabbed" and
   * therefore pause the simulation. While dead, spectating or holding a modal
   * panel open, the lock is *supposed* to be released and the world must keep
   * running.
   */
  private isPlayable(): boolean {
    return this.phase === "combat" || this.phase === "drop" || this.phase === "infil";
  }

  /**
   * Whether match time is frozen.
   *
   * Two independent causes: the player paused on purpose, or native pointer
   * lock was lost (alt-tab, browser Escape) while the game normally expects it.
   * The drag fallback never holds a lock, so it only pauses explicitly.
   */
  get paused(): boolean {
    if (this.pausedByUser) return true;
    // A release we caused on purpose (inventory, map) is not an alt-tab.
    if (!this.isPlayable() || this.uiBlocking) return false;
    return this.controls.mode === "pointer" && !this.controls.isLocked && document.hasFocus();
  }

  /** Called by the UI: resume combat from the pause menu. */
  resume(): void {
    this.setPaused(false);
  }

  /** Pauses or resumes explicitly (Escape, pause menu). */
  setPaused(paused: boolean): void {
    if (this.pausedByUser === paused) {
      if (!paused) this.controls.request();
      return;
    }
    this.pausedByUser = paused;
    if (paused) {
      this.controls.release();
      audio.uiClick();
    } else {
      this.controls.request();
      audio.uiClick();
    }
    this.syncPauseState();
  }

  /**
   * Tells the engine that a modal overlay owns input, so Escape does not toggle
   * pause behind the settings screen and clicks do not fire the weapon.
   */
  setUiBlocking(blocked: boolean): void {
    this.uiBlocking = blocked;
    if (blocked) {
      this.input.lmb = false;
      this.input.rmb = false;
      this.input.lookDX = 0;
      this.input.lookDY = 0;
    }
  }

  /**
   * Opens or closes the backpack.
   *
   * The pointer is handed to the overlay (so the cursor can click rows) and the
   * simulation keeps running — exactly like a real battle royale. Because the
   * release is deliberate, `paused` stays false; closing asks for pointer lock
   * again, and the drag fallback keeps working if the browser refuses.
   */
  setInventoryOpen(open: boolean): void {
    if (this.inventoryOpen === open) return;
    this.inventoryOpen = open;
    this.setUiBlocking(open);
    if (open) {
      this.controls.release();
      this.emit({ type: "inventory", snapshot: this.inventorySnapshot() });
      audio.uiClick();
    } else {
      this.controls.request();
      audio.uiClick();
    }
  }

  /** Re-emits the backpack contents (after an action, or when it opens). */
  private emitInventory(): void {
    this.emit({ type: "inventory", snapshot: this.inventorySnapshot() });
  }

  private inventorySnapshot(): InventorySnapshot {
    const p = this.player;
    return snapshotInventory(p, {
      canHeal: !p.downed && !p.dead && p.hp < p.maxHp && (p.bandages > 0 || p.medkits > 0),
      canPlate: !p.downed && !p.dead && p.plates > 0 && p.armor < p.maxArmor,
    });
  }

  /** Emits a pause event when the derived pause state changed. */
  private syncPauseState(): void {
    const paused = this.paused;
    if (paused === this.lastPaused) return;
    this.lastPaused = paused;
    this.emit({ type: "pause", paused });
    if (paused && this.controls.mode === "pointer" && this.phase === "combat") {
      this.emit({ type: "announce", title: "PAUSED", sub: "Click to resume", tone: "info" });
    }
  }

  /** Applies a look delta (already in CSS pixels) to the input accumulator. */
  private applyLook(dx: number, dy: number): void {
    if (this.uiBlocking) return;
    const adsScale = this.player.adsAmt > 0.5 ? 0.65 : 1;
    this.input.lookDX += dx * this.settings.sensitivity * adsScale;
    this.input.lookDY += dy * this.settings.sensitivity * adsScale * (this.settings.invertY ? -1 : 1);
  }

  private onLookModeChange(mode: LookMode): void {
    if (mode === "drag" && this.isInMatch()) this.emitHud();
  }

  private onLookFallback(reason: FallbackReason): void {
    if (!this.isInMatch()) return;
    if (reason === "unsupported") {
      this.announce("FALLBACK CONTROLS", "Pointer lock unavailable — drag to look", "warn");
    } else {
      this.announce("POINTER LOCK BLOCKED", "Drag to look · LMB fire · RMB aim", "warn");
    }
  }

  // ============================================================
  // MATCH SETUP
  // ============================================================
  /**
   * Builds the hero C-130 (task 5D).
   *
   * The airframe lives in `aircraft.ts` because it is a budget decision as much
   * as an art one: merged per material, one instanced prop mesh, two escorts on
   * the high tier only. `this.plane` stays the transform the rest of the engine
   * moves around.
   */
  private buildPlane() {
    const quality = this.settings.quality === "low" ? "low" : this.settings.quality === "medium" ? "medium" : "high";
    this.aircraft?.dispose();
    this.aircraft = new Aircraft(quality);
    this.plane = this.aircraft.group;
    this.plane.visible = false;
    this.scene.add(this.plane);
  }

  /**
   * Starts a match with the kit chosen in the lobby.
   *
   * The loadout only decides what the player *starts* with: it does not touch
   * the loot tables, so rarer ground weapons remain an upgrade worth chasing.
   */
  startMatch(mode: SquadMode, options: MatchStartOptions = {}) {
    audio.ensure();
    this.mode = mode;
    this.rng = mulberry32((Date.now() % 1000000) + 7);
    this.loot.spawnAll(this.world, this.rng);
    this.vehicles.spawnAll(this.world);
    this.boats.spawnAll(this.world.boatSpawns);
    // 5J: every match starts on foot with the radio off.
    this.radioStation = 0;
    this.drivenBoat = null;
    this.chase.reset();
    // 5I: bake the cover field once per match from the world's own colliders.
    // The world does not move, so this is the only time it costs anything.
    this.cover = CoverField.bake(this.world.colliders);
    this.squadPings = [];
    this.zone.reset();
    this.zone.wall.visible = false;
    this.bots.clear();
    this.loadout = options.loadout
      ? cloneLoadouts({ loadouts: [options.loadout], activeIndex: 0 }).loadouts[0]
      : cloneLoadouts(DEFAULT_LOADOUTS).loadouts[0];
    this.playerLevel = Math.max(1, Math.round(options.level ?? 1));
    this.xpAtDeploy = Math.max(0, Math.round(options.xp ?? 0));
    this.player.reset(this.deployKit(this.loadout, this.playerLevel));
    this.grenades = [];
    this.smoke.clear();
    this.fireZones = [];
    this.grenadeKind = "frag";
    this.cookT = 0;
    this.cooking = false;
    this.flashT = 0;
    this.killStreak = 0;
    this.killStreakT = 0;
    this.grenadeArc?.hide();
    this.ledger = newLedger();
    this.cashDelta = 0;
    this.cashDeltaT = 0;
    this.stationOpen = false;
    this.maskLoop?.stop();
    this.maskLoop = null;
    this.gasScale = 1;
    this.gasExposure = 0;
    this.heartbeatT = 0;
    // The grade is a pipeline uniform, so a new match must clear it explicitly or
    // the island would start red from the previous fight.
    this.pipeline.setGasGrade(0)
    this.uavT = 0;
    this.uavPulses = 0;
    this.airstrike = null;
    this.wanted = false;
    if (this.stations) {
      this.stations.dispose();
      this.stations = new StationProps(activeSites(0));
      this.scene.add(this.stations.group);
    }
    this.cashProps?.setBundles(placeCashBundles(this.rng, 34));
    this.recentDamage = [];
    this.inventoryOpen = false;
    this.totalTeams = teamCountForMode(mode);
    // The recon contract binds to a real POI instead of a hard-coded coordinate.
    const reconPoi = pick(this.rng, POIS);
    this.reconPoi = { name: reconPoi.name, x: reconPoi.x, z: reconPoi.z };
    this.contracts = rollContracts(this.rng, this.reconPoi);
    // MOST WANTED marks the player from the first second of the match.
    this.wanted = this.contracts.some((c) => c.id === "mostWanted");
    this.contractTickAcc = 0;
    this.matchTime = 0;
    this.deathInfo = null;
    this.drivenVehicle = null;
    this.spectateTarget = null;
    this.reviveTarget = null;
    this.killId = 1;
    this.skirmishT = 10;
    this.camShake = 0;
    this.pausedByUser = false;
    this.uiBlocking = false;

    // ---- weather ----
    // `dynamic`/`random` build a seeded schedule that transitions mid-match;
    // a locked preset builds a single-segment timeline, so the player who chose
    // "RAIN" gets rain for the whole match. Both paths run the same apply code.
    const seed = Number.isFinite(options.seed)
      ? Math.trunc(options.seed as number)
      : Math.floor(this.rng() * 1_000_000);
    this.weatherTimeline = buildWeatherTimeline(normalizeWeatherSetting(this.settings.weather), seed);
    this.weatherAcc = 0;
    const opening = weatherParamsAt(this.weatherTimeline, 0);
    audio.stopAllLoops();
    this.rainLoop = null;
    this.windLoop = audio.startWind(0.45);
    this.applyWeather(opening.params, opening.sample.kind, true);

    // ---- spawn bots ----
    const squadSize = squadSizeForMode(mode);
    const teamCount = this.totalTeams;
    // player team = 0
    const names = [...BOT_NAMES].sort(() => this.rng() - 0.5);
    let ni = 0;
    for (let t = 0; t < teamCount; t++) {
      const friendly = t === 0;
      const poi = POIS[Math.floor(this.rng() * POIS.length)];
      // Squad slots held by human peers stay empty of AI: with 2 humans in a
      // DUO room there are no AI squadmates at all.
      const friendlyBots = friendly ? Math.max(0, squadSize - Math.max(1, Math.trunc(options.humans ?? 1))) : squadSize;
      for (let m = 0; m < squadSize; m++) {
        if (friendly && (m === 0 || m > friendlyBots)) continue; // player / human peer
        const diff: Difficulty = this.rng() < 0.3 ? 0 : this.rng() < 0.72 ? 1 : 2;
        const name = `${names[ni % names.length]}-${Math.floor(this.rng() * 89 + 10)}`;
        ni++;
        const ox = (this.rng() - 0.5) * 36;
        const oz = (this.rng() - 0.5) * 36;
        const b = this.bots.spawnBot(name, t, diff, friendly, poi.x + ox, poi.z + oz);
        b.destination.set(poi.x + ox, 0, poi.z + oz);
      }
    }

    // ---- plane path (task 5D: the flight is a pure function of time) ----
    const ang = this.rng() * Math.PI * 2;
    const path = flightPath(ang);
    this.insertion = createInsertion(path);
    this.insertionHornPlayed = false;
    this.dropPointX = null;
    this.dropPointZ = null;
    const dir = this.planeDir.set(Math.cos(ang), 0, Math.sin(ang));
    this.planeFrom.set(path.ax, path.alt, path.az);
    this.planeTo.set(path.bx, path.alt, path.bz);
    this.planeT = 0;
    this.plane.position.copy(this.planeFrom);
    this.plane.visible = true;
    this.plane.rotation.set(0, Math.atan2(dir.x, dir.z), 0); // +Z faces travel dir
    this.aircraft?.update(0, 1);
    this.canJump = false;

    // player starts in plane
    this.player.pos.copy(this.planeFrom);
    this.player.chute = "freefall";
    this.player.yaw = Math.atan2(-dir.x, -dir.z);
    this.player.pitch = -0.3;
    this.vm.setWeapon(this.player.weapon);
    this.setPhase("infil");
    this.planeLoop = audio.startPlaneLoop();
    this.cabinLoop = audio.startCabinDrone();
    // Ask for pointer lock inside the deploy click gesture; if the browser
    // refuses, PointerControl drops to the drag fallback on its own.
    this.controls.request();
    this.emit({ type: "contract", contracts: this.contracts });
    const humans = Math.max(1, Math.trunc(options.humans ?? 1));
    this.onlineHumans = humans;
    const disclosure = humans > 1
      ? `${humans} HUMAN OPERATORS · AI BACKFILL`
      : "ALL HOSTILES ARE AI COMBATANTS";
    this.announce("INSERTION", `${weatherLabel(this.weatherKind)} — ${mode.toUpperCase()} — ${disclosure}`, "info");
  }

  /**
   * Turns a loadout into the engine's starting kit.
   *
   * Slot 0 is the primary, slot 1 the secondary and slot 2 always holds the
   * P9 sidearm, so the player can never be left empty-handed by a bad loadout
   * or by losing both primaries mid-drop. Starting carry is deliberately thin
   * (one plate, one bandage, one frag): the world is still the supply line.
   */
  private deployKit(loadout: Loadout, level: number) {
    const instances = toWeaponInstances(loadout, level);
    return {
      weapons: [instances.primary, instances.secondary, instances.sidearm],
      slot: 0,
      reserve: startingReserve(instances),
      plates: 1,
      bandages: 1,
      medkits: 0,
      grenades: 1,
    };
  }

  /**
   * Applies one blended weather state to every system that reacts to it.
   *
   * One write path for the initial state, the dynamic transitions and a locked
   * preset: the sky uniforms, fog, hemisphere/sun light, exposure, rain
   * particles, building windows, street lamps and the rain/wind loops.
   */
  private applyWeather(params: WeatherParams, kind: WeatherKind, initial: boolean) {
    this.weatherNow = params;
    this.sky.setWeatherParams(params, WEATHERS[kind]);
    // Exposure + IBL: weather drives both, the slider rides on top of exposure.
    this.pipeline.setExposure(params.exposure);
    // The environment map follows the dominant condition: clear daylight, the
    // overcast HDRI for fog/rain, the night sky at dusk.
    // CALIBRATION (Phase 4B.0): the HDRI is bounce light, not a key light, so it
    // follows the preset's `envIntensity` (0.28–0.40) instead of running at full
    // strength; the background is dimmer still. The night preset gets a small
    // extra lift because a moonless HDRI otherwise contributes nothing.
    const skyKind = skyKindFor(kind);
    this.pipeline.setEnvironment(
      skyKind,
      params.envIntensity * (skyKind === "night" ? 1.1 : 1),
      true,
      params.bgIntensity,
    );
    this.ambient.setWeather(params);
    this.fx.setRain(params.rainLevel, this.settings.quality);
    this.world.windowMat.emissiveIntensity = params.windowGlow;
    this.world.lampMat.emissiveIntensity = params.lampGlow;

    // The rain loop is created when rain becomes audible and torn down after it
    // has faded out; the 0.08/0.02 hysteresis stops it thrashing at the edge.
    if (params.rainLevel > 0.08 && !this.rainLoop) this.rainLoop = audio.startRain();
    this.rainLoop?.setLevel?.(params.rainLevel);
    if (params.rainLevel <= 0.02 && this.rainLoop) {
      this.rainLoop.stop();
      this.rainLoop = null;
    }
    this.dropWindLoop?.setLevel?.(0.35 + 0.65 * params.rainLevel);

    const changed = kind !== this.weatherKind;
    this.weatherKind = kind;
    if (changed && !initial && this.isInMatch()) {
      this.announce("WEATHER SHIFT", weatherLabel(kind), "info");
    }
  }

  /**
   * Advances the dynamic schedule. A locked preset returns immediately — it was
   * applied once at deploy and must never drift.
   */
  private updateWeather(dt: number) {
    if (!this.weatherTimeline.dynamic) return;
    this.weatherAcc += dt;
    if (this.weatherAcc < 0.1) return;
    this.weatherAcc = 0;
    const { params, sample } = weatherParamsAt(this.weatherTimeline, this.matchTime);
    this.applyWeather(params, sample.kind, false);
  }

  // ============================================================
  // ONLINE SESSION (transport lives in game/multiplayer.ts)
  // ============================================================

  /**
   * Binds the engine to an online room.
   *
   * Called with `(selfId, peers)` on every poll and with `(null, [])` when the
   * session ends. The engine never fetches: the poller owns the network, this
   * only renders and consumes what it reports.
   */
  setOnlineSession(selfId: string | null, peers: PeerWire[]) {
    this.onlineSelfId = selfId;
    this.onlinePeers = peers;
    this.netActive = selfId !== null;
    // The local player is always team 0, so a peer on team 0 is a squadmate.
    this.peerNet.setPeers(this.netActive ? peers : [], selfId ?? "", 0);
    // The room reports the *other* humans; the local player is the +1.
    this.onlineHumans = this.netActive ? peers.length + 1 : 1;
  }

  /** Latest round-trip time from the poller (shown on the HUD). */
  setNetPing(ms: number) {
    this.netPingMs = Number.isFinite(ms) ? Math.max(0, Math.min(5000, Math.round(ms))) : 0;
  }

  /** Registers the room event sink (null tears it down). */
  setNetEventSink(sink: ((type: NetEventType, data: Record<string, unknown>) => void) | null) {
    this.netEventSink = sink;
  }

  /** Local combat state published by the poller ~8 times a second. */
  netState(): LocalStateWire | null {
    if (!this.netActive || !this.isInMatch()) return null;
    const p = this.player;
    return {
      x: p.pos.x,
      y: p.pos.y,
      z: p.pos.z,
      yaw: p.yaw,
      pitch: p.pitch,
      hp: p.hp,
      armor: p.armor,
      alive: !p.dead,
      downed: p.downed,
      crouched: p.crouched,
      chute: p.chute,
      weaponId: p.weapon?.defId ?? "p9",
      inVehicle: !!this.drivenVehicle,
      kills: p.kills,
    };
  }

  /**
   * Consumes remote combat events.
   *
   * Shots and explosions are cosmetic (positioned audio + FX). Hits are
   * authoritative for the *local* player only: a peer can damage me, and if that
   * kills me I publish a `kill` event so every client's killfeed agrees.
   */
  applyPeerEvents(events: NetEventWire[]) {
    if (!this.netActive) return;
    for (const ev of events) {
      const data = ev.data;
      const num = (key: string): number => {
        const value = data[key];
        return typeof value === "number" && Number.isFinite(value) ? value : 0;
      };
      switch (ev.type) {
        case "shot": {
          const origin = this.tmpV.set(num("x"), num("y"), num("z"));
          const dist = origin.distanceTo(this.player.pos);
          const defId = typeof data.weaponId === "string" ? data.weaponId : "";
          const cls = WEAPONS[defId]?.cls ?? "ar";
          if (dist < 340) audio.gunshot(cls, origin.clone());
          else audio.distantShot(origin.clone());
          if (dist < 220) {
            const dir = this.tmpV2.set(num("dx"), num("dy"), num("dz")).normalize();
            this.fx.muzzle(origin.clone().addScaledVector(dir, 0.7), false, false);
          }
          break;
        }
        case "hit": {
          if (data.target !== this.onlineSelfId) break;
          if (this.player.dead || this.phase !== "combat") break;
          const dmg = clamp(num("damage"), 0, 140);
          if (dmg <= 0) break;
          const headshot = data.headshot === true;
          const killer = typeof data.from === "string" && data.from.length > 0
            ? data.from.slice(0, 16).toUpperCase()
            : this.peerById(ev.from)?.callsign ?? "HUMAN OPERATOR";
          const origin = this.peerNet.positionOf(ev.from) ?? this.player.pos.clone();
          this.recordDamage(killer, dmg);
          const res = this.player.applyDamage(dmg);
          this.camShake = Math.min(this.camShake + 0.3, 0.7);
          audio.hurt();
          if (res.broke) audio.armorCrack();
          const flash: DamageEvent = {
            dirX: origin.x - this.player.pos.x,
            dirZ: origin.z - this.player.pos.z,
            amount: dmg,
          };
          this.emit({ type: "damageFlash", ev: flash });
          if (res.died) {
            const weaponId = typeof data.weaponId === "string" ? data.weaponId : "";
            const def = WEAPONS[weaponId];
            this.netEventSink?.("kill", {
              victim: this.callsign,
              killer: killer,
              weapon: typeof data.weapon === "string" ? data.weapon : def?.name ?? "UNKNOWN",
              headshot,
            });
            this.onPlayerDeath({
              killer,
              weapon: def
                ? { defId: weaponId, rarity: (data.rarity as Rarity) ?? "common", magAmmo: 0, attachments: {} }
                : null,
              headshot,
              isAi: false,
              origin,
            });
          }
          break;
        }
        case "kill": {
          const killer = typeof data.killer === "string" ? data.killer : "OPERATOR";
          const victim = typeof data.victim === "string" ? data.victim : "OPERATOR";
          const weapon = typeof data.weapon === "string" ? data.weapon : "UNKNOWN";
          const headshot = data.headshot === true;
          this.emitKillfeed(killer, victim, weapon, headshot, true);
          if (killer.toUpperCase() === this.callsign.toUpperCase()) {
            this.emit({ type: "killConfirm", victim, headshot });
          }
          break;
        }
        case "grenade": {
          const at = new THREE.Vector3(num("x"), num("y"), num("z"));
          if (at.lengthSq() === 0) break;
          this.fx.explosion(at, 8);
          audio.explosion(at);
          const d = at.distanceTo(this.player.pos);
          if (d < 40) this.camShake = Math.min(this.camShake + (1 - d / 40) * 0.7, 1);
          break;
        }
        default:
          break;
      }
    }
  }

  private peerById(id: string): PeerWire | null {
    return this.onlinePeers.find((p) => p.id === id) ?? null;
  }

  quitToMenu() {
    this.cleanupMatch();
    this.setPhase("menu");
  }

  private cleanupMatch() {
    audio.stopAllLoops();
    this.callouts = [];
    this.calloutGate.clear();
    this.windLoop = null;
    this.rainLoop = null;
    this.planeLoop = null;
    this.engineLoop = null;
    this.plane.visible = false;
    this.bots.clear();
    this.loot.clear();
    this.vehicles.clear();
    this.boats.clear();
    if (this.radioLoop) { this.radioLoop.stop(); this.radioLoop = null; }
    this.radioStation = 0;
    this.drivenBoat = null;
    this.fx.setRain(0, this.settings.quality);
    this.peerNet.setPeers([], "");
    this.zone.wall.visible = false;
    this.drivenVehicle = null;
    this.pausedByUser = false;
    this.inventoryOpen = false;
    this.uiBlocking = false;
    this.deathInfo = null;
    this.controls.release();
  }

  /**
   * Advances a count-based contract and pays out on completion.
   *
   * Rewards live here (not in `contracts.ts`) because they touch the player and
   * the audio system; the definitions and the maths stay pure.
   */
  private contractProgress(id: ContractId, amount = 1): void {
    const step = advanceContract(this.contracts, id, amount);
    const changed = step.completed.length > 0 || amount > 0;
    this.contracts = step.contracts;
    for (const c of step.completed) this.rewardContract(c);
    if (changed) this.emit({ type: "contract", contracts: this.contracts });
  }

  private rewardContract(c: ContractState): void {
    this.player.plates = Math.min(this.player.plates + 2, 5);
    // Contracts are the big payday: 900–1500, deterministic from the match rng.
    const reward = payoutFor("contract", CASH.contractMin + this.rng() * (CASH.contractMax - CASH.contractMin));
    this.addCash("contract", reward);
    audio.contractDone();
    this.announce("CONTRACT COMPLETE", `${c.name} — +${formatCash(reward)} · +2 ARMOR PLATES`, "good");
  }

  // ============================================================
  // COMBAT RESOLUTION
  // ============================================================
  private playerHooks: PlayerHooks = {
    fire: (origin, dir, w) => {
      // 5J: leaning out of a moving hull costs accuracy — a flat 15 % cone
      // penalty, applied to the shot direction before it is traced.
      if (this.player.leanOut) {
        dir.x += (this.rng() - 0.5) * 0.022;
        dir.y += (this.rng() - 0.5) * 0.022;
        dir.z += (this.rng() - 0.5) * 0.022;
        dir.normalize();
      }
      this.resolveShot(origin, dir, w, { player: true });
      this.netEventSink?.("shot", {
        weaponId: w.defId,
        x: origin.x, y: origin.y, z: origin.z,
        dx: dir.x, dy: dir.y, dz: dir.z,
      });
      const def = WEAPONS[w.defId];
      audio.gunshot(def.cls, undefined, w.attachments.muzzle === "suppressor");
      // 5I: the player's gunfire is information too — bots hear it and turn.
      this.bots.hearGunshot(
        origin.x,
        origin.z,
        w.attachments.muzzle === "suppressor" ? PERCEPTION.suppressedGunshotRadius : PERCEPTION.gunshotRadius,
      );
      this.suppressAlongRay(origin, dir, null);
      const mp = this.vm.getMuzzleWorld(this.tmpV);
      this.fx.muzzle(mp, def.cls === "sniper" || def.cls === "shotgun", true);
      // Brass out of the ejection port, to the shooter's right.
      this.fx.casing(mp, this.tmpV3.set(1, 0, 0).applyQuaternion(this.camera.quaternion));
      this.vm.kick(def.recoilV * 0.06);
      this.camShake = Math.min(this.camShake + def.recoilV * 0.05, 0.4);
    },
    throwGrenade: (origin, dir) => {
      this.spawnGrenade(origin, dir, true);
      this.netEventSink?.("grenade", {
        x: origin.x + dir.x * 2, y: origin.y + dir.y * 2, z: origin.z + dir.z * 2,
      });
    },
    reloadSound: (s) => audio.reload(s),
    equipSound: () => audio.equip(),
    // A boot ducking the ambience is what makes a footstep audible in a firefight
    // and, from the top three onward, what makes it *tense* (task 5F).
    footstep: (surf, vol) => {
      // 5K: indoors the floor is a floor, not terrain. A bunker rings, a room
      // creaks, and either way the material is picked from the zone the player
      // is standing in rather than from the ground height.
      const material = this.acousticZone === "bunker" ? "metal" : this.acousticZone === "interior" ? "wood" : surf;
      audio.footstepMaterial(material, vol);
      audio.duckAmbience(vol > 1 ? 0.45 : 0.3);
    },
    healSound: (k) => (k === "plate" ? audio.plate() : audio.heal()),
    landDamage: (dmg) => {
      const r = this.player.applyDamage(dmg);
      this.recordDamage("FALL", dmg);
      audio.hurt();
      this.camShake = 0.4;
      if (r.died) {
        this.onPlayerDeath({ killer: "THE GROUND", weapon: null, headshot: false });
      }
    },
    interactPressed: () => this.tryPickup(),
    toggleFire: () => this.tryUse(),
    // Phase 5F: the self-revive channel finished. The kit is already spent.
    selfRevived: () => {
      audio.contractDone();
      audio.stinger("victory");
      this.announce("BACK UP", "Self-revive complete — move", "good");
      this.camShake = Math.min(0.6, this.camShake + 0.2);
    },
    // Phase 5B: a heavy landing throws dust, a slide scrapes, a mantle grabs.
    landDust: (x, y, z, strength) => {
      this.fx.dustKick(this.tmpV.set(x, y + 0.05, z));
      this.camShake = Math.min(1, this.camShake + strength * 0.18);
    },
    slideSound: () => audio.footstep("hard", 1.25),
    mantleSound: () => audio.footstep("hard", 0.85),
    // Four beats over 2.6 s: the magazine tap, the charging-handle check, the
    // optic wipe and the safety click.
    inspectBeat: (beat) => {
      if (beat === 0) audio.equip();
      else audio.reload(beat === 1 ? 0 : beat === 2 ? 1 : 2);
    },
  };

  private botHooks: BotHooks = {
    resolveShot: (bot, dir) => {
      const origin = bot.eyePos;
      this.resolveShot(origin, dir, bot.weapon, { bot });
      const def = WEAPONS[bot.weapon.defId];
      // 5I: gunfire carries. Suppressed weapons only reach 60 m, which is the
      // whole point of putting a suppressor on.
      const suppressed = bot.weapon.attachments.muzzle === "suppressor";
      this.bots.hearGunshot(
        origin.x,
        origin.z,
        suppressed ? PERCEPTION.suppressedGunshotRadius : PERCEPTION.gunshotRadius,
      );
      this.suppressAlongRay(origin, dir, bot);
      const dist = bot.pos.distanceTo(this.player.pos);
      if (dist < 320) {
        audio.gunshot(def.cls, bot.pos, bot.weapon.attachments.muzzle === "suppressor");
        if (dist < 90) this.callout("gunfire", this.bearingTo(bot.pos.x, bot.pos.z), 2.5);
      } else {
        audio.distantShot(bot.pos);
      }
      if (dist < 200) {
        const mp = this.tmpV.copy(origin).addScaledVector(dir, 0.8);
        this.fx.muzzle(mp, false, false);
      }
    },
    footstep: (pos) => audio.botFootstep(pos),
    /**
     * 5I: an AI frag.
     *
     * The tactic layer has already proved the throw is blast-safe, so this only
     * has to make it look like a throw: a 30° lob from chest height with the
     * engine's own grenade physics, fuse and blast (5C). Nothing is fabricated
     * for the AI — bots and players share `spawnGrenade`.
     */
    throwGrenade: (bot, target) => {
      const from = this.tmpV.set(bot.pos.x, bot.pos.y + 1.5, bot.pos.z);
      const dx = target.x - from.x;
      const dz = target.z - from.z;
      const flat = Math.hypot(dx, dz) || 1;
      const dir = this.tmpV2.set(dx / flat, 0.55, dz / flat).normalize();
      this.spawnGrenade(from, dir, false, "frag", 0.4);
      audio.pinPull();
    },
  };

  private resolveShot(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    w: WeaponInstance,
    shooter: { player?: boolean; bot?: Bot }
  ) {
    const def = WEAPONS[w.defId];
    const pellets = def.pellets;
    for (let p = 0; p < pellets; p++) {
      const d = dir.clone();
      if (pellets > 1) {
        // Seeded: a bot's aim error is part of the simulated match, not the
        // rendering of it.
        d.x += (this.rng() - 0.5) * 0.09;
        d.y += (this.rng() - 0.5) * 0.09;
        d.z += (this.rng() - 0.5) * 0.09;
        d.normalize();
      }
      this.traceBullet(origin, d, w, shooter);
    }
  }

  private traceBullet(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    w: WeaponInstance,
    shooter: { player?: boolean; bot?: Bot }
  ) {
    const def = WEAPONS[w.defId];
    const maxT = 600;
    // Accuracy is per projectile, so shotgun pellets count individually and the
    // resulting ratio can never exceed 100 %.
    if (shooter.player) this.stats.shotsFired += 1;
    // world hit
    const wHit = this.world.raycast(origin, dir, maxT);
    let bestT = wHit.t;
    let hitKind: "world" | "bot" | "player" | "vehicle" | "explosive" | "peer" = "world";
    let hitPeer: { id: string; x: number; y: number; z: number } | null = null;
    let hitBot: Bot | null = null;
    let hitVehicle: Vehicle | null = null;
    let headshot = false;
    let explosive: { hp: number; dead: boolean; pos: THREE.Vector3; aabb: { min: THREE.Vector3; max: THREE.Vector3 } } | null = null;

    // bots — candidates come from the broadphase (radius = the remaining ray
    // length), so a shot across the map still only tests the bots it could hit.
    const botCandidates = this.bots.nearby(origin.x, origin.z, Math.min(bestT, maxT), this.botQueryScratch);
    for (const b of botCandidates) {
      if (!b.alive || (shooter.bot && b === shooter.bot)) continue;
      if (shooter.bot && b.team === shooter.bot.team) continue;
      if (b.downed) continue;
      const dist = origin.distanceToSquared(b.pos);
      if (dist > bestT * bestT) continue;
      // head sphere
      const head = this.tmpV.set(b.pos.x, b.pos.y + 1.52, b.pos.z);
      const th = raySphere(origin, dir, head, 0.24, bestT);
      if (th < bestT) {
        bestT = th; hitBot = b; headshot = true; hitKind = "bot";
        continue;
      }
      const chest = this.tmpV.set(b.pos.x, b.pos.y + 1.05, b.pos.z);
      const tc = raySphere(origin, dir, chest, 0.42, bestT);
      if (tc < bestT) {
        bestT = tc; hitBot = b; headshot = false; hitKind = "bot";
        continue;
      }
      const legs = this.tmpV.set(b.pos.x, b.pos.y + 0.4, b.pos.z);
      const tl = raySphere(origin, dir, legs, 0.36, bestT);
      if (tl < bestT) {
        bestT = tl; hitBot = b; headshot = false; hitKind = "bot";
      }
    }
    // remote human peers: the local player can shoot them. Damage is resolved
    // by the victim's client (we only publish the hit), which is what keeps two
    // browsers from applying the same bullet twice.
    if (shooter.player && this.netActive) {
      for (const c of this.peerNet.colliders()) {
        const ph = this.tmpV.set(c.x, c.y + 1.62, c.z);
        const th = raySphere(origin, dir, ph, 0.22, bestT);
        if (th < bestT) {
          bestT = th; hitPeer = c; headshot = true; hitBot = null; hitKind = "peer";
          continue;
        }
        const pc = this.tmpV.set(c.x, c.y + 1.05, c.z);
        const tc = raySphere(origin, dir, pc, 0.42, bestT);
        if (tc < bestT) {
          bestT = tc; hitPeer = c; headshot = false; hitBot = null; hitKind = "peer";
        }
      }
    }
    // player (only bots can hit player)
    if (shooter.bot && !this.player.dead && !this.player.downed && this.phase === "combat") {
      const pp = this.player.pos;
      if (this.drivenVehicle) {
        // shots at vehicle instead (bigger target)
      } else {
        const head = this.tmpV.set(pp.x, pp.y + this.player.eyeH - 0.04, pp.z);
        const th = raySphere(origin, dir, head, 0.2, bestT);
        if (th < bestT) { bestT = th; hitKind = "player"; headshot = true; hitBot = null; }
        const chest = this.tmpV.set(pp.x, pp.y + 1.0, pp.z);
        const tc = raySphere(origin, dir, chest, 0.4, bestT);
        if (tc < bestT) { bestT = tc; hitKind = "player"; headshot = false; hitBot = null; }
        const legs = this.tmpV.set(pp.x, pp.y + 0.35, pp.z);
        const tl = raySphere(origin, dir, legs, 0.34, bestT);
        if (tl < bestT) { bestT = tl; hitKind = "player"; headshot = false; hitBot = null; }
      }
    }
    // vehicles
    for (const v of this.vehicles.vehicles) {
      if (v.dead) continue;
      const box = { min: new THREE.Vector3(), max: new THREE.Vector3() };
      v.aabb(box);
      const tv = rayAABB(origin, dir, box, bestT);
      if (tv < bestT) {
        bestT = tv; hitVehicle = v; hitKind = "vehicle"; hitBot = null;
        if (hitKind as string === "player") headshot = false;
      }
    }
    // explosive barrels/tanks
    for (const ex of this.world.explosives) {
      if (ex.dead) continue;
      const te = rayAABB(origin, dir, ex.aabb, bestT);
      if (te < bestT) {
        bestT = te; explosive = ex; hitKind = "explosive"; hitBot = null; hitVehicle = null;
      }
    }

    const hitPoint = this.tmpV2.copy(origin).addScaledVector(dir, bestT === Infinity ? maxT : bestT);

    // tracer
    const muzzle = shooter.player ? this.vm.getMuzzleWorld(this.tmpV) : origin;
    if (shooter.player || (shooter.bot && shooter.bot.pos.distanceTo(this.player.pos) < 260)) {
      if (w.attachments.muzzle !== "suppressor")
        this.fx.fireTracer(muzzle.clone(), hitPoint.clone(), def.bulletSpeed);
    }

    if (bestT === Infinity) return;

    // ---- near-miss cracks (task 5C) ----
    // A bot's round that passes within 4 m of the player's head gets a whip of
    // noise and a HUD tick. This is the only place it fires, once per bullet, so
    // a shotgun cannot spam it.
    if (shooter.bot && !this.player.dead && hitKind !== "player") {
      const eye = this.player.eyePos;
      const miss = distanceToRay(eye, origin, dir);
      if (isNearMiss(miss, eye.distanceTo(origin))) {
        const bearing = Math.atan2(origin.x - eye.x, origin.z - eye.z);
        const pan = nearMissPan(bearing, this.player.yaw);
        audio.whizBy(pan);
        // 5K: inside 4 m the round also *cracks* — a transient the mix uses to
        // tell "somebody is shooting near you" from "somebody is shooting".
        audio.crack(miss, pan);
        if (miss <= 4 && this.time - this.lastCrackCallout > 6) {
          this.lastCrackCallout = this.time;
          this.callout("crack", `${miss.toFixed(1)} m past your head`);
        }
        this.emit({ type: "nearMiss", angle: bearing });
      }
    }

    // damage falloff
    const dist = bestT;
    const dmgMult = rarityDmgMult(w.rarity, def) *
      lerp(1, def.minDmgMult, clamp((dist - def.range[0]) / (def.range[1] - def.range[0]), 0, 1));
    let dmg = def.damage * dmgMult;
    if (headshot) dmg *= def.headMult;

    switch (hitKind) {
      case "world": {
        // Surface-matched: structures kick concrete dust and take a hole, bare
        // terrain sprays dirt. The decal faces the shooter because a ray test
        // only knows the incoming direction.
        const structural = wHit.aabb !== undefined;
        this.fx.impactOn(hitPoint, structural ? "concrete" : "dirt", this.tmpV3.copy(dir).negate());
        break;
      }
      case "explosive": {
        this.fx.impactOn(hitPoint, "metal", this.tmpV3.copy(dir).negate());
        explosive!.hp -= dmg;
        if (explosive!.hp <= 0) this.detonateBarrel(explosive!, shooter);
        break;
      }
      case "vehicle": {
        // 5J: damage goes through the hull's own stage/fuse machine. Reaching
        // zero does not explode it here — it arms the 0.9 s fuse, and
        // `updateVehicleEvents` detonates it when the warning runs out.
        this.fx.impactOn(hitPoint, "metal", this.tmpV3.copy(dir).negate());
        hitVehicle!.damage(dmg);
        break;
      }
      case "bot": {
        const b = hitBot!;
        // Plate hits spark blue/amber; soft hits spray blood mist.
        if (b.armor > 0) this.fx.impactOn(hitPoint, "armor");
        else this.fx.blood(hitPoint);
        const res = b.takeDamage(dmg);
        if (shooter.player) {
          this.stats.shotsHit += 1;
          this.player.damageDealt += Math.round(dmg);
          this.emit({ type: "shotHit", headshot, killed: res.died });
          audio.hitmarker(headshot, res.died);
        }
        if (res.died) {
          if (shooter.player && headshot) this.stats.headshots += 1;
          this.onBotKilled(b, shooter, headshot);
        }
        else if (shooter.player) {
          // getting shot alerts bot
          b.lastSeenPos.copy(this.player.pos);
          b.lastSeenT = this.time;
          if (!b.target && b.state !== "drop") {
            b.target = { pos: this.player.pos.clone(), vel: this.player.vel.clone(), isPlayer: true, dist: b.pos.distanceTo(this.player.pos) };
            if (b.state !== "engage" && this.rng() < 0.6) b.state = "engage";
          }
        } else if (shooter.bot) {
          b.lastSeenPos.copy(shooter.bot.pos);
          b.lastSeenT = this.time;
          if (!b.target) {
            b.target = { pos: shooter.bot.pos.clone(), vel: shooter.bot.vel.clone(), isPlayer: false, bot: shooter.bot, dist: b.pos.distanceTo(shooter.bot.pos) };
            if (b.state !== "engage") b.state = "engage";
          }
        }
        break;
      }
      case "peer": {
        this.fx.blood(hitPoint);
        if (shooter.player && hitPeer) {
          this.stats.shotsHit += 1;
          this.player.damageDealt += Math.round(dmg);
          this.emit({ type: "shotHit", headshot, killed: false });
          this.emit({
            type: "damageNumber",
            amount: Math.round(dmg),
            headshot,
            x: hitPoint.x, y: hitPoint.y + 0.25, z: hitPoint.z,
          });
          audio.hitmarker(headshot, false);
          if (headshot) audio.headshotChime();
          // Publish the hit; the victim's client applies it and reports the
          // kill back if it dies, so kill credit lands in every killfeed.
          this.netEventSink?.("hit", {
            target: hitPeer.id,
            damage: Math.round(dmg),
            headshot,
            weapon: def.name,
            weaponId: w.defId,
            rarity: w.rarity,
            from: this.callsign,
          });
        }
        break;
      }
      case "player": {
        this.fx.blood(hitPoint);
        const pdmg = dmg * (shooter.bot ? shooter.bot.skill.dmgMult : 1);
        this.recordDamage(shooter.bot?.name ?? "HOSTILE", pdmg);
        const res = this.player.applyDamage(pdmg);
        this.camShake = Math.min(this.camShake + 0.25, 0.6);
        audio.hurt();
        if (res.broke) audio.armorCrack();
        const ev: DamageEvent = {
          dirX: origin.x - this.player.pos.x,
          dirZ: origin.z - this.player.pos.z,
          amount: pdmg,
        };
        this.emit({ type: "damageFlash", ev });
        if (res.died) {
          this.onPlayerDeath({
            killer: shooter.bot?.name ?? "HOSTILE",
            weapon: w,
            headshot,
            isAi: true,
            origin: shooter.bot ? shooter.bot.pos.clone() : origin.clone(),
          });
        }
        break;
      }
    }
  }

  private detonateBarrel(ex: { hp: number; dead: boolean; pos: THREE.Vector3; aabb: { min: THREE.Vector3; max: THREE.Vector3 } }, shooter: { player?: boolean; bot?: Bot }) {
    ex.dead = true;
    ex.aabb.min.y = -9999;
    ex.aabb.max.y = -9998;
    // hide mesh if standalone
    const exp = this.world.explosives.find((e) => e === ex);
    if (exp?.mesh) exp.mesh.visible = false;
    this.explosionAt(ex.pos, 9, shooter);
  }

  private explodeVehicle(v: Vehicle, shooter: { player?: boolean; bot?: Bot }) {
    // The hull is already dead (the fuse ran out); this is the blast itself.
    const p = v.pos.clone();
    p.y += 1;
    this.explosionAt(p, 10, shooter);
    if (this.drivenVehicle === v) {
      const res = this.player.applyDamage(120);
      this.recordDamage("VEHICLE EXPLOSION", 120);
      if (res.died) {
        this.onPlayerDeath({ killer: "YOUR VEHICLE", weapon: null, headshot: false });
      }
    }
  }

  private explosionAt(
    pos: THREE.Vector3,
    radius: number,
    shooter: { player?: boolean; bot?: Bot },
    damageOf?: (distance: number) => number,
  ) {
    this.fx.explosion(pos, radius);
    audio.explosion(pos);
    if (pos.distanceTo(this.player.pos) < 140) this.callout("explosion", this.bearingTo(pos.x, pos.z), 1);
    const d2p = pos.distanceTo(this.player.pos);
    if (d2p < 40) this.camShake = Math.min(this.camShake + (1 - d2p / 40) * 0.8, 1);
    // damage bots (broadphase: only the ones inside the blast radius)
    for (const b of this.bots.nearbyAlive(pos.x, pos.z, radius, this.botQueryScratch)) {
      const d = b.pos.distanceTo(pos);
      if (d < radius && this.losClear(pos, this.tmpV.set(b.pos.x, b.pos.y + 1, b.pos.z))) {
        const dmg = damageOf ? damageOf(d) : lerp(160, 20, d / radius);
        const res = b.takeDamage(dmg);
        if (res.died) this.onBotKilled(b, shooter, false);
      }
    }
    // damage player
    if (d2p < radius && this.losClear(pos, this.player.eyePos)) {
      const dmg = damageOf ? damageOf(d2p) : lerp(150, 15, d2p / radius);
      this.recordDamage(shooter.bot?.name ?? (shooter.player ? "OWN EXPLOSIVE" : "EXPLOSION"), dmg);
      const res = this.player.applyDamage(dmg);
      audio.hurt();
      if (res.died) {
        this.onPlayerDeath({
          killer: shooter.bot?.name ?? (shooter.player ? "OWN EXPLOSIVE" : "EXPLOSION"),
          weapon: null,
          headshot: false,
          isAi: !!shooter.bot,
          origin: pos.clone(),
        });
      }
    }
    // chain vehicles: the damage arms each hull's own fuse
    for (const v of this.vehicles.vehicles) {
      if (v.dead) continue;
      if (v.pos.distanceTo(pos) < radius) v.damage(140);
    }
    for (const boat of this.boats.boats) {
      if (boat.dead) continue;
      if (boat.pos.distanceTo(pos) < radius) boat.damage(140);
    }
    for (const ex of this.world.explosives) {
      if (ex.dead) continue;
      if (ex.pos.distanceTo(pos) < radius) {
        ex.hp = 0;
        this.detonateBarrel(ex, shooter);
      }
    }
  }

  /**
   * Throws a grenade of `kind`.
   *
   * `fuseSpent` is how much of the fuse the cook already burned, so a cooked
   * frag airbursts exactly where the player planned instead of rolling to a stop
   * first. One mesh geometry per throw is deliberate: the grenade is a physics
   * body with a fuse, not a pooled effect, and it lives for seconds.
   */
  private spawnGrenade(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    byPlayer: boolean,
    kind: GrenadeKind = this.grenadeKind,
    fuseSpent = 0,
  ) {
    const spec = GRENADES[kind];
    const color = kind === "smoke" ? 0x8d959a : kind === "flash" ? 0xc9c3a4 : kind === "incendiary" ? 0x5a2a1a : 0x2c3a28;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 6),
      new THREE.MeshStandardMaterial({ color, roughness: 0.5, emissive: kind === "flash" ? 0x201a08 : 0x000000 })
    );
    mesh.position.copy(origin);
    this.scene.add(mesh);
    const vel = throwVelocity(dir.x, dir.y, dir.z, kind);
    this.grenades.push({
      kind,
      pos: origin.clone(),
      vel: new THREE.Vector3(vel.x, vel.y, vel.z),
      timer: Math.max(0.1, spec.fuse - Math.max(0, fuseSpent)),
      mesh,
      byPlayer,
      spent: false,
    });
  }

  /**
   * Cooking, cycling and the throw itself.
   *
   * The player's `grenade` binding is *held* to cook and released to throw: a tap
   * throws immediately with a full fuse, a long hold airbursts — and holding past
   * the safe window detonates in hand, which is the risk that makes cooking a
   * decision rather than a free upgrade.
   */
  private updateThrowables(dt: number) {
    const p = this.player;
    const canThrow =
      this.phase === "combat" && !p.dead && !p.downed && !p.inVehicle && p.chute === "off" &&
      !this.uiBlocking;
    if (!canThrow) {
      this.cookT = 0;
      this.cooking = false;
      this.grenadeArc?.hide();
      return;
    }

    if (pressed(this.input.justPressed, this.binds, "grenadeCycle")) {
      this.grenadeKind = nextGrenade(this.grenadeKind);
      this.cookT = 0;
      this.cooking = false;
      audio.equip();
      this.announce(GRENADES[this.grenadeKind].label, GRENADES[this.grenadeKind].blurb, "info");
    }

    const holding = held(this.input.keys, this.binds, "grenade") && p.grenades > 0;
    if (holding) {
      if (!this.cooking) {
        this.cooking = true;
        this.cookT = 0;
        audio.pinPull();
      }
      const before = cookState(this.grenadeKind, this.cookT);
      this.cookT += dt;
      const after = cookState(this.grenadeKind, this.cookT);
      // One click per quarter second, speeding up as the fuse burns down.
      if (Math.floor(after.progress * 8) !== Math.floor(before.progress * 8)) {
        audio.cookTick(after.urgent ? 1 : after.progress);
      }
      if (after.detonatesInHand || after.remaining <= 0) {
        // Cooked too long: it goes off where the player is standing.
        this.cooking = false;
        this.cookT = 0;
        p.grenades = Math.max(0, p.grenades - 1);
        const at = p.eyePos;
        this.grenades.push({
          kind: this.grenadeKind,
          pos: at.clone(),
          vel: new THREE.Vector3(0, -1, 0),
          timer: 0,
          mesh: new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 5), new THREE.MeshStandardMaterial({ color: 0x2c3a28 })),
          byPlayer: true,
          spent: false,
        });
        const g = this.grenades[this.grenades.length - 1];
        this.scene.add(g.mesh);
        g.mesh.position.copy(at);
      }
    } else if (this.cooking) {
      // Released: throw it with whatever fuse is left.
      this.cooking = false;
      const spent = this.cookT;
      this.cookT = 0;
      if (p.grenades > 0) {
        p.grenades -= 1;
        const dir = this.tmpV.set(0, 0, -1)
          .applyEuler(this.tmpEuler.set(p.pitch, p.yaw, 0, "YXZ"));
        this.spawnGrenade(p.eyePos, dir, true, this.grenadeKind, spent);
        this.netEventSink?.("grenade", {
          x: p.eyePos.x + dir.x * 2,
          y: p.eyePos.y + dir.y * 2,
          z: p.eyePos.z + dir.z * 2,
          kind: this.grenadeKind,
        });
      }
    }

    // ---- predicted arc ----
    if (this.cooking || (this.grenadeArc?.isVisible ?? false)) {
      if (this.cooking && p.grenades > 0) {
        const dir = this.tmpV.set(0, 0, -1).applyEuler(this.tmpEuler.set(p.pitch, p.yaw, 0, "YXZ"));
        const vel = throwVelocity(dir.x, dir.y, dir.z, this.grenadeKind);
        const eye = p.eyePos;
        const groundY = this.world.groundHeight(eye.x, eye.z, eye.y, 0.5);
        const solve = solveThrowArc(eye, vel, groundY, { steps: 60, dt: 0.05 });
        this.grenadeArc?.update(solve.points, solve.landing, ARC_COLORS[this.grenadeKind] ?? 0xffd27a);
      } else {
        this.grenadeArc?.hide();
      }
    }
  }

  /** Counts a player kill and emits the banner when it chains (see `feedback.ts`). */
  private registerKillStreak() {
    const next = chainOnKill({ count: this.killStreak, timeLeft: this.killStreakT });
    this.killStreak = next.count;
    this.killStreakT = next.timeLeft;
    if (this.killStreak >= 2) this.emit({ type: "multiKill", count: this.killStreak });
  }

  /**
   * Advances every live grenade, the smoke field and the fire zones.
   *
   * Each type resolves through `grenades.ts`, so the damage curve the throw
   * preview implies is the curve the detonation uses.
   */
  private updateGrenades(dt: number) {
    // ---- smoke lifetime ----
    this.smoke.update(dt);
    this.smokePuffAcc += dt;
    if (this.smokePuffAcc >= 0.22) {
      this.smokePuffAcc = 0;
      for (const v of this.smoke.volumes) {
        if (!v.alive || v.density <= 0.02) continue;
        this.fx.smokeCloud(this.tmpV.set(v.x, v.y, v.z), v.radius, v.density);
      }
    }

    // ---- fire zones ----
    for (let i = this.fireZones.length - 1; i >= 0; i -= 1) {
      const f = this.fireZones[i];
      f.remaining -= dt;
      f.tick += dt;
      if (f.tick >= FIRE.tick) {
        f.tick = 0;
        for (const b of this.bots.bots) {
          if (!b.alive || b.downed) continue;
          const d = Math.hypot(b.pos.x - f.x, b.pos.z - f.z);
          const dmg = fireDamage(d, FIRE.tick);
          if (dmg <= 0) continue;
          const res = b.takeDamage(dmg);
          if (res.died) this.onBotKilled(b, { player: false }, false);
        }
        const d2p = Math.hypot(this.player.pos.x - f.x, this.player.pos.z - f.z);
        const pd = fireDamage(d2p, FIRE.tick);
        if (pd > 0 && !this.player.dead) {
          this.recordDamage("FIRE", pd);
          const res = this.player.applyDamage(pd);
          if (res.died) this.onPlayerDeath({ killer: "FIRE", weapon: null, headshot: false });
        }
      }
      if (f.remaining <= 0) this.fireZones.splice(i, 1);
    }

    // ---- flash + streak recovery ----
    if (this.flashT > 0) this.flashT = Math.max(0, this.flashT - dt);
    const chain = chainTick({ count: this.killStreak, timeLeft: this.killStreakT }, dt);
    if (chain !== null) {
      this.killStreak = chain.count;
      this.killStreakT = chain.timeLeft;
    }

    // ---- grenades ----
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.timer -= dt;
      g.vel.y -= 18 * dt;
      g.pos.addScaledVector(g.vel, dt);
      const ground = this.world.groundHeight(g.pos.x, g.pos.z, g.pos.y + 0.5, 0.5);
      if (g.pos.y < ground + 0.09) {
        g.pos.y = ground + 0.09;
        if (g.vel.y < 0) g.vel.y *= -0.35;
        g.vel.x *= 0.7;
        g.vel.z *= 0.7;
      }
      g.mesh.position.copy(g.pos);
      if (g.timer <= 0) {
        this.scene.remove(g.mesh);
        g.mesh.geometry.dispose();
        (g.mesh.material as THREE.Material).dispose();
        this.grenades.splice(i, 1);
        this.detonateGrenade(g);
      }
    }
  }

  /** Applies one grenade's effect at its resting place. */
  private detonateGrenade(g: Grenade) {
    const spec = GRENADES[g.kind];
    const at = g.pos.clone();
    switch (g.kind) {
      case "frag": {
        this.fx.explosion(at, spec.radius);
        audio.explosion(at);
        this.explosionAt(at, spec.radius, g.byPlayer ? { player: true } : {}, (d) => blastDamage("frag", d));
        break;
      }
      case "smoke": {
        const v = this.smoke.spawn(at.x, at.y + 0.8, at.z, spec.radius);
        audio.smokeHiss();
        if (v) this.fx.smokeCloud(this.tmpV.set(v.x, v.y, v.z), v.radius, 1);
        break;
      }
      case "flash": {
        this.fx.flashPop(at);
        audio.explosion(at);
        this.applyFlash(at, g);
        break;
      }
      case "incendiary": {
        this.fireZones.push({ x: at.x, y: at.y, z: at.z, radius: FIRE.radius, remaining: spec.duration, tick: 0 });
        this.fx.explosion(at, 3);
        audio.explosion(at);
        break;
      }
    }
  }

  /** Flashbang: blinds bots and the player by distance and facing. */
  private applyFlash(at: THREE.Vector3, g: Grenade) {
    const spec = GRENADES.flash;
    for (const b of this.bots.bots) {
      if (!b.alive || b.downed) continue;
      const d = b.pos.distanceTo(at);
      if (d > spec.radius) continue;
      const toFlash = Math.atan2(at.x - b.pos.x, at.z - b.pos.z);
      const facing = Math.atan2(Math.sin(b.yaw), Math.cos(b.yaw));
      let delta = Math.abs(((toFlash - facing + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      delta = Math.max(0, delta);
      const blind = flashBlind(d, (delta * 180) / Math.PI, !this.losClear(at, b.eyePos));
      if (blind > 0.3) {
        b.blinded = Math.max(b.blinded, blind);
        b.target = null;
        b.state = "blind";
      }
    }
    if (this.player.dead || this.drivenVehicle) return;
    const d = this.player.pos.distanceTo(at);
    if (d > spec.radius) return;
    const eye = this.player.eyePos;
    const toFlash = Math.atan2(at.x - eye.x, at.z - eye.z);
    let delta = Math.abs(((toFlash - this.player.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    delta = Math.max(0, delta);
    const blind = flashBlind(d, (delta * 180) / Math.PI, !this.losClear(at, eye));
    if (blind <= 0.15) return;
    this.flashT = Math.max(this.flashT, blind);
    this.emit({ type: "flash", seconds: blind, angle: toFlash });
    audio.flashRing(blind);
    if (g.byPlayer) this.announce("FLASHED", "Your own flash caught you", "warn");
  }

  // ============================================================
  // KILLS / DEATH
  // ============================================================
  private onBotKilled(b: Bot, killer: { player?: boolean; bot?: Bot }, headshot: boolean) {
    if (killer.player) {
      this.registerKillStreak();
      // Cash for the kill, paid through the ledger so the HUD cannot drift.
      this.addCash("kill");
      audio.ledgerTick(1);
    }
    // squad members get downed instead of dying (once per match)
    if (!b.downed && !b.everDowned) {
      const mates = this.bots.bots.filter(
        (x) => x.alive && !x.downed && x.team === b.team && x !== b
      );
      if (mates.length > 0) {
        b.everDowned = true;
        b.downed = true;
        b.hp = 20;
        b.bleedout = 26;
        b.state = "downed";
        b.target = null;
        if (killer.player) {
          this.emit({ type: "shotHit", headshot, killed: false });
          this.announce("HOSTILE DOWN", "Finish them before the squad revives", "info");
        }
        if (b.friendly) {
          this.announce("SQUADMATE DOWN", `${b.name} needs a revive [F]`, "warn");
          this.callout("down", b.name);
        }
        return;
      }
    }
    b.alive = false;
    b.downed = false;
    b.state = "dead";
    b.deathProcessed = true;
    // The rig collapses itself: `BotManager.update` keeps ticking the animation
    // for corpses, so the elimination fall plays out over the next half second
    // instead of snapping the body flat on the kill frame.
    b.parts.chute.visible = false;
    const killerName = killer.player ? this.callsign : killer.bot?.name ?? "ZONE";
    const weaponName = killer.player
      ? (this.player.weaponDef?.name ?? "WEAPON")
      : WEAPONS[killer.bot?.weapon.defId ?? "m4"].name;
    this.emitKillfeed(killerName, b.name, weaponName, headshot);
    if (killer.player) {
      this.player.kills++;
      this.contractProgress("bounty");
      this.emit({ type: "killConfirm", victim: b.name, headshot });
    } else if (killer.bot) {
      killer.bot.kills++;
    }
    this.dropBotLoot(b);
    if (b.friendly) this.announce("SQUADMATE K.I.A.", b.name, "warn");
    this.checkMatchEnd();
  }

  private dropBotLoot(b: Bot) {
    if (this.rng() < 0.85) {
      this.loot.drop(
        { kind: "weapon", weapon: { ...b.weapon, magAmmo: b.magAmmo } },
        b.pos.x + (this.rng() - 0.5), terrainHeight(b.pos.x, b.pos.z) + 0.1, b.pos.z + (this.rng() - 0.5)
      );
      if (this.rng() < 0.6)
        this.loot.drop({ kind: "plate" }, b.pos.x + (this.rng() - 0.5) * 2, terrainHeight(b.pos.x, b.pos.z) + 0.1, b.pos.z + (this.rng() - 0.5) * 2);
    }
  }

  /**
   * One killfeed line. `human` marks a line where one side is a real operator,
   * so the HUD can print a HUMAN tag instead of the AI icon — bots are never
   * presented as people.
   */
  private emitKillfeed(killer: string, victim: string, weapon: string, headshot: boolean, human = false) {
    const entry: KillEntry = {
      id: this.killId++, killer, victim, weapon, headshot, human, t: this.time,
    };
    this.emit({ type: "killfeed", entry });
  }

  /** Appends one hit to the K.I.A. damage recap (rules live in deathRecap.ts). */
  private recordDamage(source: string, amount: number): void {
    recordRecap(this.recentDamage, source, amount, this.time);
  }

  /** Squadmates still on their feet — the spectate roster. */
  private aliveSquadmates(): Bot[] {
    return this.bots.bots.filter((b) => b.friendly && b.alive && !b.downed);
  }

  /**
   * Builds the structured death payload for the K.I.A. card.
   *
   * Environmental deaths have no shooter, so `distance` is 0 and the weapon
   * reads as an em dash rather than a fabricated gun.
   */
  private buildDeathInfo(cause: DeathCause): DeathInfo {
    const def = cause.weapon ? WEAPONS[cause.weapon.defId] : null;
    const mates = this.aliveSquadmates();
    return {
      killer: cause.killer,
      killerIsAi: cause.isAi ?? false,
      weapon: def ? def.name : "—",
      weaponRarity: cause.weapon?.rarity ?? "common",
      distance: eliminationDistance(cause.origin ?? null, this.player.pos),
      headshot: cause.headshot,
      recap: recapEntries(this.recentDamage),
      squadmatesAlive: mates.length,
      canSpectate: mates.length > 0,
    };
  }

  private onPlayerDeath(cause: DeathCause) {
    if (this.player.dead) return;
    const mates = this.aliveSquadmates();
    if (!this.player.downed && mates.length > 0 && this.mode !== "solo") {
      // go down
      this.player.downed = true;
      this.player.bleedout = SELF_REVIVE.bleedoutSeconds;
      this.player.hp = 20;
      // A downed operator is not wearing a mask: stop the breathing loop rather
      // than leaving it playing under the death card.
      this.player.stopSelfRevive();
      this.maskLoop?.stop();
      this.maskLoop = null;
      this.announce("YOU ARE DOWN", "A squadmate is coming — stay alive", "warn");
      audio.stinger("defeat");
      return;
    }
    this.killPlayer(cause);
  }

  /**
   * Final death: sets the `died` flag the API stores, releases the controls and
   * hands over to the K.I.A. card.
   *
   * The card owns the match for a moment (`phase === "dead"`): the world keeps
   * simulating around it so the squad can still win, and `dismissDeath` then
   * either starts spectating or ends the match. Every path that used to write
   * `player.dead = true` by hand funnels through here, so `died` can never
   * disagree with `player.dead`.
   */
  private killPlayer(cause: DeathCause): void {
    if (this.player.dead) return;
    this.player.dead = true;
    this.player.downed = false;
    this.stats.died = true;
    // Death ends the chain: a killstreak that survives dying is a scoreboard
    // exploit, not a skill read-out.
    this.killStreak = 0;
    this.killStreakT = 0;
    this.cooking = false;
    this.cookT = 0;
    this.grenadeArc?.hide();
    const info = this.buildDeathInfo(cause);
    this.deathInfo = info;
    audio.stinger("defeat");
    this.emitKillfeed(cause.killer, this.callsign, info.weapon, cause.headshot, cause.isAi === false);
    this.controls.release();
    // The card is interactive: the cursor belongs to it until it is dismissed.
    this.setUiBlocking(true);
    this.emit({ type: "death", info });
    this.setPhase("dead");
    this.announce(
      "K.I.A.",
      info.canSpectate
        ? `Eliminated by ${info.killer} — ${info.squadmatesAlive} squadmate(s) still fighting`
        : `Eliminated by ${info.killer} — ${info.weapon}`,
      "warn",
    );
  }

  /**
   * Leaves the K.I.A. card: spectate the squad when anyone is left, otherwise
   * finish the match. Safe to call twice (the phase guard absorbs a double click).
   */
  dismissDeath(): void {
    if (this.phase !== "dead") return;
    this.setUiBlocking(false);
    const mates = this.aliveSquadmates();
    if (mates.length > 0) {
      this.spectateTarget = mates[0];
      this.setPhase("spectate");
      this.announce("SPECTATING", `${mates[0].name} — Q/E to cycle`, "info");
      return;
    }
    this.finishMatch(false);
  }

  /**
   * Teams still fighting, not counting the player's own team (team 0).
   * The placement rule is `enemiesAlive + 1` — see `game/placement.ts`.
   */
  private enemyTeamsAlive(): number {
    const teams = new Set<number>();
    for (const b of this.bots.bots) if (b.alive && b.team !== 0) teams.add(b.team);
    return teams.size;
  }

  private checkMatchEnd() {
    if (this.phase !== "combat" && this.phase !== "spectate" && this.phase !== "dead") return;
    const teams = new Set<number>();
    for (const b of this.bots.bots) if (b.alive) teams.add(b.team);
    if (!this.player.dead) teams.add(0);
    if (teams.size > 1) return;
    // `teams.size === 0` means everyone is down: that is not a victory.
    this.finishMatch(teams.size === 1 && teams.has(0));
  }

  private finishMatch(won: boolean) {
    if (this.phase === "victory" || this.phase === "defeat") return;
    // `finalPlacement` owns the rule: a win is #1, a defeat is `enemies + 1`
    // and can never be #1 (the old "#1 on defeat" bug).
    const place = finalPlacement(won, this.enemyTeamsAlive(), this.totalTeams);
    const kills = this.player.kills;
    const dmg = this.player.damageDealt;
    const mins = this.matchTime / 60;
    const contractsDone = this.contracts.filter((c) => c.done).length;
    const xpBreakdown = [
      { label: `PLACEMENT #${place}`, xp: placementXp(place, won) },
      { label: `${kills} ELIMINATIONS`, xp: kills * 120 },
      { label: `${dmg} DAMAGE`, xp: Math.floor(dmg / 8) },
      { label: `${contractsDone} CONTRACTS`, xp: contractsDone * 150 },
      { label: `SURVIVAL ${fmtTime(this.matchTime)}`, xp: Math.floor(mins * 22) },
    ];
    const totalXp = xpBreakdown.reduce((sum, entry) => sum + entry.xp, 0);
    const stats: MatchEndStats = {
      placement: place,
      totalTeams: this.totalTeams,
      kills,
      damage: dmg,
      won,
      died: this.stats.died,
      headshots: this.stats.headshots,
      contracts: contractsDone,
      revives: this.stats.revives,
      accuracy: accuracyPercent(this.stats.shotsHit, this.stats.shotsFired),
      durationSec: Math.floor(this.matchTime),
      xpBreakdown,
      totalXp,
      levelBefore: this.playerLevel,
      xpBefore: this.xpAtDeploy,
    };
    this.setPhase(won ? "victory" : "defeat");
    audio.stinger(won ? "victory" : "defeat");
    this.controls.release();
    this.emit({ type: "matchEnd", stats });
    this.onMatchEnd?.(stats);
  }

  // ============================================================
  // ECONOMY — cash, the terminal's stock and its effects (task 5E)
  // ============================================================

  /** The single write path for money. Returns the amount actually credited. */
  private addCash(source: Parameters<typeof payoutFor>[0], contractReward?: number): number {
    const before = this.ledger.cash;
    this.ledger = credit(this.ledger, payoutFor(source, contractReward));
    const gain = this.ledger.cash - before;
    if (gain > 0) {
      this.cashDelta += gain;
      this.cashDeltaT = 1.6;
    }
    return gain;
  }

  /** The terminal's current stock, priced and validated against the ledger. */
  private stationView(): BuyStationView {
    const p = this.player;
    const squadmateDown = this.bots.bots.some((b) => b.friendly && !b.alive);
    return {
      site: this.stationSite,
      cash: this.ledger.cash,
      items: BUY_ITEMS.map((item) => {
        const check = canBuy(item.id, this.ledger, {
          platesFull: p.plates >= 5,
          hasMask: p.hasMask,
          hasSelfRevive: p.selfRevives > 0,
          squadmateDown,
          inInsertion: this.phase === "infil" || this.phase === "drop",
          uavActive: this.uavT > 0,
        });
        return {
          id: item.id,
          label: item.label,
          price: item.price,
          blurb: item.blurb,
          ok: check.ok,
          reason: check.reason,
        };
      }),
    };
  }

  /** Opens the terminal at the player's feet (E near a station). */
  private openStation(): void {
    const site = nearestSite(this.player.pos.x, this.player.pos.z, STATION_RADIUS, activeSites(this.zone.phase));
    if (!site) return;
    this.stationOpen = true;
    this.stationSite = site.name;
    this.setUiBlocking(true);
    this.controls.release();
    audio.terminalBoot();
    this.emit({ type: "buyStation", station: this.stationView() });
  }

  /** Closes the terminal and hands the mouse back. */
  closeStation(): void {
    if (!this.stationOpen) return;
    this.stationOpen = false;
    this.emit({ type: "buyStation", station: null });
    this.setUiBlocking(false);
    audio.uiClick();
    if (this.isInMatch()) this.controls.request();
  }

  /**
   * One purchase: check, debit, grant, announce.
   *
   * The grant happens only after `purchase()` returns an `ok` ledger, so a
   * refused transaction leaves the world untouched. The overlay refreshes from
   * `stationView()` afterwards, which is why the HUD cannot show a stale price.
   */
  buyItem(id: string): boolean {
    if (!this.stationOpen || !isBuyItemId(id)) return false;
    const res = purchase(id, this.ledger, {
      platesFull: this.player.plates >= 5,
      hasMask: this.player.hasMask,
      hasSelfRevive: this.player.selfRevives > 0,
      squadmateDown: this.bots.bots.some((b) => b.friendly && !b.alive),
      uavActive: this.uavT > 0,
    });
    if (!res.ok) {
      this.announce("REFUSED", "That purchase is not available right now", "warn");
      audio.uiClick();
      return false;
    }
    this.ledger = res.ledger;
    this.applyPurchase(id);
    audio.purchaseConfirm();
    this.emit({ type: "buyStation", station: this.stationView() });
    return true;
  }

  /** Grants what was bought. Split out so `buyItem` stays a transaction. */
  private applyPurchase(id: string): void {
    const p = this.player;
    switch (id) {
      case "armorBundle": {
        p.plates = Math.min(5, p.plates + 3);
        p.armor = p.maxArmor;
        audio.plate();
        this.announce("ARMOUR BUNDLE", "3 plates fitted", "good");
        return;
      }
      case "gasMask": {
        p.hasMask = true;
        p.maskDurability = 100;
        this.announce("GAS MASK", "Auto-equips in the gas", "good");
        return;
      }
      case "selfRevive": {
        p.selfRevives = 1;
        this.announce("SELF-REVIVE", "One more chance when downed", "good");
        return;
      }
      case "munitions": {
        for (const cal of Object.keys(p.reserve) as (keyof typeof p.reserve)[]) {
          p.reserve[cal] = Math.min(400, p.reserve[cal] + 120);
        }
        p.grenades = Math.min(4, p.grenades + 2);
        p.bandages = Math.min(5, p.bandages + 2);
        this.vm.setWeapon(p.weapon);
        this.announce("MUNITIONS", "Ammo reserve and throwables restocked", "good");
        return;
      }
      case "uav": {
        this.uavT = 20;
        this.uavPulses = 3;
        this.uavPulseT = 0;
        audio.uavSweep();
        this.announce("UAV SWEEP", "20 s of eyes on the island", "good");
        return;
      }
      case "airstrike": {
        // The strike goes where the player is looking: 34 m ahead on the aim
        // line, clamped to the island so a sky-facing click cannot call it onto
        // water.
        const dirX = -Math.sin(p.yaw);
        const dirZ = -Math.cos(p.yaw);
        const tx = Math.max(-540, Math.min(540, p.pos.x + dirX * 34));
        const tz = Math.max(-540, Math.min(540, p.pos.z + dirZ * 34));
        this.airstrike = { x: tx, z: tz, t: 0, warn: 8, bombs: 0 };
        audio.airstrikeWhistle();
        this.announce("AIRSTRIKE INBOUND", "8 s — clear the area", "warn");
        return;
      }
      case "loadoutDrop": {
        // The crate lands 18 m ahead, so the drop is somewhere the player has to
        // walk to rather than a bag that appears in their hands.
        const dirX = -Math.sin(p.yaw);
        const dirZ = -Math.cos(p.yaw);
        const x = Math.max(-520, Math.min(520, p.pos.x + dirX * 18));
        const z = Math.max(-520, Math.min(520, p.pos.z + dirZ * 18));
        const crate = this.loot.spawnSupplyCrate(x, z, 70);
        this.loadoutCrates.add(crate);
        audio.dropPlane();
        this.announce("LOADOUT DROP", "Crate inbound — your Armoury kit", "good");
        return;
      }
      case "buyback": {
        const mate = this.bots.bots.find((b) => b.friendly && !b.alive);
        if (!mate) return;
        mate.alive = true;
        mate.downed = false;
        mate.hp = 60;
        mate.armor = 0;
        mate.bleedout = 0;
        mate.state = "follow";
        mate.pos.set(this.player.pos.x + 2, this.player.pos.y, this.player.pos.z + 2);
        mate.parts.rig.group.visible = true;
        this.announce("SQUADMATE RETURNED", `${mate.name} is back on their feet`, "good");
        audio.contractDone();
        return;
      }
      default:
        return;
    }
  }

  /**
   * Distance to the nearest live hostile.
   *
   * MOST WANTED inverts the meaning: the threat is *you*, so the meter reads the
   * nearest hostile that is hunting — same number, and the HUD labels it
   * differently because `wanted` is a separate flag.
   */
  private nearestHostileDistance(wanted: boolean): number {
    const p = this.player;
    let best = Infinity;
    for (const b of this.bots.bots) {
      if (!b.alive || b.friendly) continue;
      const d = b.pos.distanceTo(p.pos);
      if (d < best) best = d;
    }
    // Unused parameter kept for clarity at the call site: the meter is identical
    // in both cases, only its label changes.
    void wanted;
    return best;
  }

  /** Crates bought from the terminal: they hold the player's own kit. */
  private readonly loadoutCrates = new WeakSet<object>();

  /** Advances the UAV sweep, the airstrike run and the cash-delta timer. */
  /**
   * The self-revive key.
   *
   * Bound to the interact key so a downed player has exactly one thing to press:
   * with a kit, it starts the 12 s channel; without one it does nothing (the
   * squadmate revive is the other half of the same key, handled in `tryPickup`).
   */
  private handleSelfReviveInput(): void {
    const p = this.player;
    if (!p.downed || p.dead) return;
    if (!this.input.justPressed.has(this.binds.interact)) return;
    if (p.selfReviving) {
      p.stopSelfRevive();
      return;
    }
    if (p.startSelfRevive()) {
      audio.uiClick();
      this.announce("SELF-REVIVE", `${Math.ceil(p.selfReviveSecondsLeft())} s — do not get hit`, "warn");
    }
  }

  private updateEconomy(dt: number): void {
    // ---- cash pickups ----
    if (this.phase === "combat" && !this.player.downed && !this.player.dead) {
      this.cashProps?.update(dt);
      const got = this.cashProps?.collect(this.player.pos.x, this.player.pos.y + 0.8, this.player.pos.z, 2.2);
      if (got && got.count > 0) {
        for (const tier of got.tiers) {
          this.addCash(tier === 3 ? "pickup3" : tier === 2 ? "pickup2" : "pickup1");
        }
        audio.ledgerTick(got.tiers.length);
      }
    }
    this.stations?.update(dt, this.phase === "combat");
    if (this.cashDeltaT > 0) {
      this.cashDeltaT = Math.max(0, this.cashDeltaT - dt);
      if (this.cashDeltaT === 0) this.cashDelta = 0;
    }

    // ---- UAV sweep: three pulses that each refresh the reveal ----
    if (this.uavT > 0) {
      this.uavT = Math.max(0, this.uavT - dt);
      this.uavPulseT += dt;
      if (this.uavPulseT >= 20 / 3) {
        this.uavPulseT = 0;
        if (this.uavPulses > 0) {
          this.uavPulses -= 1;
          audio.uavPulse();
        }
      }
      if (this.uavT === 0) this.uavPulses = 0;
    }

    // ---- airstrike: warn, then six bombs down the aim line ----
    const strike = this.airstrike;
    if (strike) {
      strike.t += dt;
      if (strike.t >= strike.warn) {
        const elapsed = strike.t - strike.warn;
        const due = Math.min(6, Math.floor(elapsed / 0.9) + 1);
        while (strike.bombs < due) {
          const i = strike.bombs;
          strike.bombs += 1;
          // Six impacts 10 m apart along the strike axis.
          const off = (i - 2.5) * 10;
          const bx = Math.max(-560, Math.min(560, strike.x + off));
          const bz = Math.max(-560, Math.min(560, strike.z));
          this.bombImpact(bx, bz);
        }
        if (strike.bombs >= 6) this.airstrike = null;
      }
    }
  }

  /**
   * One airstrike bomb.
   *
   * Concrete beats steel: a bot (or the player) under more than three metres of
   * overhead cover takes nothing. The check is the world's own ground query —
   * `groundHeight` from 4 m up returns the roof if there is one — which is the
   * same geometry bullets collide with, so "cover" means what it looks like.
   */
  private bombImpact(x: number, z: number): void {
    const y = this.world.groundHeight(x, z, 60, 0.6);
    const at = this.tmpV.set(x, y, z);
    this.fx.explosion(at, 9);
    audio.explosion(at);
    const covered = (px: number, pz: number, py: number): boolean => {
      const roof = this.world.groundHeight(px, pz, py + 4.2, 0.4);
      return roof > py + 2.6;
    };
    for (const b of this.bots.bots) {
      if (!b.alive || b.downed) continue;
      if (b.pos.distanceTo(at) > 9) continue;
      if (covered(b.pos.x, b.pos.z, b.pos.y)) continue;
      const dmg = blastDamage("frag", b.pos.distanceTo(at));
      if (dmg <= 0) continue;
      const res = b.takeDamage(dmg);
      if (res.died) this.onBotKilled(b, { player: true }, false);
    }
    const p = this.player;
    if (!p.dead && p.pos.distanceTo(at) <= 9 && !covered(p.pos.x, p.pos.z, p.pos.y)) {
      // Self-damage is halved: calling a strike on your own head should hurt, but
      // a badly aimed one should not end the match.
      const dmg = blastDamage("frag", p.pos.distanceTo(at)) * 0.5;
      if (dmg > 0) {
        const res = p.applyDamage(dmg);
        this.camShake = Math.min(this.camShake + 0.5, 0.9);
        audio.hurt();
        if (res.died) this.killPlayer({ killer: "AIRSTRIKE", weapon: null, headshot: false });
      }
    }
  }

  // ============================================================
  // GAS MASK AND THE FINAL CIRCLE (task 5F)
  // ============================================================

  /**
   * Runs the mask and the gas grade for one frame.
   *
   * The mask's own rules live in `gasmask.ts`; this only translates their result
   * into three things the world can feel: the breathing loop, the damage scale and
   * the red-shift. Putting the mask on and taking it off are announced once each,
   * which is why `putOn`/`putOff` come back from the pure step.
   */
  /**
   * The acoustic map (5K): the six interior sites and Bunker 07, as boxes.
   *
   * Built once from `INTERIOR_SITES` rather than hand-typed, so moving a lobby
   * moves its reverb with it. `zoneAt` is a linear scan over eight boxes, which
   * is cheaper than the frame it runs in.
   */
  private buildAcousticMap(): AcousticVolume[] {
    const volumes: AcousticVolume[] = [];
    for (const site of INTERIOR_SITES) {
      const floor = terrainHeight(site.x, site.z);
      // The sites are single rooms with a doorway; 7 m each way is the shell.
      volumes.push(volumeAt(site.name, "interior", site.x, site.z, 7, 7, floor, 4.2));
    }
    // Bunker 07 is its own zone: a concrete box under the military base.
    const bunker = landmarkById("bunker");
    const bx = bunker.x;
    const bz = bunker.z;
    volumes.push(volumeAt("BUNKER 07", "bunker", bx, bz, 9, 9, terrainHeight(bx, bz), 6));
    return volumes;
  }

  /** Moves the mix into the zone the player is standing in (5K). */
  private updateAcoustics(dt: number): void {
    const p = this.player.pos;
    const zone = zoneAt(p.x, p.y, p.z, this.acousticVolumes);
    if (zone !== this.acousticZone) {
      const from = this.acousticZone;
      this.acousticZone = zone;
      audio.setAcousticZone(zone);
      this.acousticTransitions += 1;
      // A zone change is information: the player should hear that they are
      // indoors before they see it, and (with subtitles on) read it too.
      if (zone === "bunker") this.announce("BUNKER 07", "Concrete and a long tail", "info");
      else if (zone !== "open" && from === "open") this.announce("INDOORS", "The tail tightens", "info");
    }

    // The hum is one loop for the whole match: started lazily (the audio graph
    // only exists after the first user gesture) and steered, never re-created.
    if (!this.supplyHum && audio.ctx) this.supplyHum = audio.startSupplyHum();

    // ---- occlusion: the nearest chest's hum is muffled by walls ----
    const chest = this.nearestChest();
    if (chest && this.supplyHum) {
      const occ = occlusion(p.x, p.y + 1.4, p.z, chest.x, chest.y, chest.z, this.acousticBlockers());
      const dist = Math.hypot(chest.x - p.x, chest.z - p.z);
      const air = airAbsorb(dist);
      const level = clamp(1 - dist / 18, 0, 1) * occ.gain * air.gain;
      this.supplyHumAt(chest, level);
      if (level > 0.02) this.acousticOcclusions += 1;
    } else if (this.supplyHum) {
      this.supplyHumAt(null, 0);
    }

    // ---- the tension bed ----
    const alive = this.aliveCount();
    const tense = alive <= 3 && this.phase === "combat" && !this.player.dead;
    if (tense && !this.heartBed) {
      this.heartBed = audio.startHeartbeatBed(alive);
      this.heartBedStart += 1;
    } else if (!tense && this.heartBed) {
      this.heartBed.stop();
      this.heartBed = null;
      this.heartBedStop += 1;
    }
    this.heartBed?.setParam?.("alive", alive);
    this.heartBpm = tense ? heartbeatBpm(alive) : 0;
    // The bed is meant to read as *your* pulse, so the world ducks under it —
    // and it re-ducks every couple of seconds rather than every frame, because
    // a duck per frame is a filter sweep, not tension.
    if (tense) {
      this.heartDuckT -= dt;
      if (this.heartDuckT <= 0) {
        this.heartDuckT = 2.2;
        audio.duckAmbience(ACOUSTICS.heartbeat.duck);
      }
    } else {
      this.heartDuckT = 0;
    }
  }

  /** Closest chest to the player, or `null` when none is in hum range. */
  private nearestChest(): { x: number; y: number; z: number } | null {
    let best: { x: number; y: number; z: number } | null = null;
    let bd = 18;
    for (const c of this.loot.crates) {
      const d = Math.hypot(c.pos.x - this.player.pos.x, c.pos.z - this.player.pos.z);
      if (d < bd) {
        bd = d;
        best = { x: c.pos.x, y: c.pos.y, z: c.pos.z };
      }
    }
    return best;
  }

  /** Collider boxes the occlusion test needs (thin, cached view). */
  private acousticBlockers(): { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }[] {
    if (this.blockerCache !== null) return this.blockerCache;
    const boxes = this.world.colliders.map((c) => ({
      minX: c.min.x,
      maxX: c.max.x,
      minY: c.min.y,
      maxY: c.max.y,
      minZ: c.min.z,
      maxZ: c.max.z,
    }));
    this.blockerCache = boxes;
    return boxes;
  }

  private supplyHumAt(pos: { x: number; z: number } | null, level: number): void {
    audio.supplyHumAt(pos, level);
    this.supplyHumLevel = level;
  }

  // ---- 5K acoustic state (declared here so the wiring below reads in order) ----
  private acousticVolumes: AcousticVolume[] = [];
  private acousticZone: AcousticZone = "open";
  private acousticTransitions = 0;
  private acousticOcclusions = 0;
  private heartBed: ReturnType<typeof audio.startHeartbeatBed> = null;
  private heartBedStart = 0;
  private heartBedStop = 0;
  private heartBpm = 0;
  private heartDuckT = 0;
  private supplyHum: ReturnType<typeof audio.startSupplyHum> = null;
  private supplyHumLevel = 0;
  private blockerCache: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }[] | null = null;
  private lastCrackCallout = -99;

  private updateGasMask(dt: number): void {
    const p = this.player;
    const phase = this.zone.phase + 1;
    const inGas = !this.zone.isOutside(p.pos.x, p.pos.z) === false;
    const step = p.updateMask(dt, inGas, phase);
    this.gasScale = step.damageScale;

    if (step.putOn) {
      if (!this.maskLoop) this.maskLoop = audio.startMaskBreath();
      audio.gasHiss();
      this.announce("MASK ON", `Filter ${Math.round(p.mask.durability)}%`, "info");
    }
    if (step.putOff || step.broke) {
      this.maskLoop?.stop();
      this.maskLoop = null;
      if (step.broke) {
        audio.gasHiss();
        this.announce("FILTER SPENT", "The mask is dry — get out of the gas", "warn");
      }
    }

    // 5K: the mask is a bus, not a cue — the whole world goes dull with it on.
    audio.setMasked(p.maskOn);

    // Exposure drives the grade: full red in the gas without a filter, a softer
    // shift with one on, nothing at all inside the circle.
    const target = inGas ? (p.maskOn ? 0.55 : 1) : 0;
    this.gasExposure = damp(this.gasExposure, target, 4, dt);
    this.pipeline.setGasGrade(this.gasExposure);
  }

  /**
   * The final-circle tension bed.
   *
   * From three players left — and always in the last two circles — a heartbeat
   * plays at a cadence that tightens as the lobby thins. `footstep` in the player
   * hooks ducks the ambience, which is the other half of the same idea: late in the
   * match you hear the things that are close to you.
   */
  private updateFinalCircle(dt: number): void {
    const alive = this.aliveCount();
    const finalPhase = this.zone.phase >= this.zone.phaseCount - 2;
    const tense = alive <= 3 || finalPhase;
    if (!tense || this.phase !== "combat") {
      this.heartbeatT = 0;
      return;
    }
    const pressure = Math.max(
      alive <= 1 ? 1 : 1 - (alive - 1) / 6,
      finalPhase ? 0.5 + 0.5 * (this.zone.phase / this.zone.phaseCount) : 0,
    );
    // 5K: the bed carries the cadence (60 → 104 BPM from the pure curve) and
    // the discrete thump is the accent on top of it. Both stop together.
    const interval = 1.05 - 0.42 * Math.min(1, pressure);
    this.heartbeatT -= dt;
    if (this.heartbeatT <= 0) {
      this.heartbeatT = interval;
      audio.heartbeat(Math.min(1, pressure));
    }
  }

  /** Living players (bots plus the local player). */
  private aliveCount(): number {
    let n = this.player.dead ? 0 : 1;
    for (const b of this.bots.bots) if (b.alive) n += 1;
    return n;
  }

  // ============================================================
  // INTERACTION
  // ============================================================
  private tryPickup() {
    if (this.phase !== "combat" || this.player.downed) return;
    // Phase 5H: a door/chest/ladder in reach answers the interact key before
    // the loot station does, because it is nearer.
    if (this.tryInterior()) return;
    const site = nearestSite(this.player.pos.x, this.player.pos.z, STATION_RADIUS, activeSites(this.zone.phase));
    if (site) {
      this.openStation();
      return;
    }
    // supply crate first
    const crate = this.loot.findCrate(this.player.pos, 3.2);
    if (crate) {
      // A loadout crate carries the player's own Armoury kit (task 5E).
      if (this.loadoutCrates.has(crate) && this.loadout) {
        this.loadoutCrates.delete(crate);
        this.loot.lootCrateContents(crate);
        const kit = this.deployKit(this.loadout, this.playerLevel);
        this.player.weapons = kit.weapons;
        this.player.slot = 0;
        this.player.reserve = { ...this.player.reserve, ...kit.reserve };
        this.player.plates = Math.min(5, this.player.plates + 2);
        this.vm.setWeapon(this.player.weapon);
        audio.contractDone();
        this.announce("LOADOUT SECURED", "Your Armoury kit is in your hands", "good");
        return;
      }
      const contents = this.loot.lootCrateContents(crate);
      const msg = this.player.giveLoot({ kind: "weapon", weapon: contents.weapon });
      this.player.plates = Math.min(this.player.plates + 2, 5);
      this.player.medkits = Math.min(this.player.medkits + 1, 3);
      this.vm.setWeapon(this.player.weapon);
      audio.pickup();
      this.addCash("crate");
      audio.ledgerTick(3);
      this.contractProgress("supply");
      this.showLootMsg(`${msg ?? "SUPPLY"} +2 PLATES +MEDKIT`);
      return;
    }
    const it = this.loot.findNearest(this.player.eyePos, 2.6);
    if (!it) return;
    if (it.spec.kind === "attachment") {
      // `Player.giveLoot` mounts on the active weapon when the slot is free and
      // stows it otherwise — one rule, shared with the backpack panel.
      const attMsg = this.player.giveLoot(it.spec);
      if (!attMsg) {
        this.showLootMsg(this.player.weapon ? "BACKPACK FULL" : "NO WEAPON EQUIPPED");
        return;
      }
      this.loot.take(it);
      this.vm.setWeapon(this.player.weapon);
      audio.pickup();
      this.contractProgress("scavenger");
      this.showLootMsg(attMsg);
      if (this.inventoryOpen) this.emitInventory();
      return;
    }
    // determine which slot the weapon will occupy (mirrors giveLoot logic)
    let replacedWeapon: WeaponInstance | null = null;
    if (it.spec.kind === "weapon") {
      const newDef = WEAPONS[it.spec.weapon!.defId];
      const p = this.player;
      const target = newDef.cls === "pistol" ? 2 : !p.weapons[0] ? 0 : !p.weapons[1] ? 1 : p.slot === 2 ? 0 : p.slot;
      replacedWeapon = p.weapons[target];
    }
    const msg = this.player.giveLoot(it.spec);
    if (!msg) { this.showLootMsg("INVENTORY FULL"); return; }
    this.loot.take(it);
    if (it.spec.kind === "weapon") {
      this.vm.setWeapon(this.player.weapon);
      this.lastSlot = this.player.slot;
      if (replacedWeapon && replacedWeapon.defId !== it.spec.weapon!.defId) {
        this.loot.drop(
          { kind: "weapon", weapon: replacedWeapon },
          this.player.pos.x + (this.rng() - 0.5) * 2,
          terrainHeight(this.player.pos.x, this.player.pos.z) + 0.15,
          this.player.pos.z + (this.rng() - 0.5) * 2
        );
      }
    }
    audio.pickup();
    this.contractProgress("scavenger");
    this.showLootMsg(msg);
  }

  private tryUse() {
    // F key: vehicles, boats + revive
    if (this.phase !== "combat") return;
    if (this.drivenVehicle) { this.exitVehicle(); return; }
    if (this.drivenBoat) { this.exitBoat(); return; }
    // revive downed teammate
    const downed = this.bots.bots.find((b) => b.friendly && b.alive && b.downed && b.pos.distanceTo(this.player.pos) < 2.6);
    if (downed && !this.reviveTarget) {
      this.reviveTarget = downed;
      this.reviveT = 0;
      return;
    }
    if (this.player.downed || this.player.dead) return;
    const v = this.vehicles.nearest(this.player.pos, 3.6);
    if (v !== null) { this.mountVehicle(v); return; }
    // The boat deck sits above the waterline, so boarding has a longer reach.
    const boat = this.boats.nearest(this.player.pos, 4.6);
    if (boat !== null) this.mountBoat(boat);
  }

  /**
   * Gets into a vehicle (5J: at the driver's seat, or wherever you left it).
   *
   * The engine loop is voiced per class and the chase rig is reset, because a
   * camera that eases in from the player's old position reads as a bug.
   */
  private mountVehicle(v: Vehicle): void {
    if (!v.enter(0)) return;
    this.drivenVehicle = v;
    this.player.inVehicle = true;
    this.player.reloading = 0;
    this.engineLoop = audio.startEngine(v.kind);
    this.chase.reset();
    audio.equip();
    this.announce(seatLabel(v.seat, v.spec), v.spec.label, "info");
  }

  private exitVehicle(): void {
    const v = this.drivenVehicle;
    if (v === null) return;
    v.leave();
    this.drivenVehicle = null;
    this.player.inVehicle = false;
    const side = new THREE.Vector3(-1.6, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), v.heading);
    this.player.pos.set(v.pos.x + side.x, terrainHeight(v.pos.x + side.x, v.pos.z + side.z) + 0.1, v.pos.z + side.z);
    this.player.vel.set(0, 0, 0);
    if (this.engineLoop) { this.engineLoop.stop(); this.engineLoop = null; }
    this.chase.reset();
    audio.equip();
  }

  private mountBoat(boat: Boat): void {
    if (!boat.enter(0)) return;
    this.drivenBoat = boat;
    this.player.inVehicle = true;
    this.player.reloading = 0;
    this.engineLoop = audio.startEngine("boat");
    this.chase.reset();
    audio.equip();
    this.announce("HELM", "COASTAL PATROL BOAT", "info");
  }

  private exitBoat(): void {
    const boat = this.drivenBoat;
    if (boat === null) return;
    boat.leave();
    this.drivenBoat = null;
    this.player.inVehicle = false;
    // Step off onto the nearest beach within swimming reach; if there is none,
    // the player treads water where the hull is (the swim system handles it).
    const shore = this.nearestShore(boat.pos.x, boat.pos.z, 26);
    this.player.pos.set(shore.x, shore.y, shore.z);
    this.player.vel.set(0, 0, 0);
    if (this.engineLoop) { this.engineLoop.stop(); this.engineLoop = null; }
    this.chase.reset();
    audio.equip();
  }

  /** Nearest dry-ish point to (x, z), searched on rings out to `range`. */
  private nearestShore(x: number, z: number, range: number): { x: number; y: number; z: number } {
    for (let r = 4; r <= range; r += 4) {
      for (let i = 0; i < 12; i += 1) {
        const a = (i / 12) * Math.PI * 2;
        const px = x + Math.cos(a) * r;
        const pz = z + Math.sin(a) * r;
        const h = terrainHeight(px, pz);
        if (h > WATER_Y + 0.15) return { x: px, y: h + 0.1, z: pz };
      }
    }
    return { x, y: WATER_Y + 0.4, z };
  }

  /** 5J: cycles the occupied seat. Driver → passenger(s) → gunner → driver. */
  private swapSeat(): void {
    const v = this.drivenVehicle;
    if (v !== null) {
      const seat = v.cycleSeat();
      if (seat < 0) return;
      audio.uiClick();
      this.announce(seatLabel(seat, v.spec), v.spec.label, "info");
      return;
    }
    const boat = this.drivenBoat;
    if (boat !== null) {
      const seat = boat.cycleSeat();
      if (seat < 0) return;
      audio.uiClick();
      this.announce(seat === 0 ? "HELM" : seat === 1 ? "THWART" : "PINTLE GUN", "COASTAL PATROL BOAT", "info");
    }
  }

  /** 5J: radio off → station 1 → station 2 → off. */
  private cycleRadio(): void {
    this.radioStation = (this.radioStation + 1) % 3 === 0 ? 0 : ((this.radioStation + 1) % 3) as 0 | 1 | 2;
    if (this.radioLoop) { this.radioLoop.stop(); this.radioLoop = null; }
    if (this.radioStation === 0) {
      this.announce("RADIO OFF", "", "info");
      return;
    }
    this.radioLoop = audio.startRadio(this.radioStation === 1 ? 1 : 2);
    this.announce(
      this.radioStation === 1 ? "FIELD RADIO 88.3" : "IRON HOUR 102.9",
      this.radioStation === 1 ? "lo-fi field broadcast" : "distorted power chords",
      "info",
    );
  }

  private showLootMsg(m: string) {
    this.lootMessage = m;
    this.lootMessageT = 2.2;
  }

  // ============================================================
  // BACKPACK ACTIONS (driven by InventoryOverlay)
  // ============================================================
  //
  // Every action mutates live engine state, then re-emits the snapshot and
  // refreshes the view model when the equipped weapon changed. Invalid actions
  // are refused with a message instead of half-applying, so the panel can never
  // show a state the engine does not actually have.

  /** Backpack actions are only legal while the player is on their feet. */
  private canManageGear(): boolean {
    return this.phase === "combat" && !this.player.dead && !this.player.downed;
  }

  /** Drops a pickup at the player's feet, so it is a real world object again. */
  private dropPickup(spec: LootSpec): void {
    const { x, z } = this.player.pos;
    const angle = this.rng() * Math.PI * 2;
    const radius = 0.45 + this.rng() * 0.7;
    this.loot.drop(
      spec,
      x + Math.cos(angle) * radius,
      terrainHeight(x, z) + 0.12,
      z + Math.sin(angle) * radius,
    );
  }

  /** Puts a mod back into the backpack, or on the ground when it is full. */
  private stowOrDrop(attachmentId: string): void {
    const label = ATTACHMENTS[attachmentId]?.name ?? "ATTACHMENT";
    if (this.player.looseAttachments.length < CARRY_LIMITS.loose) {
      this.player.looseAttachments.push(attachmentId);
      this.showLootMsg(`${label} → BACKPACK`);
      return;
    }
    this.dropPickup({ kind: "attachment", attachmentId });
    this.showLootMsg(`BACKPACK FULL — ${label} DROPPED`);
  }

  /** Equips a carried weapon by slot index. */
  equipSlot(index: number): void {
    const weapon = this.player.weapons[index];
    if (!this.canManageGear() || !weapon || this.player.slot === index) return;
    this.player.slot = index;
    this.player.switchTimer = 0;
    this.player.reloading = 0;
    this.vm.setWeapon(weapon);
    audio.equip();
    this.showLootMsg(WEAPONS[weapon.defId].name);
    this.emitInventory();
    this.emitHud();
  }

  /** Starts a plate / bandage / medkit use from the backpack. */
  useItem(kind: "plate" | "bandage" | "medkit"): void {
    if (!this.canManageGear()) return;
    const started = this.player.startHeal(kind);
    if (!started) {
      this.showLootMsg(
        kind === "plate"
          ? this.player.plates <= 0 ? "NO PLATES" : "ARMOR ALREADY FULL"
          : this.player[kind === "bandage" ? "bandages" : "medkits"] <= 0
            ? `NO ${kind.toUpperCase()}S`
            : "ALREADY AT FULL HEALTH",
      );
      return;
    }
    audio.heal();
    this.showLootMsg(kind === "plate" ? "PLATING…" : kind === "bandage" ? "BANDAGING…" : "HEALING…");
    this.emitInventory();
  }

  /** Throws a carried weapon into the world. */
  dropWeapon(index: number): void {
    if (!this.canManageGear()) return;
    const wasActive = index === this.player.slot;
    const dropped = clearWeaponSlot(this.player, index);
    if (!dropped) return;
    this.dropPickup({ kind: "weapon", weapon: dropped });
    if (wasActive || !this.player.weapon) this.vm.setWeapon(this.player.weapon);
    this.showLootMsg(`DROPPED ${WEAPONS[dropped.defId].name}`);
    this.emitInventory();
    this.emitHud();
  }

  /** Drops one carried consumable. */
  dropCarry(kind: "plate" | "bandage" | "medkit" | "grenade"): void {
    if (!this.canManageGear()) return;
    const counts = {
      plate: "plates",
      bandage: "bandages",
      medkit: "medkits",
      grenade: "grenades",
    } as const;
    const key = counts[kind];
    if (this.player[key] <= 0) return;
    this.player[key] -= 1;
    this.dropPickup({ kind });
    this.showLootMsg(`DROPPED ${kind.toUpperCase()}`);
    this.emitInventory();
    this.emitHud();
  }

  /** Mounts a loose mod on a carried weapon (replacing what was there). */
  mountLoose(looseIndex: number, weaponSlot: number): void {
    if (!this.canManageGear()) return;
    const weapon = this.player.weapons[weaponSlot];
    if (!weapon) return;
    const id = this.player.looseAttachments[looseIndex];
    if (!id) return;
    if (!canMount(weapon.defId, id)) {
      this.showLootMsg(`${ATTACHMENTS[id]?.name ?? "MOD"} DOES NOT FIT`);
      return;
    }
    takeLoose(this.player, looseIndex);
    const outcome = attachToWeapon(weapon, id);
    if (!outcome.ok) {
      this.player.looseAttachments.splice(looseIndex, 0, id);
      this.showLootMsg(outcome.reason);
      return;
    }
    if (outcome.replaced) this.stowOrDrop(outcome.replaced);
    if (weaponSlot === this.player.slot) this.vm.setWeapon(weapon);
    this.showLootMsg(`MOUNTED ${ATTACHMENTS[id].name}`);
    this.emitInventory();
    this.emitHud();
  }

  /** Removes a mounted mod back into the backpack. */
  unmountAttachment(weaponSlot: number, slot: AttachSlot): void {
    if (!this.canManageGear()) return;
    const weapon = this.player.weapons[weaponSlot];
    if (!weapon) return;
    const id = detachFromWeapon(weapon, slot);
    if (!id) return;
    this.stowOrDrop(id);
    if (weaponSlot === this.player.slot) this.vm.setWeapon(weapon);
    this.emitInventory();
    this.emitHud();
  }

  /** Moves a mounted mod from one carried weapon to another. */
  transferAttachment(fromSlot: number, slot: AttachSlot, toSlot: number): void {
    if (!this.canManageGear() || fromSlot === toSlot) return;
    const from = this.player.weapons[fromSlot];
    const to = this.player.weapons[toSlot];
    if (!from || !to) return;
    const outcome = moveAttachment(from, slot, to);
    if (!outcome.ok) {
      this.showLootMsg(outcome.reason);
      return;
    }
    if (outcome.displaced) this.stowOrDrop(outcome.displaced);
    if (this.player.slot === fromSlot || this.player.slot === toSlot) {
      this.vm.setWeapon(this.player.weapon);
    }
    this.showLootMsg("MOD TRANSFERRED");
    this.emitInventory();
    this.emitHud();
  }

  /** Throws a loose mod into the world. */
  dropLoose(looseIndex: number): void {
    if (!this.canManageGear()) return;
    const id = takeLoose(this.player, looseIndex);
    if (!id) return;
    this.dropPickup({ kind: "attachment", attachmentId: id });
    this.showLootMsg(`DROPPED ${ATTACHMENTS[id]?.name ?? "MOD"}`);
    this.emitInventory();
  }

  /** Free attachment slots on a weapon — the UI asks instead of re-deriving. */
  attachmentSlotsFor(weaponSlot: number): AttachSlot[] {
    const weapon = this.player.weapons[weaponSlot];
    return weapon ? freeAttachmentSlots(weapon) : [];
  }

  // ============================================================
  // BOT SENSORS
  // ============================================================
  private sensors: BotSensors = {
    acquire: (bot) => this.acquireTarget(bot),
    zone: () => ({ x: this.zone.center.x, z: this.zone.center.y, r: this.zone.radius, active: this.zone.active && this.phase === "combat" }),
    nearestLoot: (pos, range) => this.loot.findNearest(pos, range),
    takeLoot: (it) => { if (!it.taken) this.loot.take(it); },
    playerDowned: () => this.player.downed && !this.player.dead,
    playerPos: () => this.player.pos,
    finishRevivePlayer: () => {
      this.player.downed = false;
      this.player.hp = 60;
      this.player.bleedout = 0;
      this.announce("REVIVED", "Back in the fight", "good");
      audio.heal();
    },
    // ---- 5I: the world knowledge the AI is allowed to use ----
    cover: this.cover,
    smoke: this.smoke,
    onCallout: (bot, callout) => this.raiseSquadCallout(bot, callout),
  };

  /**
   * 5I: every bot near the line of fire is suppressed, whether or not the round
   * connects.
   *
   * Sampled along the trajectory instead of testing all 60 bots: at 12 m steps
   * out to 66 m this is five hash probes per shot, and the falloff means a bot
   * 60 m away is barely disturbed by a burst that is not aimed at it.
   */
  private suppressAlongRay(origin: THREE.Vector3, dir: THREE.Vector3, shooter: Bot | null) {
    const near = this.bots.nearby(origin.x + dir.x * 6, origin.z + dir.z * 6, 22);
    for (const b of near) {
      if (b === shooter || !b.alive || b.downed) continue;
      // Perpendicular distance from the bot to the ray (XZ plane is enough at
      // these ranges; the flechette spreads are small).
      const rx = b.pos.x - origin.x;
      const rz = b.pos.z - origin.z;
      const along = rx * dir.x + rz * dir.z;
      if (along < 0 || along > 70) continue;
      const perp = Math.abs(rx * dir.z - rz * dir.x);
      if (perp > 3.5) continue;
      suppress(b.perception, PERCEPTION.suppressionPerHit * (1 - along / 90));
    }
  }

  /**
   * 5I: a squadmate raises a callout.
   *
   * The callout is both a HUD row (squad board, always tagged `AI`) and a real
   * ping on the tactical map — the same 5H marker layer the player uses, with the
   * bot's own name as the author. Rate-limited per bot by the AI itself.
   */
  private raiseSquadCallout(bot: Bot, callout: SquadCallout) {
    this.squadPings.push(callout);
    if (this.squadPings.length > 6) this.squadPings.shift();
    if (!this.squadPings.includes(callout)) return;
    const ping = createPing(callout.kind, { x: callout.x, y: 0, z: callout.z }, `AI ${bot.name}`, callout.label);
    addPing(this.pings, ping);
  }

  private acquireTarget(bot: Bot): TargetInfo | null {
    if (this.phase !== "combat") return null;
    const range = bot.skill.spot;
    let best: TargetInfo | null = null;
    let bestD = range;
    const distToPlayer = bot.pos.distanceTo(this.player.pos);
    // player
    if (!this.player.dead && !this.player.downed && bot.team !== 0) {
      const spotMod = this.drivenVehicle ? 1.4 : this.player.crouched ? 0.65 : 1;
      if (distToPlayer < bestD * spotMod && this.losClear(bot.eyePos, this.player.eyePos)) {
        bestD = distToPlayer;
        best = { pos: this.player.pos.clone(), vel: this.player.vel.clone(), isPlayer: true, dist: distToPlayer };
      }
    }
    // Other bots — only simulated near the player (distant squads skirmish
    // abstractly).
    //
    // This is a deliberate linear scan, and the benchmark is why: with 60 bots
    // a `SpatialHash` query for a 140 m radius has to probe (2·140/24 + 1)² ≈ 169
    // cells, which measured *slower* than the 59 exact distance tests it saves
    // (see `npm run bench`, "acquisition" rows). The hash pays for itself on the
    // short-radius queries — loot pickup, explosion damage, vehicle hits — not
    // on a map-wide target search. The `distToPlayer` guard already keeps most
    // bots out of this loop entirely.
    if (distToPlayer < 240) {
      for (const other of this.bots.bots) {
        if (other === bot || other.downed || !other.alive || other.team === bot.team) continue;
        const d = bot.pos.distanceTo(other.pos);
        if (d >= bestD) continue;
        if (this.losClear(bot.eyePos, other.eyePos)) {
          bestD = d;
          best = { pos: other.pos.clone(), vel: other.vel.clone(), isPlayer: false, bot: other, dist: d };
        }
      }
    }
    return best;
  }

  /** Scratch list for bot proximity queries (never handed to the caller). */
  private readonly botQueryScratch: Bot[] = [];

  private losClear(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const dir = this.tmpV.subVectors(b, a);
    const dist = dir.length();
    if (dist < 0.5) return true;
    dir.normalize();
    // Smoke is sight cover, not bullet cover: a ray through the cloud is blocked
    // for targeting and blast, but bullets still pass (they are traced elsewhere).
    if (this.smoke.blocks(a, b)) return false;
    const hit = this.world.raycast(a, dir, dist);
    return hit.t === Infinity || hit.t > dist - 0.5;
  }

  /**
   * How much smoke sits between the player's eye and where they are aiming.
   *
   * This is the HUD's honest answer to "can they see me": the same field, the
   * same chord test, sampled at the aim point rather than at a bot.
   */
  private smokeAtAim(): number {
    const p = this.player;
    if (this.smoke.live === 0) return 0;
    const eye = p.eyePos;
    const dir = this.tmpV.set(0, 0, -1).applyEuler(this.tmpEuler.set(p.pitch, p.yaw, 0, "YXZ"));
    const reach = 60;
    const target = this.tmpV2.copy(eye).addScaledVector(dir, reach);
    return this.smoke.obscuration(eye, target);
  }

  // ============================================================
  // MAIN LOOP
  // ============================================================
  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    let dt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    dt = Math.min(dt, 0.05);
    this.time += dt;

    const inMatch = this.isInMatch();
    // `paused` is derived (explicit pause or a lost native lock), so the UI is
    // told about edges from here instead of from every possible cause.
    this.syncPauseState();

    if (inMatch && !this.paused) {
      this.matchTime += dt;
      this.updateMatch(dt);
      this.updateWeather(dt);
    } else if (this.phase === "menu") {
      this.updateMenu(dt);
    }

    // shared updates
    this.sky.update(dt, this.camera.position);
    // The painted dome is only needed while no real HDRI background is bound.
    this.sky.dome.visible = this.scene.background === null;
    this.peerNet.update(dt);
    this.fx.update(dt, this.camera.position);
    this.loot.update(dt, this.camera.position);
    this.vm.update(dt, {
      ads: this.player.adsAmt > 0.5,
      moveSpeed: Math.hypot(this.player.vel.x, this.player.vel.z),
      grounded: this.player.grounded,
      lookDX: this.input.lookDX,
      lookDY: this.input.lookDY,
      reloading: this.player.reloading > 0,
      sprinting: this.player.isSprinting,
      bolt: this.player.bolt,
      inspect: this.player.getInspectProgress(),
      sliding: this.player.sliding,
    });

    this.world.update(dt, this.camera.position);

    // ---- 5H/5I shared world state ------------------------------------------
    // Rain wetness is damped, not switched: twelve seconds of rain reaches ~0.95
    // and twelve dry seconds bring it back to ~0.05 (`wetness.ts`).
    this.wetness = stepWetness(this.wetness, dt, this.weatherNow.rainLevel);
    this.world.setWetness(this.wetness.level);
    // Pings age on the same clock as everything else, and the oldest is pooled
    // out by `addPing` when the list is full.
    stepPings(this.pings, dt);
    // Squad callouts fade off the squad board after `SQUAD.calloutSeconds`.
    for (let i = this.squadPings.length - 1; i >= 0; i -= 1) {
      this.squadPings[i].age += dt;
      if (this.squadPings[i].age > SQUAD.calloutSeconds) this.squadPings.splice(i, 1);
    }
    // Living world: birds, dust devils, horizon tracers and thunder. The
    // director owns the envelope; the sky rig owns the light, and the strike is
    // clamped there (`lightningSunBoost`, never an exposure write).
    if (this.ambient.update(dt, this.camera.position)) this.sky.flash();
    this.sky.driftCloud(this.ambient.cloudOffset.x, this.ambient.cloudOffset.y);
    this.renderCamera(dt);
    const cpuStart = performance.now();
    this.pipeline.render();
    // F1 overlay: one cheap sample per frame, and only while it is open.
    if (this.perfVisible) {
      this.perf.frame(dt, (performance.now() - cpuStart) / 1000);
      this.perf.countersFrom(this.renderer.info);
    }

    // 5N: one frame-time sample per rendered frame. `dt` is clamped to 50 ms
    // for the simulation, so the raw measurement is passed separately.
    this.autoQualityStep(dt);

    // HUD at ~12Hz
    this.hudAcc += dt;
    if (this.hudAcc > 0.08) {
      this.hudAcc = 0;
      if (inMatch || this.phase === "victory" || this.phase === "defeat") this.emitHud();
    }
    if (this.lootMessageT > 0) this.lootMessageT -= dt;

    // consume per-frame input
    this.input.lookDX = 0;
    this.input.lookDY = 0;
    this.input.justPressed.clear();
  };

  /**
   * Feeds the stepper one frame and applies a tier change.
   *
   * Locked while the player has auto-adjust off, while paused, and in the menu:
   * a menu frame is not representative of a match and stepping there would
   * silently change the preset a player picked.
   */
  private autoQualityStep(dt: number): void {
    if (!this.settings.autoQuality) return;
    if (this.paused || this.phase === "menu") return;
    // What this frame actually took: CPU work measured so far plus the gap we
    // already waited for. The GPU cost lands in the same wall clock gap, so the
    // frame time is the honest number.
    const frameMs = dt * 1000;
    // The stepper is fed the *frame* time; `dt` is already clamped to 50 ms by
    // the loop, which is exactly the hitch guard the stepper wants.
    const result = stepQuality(this.qualityState, frameMs, Math.min(frameMs, AUTO_QUALITY.slowForMs));
    this.qualityState = result.state;
    if (!result.changed) return;
    this.settings = { ...this.settings, quality: result.state.quality };
    this.applyQuality();
    this.autoQualityNotice = { quality: result.state.quality, at: this.time };
    this.emit({ type: "quality", quality: result.state.quality, reason: "auto" });
  }

  private updateMenu(dt: number) {
    this.menuAngle += dt * 0.03;
    const r = 420;
    const cx = Math.cos(this.menuAngle) * r;
    const cz = Math.sin(this.menuAngle) * r;
    this.camera.position.set(cx, 180 + Math.sin(this.menuAngle * 0.7) * 30, cz);
    this.camera.lookAt(0, 10, 0);
    audio.setListener(this.camera.position, 0);
  }

  private updateMatch(dt: number) {
    // ---------- infil (plane) ----------
    if (this.phase === "infil") {
      const ins = this.insertion;
      if (!ins) {
        // Defensive: a phase can only be `infil` with an insertion, but a hot
        // reload could strand one. Never leave the player stuck in the sky.
        this.jumpFromPlane();
        return;
      }
      const sample = advanceInsertion(ins, dt);
      this.planeT = ins.t;
      this.aircraft?.update(dt, 1);
      this.plane.position.set(sample.x, sample.y, sample.z);
      this.player.pos.copy(this.plane.position);
      const win = jumpWindow(ins.path, ins.t);
      this.canJump = win.open;
      if (win.open && !this.insertionHornPlayed) {
        this.insertionHornPlayed = true;
        audio.insertionHorn();
        const target = this.dropPointX !== null && this.dropPointZ !== null
          ? " — DROP POINT MARKED"
          : "";
        this.announce("JUMP WINDOW OPEN", `${bindingHint(this.binds, "jump")} TO JUMP${target}`, "good");
      }
      const wantsJump = pressed(this.input.justPressed, this.binds, "jump") && this.canJump;
      const wantsSkip =
        pressed(this.input.justPressed, this.binds, "skipCinematic") && canSkip(ins.t);
      // `autoSkipInsertion` is an opt-in: it jumps at the window, not at t=0, so
      // the player still sees the aircraft and still chooses a drop point.
      const autoSkip = this.settings.autoSkipInsertion && win.open;
      if (wantsSkip) ins.skipped = true;
      if (wantsJump || wantsSkip || autoSkip || atPathEnd(ins)) this.jumpFromPlane();
      this.updateBots(dt);
      return;
    }

    // ---------- parachute ----------
    if (this.phase === "drop") {
      this.updateDrop(dt);
      this.updateBots(dt);
      this.updateZone(dt);
      return;
    }

    // ---------- K.I.A. card ----------
    // The card is on screen, but the match must not stop: the squad is still
    // fighting, and a squad win (or wipe) has to end the match behind the card.
    if (this.phase === "dead") {
      this.updateBots(dt);
      this.updateGrenades(dt);
      this.updateZone(dt);
      this.updateSkirmish(dt);
      this.checkMatchEnd();
      return;
    }

    // ---------- spectate ----------
    if (this.phase === "spectate") {
      // The player is dead: no movement, weapons or healing, but the world
      // keeps running so the squad can still win the match for the team.
      this.acquireSpectate();
      this.updateBots(dt);
      this.updateGrenades(dt);
      this.updateZone(dt);
      this.updateSkirmish(dt);
      this.checkMatchEnd();
      return;
    }

    // ---------- combat ----------
    this.player.update(dt, this.input, this.world, this.playerHooks, this.controls.active);
    // sync viewmodel with weapon slot changes
    if (this.player.slot !== this.lastSlot) {
      this.lastSlot = this.player.slot;
      this.vm.setWeapon(this.player.weapon);
    }

    // ---------- vehicles and boats (5J) ----------
    this.vehicles.update(dt, this.input, this.drivenVehicle, this.world, this.binds);
    this.boats.update(dt, this.input, this.drivenBoat, this.world, this.binds);
    this.updateVehicleEvents(dt);

    // 5J: only a passenger may lean out and shoot; the driver keeps both hands
    // on the wheel (and, on the humvee, the gunner has the roof mount).
    this.player.leanOut =
      (this.drivenVehicle !== null && this.drivenVehicle.seat > 0 && !this.drivenVehicle.onGun) ||
      (this.drivenBoat !== null && this.drivenBoat.seat > 0 && !this.drivenBoat.onGun);

    if (this.drivenVehicle) {
      const v = this.drivenVehicle;
      this.player.pos.copy(v.pos);
      this.player.vel.copy(v.forwardDir()).multiplyScalar(v.speed);
      this.engineLoop?.setParam?.("rpm", clamp(Math.abs(v.speed) / v.spec.maxSpeed, 0, 1));
      this.engineLoop?.setParam?.("boost", v.boostActive ? 1 : 0);
      // run over bots
      if (Math.abs(v.speed) > 5) {
        for (const b of this.bots.bots) {
          if (!b.alive || b.downed) continue;
          if (b.pos.distanceTo(v.pos) < 2.0) {
            const res = b.takeDamage(Math.abs(v.speed) * 9);
            this.fx.blood(this.tmpV.copy(b.pos).setY(b.pos.y + 1));
            audio.hurt();
            v.speed *= 0.7;
            if (res.died) this.onBotKilled(b, { player: true }, false);
          }
        }
      }
      // 5J: the roof gun aims where the player looks and fires on the trigger.
      v.aimTurret(this.player.yaw + Math.PI, this.player.pitch);
      const turret = v.spec.turret;
      const firing = this.input.lmb && v.onGun;
      const shots = v.stepGun(dt, firing);
      if (shots > 0 && turret !== null) this.fireMountedGun(v.pos, v, shots, turret);
      if (v.dead) {
        this.player.inVehicle = false;
        this.drivenVehicle = null;
        v.leave();
        if (this.engineLoop) { this.engineLoop.stop(); this.engineLoop = null; }
      }
    }

    if (this.drivenBoat) {
      const boat = this.drivenBoat;
      this.player.pos.copy(boat.pos);
      this.player.vel.set(
        Math.sin(boat.heading) * boat.speed,
        0,
        Math.cos(boat.heading) * boat.speed,
      );
      this.engineLoop?.setParam?.("rpm", clamp(Math.abs(boat.speed) / BOAT.maxSpeed, 0, 1));
      boat.aimTurret(this.player.yaw + Math.PI, this.player.pitch);
      const shots = boat.stepGun(dt, this.input.lmb);
      if (shots > 0) this.fireMountedGun(boat.pos, boat, shots, BOAT.gun);
      if (boat.dead) {
        this.player.inVehicle = false;
        this.drivenBoat = null;
        boat.leave();
        if (this.engineLoop) { this.engineLoop.stop(); this.engineLoop = null; }
      }
    }

    // revive channel
    if (this.reviveTarget) {
      const t = this.reviveTarget;
      if (!t.downed || !t.alive || t.pos.distanceTo(this.player.pos) > 3) {
        this.reviveTarget = null;
        this.reviveT = 0;
      } else {
        this.reviveT += dt;
        if (this.reviveT >= 3.5) {
          t.downed = false;
          t.hp = 60;
          t.state = "follow";
          this.reviveTarget = null;
          this.reviveT = 0;
          this.stats.revives += 1;
          this.announce("SQUADMATE REVIVED", t.name, "good");
          audio.heal();
        }
      }
    }

    // bleedout
    if (this.player.downed && !this.player.dead && this.player.bleedout <= 0) {
      this.player.hp = 0;
      this.killPlayer({ killer: this.deathInfo?.killer ?? "BLEED OUT", weapon: null, headshot: false });
    }

    this.updateThrowables(dt);
    this.handleSelfReviveInput();
    this.updateEconomy(dt);
    this.updateBots(dt);
    this.updateGrenades(dt);
    this.updateZone(dt);
    this.updateGasMask(dt);
    this.updateAcoustics(dt);
    this.updateFinalCircle(dt);
    this.updateSupply(dt);
    this.updateSkirmish(dt);
    this.updateContractsPassive(dt);

    // Recon is bound to a POI chosen at match start (see `startMatch`), so it is
    // completable wherever the contract points instead of at one fixed spot.
    const recon = this.contracts.find((c) => c.id === "recon");
    if (recon && !recon.done) {
      if (atReconTarget(this.player.pos.x, this.player.pos.z, this.reconPoi)) {
        this.contractProgress("recon");
      }
    }
    this.checkMatchEnd();
  }

  private updateDrop(dt: number) {
    const p = this.player;
    // look
    const sens = 0.0021;
    p.yaw -= this.input.lookDX * sens;
    p.pitch = clamp(p.pitch - this.input.lookDY * sens, -1.4, 1.4);
    const fwd = (held(this.input.keys, this.binds, "forward") ? 1 : 0) - (held(this.input.keys, this.binds, "back") ? 1 : 0);
    const strafe = (held(this.input.keys, this.binds, "right") ? 1 : 0) - (held(this.input.keys, this.binds, "left") ? 1 : 0);
    if (p.chute === "freefall") {
      const dive = clamp(-p.pitch, -0.4, 1.3);
      const fallSpeed = lerp(28, 62, clamp(dive / 1.3, 0, 1));
      const glide = lerp(16, 4, clamp(dive / 1.3, 0, 1));
      p.vel.y = damp(p.vel.y, -fallSpeed, 1.8, dt);
      const dirX = -Math.sin(p.yaw);
      const dirZ = -Math.cos(p.yaw);
      p.pos.x += (dirX * glide + dirX * fwd * 6 + Math.cos(p.yaw) * strafe * 5) * dt;
      p.pos.z += (dirZ * glide + dirZ * fwd * 6 - Math.sin(p.yaw) * strafe * 5) * dt;
      // Speed-linked wind: the only cue that says "you are falling fast" without
      // looking at the HUD.
      this.dropWindLoop?.setLevel?.(Math.min(1, Math.abs(p.vel.y) / 60));
      if (pressed(this.input.justPressed, this.binds, "jump") || p.pos.y < 120) {
        p.chute = "chute";
        audio.chuteOpen();
        this.emit({ type: "announce", title: "CANOPY DEPLOYED", tone: "info" });
      }
    } else {
      // Under canopy the rush relaxes to a whisper.
      this.dropWindLoop?.setLevel?.(0.12);
      p.vel.y = damp(p.vel.y, -6.8, 3, dt);
      const dirX = -Math.sin(p.yaw);
      const dirZ = -Math.cos(p.yaw);
      const sp = 8.5;
      p.pos.x += (dirX * (sp * 0.6 + fwd * 4) + Math.cos(p.yaw) * strafe * 4) * dt;
      p.pos.z += (dirZ * (sp * 0.6 + fwd * 4) - Math.sin(p.yaw) * strafe * 4) * dt;
    }
    p.pos.y += p.vel.y * dt;
    const ground = terrainHeight(p.pos.x, p.pos.z);
    if (p.pos.y <= ground + 0.1) {
      // Impact speed has to be read *before* the velocity is zeroed.
      const impact = Math.abs(p.vel.y);
      p.pos.y = ground;
      p.chute = "off";
      p.vel.set(0, 0, 0);
      p.grounded = true;
      this.fx.dustKick(p.pos);
      audio.footstep("grass", 1.4);
      // Hand the descent's arrival to the 5B landing model: the drop is the first
      // landing of the match and should feel like the rest of them.
      this.player.landFromDrop(impact, this.playerHooks);
      if (this.dropWindLoop) { this.dropWindLoop.stop(); this.dropWindLoop = null; }
      this.setPhase("combat");
      this.zone.wall.visible = true;
      this.announce("WEAPONS FREE", "Loot up — the zone is collapsing", "warn");
      audio.zoneWarn();
    }
    // teammates drop with player
    for (const b of this.bots.bots) {
      if (b.friendly && b.state === "drop") {
        b.destination.set(p.pos.x + (this.rng() - 0.5) * 18, 0, p.pos.z + (this.rng() - 0.5) * 18);
      }
    }
  }

  private jumpFromPlane() {
    if (this.insertion) this.insertion.jumped = true;
    this.player.chute = "freefall";
    this.player.vel.set(0, -8, 0);
    this.player.pos.copy(this.plane.position);
    // Head for the chosen drop point: the exit velocity is aimed rather than
    // dropped straight down, which is what makes the map marker meaningful.
    if (this.dropPointX !== null && this.dropPointZ !== null) {
      const dx = this.dropPointX - this.player.pos.x;
      const dz = this.dropPointZ - this.player.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 1) {
        this.player.yaw = Math.atan2(-dx, -dz);
        this.player.vel.x = (dx / d) * 12;
        this.player.vel.z = (dz / d) * 12;
      }
    }
    this.setPhase("drop");
    audio.jumpPlane();
    if (this.planeLoop) { this.planeLoop.stop(); this.planeLoop = null; }
    if (this.cabinLoop) { this.cabinLoop.stop(); this.cabinLoop = null; }
    this.dropWindLoop = audio.startWindRush();
    // teammates jump too
    for (const b of this.bots.bots) {
      if (b.friendly) {
        b.pos.copy(this.plane.position);
        b.pos.y -= 5 + this.rng() * 10;
        b.state = "drop";
      }
    }
  }

  private updateBots(dt: number) {
    this.bots.update(dt, this.world, this.botHooks, this.sensors, this.time, this.camera.position);
    // sweep silent deaths (bleedout expiry inside Bot.update)
    for (const b of this.bots.bots) {
      if (!b.alive && !b.deathProcessed) {
        b.deathProcessed = true;
        this.dropBotLoot(b);
        this.emitKillfeed("WARZONE", b.name, "BLEED OUT", false);
        if (b.friendly) this.announce("SQUADMATE K.I.A.", b.name, "warn");
      }
    }
    // zone damage tick (0.5s)
    this.zoneTickAcc += dt;
    if (this.zoneTickAcc > 0.5) {
      this.zoneTickAcc = 0;
      for (const b of this.bots.bots) {
        if (!b.alive || b.state === "drop") continue;
        if (this.zone.isOutside(b.pos.x, b.pos.z)) {
          const res = b.takeDamage(this.zone.dps() * 0.5);
          if (res.died) this.onBotKilled(b, {}, false);
        }
      }
      if (!this.player.dead && this.phase === "combat" && this.zone.isOutside(this.player.pos.x, this.player.pos.z)) {
        // A working filter cuts gas damage to 15 %; that is the mask's whole job.
        const zoneDmg = this.zone.dps() * 0.5 * this.gasScale;
        this.recordDamage("THE ZONE", zoneDmg);
        const res = this.player.applyDamage(zoneDmg);
        if (res.died) {
          this.onPlayerDeath({ killer: "THE ZONE", weapon: null, headshot: false });
        }
      }
    }
    // storm lightning
    if (this.weatherKind === "rain" && this.weatherNow.rainLevel > 0.4 && Math.random() < dt * 0.025) {
      this.sky.flash();
      audio.thunder();
      // Without this the only cue for thunder is audio (task 3.5 subtitles).
      this.callout("thunder", undefined, 2);
    }
  }
  private zoneTickAcc = 0;
  private lastSlot = -1;

  private updateZone(dt: number) {
    const ev = this.zone.update(dt);
    if (ev.started) {
      audio.zoneWarn();
      this.announce("ZONE COLLAPSING", "Get to the safe area", "warn");
      this.callout("zone-closing", `SAFE ZONE ${Math.round(this.zone.distToEdge(this.player.pos.x, this.player.pos.z))} M`);
    }
    if (ev.closed) {
      this.announce("NEW SAFE ZONE", "Check your map", "info");
      // The two late buy stations open when the third circle closes (task 5E).
      if (this.zone.phase >= 3 && this.stations) {
        this.stations.dispose();
        this.stations = new StationProps(activeSites(this.zone.phase));
        this.scene.add(this.stations.group);
      }
      // supply drop chance
      if (this.rng() < 0.75 && this.phase === "combat") {
        const ang = this.rng() * Math.PI * 2;
        const rr = Math.sqrt(this.rng()) * this.zone.radius * 0.55;
        const x = this.zone.center.x + Math.cos(ang) * rr;
        const z = this.zone.center.y + Math.sin(ang) * rr;
        this.loot.spawnSupplyCrate(x, z, 170);
        audio.dropPlane();
        this.announce("SUPPLY DROP INBOUND", "Marked with red smoke", "good");
        this.callout("supply", `${this.bearingTo(x, z)} · RED SMOKE`);
        audio.distantShot(new THREE.Vector3(x, 200, z));
      }
    }
  }

  /**
   * 5J: turns the per-frame vehicle events into sound and particles.
   *
   * The vehicles themselves never touch audio or the FX pool — they publish what
   * happened (`VehicleEvents`) and this translates it. That is what lets the
   * head-less soak drive a hull through a whole drift without a browser.
   */
  private updateVehicleEvents(dt: number): void {
    this.skidT = Math.max(0, this.skidT - dt);
    for (const v of this.vehicles.vehicles) {
      const e = v.events;
      if (e.horn) audio.horn();
      if (e.fuseStarted) audio.detonationWarning();
      if (e.detonated) this.explodeVehicle(v, { player: false });
      if (v.stage === 1 && !v.dead) {
        if (this.rng() < dt * 6) this.fx.vehicleSmoke(v.pos, 0.5);
      } else if (v.stage >= 2 && !v.dead) {
        if (this.rng() < dt * 14) this.fx.vehicleFire(v.pos);
      }
      if (e.slip > VEHICLE.drift.smokeSlip) {
        const right = this.tmpV3.set(Math.cos(v.heading), 0, -Math.sin(v.heading));
        this.fx.tyreSmoke(v.pos, e.slip, right);
        if (this.skidT === 0) {
          audio.skid(clamp(e.slip / 10, 0.2, 1));
          this.skidT = 0.16;
        }
      }
      if (e.boosting && this.rng() < dt * 30) {
        const back = this.tmpV3.set(-Math.sin(v.heading), 0.04, -Math.cos(v.heading));
        this.fx.boostFlame(this.tmpV.copy(v.pos).setY(v.pos.y + 0.55), back);
      }
    }
    for (const boat of this.boats.boats) {
      const e = boat.events;
      if (e.horn) audio.horn();
      if (e.detonated) this.explodeBoat(boat);
    }
  }

  /** A destroyed boat's blast: same shape as a vehicle's, on the waterline. */
  private explodeBoat(boat: Boat): void {
    const at = this.tmpV.copy(boat.pos).setY(boat.pos.y + 0.8);
    this.explosionAt(at, 9, { player: false });
    if (this.drivenBoat === boat) {
      const res = this.player.applyDamage(110);
      this.recordDamage("BOAT EXPLOSION", 110);
      if (res.died) this.onPlayerDeath({ killer: "YOUR BOAT", weapon: null, headshot: false });
    }
  }

  /**
   * Fires a mounted gun.
   *
   * `shots` comes from the hull's own accumulator, so the rate is exactly the
   * spec's rpm at any frame rate. Aim is the player's camera with the gun's
   * spread, and damage is flat with no range falloff inside `gun.range`.
   */
  private fireMountedGun(
    origin: THREE.Vector3,
    hull: Vehicle | Boat,
    shots: number,
    gun: { readonly rpm: number; readonly damage: number; readonly range: number; readonly spread: number },
  ): void {
    if (shots <= 0) return;
    const start = this.tmpV.set(origin.x, origin.y + 2.35, origin.z);
    const base = this.tmpV2
      .set(0, 0, -1)
      .applyEuler(this.camAimEuler.set(this.player.pitch, this.player.yaw, 0, "YXZ"));
    for (let i = 0; i < shots; i += 1) {
      const dir = this.tmpV3.copy(base);
      dir.x += (this.rng() - 0.5) * gun.spread * 2;
      dir.y += (this.rng() - 0.5) * gun.spread * 2;
      dir.z += (this.rng() - 0.5) * gun.spread * 2;
      dir.normalize();
      this.mountedRound(start, dir, gun.damage, gun.range);
    }
    this.fx.muzzle(start, true, false);
    audio.gunshot("lmg", hull.pos);
    this.suppressAlongRay(start, base, null);
    this.bots.hearGunshot(origin.x, origin.z, PERCEPTION.heavyGunshotRadius);
  }

  /** One mounted-gun round: world, bots, and the explosive chain. */
  private mountedRound(origin: THREE.Vector3, dir: THREE.Vector3, damage: number, range: number): void {
    const wHit = this.world.raycast(origin, dir, range);
    let bestT = wHit.t;
    let hitBot: Bot | null = null;
    let hitVehicle: Vehicle | null = null;
    let explosive: { hp: number; dead: boolean; pos: THREE.Vector3; aabb: { min: THREE.Vector3; max: THREE.Vector3 } } | null = null;
    for (const b of this.bots.nearby(origin.x, origin.z, Math.min(bestT, range), this.botQueryScratch)) {
      if (!b.alive || b.downed) continue;
      const head = this.tmpV.set(b.pos.x, b.pos.y + 1.52, b.pos.z);
      const th = raySphere(origin, dir, head, 0.24, bestT);
      if (th < bestT) {
        bestT = th;
        hitBot = b;
        continue;
      }
      const chest = this.tmpV.set(b.pos.x, b.pos.y + 1.05, b.pos.z);
      const tc = raySphere(origin, dir, chest, 0.42, bestT);
      if (tc < bestT) {
        bestT = tc;
        hitBot = b;
      }
    }
    for (const v of this.vehicles.vehicles) {
      if (v.dead) continue;
      const hit = raySphere(origin, dir, this.tmpV.copy(v.pos).setY(v.pos.y + 1), 1.6, bestT);
      if (hit < bestT) {
        bestT = hit;
        hitVehicle = v;
        hitBot = null;
      }
    }
    for (const ex of this.world.explosives) {
      if (ex.dead) continue;
      const hit = raySphere(origin, dir, ex.pos, 0.6, bestT);
      if (hit < bestT) {
        bestT = hit;
        explosive = ex;
        hitBot = null;
        hitVehicle = null;
      }
    }
    const point = this.tmpV2.copy(origin).addScaledVector(dir, bestT);
    if (hitBot !== null) {
      this.fx.impactOn(point, hitBot.armor > 0 ? "armor" : "flesh");
      const res = hitBot.takeDamage(damage);
      if (res.died) this.onBotKilled(hitBot, { player: true }, false);
      this.stats.shotsHit += 1;
      return;
    }
    if (hitVehicle !== null) {
      this.fx.impactOn(point, "metal");
      hitVehicle.damage(damage);
      return;
    }
    if (explosive !== null) {
      this.fx.impactOn(point, "metal");
      explosive.hp -= damage;
      if (explosive.hp <= 0) this.detonateBarrel(explosive, { player: true });
      return;
    }
    if (bestT < range) this.fx.impactOn(point, wHit.aabb !== undefined ? "concrete" : "dirt");
  }

  private updateSupply(dt: number) {
    // Every landed crate breathes smoke; the tall red pillar is emitted at a
    // slower cadence so the column reads as a column instead of a cloud.
    for (const c of this.loot.activeCrates()) {
      if (Math.random() < dt * 6) this.fx.supplySmoke(c.pos);
      if (Math.random() < dt * 1.6) this.fx.supplySmoke(c.pos, true);
    }
  }

  // ambient distant fights to thin the lobby
  private updateSkirmish(dt: number) {
    this.skirmishT -= dt;
    if (this.skirmishT > 0) return;
    this.skirmishT = 7 + this.rng() * 6;
    const far = this.bots.bots.filter(
      (b) => b.alive && !b.friendly && b.state !== "drop" && b.pos.distanceTo(this.player.pos) > 170
    );
    if (far.length < 2) return;
    const a = pick(this.rng, far);
    const b = pick(this.rng, far.filter((x) => x.team !== a.team));
    if (!a || !b) return;
    audio.distantShot(a.pos);
    const dmg = 20 + this.rng() * 90;
    const res = b.takeDamage(dmg);
    if (res.died) {
      this.onBotKilled(b, { bot: a }, this.rng() < 0.2);
    }
  }

  /**
   * Drives time-based contracts (currently SURVIVOR: stay alive for 3:00).
   *
   * Progress is only committed for contracts still open, and the HUD event is
   * throttled to once a second so a 60 fps tick does not flood React.
   */
  private updateContractsPassive(dt: number) {
    // MOST WANTED only runs while the player is alive and actually marked; the
    // timer freezes during the insertion and after death rather than resetting.
    const wanted = this.contracts.some((c) => c.id === "mostWanted" && !c.done);
    this.wanted = wanted && this.phase === "combat" && !this.player.dead;
    const step = tickContracts(this.contracts, this.phase === "combat" ? dt : 0, { wanted: this.wanted });
    this.contracts = step.contracts;
    for (const c of step.completed) this.rewardContract(c);

    this.contractTickAcc += dt;
    if (step.completed.length > 0 || this.contractTickAcc >= 1) {
      this.contractTickAcc = 0;
      this.emit({ type: "contract", contracts: this.contracts });
    }
  }

  /**
   * Cycles the spectate camera through living squadmates.
   * Bound to Q/E and the arrow keys, and to the HUD buttons.
   */
  cycleSpectate(step: number): void {
    if (this.phase !== "spectate") return;
    const alive = this.aliveSquadmates();
    if (alive.length === 0) {
      this.finishMatch(false);
      return;
    }
    const current = this.spectateTarget ? alive.indexOf(this.spectateTarget) : -1;
    const next = (current + step + alive.length) % alive.length;
    this.spectateTarget = alive[next];
    this.announce("SPECTATING", alive[next].name, "info");
  }

  /** Leaves spectating and shows the result screen. */
  exitSpectate(): void {
    if (this.phase !== "spectate") return;
    this.finishMatch(false);
  }

  private acquireSpectate() {
    if (this.spectateTarget && this.spectateTarget.alive) return;
    const alive = this.aliveSquadmates();
    this.spectateTarget = alive.length > 0 ? alive[0] : null;
  }

  /**
   * Everything the insertion HUD needs, or `null` outside the insertion.
   *
   * The read-out is derived, never stored: one clock in `insertion.ts` feeds the
   * plane, the camera and this object, so they cannot disagree.
   */
  private insertionReadout(): InsertionReadout | null {
    const ins = this.insertion;
    if (!ins || (this.phase !== "infil" && this.phase !== "drop")) return null;
    const win = jumpWindow(ins.path, ins.t);
    const alt = this.phase === "infil" ? altimeter(ins.path, ins.t) : Math.max(0, this.player.pos.y);
    const spd = this.phase === "infil" ? airspeed(ins.path, ins.t) : Math.abs(this.player.vel.y);
    let targetDist: number | null = null;
    if (this.dropPointX !== null && this.dropPointZ !== null) {
      targetDist = Math.round(
        Math.hypot(this.dropPointX - this.player.pos.x, this.dropPointZ - this.player.pos.z),
      );
    }
    return {
      alt: Math.round(alt * 10) / 10,
      spd: Math.round(spd * 10) / 10,
      hdg: normaliseDeg(headingOf(ins.path) + (this.phase === "drop" ? (this.player.yaw * 180) / Math.PI : 0)),
      view: insertionView(ins.t),
      canJump: win.open,
      closing: win.closing,
      windowProgress: win.progress,
      secondsLeft: Math.round(win.secondsLeft * 10) / 10,
      targetDist,
      targetEta: dropEta(alt),
    };
  }

  /**
   * Marks a drop point on the tactical map (task 5D).
   *
   * Clamped to the island: a click in the sea would aim the jump at water the
   * game treats as an instant death plane.
   */
  setDropPoint(x: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const r = Math.hypot(x, z);
    const maxR = 520;
    const k = r > maxR ? maxR / r : 1;
    this.dropPointX = Math.round(x * k);
    this.dropPointZ = Math.round(z * k);
    if (this.insertion) {
      this.insertion.targetX = this.dropPointX;
      this.insertion.targetZ = this.dropPointZ;
    }
    if (this.phase === "infil" || this.phase === "drop") {
      const d = Math.round(
        Math.hypot(this.dropPointX - this.player.pos.x, this.dropPointZ - this.player.pos.z),
      );
      this.announce("DROP POINT SET", `${d} m — ${dropEta(Math.max(0, this.player.pos.y)).toFixed(1)}s TO GROUND`, "info");
      audio.uiClick();
    }
  }

  /** Clears the pre-jump marker. */
  clearDropPoint(): void {
    this.dropPointX = null;
    this.dropPointZ = null;
    if (this.insertion) {
      this.insertion.targetX = null;
      this.insertion.targetZ = null;
    }
  }

  // ============================================================
  // CAMERA
  // ============================================================
  private renderCamera(dt: number) {
    const p = this.player;
    this.camShake = damp(this.camShake, 0, 6, dt);
    // Shake magnitude is the event strength times the player's preference; the
    // jitter itself comes from the match RNG so a replay shakes identically.
    const shakeAmt = this.camShake * this.shakeScale() * CAMERA_SHAKE_GAIN;
    const shakeX = (this.rng() - 0.5) * shakeAmt * 0.05;
    const shakeY = (this.rng() - 0.5) * shakeAmt * 0.05;

    if (this.phase === "menu") {
      this.camera.fov = damp(this.camera.fov, 62, 4, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.phase === "infil") {
      // Three shots, cut by `insertion.ts`: the cabin interior, the ramp, and a
      // wing view that shows the island scrolling past. The island is the point.
      const view = insertionView(this.insertion?.t ?? 0);
      const fwd = this.camB.copy(this.planeDir).setY(0).normalize();
      if (view === "cabin") {
        const local = this.camA.set(0, 1.05, -10.5).applyQuaternion(this.plane.quaternion);
        this.camera.position.copy(this.plane.position).add(local);
        this.camera.quaternion.copy(this.plane.quaternion);
        this.camera.fov = damp(this.camera.fov, 76, 3, dt);
      } else if (view === "ramp") {
        const local = this.camA.set(0, 3.4, -24).applyQuaternion(this.plane.quaternion);
        this.camera.position.copy(this.plane.position).add(local);
        const look = this.camC.copy(this.plane.position).addScaledVector(fwd, 42).setY(this.plane.position.y - 6);
        this.camera.lookAt(look);
        this.camera.fov = damp(this.camera.fov, 70, 3, dt);
      } else {
        const local = this.camA.set(-16.5, 2.6, -1.5).applyQuaternion(this.plane.quaternion);
        this.camera.position.copy(this.plane.position).add(local);
        const look = this.camC.copy(this.plane.position).addScaledVector(fwd, 26);
        this.camera.lookAt(look);
        this.camera.fov = damp(this.camera.fov, 64, 3, dt);
      }
      this.camera.updateProjectionMatrix();
      this.vm.root.visible = false;
      audio.setListener(this.camera.position, 0);
      return;
    }

    if (this.phase === "dead") {
      // Hold the death view: a slow settle onto the ground sells the kill
      // without costing a cutscene, and it keeps the card's backdrop readable.
      const eye = p.eyePos;
      this.camera.position.set(eye.x, eye.y + 0.35, eye.z);
      this.camera.fov = damp(this.camera.fov, this.settings.fov, 5, dt);
      this.camera.rotation.set(
        p.pitch - 0.18 + shakeX,
        p.yaw + shakeY,
        0,
        "YXZ",
      );
      this.camera.updateProjectionMatrix();
      this.vm.root.visible = false;
      audio.setListener(this.camera.position, p.yaw);
      return;
    }

    if (this.phase === "spectate") {
      this.acquireSpectate();
      const t = this.spectateTarget;
      if (t) {
        const behind = this.camA.set(Math.sin(t.yaw + Math.PI), 0, Math.cos(t.yaw + Math.PI));
        const target = this.camB.set(t.pos.x, t.pos.y + 2.6, t.pos.z).addScaledVector(behind, 4.2);
        this.camera.position.lerp(target, 1 - Math.exp(-6 * dt));
        this.camera.lookAt(t.pos.x, t.pos.y + 1.4, t.pos.z);
      }
      return;
    }

    // driving (5J): the third-person chase rig
    if (this.drivenVehicle !== null || this.drivenBoat !== null) {
      p.yaw -= this.input.lookDX * 0.0021;
      p.pitch = clamp(p.pitch - this.input.lookDY * 0.0021, -0.8, 0.6);
      const hull = this.drivenVehicle ?? this.drivenBoat!;
      const water = this.drivenBoat !== null;
      // Turn look-ahead: the boom leads by the *hull's* yaw rate, smoothed, so
      // a corner opens before the vehicle reaches it and a jink does not whip.
      // Shortest signed arc, so a wrap from π to -π is not a spike.
      let delta = (hull.heading - this.camHullHeading) % (Math.PI * 2);
      if (delta > Math.PI) delta -= Math.PI * 2;
      if (delta < -Math.PI) delta += Math.PI * 2;
      const rate = dt > 1e-4 ? delta / dt : 0;
      this.camHullHeading = hull.heading;
      this.camYawRate = damp(this.camYawRate, rate, 10, dt);
      const targetYaw = hull.heading + Math.PI;
      const fov = this.chase.update(
        dt,
        {
          x: hull.pos.x,
          y: hull.pos.y,
          z: hull.pos.z,
          heading: hull.heading,
          speed: hull.speed,
          yawRate: this.camYawRate,
          boosting: this.drivenVehicle !== null && this.drivenVehicle.boostActive,
          water,
        },
        this.camera,
        this.world,
        this.settings.fov,
        clamp(p.yaw - targetYaw, -2.2, 2.2) * 0.35,
        p.pitch,
      );
      this.camera.fov = damp(this.camera.fov, fov, 6, dt);
      this.camera.updateProjectionMatrix();
      audio.setListener(this.camera.position, p.yaw);
      return;
    }

    // first person (combat / drop / downed)
    const eye = p.eyePos;
    // Freefall widens the lens with speed (task 5D); everything else uses the
    // player's FOV. The warp is capped at +9° in `insertion.ts`.
    if (this.phase === "drop" && p.chute === "freefall") {
      const fall = Math.abs(p.vel.y);
      const warp = freefallFov(this.settings.fov, fall);
      this.camera.fov = damp(this.camera.fov, warp, 3, dt);
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.copy(eye);
    if (p.chute === "chute") this.camera.position.y += 0.4;
    const dip = p.getLandDip();
    this.camera.position.y -= dip * 0.35;
    // Punch + sway are camera-only: the shot cone uses the unswayed aim, so
    // what the frame does can never move the crosshair off the target.
    this.camera.rotation.set(
      p.pitch + p.recoilP + p.punchP + p.swayPitch + shakeX,
      p.yaw + p.recoilY + p.punchY + p.swayYaw + shakeY,
      p.punchRoll,
      "YXZ",
    );
    // subtle roll while strafing
    const strafe = (held(this.input.keys, this.binds, "right") ? 1 : 0) - (held(this.input.keys, this.binds, "left") ? 1 : 0);
    // A slide rolls the camera a few degrees, which is what makes speed read.
    const slideRoll = p.sliding ? -0.05 : 0;
    this.camera.rotation.z = damp(this.camera.rotation.z, p.punchRoll + slideRoll - strafe * 0.008, 8, dt);
    // FOV: the optic decides how much of the scene the sight picture owns.
    const baseFov = this.settings.fov;
    const optic = opticFor(p.weaponClass, p.opticId);
    const adsFovDeg = adsFov(baseFov, opticMagnification(p.opticId, p.weaponClass));
    const hipFov = p.chute === "freefall" ? baseFov + 14 : baseFov;
    const targetFov = lerp(hipFov, adsFovDeg, p.adsAmt * (p.chute === "freefall" ? 0 : 1));
    this.camera.fov = damp(this.camera.fov, targetFov, 10, dt);
    this.camera.updateProjectionMatrix();
    // The sight picture's reticle scale follows the optic and the setting.
    this.opticFx = { spec: optic, ads: p.adsAmt, scale: this.settings.reticleScale };
    // Parallax needs a *velocity*, not a position: damp the raw look delta so a
    // flick drags the reticle a few pixels and a hold lets it settle.
    this.opticPX = damp(this.opticPX, clamp(this.input.lookDX * 0.08, -1, 1), 10, dt);
    this.opticPY = damp(this.opticPY, clamp(this.input.lookDY * 0.08, -1, 1), 10, dt);
    // hide viewmodel in drop & spectate
    this.vm.root.visible = p.chute === "off" && this.phase === "combat";
    audio.setListener(this.camera.position, p.yaw);
  }

  /**
   * The camera as a basis, for HUD projection (task 5C).
   *
   * Damage numbers are DOM nodes, so they need the same world→screen maths the
   * renderer uses without reaching into `three` from React. This returns a plain
   * snapshot the pure `lib/project.ts` helper can consume.
   */
  cameraFrame(): ViewFrame {
    this.camera.updateMatrixWorld();
    const e = this.camera.matrixWorld.elements;
    return {
      position: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      // Column 2 of the world matrix is the camera's −Z (it looks down −Z), so
      // the forward vector is its negation.
      forward: { x: -e[8], y: -e[9], z: -e[10] },
      right: { x: e[0], y: e[1], z: e[2] },
      up: { x: e[4], y: e[5], z: e[6] },
      fovDeg: this.camera.fov,
      aspect: this.camera.aspect,
    };
  }

  // ============================================================
  // HUD
  // ============================================================
  private emitHud() {
    const p = this.player;
    const w = p.weapon;
    const def = w ? WEAPONS[w.defId] : null;
    const zoneT = this.zone.timeLabel();
    const aliveBots = this.bots.bots.filter((b) => b.alive).length;
    const teams = new Set<number>();
    for (const b of this.bots.bots) if (b.alive) teams.add(b.team);
    if (!p.dead) teams.add(0);
    const it = this.phase === "combat" ? this.loot.findNearest(p.eyePos, 2.6) : null;
    const crate = this.phase === "combat" ? this.loot.findCrate(p.pos, 3.2) : null;
    const nearV = this.phase === "combat" ? this.vehicles.nearest(p.pos, 3.6) : null;
    const nearBoat = this.phase === "combat" ? this.boats.nearest(p.pos, 4.6) : null;
    const downedMate = this.phase === "combat"
      ? this.bots.bots.find((b) => b.friendly && b.alive && b.downed && b.pos.distanceTo(p.pos) < 2.6)
      : null;
    let interacting: string | null = null;
    const station = this.phase === "combat" && !this.stationOpen
      ? nearestSite(p.pos.x, p.pos.z, STATION_RADIUS, activeSites(this.zone.phase))
      : null;
    if (station) interacting = "E — BUY STATION";
    else if (crate) interacting = "E — OPEN SUPPLY DROP";
    else if (it) interacting = `E — TAKE ${it.label}`;
    if (this.drivenVehicle !== null) interacting = "F — EXIT VEHICLE";
    else if (this.drivenBoat !== null) interacting = "F — LEAVE THE HELM";
    else if (downedMate) interacting = this.reviveTarget ? `REVIVING… ${Math.round((this.reviveT / 3.5) * 100)}%` : "F — REVIVE SQUADMATE";
    else if (nearV) interacting = `F — DRIVE ${nearV.spec.label}`;
    else if (nearBoat) interacting = "F — BOARD PATROL BOAT";

    // The ring, the fuse text and the over-cook warning are all driven by this
    // one readout, so the HUD cannot disagree with the throwable.
    const readout = throwReadout(this.grenadeKind, this.cooking, this.cookT);
    // 5J: one hull to describe, whichever kind it is.
    const hull = this.drivenVehicle ?? this.drivenBoat;
    const hullStage = hull ? hullStageOf(hull) : 0;
    const hullSeatIndex = hull ? hull.seat : 0;
    const hullSeat = hull
      ? this.drivenVehicle !== null
        ? seatLabel(hullSeatIndex, this.drivenVehicle.spec)
        : hullSeatIndex === 0 ? "HELM" : hullSeatIndex === 1 ? "THWART" : "PINTLE GUN"
      : "";
    const hullLabel = this.drivenVehicle !== null
      ? this.drivenVehicle.spec.label
      : this.drivenBoat !== null ? "COASTAL PATROL BOAT" : "";
    const hud: HudState = {
      phase: this.phase,
      hp: Math.max(0, Math.round(p.hp)),
      maxHp: p.maxHp,
      armor: Math.round(p.armor),
      maxArmor: p.maxArmor,
      plates: p.plates,
      bandages: p.bandages,
      medkits: p.medkits,
      grenades: p.grenades,
      weaponName: def ? def.name : "UNARMED",
      weaponRarity: w ? w.rarity : ("common" as Rarity),
      magAmmo: w ? w.magAmmo : 0,
      magSize: w ? magSizeWith(def!, w.attachments.mag) : 0,
      reserveAmmo: def ? p.reserve[def.caliber] : 0,
      slotIndex: p.slot,
      slots: p.weapons.map((sw, i) => ({
        name: sw ? WEAPONS[sw.defId].name : "—",
        rarity: (sw ? sw.rarity : "common") as Rarity,
        active: i === p.slot,
      })),
      reloading: p.reloading > 0,
      aliveCount: aliveBots + (p.dead ? 0 : 1),
      teamCount: teams.size,
      kills: p.kills,
      zonePhase: this.zone.phase + 1,
      zoneState: zoneT.state,
      zoneTime: zoneT.t,
      zoneDist: Math.round(this.zone.distToEdge(p.pos.x, p.pos.z)),
      inZone: !this.zone.isOutside(p.pos.x, p.pos.z),
      compass: p.yaw,
      interacting,
      healing: this.reviveTarget ? "REVIVING" : p.healKind ? p.healKind.toUpperCase() : null,
      healProgress: this.reviveTarget
        ? this.reviveT / 3.5
        : p.healKind
          ? 1 - p.healTimer / p.healTotal
          : 0,
      inVehicle: this.drivenVehicle !== null || this.drivenBoat !== null,
      vehicleHp: hull
        ? Math.max(0, Math.round((hull.hp / hull.maxHp) * 100))
        : 0,
      vehicleKind: this.drivenVehicle !== null ? this.drivenVehicle.kind : this.drivenBoat !== null ? "boat" : "",
      vehicleLabel: hull ? hullLabel : "",
      boost: this.drivenVehicle !== null ? this.drivenVehicle.boostCharge : 0,
      boostActive: this.drivenVehicle !== null && this.drivenVehicle.boostActive,
      vehicleStage: hull ? hullStage : 0,
      seat: hull ? hullSeat : "",
      seatIndex: hull ? hullSeatIndex : 0,
      onGun: this.drivenVehicle !== null ? this.drivenVehicle.onGun : this.drivenBoat !== null ? this.drivenBoat.onGun : false,
      fuseLeft: hull ? hull.fuse : 0,
      radioStation: this.radioStation,
      speed: hull ? Math.abs(hull.speed) * 3.6 : Math.hypot(p.vel.x, p.vel.z) * 3.6,
      altitude: Math.round(p.pos.y - terrainHeight(p.pos.x, p.pos.z)),
      canJump: this.canJump && this.phase === "infil",
      parachute: p.chute !== "off" && this.phase === "drop",
      downed: p.downed,
      bleedout: Math.max(0, p.bleedout),
      beingRevived: this.bots.bots.some((b) => b.friendly && b.alive && b.state === "revive" && b.reviveTarget === "player"),
      spectating: this.phase === "spectate" ? this.spectateTarget?.name ?? null : null,
      spectate: this.spectateInfo(),
      // Threat is computed here, not stored: it is a pure function of the live
      // distance to the nearest hostile, so it cannot go stale.
      contracts: this.contracts.map((c) =>
        hasThreatMeter(c.id as ContractId) && !c.done
          ? { ...c, threat: threatLevel(this.nearestHostileDistance(c.id === "mostWanted")) }
          : c,
      ),
      mask: maskBar(p.mask),
      selfRevive: p.selfReviveProgress,
      selfReviveSeconds: p.selfReviving ? p.selfReviveSecondsLeft() : 0,
      finalCircle: aliveBots + (p.dead ? 0 : 1) <= 3 || this.zone.phase >= this.zone.phaseCount - 2,
      cash: this.ledger.cash,
      cashDelta: this.cashDelta,
      uav: this.uavT,
      airstrikeWarn: this.airstrike ? Math.max(0, this.airstrike.warn - this.airstrike.t) : 0,
      wanted: this.wanted,
      teammates: this.bots.bots
        .filter((b) => b.friendly)
        .map((b) => ({
          name: b.name,
          hp: Math.round(b.hp),
          alive: b.alive,
          downed: b.downed,
          role: b.role,
          isAi: true as const,
        })),
      squadPings: this.squadPings,
      hitmark: 0,
      headshotMark: false,
      adsZoom: p.adsAmt > 0.5 ? p.adsZoom() : 0,
      suppressed: !!w?.attachments.muzzle,
      breath: this.player.breath.amount,
      holdingBreath: this.player.breath.holding,
      inspect: this.player.getInspectProgress(),
      sprintLock: this.player.getSprintLock(),
      optic: {
        id: this.player.opticId,
        cls: this.player.weaponClass,
        ads: this.player.adsAmt,
        scale: this.settings.reticleScale,
        px: this.opticPX,
        py: this.opticPY,
      },
      stamina: this.player.stamina.amount,
      tacSprint: this.player.stamina.engaged,
      sliding: this.player.sliding,
      mantling: this.player.mantling,
      moveMode: this.player.moveMode,
      // ---- Phase 5C throwables ----
      grenadeKind: readout.kind,
      cook: readout.cook,
      cookMax: readout.cookMax,
      smoke: this.smokeAtAim(),
      flash: this.flashT,
      insertion: this.insertionReadout(),
      dropPoint: this.dropPointX !== null && this.dropPointZ !== null
        ? { x: this.dropPointX, z: this.dropPointZ }
        : null,
      lookMode: this.controls.mode,
      net: this.netActive
        ? { pingMs: this.netPingMs, humans: this.onlineHumans, peers: this.onlinePeers.length }
        : null,
      callouts: this.liveCallouts(),
      // ---- Phase 5H ----
      interiorPrompt: this.world.interiors?.nearest(p.pos.x, p.pos.y + 1, p.pos.z, 2.6)?.prompt ?? null,
      markers: this.projectMarkers(),
      pingWheel: this.pingWheelOpen,
      pingKind: this.pingWheelOpen ? this.pingKind : null,
      wetness: this.wetness.level,
    };
    this.emit({ type: "hud", hud });
  }

  /**
   * Live read-out for the spectator bar: who is being watched, their health,
   * kit and score, plus the surviving-team count the bar displays.
   */
  private spectateInfo(): SpectateInfo | null {
    if (this.phase !== "spectate") return null;
    const target = this.spectateTarget;
    if (!target) return null;
    const alive = this.aliveSquadmates();
    const index = alive.indexOf(target);
    const teamSet = new Set<number>();
    for (const b of this.bots.bots) if (b.alive) teamSet.add(b.team);
    return {
      name: target.name,
      hp: Math.max(0, Math.round(target.hp)),
      maxHp: 100,
      armor: Math.max(0, Math.round(target.armor)),
      weaponName: WEAPONS[target.weapon.defId].name,
      weaponRarity: target.weapon.rarity,
      kills: target.kills,
      downed: target.downed,
      index: index === -1 ? 1 : index + 1,
      total: Math.max(1, alive.length),
      teamsAlive: teamSet.size,
    };
  }

  // ============================================================
  // MAP RENDERING (minimap + big map)
  // ============================================================
  drawMap(ctx: CanvasRenderingContext2D, w: number, h: number, big: boolean) {
    const cv = this.world.mapCanvas;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(cv, 0, 0, w, h);
    const toPx = (x: number, z: number): [number, number] => [(x / 1200 + 0.5) * w, (z / 1200 + 0.5) * h];
    // Phase 5H: contours, building footprints and the sub-area vocabulary are
    // drawn under the tactical layer, so the rings and markers stay on top.
    this.drawCartography(ctx, w, h, big, toPx);
    // current zone (white)
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.lineWidth = big ? 3 : 1.5;
    ctx.beginPath();
    const [zx, zy] = toPx(this.zone.center.x, this.zone.center.y);
    ctx.arc(zx, zy, (this.zone.radius / 1200) * w, 0, Math.PI * 2);
    ctx.stroke();
    // next zone (blue)
    ctx.strokeStyle = "rgba(80,170,255,0.9)";
    ctx.beginPath();
    const [nx, ny] = toPx(this.zone.toCenter.x, this.zone.toCenter.y);
    ctx.arc(nx, ny, (this.zone.toRadius / 1200) * w, 0, Math.PI * 2);
    ctx.stroke();
    // pre-jump drop point (task 5D): drawn above the zone rings so it is never
    // hidden by them, and marked for the same reason 5H pings will be.
    if (this.dropPointX !== null && this.dropPointZ !== null) {
      const [dx, dy] = toPx(this.dropPointX, this.dropPointZ);
      ctx.strokeStyle = "#ffe14a";
      ctx.lineWidth = big ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(dx, dy, big ? 9 : 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(dx - 13, dy);
      ctx.lineTo(dx + 13, dy);
      ctx.moveTo(dx, dy - 13);
      ctx.lineTo(dx, dy + 13);
      ctx.stroke();
    }
    // buy stations (task 5E): amber diamonds, brighter while one is in reach
    const nearStation = nearestSite(this.player.pos.x, this.player.pos.z, STATION_RADIUS, activeSites(this.zone.phase));
    for (const site of activeSites(this.zone.phase)) {
      const [sx, sy] = toPx(site.x, site.z);
      const active = nearStation?.id === site.id;
      const r = active ? (big ? 7 : 4.5) : big ? 5 : 3.5;
      ctx.fillStyle = active ? "#ffd166" : "#b98a2e";
      ctx.beginPath();
      ctx.moveTo(sx, sy - r);
      ctx.lineTo(sx + r, sy);
      ctx.lineTo(sx, sy + r);
      ctx.lineTo(sx - r, sy);
      ctx.closePath();
      ctx.fill();
    }
    // cash bundles on the ground, as gold flecks
    if (this.cashProps) {
      ctx.fillStyle = "rgba(255,220,130,0.85)";
      for (const b of this.cashProps.bundles) {
        if (b.taken) continue;
        const [bx, by] = toPx(b.x, b.z);
        const s = b.tier === 3 ? 3 : b.tier === 2 ? 2.2 : 1.6;
        ctx.fillRect(bx - s / 2, by - s / 2, s, s);
      }
    }
    // UAV sweep: hostiles inside the reveal radius, for the duration of the pulse
    if (this.uavT > 0 && this.uavPulses > 0) {
      ctx.strokeStyle = "rgba(90,200,255,0.55)";
      ctx.lineWidth = 1;
      const [ux, uy] = toPx(this.player.pos.x, this.player.pos.z);
      ctx.beginPath();
      ctx.arc(ux, uy, (90 / 1200) * w, 0, Math.PI * 2);
      ctx.stroke();
      for (const b of this.bots.bots) {
        if (!b.alive || b.friendly) continue;
        if (b.pos.distanceTo(this.player.pos) > 90) continue;
        const [bx, by] = toPx(b.pos.x, b.pos.z);
        ctx.fillStyle = "#ff4d4d";
        ctx.beginPath();
        ctx.arc(bx, by, big ? 4 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // airstrike warning footprint
    if (this.airstrike) {
      const [ax, ay] = toPx(this.airstrike.x, this.airstrike.z);
      ctx.strokeStyle = "rgba(255,90,90,0.9)";
      ctx.lineWidth = big ? 2 : 1.2;
      ctx.beginPath();
      ctx.arc(ax, ay, (30 / 1200) * w, 0, Math.PI * 2);
      ctx.stroke();
    }
    // supply crates
    for (const c of this.loot.crates) {
      if (c.state !== "landed") continue;
      const [cx, cy] = toPx(c.pos.x, c.pos.z);
      ctx.fillStyle = "#ff7a2e";
      ctx.fillRect(cx - 3, cy - 3, 6, 6);
    }
    // vehicles and boats
    for (const boat of this.boats.boats) {
      if (boat.dead) continue;
      const [bx, bz] = toPx(boat.pos.x, boat.pos.z);
      ctx.fillStyle = "#6fd8e8";
      ctx.beginPath();
      ctx.arc(bx, bz, big ? 3.5 : 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const v of this.vehicles.vehicles) {
      if (v.dead) continue;
      const [vx, vy] = toPx(v.pos.x, v.pos.z);
      ctx.fillStyle = "#c8d8e8";
      ctx.beginPath();
      ctx.arc(vx, vy, big ? 3 : 2, 0, Math.PI * 2);
      ctx.fill();
    }
    // teammates
    for (const b of this.bots.bots) {
      if (!b.friendly || !b.alive) continue;
      const [bx, by] = toPx(b.pos.x, b.pos.z);
      ctx.fillStyle = b.downed ? "#ff9d2e" : "#3aff72";
      ctx.beginPath();
      ctx.arc(bx, by, big ? 4 : 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // player arrow
    const [px, py] = toPx(this.player.pos.x, this.player.pos.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-this.player.yaw);
    ctx.fillStyle = "#ffe14a";
    ctx.beginPath();
    ctx.moveTo(0, big ? -7 : -5);
    ctx.lineTo(big ? 5 : 3.5, big ? 6 : 4);
    ctx.lineTo(big ? -5 : -3.5, big ? 6 : 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    if (big) {
      // POI labels
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.font = "600 13px 'Rajdhani', sans-serif";
      ctx.textAlign = "center";
      for (const poi of POIS) {
        const [lx, ly] = toPx(poi.x, poi.z);
        ctx.fillText(poi.name, lx, ly - 6);
        ctx.fillRect(lx - 2, ly - 2, 4, 4);
      }
    }
  }

  // ============================================================
  // PHASE 5H — pings, interiors and the map's cartography
  // ============================================================

  /** Opens/closes the ping wheel (`X` by default). */
  togglePingWheel(): void {
    if (this.phase !== "combat" || this.player?.dead) return;
    this.pingWheelOpen = !this.pingWheelOpen;
  }

  /** Closes the wheel without placing a ping. */
  closePingWheel(): void {
    this.pingWheelOpen = false;
  }

  /** Highlights one of the four intents while the wheel is open. */
  setPingKind(kind: PingKind | null): void {
    if (kind === null) {
      this.pingWheelOpen = false;
      return;
    }
    this.pingKind = kind;
    this.pingWheelOpen = true;
  }

  /**
   * Places a ping of `kind` at the aim point and closes the wheel.
   *
   * Rate-limited by `canPing`, placed at the crosshair rather than at the
   * player's feet, and stamped with the sub-area name so a squadmate reads
   * "LOOT · 42 M · GANTRY CRANES" instead of a bare dot.
   */
  placePing(kind: PingKind = this.pingKind): boolean {
    if (this.phase !== "combat" || this.player?.dead) return false;
    if (!canPing(this.lastPingAt, this.time)) return false;
    const eye = this.player.eyePos;
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    // Cast to the world so the ping lands on the thing being looked at.
    const hit = this.world.raycast(eye, dir, 220);
    const distance = hit.t ?? 26;
    const point = pingPosition(
      { x: eye.x, y: eye.y, z: eye.z },
      { x: dir.x, y: dir.y, z: dir.z },
      Math.max(2, Math.min(distance, 220)),
    );
    const area = subAreaAt(point.x, point.z);
    addPing(this.pings, createPing(kind, point, "self", area?.name ?? ""));
    this.lastPingAt = this.time;
    this.pingWheelOpen = false;
    audio.uiClick();
    this.announce(pingLabel(kind), area?.name ?? `${Math.round(distance)} M`, "info");
    return true;
  }

  /** Live markers, in world order, aged out. Read by the HUD/React layer. */
  markers(): readonly ScreenMarker[] {
    return this.markerScratch;
  }

  /** Pings in their wire form, for the squad channel. */
  pingWire(): ReturnType<typeof toWire>[] {
    return this.pings.map((ping) => toWire(ping));
  }

  /** Seconds the wheel's cooldown still has to run (for the HUD). */
  pingCooldown(): number {
    const left = PING.cooldown - (this.time - this.lastPingAt);
    return left > 0 ? left : 0;
  }

  /**
   * Projects the ping list for the HUD.
   *
   * Occlusion is a single world raycast per marker, and only at the HUD's ~12 Hz
   * cadence — never per frame. The result is written into `markerScratch`, so a
   * busy squad does not allocate a marker list 60 times a second.
   */
  private projectMarkers(): ScreenMarker[] {
    if (this.pings.length === 0) {
      this.markerScratch.length = 0;
      return this.markerScratch;
    }
    const width = this.canvas.clientWidth || 1280;
    const height = this.canvas.clientHeight || 720;
    const cam = this.camera;
    const origin = cam.position;
    poolMarkers(
      this.pings,
      { x: origin.x, y: origin.y, z: origin.z },
      (v) => v.project(cam),
      { width, height },
      (ping) => {
        const dx = ping.x - origin.x;
        const dy = ping.y - origin.y;
        const dz = ping.z - origin.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 2) return 0;
        const dir = new THREE.Vector3(dx / dist, dy / dist, dz / dist);
        const hit = this.world.raycast(origin, dir, dist - 0.6);
        return hit.t !== null && hit.t < dist - 0.6 ? 1 : 0;
      },
      this.markerScratch,
    );
    return this.markerScratch;
  }

  // ------------------------------------------------------------
  // ladders (task 5H)
  // ------------------------------------------------------------

  /** Grabs the nearest ladder, or lets go. Called from the interact path. */
  private toggleLadder(): boolean {
    if (this.ladder !== null) {
      this.ladder = null;
      this.announce("RELEASED LADDER");
      return true;
    }
    const interiors = this.world.interiors;
    if (!interiors) return false;
    const p = this.player.pos;
    const node = interiors.nearest(p.x, p.y + 1, p.z, 2.6);
    if (node === null || node.kind !== "ladder") return false;
    const entry = interiors.ladders[node.index];
    if (entry === undefined) return false;
    this.ladder = { state: entry.state, x: entry.x, z: entry.z };
    audio.footstep("hard", 0.5);
    this.announce("LADDER — W TO CLIMB, S TO DESCEND");
    return true;
  }

  /**
   * Moves the player along the ladder.
   *
   * The brief asks the ladder to connect into 5B's movement rather than invent a
   * camera mode, so this drives the player's own `pos.y` and hands control back
   * the moment the top (or the ground) is reached.
   */
  private stepLadder(dt: number): void {
    const climb = this.ladder;
    if (climb === null) return;
    const p = this.player;
    if (p.dead || this.phase !== "combat") {
      this.ladder = null;
      return;
    }
    p.pos.x = climb.x;
    p.pos.z = climb.z;
    const up = this.input.keys.has(this.binds.forward);
    const down = this.input.keys.has(this.binds.back) || this.input.keys.has(this.binds.crouch);
    const step = stepLadder(climb.state, dt, up, down);
    climb.state = step.state;
    p.pos.y = step.y;
    p.vel.set(0, 0, 0);
    if (step.finished) {
      this.ladder = null;
      if (up) this.announce("ONTO THE LEDGE");
    }
  }

  // ------------------------------------------------------------
  // interiors: the interact path
  // ------------------------------------------------------------

  /**
   * Interact with the interior kit in reach. Returns true when it handled the
   * press, so `tryPickup` can fall through to the loot station logic.
   */
  private tryInterior(): boolean {
    const interiors = this.world.interiors;
    if (!interiors) return false;
    const p = this.player.pos;
    const node = interiors.nearest(p.x, p.y + 1, p.z, 2.6);
    if (node === null) return false;
    if (node.kind === "ladder") return this.toggleLadder();
    if (node.kind === "door") {
      const before = interiors.doors[node.index]?.state.open ?? false;
      interiors.actDoor(node.index, "toggle");
      audio.uiClick();
      this.announce(before ? "DOOR CLOSED" : "DOOR OPENED");
      return true;
    }
    if (node.kind === "chest") {
      const result = interiors.searchChest(node.index);
      if (result.opened) {
        audio.pickup();
        this.addCash("pickup2");
        this.announce("CHEST SEARCHED", "Cash inside");
      }
      return true;
    }
    return false;
  }

  /** Kicks the door in reach (the loud option, bound to the use key). */
  kickDoor(): boolean {
    const interiors = this.world.interiors;
    if (!interiors) return false;
    const p = this.player.pos;
    const node = interiors.nearest(p.x, p.y + 1, p.z, 2.6);
    if (node === null || node.kind !== "door") return false;
    interiors.actDoor(node.index, "kick");
    audio.footstep("hard", 1);
    this.announce("DOOR KICKED IN");
    return true;
  }

  /** Chains a barrel explosion over the world's explosive list (≤ 3 hops). */
  chainBarrels(from: { x: number; z: number }): number {
    const nodes = this.world.explosives.map((e, i) => ({
      id: `${i}`,
      x: e.pos.x,
      z: e.pos.z,
      alive: !e.dead,
    }));
    const plan = planChain(from, nodes);
    for (let hop = 0; hop < plan.order.length; hop += 1) {
      const node = plan.order[hop];
      const explosive = this.world.explosives[Number(node.id)];
      if (explosive === undefined || explosive.dead) continue;
      this.detonateBarrel(explosive, { player: true });
      void chainDamage(hop + 1);
    }
    return plan.hops;
  }

  // ------------------------------------------------------------
  // cartography (task 5H)
  // ------------------------------------------------------------

  /** Draws contours, footprints and sub-area names onto the tactical map. */
  private drawCartography(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    big: boolean,
    toPx: (x: number, z: number) => [number, number],
  ): void {
    if (this.contourCache === null) {
      this.contourCache = contourLines(terrainHeight, MAP_SIZE, big ? 96 : 48);
    }
    if (this.footprintCache === null) this.footprintCache = footprintsFrom(this.world.colliders);

    // Contours: thin, low-contrast, every fifth line heavier.
    ctx.save();
    ctx.lineWidth = big ? 1 : 0.6;
    for (const line of this.contourCache) {
      const major = Math.round(line.height) % 100 === 0;
      ctx.strokeStyle = major ? "rgba(255,240,200,0.34)" : "rgba(210,225,235,0.16)";
      ctx.beginPath();
      for (let i = 0; i + 1 < line.points.length; i += 2) {
        const [ax, ay] = toPx(line.points[i][0], line.points[i][1]);
        const [bx, by] = toPx(line.points[i + 1][0], line.points[i + 1][1]);
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
    }
    // Footprints: the colliders, drawn as hairlines so cover is legible.
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = big ? 1 : 0.5;
    for (const fp of this.footprintCache) {
      const [fx, fy] = toPx(fp.x - fp.w / 2, fp.z - fp.d / 2);
      ctx.strokeRect(fx, fy, (fp.w / MAP_SIZE) * w, (fp.d / MAP_SIZE) * h);
    }
    // Named sub-areas: only where the map has room for the name.
    if (big) {
      ctx.fillStyle = "rgba(200,225,240,0.55)";
      ctx.font = "500 9px 'Rajdhani', sans-serif";
      ctx.textAlign = "center";
      for (const area of visibleSubAreas(2)) {
        const [ax, ay] = toPx(area.x, area.z);
        ctx.fillText(area.name, ax, ay + 4);
      }
    }
    ctx.restore();
  }

  private announce(title: string, sub?: string, tone: "info" | "warn" | "good" = "info") {
    this.emit({ type: "announce", title, sub, tone });
  }

  /** True when the browser's default action for `code` must be suppressed. */
  private ownsKey(code: string): boolean {
    return (
      code === this.binds.jump ||
      code === this.binds.crouch ||
      code === this.binds.map ||
      code === this.binds.inventory ||
      // 5J: the driving keys are ours only while driving; owning them always is
      // harmless (none of them has a browser default in a canvas game) and it
      // keeps the horn from opening a browser menu on a rebound key.
      code === this.binds.handbrake ||
      code === this.binds.boost ||
      code === this.binds.horn ||
      code === this.binds.swapSeat ||
      code === this.binds.radio ||
      code === "Tab"
    );
  }

  /**
   * Posts a line to the accessibility subtitle strip.
   *
   * `minGap` throttles the chatty kinds (gunfire, thunder) so a firefight can
   * never push a [ZONE CLOSING] warning off the strip before it is read.
   */
  private callout(kind: CalloutKind, detail?: string, minGap = 0): void {
    const now = this.time;
    const last = this.calloutGate.get(kind) ?? -Infinity;
    if (now - last < minGap) return;
    this.calloutGate.set(kind, now);
    this.callouts.push({ id: this.calloutId++, kind, text: CALLOUT_LABELS[kind], detail, t: now });
    while (this.callouts.length > CALLOUT_LIMIT) this.callouts.shift();
  }

  /** Drops expired callouts (one filter per HUD tick, at ~12 Hz). */
  private liveCallouts(): CalloutLine[] {
    const cutoff = this.time - CALLOUT_TTL;
    if (this.callouts.length > 0 && this.callouts[0].t < cutoff) {
      this.callouts = this.callouts.filter((c) => c.t >= cutoff);
    }
    return this.callouts;
  }

  /** Compass bearing from the player to a point, for callout details. */
  private bearingTo(x: number, z: number): string {
    const dx = x - this.player.pos.x;
    const dz = z - this.player.pos.z;
    const deg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
    const names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    return names[Math.round(deg / 45) % 8];
  }
}
