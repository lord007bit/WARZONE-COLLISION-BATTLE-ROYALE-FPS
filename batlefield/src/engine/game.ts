// ============================================================
// WARZONE COLLISION — Master Game Engine & Renderer
// ============================================================
import * as THREE from "three";
import {
  AttachSlot, BotDifficultyPreset, Caliber, CompassBlip, ContractKind, ContractState,
  DeathInfo, GamePhase, HitmarkKind, HudSnapshot, InteractPrompt, InventorySnapshot,
  KillEntry, KillstreakKind, LoadoutSlot, MatchEndStats, MpPeer, RARITY_COLORS, Rarity,
  SettingsData, SpectateInfo, SquadMode, UIEvent, WeaponInstance, WeatherKind, WorldMarker,
} from "./types";
import {
  AMMO_MAX, ATTACHMENTS, BUYBACK_PRICE, BUY_CATALOG, CALIBER_LABELS, CAMOS, CLASS_LABELS,
  DEFAULT_LOADOUTS, WEAPONS, computeWeaponStats, xpForLevel,
} from "./weapons";
import {
  angleDamp, clamp, damp, dist2d, distPointToSegment, fmtTime, lerp, makeId, mulberry32,
  pick, rayAABB, raySphere,
} from "./math";
import { HALF_MAP, MAP_SIZE, POIS, isUnderground, poiNameAt, terrainHeight } from "./terrain";
import { BuyStationDef, ExplosiveProp, World } from "./world";
import { SkySystem, WEATHER_PRESETS } from "./sky";
import { EffectsSystem } from "./particles";
import { AirDrop, ContractPickup, EntityManager, LootCrate, LootItem, Vehicle, rollWeaponInstance } from "./entities";
import { BOT_CALLSIGNS, Bot, BotContext, BotTarget, BotTier, OperatorRig, SQUAD_COLORS, makeOperatorRig } from "./bots";
import { InputState, Player, PlayerCallbacks } from "./player";
import { ViewModel } from "./viewmodel";
import { SafeZone } from "./zone";
import { LoopHandle, sound } from "./audio";
interface Throwable {
  kind: "frag" | "smoke";
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  timer: number;
  mesh: THREE.Mesh;
  byPlayer: boolean;
  byBot?: Bot;
}
interface ShotBlip {
  x: number;
  z: number;
  t: number;
}
interface RemotePeerEntity {
  peer: MpPeer;
  rig: OperatorRig;
  pos: THREE.Vector3;
  targetPos: THREE.Vector3;
  yaw: number;
}
export interface StartMatchOptions {
  mode: SquadMode;
  loadouts: LoadoutSlot[];
  activeLoadoutIdx: number;
  seed?: number;
  weatherOverride?: string;
  botDifficulty?: BotDifficultyPreset;
  fillBots?: boolean;
  mp?: { code: string; playerId: string; myTeam: number };
}
export class WarzoneGame {
  canvas: HTMLCanvasElement;
  emit: (ev: UIEvent) => void;
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  world: World;
  sky: SkySystem;
  fx: EffectsSystem;
  entities: EntityManager;
  zone: SafeZone;
  player: Player;
  vm: ViewModel;
  settings: SettingsData;
  callsign = "VANGUARD";
  playerLevel = 1;
  playerXp = 0;
  phase: GamePhase = "menu";
  mode: SquadMode = "squad";
  loadouts: LoadoutSlot[] = DEFAULT_LOADOUTS;
  activeLoadoutIdx = 0;
  paused = false;
  uiBlocked = false; // true when inventory/map/buy/settings modal is open
  pointerLocked = false;
  private pointerLockFailed = false;
  private draggingLook = false;
  input: InputState = {
    keys: new Set(), justPressed: new Set(), lmb: false, rmb: false, lookDX: 0, lookDY: 0, wheel: 0,
  };
  bots: Bot[] = [];
  private botGroup = new THREE.Group();
  private throwables: Throwable[] = [];
  private shotBlips: ShotBlip[] = [];
  private peers = new Map<string, RemotePeerEntity>();
  private mp: { code: string; playerId: string; myTeam: number; seq: number; acc: number; outEvents: { type: string; data: Record<string, unknown> }[]; busy: boolean } | null = null;
  // Infil C-130 + player 3D parachute canopy + recon ring
  private plane = new THREE.Group();
  private planeProps: THREE.Object3D[] = [];
  private planeFrom = new THREE.Vector3();
  private planeTo = new THREE.Vector3();
  private planeT = 0;
  private planeDur = 28;
  private infilYaw = 0;
  private infilPitch = 0.28;
  private canJump = false;
  private playerChuteMesh = new THREE.Group();
  private reconRing: THREE.Mesh;
  private pingPos: THREE.Vector3 | null = null;
  private pingMesh: THREE.Mesh;
  // Match state
  private rng = mulberry32(12345);
  private time = 0;
  matchTime = 0;
  private lastFrame = 0;
  private raf = 0;
  private disposed = false;
  private hudAcc = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private fps = 60;
  private killSeq = 1;
  private totalTeams = 12;
  private matchEnded = false;
  private camShake = 0;
  private zoneTick = 0;
  private skirmishT = 6;
  private supplyT = 65;
  private freeLoadoutDropped = false;
  private weatherShiftDone = false;
  private stackAcc = 0;
  private uavTimer = 0;
  private driven: Vehicle | null = null;
  private vehicleCamThird = true;
  private vehicleOrbitYaw = 0;
  private reviveTarget: Bot | null = null;
  private reviveT = 0;
  private pendingLoadoutDrop: AirDrop | null = null;
  private contract: ContractState | null = null;
  private bountyBot: Bot | null = null;
  private scavCrate: LootCrate | null = null;
  private contractsDone = 0;
  private spectateId: string | null = null;
  private specYaw = 0;
  private specPitch = 0.3;
  private deathCamPos = new THREE.Vector3();
  private deathCamAngle = 0;
  private menuT = 0;
  private airstrikes: { pos: THREE.Vector3; dir: THREE.Vector3; timer: number; bombsLeft: number; interval: number }[] = [];
  // Audio loops
  private windLoop: LoopHandle | null = null;
  private rainLoop: LoopHandle | null = null;
  private planeLoop: LoopHandle | null = null;
  private engineLoop: LoopHandle | null = null;
  private tensionLoop: LoopHandle | null = null;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Vector3();
  private tmpCol = new THREE.Color();
  onMatchRecord: ((stats: MatchEndStats) => void) | null = null;
  constructor(canvas: HTMLCanvasElement, emit: (ev: UIEvent) => void, settings: SettingsData) {
    this.canvas = canvas;
    this.emit = emit;
    this.settings = { ...settings };
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: settings.quality !== "low",
      powerPreference: "high-performance",
    });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = settings.shadows && settings.quality !== "low";
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.camera = new THREE.PerspectiveCamera(settings.fov, 16 / 9, 0.12, 2800);
    this.scene.add(this.camera);
    this.scene.add(this.botGroup);
    this.world = new World();
    this.sky = new SkySystem(this.scene, this.renderer, settings.quality, settings.shadows, (g) => {
      this.world.mats?.setNightGlow(g);
    });
    this.fx = new EffectsSystem(this.scene, settings.quality);
    this.entities = new EntityManager(this.scene);
    this.zone = new SafeZone(this.scene);
    this.player = new Player();
    this.vm = new ViewModel();
    // Recon capture ring
    this.reconRing = new THREE.Mesh(
      new THREE.CylinderGeometry(5.5, 5.5, 2.2, 32, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    this.reconRing.visible = false;
    this.scene.add(this.reconRing);
    // 3D ping beacon pillar
    this.pingMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.35, 32, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    this.pingMesh.visible = false;
    this.scene.add(this.pingMesh);
    this.buildPlane();
    this.buildPlayerChute();
  }
  init() {
    this.applySettings(this.settings);
    this.world.build(this.settings.quality);
    this.scene.add(this.world.group);
    // Gorgeous golden-hour showcase in the lobby!
    this.sky.setWeather("dusk", true);
    this.world.mats.setNightGlow(WEATHER_PRESETS.dusk.nightGlow);
    this.attachEvents();
    this.resize();
    this.lastFrame = performance.now();
    this.setPhase("menu");
    this.loop();
    if (typeof window !== "undefined") {
      (window as unknown as Record<string, unknown>).__WC_GAME__ = this;
    }
  }
  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.detachEvents();
    sound.stopAllLoops();
    this.sky.dispose();
    this.renderer.dispose();
  }
  applySettings(s: SettingsData) {
    this.settings = { ...s };
    const dpr = s.quality === "low" ? 0.75 : s.quality === "medium" ? 1.0 : Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(dpr);
    const sh = s.shadows && s.quality !== "low";
    this.renderer.shadowMap.enabled = sh;
    this.sky.sun.castShadow = sh;
    sound.volumes.master = s.volumeMaster;
    sound.volumes.sfx = s.volumeSfx;
    sound.volumes.ambient = s.volumeAmbient;
    sound.volumes.music = s.volumeMusic;
    sound.applyVolumes();
    this.resize();
  }
  private resize = () => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vm.setAspect(w / h);
  };
  requestLock() {
    try {
      const res = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (res && typeof res.catch === "function") {
        res.catch(() => { this.pointerLockFailed = true; });
      }
    } catch {
      this.pointerLockFailed = true;
    }
  }
  releaseLock() {
    try {
      if (document.pointerLockElement) document.exitPointerLock?.();
    } catch { /* noop */ }
  }
  setPaused(p: boolean) {
    this.paused = p;
    if (p) {
      this.input.lmb = false;
      this.input.rmb = false;
      this.input.keys.clear();
      this.releaseLock();
    } else {
      this.requestLock();
    }
  }
  setUiBlocked(b: boolean) {
    this.uiBlocked = b;
    if (b) {
      this.input.lmb = false;
      this.input.rmb = false;
      this.releaseLock();
    }
  }
  // -------------------- Input --------------------
  private isPlayingPhase() {
    return this.phase === "infil" || this.phase === "drop" || this.phase === "combat" || this.phase === "spectate";
  }
  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.repeat) return;
    this.input.keys.add(e.code);
    this.input.justPressed.add(e.code);
    if (this.isPlayingPhase() && ["Space", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
      e.preventDefault();
    }
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.input.keys.delete(e.code);
  };
  private onMouseDown = (e: MouseEvent) => {
    sound.unlock();
    if (e.target !== this.canvas) return;
    if (!this.isPlayingPhase() || this.paused || this.uiBlocked) return;
    if (!this.pointerLocked) this.requestLock();
    if (e.button === 0) {
      this.input.lmb = true;
      this.input.justPressed.add("__lmb");
      if (this.phase === "infil" || this.phase === "spectate") this.draggingLook = true;
    } else if (e.button === 1) {
      e.preventDefault();
      this.input.justPressed.add("__mmb");
    } else if (e.button === 2) {
      this.input.rmb = true;
      this.draggingLook = true;
    }
  };
  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) { this.input.lmb = false; this.draggingLook = false; }
    if (e.button === 2) { this.input.rmb = false; this.draggingLook = false; }
  };
  private onMouseMove = (e: MouseEvent) => {
    if (!this.isPlayingPhase() || this.paused || this.uiBlocked) return;
    const canLook = this.pointerLocked || (e.target === this.canvas && (this.draggingLook || this.pointerLockFailed));
    if (!canLook) return;
    const adsMult = lerp(1, this.settings.adsSensitivity, this.player.adsAmt);
    const s = this.settings.sensitivity * adsMult;
    const mx = clamp(e.movementX, -180, 180);
    const my = clamp(e.movementY, -180, 180);
    this.input.lookDX += mx * s;
    this.input.lookDY += my * s * (this.settings.invertY ? -1 : 1);
  };
  private onWheel = (e: WheelEvent) => {
    if (this.phase === "combat" && !this.paused && !this.uiBlocked) {
      this.input.wheel = e.deltaY;
    }
  };
  private onLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.canvas;
    if (this.pointerLocked) this.pointerLockFailed = false;
  };
  private onLockError = () => {
    this.pointerLockFailed = true;
  };
  private onCtx = (e: MouseEvent) => {
    if (this.isPlayingPhase()) e.preventDefault();
  };
  private attachEvents() {
    window.addEventListener("resize", this.resize);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("mousemove", this.onMouseMove);
    window.addEventListener("wheel", this.onWheel, { passive: true });
    document.addEventListener("pointerlockchange", this.onLockChange);
    document.addEventListener("pointerlockerror", this.onLockError);
    this.canvas.addEventListener("contextmenu", this.onCtx);
  }
  private detachEvents() {
    window.removeEventListener("resize", this.resize);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("mousedown", this.onMouseDown);
    window.removeEventListener("mouseup", this.onMouseUp);
    window.removeEventListener("mousemove", this.onMouseMove);
    window.removeEventListener("wheel", this.onWheel);
    document.removeEventListener("pointerlockchange", this.onLockChange);
    document.removeEventListener("pointerlockerror", this.onLockError);
    this.canvas.removeEventListener("contextmenu", this.onCtx);
  }
  // -------------------- C-130 & Parachute Meshes --------------------
  private buildPlane() {
    const hull = new THREE.MeshStandardMaterial({ color: 0x4b5358, roughness: 0.55, metalness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x22272c, roughness: 0.6, metalness: 0.5 });
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 28, 14).rotateX(Math.PI / 2), hull);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(2.5, 12, 10), hull);
    nose.position.z = 14;
    const radome = new THREE.Mesh(new THREE.SphereGeometry(1.5, 10, 8), dark);
    radome.position.set(0, -0.3, 15.8);
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.9, 2.2), new THREE.MeshStandardMaterial({ color: 0x1e3a5f, metalness: 0.9, roughness: 0.1 }));
    cockpit.position.set(0, 1.3, 13.4);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(38, 0.65, 4.8), hull);
    wing.position.set(0, 1.8, 2);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.65, 7.2, 4.6), hull);
    tail.position.set(0, 4.8, -12.5);
    const hstab = new THREE.Mesh(new THREE.BoxGeometry(13.5, 0.45, 3.0), hull);
    hstab.position.set(0, 1.9, -13);
    const rampGlow = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.4).rotateY(Math.PI), new THREE.MeshBasicMaterial({ color: 0x22c55e }));
    rampGlow.position.set(0, -0.2, -14.1);
    const navL = new THREE.Mesh(new THREE.SphereGeometry(0.32, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff2222 }));
    navL.position.set(-19, 1.9, 2);
    const navR = new THREE.Mesh(new THREE.SphereGeometry(0.32, 6, 6), new THREE.MeshBasicMaterial({ color: 0x22ff44 }));
    navR.position.set(19, 1.9, 2);
    this.plane.add(fus, nose, radome, cockpit, wing, tail, hstab, rampGlow, navL, navR);
    for (const sx of [-12, -6.2, 6.2, 12]) {
      const nac = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.65, 4.4, 10).rotateX(Math.PI / 2), dark);
      nac.position.set(sx, 1.1, 3.2);
      const prop = new THREE.Group();
      prop.position.set(sx, 1.1, 5.5);
      prop.add(
        new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.22, 0.08), dark),
        new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.6, 0.08), dark)
      );
      this.plane.add(nac, prop);
      this.planeProps.push(prop);
    }
    this.plane.visible = false;
    this.scene.add(this.plane);
  }
  private buildPlayerChute() {
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x2b3a30, roughness: 0.85, side: THREE.DoubleSide });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.8 });
    const wing = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.28, 1.7), canopyMat);
    wing.position.set(0, 3.6, -0.3);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.3, 1.72), stripeMat);
    stripe.position.set(0, 3.6, -0.3);
    this.playerChuteMesh.add(wing, stripe);
    const cordM = new THREE.MeshBasicMaterial({ color: 0x1e293b });
    for (const sx of [-1.8, -0.7, 0.7, 1.8]) {
      for (const sz of [-0.7, 0.2]) {
        const c = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 3.6, 4), cordM);
        c.position.set(sx * 0.52, 1.85, sz * 0.5);
        c.rotation.z = sx * 0.24;
        this.playerChuteMesh.add(c);
      }
    }
    this.playerChuteMesh.visible = false;
    this.scene.add(this.playerChuteMesh);
  }
  // -------------------- Match Lifecycle --------------------
  private setPhase(p: GamePhase) {
    this.phase = p;
    this.emit({ type: "phase", phase: p });
  }
  startMatch(opts: StartMatchOptions) {
    sound.unlock();
    this.cleanupMatch();
    this.mode = opts.mode;
    this.loadouts = opts.loadouts.length ? opts.loadouts : DEFAULT_LOADOUTS;
    this.activeLoadoutIdx = clamp(opts.activeLoadoutIdx, 0, this.loadouts.length - 1);
    const seed = opts.seed ?? Math.floor(Date.now() % 999999) + 17;
    this.rng = mulberry32(seed);
    this.paused = false;
    this.uiBlocked = false;
    this.matchEnded = false;
    this.matchTime = 0;
    this.killSeq = 1;
    this.contractsDone = 0;
    this.contract = null;
    this.bountyBot = null;
    this.scavCrate = null;
    this.reconRing.visible = false;
    this.pingPos = null;
    this.pingMesh.visible = false;
    this.uavTimer = 0;
    this.supplyT = 60;
    this.freeLoadoutDropped = false;
    this.weatherShiftDone = false;
    this.skirmishT = 7;
    this.shotBlips = [];
    this.airstrikes = [];
    this.reviveTarget = null;
    this.driven = null;
    this.spectateId = null;
    if (opts.mp) {
      this.mp = { code: opts.mp.code, playerId: opts.mp.playerId, myTeam: opts.mp.myTeam, seq: 0, acc: 0, outEvents: [], busy: false };
    } else {
      this.mp = null;
    }
    // Weather
    const ws = opts.weatherOverride || this.settings.weather;
    const wk: WeatherKind = ws === "dynamic"
      ? pick(this.rng, ["clear", "clear", "dusk", "overcast", "rain"] as const)
      : (ws as WeatherKind);
    this.sky.setWeather(wk, true);
    this.fx.setRain(wk === "rain", this.settings.quality);
    this.windLoop = sound.startNoiseLoop("lowpass", 340, wk === "rain" ? 0.12 : 0.06, true);
    if (wk === "rain") this.rainLoop = sound.startNoiseLoop("highpass", 1700, 0.055, true);
    this.tensionLoop = sound.startTensionPulse();
    // Populate world
    this.world.resetExplosives();
    this.entities.populate(this.world, this.rng);
    this.zone.reset(this.rng);
    this.zone.wall.visible = true;
    this.player.reset();
    this.vm.setWeapon(this.player.weapon, true);
    // Flight path across island center-ish
    const ang = this.rng() * Math.PI * 2;
    const dirX = Math.cos(ang), dirZ = Math.sin(ang);
    const off = (this.rng() - 0.5) * 200;
    const ox = -dirZ * off, oz = dirX * off;
    this.planeFrom.set(ox - dirX * 780, 235, oz - dirZ * 780);
    this.planeTo.set(ox + dirX * 780, 235, oz + dirZ * 780);
    this.planeT = 0;
    this.planeDur = 26;
    this.plane.position.copy(this.planeFrom);
    this.plane.rotation.set(0, Math.atan2(dirX, dirZ), 0);
    this.plane.visible = true;
    this.infilYaw = Math.atan2(-dirX, -dirZ);
    this.infilPitch = 0.34;
    this.canJump = false;
    // Spawn AI Bots (48 total combatants — crisp performance & non-stop action!)
    const fillBots = opts.fillBots !== false;
    const squadSize = this.mode === "solo" ? 1 : this.mode === "duo" ? 2 : 4;
    const total = fillBots ? 48 : squadSize;
    this.totalTeams = Math.max(1, Math.floor(total / squadSize));
    const diffPreset = opts.botDifficulty ?? this.settings.botDifficulty;
    const names = [...BOT_CALLSIGNS].sort(() => this.rng() - 0.5);
    let ni = 0;
    const dropPois = POIS.filter((p) => p.id !== "bunker" && p.id !== "metro");
    const rollTier = (): BotTier => {
      if (diffPreset === "recruit") return this.rng() < 0.7 ? 0 : 1;
      if (diffPreset === "regular") return this.rng() < 0.65 ? 1 : 2;
      if (diffPreset === "veteran") return this.rng() < 0.55 ? 2 : 3;
      const r = this.rng();
      return r < 0.25 ? 0 : r < 0.65 ? 1 : r < 0.9 ? 2 : 3;
    };
    if (fillBots) {
      for (let t = 0; t < this.totalTeams; t++) {
        const friendly = t === 0;
        const poi = dropPois[t % dropPois.length];
        for (let m = 0; m < squadSize; m++) {
          if (friendly && m === 0) continue; // human player
          const name = `${names[ni % names.length]}-${10 + Math.floor(this.rng() * 89)}`;
          ni++;
          const tier: BotTier = friendly ? Math.max(1, rollTier()) as BotTier : rollTier();
          const b = new Bot(name, t, tier, friendly, SQUAD_COLORS[m % SQUAD_COLORS.length], this.rng);
          const dx = poi.x + (this.rng() - 0.5) * 65;
          const dz = poi.z + (this.rng() - 0.5) * 65;
          b.pos.set(dx + (this.rng() - 0.5) * 40, 175 + this.rng() * 55, dz + (this.rng() - 0.5) * 40);
          b.dest.set(dx, 0, dz);
          if (friendly) {
            b.rig.root.visible = false; // stays aboard C-130 until player jumps!
          }
          this.bots.push(b);
          this.botGroup.add(b.rig.root);
        }
      }
    }
    this.player.pos.copy(this.planeFrom);
    this.player.chute = "freefall";
    this.player.yaw = Math.atan2(-dirX, -dirZ);
    this.player.pitch = -0.35;
    this.planeLoop = sound.startEngineLoop(62);
    this.planeLoop?.set(0.14, 0.25);
    this.setPhase("infil");
    this.requestLock();
    this.emit({
      type: "banner",
      title: "WARZONE INFILTRATION",
      sub: `${WEATHER_PRESETS[wk].label} • ${this.mode.toUpperCase()} • ${this.bots.length} AI BOTS${this.mp ? ` • ROOM ${this.mp.code}` : ""}`,
      tone: "gold",
    });
    this.emitHud();
  }
  quitToMenu() {
    if (this.mp) {
      fetch("/api/multiplayer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "leave", code: this.mp.code, playerId: this.mp.playerId }),
      }).catch(() => {});
      this.mp = null;
    }
    this.cleanupMatch();
    this.sky.setWeather("dusk", true);
    this.setPhase("menu");
  }
  private cleanupMatch() {
    sound.stopAllLoops();
    this.windLoop = this.rainLoop = this.planeLoop = this.engineLoop = this.tensionLoop = null;
    this.fx.setRain(false, this.settings.quality);
    this.fx.clear();
    this.entities.clear();
    while (this.botGroup.children.length) this.botGroup.remove(this.botGroup.children[0]);
    this.bots = [];
    for (const th of this.throwables) this.scene.remove(th.mesh);
    this.throwables = [];
    for (const p of this.peers.values()) this.scene.remove(p.rig.root);
    this.peers.clear();
    this.plane.visible = false;
    this.playerChuteMesh.visible = false;
    this.reconRing.visible = false;
    this.pingMesh.visible = false;
    this.zone.wall.visible = false;
    this.vm.visible = false;
    this.driven = null;
    this.paused = false;
    this.uiBlocked = false;
    this.releaseLock();
  }
  jumpFromPlane() {
    if (this.phase !== "infil") return;
    this.player.pos.copy(this.plane.position).add(new THREE.Vector3(0, -4, 0));
    this.player.vel.set(0, -10, 0);
    this.player.chute = "freefall";
    this.player.yaw = this.infilYaw;
    this.player.pitch = -0.5;
    this.planeLoop?.stop();
    this.planeLoop = null;
    sound.chuteOpen();
    // Friendly AI squadmates jump alongside you!
    let k = 0;
    for (const b of this.bots) {
      if (b.friendly && b.alive) {
        k++;
        b.pos.copy(this.player.pos).add(new THREE.Vector3((k - 1.5) * 6, -2 - k * 2, (k % 2) * 5));
        b.state = "drop";
        b.chuteOpen = false;
        b.rig.root.visible = true;
      }
    }
    this.setPhase("drop");
    this.emit({ type: "banner", title: "DROP INITIATED", sub: "SPACE TO DEPLOY CHUTE • C TO CUT & DIVE", tone: "info" });
  }
  // -------------------- Player Callbacks & Combat --------------------
  private playerCb: PlayerCallbacks = {
    onFire: (origin, dir, w) => {
      const def = WEAPONS[w.defId];
      const st = computeWeaponStats(def, w.rarity, w.attachments);
      const indoor = isUnderground(this.player.pos.x, this.player.pos.y, this.player.pos.z);
      sound.gunshot(def.cls, undefined, st.suppressed, indoor);
      this.vm.onFire(st.recoilV, st.noFlash, def.cls === "sniper" || def.cls === "shotgun");
      this.camShake = Math.min(0.45, this.camShake + st.recoilV * 0.035);
      this.fireWeapon(origin, dir, w, { player: true });
      if (this.mp) {
        this.mp.outEvents.push({
          type: "shot",
          data: { ox: origin.x, oy: origin.y, oz: origin.z, dx: dir.x, dy: dir.y, dz: dir.z, cls: def.cls, sup: st.suppressed },
        });
      }
    },
    onDryFire: () => sound.dryFire(),
    onReloadStage: (stage, dur) => {
      sound.reload(stage);
      if (stage === 0) this.vm.startReload(dur);
    },
    onSwap: () => {
      sound.pickup("equip");
      this.vm.setWeapon(this.player.weapon);
    },
    onMelee: () => {
      sound.melee();
      this.vm.triggerMelee();
      const fwd = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.player.pitch, this.player.yaw, 0, "YXZ"));
      for (const b of this.bots) {
        if (!b.alive || b.friendly) continue;
        const to = this.tmpA.subVectors(b.pos, this.player.pos);
        if (to.length() < 2.9 && to.normalize().dot(fwd) > 0.35) {
          this.damageBot(b, 85, { player: true }, false, "MELEE");
          this.fx.blood(b.pos.clone().setY(b.pos.y + 1.1), b.armor > 0);
          break;
        }
      }
    },
    onInspect: () => this.vm.triggerInspect(),
    onThrow: (kind) => {
      const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.player.pitch, this.player.yaw, 0, "YXZ"));
      this.spawnThrowable(kind, this.player.eyePos.addScaledVector(dir, 0.5), dir.multiplyScalar(19).add(new THREE.Vector3(0, 4.8, 0)), true);
      sound.melee();
    },
    onUseStreak: (kind) => this.activateKillstreak(kind),
    onFootstep: (surf, vol) => sound.footstep(surf, vol),
    onSlide: () => { sound.slide(); this.fx.dust(this.player.pos, 0.8); },
    onLand: (dmg, dip) => {
      this.vm.triggerLand(dip);
      this.fx.dust(this.player.pos, 0.7);
      if (dmg > 0) {
        sound.hurt(true);
        this.camShake = 0.45;
        const r = this.player.applyDamage(dmg, true);
        if (r.lethal) this.handlePlayerLethal("FALL DAMAGE", false, "GRAVITY", 0, false);
      }
    },
    onActionDone: (kind) => {
      if (kind === "plate") {
        sound.pickup("plate");
        this.emit({ type: "toast", text: "ARMOR PLATE EQUIPPED", color: "#38bdf8" });
      } else if (kind === "selfrevive") {
        sound.pickup("heal");
        this.emit({ type: "banner", title: "SELF-REVIVED", sub: "BACK IN THE FIGHT", tone: "good" });
      } else {
        sound.pickup("heal");
        this.emit({ type: "toast", text: kind === "medkit" ? "FULL HEALTH RESTORED" : "+35 HP", color: "#4ade80" });
      }
    },
    onInteract: () => this.handleInteract(),
    onUseVehicleOrRevive: () => this.handleVehicleOrRevive(),
    onPing: () => this.pingAimPoint(),
  };
  private fireWeapon(origin: THREE.Vector3, dir: THREE.Vector3, w: WeaponInstance, shooter: { player?: boolean; bot?: Bot }) {
    const def = WEAPONS[w.defId];
    const st = computeWeaponStats(def, w.rarity, w.attachments);
    for (let i = 0; i < def.pellets; i++) {
      const d = this.tmpC.copy(dir);
      if (def.pellets > 1) {
        const sp = 0.085;
        d.x += (Math.random() - 0.5) * sp;
        d.y += (Math.random() - 0.5) * sp;
        d.z += (Math.random() - 0.5) * sp;
        d.normalize();
      }
      this.traceRay(origin, d.clone(), def.name, st, def.minDmgMult, def.bulletSpeed, shooter);
    }
  }
  private traceRay(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    weaponName: string,
    st: ReturnType<typeof computeWeaponStats>,
    minDmgMult: number,
    bulletSpeed: number,
    shooter: { player?: boolean; bot?: Bot }
  ) {
    const maxT = 560;
    const wh = this.world.raycast(origin, dir, maxT);
    let bestT = wh.t;
    let kind: "none" | "world" | "bot" | "player" | "peer" | "vehicle" | "explosive" = wh.t < Infinity ? "world" : "none";
    let hitBot: Bot | null = null;
    let hitPeer: RemotePeerEntity | null = null;
    let hitVeh: Vehicle | null = null;
    let hitExp: ExplosiveProp | null = null;
    let headshot = false;
    // Bots
    for (let i = 0; i < this.bots.length; i++) {
      const b = this.bots[i];
      if (!b.alive) continue;
      if (shooter.bot && b.team === shooter.bot.team) continue;
      if (shooter.player && b.friendly) continue;
      if (origin.distanceToSquared(b.pos) > (bestT + 2) * (bestT + 2)) continue;
      if (b.downed) {
        const td = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, b.pos.x, b.pos.y + 0.45, b.pos.z, 0.55, bestT);
        if (td < bestT) { bestT = td; kind = "bot"; hitBot = b; headshot = false; }
        continue;
      }
      const headY = b.pos.y + (b.crouched ? 1.2 : 1.54);
      const th = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, b.pos.x, headY, b.pos.z, 0.24, bestT);
      if (th < bestT) { bestT = th; kind = "bot"; hitBot = b; headshot = true; continue; }
      const tc = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, b.pos.x, b.pos.y + (b.crouched ? 0.78 : 1.02), b.pos.z, 0.44, bestT);
      if (tc < bestT) { bestT = tc; kind = "bot"; hitBot = b; headshot = false; continue; }
      const tl = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, b.pos.x, b.pos.y + 0.42, b.pos.z, 0.36, bestT);
      if (tl < bestT) { bestT = tl; kind = "bot"; hitBot = b; headshot = false; }
    }
    // Remote human multiplayer peers (player shooting enemy peer)
    if (shooter.player && this.mp) {
      for (const rp of this.peers.values()) {
        if (!rp.peer.alive || rp.peer.team === this.mp.myTeam) continue;
        const th = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, rp.pos.x, rp.pos.y + 1.52, rp.pos.z, 0.25, bestT);
        if (th < bestT) { bestT = th; kind = "peer"; hitPeer = rp; headshot = true; continue; }
        const tc = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, rp.pos.x, rp.pos.y + 0.98, rp.pos.z, 0.46, bestT);
        if (tc < bestT) { bestT = tc; kind = "peer"; hitPeer = rp; headshot = false; }
      }
    }
    // Player (shot by enemy bot)
    if (shooter.bot && !shooter.bot.friendly && !this.player.dead && this.phase === "combat" && !this.driven) {
      const pp = this.player.pos;
      const th = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, pp.x, pp.y + this.player.eyeH - 0.05, pp.z, 0.21, bestT);
      if (th < bestT) { bestT = th; kind = "player"; headshot = true; }
      else {
        const tc = raySphere(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, pp.x, pp.y + 0.95, pp.z, 0.4, bestT);
        if (tc < bestT) { bestT = tc; kind = "player"; headshot = false; }
      }
    }
    // Vehicles
    for (const v of this.entities.vehicles) {
      if (v.dead) continue;
      const tv = rayAABB(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, v.getAABB(), bestT);
      if (tv < bestT) { bestT = tv; kind = "vehicle"; hitVeh = v; }
    }
    // Explosives
    for (const ex of this.world.explosives) {
      if (ex.dead) continue;
      const te = rayAABB(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, ex.aabb, bestT);
      if (te < bestT) { bestT = te; kind = "explosive"; hitExp = ex; }
    }
    const endDist = bestT < Infinity ? bestT : 240;
    const hitPt = this.tmpB.copy(origin).addScaledVector(dir, endDist);
    // Tracer
    if (!st.suppressed && (shooter.player || origin.distanceToSquared(this.camera.position) < 280 * 280)) {
      const start = shooter.player
        ? origin.clone().add(new THREE.Vector3(0.18, -0.14, -0.6).applyQuaternion(this.camera.quaternion))
        : origin;
      this.fx.tracer(start, hitPt, bulletSpeed);
    }
    // Bullet whiz-by near player!
    if (shooter.bot && kind !== "player" && this.phase === "combat") {
      const ep = this.player.eyePos;
      const miss = distPointToSegment(ep.x, ep.y, ep.z, origin.x, origin.y, origin.z, hitPt.x, hitPt.y, hitPt.z);
      if (miss < 4.2 && origin.distanceTo(ep) > 10) {
        sound.bulletWhiz((Math.random() - 0.5) * 1.4);
      }
    }
    if (kind === "none") return;
    const fall = lerp(1, minDmgMult, clamp((bestT - st.rangeStart) / Math.max(1, st.rangeEnd - st.rangeStart), 0, 1));
    const dmg = st.damage * fall * (headshot ? st.headMult : 1);
    if (kind === "world") {
      const surf = wh.aabb?.surface ?? "dirt";
      if (hitPt.distanceToSquared(this.camera.position) < 160 * 160) {
        this.fx.impact(hitPt, surf);
        sound.impact(surf, hitPt);
      }
    } else if (kind === "explosive" && hitExp) {
      this.fx.impact(hitPt, "metal");
      hitExp.hp -= dmg;
      if (hitExp.hp <= 0) this.detonateExplosive(hitExp, shooter);
    } else if (kind === "vehicle" && hitVeh) {
      this.fx.impact(hitPt, "metal");
      sound.impact("metal", hitPt);
      hitVeh.hp -= dmg;
      if (shooter.player) this.emit({ type: "hitmark", kind: "armor", dmg: Math.round(dmg) });
      if (hitVeh.hp <= 0) this.explodeVehicle(hitVeh, shooter);
    } else if (kind === "bot" && hitBot) {
      this.fx.blood(hitPt, hitBot.armor > 0);
      this.damageBot(hitBot, dmg, shooter, headshot, weaponName);
    } else if (kind === "peer" && hitPeer && this.mp) {
      this.fx.blood(hitPt, hitPeer.peer.armor > 0);
      const hk: HitmarkKind = headshot ? "headshot" : hitPeer.peer.armor > 0 ? "armor" : "flesh";
      this.emit({ type: "hitmark", kind: hk, dmg: Math.round(dmg) });
      sound.hitmarker(hk);
      this.player.damage += Math.round(dmg);
      this.mp.outEvents.push({
        type: "hit",
        data: { targetId: hitPeer.peer.id, dmg, headshot, weapon: weaponName, killer: this.callsign, ox: origin.x, oz: origin.z },
      });
    } else if (kind === "player" && shooter.bot) {
      const pdmg = dmg * shooter.bot.skill.dmg;
      const res = this.player.applyDamage(pdmg);
      this.camShake = Math.min(0.55, this.camShake + 0.18);
      sound.hurt(headshot || res.broke);
      if (res.broke) sound.hitmarker("crack");
      const ang = Math.atan2(origin.x - this.player.pos.x, origin.z - this.player.pos.z) - this.player.yaw + Math.PI;
      this.emit({ type: "damageArc", angleRad: -ang, amount: pdmg });
      if (res.lethal) {
        this.handlePlayerLethal(shooter.bot.name, true, weaponName, Math.round(bestT), headshot);
      }
    }
  }
  private damageBot(b: Bot, dmg: number, shooter: { player?: boolean; bot?: Bot }, headshot: boolean, weaponName: string) {
    const res = b.applyDamage(dmg);
    if (shooter.player) {
      this.player.damage += Math.round(dmg);
      let hk: HitmarkKind = res.broke ? "crack" : headshot ? "headshot" : res.hitArmor ? "armor" : "flesh";
      if (res.lethal) hk = "kill";
      this.emit({ type: "hitmark", kind: hk, dmg: Math.round(dmg) });
      sound.hitmarker(hk);
    }
    if (res.lethal) {
      this.handleBotLethal(b, shooter, headshot, weaponName);
    } else if (b.state !== "drop" && !b.downed) {
      // Alert bot toward shooter
      const src = shooter.player ? this.player.pos : shooter.bot?.pos;
      if (src) {
        b.lastSeen.copy(src);
        b.lastSeenT = this.time;
        if (!b.target) {
          b.target = { pos: src.clone(), vel: new THREE.Vector3(), isPlayer: !!shooter.player, bot: shooter.bot, dist: b.pos.distanceTo(src) };
          b.state = "engage";
        }
      }
    }
  }
  private handleBotLethal(b: Bot, shooter: { player?: boolean; bot?: Bot }, headshot: boolean, weaponName: string) {
    const hasMate = this.mode !== "solo" && (
      this.bots.some((m) => m !== b && m.team === b.team && m.alive && !m.downed) ||
      (b.friendly && !this.player.dead && !this.player.downed)
    );
    if (!b.downed && !b.everDowned && hasMate) {
      b.downed = true;
      b.everDowned = true;
      b.hp = 60;
      b.bleedout = 28;
      b.state = "downed";
      b.target = null;
      if (shooter.player) {
        sound.hitmarker("down");
        this.emit({ type: "killConfirm", victim: b.name, isBot: true, headshot, downed: true, xp: 50 });
      }
      if (b.friendly) {
        this.emit({ type: "banner", title: "SQUADMATE DOWN", sub: `${b.name} [BOT] — PRESS F NEARBY TO REVIVE`, tone: "warn" });
      }
      return;
    }
    b.alive = false;
    b.downed = false;
    b.state = "dead";
    b.deathHandled = true;
    b.rig.chute.visible = false;
    b.rig.hips.rotation.x = -Math.PI / 2;
    b.rig.hips.position.y = 0.2;
    const kName = shooter.player ? this.callsign : shooter.bot?.name ?? "TOXIC GAS";
    this.pushKill({
      killer: kName, killerIsBot: !!shooter.bot, killerIsYou: !!shooter.player,
      victim: b.name, victimIsBot: true, victimIsYou: false, weapon: weaponName, headshot,
    });
    if (shooter.player) {
      this.player.kills++;
      if (headshot) this.player.headshots++;
      this.player.cash += 600;
      this.emit({ type: "killConfirm", victim: b.name, isBot: true, headshot, downed: false, xp: headshot ? 175 : 125 });
    } else if (shooter.bot) {
      shooter.bot.kills++;
    }
    // Bounty contract check
    if (this.contract?.kind === "bounty" && this.bountyBot === b) {
      const poached = !shooter.player && !shooter.bot?.friendly;
      this.completeContract(poached ? 0.5 : 1, poached ? "BOUNTY POACHED" : "BOUNTY ELIMINATED");
    }
    // Drop loot & cash
    const gy = terrainHeight(b.pos.x, b.pos.z) + 0.1;
    this.entities.spawnLoot({ kind: "weapon", weapon: { ...b.weapon, uid: makeId("w") } }, b.pos.x + 0.5, gy, b.pos.z);
    this.entities.spawnLoot({ kind: "plate", amount: 2 }, b.pos.x - 0.6, gy, b.pos.z + 0.4);
    this.entities.spawnLoot({ kind: "cash", amount: 800 + Math.floor(this.rng() * 6) * 200 }, b.pos.x, gy, b.pos.z - 0.6);
    if (b.friendly) {
      this.emit({ type: "toast", text: `${b.name} [BOT] ELIMINATED — BUY BACK AT BUY STATION`, color: "#ef4444" });
    }
    this.checkMatchEnd();
  }
  private handlePlayerLethal(killer: string, killerIsBot: boolean, weapon: string, distance: number, headshot: boolean) {
    if (this.player.dead) return;
    const aliveMates = this.bots.filter((b) => b.friendly && b.alive && !b.downed);
    if (!this.player.downed && (aliveMates.length > 0 || this.player.hasSelfRevive)) {
      this.player.downed = true;
      this.player.hp = 60;
      this.player.bleedout = 30;
      this.player.action = "";
      this.emit({
        type: "banner",
        title: "YOU ARE DOWNED",
        sub: this.player.hasSelfRevive ? "PRESS [F] TO SELF-REVIVE" : "SQUADMATE INBOUND — STAY IN COVER",
        tone: "warn",
      });
      return;
    }
    this.player.dead = true;
    this.player.downed = false;
    this.vm.visible = false;
    if (this.driven) this.exitVehicle();
    this.deathCamPos.copy(this.player.pos);
    this.deathCamAngle = this.player.yaw;
    this.pushKill({
      killer, killerIsBot, killerIsYou: false,
      victim: this.callsign, victimIsBot: false, victimIsYou: true, weapon, headshot,
    });
    sound.alert("lose");
    this.releaseLock();
    const squadAlive = this.bots.some((b) => b.friendly && b.alive);
    const anyAlive = this.bots.some((b) => b.alive) || [...this.peers.values()].some((p) => p.peer.alive);
    const placement = this.computePlacement();
    const info: DeathInfo = {
      killer, killerIsBot, weapon, distance, headshot,
      placement, totalTeams: this.totalTeams,
      kills: this.player.kills, damage: this.player.damage,
      canSpectate: anyAlive, squadStillAlive: squadAlive,
    };
    this.setPhase("dead");
    this.emit({ type: "death", info });
    if (!squadAlive) {
      this.recordMatchOnce(false, placement);
    }
  }
  enterSpectate() {
    const list = this.spectateCandidates();
    if (list.length === 0) { this.finishMatch(false); return; }
    this.spectateId = list[0].id;
    this.setPhase("spectate");
    this.emitHud();
  }
  cycleSpectate(dir: number) {
    const list = this.spectateCandidates();
    if (list.length === 0) return;
    const cur = Math.max(0, list.findIndex((x) => x.id === this.spectateId));
    this.spectateId = list[(cur + dir + list.length) % list.length].id;
    this.emitHud();
  }
  private spectateCandidates(): Bot[] {
    const allies = this.bots.filter((b) => b.alive && b.friendly);
    const others = this.bots.filter((b) => b.alive && !b.friendly);
    return [...allies, ...others];
  }
  private pushKill(e: Omit<KillEntry, "id">) {
    this.emit({ type: "killfeed", entry: { ...e, id: this.killSeq++ } });
  }
  private computePlacement(): number {
    const teams = new Set<number>();
    for (const b of this.bots) if (b.alive && !b.friendly) teams.add(b.team);
    for (const rp of this.peers.values()) if (rp.peer.alive && rp.peer.team !== this.mp?.myTeam) teams.add(100 + rp.peer.team);
    return teams.size + 1;
  }
  private checkMatchEnd() {
    if (this.phase === "victory" || this.phase === "defeat" || this.phase === "menu") return;
    const enemyAlive =
      this.bots.some((b) => b.alive && !b.friendly) ||
      [...this.peers.values()].some((p) => p.peer.alive && p.peer.team !== this.mp?.myTeam);
    const teamAlive = !this.player.dead || this.bots.some((b) => b.alive && b.friendly);
    if (!enemyAlive && teamAlive) {
      this.finishMatch(true);
    } else if (!teamAlive && this.phase === "spectate") {
      this.finishMatch(false);
    }
  }
  private buildStats(won: boolean, placement: number): MatchEndStats {
    const p = this.player;
    const xpBreakdown = [
      { label: won ? "WARZONE VICTORY (#1)" : `PLACEMENT #${placement}`, xp: won ? 850 : placement <= 3 ? 400 : placement <= 5 ? 260 : placement <= 10 ? 140 : 60 },
      { label: `${p.kills} ELIMINATIONS`, xp: p.kills * 125 },
      ...(p.headshots > 0 ? [{ label: `${p.headshots} HEADSHOTS`, xp: p.headshots * 50 }] : []),
      { label: `${p.damage} DAMAGE DEALT`, xp: Math.floor(p.damage / 6) },
      ...(this.contractsDone > 0 ? [{ label: `${this.contractsDone} CONTRACTS`, xp: this.contractsDone * 250 }] : []),
      ...(p.revives > 0 ? [{ label: `${p.revives} SQUAD REVIVES`, xp: p.revives * 150 }] : []),
      { label: `SURVIVAL (${fmtTime(this.matchTime)})`, xp: Math.floor((this.matchTime / 60) * 35) },
    ];
    const totalXp = xpBreakdown.reduce((s, x) => s + x.xp, 0);
    let xp = this.playerXp + totalXp;
    let lvl = this.playerLevel;
    while (xp >= xpForLevel(lvl) && lvl < 100) { xp -= xpForLevel(lvl); lvl++; }
    const unlocked = CAMOS.find((c) => c.unlockLevel > this.playerLevel && c.unlockLevel <= lvl)?.name;
    return {
      won, placement, totalTeams: this.totalTeams, mode: this.mode,
      kills: p.kills, headshots: p.headshots, damage: p.damage,
      contracts: this.contractsDone, revives: p.revives,
      durationSec: Math.floor(this.matchTime), died: p.dead,
      xpBreakdown, totalXp, prevLevel: this.playerLevel, newLevel: lvl, unlockedCamo: unlocked,
    };
  }
  private recordMatchOnce(won: boolean, placement: number): MatchEndStats {
    const stats = this.buildStats(won, placement);
    if (!this.matchEnded) {
      this.matchEnded = true;
      this.onMatchRecord?.(stats);
    }
    return stats;
  }
  finishMatch(won: boolean) {
    if (this.phase === "victory" || this.phase === "defeat") return;
    const place = won ? 1 : this.computePlacement();
    const stats = this.recordMatchOnce(won, place);
    this.releaseLock();
    this.vm.visible = false;
    sound.alert(won ? "win" : "lose");
    this.setPhase(won ? "victory" : "defeat");
    this.emit({ type: "matchEnd", stats });
  }
  // -------------------- Explosions, Throwables & Killstreaks --------------------
  private detonateExplosive(ex: ExplosiveProp, shooter: { player?: boolean; bot?: Bot }) {
    if (ex.dead) return;
    ex.dead = true;
    ex.aabb.disabled = true;
    ex.mesh.visible = false;
    this.explode(ex.pos, ex.radius, shooter, "EXPLOSIVE");
  }
  private explodeVehicle(v: Vehicle, shooter: { player?: boolean; bot?: Bot }) {
    if (v.dead) return;
    const wasDriven = this.driven === v;
    v.destroy();
    if (wasDriven) this.exitVehicle();
    this.explode(v.pos.clone().setY(v.pos.y + 1), 11, shooter, "VEHICLE BLAST");
  }
  private explode(pos: THREE.Vector3, radius: number, shooter: { player?: boolean; bot?: Bot }, label: string) {
    this.fx.explosion(pos, radius);
    sound.explosion(pos, radius / 9);
    const dp = pos.distanceTo(this.player.pos);
    if (dp < 45) this.camShake = Math.min(1, this.camShake + (1 - dp / 45) * 0.85);
    for (const b of this.bots) {
      if (!b.alive) continue;
      if (shooter.player && b.friendly) continue;
      const d = b.pos.distanceTo(pos);
      if (d < radius) {
        this.damageBot(b, lerp(210, 30, d / radius), shooter, false, label);
      }
    }
    if (!this.player.dead && this.phase === "combat" && dp < radius) {
      const r = this.player.applyDamage(lerp(165, 20, dp / radius));
      sound.hurt(true);
      if (r.lethal) this.handlePlayerLethal(shooter.bot?.name ?? (shooter.player ? "SELF" : "AIRSTRIKE"), !!shooter.bot, label, Math.round(dp), false);
    }
    for (const v of this.entities.vehicles) {
      if (!v.dead && v.pos.distanceTo(pos) < radius) {
        v.hp -= 180;
        if (v.hp <= 0) this.explodeVehicle(v, shooter);
      }
    }
    for (const ex of this.world.explosives) {
      if (!ex.dead && ex.pos.distanceTo(pos) < radius) this.detonateExplosive(ex, shooter);
    }
  }
  private spawnThrowable(kind: "frag" | "smoke", pos: THREE.Vector3, vel: THREE.Vector3, byPlayer: boolean, byBot?: Bot) {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.14, 8),
      new THREE.MeshStandardMaterial({ color: kind === "frag" ? 0x3f5233 : 0x94a3b8, roughness: 0.5 })
    );
    mesh.position.copy(pos);
    this.scene.add(mesh);
    this.throwables.push({ kind, pos, vel, timer: kind === "frag" ? 2.1 : 1.1, mesh, byPlayer, byBot });
  }
  private activateKillstreak(kind: KillstreakKind) {
    if (kind === "uav") {
      this.uavTimer = 25;
      sound.alert("uav");
      this.emit({ type: "banner", title: "UAV ONLINE", sub: "HOSTILES REVEALED ON TACTICAL RADAR (25S)", tone: "info" });
    } else {
      const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(this.player.pitch, this.player.yaw, 0, "YXZ"));
      const hit = this.world.raycast(this.player.eyePos, dir, 260);
      const pt = this.player.eyePos.addScaledVector(dir, hit.t < Infinity ? hit.t : 60);
      pt.y = terrainHeight(pt.x, pt.z);
      const runDir = new THREE.Vector3(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw));
      this.airstrikes.push({ pos: pt, dir: runDir, timer: 1.6, bombsLeft: 5, interval: 0.24 });
      sound.jetFlyby();
      this.emit({ type: "banner", title: "PRECISION AIRSTRIKE", sub: "INBOUND ON TARGET — CLEAR THE BLAST ZONE", tone: "warn" });
    }
  }
  // -------------------- Interactions, Inventory, Buy & Contracts --------------------
  private findPrompt(): { prompt: InteractPrompt | null; crate?: LootCrate; drop?: AirDrop; item?: LootItem; contract?: ContractPickup; buy?: BuyStationDef; veh?: Vehicle; downedMate?: Bot } {
    if (this.phase !== "combat") return { prompt: null };
    const pp = this.player.pos;
    if (this.driven) {
      return { prompt: { key: "F", action: "EXIT", title: this.driven.spec.name, sub: "SHIFT BOOST • V CAMERA • H HORN", color: "#facc15" } };
    }
    if (this.player.downed) {
      if (this.player.hasSelfRevive && this.player.action !== "selfrevive") {
        return { prompt: { key: "F", action: "USE", title: "SELF-REVIVE KIT", color: "#f59e0b" } };
      }
      return { prompt: null };
    }
    const dm = this.bots.find((b) => b.friendly && b.alive && b.downed && b.pos.distanceTo(pp) < 2.9);
    if (dm) return { downedMate: dm, prompt: { key: "F", action: "REVIVE", title: `${dm.name} [BOT]`, color: "#4ade80" } };
    const drop = this.entities.drops.find((d) => d.state === "landed" && d.pos.distanceTo(pp) < 3.4);
    if (drop) {
      return {
        drop,
        prompt: {
          key: "E", action: "OPEN",
          title: drop.kind === "loadout" ? "LOADOUT DROP" : "SUPPLY DROP",
          sub: drop.kind === "loadout" ? "EQUIP CUSTOM GUNSMITH LOADOUT" : "LEGENDARY GEAR & CASH",
          color: drop.kind === "loadout" ? "#fb7185" : "#f59e0b",
        },
      };
    }
    const buy = this.world.buyStations.find((b) => Math.hypot(b.x - pp.x, b.z - pp.z) < 3.4 && Math.abs(b.y - pp.y) < 3);
    if (buy) return { buy, prompt: { key: "E", action: "OPEN", title: "BUY STATION", sub: `BALANCE $${this.player.cash.toLocaleString()}`, color: "#22d3ee" } };
    const crate = this.entities.crates.find((c) => !c.opened && c.pos.distanceTo(pp) < 2.8);
    if (crate) {
      return {
        crate,
        prompt: {
          key: "E", action: "OPEN",
          title: crate.isScavenger ? "SCAVENGER CACHE" : crate.tier === 3 ? "LEGENDARY SUPPLY BOX" : crate.tier === 2 ? "RARE SUPPLY BOX" : "SUPPLY BOX",
          color: crate.tier === 3 || crate.isScavenger ? "#f59e0b" : crate.tier === 2 ? "#38bdf8" : "#4ade80",
        },
      };
    }
    if (!this.contract) {
      const cp = this.entities.contracts.find((c) => !c.taken && c.pos.distanceTo(pp) < 2.8);
      if (cp) {
        return {
          contract: cp,
          prompt: { key: "E", action: "ACCEPT", title: `${cp.kind.toUpperCase()} CONTRACT`, sub: "REWARD: CASH + XP", color: "#facc15" },
        };
      }
    }
    let bestIt: LootItem | undefined;
    let bestD = 2.8;
    for (const it of this.entities.items) {
      if (it.taken) continue;
      const d = it.pos.distanceTo(pp);
      if (d < bestD) { bestD = d; bestIt = it; }
    }
    if (bestIt) {
      let compare: InteractPrompt["compare"];
      if (bestIt.spec.kind === "weapon" && this.player.stats) {
        const nw = bestIt.spec.weapon!;
        const ns = computeWeaponStats(WEAPONS[nw.defId], nw.rarity, nw.attachments);
        const cs = this.player.stats;
        compare = {
          dmg: Math.sign(ns.bars.damage - cs.bars.damage),
          rpm: Math.sign(ns.bars.fireRate - cs.bars.fireRate),
          range: Math.sign(ns.bars.range - cs.bars.range),
        };
      }
      return {
        item: bestIt,
        prompt: {
          key: "E",
          action: bestIt.spec.kind === "weapon" ? "EQUIP" : "TAKE",
          title: bestIt.label,
          sub: bestIt.sub,
          color: bestIt.color,
          rarity: bestIt.spec.weapon?.rarity,
          compare,
        },
      };
    }
    const veh = this.entities.vehicles.find((v) => !v.dead && v.pos.distanceTo(pp) < 3.8);
    if (veh) return { veh, prompt: { key: "F", action: "DRIVE", title: veh.spec.name, sub: `${Math.round((veh.hp / veh.maxHp) * 100)}% HULL`, color: "#e2e8f0" } };
    return { prompt: null };
  }
  private handleInteract() {
    const f = this.findPrompt();
    if (f.drop) {
      if (f.drop.kind === "loadout") {
        this.pendingLoadoutDrop = f.drop;
        this.emit({ type: "openLoadoutPick" });
      } else {
        f.drop.state = "used";
        const w = rollWeaponInstance(this.rng, 3, this.rng() < 0.5 ? "acrx" : "ax50", "legendary");
        const prev = this.player.equipWeapon(w);
        if (prev) this.entities.spawnLoot({ kind: "weapon", weapon: prev }, f.drop.pos.x + 1.5, f.drop.pos.y + 0.1, f.drop.pos.z);
        this.player.plates = Math.min(8, this.player.plates + 3);
        this.player.medkits = Math.min(3, this.player.medkits + 1);
        this.player.cash += 3000;
        this.player.hasSelfRevive = true;
        this.vm.setWeapon(this.player.weapon, true);
        sound.pickup("crate");
        this.emit({ type: "banner", title: "SUPPLY DROP SECURED", sub: `${WEAPONS[w.defId].name} • +$3,000 • SELF-REVIVE`, tone: "gold" });
      }
      return;
    }
    if (f.buy) {
      sound.uiClick(true);
      this.emit({ type: "openBuy" });
      return;
    }
    if (f.crate) {
      this.entities.openCrate(f.crate, this.rng);
      sound.pickup("crate");
      if (f.crate.isScavenger && this.contract?.kind === "scavenger" && this.scavCrate === f.crate) {
        this.contract.progress++;
        if (this.contract.progress >= this.contract.target) {
          this.completeContract(1, "SCAVENGER COMPLETE");
        } else {
          this.spawnNextScavCrate();
          this.emit({ type: "toast", text: `CACHE ${this.contract.progress}/3 OPENED — NEXT MARKED`, color: "#facc15" });
        }
      }
      return;
    }
    if (f.contract) {
      this.acceptContract(f.contract);
      return;
    }
    if (f.item) {
      this.pickupItem(f.item);
    }
  }
  private autoPickup() {
    if (this.phase !== "combat" || this.player.downed || this.driven) return;
    const pp = this.player.pos;
    for (const it of this.entities.items) {
      if (it.taken) continue;
      if (it.pos.distanceToSquared(pp) > 2.1 * 2.1) continue;
      const s = it.spec;
      if (s.kind === "cash") {
        this.player.cash += s.amount ?? 500;
        this.entities.takeLoot(it);
        sound.pickup("cash");
        this.emit({ type: "toast", text: `+$${(s.amount ?? 500).toLocaleString()}`, color: "#4ade80" });
      } else if (s.kind === "ammo" && s.caliber) {
        const added = this.player.addAmmo(s.caliber, s.amount ?? 30);
        if (added > 0) {
          this.entities.takeLoot(it);
          sound.pickup("item");
        }
      } else if (s.kind === "plate" && this.player.plates < 8) {
        this.player.plates = Math.min(8, this.player.plates + (s.amount ?? 1));
        this.entities.takeLoot(it);
        sound.pickup("item");
        this.emit({ type: "toast", text: `+${s.amount ?? 1} ARMOR PLATE`, color: "#38bdf8" });
      }
    }
  }
  pickupItem(it: LootItem): boolean {
    if (it.taken) return false;
    const p = this.player;
    const s = it.spec;
    if (s.kind === "weapon" && s.weapon) {
      const prev = p.equipWeapon(s.weapon);
      this.entities.takeLoot(it);
      if (prev) this.entities.spawnLoot({ kind: "weapon", weapon: prev }, p.pos.x + (Math.random() - 0.5) * 1.4, p.pos.y + 0.1, p.pos.z + (Math.random() - 0.5) * 1.4);
      this.vm.setWeapon(p.weapon, true);
      sound.pickup("equip");
      this.emit({ type: "toast", text: `EQUIPPED ${it.label}`, color: it.color });
      return true;
    }
    if (s.kind === "attachment" && s.attachmentId) {
      const a = ATTACHMENTS[s.attachmentId];
      const w = p.weapon;
      if (w && !w.attachments[a.slot]) {
        w.attachments[a.slot] = a.id;
        this.vm.setWeapon(w, true);
        this.emit({ type: "toast", text: `ATTACHED ${a.name}`, color: "#c084fc" });
      } else if (p.backpackAttachments.length < 6) {
        p.backpackAttachments.push(a.id);
        this.emit({ type: "toast", text: `STOWED ${a.short} (TAB)`, color: "#c084fc" });
      } else {
        this.emit({ type: "toast", text: "BACKPACK FULL", color: "#ef4444" });
        return false;
      }
      this.entities.takeLoot(it);
      sound.pickup("item");
      return true;
    }
    if (s.kind === "bandage" && p.bandages < 6) { p.bandages++; }
    else if (s.kind === "medkit" && p.medkits < 3) { p.medkits++; }
    else if (s.kind === "frag" && p.frags < 4) { p.frags++; }
    else if (s.kind === "smoke" && p.smokes < 4) { p.smokes++; }
    else if (s.kind === "selfrevive" && !p.hasSelfRevive) { p.hasSelfRevive = true; }
    else if (s.kind === "plate" && p.plates < 8) { p.plates = Math.min(8, p.plates + (s.amount ?? 1)); }
    else if (s.kind === "cash") { p.cash += s.amount ?? 500; }
    else if (s.kind === "ammo" && s.caliber && p.addAmmo(s.caliber, s.amount ?? 30) > 0) { /* ok */ }
    else { this.emit({ type: "toast", text: "ALREADY FULL", color: "#94a3b8" }); return false; }
    this.entities.takeLoot(it);
    sound.pickup("item");
    this.emit({ type: "toast", text: `+ ${it.label}`, color: it.color });
    return true;
  }
  getInventorySnapshot(): InventorySnapshot {
    const p = this.player;
    const nearby = this.entities.items
      .filter((it) => !it.taken && it.pos.distanceToSquared(p.pos) < 4.5 * 4.5)
      .slice(0, 12)
      .map((it) => ({ id: it.id, label: it.label, sub: it.sub, color: it.color, kind: it.spec.kind }));
    return {
      weapons: p.weapons.map((w) => (w ? { ...w, attachments: { ...w.attachments } } : null)),
      activeSlot: p.slot,
      backpackAttachments: [...p.backpackAttachments],
      reserve: { ...p.reserve },
      plates: p.plates, bandages: p.bandages, medkits: p.medkits,
      frags: p.frags, smokes: p.smokes, cash: p.cash,
      hasSelfRevive: p.hasSelfRevive, killstreak: p.killstreak, nearby,
    };
  }
  invAction(act: { type: string; slot?: number; attachSlot?: AttachSlot; idx?: number; id?: number; kind?: string }) {
    const p = this.player;
    if (act.type === "selectSlot" && act.slot !== undefined && p.weapons[act.slot]) {
      p.slot = act.slot; p.reloading = 0; this.vm.setWeapon(p.weapon); sound.pickup("equip");
    } else if (act.type === "dropWeapon" && act.slot !== undefined && p.weapons[act.slot]) {
      const owned = p.weapons.filter(Boolean).length;
      if (owned <= 1) return;
      const w = p.weapons[act.slot]!;
      p.weapons[act.slot] = null;
      this.entities.spawnLoot({ kind: "weapon", weapon: w }, p.pos.x + 1, p.pos.y + 0.1, p.pos.z);
      if (p.slot === act.slot) p.slot = p.weapons.findIndex(Boolean);
      this.vm.setWeapon(p.weapon, true);
    } else if (act.type === "detach" && act.slot !== undefined && act.attachSlot) {
      const w = p.weapons[act.slot];
      const aid = w?.attachments[act.attachSlot];
      if (w && aid) {
        delete w.attachments[act.attachSlot];
        if (p.backpackAttachments.length < 6) p.backpackAttachments.push(aid);
        else this.entities.spawnLoot({ kind: "attachment", attachmentId: aid }, p.pos.x + 0.8, p.pos.y + 0.1, p.pos.z);
        if (p.slot === act.slot) this.vm.setWeapon(w, true);
        sound.pickup("equip");
      }
    } else if (act.type === "attach" && act.idx !== undefined) {
      const aid = p.backpackAttachments[act.idx];
      const w = p.weapon;
      if (aid && w) {
        const slot = ATTACHMENTS[aid].slot;
        const prev = w.attachments[slot];
        w.attachments[slot] = aid;
        p.backpackAttachments.splice(act.idx, 1);
        if (prev) p.backpackAttachments.push(prev);
        this.vm.setWeapon(w, true);
        sound.pickup("equip");
      }
    } else if (act.type === "use" && (act.kind === "plate" || act.kind === "bandage" || act.kind === "medkit")) {
      p.startAction(act.kind);
    } else if (act.type === "pickup" && act.id !== undefined) {
      const it = this.entities.items.find((x) => x.id === act.id);
      if (it) this.pickupItem(it);
    }
    this.emit({ type: "inventory", inv: this.getInventorySnapshot() });
  }
  buyItem(id: string): boolean {
    const item = BUY_CATALOG.find((x) => x.id === id);
    const p = this.player;
    if (!item || p.cash < item.price) return false;
    p.cash -= item.price;
    if (id === "plates") p.plates = Math.min(8, p.plates + 5);
    else if (id === "medkit") p.medkits = Math.min(3, p.medkits + 2);
    else if (id === "ammo") {
      (Object.keys(AMMO_MAX) as Caliber[]).forEach((c) => { p.reserve[c] = AMMO_MAX[c]; });
      p.frags = Math.min(4, p.frags + 2);
      p.smokes = Math.min(4, p.smokes + 2);
    } else if (id === "selfrevive") p.hasSelfRevive = true;
    else if (id === "uav") p.killstreak = "uav";
    else if (id === "airstrike") p.killstreak = "airstrike";
    else if (id === "loadout") {
      const d = this.entities.spawnAirDrop("loadout", p.pos.x + 8, p.pos.z + 6, 95);
      d.vy = -18;
      this.emit({ type: "banner", title: "LOADOUT DROP INBOUND", sub: "DROPPING AT YOUR POSITION", tone: "gold" });
    }
    sound.pickup("buy");
    this.emit({ type: "toast", text: `PURCHASED ${item.name}`, color: "#22d3ee" });
    this.emitHud();
    return true;
  }
  buyBackTeammate(botId: string): boolean {
    const b = this.bots.find((x) => x.id === botId && x.friendly && !x.alive);
    if (!b || this.player.cash < BUYBACK_PRICE) return false;
    this.player.cash -= BUYBACK_PRICE;
    b.alive = true; b.downed = false; b.everDowned = false; b.deathHandled = false;
    b.hp = 100; b.armor = 100; b.state = "drop"; b.chuteOpen = false;
    b.rig.hips.rotation.x = 0; b.rig.hips.position.y = 0;
    b.pos.set(this.player.pos.x + 8, this.player.pos.y + 110, this.player.pos.z + 8);
    b.dest.copy(this.player.pos);
    b.rig.root.visible = true;
    sound.pickup("buy");
    this.emit({ type: "banner", title: "SQUADMATE REDEPLOYED", sub: `${b.name} [BOT] DROPPING IN`, tone: "good" });
    this.emitHud();
    return true;
  }
  applyLoadout(idx: number) {
    const lo = this.loadouts[idx] ?? this.loadouts[0];
    if (!lo) return;
    const mk = (cfg: LoadoutSlot["primary"]): WeaponInstance => {
      const def = WEAPONS[cfg.defId] ?? WEAPONS.m4a1;
      const st = computeWeaponStats(def, "custom", cfg.attachments);
      this.player.reserve[def.caliber] = AMMO_MAX[def.caliber];
      return { uid: makeId("lo"), defId: def.id, rarity: "custom", attachments: { ...cfg.attachments }, camo: cfg.camo, magAmmo: st.magSize };
    };
    this.player.weapons[0] = mk(lo.primary);
    this.player.weapons[1] = mk(lo.secondary);
    this.player.slot = 0;
    this.player.frags = Math.max(this.player.frags, 2);
    this.player.smokes = Math.max(this.player.smokes, 2);
    this.player.plates = Math.min(8, this.player.plates + 2);
    if (this.pendingLoadoutDrop) {
      this.pendingLoadoutDrop.state = "used";
      this.pendingLoadoutDrop = null;
    }
    this.vm.setWeapon(this.player.weapon, true);
    sound.pickup("crate");
    this.emit({ type: "banner", title: "LOADOUT EQUIPPED", sub: lo.name, tone: "gold" });
    this.emitHud();
  }
  private acceptContract(cp: ContractPickup) {
    cp.taken = true;
    cp.mesh.visible = false;
    sound.alert("contract");
    const kind: ContractKind = cp.kind;
    if (kind === "bounty") {
      const enemies = this.bots.filter((b) => b.alive && !b.friendly && b.state !== "drop")
        .sort((a, b) => a.pos.distanceTo(this.player.pos) - b.pos.distanceTo(this.player.pos));
      const tgt = enemies[0];
      if (!tgt) return;
      this.bountyBot = tgt;
      this.contract = {
        id: makeId("c"), kind, name: "BOUNTY", objective: `Eliminate ${tgt.name} [BOT]`,
        progress: 0, target: 1, rewardCash: 4000, rewardXp: 250, timeLeft: 180,
        targetX: tgt.pos.x, targetZ: tgt.pos.z, targetName: tgt.name,
      };
    } else if (kind === "scavenger") {
      this.contract = {
        id: makeId("c"), kind, name: "SCAVENGER", objective: "Open 3 marked supply caches",
        progress: 0, target: 3, rewardCash: 3500, rewardXp: 250, timeLeft: 210, targetX: 0, targetZ: 0,
      };
      this.spawnNextScavCrate();
    } else {
      const a = this.rng() * Math.PI * 2;
      const tx = clamp(this.player.pos.x + Math.cos(a) * 110, -450, 450);
      const tz = clamp(this.player.pos.z + Math.sin(a) * 110, -450, 450);
      const ty = terrainHeight(tx, tz);
      this.reconRing.position.set(tx, ty + 1.1, tz);
      this.reconRing.visible = true;
      this.contract = {
        id: makeId("c"), kind, name: "RECON UPLINK", objective: "Secure the uplink beacon",
        progress: 0, target: 100, rewardCash: 3000, rewardXp: 250, timeLeft: 180, targetX: tx, targetZ: tz, capturePct: 0,
      };
    }
    this.emit({ type: "banner", title: `${this.contract.name} ACTIVE`, sub: this.contract.objective, tone: "gold" });
  }
  private spawnNextScavCrate() {
    if (!this.contract) return;
    const a = this.rng() * Math.PI * 2;
    const d = 55 + this.rng() * 45;
    const x = clamp(this.player.pos.x + Math.cos(a) * d, -460, 460);
    const z = clamp(this.player.pos.z + Math.sin(a) * d, -460, 460);
    this.scavCrate = this.entities.spawnCrate(x, terrainHeight(x, z) + 0.05, z, 3, 0, true);
    this.contract.targetX = x;
    this.contract.targetZ = z;
  }
  private completeContract(mult: number, title: string) {
    if (!this.contract) return;
    const cash = Math.round(this.contract.rewardCash * mult);
    this.player.cash += cash;
    this.contractsDone++;
    if (this.contract.kind === "recon") {
      this.zone.revealExtra++;
      this.reconRing.visible = false;
    }
    this.contract = null;
    this.bountyBot = null;
    this.scavCrate = null;
    sound.alert("contract");
    this.emit({ type: "banner", title, sub: `+$${cash.toLocaleString()} • +250 XP`, tone: "good" });
  }
  private handleVehicleOrRevive() {
    if (this.driven) { this.exitVehicle(); return; }
    const dm = this.bots.find((b) => b.friendly && b.alive && b.downed && b.pos.distanceTo(this.player.pos) < 2.9);
    if (dm) { this.reviveTarget = dm; this.reviveT = 0; return; }
    const v = this.entities.vehicles.find((x) => !x.dead && x.pos.distanceTo(this.player.pos) < 3.8);
    if (v) {
      this.driven = v;
      v.occupied = true;
      this.player.inVehicle = true;
      this.player.reloading = 0;
      this.vehicleOrbitYaw = v.heading;
      this.engineLoop = sound.startEngineLoop(v.kind === "truck" ? 42 : v.kind === "buggy" ? 68 : 52);
      sound.pickup("equip");
    }
  }
  private exitVehicle() {
    if (!this.driven) return;
    const v = this.driven;
    v.occupied = false;
    this.driven = null;
    this.player.inVehicle = false;
    const ex = v.pos.x - Math.cos(v.heading) * 2.4;
    const ez = v.pos.z + Math.sin(v.heading) * 2.4;
    this.player.pos.set(ex, terrainHeight(ex, ez) + 0.15, ez);
    this.player.vel.set(0, 0, 0);
    this.engineLoop?.stop();
    this.engineLoop = null;
    sound.pickup("equip");
  }
  pingAimPoint() {
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const h = this.world.raycast(this.camera.position, dir, 500);
    const pt = this.camera.position.clone().addScaledVector(dir, h.t < Infinity ? h.t : 120);
    this.setPing(pt.x, pt.z);
  }
  setPing(x: number, z: number) {
    if (this.pingPos && dist2d(this.pingPos.x, this.pingPos.z, x, z) < 22) {
      this.pingPos = null;
      this.pingMesh.visible = false;
      return;
    }
    const y = terrainHeight(x, z);
    this.pingPos = new THREE.Vector3(x, y, z);
    this.pingMesh.position.set(x, y + 16, z);
    this.pingMesh.visible = true;
    sound.pickup("ping");
  }
  // -------------------- Multiplayer Sync --------------------
  private updateMultiplayer(dt: number) {
    if (!this.mp) return;
    // Interpolate remote human peers
    for (const rp of this.peers.values()) {
      rp.pos.lerp(rp.targetPos, 1 - Math.exp(-12 * dt));
      rp.rig.root.position.copy(rp.pos);
      rp.yaw = angleDamp(rp.yaw, rp.peer.yaw, 12, dt);
      rp.rig.root.rotation.y = rp.yaw;
      rp.rig.root.visible = rp.peer.alive;
      rp.rig.chute.visible = rp.peer.chute === "chute";
      rp.rig.hips.position.y = rp.peer.crouched ? -0.32 : 0;
    }
    this.mp.acc += dt;
    if (this.mp.acc < 0.14 || this.mp.busy) return;
    this.mp.acc = 0;
    this.mp.busy = true;
    const mp = this.mp;
    const events = mp.outEvents.splice(0, 12);
    fetch("/api/multiplayer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "sync", code: mp.code, playerId: mp.playerId, since: mp.seq, events,
        state: {
          x: this.player.pos.x, y: this.player.pos.y, z: this.player.pos.z,
          yaw: this.player.yaw, pitch: this.player.pitch,
          hp: this.player.hp, armor: this.player.armor,
          alive: !this.player.dead, downed: this.player.downed, crouched: this.player.crouched,
          chute: this.player.chute, weaponId: this.player.weapon?.defId ?? "x16",
          inVehicle: !!this.driven, kills: this.player.kills,
        },
      }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (!this.mp || data.error) return;
        mp.seq = data.seq ?? mp.seq;
        const seen = new Set<string>();
        for (const peer of (data.players || []) as MpPeer[]) {
          seen.add(peer.id);
          let rp = this.peers.get(peer.id);
          if (!rp) {
            const rig = makeOperatorRig(peer.team === mp.myTeam ? "ally" : "human", peer.team);
            this.scene.add(rig.root);
            rp = { peer, rig, pos: new THREE.Vector3(peer.x, peer.y, peer.z), targetPos: new THREE.Vector3(peer.x, peer.y, peer.z), yaw: peer.yaw };
            this.peers.set(peer.id, rp);
          } else {
            rp.peer = peer;
            rp.targetPos.set(peer.x, peer.y, peer.z);
          }
        }
        for (const [id, rp] of this.peers) {
          if (!seen.has(id)) { this.scene.remove(rp.rig.root); this.peers.delete(id); }
        }
        for (const ev of data.events || []) {
          if (ev.type === "shot") {
            const o = new THREE.Vector3(ev.data.ox, ev.data.oy, ev.data.oz);
            const d = new THREE.Vector3(ev.data.dx, ev.data.dy, ev.data.dz);
            sound.gunshot(ev.data.cls, o, ev.data.sup);
            if (!ev.data.sup) this.fx.tracer(o, o.clone().addScaledVector(d, 140), 600);
          } else if (ev.type === "hit" && ev.data.targetId === mp.playerId && !this.player.dead) {
            const r = this.player.applyDamage(Number(ev.data.dmg) || 20);
            sound.hurt(!!ev.data.headshot);
            if (r.lethal) {
              this.handlePlayerLethal(String(ev.data.killer || "PLAYER"), false, String(ev.data.weapon || "RIFLE"), 30, !!ev.data.headshot);
            }
          }
        }
      })
      .catch(() => {})
      .finally(() => { mp.busy = false; });
  }
  // -------------------- Main Loop --------------------
  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const rawDt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    const dt = Math.min(rawDt, 0.05);
    this.time += dt;
    this.fpsFrames++;
    this.fpsAcc += rawDt;
    if (this.fpsAcc >= 0.5) {
      this.fps = Math.round(this.fpsFrames / this.fpsAcc);
      this.fpsFrames = 0; this.fpsAcc = 0;
    }
    if (this.phase === "menu") {
      this.updateMenuCamera(dt);
    } else if (!this.paused) {
      this.updateMatch(dt);
    }
    // World animations, sky, ocean & VFX
    this.sky.update(dt, this.camera.position);
    this.tmpCol.setHex(this.sky.preset.skyHorizon);
    this.world.update(dt, this.time, this.sky.sunDir, this.sky.sun.color, this.tmpCol, this.sky.fog.color, this.sky.fog.density);
    this.stackAcc += dt;
    if (this.stackAcc > 0.65) {
      this.stackAcc = 0;
      for (const em of this.world.smokeEmitters) {
        if (em.distanceToSquared(this.camera.position) < 900 * 900) this.fx.stackSmoke(em);
      }
    }
    this.entities.update(dt, this.time, this.camera.position);
    this.fx.update(dt, this.camera.position);
    // Render world + depth-cleared FPS viewmodel
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.vm.visible) {
      this.vm.setLighting(this.sky.sun.color, this.sky.hemi.color, this.scene.environment);
      this.vm.render(this.renderer);
    }
    this.hudAcc += dt;
    if (this.hudAcc >= 0.055 && this.phase !== "menu") {
      this.hudAcc = 0;
      this.emitHud();
    }
    this.input.lookDX = 0;
    this.input.lookDY = 0;
    this.input.justPressed.clear();
  };
  private updateMenuCamera(dt: number) {
    this.menuT += dt;
    // Dramatic sweeping aerial tour showcasing Downtown, Airport, Fort Vanguard & Coast
    const shots = [
      { from: [-80, 62, 45], to: [-120, 78, -220], look: [-215, 28, -95] }, // Downtown golden-hour skyline
      { from: [160, 56, 330], to: [390, 68, 360], look: [315, 14, 220] },  // Airport & ATC tower
      { from: [130, 52, 65], to: [340, 62, 45], look: [245, 18, -55] },     // Ironworks cranes & smokestacks
      { from: [-575, 42, 130], to: [-545, 58, -40], look: [-470, 16, 45] }, // Breaker Bay lighthouse & ocean
    ];
    const dur = 11;
    const idx = Math.floor(this.menuT / dur) % shots.length;
    const k = (this.menuT % dur) / dur;
    const s = shots[idx];
    this.camera.position.set(lerp(s.from[0], s.to[0], k), lerp(s.from[1], s.to[1], k), lerp(s.from[2], s.to[2], k));
    this.camera.lookAt(s.look[0], s.look[1], s.look[2]);
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
    this.vm.visible = false;
  }
  private updateMatch(dt: number) {
    if (this.phase === "infil" || this.phase === "drop" || this.phase === "combat" || this.phase === "spectate") {
      this.matchTime += dt;
    }
    const allow = !this.uiBlocked && !this.paused;
    // Spin C-130 propellers & fly across island
    if (this.plane.visible) {
      this.planeT += dt;
      for (const pr of this.planeProps) pr.rotation.z += dt * 28;
      const k = this.planeT / this.planeDur;
      this.plane.position.lerpVectors(this.planeFrom, this.planeTo, k);
      if (k > 1.25) this.plane.visible = false;
      if (this.phase === "infil") {
        this.player.pos.copy(this.plane.position);
        this.canJump = k > 0.08 && k < 0.94;
        if (allow) {
          this.infilYaw -= this.input.lookDX * 0.0025;
          this.infilPitch = clamp(this.infilPitch + this.input.lookDY * 0.0022, 0.08, 1.15);
          if (this.input.justPressed.has("Space") && this.canJump) this.jumpFromPlane();
        }
        if (k >= 0.94) this.jumpFromPlane();
      }
    }
    if (this.phase === "drop") this.updateDrop(dt, allow);
    if (this.phase === "combat") {
      this.player.update(dt, this.input, this.world, this.playerCb, allow);
      this.autoPickup();
      if (this.driven) {
        const v = this.driven;
        if (allow && this.input.justPressed.has("KeyV")) this.vehicleCamThird = !this.vehicleCamThird;
        if (allow && this.input.justPressed.has("KeyH")) sound.horn();
        const dead = v.update(dt, allow ? this.input.keys : null, this.world);
        this.player.pos.copy(v.pos);
        this.player.vel.copy(v.forward(this.tmpA)).multiplyScalar(v.speed);
        this.engineLoop?.set(0.12, clamp(Math.abs(v.speed) / v.spec.maxSpd, 0, 1.2));
        if (Math.abs(v.speed) > 8 && Math.random() < dt * 12) this.fx.dust(v.pos, 0.9);
        if (v.hp < v.maxHp * 0.4 && Math.random() < dt * 8) this.fx.dust(v.pos.clone().setY(v.pos.y + 1.2), 1.2, 0x262626);
        // Roadkill!
        if (Math.abs(v.speed) > 6) {
          for (const b of this.bots) {
            if (!b.alive || b.friendly) continue;
            if (b.pos.distanceTo(v.pos) < 2.35) {
              this.damageBot(b, Math.abs(v.speed) * 12, { player: true }, false, v.spec.name);
              v.speed *= 0.78;
            }
          }
        }
        if (dead) this.explodeVehicle(v, {});
      }
      // Revive squadmate channel
      if (this.reviveTarget) {
        const t = this.reviveTarget;
        if (!t.alive || !t.downed || t.pos.distanceTo(this.player.pos) > 3.4) {
          this.reviveTarget = null; this.reviveT = 0;
        } else {
          this.reviveT += dt;
          if (this.reviveT >= 3.2) {
            t.downed = false; t.hp = 70; t.bleedout = 0;
            t.rig.hips.rotation.x = 0; t.rig.hips.position.y = 0;
            t.state = "follow";
            this.player.revives++;
            this.reviveTarget = null; this.reviveT = 0;
            sound.pickup("heal");
            this.emit({ type: "banner", title: "SQUADMATE REVIVED", sub: `${t.name} [BOT] • +150 XP`, tone: "good" });
          }
        }
      }
      // Player bleedout
      if (this.player.downed && this.player.bleedout <= 0) {
        this.handlePlayerLethal("BLEED OUT", false, "—", 0, false);
      }
    }
    // Idle vehicles
    for (const v of this.entities.vehicles) {
      if (v !== this.driven && !v.dead) {
        if (v.update(dt, null, this.world)) this.explodeVehicle(v, {});
      }
    }
    // Update bots
    this.updateBots(dt);
    this.updateThrowables(dt);
    this.updateAirstrikes(dt);
    this.updateZoneAndEvents(dt);
    this.updateContract(dt);
    this.updateMultiplayer(dt);
    if (this.uavTimer > 0) this.uavTimer = Math.max(0, this.uavTimer - dt);
    this.shotBlips = this.shotBlips.filter((s) => this.time - s.t < 2.8);
    // Update camera & viewmodel
    this.updateCamera(dt, allow);
  }
  private updateDrop(dt: number, allow: boolean) {
    const p = this.player;
    if (allow) {
      p.yaw -= this.input.lookDX * 0.0022;
      p.pitch = clamp(p.pitch - this.input.lookDY * 0.0022, -1.35, 0.85);
      if (this.input.keys.has("ArrowLeft")) p.yaw += 1.8 * dt;
      if (this.input.keys.has("ArrowRight")) p.yaw -= 1.8 * dt;
    }
    const fwd = allow ? (this.input.keys.has("KeyW") ? 1 : 0) - (this.input.keys.has("KeyS") ? 1 : 0) : 0;
    const str = allow ? (this.input.keys.has("KeyD") ? 1 : 0) - (this.input.keys.has("KeyA") ? 1 : 0) : 0;
    const dx = -Math.sin(p.yaw), dz = -Math.cos(p.yaw);
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    const g = this.world.groundHeight(p.pos.x, p.pos.z, p.pos.y, 0.5);
    const alt = p.pos.y - g;
    if (p.chute === "freefall") {
      const dive = clamp(-p.pitch / 1.2, 0, 1);
      const vy = lerp(26, 58, dive);
      const glide = lerp(20, 8, dive) + fwd * 8;
      p.vel.y = damp(p.vel.y, -vy, 2.2, dt);
      p.pos.x += (dx * glide + rx * str * 9) * dt;
      p.pos.z += (dz * glide + rz * str * 9) * dt;
      this.windLoop?.set(0.28, 780 + dive * 600);
      if ((allow && this.input.justPressed.has("Space")) || alt < 48) {
        p.chute = "chute";
        sound.chuteOpen();
      }
    } else {
      p.vel.y = damp(p.vel.y, -7.8, 3.5, dt);
      const glide = 10 + fwd * 6.5;
      p.pos.x += (dx * glide + rx * str * 6) * dt;
      p.pos.z += (dz * glide + rz * str * 6) * dt;
      this.windLoop?.set(0.14, 480);
      // Cut chute to dive again (Warzone style!)
      if (allow && this.input.justPressed.has("KeyC") && alt > 65) {
        p.chute = "freefall";
      }
    }
    p.pos.x = clamp(p.pos.x, -640, 640);
    p.pos.z = clamp(p.pos.z, -640, 640);
    p.pos.y += p.vel.y * dt;
    this.playerChuteMesh.visible = p.chute === "chute";
    this.playerChuteMesh.position.copy(p.pos);
    this.playerChuteMesh.rotation.set(0, p.yaw, -str * 0.18);
    // Keep friendly bots steering toward player drop
    for (const b of this.bots) {
      if (b.friendly && b.state === "drop") {
        b.dest.set(p.pos.x + (b.id.charCodeAt(b.id.length - 1) % 3 - 1) * 10, 0, p.pos.z + 8);
      }
    }
    if (p.pos.y <= g + 0.12) {
      p.pos.y = g;
      p.vel.set(0, 0, 0);
      p.chute = "off";
      p.grounded = true;
      p.pitch = clamp(p.pitch, -0.35, 0.35);
      this.playerChuteMesh.visible = false;
      this.windLoop?.set(this.sky.preset.rain ? 0.12 : 0.06, 340);
      this.fx.dust(p.pos, 1.4);
      sound.footstep("hard", 1.2);
      this.vm.setWeapon(p.weapon, true);
      this.setPhase("combat");
      this.emit({ type: "banner", title: "BOOTS ON THE GROUND", sub: poiNameAt(p.pos.x, p.pos.y, p.pos.z), tone: "good" });
    }
  }
  private botCtx: BotContext = {
    world: null as unknown as World,
    time: 0,
    zone: { x: 0, z: 0, r: 780, nx: 0, nz: 0, nr: 440, final: false },
    playerPos: new THREE.Vector3(),
    playerAlive: true,
    playerDowned: false,
    pingPos: null,
    acquireTarget: (b) => this.acquireBotTarget(b),
    nearestLoot: (pos, r) => {
      let best: LootItem | null = null, bd = r * r;
      for (const it of this.entities.items) {
        if (it.taken) continue;
        const d = it.pos.distanceToSquared(pos);
        if (d < bd) { bd = d; best = it; }
      }
      return best;
    },
    nearestCrate: (pos, r) => {
      let best: LootCrate | null = null, bd = r * r;
      for (const c of this.entities.crates) {
        if (c.opened || c.isScavenger) continue;
        const d = c.pos.distanceToSquared(pos);
        if (d < bd) { bd = d; best = c; }
      }
      return best;
    },
    takeLoot: (it) => this.entities.takeLoot(it),
    openCrate: (c) => { this.entities.openCrate(c, this.rng); },
    fireShot: (b, dir) => {
      const o = b.eyePos;
      const sup = b.weapon.attachments.muzzle === "suppressor";
      this.fireWeapon(o, dir, b.weapon, { bot: b });
      sound.gunshot(b.def.cls, b.pos, sup);
      if (!sup && b.pos.distanceToSquared(this.camera.position) < 220 * 220) {
        this.fx.muzzle(this.tmpA.copy(o).addScaledVector(dir, 0.8), 0.65, false);
      }
      if (!sup && !b.friendly && b.pos.distanceToSquared(this.player.pos) < 260 * 260) {
        this.shotBlips.push({ x: b.pos.x, z: b.pos.z, t: this.time });
      }
    },
    throwGrenade: (b, target, smoke) => {
      const dir = target.clone().sub(b.eyePos).setY(0).normalize();
      this.spawnThrowable(smoke ? "smoke" : "frag", b.eyePos, dir.multiplyScalar(14).add(new THREE.Vector3(0, 5, 0)), false, b);
    },
    footstep: (pos) => sound.footstep("grass", 0.75, pos),
    revivePlayer: (b) => {
      this.player.downed = false;
      this.player.hp = 65;
      this.player.bleedout = 0;
      sound.pickup("heal");
      this.emit({ type: "banner", title: "REVIVED", sub: `${b.name} [BOT] GOT YOU UP`, tone: "good" });
    },
    callout: (b, text) => this.emit({ type: "callout", sender: `${b.name} [BOT]`, text }),
    squadmates: (b) => this.bots.filter((m) => m.team === b.team && m !== b && m.alive),
  };
  private acquireBotTarget(b: Bot): BotTarget | null {
    const dp = b.pos.distanceTo(this.player.pos);
    let best: BotTarget | null = null;
    let bestD = b.skill.spot;
    if (!b.friendly && this.phase === "combat" && !this.player.dead && !this.player.downed) {
      const mod = this.driven ? 1.35 : this.player.crouched ? 0.68 : 1;
      if (dp < bestD * mod && this.hasLOS(b.eyePos, this.player.eyePos)) {
        bestD = dp;
        best = { pos: this.player.pos.clone(), vel: this.player.vel.clone(), isPlayer: true, dist: dp };
      }
    }
    if (dp < 230 || this.phase === "spectate") {
      for (const o of this.bots) {
        if (o === b || !o.alive || o.downed || o.team === b.team || o.state === "drop") continue;
        const d = b.pos.distanceTo(o.pos);
        if (d < Math.min(bestD, 145) && this.hasLOS(b.eyePos, o.eyePos)) {
          bestD = d;
          best = { pos: o.pos.clone(), vel: o.vel.clone(), isPlayer: false, bot: o, dist: d };
        }
      }
    }
    return best;
  }
  private hasLOS(a: THREE.Vector3, b: THREE.Vector3): boolean {
    if (this.fx.blocksLOS(a, b)) return false;
    const d = this.tmpA.subVectors(b, a);
    const len = d.length();
    if (len < 0.8) return true;
    d.divideScalar(len);
    const h = this.world.raycast(a, d, len - 0.4);
    return h.t === Infinity;
  }
  private updateBots(dt: number) {
    const ctx = this.botCtx;
    ctx.world = this.world;
    ctx.time = this.time;
    const nx = this.zone.next;
    ctx.zone = { x: this.zone.center.x, z: this.zone.center.z, r: this.zone.radius, nx: nx.x, nz: nx.z, nr: nx.r, final: this.zone.isFinalCircle };
    ctx.playerPos.copy(this.player.pos);
    ctx.playerAlive = !this.player.dead;
    ctx.playerDowned = this.player.downed;
    ctx.pingPos = this.pingPos;
    for (const b of this.bots) {
      if (!b.alive) {
        if (!b.deathHandled) {
          b.deathHandled = true;
          this.pushKill({ killer: "WARZONE", killerIsBot: false, killerIsYou: false, victim: b.name, victimIsBot: true, victimIsYou: false, weapon: "BLEED OUT", headshot: false });
          this.checkMatchEnd();
        }
        continue;
      }
      if (b.friendly && this.phase === "infil") continue;
      b.update(dt, ctx, this.camera.position);
    }
    // Distant off-screen bot skirmishes keep lobby pacing authentic toward final circle
    this.skirmishT -= dt;
    if (this.skirmishT <= 0 && this.phase !== "infil") {
      this.skirmishT = this.zone.isFinalCircle ? 4.5 : 6.5 + this.rng() * 4.5;
      const far = this.bots.filter((b) => b.alive && !b.friendly && b.state !== "drop" && b.pos.distanceTo(this.player.pos) > 190);
      if (far.length >= 3) {
        const a = pick(this.rng, far);
        const foes = far.filter((x) => x.team !== a.team);
        if (foes.length) {
          const v = pick(this.rng, foes);
          sound.gunshot(a.def.cls, a.pos, false);
          this.damageBot(v, 45 + this.rng() * 95, { bot: a }, this.rng() < 0.22, a.def.name);
        }
      }
    }
  }
  private updateThrowables(dt: number) {
    for (let i = this.throwables.length - 1; i >= 0; i--) {
      const th = this.throwables[i];
      th.timer -= dt;
      th.vel.y -= 18 * dt;
      th.pos.addScaledVector(th.vel, dt);
      const g = this.world.groundHeight(th.pos.x, th.pos.z, th.pos.y + 0.3, 0.4);
      if (th.pos.y < g + 0.08) {
        th.pos.y = g + 0.08;
        th.vel.y = Math.abs(th.vel.y) * 0.32;
        th.vel.x *= 0.65; th.vel.z *= 0.65;
      }
      th.mesh.position.copy(th.pos);
      th.mesh.rotation.x += dt * 9;
      if (th.timer <= 0) {
        this.scene.remove(th.mesh);
        this.throwables.splice(i, 1);
        if (th.kind === "frag") this.explode(th.pos, 9.5, th.byPlayer ? { player: true } : { bot: th.byBot }, "FRAG GRENADE");
        else { this.fx.deploySmokeCloud(th.pos); sound.chuteOpen(); }
      }
    }
  }
  private updateAirstrikes(dt: number) {
    for (let i = this.airstrikes.length - 1; i >= 0; i--) {
      const a = this.airstrikes[i];
      a.timer -= dt;
      if (a.timer <= 0) {
        const off = (3 - a.bombsLeft) * 8;
        const bp = a.pos.clone().addScaledVector(a.dir, off);
        bp.y = terrainHeight(bp.x, bp.z);
        this.explode(bp, 12, { player: true }, "AIRSTRIKE");
        a.bombsLeft--;
        a.timer = a.interval;
        if (a.bombsLeft <= 0) this.airstrikes.splice(i, 1);
      }
    }
  }
  private updateZoneAndEvents(dt: number) {
    if (this.phase === "infil") return;
    const ev = this.zone.update(dt);
    if (ev.started) {
      sound.alert("zone");
      this.emit({ type: "banner", title: "GAS IS CLOSING IN", sub: "RELOCATE TO THE SAFE ZONE", tone: "warn" });
    }
    if (ev.closed) {
      this.emit({ type: "banner", title: ev.final ? "FINAL CIRCLE" : "SAFE ZONE SHIFTED", sub: ev.final ? "NO MORE ROOM — FINISH THE FIGHT" : "CHECK YOUR TACTICAL MAP [M]", tone: ev.final ? "warn" : "info" });
      if (!this.freeLoadoutDropped && this.zone.phase === 1) {
        this.freeLoadoutDropped = true;
        const a = this.rng() * Math.PI * 2;
        const lx = clamp(this.player.pos.x + Math.cos(a) * 55, -420, 420);
        const lz = clamp(this.player.pos.z + Math.sin(a) * 55, -420, 420);
        this.entities.spawnAirDrop("loadout", lx, lz, 150);
        sound.alert("drop");
        this.emit({ type: "banner", title: "FREE LOADOUT DROP", sub: "INBOUND NEAR YOUR SECTOR", tone: "gold" });
      }
    }
    // Periodic supply drops
    this.supplyT -= dt;
    if (this.supplyT <= 0 && this.zone.radius > 45) {
      this.supplyT = 75;
      const a = this.rng() * Math.PI * 2;
      const r = Math.sqrt(this.rng()) * this.zone.next.r * 0.65;
      this.entities.spawnAirDrop("supply", this.zone.next.x + Math.cos(a) * r, this.zone.next.z + Math.sin(a) * r, 165);
      sound.alert("drop");
      this.emit({ type: "toast", text: "SUPPLY DROP INBOUND — MARKED ON MAP", color: "#f59e0b" });
    }
    // Flare smoke on landed drops
    for (const d of this.entities.drops) {
      if (d.state === "landed" && Math.random() < dt * 4.5) {
        this.fx.flareSmoke(d.pos, d.kind === "loadout" ? 0xfb7185 : 0xef4444);
      }
    }
    // Dynamic mid-match weather transition
    if (this.settings.weather === "dynamic" && !this.weatherShiftDone && this.matchTime > 150) {
      this.weatherShiftDone = true;
      const nextW: WeatherKind = this.sky.preset.kind === "clear" ? "dusk" : this.sky.preset.kind === "overcast" ? "rain" : "clear";
      this.sky.setWeather(nextW, false);
      this.fx.setRain(nextW === "rain", this.settings.quality);
      if (nextW === "rain" && !this.rainLoop) this.rainLoop = sound.startNoiseLoop("highpass", 1700, 0.055, true);
    }
    if (this.sky.preset.rain && Math.random() < dt * 0.035) {
      this.sky.triggerLightning();
      sound.thunder();
    }
    // Gas damage tick (0.5s)
    this.zoneTick += dt;
    if (this.zoneTick >= 0.5) {
      this.zoneTick = 0;
      const dmg = this.zone.dps() * 0.5;
      for (const b of this.bots) {
        if (!b.alive || b.state === "drop") continue;
        if (this.zone.isOutside(b.pos.x, b.pos.z)) {
          this.damageBot(b, dmg, {}, false, "TOXIC GAS");
        }
      }
      if (this.phase === "combat" && !this.player.dead && this.zone.isOutside(this.player.pos.x, this.player.pos.z)) {
        const r = this.player.applyDamage(dmg, true);
        if (r.lethal) this.handlePlayerLethal("TOXIC GAS", false, "ZONE", 0, false);
      }
      // Final-circle tension audio
      const alive = this.bots.filter((b) => b.alive).length + (this.player.dead ? 0 : 1);
      this.tensionLoop?.set(alive <= 10 || this.zone.isFinalCircle ? 0.09 : 0, alive <= 4 ? 2.4 : 1.5);
    }
  }
  private updateContract(dt: number) {
    const c = this.contract;
    if (!c) return;
    c.timeLeft -= dt;
    if (c.timeLeft <= 0) {
      this.reconRing.visible = false;
      this.contract = null;
      this.emit({ type: "toast", text: "CONTRACT EXPIRED", color: "#ef4444" });
      return;
    }
    if (c.kind === "bounty" && this.bountyBot) {
      c.targetX = this.bountyBot.pos.x;
      c.targetZ = this.bountyBot.pos.z;
    } else if (c.kind === "recon") {
      this.reconRing.rotation.y += dt * 0.8;
      if (dist2d(this.player.pos.x, this.player.pos.z, c.targetX, c.targetZ) < 6.0 && !this.player.downed) {
        c.progress = Math.min(100, c.progress + dt * 13);
        c.capturePct = c.progress / 100;
        if (Math.random() < dt * 5) this.fx.flareSmoke(this.reconRing.position, 0xfacc15);
        if (c.progress >= 100) this.completeContract(1, "RECON SECURED — NEXT ZONE REVEALED");
      }
    }
  }
  private updateCamera(dt: number, allow: boolean) {
    this.camShake = damp(this.camShake, 0, 9, dt);
    const sx = (Math.random() - 0.5) * this.camShake * 0.045;
    const sy = (Math.random() - 0.5) * this.camShake * 0.045;
    const p = this.player;
    if (this.phase === "infil") {
      const dist = 34;
      const cx = this.plane.position.x + Math.sin(this.infilYaw) * Math.cos(this.infilPitch) * dist;
      const cy = this.plane.position.y + Math.sin(this.infilPitch) * dist + 4;
      const cz = this.plane.position.z + Math.cos(this.infilYaw) * Math.cos(this.infilPitch) * dist;
      this.camera.position.set(cx, cy, cz);
      this.camera.lookAt(this.plane.position.x, this.plane.position.y - 4, this.plane.position.z);
      this.camera.fov = 68;
      this.camera.updateProjectionMatrix();
      this.vm.visible = false;
      sound.setListener(cx, cy, cz, this.infilYaw);
      return;
    }
    if (this.phase === "dead" || this.phase === "victory" || this.phase === "defeat") {
      this.deathCamAngle += dt * 0.25;
      const anchor = this.phase === "victory" ? p.pos : this.deathCamPos;
      this.camera.position.set(anchor.x + Math.cos(this.deathCamAngle) * 14, anchor.y + 8, anchor.z + Math.sin(this.deathCamAngle) * 14);
      this.camera.lookAt(anchor.x, anchor.y + 1.2, anchor.z);
      this.vm.visible = false;
      return;
    }
    if (this.phase === "spectate") {
      if (allow) {
        this.specYaw -= this.input.lookDX * 0.0025;
        this.specPitch = clamp(this.specPitch + this.input.lookDY * 0.0022, 0.05, 1.1);
        if (this.input.justPressed.has("KeyD") || this.input.justPressed.has("ArrowRight")) this.cycleSpectate(1);
        if (this.input.justPressed.has("KeyA") || this.input.justPressed.has("ArrowLeft")) this.cycleSpectate(-1);
      }
      let tgt = this.bots.find((b) => b.id === this.spectateId && b.alive);
      if (!tgt) {
        const list = this.spectateCandidates();
        if (list.length) { tgt = list[0]; this.spectateId = tgt.id; }
      }
      if (tgt) {
        const y = tgt.yaw + this.specYaw;
        const d = 5.4;
        const desired = this.tmpA.set(
          tgt.pos.x + Math.sin(y) * Math.cos(this.specPitch) * d,
          tgt.pos.y + 1.9 + Math.sin(this.specPitch) * d,
          tgt.pos.z + Math.cos(y) * Math.cos(this.specPitch) * d
        );
        this.camera.position.lerp(desired, 1 - Math.exp(-10 * dt));
        this.camera.lookAt(tgt.pos.x, tgt.pos.y + 1.4, tgt.pos.z);
        sound.setListener(this.camera.position.x, this.camera.position.y, this.camera.position.z, y);
      }
      this.vm.visible = false;
      return;
    }
    if (this.driven) {
      const v = this.driven;
      this.vm.visible = false;
      if (this.vehicleCamThird) {
        this.vehicleOrbitYaw = angleDamp(this.vehicleOrbitYaw, v.heading, 5.5, dt);
        if (allow) this.vehicleOrbitYaw -= this.input.lookDX * 0.0022;
        const d = v.kind === "truck" ? 10.5 : 7.8;
        const h = v.kind === "truck" ? 4.4 : 3.2;
        const desired = this.tmpA.set(v.pos.x - Math.sin(this.vehicleOrbitYaw) * d, v.pos.y + h, v.pos.z - Math.cos(this.vehicleOrbitYaw) * d);
        desired.y = Math.max(desired.y, terrainHeight(desired.x, desired.z) + 1.2);
        this.camera.position.lerp(desired, 1 - Math.exp(-12 * dt));
        this.camera.lookAt(v.pos.x, v.pos.y + 1.4, v.pos.z);
      } else {
        const fwd = v.forward(this.tmpA);
        this.camera.position.set(v.pos.x + fwd.x * 0.9, v.pos.y + 1.95, v.pos.z + fwd.z * 0.9);
        this.camera.lookAt(v.pos.x + fwd.x * 20, v.pos.y + 1.6, v.pos.z + fwd.z * 20);
      }
      p.yaw = v.heading + Math.PI;
      this.camera.fov = damp(this.camera.fov, this.settings.fov + Math.abs(v.speed) * 0.45, 7, dt);
      this.camera.updateProjectionMatrix();
      sound.setListener(this.camera.position.x, this.camera.position.y, this.camera.position.z, p.yaw);
      return;
    }
    // First-person combat / drop
    this.camera.position.copy(p.eyePos);
    const str = allow ? (this.input.keys.has("KeyD") ? 1 : 0) - (this.input.keys.has("KeyA") ? 1 : 0) : 0;
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.y = p.yaw + p.recoilY + sy;
    this.camera.rotation.x = p.pitch + p.recoilP + sx;
    this.camera.rotation.z = damp(this.camera.rotation.z, -str * 0.012 + (p.sliding ? 0.06 : 0), 10, dt);
    const st = p.stats;
    const zoom = st?.zoom ?? 1;
    let targetFov = this.settings.fov;
    if (p.chute === "freefall") targetFov += 16;
    else if (p.sprinting || p.sliding) targetFov += 6;
    targetFov = lerp(targetFov, this.settings.fov / zoom, p.adsAmt);
    this.camera.fov = damp(this.camera.fov, targetFov, 14, dt);
    this.camera.updateProjectionMatrix();
    const scoped = !!st && (st.opticType === "acog4x" || st.opticType === "sniper6x") && p.adsAmt > 0.72;
    this.vm.visible = this.phase === "combat" && !p.downed;
    this.vm.update(dt, {
      adsAmt: p.adsAmt,
      hideForScope: scoped,
      speed: Math.hypot(p.vel.x, p.vel.z),
      grounded: p.grounded,
      sprinting: p.sprinting,
      sliding: p.sliding,
      strafe: str,
      lookDX: this.input.lookDX,
      lookDY: this.input.lookDY,
      plating: p.action === "plate",
      platePct: p.action === "plate" ? 1 - p.actionT / p.actionTotal : 0,
      reloading: p.reloading > 0,
    });
    sound.setListener(this.camera.position.x, this.camera.position.y, this.camera.position.z, p.yaw);
  }
  // -------------------- HUD Snapshot & 3D Projection --------------------
  private projectMarker(id: string, kind: WorldMarker["kind"], label: string, wx: number, wy: number, wz: number, color: string, maxDist: number, out: WorldMarker[], isBot?: boolean) {
    const d = Math.hypot(wx - this.camera.position.x, wy - this.camera.position.y, wz - this.camera.position.z);
    if (d > maxDist || d < 2) return;
    this.tmpA.set(wx, wy, wz).project(this.camera);
    if (this.tmpA.z > 1) return;
    const x = (this.tmpA.x + 1) * 0.5;
    const y = (1 - this.tmpA.y) * 0.5;
    if (x < 0.03 || x > 0.97 || y < 0.06 || y > 0.94) return;
    out.push({ id, kind, label, dist: Math.round(d), x, y, color, inFront: true, isBot });
  }
  private bearingDeg(wx: number, wz: number): number {
    const dx = wx - this.player.pos.x;
    const dz = wz - this.player.pos.z;
    return ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
  }
  emitHud() {
    const p = this.player;
    const w = p.weapon;
    const def = p.def;
    const st = p.stats;
    const headingDeg = (((-p.yaw * 180) / Math.PI) % 360 + 360) % 360;
    const markers: WorldMarker[] = [];
    const blips: CompassBlip[] = [];
    if (this.pingPos) {
      this.projectMarker("ping", "ping", "WAYPOINT", this.pingPos.x, this.pingPos.y + 2, this.pingPos.z, "#facc15", 1400, markers);
      blips.push({ deg: this.bearingDeg(this.pingPos.x, this.pingPos.z), kind: "ping", color: "#facc15" });
    }
    if (this.contract) {
      const col = this.contract.kind === "bounty" ? "#ef4444" : this.contract.kind === "recon" ? "#38bdf8" : "#facc15";
      this.projectMarker("con", this.contract.kind === "bounty" ? "bounty" : "contract", this.contract.name, this.contract.targetX, terrainHeight(this.contract.targetX, this.contract.targetZ) + 2.5, this.contract.targetZ, col, 900, markers);
      blips.push({ deg: this.bearingDeg(this.contract.targetX, this.contract.targetZ), kind: "contract", color: col });
    }
    for (const d of this.entities.drops) {
      if (d.state === "used") continue;
      const col = d.kind === "loadout" ? "#fb7185" : "#f59e0b";
      this.projectMarker(`d_${d.id}`, d.kind, d.kind === "loadout" ? "LOADOUT" : "SUPPLY", d.pos.x, d.pos.y + 2.4, d.pos.z, col, 750, markers);
      blips.push({ deg: this.bearingDeg(d.pos.x, d.pos.z), kind: "supply", color: col });
    }
    for (const b of this.bots) {
      if (!b.friendly || !b.alive) continue;
      this.projectMarker(b.id, b.downed ? "downed" : "ally", b.downed ? "REVIVE" : b.name, b.pos.x, b.pos.y + 2.2, b.pos.z, b.downed ? "#ef4444" : b.color, 350, markers, true);
    }
    for (const rp of this.peers.values()) {
      if (!rp.peer.alive) continue;
      const ally = rp.peer.team === this.mp?.myTeam;
      if (ally || rp.pos.distanceTo(p.pos) < 55) {
        this.projectMarker(`p_${rp.peer.id}`, "peer", rp.peer.callsign, rp.pos.x, rp.pos.y + 2.2, rp.pos.z, ally ? "#38bdf8" : "#f87171", 400, markers, false);
      }
    }
    for (const sb of this.shotBlips.slice(-8)) {
      blips.push({ deg: this.bearingDeg(sb.x, sb.z), kind: "shot", color: "#ef4444" });
    }
    const aliveBots = this.bots.filter((b) => b.alive).length;
    const aliveHumans = (p.dead ? 0 : 1) + [...this.peers.values()].filter((x) => x.peer.alive).length;
    const teams = new Set<number>();
    for (const b of this.bots) if (b.alive) teams.add(b.team);
    if (!p.dead) teams.add(0);
    for (const rp of this.peers.values()) if (rp.peer.alive) teams.add(100 + rp.peer.team);
    let spectate: SpectateInfo | null = null;
    if (this.phase === "spectate") {
      const list = this.spectateCandidates();
      const idx = Math.max(0, list.findIndex((b) => b.id === this.spectateId));
      const t = list[idx];
      if (t) {
        spectate = {
          id: t.id, name: t.name, isBot: true, isAlly: t.friendly,
          hp: Math.max(0, Math.round(t.hp)), armor: Math.round(t.armor),
          kills: t.kills, weaponName: t.def.name, index: idx + 1, total: list.length,
        };
      }
    }
    const found = this.findPrompt();
    const hud: HudSnapshot = {
      phase: this.phase,
      mode: this.mode,
      weather: this.sky.preset.kind,
      poiName: poiNameAt(p.pos.x, p.pos.y, p.pos.z),
      hp: Math.max(0, Math.round(p.hp)), maxHp: p.maxHp,
      armor: Math.round(p.armor), maxArmor: p.maxArmor,
      plates: p.plates, bandages: p.bandages, medkits: p.medkits,
      frags: p.frags, smokes: p.smokes, cash: p.cash,
      hasSelfRevive: p.hasSelfRevive, killstreak: p.killstreak, uavTimeLeft: this.uavTimer,
      weaponId: w?.defId ?? null,
      weaponName: def?.name ?? "UNARMED",
      weaponClass: def ? CLASS_LABELS[def.cls] : "",
      weaponRarity: (w?.rarity ?? "common") as Rarity,
      weaponAuto: def?.auto ?? false,
      weaponAttachCount: w ? Object.values(w.attachments).filter(Boolean).length : 0,
      caliber: def ? CALIBER_LABELS[def.caliber] : "",
      magAmmo: w?.magAmmo ?? 0,
      magSize: st?.magSize ?? 0,
      reserveAmmo: def ? p.reserve[def.caliber] : 0,
      reloading: p.reloading > 0,
      reloadPct: p.reloading > 0 ? 1 - p.reloading / p.reloadTotal : 0,
      slots: p.weapons.map((sw, i) => ({
        index: i, defId: sw?.defId ?? null, name: sw ? WEAPONS[sw.defId].code : "EMPTY",
        rarity: (sw?.rarity ?? "common") as Rarity, active: i === p.slot,
        magAmmo: sw?.magAmmo ?? 0, attachCount: sw ? Object.values(sw.attachments).filter(Boolean).length : 0,
      })),
      adsAmt: p.adsAmt,
      opticType: st?.opticType ?? "iron",
      adsZoom: st?.zoom ?? 1,
      spreadPx: clamp(p.currentSpreadDeg() * 6.5, 3, 46),
      crouched: p.crouched, sliding: p.sliding, sprinting: p.sprinting,
      speedKmh: Math.round((this.driven ? Math.abs(this.driven.speed) : Math.hypot(p.vel.x, p.vel.z, p.chute === "freefall" ? p.vel.y : 0)) * 3.6),
      altitude: Math.max(0, Math.round(p.pos.y - terrainHeight(p.pos.x, p.pos.z))),
      chuteState: p.chute,
      canJump: this.phase === "infil" && this.canJump,
      infilPct: clamp(this.planeT / this.planeDur, 0, 1),
      aliveCount: aliveBots + aliveHumans,
      humanCount: aliveHumans,
      botCount: aliveBots,
      teamCount: teams.size,
      kills: p.kills, damage: p.damage, matchTime: this.matchTime,
      zonePhase: Math.min(7, this.zone.phase + 1),
      zoneState: this.zone.state,
      zoneTime: Math.max(0, this.zone.timer),
      zoneDist: Math.round(this.zone.distToSafe(p.pos.x, p.pos.z)),
      inZone: !this.zone.isOutside(p.pos.x, p.pos.z),
      finalCircle: this.zone.isFinalCircle,
      headingDeg, compassBlips: blips, markers,
      prompt: found.prompt,
      actionLabel: this.reviveTarget ? `REVIVING ${this.reviveTarget.name}` : p.action === "plate" ? "APPLYING ARMOR" : p.action === "selfrevive" ? "SELF-REVIVING" : p.action ? `USING ${p.action.toUpperCase()}` : null,
      actionPct: this.reviveTarget ? this.reviveT / 3.2 : p.action ? 1 - p.actionT / p.actionTotal : 0,
      inVehicle: !!this.driven,
      vehicleName: this.driven?.spec.name ?? "",
      vehicleHpPct: this.driven ? Math.max(0, Math.round((this.driven.hp / this.driven.maxHp) * 100)) : 0,
      vehicleBoostPct: this.driven ? Math.round(this.driven.boost) : 0,
      vehicleCamThird: this.vehicleCamThird,
      downed: p.downed, bleedout: Math.max(0, p.bleedout),
      beingRevived: this.bots.some((b) => b.friendly && b.alive && b.state === "revive" && b.reviveTarget === "player" && b.pos.distanceTo(p.pos) < 3.2),
      selfReviving: p.action === "selfrevive",
      spectate,
      teammates: this.bots.filter((b) => b.friendly).map((b) => ({
        id: b.id, name: b.name, isBot: true, hp: Math.max(0, Math.round(b.hp)),
        armor: Math.round(b.armor), alive: b.alive, downed: b.downed,
        reviving: b.state === "revive", kills: b.kills, color: b.color,
      })),
      contract: this.contract ? { ...this.contract } : null,
      contractsDone: this.contractsDone,
      nearBuyStation: !!found.buy,
      pointerLocked: this.pointerLocked,
      mpCode: this.mp?.code ?? null,
      fps: this.fps,
    };
    this.emit({ type: "hud", hud });
  }
  // -------------------- Zoomed Minimap & Full Tactical Map --------------------
  drawMap(ctx: CanvasRenderingContext2D, w: number, h: number, full: boolean) {
    const src = this.world.mapCanvas;
    if (!src.width) return;
    ctx.save();
    ctx.fillStyle = "#0b1a24";
    ctx.fillRect(0, 0, w, h);
    // Minimap shows a crisp 320m tactical window (or 1400m during infil/full map!)
    const span = full || this.phase === "infil" ? MAP_SIZE : this.driven ? 420 : 290;
    const cx = full || this.phase === "infil" ? 0 : this.player.pos.x;
    const cz = full || this.phase === "infil" ? 0 : this.player.pos.z;
    const sc = w / span;
    if (!full && this.settings.minimapRotate && this.phase !== "infil") {
      ctx.translate(w / 2, h / 2);
      ctx.rotate(this.player.yaw);
      ctx.translate(-w / 2, -h / 2);
    }
    const toX = (wx: number) => (wx - cx) * sc + w / 2;
    const toY = (wz: number) => (wz - cz) * sc + h / 2;
    // Draw map image
    ctx.drawImage(src, toX(-HALF_MAP), toY(-HALF_MAP), MAP_SIZE * sc, MAP_SIZE * sc);
    // Toxic gas tint OUTSIDE current safe circle (even-odd fill!)
    ctx.fillStyle = "rgba(163, 210, 32, 0.24)";
    ctx.beginPath();
    ctx.rect(-w, -h, w * 3, h * 3);
    ctx.arc(toX(this.zone.center.x), toY(this.zone.center.z), Math.max(1, this.zone.radius * sc), 0, Math.PI * 2, true);
    ctx.fill("evenodd");
    // Current gas edge
    ctx.strokeStyle = "#bef264";
    ctx.lineWidth = full ? 2.5 : 2;
    ctx.beginPath();
    ctx.arc(toX(this.zone.center.x), toY(this.zone.center.z), Math.max(1, this.zone.radius * sc), 0, Math.PI * 2);
    ctx.stroke();
    // Next safe circle (white) + Recon-revealed future circles (dashed yellow!)
    const nx = this.zone.next;
    ctx.strokeStyle = "rgba(255,255,255,0.92)";
    ctx.lineWidth = full ? 2 : 1.5;
    ctx.beginPath();
    ctx.arc(toX(nx.x), toY(nx.z), Math.max(1, nx.r * sc), 0, Math.PI * 2);
    ctx.stroke();
    for (let r = 1; r <= this.zone.revealExtra; r++) {
      const fc = this.zone.plan[this.zone.phase + r];
      if (!fc) break;
      ctx.save();
      ctx.strokeStyle = "#facc15";
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(toX(fc.x), toY(fc.z), Math.max(1, fc.r * sc), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    // Flight path during infil/drop
    if (this.phase === "infil" || this.phase === "drop") {
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.65)";
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(toX(this.planeFrom.x), toY(this.planeFrom.z));
      ctx.lineTo(toX(this.planeTo.x), toY(this.planeTo.z));
      ctx.stroke();
      ctx.restore();
    }
    // Buy stations (cyan $)
    for (const bs of this.world.buyStations) {
      const x = toX(bs.x), y = toY(bs.z);
      ctx.fillStyle = "#083344";
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(x, y, full ? 6.5 : 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      if (full) {
        ctx.fillStyle = "#22d3ee";
        ctx.font = "bold 9px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("$", x, y + 3);
      }
    }
    // Available contracts
    if (!this.contract) {
      for (const cp of this.entities.contracts) {
        if (cp.taken) continue;
        const x = toX(cp.pos.x), y = toY(cp.pos.z);
        ctx.fillStyle = cp.kind === "bounty" ? "#ef4444" : cp.kind === "recon" ? "#38bdf8" : "#facc15";
        ctx.fillRect(x - 3, y - 3, 6, 6);
      }
    } else {
      const x = toX(this.contract.targetX), y = toY(this.contract.targetZ);
      ctx.strokeStyle = this.contract.kind === "bounty" ? "#ef4444" : "#facc15";
      ctx.fillStyle = this.contract.kind === "bounty" ? "rgba(239,68,68,0.22)" : "rgba(250,204,21,0.22)";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, this.contract.kind === "bounty" ? Math.max(10, 26 * sc) : 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    // Vehicles
    ctx.fillStyle = "#e2e8f0";
    for (const v of this.entities.vehicles) {
      if (v.dead) continue;
      ctx.fillRect(toX(v.pos.x) - 2.5, toY(v.pos.z) - 2.5, 5, 5);
    }
    // Airdrops
    for (const d of this.entities.drops) {
      if (d.state === "used") continue;
      ctx.fillStyle = d.kind === "loadout" ? "#fb7185" : "#f59e0b";
      ctx.fillRect(toX(d.pos.x) - 4.5, toY(d.pos.z) - 4.5, 9, 9);
    }
    // Gunfire red blips & UAV sweep!
    for (const sb of this.shotBlips) {
      ctx.fillStyle = "rgba(239,68,68,0.9)";
      ctx.beginPath(); ctx.arc(toX(sb.x), toY(sb.z), 3.5, 0, Math.PI * 2); ctx.fill();
    }
    if (this.uavTimer > 0) {
      for (const b of this.bots) {
        if (!b.alive || b.friendly) continue;
        ctx.fillStyle = "#ef4444";
        ctx.beginPath(); ctx.arc(toX(b.pos.x), toY(b.pos.z), full ? 4 : 3.2, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Squadmates
    for (const b of this.bots) {
      if (!b.friendly || !b.alive) continue;
      ctx.fillStyle = b.downed ? "#ef4444" : b.color;
      ctx.beginPath(); ctx.arc(toX(b.pos.x), toY(b.pos.z), full ? 4.5 : 3.5, 0, Math.PI * 2); ctx.fill();
    }
    // Ping marker
    if (this.pingPos) {
      const x = toX(this.pingPos.x), y = toY(this.pingPos.z);
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x + 5, y); ctx.lineTo(x, y + 7); ctx.lineTo(x - 5, y); ctx.closePath(); ctx.stroke();
    }
    // POI labels on full map
    if (full) {
      ctx.textAlign = "center";
      for (const poi of POIS) {
        const x = toX(poi.x), y = toY(poi.z);
        ctx.font = poi.tag === "UNDERGROUND" ? "700 10px monospace" : "700 12px sans-serif";
        ctx.fillStyle = "rgba(0,0,0,0.75)";
        ctx.fillText(poi.name, x + 1, y + 1);
        ctx.fillStyle = poi.tag === "UNDERGROUND" ? "#fbbf24" : "#f8fafc";
        ctx.fillText(poi.name, x, y);
      }
      // Grid labels A-H, 1-8
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.font = "600 10px monospace";
      for (let i = 0; i < 8; i++) {
        ctx.fillText(String.fromCharCode(65 + i), (i + 0.5) * (w / 8), 12);
        ctx.fillText(String(i + 1), 10, (i + 0.5) * (h / 8) + 4);
      }
    }
    // Player FOV cone + arrow
    const px = toX(this.player.pos.x), py = toY(this.player.pos.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-this.player.yaw);
    if (!full) {
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 38);
      g.addColorStop(0, "rgba(250,204,21,0.32)");
      g.addColorStop(1, "rgba(250,204,21,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 38, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = "#facc15";
    ctx.strokeStyle = "#090d10";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -7); ctx.lineTo(5.5, 5.5); ctx.lineTo(0, 2.5); ctx.lineTo(-5.5, 5.5); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.restore();
  }
  pingFromMapNorm(nx: number, ny: number) {
    const wx = clamp((nx - 0.5) * MAP_SIZE, -HALF_MAP, HALF_MAP);
    const wz = clamp((ny - 0.5) * MAP_SIZE, -HALF_MAP, HALF_MAP);
    this.setPing(wx, wz);
  }
  // Used by Lobby/HUD for rarity accent
  static rarityColor(r: Rarity) { return RARITY_COLORS[r]; }
}
