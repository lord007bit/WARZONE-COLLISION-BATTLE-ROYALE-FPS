"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Game } from "@/game/game";
import { describeProbe, probeWebGL2 } from "@/game/capabilities";
import {
  ContractState,
  DEFAULT_SETTINGS,
  BuyStationView,
  DeathInfo,
  GamePhase,
  HudState,
  InventorySnapshot,
  KillEntry,
  MatchEndStats,
  SettingsData,
  SquadMode,
  UIEvent,
} from "@/game/types";
import { uuid } from "@/game/utils";
import { MultiplayerClient } from "@/game/multiplayer";
import type { RoomWire } from "@/lib/netcode";
import {
  rollUpCareer,
  sanitizeCareer,
  toMatchOutcome,
  applyXp,
  xpForLevel,
  type CareerProfile,
  type MatchOutcome,
} from "@/lib/progression";
import {
  buildMatchSubmission,
  type MatchPostResponse,
} from "@/lib/matches";
import type { ProfileGetResponse, ProfilePostResponse, ProfileWire } from "@/lib/profile";
import {
  enqueueMatch,
  readQueue,
  removeMatches,
  type QueuedMatch,
} from "@/lib/matchQueue";
import { sanitizeSettings, settingsEqual } from "@/lib/settings";
import {
  CAREER_STORAGE_KEY,
  defaultCareerMeta,
  parseCareerMeta,
  sameCareerMeta,
  sanitizeCareerMeta,
  toCareerJson,
  type CareerMeta,
} from "@/lib/career-meta";
import {
  dayKey,
  medalXp,
  newlyEarned,
  recordMatch,
  type MedalDef,
  type MedalMatch,
} from "@/lib/medals";
import MedalToast from "./MedalToast";
import { paletteFor } from "@/lib/accessibility";
import {
  DEFAULT_LOADOUTS,
  activeLoadout,
  loadoutsEqual,
  sanitizeLoadouts,
  type Loadouts,
} from "@/lib/loadouts";
import Lobby from "./Lobby";
import Hud from "./Hud";
import { PerfOverlay } from "./PerfOverlay";
import { DamageNumbers, type DamageNumber } from "./DamageNumbers";
import { HitFeedback, type CrackTick, type KillChain } from "./HitFeedback";
import { ThrowHud } from "./ThrowHud";
import { bindingHint } from "@/lib/keybinds";
import MapOverlay from "./MapOverlay";
import EndScreen from "./EndScreen";
import SettingsModal from "./SettingsModal";
import InventoryOverlay from "./InventoryOverlay";
import BuyStationOverlay from "./BuyStationOverlay";
import DeathCard from "./DeathCard";
import FatalScreen from "./FatalScreen";
import ErrorBoundary from "./ErrorBoundary";
import { audio } from "@/game/audio";

/** Career totals plus the identity fields the lobby renders. */
export type ProfileState = CareerProfile & {
  id: string;
  callsign: string;
  xpForLevel: number;
};

/**
 * One row of the stored match history.
 *
 * The shape is a superset of what the lobby's compact list needs, because the
 * BARRACKS screen renders the full row (placement of N, damage, headshots,
 * duration, result). It is structurally identical to `MatchHistoryWire`, so the
 * API rows flow straight into state with no translation.
 */
export interface HistoryItem {
  id: string;
  mode: string;
  placement: number;
  totalTeams: number;
  kills: number;
  damage: number;
  headshots: number;
  /** Shot accuracy in percent; 0 when the backend did not record shots. */
  accuracy: number;
  durationSec: number;
  won: boolean;
  died: boolean;
  createdAt: string;
}

interface FatalState {
  title: string;
  detail: string;
}

/** localStorage keys, in one place so a rename cannot desynchronise them. */
const STORAGE = {
  profileId: "wc_pid",
  callsign: "wc_callsign",
  settings: "wc_settings",
  /** Millisecond timestamp of the last settings write the server accepted. */
  settingsSyncedAt: "wc_settings_synced_at",
  loadouts: "wc_loadouts",
  /** Millisecond timestamp of the last loadouts write the server accepted. */
  loadoutsSyncedAt: "wc_loadouts_synced_at",
  /** Millisecond timestamp of the last career write the server accepted. */
  careerSyncedAt: "wc_career_synced_at",
} as const;

const HISTORY_LIMIT = 8;
const JSON_HEADERS = { "Content-Type": "application/json" } as const;

/** `useSyncExternalStore` never re-subscribes: client-ness is immutable. */
const subscribeToNothing = () => () => undefined;
const onClient = () => true;
const onServer = () => false;

/** localStorage can throw (private mode, disabled storage); never let it. */
function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function loadInitialSettings(): SettingsData {
  const storage = safeStorage();
  const raw = storage?.getItem(STORAGE.settings) ?? null;
  return sanitizeSettings(raw === null ? null : parseJson(raw));
}

/** Copy for an automatic tier change, so the HUD never shows a bare word. */
function qualityNotice(quality: string): string {
  if (quality === "low") return "QUALITY → LOW";
  if (quality === "medium") return "QUALITY → MEDIUM";
  return "QUALITY → HIGH";
}

/** The career blob, repaired from cache; a brand-new device gets today's defaults. */
function loadInitialCareer(): CareerMeta {
  const storage = safeStorage();
  const raw = storage?.getItem(CAREER_STORAGE_KEY) ?? null;
  return sanitizeCareerMeta(raw === null ? null : parseJson(raw));
}

