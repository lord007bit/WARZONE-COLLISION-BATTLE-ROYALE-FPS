// ============================================================
// GAME — match orchestration, combat resolution, all systems
// ============================================================
import * as THREE from "three";
import { World, terrainHeight, POIS, ISLAND_R } from "./world";
import { SkyEnv, WEATHERS, WeatherKind } from "./sky";
import { ParticleFX } from "./particles";
import { LootManager, LootEntity } from "./loot";
import { Bot, BotManager, BotSensors, BotHooks, TargetInfo, Difficulty, BOT_NAMES } from "./bots";
import { VehicleManager, Vehicle } from "./vehicles";
import { Zone } from "./zone";
import { Player, InputState, PlayerHooks } from "./player";
import { ViewModel } from "./viewmodel";
import {
  GamePhase, SquadMode, HudState, KillEntry, ContractState, MatchEndStats,
  SettingsData, UIEvent, Rarity, RARITY_ORDER, WeaponInstance, DamageEvent, LookMode,
} from "./types";
import { WEAPONS, magSizeWith, rarityDmgMult } from "./weaponsData";
import { clamp, lerp, damp, mulberry32, raySphere, rayAABB, pick, fmtTime } from "./utils";
import { audio } from "./audio";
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

type Emit = (ev: UIEvent) => void;

interface Grenade {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  timer: number;
  mesh: THREE.Mesh;
  byPlayer: boolean;
}

export class Game {
  canvas: HTMLCanvasElement;
  emit: Emit;
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  world: World;
  sky: SkyEnv;
  fx: ParticleFX;
  loot: LootManager;
  bots: BotManager;
  vehicles: VehicleManager;
  zone: Zone;
  player: Player;
  vm: ViewModel;
  settings: SettingsData;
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

  time = 0;
  matchTime = 0;
  lastFrame = 0;
  raf = 0;
  hudAcc = 0;
  killId = 1;

  // match state
  plane = new THREE.Group();
  planeFrom = new THREE.Vector3();
  planeTo = new THREE.Vector3();
  planeT = 0;
  canJump = false;
  grenades: Grenade[] = [];
  contracts: ContractState[] = [];
  supplyTimer = 0;
  camShake = 0;
  hitFlashT = 0;
  headshotFlash = false;
  spectateTarget: Bot | null = null;
  deathInfo: { killer: string; weapon: string } | null = null;
  drivenVehicle: Vehicle | null = null;
  reviveTarget: Bot | null = null;
  reviveT = 0;
  lootMessage = "";
  lootMessageT = 0;
  skirmishT = 8;
  engineLoop: { stop: () => void; setParam?: (k: string, v: number) => void } | null = null;
  windLoop: { stop: () => void } | null = null;
  rainLoop: { stop: () => void } | null = null;
  planeLoop: { stop: () => void } | null = null;
  private rng = mulberry32(Date.now() % 100000);
  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private menuAngle = 0;
  private disposed = false;
  onMatchEnd: ((stats: MatchEndStats) => void) | null = null;