/** One finished match in the shape the medal predicates read. */
function medalMatchFrom(stats: MatchEndStats): MedalMatch {
  return {
    placement: stats.placement,
    totalTeams: stats.totalTeams,
    kills: stats.kills,
    damage: stats.damage,
    headshots: stats.headshots,
    contracts: stats.contracts,
    revives: stats.revives,
    accuracy: stats.accuracy,
    durationSec: stats.durationSec,
    won: stats.won,
    died: stats.died,
    // The engine reports these three through events rather than the end stats;
    // zero is the honest default, and the medals that need them stay locked
    // until a future phase threads them through.
    bestMultiKill: 0,
    longestKill: 0,
    revived: stats.revives > 0,
    vehicleKill: false,
  };
}

function loadInitialLoadouts(): Loadouts {
  const storage = safeStorage();
  const raw = storage?.getItem(STORAGE.loadouts) ?? null;
  return sanitizeLoadouts(raw === null ? null : parseJson(raw));
}

function profileFromWire(wire: ProfileWire): ProfileState {
  const career = sanitizeCareer(wire);
  return {
    ...career,
    id: wire.id,
    callsign: wire.callsign,
    xpForLevel: xpForLevel(career.level),
  };
}

function historyItem(mode: string, outcome: MatchOutcome): HistoryItem {
  return {
    id: uuid(),
    mode,
    placement: outcome.placement,
    totalTeams: outcome.totalTeams,
    kills: outcome.kills,
    damage: outcome.damage,
    headshots: outcome.headshots,
    accuracy: outcome.accuracy,
    durationSec: outcome.durationSec,
    won: outcome.won,
    died: outcome.died,
    createdAt: new Date().toISOString(),
  };
}

function GameShell() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const flashId = useRef(1);
  /** Latest profile, readable from callbacks that must not re-subscribe. */
  const profileRef = useRef<ProfileState | null>(null);
  /** Guards against two queue flushes racing each other. */
  const flushing = useRef(false);
  /** Set by the engine's first UI event: the lobby waits for the real engine. */
  const readyRef = useRef(false);

  const [ready, setReady] = useState(false);

  // The WebGL 2 probe needs a DOM, so it is derived on the client only. Doing
  // it here (instead of in an effect) keeps the failure a pure render output:
  // the server renders the placeholder and the client renders either the game
  // or the explanation, with no cascading state update during mount.
  const isClient = useSyncExternalStore(subscribeToNothing, onClient, onServer);
  const probe = useMemo(() => (isClient ? probeWebGL2() : null), [isClient]);
  const probeFatal = useMemo<FatalState | null>(() => {
    if (!probe || probe.ok) return null;
    const info = describeProbe(probe.detail);
    return { title: info.title, detail: info.detail };
  }, [probe]);
  const fatal = probeFatal;
  const [phase, setPhase] = useState<GamePhase>("menu");
  const [paused, setPaused] = useState(false);
  const [hud, setHud] = useState<HudState | null>(null);
  const [killfeed, setKillfeed] = useState<KillEntry[]>([]);
  const [announce, setAnnounce] = useState<{ title: string; sub?: string; tone: string; key: number } | null>(null);
  const [flashes, setFlashes] = useState<{ id: number; angle: number; amount: number }[]>([]);
  const [hitmark, setHitmark] = useState<{ key: number; headshot: boolean; kill: boolean } | null>(null);
  const [killConfirm, setKillConfirm] = useState<{ victim: string; headshot: boolean; key: number } | null>(null);
  const [endStats, setEndStats] = useState<MatchEndStats | null>(null);
  const [contracts, setContracts] = useState<ContractState[]>([]);
  // ---- Phase 5C combat feedback (event-stream state, pruned on a timer) ----
  const [damageNumbers, setDamageNumbers] = useState<DamageNumber[]>([]);
  const [killChains, setKillChains] = useState<KillChain[]>([]);
  const [cracks, setCracks] = useState<CrackTick[]>([]);
  const feedbackId = useRef(1);
  const [settings, setSettings] = useState<SettingsData>(() => loadInitialSettings());
  /**
   * Settings as the engine must see them at boot. `applySettings` is the only
   * writer, so the ref and the React state can never disagree.
   */
  const settingsRef = useRef<SettingsData>(settings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** F1 frame-budget overlay (task 5A). Dev tool: never persisted. */
  const [perfOpen, setPerfOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  /** Backpack: the engine emits the snapshot, React only owns "is it open". */
  const [inventoryOpen, setInventoryOpen] = useState(false);
  /** The buy-station terminal, or null when it is closed (task 5E). */
  const [station, setStation] = useState<BuyStationView | null>(null);
  // Mirrored in a ref because the window-level key handler must read it without
  // re-subscribing on every purchase refresh.
  const stationRef = useRef<BuyStationView | null>(null);
  const [inventory, setInventory] = useState<InventorySnapshot | null>(null);
  /** K.I.A. card payload (null once dismissed). */
  const [deathInfo, setDeathInfo] = useState<DeathInfo | null>(null);
  const [loadouts, setLoadouts] = useState<Loadouts>(() => loadInitialLoadouts());
  /** Loadouts readable from callbacks that must not re-subscribe. */
  const loadoutsRef = useRef<Loadouts>(loadouts);
  const [profile, setProfile] = useState<ProfileState | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  /** 5L career blob: medals, daily board, perks, calling card, unbanked XP. */
  const [career, setCareer] = useState<CareerMeta>(() => loadInitialCareer());
  const careerRef = useRef<CareerMeta>(career);
  /** Medals earned by the match that just ended, for the toast + end screen. */
  const [newMedals, setNewMedals] = useState<MedalDef[]>([]);
  const [lastMode, setLastMode] = useState<SquadMode>("solo");
  /**
   * Polling multiplayer client. One instance for the whole shell: the ONLINE
   * tab drives it in the lobby, the in-match sync loop reads the engine through
   * `netState()`, and `dispose()` on unmount aborts everything in flight.
   */
  const [net] = useState(() => new MultiplayerClient());

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  useEffect(() => {
    loadoutsRef.current = loadouts;
  }, [loadouts]);

  useEffect(() => {
    careerRef.current = career;
  }, [career]);

  // ---------------------------------------------------------------- settings
  /** Applies settings locally (state + cache + engine). Never talks to the API. */
  const applySettings = useCallback((next: SettingsData) => {
    const clean = sanitizeSettings(next);
    settingsRef.current = clean;
    setSettings(clean);
    gameRef.current?.setSettings(clean);
    safeStorage()?.setItem(STORAGE.settings, JSON.stringify(clean));
  }, []);

  /**
   * Writes settings to the profile. Stamps the sync time only when the server
   * actually stored them — an offline answer must not look like a sync, or the
   * next load would prefer a stale local copy over the server's.
   */
  const pushSettings = useCallback(async (next: SettingsData) => {
    const id = profileRef.current?.id;
    if (!id) return;
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ id, settings: next }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as ProfilePostResponse;
      if (data.offline) return;
      safeStorage()?.setItem(STORAGE.settingsSyncedAt, String(Date.now()));
    } catch {
      // Offline: the local cache remains the source of truth until reconnect.
    }
  }, []);

  /** Settings edited by the player in the modal. */
  const updateSettings = useCallback(
    (next: SettingsData) => {
      applySettings(next);
      void pushSettings(sanitizeSettings(next));
    },
    [applySettings, pushSettings],
  );

  /**
   * Reconciles three copies of the settings: the local cache, the server
   * profile and the defaults.
   *
   * Precedence (deterministic):
   *  1. no local cache              → server (or defaults, and the server is seeded);
   *  2. local cache older than the server's last write → server wins;
   *  3. local cache newer           → local wins and is pushed back.
   */
  const hydrateSettings = useCallback(
    (serverSettings: Record<string, unknown> | null, updatedAt: string) => {
      const storage = safeStorage();
      const localRaw = storage?.getItem(STORAGE.settings) ?? null;
      const local = localRaw === null ? null : sanitizeSettings(parseJson(localRaw));
      const syncedAt = Number(storage?.getItem(STORAGE.settingsSyncedAt) ?? 0);
      const server = serverSettings === null ? null : sanitizeSettings(serverSettings);
      const serverTime = Date.parse(updatedAt);

      const serverIsNewer =
        server !== null &&
        (local === null || (Number.isFinite(serverTime) && syncedAt < serverTime));

      const next = serverIsNewer && server !== null
        ? server
        : local ?? server ?? DEFAULT_SETTINGS;

      applySettings(next);
      if (server === null || !settingsEqual(next, server)) void pushSettings(next);
    },
    [applySettings, pushSettings],
  );

  // ---------------------------------------------------------------- loadouts
  /**
   * Applies loadouts locally: React state, the ref the engine reads, and the
   * `localStorage` cache. Never touches the network.
   */
  const applyLoadouts = useCallback((next: Loadouts) => {
    const clean = sanitizeLoadouts(next);
    loadoutsRef.current = clean;
    setLoadouts(clean);
    safeStorage()?.setItem(STORAGE.loadouts, JSON.stringify(clean));
  }, []);

  /**
   * Writes loadouts to the profile. The sync stamp only advances when the
   * server confirms, exactly like settings, so offline edits stay authoritative
   * until they are actually stored.
   */
  const pushLoadouts = useCallback(async (next: Loadouts) => {
    const id = profileRef.current?.id;
    if (!id) return;
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ id, loadouts: next }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as ProfilePostResponse;
      if (data.offline) return;
      safeStorage()?.setItem(STORAGE.loadoutsSyncedAt, String(Date.now()));
    } catch {
      // Offline: the cache stays authoritative and the next edit retries.
    }
  }, []);

  // ---------------------------------------------------------------- career (5L)
  /** Applies a career blob locally: state, the refs and the offline cache. */
  const applyCareer = useCallback((next: CareerMeta) => {
    careerRef.current = next;
    setCareer(next);
    safeStorage()?.setItem(CAREER_STORAGE_KEY, JSON.stringify(toCareerJson(next)));
  }, []);

  /**
   * Writes the blob to the profile. The sync stamp only advances when the
   * server accepted it, so an offline session keeps its medals and its local
   * copy stays authoritative until it is actually stored.
   */
  const pushCareer = useCallback(async (next: CareerMeta) => {
    const id = profileRef.current?.id;
    if (!id) return;
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ id, career: toCareerJson(next) }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as ProfilePostResponse;
      if (data.offline) return;
      safeStorage()?.setItem(STORAGE.careerSyncedAt, String(Date.now()));
    } catch {
      // Offline: the cache stays authoritative and the next award retries.
    }
  }, []);

  /**
   * A career edit from anywhere in the UI (claim a daily, swap a perk, pick a
   * card). Sanitised, applied, pushed — and any newly *pending* XP is shown on
   * the local profile immediately so a claim feels paid; the next match banks
   * it server-side, which is why the total never drifts.
   */
  const updateCareer = useCallback(
    (next: CareerMeta) => {
      const clean = sanitizeCareerMeta(toCareerJson(next));
      const gained = Math.max(0, clean.pendingXp - careerRef.current.pendingXp);
      if (gained > 0) {
        setProfile((prev) => {
          if (!prev) return prev;
          const rolled = applyXp({ level: prev.level, xp: prev.xp }, gained);
          return { ...prev, level: rolled.level, xp: rolled.xp, xpForLevel: xpForLevel(rolled.level) };
        });
      }
      applyCareer(clean);
      if (!sameCareerMeta(clean, careerRef.current)) void pushCareer(clean);
    },
    [applyCareer, pushCareer],
  );

  /**
   * Reconciles the cached blob with the server's, exactly like loadouts: no
   * cache → server; stale cache → server; newer local copy → local, pushed up.
   */
  const hydrateCareer = useCallback(
    (serverCareer: Record<string, unknown> | null, updatedAt: string) => {
      const storage = safeStorage();
      const localRaw = storage?.getItem(CAREER_STORAGE_KEY) ?? null;
      const local = localRaw === null ? null : sanitizeCareerMeta(parseJson(localRaw));
      const syncedAt = Number(storage?.getItem(STORAGE.careerSyncedAt) ?? 0);
      const server = serverCareer === null ? null : sanitizeCareerMeta(serverCareer);
      const serverTime = Date.parse(updatedAt);
      const serverIsNewer =
        server !== null && (local === null || (Number.isFinite(serverTime) && syncedAt < serverTime));

      const next = serverIsNewer && server !== null ? server : local ?? server ?? defaultCareerMeta();
      applyCareer(next);
      if (server === null || !sameCareerMeta(next, server)) void pushCareer(next);
    },
    [applyCareer, pushCareer],
  );

  /**
   * Evaluates the medal table and the daily board against one finished match.
   *
   * Medals are *once ever*: `newlyEarned` filters against the blob, so a
   * replayed match (offline queue, retry) pays nothing. Challenge progress is
   * the best single match of the day (`recordMatch` takes a max), and the XP it
   * unlocks is only paid when the player claims it in the career panel.
   */
  const awardCareer = useCallback(
    (stats: MatchEndStats): { earned: MedalDef[]; bonusXp: number; next: CareerMeta } => {
      const prev = careerRef.current;
      const match = medalMatchFrom(stats);
      const earned = newlyEarned(match, prev.medals);
      const today = dayKey(Date.now());
      const challenges = recordMatch(prev.challenges, today, match);
      // Reward XP unbanked so far rides along with this match.
      const bonusXp = medalXp(earned.map((medal) => medal.id)) + prev.pendingXp;
      const next: CareerMeta = {
        ...prev,
        medals: [...prev.medals, ...earned.map((medal) => medal.id)],
        challenges,
        pendingXp: 0,
      };
      // A match that beat a previous best changes progress even without a
      // medal, so compare the per-challenge maxima rather than object identity.
      const progressChanged =
        Object.keys(challenges.progress).length !== Object.keys(prev.challenges.progress).length ||
        Object.entries(challenges.progress).some(([id, value]) => (prev.challenges.progress[id] ?? 0) < value);
      if (earned.length > 0 || bonusXp > 0 || progressChanged) {
        applyCareer(next);
        void pushCareer(next);
      }
      return { earned, bonusXp, next };
    },
    [applyCareer, pushCareer],
  );

  /** Player edit in the armory: apply locally, then push if it changed. */
  const updateLoadouts = useCallback(
    (next: Loadouts) => {
      const clean = sanitizeLoadouts(next);
      applyLoadouts(clean);
      void pushLoadouts(clean);
    },
    [applyLoadouts, pushLoadouts],
  );

  /**
   * Reconciles the cached kits with the server's copy using the same
   * deterministic precedence as settings: no cache → server; stale cache →
   * server; newer local copy → local, pushed back up.
   */
  const hydrateLoadouts = useCallback(
    (serverLoadouts: Record<string, unknown> | null, updatedAt: string) => {
      const storage = safeStorage();
      const localRaw = storage?.getItem(STORAGE.loadouts) ?? null;
      const local = localRaw === null ? null : sanitizeLoadouts(parseJson(localRaw));
      const syncedAt = Number(storage?.getItem(STORAGE.loadoutsSyncedAt) ?? 0);
      const server = serverLoadouts === null ? null : sanitizeLoadouts(serverLoadouts);
      const serverTime = Date.parse(updatedAt);
      const serverIsNewer =
        server !== null && (local === null || (Number.isFinite(serverTime) && syncedAt < serverTime));

      const next = serverIsNewer && server !== null ? server : local ?? server ?? DEFAULT_LOADOUTS;
      applyLoadouts(next);
      if (server === null || !loadoutsEqual(next, server)) void pushLoadouts(next);
    },
    [applyLoadouts, pushLoadouts],
  );

  // ---------------------------------------------------------------- local progression
  /** Applies a finished match to the local career (offline path). */
  const applyOutcomeLocally = useCallback((outcome: MatchOutcome, mode: SquadMode) => {
    setProfile((prev) => {
      if (!prev) return prev;
      const rollup = rollUpCareer(prev, outcome);
      return { ...prev, ...rollup.career, xpForLevel: xpForLevel(rollup.career.level) };
    });
    setHistory((prev) => [historyItem(mode, outcome), ...prev].slice(0, HISTORY_LIMIT));
  }, []);

  // ---------------------------------------------------------------- match sync
  /**
   * Replays queued matches. Stops at the first answer that is not a real
   * success so nothing is lost when the API is still offline; drops entries the
   * API rejects as invalid (they would fail forever).
   */
  const flushQueue = useCallback(async () => {
    if (flushing.current) return;
    const storage = safeStorage();
    if (!storage) return;
    const queue: QueuedMatch[] = readQueue(storage);
    if (queue.length === 0) return;

    flushing.current = true;
    const delivered: string[] = [];
    try {
      for (const entry of queue) {
        try {
          const res = await fetch("/api/matches", {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify(entry.payload),
          });
          if (res.status === 400) {
            delivered.push(entry.clientMatchId); // permanently invalid
            continue;
          }
          if (!res.ok) break;
          const data = (await res.json()) as MatchPostResponse;
          if (data.ok !== true) break; // `offline: true` — try again later
          if (data.profile) setProfile(profileFromWire(data.profile));
          delivered.push(entry.clientMatchId);
        } catch {
          break; // network failure — keep the rest of the queue intact
        }
      }
    } finally {
      if (delivered.length > 0) removeMatches(storage, delivered);
      flushing.current = false;
    }
  }, []);

  /**
   * Sends one finished match.
   *
   * Success  → the server's profile is authoritative.
   * Offline  → the match is rolled up locally and queued for replay.
   * Rejected → rolled up locally but not queued (a 400 would fail forever).
   */
  const submitMatch = useCallback(
    async (stats: MatchEndStats) => {
      const current = profileRef.current;
      const game = gameRef.current;
      if (!current || !game) return;

      const mode = game.mode;
      // Medals and the daily board are settled *before* the POST so the reward
      // XP rides on this match: one XP path for server and client alike.
      const award = awardCareer(stats);
      const settled: MatchEndStats =
        award.bonusXp > 0
          ? {
              ...stats,
              totalXp: stats.totalXp + award.bonusXp,
              xpBreakdown: [
                ...stats.xpBreakdown,
                { label: `${award.earned.length > 0 ? "MEDALS" : "REWARDS"}`, xp: award.bonusXp },
              ],
            }
          : stats;
      if (award.earned.length > 0) setNewMedals(award.earned);
      if (settled !== stats) setEndStats(settled);

      const outcome = toMatchOutcome(settled);
      const submission = buildMatchSubmission(current.id, mode, settled, uuid());

      const settleLocally = (queue: boolean) => {
        applyOutcomeLocally(outcome, mode);
        if (!queue) return;
        const storage = safeStorage();
        if (storage) enqueueMatch(storage, submission);
      };

      try {
        const res = await fetch("/api/matches", {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify(submission),
        });
        if (res.status === 400) {
          settleLocally(false);
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as MatchPostResponse;
          if (data.ok === true && data.profile) {
            setProfile(profileFromWire(data.profile));
            setHistory((prev) => [historyItem(mode, outcome), ...prev].slice(0, HISTORY_LIMIT));
            void flushQueue();
            return;
          }
        }
        settleLocally(true);
      } catch {
        settleLocally(true);
      }
    },
    [applyOutcomeLocally, awardCareer, flushQueue],
  );

  // ---------------------------------------------------------------- game events
  const handleEvent = useCallback((ev: UIEvent) => {
    // The first event proves the engine is live; the lobby is held back until
    // then so it never renders against a canvas that does not exist yet.
    if (!readyRef.current) {
      readyRef.current = true;
      setReady(true);
    }
    switch (ev.type) {
      case "hud":
        setHud(ev.hud);
        break;
      case "phase":
        setPhase(ev.phase);
        if (ev.phase === "menu") {
          stationRef.current = null;
          setStation(null);
          setKillfeed([]);
          setEndStats(null);
          setContracts([]);
          setMapOpen(false);
          setPaused(false);
          setDeathInfo(null);
          setInventoryOpen(false);
          setDamageNumbers([]);
          setKillChains([]);
          setCracks([]);
        }
        // The card and the backpack belong to a live match; once it is over
        // the result screen owns the screen.
        if (ev.phase === "victory" || ev.phase === "defeat") {
          setDeathInfo(null);
          setInventoryOpen(false);
        }
        // The backpack only exists on the battlefield; leaving it must also
        // hand the pointer back, or the next phase would stay input-blocked.
        if (ev.phase !== "combat") setInventoryOpen(false);
        break;
      case "pause":
        setPaused(ev.paused);
        break;
      case "killfeed": {
        setKillfeed((kf) => [...kf.slice(-4), ev.entry]);
        const id = ev.entry.id;
        setTimeout(() => setKillfeed((kf) => kf.filter((e) => e.id !== id)), 7000);
        break;
      }
      case "damageFlash": {
        const g = gameRef.current;
        const yaw = g ? g.player.yaw : 0;
        const angle = Math.atan2(ev.ev.dirX, ev.ev.dirZ) - yaw + Math.PI;
        const id = flashId.current++;
        setFlashes((f) => [...f, { id, angle, amount: ev.ev.amount }]);
        setTimeout(() => setFlashes((f) => f.filter((x) => x.id !== id)), 950);
        break;
      }
      case "quality": {
        // The stepper moved the tier under the player. Say so: an unexplained
        // resolution drop reads as a bug, an announced one reads as a feature.
        setAnnounce({
          title: qualityNotice(ev.quality),
          sub: "AUTO-ADJUST · turn it off in Settings",
          tone: ev.quality === "high" ? "good" : "info",
          key: Date.now(),
        });
        setTimeout(() => setAnnounce((a) => (a && Date.now() - a.key > 3000 ? null : a)), 3400);
        break;
      }
      case "announce": {
        setAnnounce({ title: ev.title, sub: ev.sub, tone: ev.tone ?? "info", key: Date.now() });
        setTimeout(() => setAnnounce((a) => (a && Date.now() - a.key > 3000 ? null : a)), 3400);
        break;
      }
      case "shotHit": {
        setHitmark({ key: Date.now(), headshot: ev.headshot, kill: ev.killed });
        break;
      }
      case "damageNumber": {
        // Pooled and capped: a close-range shotgun blast is eight numbers, and a
        // 24-node ceiling is enough to read without turning the screen into a
        // spreadsheet.
        const id = feedbackId.current++;
        const now = typeof performance === "undefined" ? Date.now() : performance.now();
        setDamageNumbers((list) => [
          ...list.filter((n) => now - n.at < 900).slice(-23),
          { id, amount: ev.amount, headshot: ev.headshot, x: ev.x, y: ev.y, z: ev.z, at: now },
        ]);
        break;
      }
      case "nearMiss": {
        const id = feedbackId.current++;
        const now = typeof performance === "undefined" ? Date.now() : performance.now();
        const yaw = gameRef.current?.player.yaw ?? 0;
        setCracks((list) => [
          ...list.filter((c) => now - c.at < 600).slice(-3),
          { id, angle: ev.angle - yaw + Math.PI, at: now },
        ]);
        break;
      }
      case "multiKill": {
        const id = feedbackId.current++;
        const now = typeof performance === "undefined" ? Date.now() : performance.now();
        setKillChains((list) => [...list.filter((c) => now - c.at < 2500).slice(-2), { id, count: ev.count, at: now }]);
        break;
      }
      case "flash":
        // The white-out itself is drawn by `ThrowHud` from `hud.flash`; the event
        // exists so the announce strip can explain it.
        setAnnounce({ title: "FLASHED", sub: `${ev.seconds.toFixed(1)}s BLIND`, tone: "warn", key: Date.now() });
        break;
      case "killConfirm":
        setKillConfirm({ victim: ev.victim, headshot: ev.headshot, key: Date.now() });
        setTimeout(() => setKillConfirm(null), 1700);
        break;
      case "contract":
        setContracts([...ev.contracts]);
        break;
      case "inventory":
        setInventory(ev.snapshot);
        break;
      case "buyStation":
        stationRef.current = ev.station;
        setStation(ev.station);
        break;
      case "death":
        setDeathInfo(ev.info);
        break;
      case "matchEnd":
        setEndStats(ev.stats);
        break;
    }
  }, []);

  // ---------------------------------------------------------------- profile + settings bootstrap
  useEffect(() => {
    const storage = safeStorage();
    let id = storage?.getItem(STORAGE.profileId) ?? null;
    if (!id) {
      id = uuid();
      storage?.setItem(STORAGE.profileId, id);
    }
    const callsign = storage?.getItem(STORAGE.callsign) || `OP-${Math.floor(Math.random() * 899 + 100)}`;
    const fallback: ProfileState = {
      id,
      callsign,
      ...sanitizeCareer(null),
      xpForLevel: xpForLevel(1),
    };

    let cancelled = false;

    const bootstrap = async () => {
      try {
        const res = await fetch(`/api/profile?id=${encodeURIComponent(id)}`);
        if (!res.ok) throw new Error(`profile request failed (${res.status})`);
        const data = (await res.json()) as ProfileGetResponse;
        if (cancelled) return;

        if (data.profile) {
          setProfile(profileFromWire(data.profile));
          setHistory(data.history ?? []);
          hydrateSettings(data.profile.settings, data.profile.updatedAt);
          hydrateLoadouts(data.profile.loadouts, data.profile.updatedAt);
          hydrateCareer(data.profile.career, data.profile.updatedAt);
          void flushQueue();
          return;
        }

        // First run: create the profile with whatever this device already has.
        const initial = loadInitialSettings();
        const initialLoadouts = loadInitialLoadouts();
        const initialCareer = careerRef.current;
        try {
          await fetch("/api/profile", {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify({
              id,
              callsign,
              settings: initial,
              loadouts: initialLoadouts,
              career: toCareerJson(initialCareer),
            }),
          });
        } catch {
          // Offline: the profile is created on the next successful contact.
        }
        setProfile(fallback);
        applySettings(initial);
        applyLoadouts(initialLoadouts);
      } catch {
        if (cancelled) return;
        // API unreachable: play with the local profile, settings and kits.
        setProfile(fallback);
        applySettings(loadInitialSettings());
        applyLoadouts(loadInitialLoadouts());
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [applyLoadouts, applySettings, flushQueue, hydrateCareer, hydrateLoadouts, hydrateSettings]);

  // Replay the queue as soon as the browser reports connectivity.
  useEffect(() => {
    const onOnline = () => void flushQueue();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [flushQueue]);

  // ---------------------------------------------------------------- engine lifecycle
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !isClient) return;
    // The derived probe already reported the failure; there is nothing to boot.
    if (probeFatal) return;

    const initial = settingsRef.current;

    // A renderer that refuses to construct throws `GameInitError`; the error
    // boundary above turns that into the explained failure screen, which is the
    // React-sanctioned route for "this subtree cannot render".
    const game = new Game(canvas, handleEvent, initial);
    gameRef.current = game;
    // F1 flips the overlay inside the engine (it owns the keyboard); React only
    // mirrors the flag so the panel can mount.
    game.onPerfToggle = setPerfOpen;
    const cs = safeStorage()?.getItem(STORAGE.callsign);
    if (cs) game.callsign = cs;
    game.onMatchEnd = (stats) => {
      void submitMatch(stats);
    };

    try {
      game.init();
    } catch (error) {
      // Release the half-built engine before letting the boundary take over.
      gameRef.current = null;
      game.dispose();
      throw error;
    }

    return () => {
      game.onPerfToggle = null;
      game.dispose();
      gameRef.current = null;
    };
  }, [handleEvent, isClient, probeFatal, submitMatch]);

  // Combat-feedback expiry (Phase 5C): the components are pure, so the parent
  // prunes with one timer instead of each node holding its own.
  useEffect(() => {
    if (phase !== "combat" && phase !== "drop" && phase !== "spectate") return;
    const id = window.setInterval(() => {
      const now = performance.now();
      setDamageNumbers((l) => (l.some((n) => now - n.at > 900) ? l.filter((n) => now - n.at <= 900) : l));
      setCracks((l) => (l.some((c) => now - c.at > 600) ? l.filter((c) => now - c.at <= 600) : l));
      setKillChains((l) => (l.some((c) => now - c.at > 2500) ? l.filter((c) => now - c.at <= 2500) : l));
    }, 250);
    return () => window.clearInterval(id);
  }, [phase]);

  // Modal overlays own the keyboard: no pause toggling or firing behind them.
  // (The backpack also releases the pointer itself — see `setInventoryOpen`.)
  useEffect(() => {
    gameRef.current?.setUiBlocking(settingsOpen || mapOpen || inventoryOpen || deathInfo !== null);
  }, [deathInfo, inventoryOpen, mapOpen, settingsOpen]);

  // Hand the pointer to the backpack while it is open, and take it back after.
  useEffect(() => {
    gameRef.current?.setInventoryOpen(inventoryOpen);
  }, [inventoryOpen]);

  const saveCallsign = useCallback((cs: string) => {
    const trimmed = cs.trim().slice(0, 16).toUpperCase();
    if (trimmed.length < 3) return;
    setProfile((p) => {
      if (!p) return p;
      safeStorage()?.setItem(STORAGE.callsign, trimmed);
      fetch("/api/profile", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ id: p.id, callsign: trimmed }),
      }).catch(() => undefined);
      return { ...p, callsign: trimmed };
    });
    if (gameRef.current) gameRef.current.callsign = trimmed;
  }, []);

  // ---------------------------------------------------------------- keyboard (UI level)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Read the live map from the ref so rebinding does not re-subscribe the
      // listener on every settings edit (task 3.5).
      const binds = settingsRef.current.keybinds;
      if (e.code === binds.map && !settingsOpen) setMapOpen((m) => !m);
      // Backpack: the bound key or Tab, only while the player is on the field.
      if ((e.code === binds.inventory || e.code === "Tab") && !settingsOpen && !mapOpen) {
        const playable = phase === "combat";
        if (playable || inventoryOpen) {
          e.preventDefault();
          setInventoryOpen((open) => !open);
        }
      }
      if (e.code === "Escape") {
        // The engine pauses during a match; the UI closes its own overlays.
        setSettingsOpen(false);
        setMapOpen(false);
        setInventoryOpen(false);
        // The terminal hands the mouse and the frame back to the engine itself.
        if (stationRef.current) gameRef.current?.closeStation();
      }
      // The K.I.A. card is dismissed with Space or Enter as well as the button.
      if ((e.code === "Space" || e.code === "Enter") && deathInfo) {
        e.preventDefault();
        gameRef.current?.dismissDeath();
        setDeathInfo(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deathInfo, inventoryOpen, mapOpen, phase, settingsOpen, setStation]);

  // ---------------------------------------------------------------- online session
  /** Feeds the poller's peer snapshots and ping into the engine. */
  useEffect(() => {
    net.setHandlers({
      onPeers: (peers, pingMs) => {
        const game = gameRef.current;
        if (!game) return;
        game.setOnlineSession(profileRef.current?.id ?? null, peers);
        game.setNetPing(pingMs);
      },
      onEvents: (events) => gameRef.current?.applyPeerEvents(events),
    });
    return () => net.setHandlers({});
  }, [net]);

  /** The identity a room is joined under follows the local profile. */
  useEffect(() => {
    if (!profile) return;
    net.setIdentity({ id: profile.id, callsign: profile.callsign, level: profile.level });
  }, [net, profile]);

  /** Stops traffic as soon as the result screen owns the session. */
  useEffect(() => {
    if (phase !== "victory" && phase !== "defeat") return;
    net.stopSync();
    gameRef.current?.setNetEventSink(null);
  }, [net, phase]);

  useEffect(() => () => {
    net.dispose();
  }, [net]);

  /** Leaves the room and detaches it from the engine (also used on abandon). */
  const endOnlineSession = useCallback(() => {
    net.stopSync();
    void net.leave();
    const game = gameRef.current;
    if (game) {
      game.setNetEventSink(null);
      game.setOnlineSession(null, []);
    }
  }, [net]);

  const deploy = useCallback((mode: SquadMode) => {
    audio.ensure();
    audio.uiClick();
    setLastMode(mode);
    setEndStats(null);
    setKillfeed([]);
    setDeathInfo(null);
    // The chosen kit is cloned inside the engine, so mid-match loot can never
    // mutate the saved loadout.
    gameRef.current?.startMatch(mode, {
      loadout: activeLoadout(loadoutsRef.current),
      level: profileRef.current?.level ?? 1,
      xp: profileRef.current?.xp ?? 0,
    });
  }, []);

  /**
   * Deploys into an online room.
   *
   * The room seed is handed to the engine so every client builds the same bots
   * and the same weather, and `humans` leaves the squad slots those players will
   * occupy empty of AI. The poller then starts publishing the local state and
   * consuming peer snapshots/events.
   */
  const deployOnline = useCallback((room: RoomWire) => {
    const game = gameRef.current;
    if (!game) return;
    audio.ensure();
    setLastMode(room.mode);
    setEndStats(null);
    setKillfeed([]);
    setDeathInfo(null);
    game.startMatch(room.mode, {
      loadout: activeLoadout(loadoutsRef.current),
      level: profileRef.current?.level ?? 1,
      xp: profileRef.current?.xp ?? 0,
      seed: room.seed,
      humans: Math.max(1, room.players.length),
    });
    const selfId = profileRef.current?.id ?? null;
    game.setNetEventSink((type, data) => net.queueEvent(type, data));
    game.setOnlineSession(selfId, room.players.filter((p) => p.id !== selfId));
    net.beginSync(() => gameRef.current?.netState() ?? null);
  }, [net]);

  const backToLobby = useCallback(() => {
    audio.uiClick();
    setDeathInfo(null);
    setInventoryOpen(false);
    endOnlineSession();
    gameRef.current?.quitToMenu();
  }, [endOnlineSession]);

  /** Leaves the K.I.A. card: spectate the squad, or show the results. */
  const dismissDeath = useCallback(() => {
    audio.uiClick();
    gameRef.current?.dismissDeath();
    setDeathInfo(null);
  }, []);

  const resume = useCallback(() => {
    audio.uiClick();
    gameRef.current?.resume();
  }, []);

  const inMatch = phase === "combat" || phase === "drop" || phase === "infil" || phase === "spectate";
  const showPause = paused && inMatch && !endStats && !settingsOpen && !mapOpen;

  if (fatal) {
    return <FatalScreen title={fatal.title} detail={fatal.detail} />;
  }

  return (
    <div className="relative h-full w-full scanlines vignette">
      <canvas ref={canvasRef} className="game-canvas" />

      {/* LOBBY */}
      {phase === "menu" && ready && (
        <Lobby
          profile={profile}
          history={history}
          onDeploy={deploy}
          onOpenSettings={() => setSettingsOpen(true)}
          onSaveCallsign={saveCallsign}
          loadouts={loadouts}
          onChangeLoadouts={updateLoadouts}
          net={net}
          onDeployOnline={deployOnline}
          career={career}
          onCareer={updateCareer}
        />
      )}

      {/* IN-MATCH HUD */}
      {inMatch && hud && (
        <Hud
          hud={hud}
          killfeed={killfeed}
          announce={announce}
          flashes={flashes}
          hitmark={hitmark}
          killConfirm={killConfirm}
          contracts={contracts}
          gameRef={gameRef}
          mode={lastMode}
          callsign={profile?.callsign}
          accessibility={{
            palette: paletteFor(settings.colorblind),
            subtitles: settings.subtitles,
            binds: settings.keybinds,
          }}
        />
      )}

      {/* Phase 5C: world-space damage numbers, kill chains, throwables. */}
      {inMatch && hud && (
        <>
          <DamageNumbers
            numbers={damageNumbers}
            getFrame={() => gameRef.current?.cameraFrame() ?? null}
            palette={paletteFor(settings.colorblind)}
          />
          <HitFeedback chains={killChains} cracks={cracks} palette={paletteFor(settings.colorblind)} />
          <ThrowHud
            kind={hud.grenadeKind}
            cook={hud.cook}
            cookMax={hud.cookMax}
            count={hud.grenades}
            smoke={hud.smoke}
            flash={hud.flash}
            palette={paletteFor(settings.colorblind)}
            cycleHint={bindingHint(settings.keybinds, "grenadeCycle")}
          />
        </>
      )}

      {/* F1 frame budget: mounts only while open, and only a match has one. */}
      <PerfOverlay
        visible={perfOpen}
        gameRef={gameRef}
        preset={settings.quality}
        onClose={() => gameRef.current?.setPerfVisible(false)}
      />

      {/* BACKPACK — the engine owns the contents, this renders the snapshot */}
      {inventoryOpen && inventory && phase === "combat" && (
        <InventoryOverlay
          snapshot={inventory}
          gameRef={gameRef}
          onClose={() => setInventoryOpen(false)}
        />
      )}

      {/* BUY STATION — the engine owns the ledger and the effects (task 5E) */}
      {station && (
        <BuyStationOverlay
          station={station}
          palette={paletteFor(settings.colorblind)}
          onBuy={(id) => gameRef.current?.buyItem(id)}
          onClose={() => gameRef.current?.closeStation()}
        />
      )}

      {/* K.I.A. CARD — shown before spectating (or results) */}
      {deathInfo && phase === "dead" && (
        <DeathCard info={deathInfo} callsign={profile?.callsign} onDismiss={dismissDeath} />
      )}

      {/* TACTICAL MAP */}
      {mapOpen && inMatch && (
        <MapOverlay gameRef={gameRef} onClose={() => setMapOpen(false)} hud={hud} />
      )}

      {/* PAUSE — reachable from every playable phase, including infil/spectate */}
      {showPause && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 fade-in">
          <div className="panel clip-corner p-10 w-[380px] text-center">
            <div className="font-display text-3xl mb-1 tracking-widest">PAUSED</div>
            <div className="text-white/50 text-sm mb-8">Operation on hold</div>
            <button onClick={resume} className="btn-deploy w-full py-3 px-6 text-sm mb-3 clip-corner deploy-pulse">
              RESUME COMBAT
            </button>
            <button onClick={() => setSettingsOpen(true)} className="btn-ghost w-full py-3 px-6 text-sm mb-3 clip-corner font-semibold tracking-wider">
              SETTINGS
            </button>
            <button onClick={backToLobby} className="btn-ghost w-full py-3 px-6 text-sm clip-corner font-semibold tracking-wider text-red-400 hover:text-red-300">
              ABANDON MATCH
            </button>
          </div>
        </div>
      )}

      {/* END SCREENS */}
      {(phase === "victory" || phase === "defeat") && endStats && (
        <EndScreen
          stats={endStats}
          profile={profile}
          career={career}
          medals={newMedals}
          onLobby={backToLobby}
          onAgain={() => { endOnlineSession(); deploy(lastMode); }}
        />
      )}

      {/* 5L: medals land as toasts over the results, then the list stays there. */}
      <MedalToast medals={newMedals} onExpire={() => setNewMedals([])} />

      {/* SETTINGS */}
      {settingsOpen && (
        <SettingsModal settings={settings} onChange={updateSettings} onClose={() => setSettingsOpen(false)} />
      )}
    </div>
  );
}

/**
 * Product entry point.
 *
 * The error boundary is outermost so an exception anywhere in the tree (engine
 * init, HUD render, a bad payload) still produces an explained screen rather
 * than React unmounting to a black canvas.
 */
export default function GameApp() {
  return (
    <ErrorBoundary>
      <GameShell />
    </ErrorBoundary>
  );
}