  constructor(canvas: HTMLCanvasElement, emit: Emit, settings: SettingsData) {
    this.canvas = canvas;
    this.emit = emit;
    this.settings = settings;
    this.renderer = Game.createRenderer(canvas, settings);
    this.controls = new PointerControl(canvas, {
      onLook: (dx, dy) => this.applyLook(dx, dy),
      onModeChange: (mode) => this.onLookModeChange(mode),
      onFallback: (reason) => this.onLookFallback(reason),
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = settings.quality !== "low";
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(settings.fov, 1, 0.08, 2600);
    this.scene.add(this.camera);
    this.world = new World();
    this.sky = new SkyEnv(this.scene, settings.quality);
    this.fx = new ParticleFX(this.scene, settings.quality);
    this.loot = new LootManager(this.scene);
    this.bots = new BotManager(this.scene);
    this.vehicles = new VehicleManager(this.scene);
    this.zone = new Zone(this.scene, this.rng);
    this.player = new Player();
    this.vm = new ViewModel(this.camera);
    this.zone.wall.visible = false;
    this.buildPlane();
  }

  /**
   * Builds the renderer with a typed error instead of letting a three.js
   * exception bubble up as an unexplained black screen.
   */
  private static createRenderer(
    canvas: HTMLCanvasElement,
    settings: SettingsData,
  ): THREE.WebGLRenderer {
    try {
      return new THREE.WebGLRenderer({
        canvas,
        antialias: settings.quality !== "low",
        powerPreference: "high-performance",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown renderer failure";
      throw new GameInitError("renderer-failed", message);
    }
  }

  init() {
    this.applyQuality();
    this.world.build(this.settings.quality);
    this.scene.add(this.world.group);
    // bunker interior light
    const bl = new THREE.PointLight(0xffd9a0, 14, 26, 1.8);
    bl.position.copy(this.world.bunkerLightPos);
    this.scene.add(bl);
    const bl2 = new THREE.PointLight(0xffd9a0, 8, 18, 1.8);
    bl2.position.set(this.world.bunkerLightPos.x + 12, 4, this.world.bunkerLightPos.z);
    this.scene.add(bl2);
    this.sky.setWeather(WEATHERS.clear, this.renderer);
    this.attachInput();
    this.resize();
    window.addEventListener("resize", this.resize);
    this.lastFrame = performance.now();
    this.loop();
    this.setPhase("menu");
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    this.detachInput();
    this.controls.dispose();
    audio.stopAllLoops();
    this.renderer.dispose();
  }

  resize = () => {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  applyQuality() {
    const q = this.settings.quality;
    const pr = q === "low" ? 0.7 : q === "medium" ? 1 : Math.min(window.devicePixelRatio, 1.6);
    this.renderer.setPixelRatio(pr);
    this.renderer.shadowMap.enabled = q !== "low";
  }

  setSettings(s: SettingsData) {
    this.settings = s;
    this.applyQuality();
    if (this.phase === "menu") this.camera.fov = s.fov;
    this.camera.updateProjectionMatrix();
    audio.volumes.master = s.volumeMaster;
    audio.volumes.sfx = s.volumeSfx;
    audio.volumes.music = s.volumeMusic;
    audio.applyVolumes();
  }

  // ============================================================
  // INPUT
  // ============================================================
  private onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat) return;
    this.input.keys.add(e.code);
    this.input.justPressed.add(e.code);
    if (["Space", "Tab", "KeyM"].includes(e.code)) e.preventDefault();
    if (this.uiBlocking) return;

    // Escape pauses from every playable phase (infil, drop, combat, spectate),
    // in both the native and the fallback control mode.
    if (e.code === "Escape" && this.isInMatch()) {
      e.preventDefault();
      this.setPaused(!this.pausedByUser);
      return;
    }
    if (this.phase === "spectate") {
      if (e.code === "KeyQ" || e.code === "ArrowLeft") this.cycleSpectate(-1);
      if (e.code === "KeyE" || e.code === "ArrowRight") this.cycleSpectate(1);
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
    if (e.button === 2) this.input.rmb = true;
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
      this.phase === "spectate"
    );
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
    if (!this.isInMatch()) return false;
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
    }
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
  private buildPlane() {
    const fusM = new THREE.MeshStandardMaterial({ color: 0x5a6152, roughness: 0.6, metalness: 0.3 });
    const darkM = new THREE.MeshStandardMaterial({ color: 0x33373c, roughness: 0.7 });
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 26, 10), fusM);
    fus.rotation.x = Math.PI / 2;
    this.plane.add(fus);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(2.2, 10, 8), fusM);
    nose.position.z = 13; // nose forward (+Z)
    this.plane.add(nose);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(30, 0.5, 4.5), fusM);
    wing.position.z = 2;
    this.plane.add(wing);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.6, 4.5, 3), darkM);
    tail.position.set(0, 3.4, -11.5);
    this.plane.add(tail);
    const hstab = new THREE.Mesh(new THREE.BoxGeometry(9, 0.4, 2.4), darkM);
    hstab.position.set(0, 1.4, -11.5);
    this.plane.add(hstab);
    for (const sx of [-7, 7]) {
      const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 3.4, 8), darkM);
      eng.rotation.x = Math.PI / 2;
      eng.position.set(sx, -1, 3);
      this.plane.add(eng);
    }
    this.plane.visible = false;
    this.scene.add(this.plane);
  }

  startMatch(mode: SquadMode) {
    audio.ensure();
    this.mode = mode;
    this.rng = mulberry32((Date.now() % 1000000) + 7);
    this.loot.spawnAll(this.world, this.rng);
    this.vehicles.spawnAll(this.world);
    this.zone.reset();
    this.zone.wall.visible = false;
    this.bots.clear();
    this.player.reset();
    this.grenades = [];
    this.totalTeams = teamCountForMode(mode);
    // The recon contract binds to a real POI instead of a hard-coded coordinate.
    const reconPoi = pick(this.rng, POIS);
    this.reconPoi = { name: reconPoi.name, x: reconPoi.x, z: reconPoi.z };
    this.contracts = rollContracts(this.rng, this.reconPoi);
    this.contractTickAcc = 0;
    this.matchTime = 0;
    this.deathInfo = null;
    this.drivenVehicle = null;
    this.spectateTarget = null;
    this.reviveTarget = null;
    this.killId = 1;
    this.skirmishT = 10;
    this.camShake = 0;
    this.stats = { died: false, headshots: 0, revives: 0, shotsFired: 0, shotsHit: 0 };
    this.pausedByUser = false;

    // weather
    const wk: WeatherKind =
      this.settings.weather === "random"
        ? pick(this.rng, ["clear", "clear", "dusk", "rain", "fog"] as WeatherKind[])
        : (this.settings.weather as WeatherKind);
    const preset = WEATHERS[wk];
    this.sky.setWeather(preset, this.renderer);
    this.fx.setRain(preset.rain, this.settings.quality);
    this.world.windowMat.emissiveIntensity = wk === "dusk" ? 1.4 : wk === "rain" || wk === "fog" ? 0.5 : 0.05;
    this.world.lampMat.emissiveIntensity = wk === "dusk" ? 2.2 : 0.15;
    audio.stopAllLoops();
    this.windLoop = audio.startWind(wk === "rain" ? 0.9 : 0.4);
    if (preset.rain) this.rainLoop = audio.startRain();

    // ---- spawn bots ----
    const squadSize = squadSizeForMode(mode);
    const teamCount = this.totalTeams;
    // player team = 0
    const names = [...BOT_NAMES].sort(() => this.rng() - 0.5);
    let ni = 0;
    for (let t = 0; t < teamCount; t++) {
      const friendly = t === 0;
      const poi = POIS[Math.floor(this.rng() * POIS.length)];
      for (let m = 0; m < squadSize; m++) {
        if (friendly && m === 0) continue; // the human player
        const diff: Difficulty = this.rng() < 0.3 ? 0 : this.rng() < 0.72 ? 1 : 2;
        const name = `${names[ni % names.length]}-${Math.floor(this.rng() * 89 + 10)}`;
        ni++;
        const ox = (this.rng() - 0.5) * 36;
        const oz = (this.rng() - 0.5) * 36;
        const b = this.bots.spawnBot(name, t, diff, friendly, poi.x + ox, poi.z + oz);
        b.destination.set(poi.x + ox, 0, poi.z + oz);
      }
    }

    // ---- plane path ----
    const ang = this.rng() * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    this.planeFrom.copy(dir).multiplyScalar(-820).setY(240);
    this.planeTo.copy(dir).multiplyScalar(820).setY(240);
    this.planeT = 0;
    this.plane.position.copy(this.planeFrom);
    this.plane.visible = true;
    this.plane.rotation.set(0, Math.atan2(dir.x, dir.z), 0); // +Z faces travel dir
    this.canJump = false;

    // player starts in plane
    this.player.pos.copy(this.planeFrom);
    this.player.chute = "freefall";
    this.player.yaw = Math.atan2(-dir.x, -dir.z);
    this.player.pitch = -0.3;
    this.vm.setWeapon(this.player.weapon);
    this.setPhase("infil");
    this.planeLoop = audio.startPlaneLoop();
    // Ask for pointer lock inside the deploy click gesture; if the browser
    // refuses, PointerControl drops to the drag fallback on its own.
    this.controls.request();
    this.emit({ type: "contract", contracts: this.contracts });
    this.announce("INSERTION", `${preset.name} — ${mode.toUpperCase()} — ALL HOSTILES ARE AI COMBATANTS`, "info");
  }

  quitToMenu() {
    this.cleanupMatch();
    this.setPhase("menu");
  }

  private cleanupMatch() {
    audio.stopAllLoops();
    this.windLoop = null;
    this.rainLoop = null;
    this.planeLoop = null;
    this.engineLoop = null;
    this.plane.visible = false;
    this.bots.clear();
    this.loot.clear();
    this.vehicles.clear();
    this.fx.setRain(false, this.settings.quality);
    this.zone.wall.visible = false;
    this.drivenVehicle = null;
    this.pausedByUser = false;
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
    audio.contractDone();
    this.announce("CONTRACT COMPLETE", `${c.name} — +2 ARMOR PLATES`, "good");
  }

  // ============================================================
  // COMBAT RESOLUTION
  // ============================================================
  private playerHooks: PlayerHooks = {
    fire: (origin, dir, w) => {
      this.resolveShot(origin, dir, w, { player: true });
      const def = WEAPONS[w.defId];
      audio.gunshot(def.cls, undefined, w.attachments.muzzle === "suppressor");
      const mp = this.vm.getMuzzleWorld(this.tmpV);
      this.fx.muzzle(mp, def.cls === "sniper" || def.cls === "shotgun", true);
      this.vm.kick(def.recoilV * 0.06);
      this.camShake = Math.min(this.camShake + def.recoilV * 0.05, 0.4);
    },
    throwGrenade: (origin, dir) => {
      this.spawnGrenade(origin, dir, true);
    },
    reloadSound: (s) => audio.reload(s),
    equipSound: () => audio.equip(),
    footstep: (surf, vol) => audio.footstep(surf, vol),
    healSound: (k) => (k === "plate" ? audio.plate() : audio.heal()),
    landDamage: (dmg) => {
      const r = this.player.applyDamage(dmg);
      audio.hurt();
      this.camShake = 0.4;
      if (r.died) this.onPlayerDeath("GRAVITY", "the ground", false);
    },
    interactPressed: () => this.tryPickup(),
    toggleFire: () => this.tryUse(),
  };

  private botHooks: BotHooks = {
    resolveShot: (bot, dir) => {
      const origin = bot.eyePos;
      this.resolveShot(origin, dir, bot.weapon, { bot });
      const def = WEAPONS[bot.weapon.defId];
      const dist = bot.pos.distanceTo(this.player.pos);
      if (dist < 320) {
        audio.gunshot(def.cls, bot.pos, bot.weapon.attachments.muzzle === "suppressor");
      } else {
        audio.distantShot(bot.pos);
      }
      if (dist < 200) {
        const mp = this.tmpV.copy(origin).addScaledVector(dir, 0.8);
        this.fx.muzzle(mp, false, false);
      }
    },
    footstep: (pos) => audio.botFootstep(pos),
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
        d.x += (Math.random() - 0.5) * 0.09;
        d.y += (Math.random() - 0.5) * 0.09;
        d.z += (Math.random() - 0.5) * 0.09;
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
    let hitKind: "world" | "bot" | "player" | "vehicle" | "explosive" = "world";
    let hitBot: Bot | null = null;
    let hitVehicle: Vehicle | null = null;
    let headshot = false;
    let explosive: { hp: number; dead: boolean; pos: THREE.Vector3; aabb: { min: THREE.Vector3; max: THREE.Vector3 } } | null = null;

    // bots
    for (const b of this.bots.bots) {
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

    // damage falloff
    const dist = bestT;
    const dmgMult = rarityDmgMult(w.rarity, def) *
      lerp(1, def.minDmgMult, clamp((dist - def.range[0]) / (def.range[1] - def.range[0]), 0, 1));
    let dmg = def.damage * dmgMult;
    if (headshot) dmg *= def.headMult;

    switch (hitKind) {
      case "world": {
        const hard = wHit.aabb !== undefined;
        this.fx.impact(hitPoint, hard);
        break;
      }
      case "explosive": {
        this.fx.impact(hitPoint, true);
        explosive!.hp -= dmg;
        if (explosive!.hp <= 0) this.detonateBarrel(explosive!, shooter);
        break;
      }
      case "vehicle": {
        this.fx.impact(hitPoint, true);
        hitVehicle!.hp -= dmg;
        if (hitVehicle!.hp <= 0 && !hitVehicle!.dead) this.explodeVehicle(hitVehicle!, shooter);
        else if (hitVehicle!.hp < hitVehicle!.maxHp * 0.35) {
          if (Math.random() < 0.3) this.fx.dustKick(hitVehicle!.pos);
        }
        break;
      }
      case "bot": {
        const b = hitBot!;
        this.fx.blood(hitPoint);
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
            if (b.state !== "engage" && Math.random() < 0.6) b.state = "engage";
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
      case "player": {
        this.fx.blood(hitPoint);
        let pdmg = dmg * (shooter.bot ? shooter.bot.skill.dmgMult : 1);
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
        if (res.died) this.onPlayerDeath(shooter.bot?.name ?? "HOSTILE", WEAPONS[w.defId].name, headshot);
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
    v.kill();
    const p = v.pos.clone();
    p.y += 1;
    this.explosionAt(p, 10, shooter);
    if (this.drivenVehicle === v) {
      const res = this.player.applyDamage(120);
      if (res.died) this.onPlayerDeath("VEHICLE", "explosion", false);
    }
  }

  private explosionAt(pos: THREE.Vector3, radius: number, shooter: { player?: boolean; bot?: Bot }) {
    this.fx.explosion(pos, radius);
    audio.explosion(pos);
    const d2p = pos.distanceTo(this.player.pos);
    if (d2p < 40) this.camShake = Math.min(this.camShake + (1 - d2p / 40) * 0.8, 1);
    // damage bots
    for (const b of this.bots.bots) {
      if (!b.alive) continue;
      const d = b.pos.distanceTo(pos);
      if (d < radius && this.losClear(pos, this.tmpV.set(b.pos.x, b.pos.y + 1, b.pos.z))) {
        const dmg = lerp(160, 20, d / radius);
        const res = b.takeDamage(dmg);
        if (res.died) this.onBotKilled(b, shooter, false);
      }
    }
    // damage player
    if (d2p < radius && this.losClear(pos, this.player.eyePos)) {
      const dmg = lerp(150, 15, d2p / radius);
      const res = this.player.applyDamage(dmg);
      audio.hurt();
      if (res.died) this.onPlayerDeath(shooter.bot?.name ?? (shooter.player ? "OWN DEMOLITION" : "EXPLOSION"), "explosion", false);
    }
    // chain vehicles
    for (const v of this.vehicles.vehicles) {
      if (v.dead) continue;
      if (v.pos.distanceTo(pos) < radius) {
        v.hp -= 140;
        if (v.hp <= 0) this.explodeVehicle(v, shooter);
      }
    }
    for (const ex of this.world.explosives) {
      if (ex.dead) continue;
      if (ex.pos.distanceTo(pos) < radius) {
        ex.hp = 0;
        this.detonateBarrel(ex, shooter);
      }
    }
  }

  private spawnGrenade(origin: THREE.Vector3, dir: THREE.Vector3, byPlayer: boolean) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x2c3a28, roughness: 0.5 })
    );
    mesh.position.copy(origin);
    this.scene.add(mesh);
    this.grenades.push({
      pos: origin.clone(),
      vel: dir.clone().multiplyScalar(17).add(new THREE.Vector3(0, 4.5, 0)),
      timer: 2.4,
      mesh,
      byPlayer,
    });
  }

  private updateGrenades(dt: number) {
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
        this.grenades.splice(i, 1);
        this.explosionAt(g.pos.clone(), 9, g.byPlayer ? { player: true } : {});
      }
    }
  }

  // ============================================================
  // KILLS / DEATH
  // ============================================================
  private onBotKilled(b: Bot, killer: { player?: boolean; bot?: Bot }, headshot: boolean) {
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
        if (b.friendly) this.announce("SQUADMATE DOWN", `${b.name} needs a revive [F]`, "warn");
        return;
      }
    }
    b.alive = false;
    b.downed = false;
    b.state = "dead";
    b.deathProcessed = true;
    b.parts.group.rotation.x = -Math.PI / 2;
    b.parts.group.position.y = 0.2;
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

  private emitKillfeed(killer: string, victim: string, weapon: string, headshot: boolean) {
    const entry: KillEntry = { id: this.killId++, killer, victim, weapon, headshot, t: this.time };
    this.emit({ type: "killfeed", entry });
  }

  private onPlayerDeath(killerName: string, weapon: string, headshot: boolean) {
    if (this.player.dead) return;
    const mates = this.bots.bots.filter((b) => b.friendly && b.alive && !b.downed);
    if (!this.player.downed && mates.length > 0 && this.mode !== "solo") {
      // go down
      this.player.downed = true;
      this.player.bleedout = 30;
      this.player.hp = 20;
      this.announce("YOU ARE DOWN", "A squadmate is coming — stay alive", "warn");
      audio.stinger(false);
      return;
    }
    this.killPlayer(killerName, weapon, headshot);
  }

  /**
   * Final death: sets the `died` flag the API stores, releases the controls and
   * either hands over to spectating or ends the match.
   *
   * Every path that used to write `player.dead = true` by hand funnels through
   * here, so `died` can never disagree with `player.dead`.
   */
  private killPlayer(killerName: string, weapon: string, headshot: boolean): void {
    if (this.player.dead) return;
    this.player.dead = true;
    this.player.downed = false;
    this.stats.died = true;
    this.deathInfo = { killer: killerName, weapon };
    audio.stinger(false);
    this.emitKillfeed(killerName, this.callsign, weapon, headshot);
    this.controls.release();

    const aliveMates = this.bots.bots.filter((b) => b.friendly && b.alive);
    if (aliveMates.length > 0) {
      this.spectateTarget = aliveMates[0];
      this.setPhase("spectate");
      this.announce("K.I.A.", `Eliminated by ${killerName} — spectating ${aliveMates[0].name}`, "warn");
    } else {
      this.announce("K.I.A.", `Eliminated by ${killerName} — ${weapon}`, "warn");
      this.finishMatch(false);
    }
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
    if (this.phase !== "combat" && this.phase !== "spectate") return;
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
    };
    this.setPhase(won ? "victory" : "defeat");
    audio.stinger(won);
    this.controls.release();
    this.emit({ type: "matchEnd", stats });
    this.onMatchEnd?.(stats);
  }

  // ============================================================
  // INTERACTION
  // ============================================================
  private tryPickup() {
    if (this.phase !== "combat" || this.player.downed) return;
    // supply crate first
    const crate = this.loot.findCrate(this.player.pos, 3.2);
    if (crate) {
      const contents = this.loot.lootCrateContents(crate);
      const msg = this.player.giveLoot({ kind: "weapon", weapon: contents.weapon });
      this.player.plates = Math.min(this.player.plates + 2, 5);
      this.player.medkits = Math.min(this.player.medkits + 1, 3);
      this.vm.setWeapon(this.player.weapon);
      audio.pickup();
      this.contractProgress("supply");
      this.showLootMsg(`${msg ?? "SUPPLY"} +2 PLATES +MEDKIT`);
      return;
    }
    const it = this.loot.findNearest(this.player.eyePos, 2.6);
    if (!it) return;
    if (it.spec.kind === "attachment") {
      // attach to current weapon if slot free
      const w = this.player.weapon;
      if (!w) { this.showLootMsg("NO WEAPON EQUIPPED"); return; }
      const attId = it.spec.attachmentId!;
      const slot = (attId === "reflex" || attId === "holo2x" || attId === "scope4x") ? "optic"
        : (attId === "suppressor" || attId === "compensator") ? "muzzle"
        : attId === "extmag" ? "mag" : "under";
      if (w.attachments[slot]) { this.showLootMsg(`${slot.toUpperCase()} SLOT OCCUPIED`); return; }
      w.attachments[slot] = attId;
      if (slot === "mag") w.magAmmo = Math.min(w.magAmmo + 5, magSizeWith(WEAPONS[w.defId], "extmag"));
      this.loot.take(it);
      this.vm.setWeapon(w);
      audio.pickup();
      this.contractProgress("scavenger");
      this.showLootMsg(`ATTACHED ${it.label}`);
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
    // F key: vehicles + revive
    if (this.phase !== "combat") return;
    if (this.drivenVehicle) {
      // exit
      const v = this.drivenVehicle;
      v.occupied = false;
      this.drivenVehicle = null;
      this.player.inVehicle = false;
      const side = new THREE.Vector3(-1.6, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), v.heading);
      this.player.pos.set(v.pos.x + side.x, terrainHeight(v.pos.x + side.x, v.pos.z + side.z) + 0.1, v.pos.z + side.z);
      this.player.vel.set(0, 0, 0);
      if (this.engineLoop) { this.engineLoop.stop(); this.engineLoop = null; }
      audio.equip();
      return;
    }
    // revive downed teammate
    const downed = this.bots.bots.find((b) => b.friendly && b.alive && b.downed && b.pos.distanceTo(this.player.pos) < 2.6);
    if (downed && !this.reviveTarget) {
      this.reviveTarget = downed;
      this.reviveT = 0;
      return;
    }
    const v = this.vehicles.nearest(this.player.pos, 3.4);
    if (v && !this.player.downed) {
      this.drivenVehicle = v;
      v.occupied = true;
      this.player.inVehicle = true;
      this.player.reloading = 0;
      this.engineLoop = audio.startEngine();
      audio.equip();
    }
  }

  private showLootMsg(m: string) {
    this.lootMessage = m;
    this.lootMessageT = 2.2;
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
  };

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
    // other bots — only simulated near the player (distant squads skirmish abstractly)
    if (distToPlayer < 240) {
      for (const other of this.bots.bots) {
        if (other === bot || !other.alive || other.downed || other.team === bot.team) continue;
        const d = bot.pos.distanceTo(other.pos);
        if (d > 140 || d >= bestD) continue;
        if (this.losClear(bot.eyePos, other.eyePos)) {
          bestD = d;
          best = { pos: other.pos.clone(), vel: other.vel.clone(), isPlayer: false, bot: other, dist: d };
        }
      }
    }
    return best;
  }

  private losClear(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const dir = this.tmpV.subVectors(b, a);
    const dist = dir.length();
    if (dist < 0.5) return true;
    dir.normalize();
    const hit = this.world.raycast(a, dir, dist);
    return hit.t === Infinity || hit.t > dist - 0.5;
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
    } else if (this.phase === "menu") {
      this.updateMenu(dt);
    }

    // shared updates
    this.sky.update(dt, this.camera.position);
    this.fx.update(dt, this.camera.position);
    this.loot.update(dt, this.camera.position);
    this.vm.update(dt, {
      ads: this.player.adsAmt > 0.5,
      moveSpeed: Math.hypot(this.player.vel.x, this.player.vel.z),
      grounded: this.player.grounded,
      lookDX: this.input.lookDX,
      lookDY: this.input.lookDY,
      reloading: this.player.reloading > 0,
      sprinting: this.input.keys.has("ShiftLeft") && this.player.adsAmt < 0.3,
    });

    this.renderCamera(dt);
    this.renderer.render(this.scene, this.camera);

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
      this.planeT += dt;
      const speed = 58;
      const total = this.planeFrom.distanceTo(this.planeTo);
      const k = (this.planeT * speed) / total;
      this.plane.position.lerpVectors(this.planeFrom, this.planeTo, Math.min(k, 1));
      this.player.pos.copy(this.plane.position);
      this.canJump = k > 0.12 && k < 0.95;
      if (this.input.justPressed.has("Space") && this.canJump) this.jumpFromPlane();
      if (k >= 0.95 && this.phase === "infil") this.jumpFromPlane();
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

    // vehicles
    this.vehicles.update(dt, this.input, this.drivenVehicle, this.world);
    if (this.drivenVehicle) {
      const v = this.drivenVehicle;
      this.player.pos.copy(v.pos);
      this.player.pos.y = v.pos.y;
      this.player.vel.copy(v.forwardDir()).multiplyScalar(v.speed);
      this.engineLoop?.setParam?.("rpm", Math.abs(v.speed) / 20);
      // run over bots
      if (Math.abs(v.speed) > 5) {
        for (const b of this.bots.bots) {
          if (!b.alive || b.downed) continue;
          if (b.pos.distanceTo(v.pos) < 2.0) {
            const res = b.takeDamage(Math.abs(v.speed) * 9);
            this.fx.blood(b.pos.clone().setY(b.pos.y + 1));
            audio.hurt();
            v.speed *= 0.7;
            if (res.died) this.onBotKilled(b, { player: true }, false);
          }
        }
      }
      if (v.dead) {
        this.drivenVehicle = null;
        this.player.inVehicle = false;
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
          t.parts.group.rotation.x = 0;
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
      this.killPlayer("BLED OUT", "—", false);
    }

    this.updateBots(dt);
    this.updateGrenades(dt);
    this.updateZone(dt);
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
    const fwd = (this.input.keys.has("KeyW") ? 1 : 0) - (this.input.keys.has("KeyS") ? 1 : 0);
    const strafe = (this.input.keys.has("KeyD") ? 1 : 0) - (this.input.keys.has("KeyA") ? 1 : 0);
    if (p.chute === "freefall") {
      const dive = clamp(-p.pitch, -0.4, 1.3);
      const fallSpeed = lerp(28, 62, clamp(dive / 1.3, 0, 1));
      const glide = lerp(16, 4, clamp(dive / 1.3, 0, 1));
      p.vel.y = damp(p.vel.y, -fallSpeed, 1.8, dt);
      const dirX = -Math.sin(p.yaw);
      const dirZ = -Math.cos(p.yaw);
      p.pos.x += (dirX * glide + dirX * fwd * 6 + Math.cos(p.yaw) * strafe * 5) * dt;
      p.pos.z += (dirZ * glide + dirZ * fwd * 6 - Math.sin(p.yaw) * strafe * 5) * dt;
      if (this.input.justPressed.has("Space") || p.pos.y < 120) {
        p.chute = "chute";
        audio.chuteOpen();
        this.emit({ type: "announce", title: "CANOPY DEPLOYED", tone: "info" });
      }
    } else {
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
      p.pos.y = ground;
      p.chute = "off";
      p.vel.set(0, 0, 0);
      p.grounded = true;
      this.fx.dustKick(p.pos);
      audio.footstep("grass", 1.4);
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
    this.player.chute = "freefall";
    this.player.vel.set(0, -8, 0);
    this.player.pos.copy(this.plane.position);
    this.setPhase("drop");
    audio.jumpPlane();
    if (this.planeLoop) { this.planeLoop.stop(); this.planeLoop = null; }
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
        const res = this.player.applyDamage(this.zone.dps() * 0.5);
        if (res.died) this.onPlayerDeath("THE ZONE", "gas", false);
      }
    }
    // storm lightning
    if (this.sky.preset.rain && Math.random() < dt * 0.025) {
      this.sky.flash();
      audio.thunder();
    }
  }
  private zoneTickAcc = 0;
  private lastSlot = -1;

  private updateZone(dt: number) {
    const ev = this.zone.update(dt);
    if (ev.started) {
      audio.zoneWarn();
      this.announce("ZONE COLLAPSING", "Get to the safe area", "warn");
    }
    if (ev.closed) {
      this.announce("NEW SAFE ZONE", "Check your map", "info");
      // supply drop chance
      if (this.rng() < 0.75 && this.phase === "combat") {
        const ang = this.rng() * Math.PI * 2;
        const rr = Math.sqrt(this.rng()) * this.zone.radius * 0.55;
        const x = this.zone.center.x + Math.cos(ang) * rr;
        const z = this.zone.center.y + Math.sin(ang) * rr;
        this.loot.spawnSupplyCrate(x, z, 170);
        this.announce("SUPPLY DROP INBOUND", "Marked with red smoke", "good");
        audio.distantShot(new THREE.Vector3(x, 200, z));
      }
    }
  }

  private updateSupply(dt: number) {
    for (const c of this.loot.activeCrates()) {
      if (Math.random() < dt * 6) this.fx.supplySmoke(c.pos);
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
    const step = tickContracts(this.contracts, dt);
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
    const alive = this.bots.bots.filter((b) => b.friendly && b.alive);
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
    const alive = this.bots.bots.filter((b) => b.friendly && b.alive);
    this.spectateTarget = alive.length > 0 ? alive[0] : null;
  }

  // ============================================================
  // CAMERA
  // ============================================================
  private renderCamera(dt: number) {
    const p = this.player;
    this.camShake = damp(this.camShake, 0, 6, dt);
    const shakeX = (Math.random() - 0.5) * this.camShake * 0.05;
    const shakeY = (Math.random() - 0.5) * this.camShake * 0.05;

    if (this.phase === "menu") {
      this.camera.fov = damp(this.camera.fov, 62, 4, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.phase === "infil") {
      // camera at the rear ramp, looking forward over the plane
      const back = new THREE.Vector3(0, 3.6, -15).applyQuaternion(this.plane.quaternion);
      this.camera.position.copy(this.plane.position).add(back);
      this.camera.quaternion.copy(this.plane.quaternion);
      this.camera.fov = 72;
      this.camera.updateProjectionMatrix();
      this.vm.root.visible = false;
      audio.setListener(this.camera.position, 0);
      return;
    }

    if (this.phase === "spectate") {
      this.acquireSpectate();
      const t = this.spectateTarget;
      if (t) {
        const behind = new THREE.Vector3(Math.sin(t.yaw + Math.PI), 0, Math.cos(t.yaw + Math.PI));
        const target = new THREE.Vector3(t.pos.x, t.pos.y + 2.6, t.pos.z).addScaledVector(behind, 4.2);
        this.camera.position.lerp(target, 1 - Math.exp(-6 * dt));
        this.camera.lookAt(t.pos.x, t.pos.y + 1.4, t.pos.z);
      }
      return;
    }

    // driving
    if (this.drivenVehicle) {
      const v = this.drivenVehicle;
      p.yaw -= this.input.lookDX * 0.0021;
      p.pitch = clamp(p.pitch - this.input.lookDY * 0.0021, -0.8, 0.6);
      const seat = v.seatWorld();
      this.camera.position.copy(seat);
      this.camera.rotation.set(p.pitch, p.yaw, 0, "YXZ");
      this.camera.rotation.x += shakeX;
      this.camera.rotation.y += shakeY;
      const targetFov = this.settings.fov + Math.abs(v.speed) * 0.35;
      this.camera.fov = damp(this.camera.fov, targetFov, 6, dt);
      this.camera.updateProjectionMatrix();
      audio.setListener(this.camera.position, p.yaw);
      return;
    }

    // first person (combat / drop / downed)
    const eye = p.eyePos;
    this.camera.position.copy(eye);
    if (p.chute === "chute") this.camera.position.y += 0.4;
    const dip = p.getLandDip();
    this.camera.position.y -= dip * 0.35;
    this.camera.rotation.set(p.pitch + p.recoilP + shakeX, p.yaw + p.recoilY + shakeY, 0, "YXZ");
    // subtle roll while strafing
    const strafe = (this.input.keys.has("KeyD") ? 1 : 0) - (this.input.keys.has("KeyA") ? 1 : 0);
    this.camera.rotation.z = damp(this.camera.rotation.z, -strafe * 0.008, 8, dt);
    // FOV
    const zoom = p.adsZoom();
    const baseFov = this.settings.fov;
    const targetFov = p.chute === "freefall" ? baseFov + 14 : baseFov / (1 + (zoom - 1) * p.adsAmt);
    this.camera.fov = damp(this.camera.fov, targetFov, 10, dt);
    this.camera.updateProjectionMatrix();
    // hide viewmodel in drop & spectate
    this.vm.root.visible = p.chute === "off" && this.phase === "combat";
    audio.setListener(this.camera.position, p.yaw);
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
    const nearV = this.phase === "combat" ? this.vehicles.nearest(p.pos, 3.4) : null;
    const downedMate = this.phase === "combat"
      ? this.bots.bots.find((b) => b.friendly && b.alive && b.downed && b.pos.distanceTo(p.pos) < 2.6)
      : null;
    let interacting: string | null = null;
    if (crate) interacting = "E — OPEN SUPPLY DROP";
    else if (it) interacting = `E — TAKE ${it.label}`;
    if (this.drivenVehicle) interacting = "F — EXIT VEHICLE";
    else if (downedMate) interacting = this.reviveTarget ? `REVIVING… ${Math.round((this.reviveT / 3.5) * 100)}%` : "F — REVIVE SQUADMATE";
    else if (nearV) interacting = `F — DRIVE ${nearV.kind.toUpperCase()}`;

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
      inVehicle: !!this.drivenVehicle,
      vehicleHp: this.drivenVehicle ? Math.max(0, Math.round((this.drivenVehicle.hp / this.drivenVehicle.maxHp) * 100)) : 0,
      speed: this.drivenVehicle ? Math.abs(this.drivenVehicle.speed) * 3.6 : Math.hypot(p.vel.x, p.vel.z) * 3.6,
      altitude: Math.round(p.pos.y - terrainHeight(p.pos.x, p.pos.z)),
      canJump: this.canJump && this.phase === "infil",
      parachute: p.chute !== "off" && this.phase === "drop",
      downed: p.downed,
      bleedout: Math.max(0, p.bleedout),
      beingRevived: this.bots.bots.some((b) => b.friendly && b.alive && b.state === "revive" && b.reviveTarget === "player"),
      spectating: this.phase === "spectate" ? this.spectateTarget?.name ?? null : null,
      contracts: this.contracts,
      teammates: this.bots.bots
        .filter((b) => b.friendly)
        .map((b) => ({ name: b.name, hp: Math.round(b.hp), alive: b.alive, downed: b.downed })),
      hitmark: 0,
      headshotMark: false,
      adsZoom: p.adsAmt > 0.5 ? p.adsZoom() : 0,
      suppressed: !!w?.attachments.muzzle,
      lookMode: this.controls.mode,
    };
    this.emit({ type: "hud", hud });
  }

  // ============================================================
  // MAP RENDERING (minimap + big map)
  // ============================================================
  drawMap(ctx: CanvasRenderingContext2D, w: number, h: number, big: boolean) {
    const cv = this.world.mapCanvas;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(cv, 0, 0, w, h);
    const toPx = (x: number, z: number): [number, number] => [(x / 1200 + 0.5) * w, (z / 1200 + 0.5) * h];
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
    // supply crates
    for (const c of this.loot.crates) {
      if (c.state !== "landed") continue;
      const [cx, cy] = toPx(c.pos.x, c.pos.z);
      ctx.fillStyle = "#ff7a2e";
      ctx.fillRect(cx - 3, cy - 3, 6, 6);
    }
    // vehicles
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

  private announce(title: string, sub?: string, tone: "info" | "warn" | "good" = "info") {
    this.emit({ type: "announce", title, sub, tone });
  }
}
