"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Game } from "@/game/game";
import { describeProbe, probeWebGL2 } from "@/game/capabilities";
import {
  ContractState,
  DEFAULT_SETTINGS,
  GamePhase,
  HudState,
  KillEntry,
  MatchEndStats,
  SettingsData,
  SquadMode,
  UIEvent,
} from "@/game/types";
import { uuid } from "@/game/utils";
import {
  rollUpCareer,
  sanitizeCareer,
  toMatchOutcome,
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
import Lobby from "./Lobby";
import Hud from "./Hud";
import MapOverlay from "./MapOverlay";
import EndScreen from "./EndScreen";
import SettingsModal from "./SettingsModal";
import FatalScreen from "./FatalScreen";
import ErrorBoundary from "./ErrorBoundary";
import { audio } from "@/game/audio";

/** Career totals plus the identity fields the lobby renders. */
export type ProfileState = CareerProfile & {
  id: string;
  callsign: string;
  xpForLevel: number;
};

export interface HistoryItem {
  id: string;
  mode: string;
  placement: number;
  kills: number;
  won: boolean;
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
    kills: outcome.kills,
    won: outcome.won,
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
  const [settings, setSettings] = useState<SettingsData>(() => loadInitialSettings());
  /**
   * Settings as the engine must see them at boot. `applySettings` is the only
   * writer, so the ref and the React state can never disagree.
   */
  const settingsRef = useRef<SettingsData>(settings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [profile, setProfile] = useState<ProfileState | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [lastMode, setLastMode] = useState<SquadMode>("solo");

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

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
      const outcome = toMatchOutcome(stats);
      const submission = buildMatchSubmission(current.id, mode, stats, uuid());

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
    [applyOutcomeLocally, flushQueue],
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
          setKillfeed([]);
          setEndStats(null);
          setContracts([]);
          setMapOpen(false);
          setPaused(false);
        }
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
      case "announce": {
        setAnnounce({ title: ev.title, sub: ev.sub, tone: ev.tone ?? "info", key: Date.now() });
        setTimeout(() => setAnnounce((a) => (a && Date.now() - a.key > 3000 ? null : a)), 3400);
        break;
      }
      case "shotHit": {
        setHitmark({ key: Date.now(), headshot: ev.headshot, kill: ev.killed });
        break;
      }
      case "killConfirm":
        setKillConfirm({ victim: ev.victim, headshot: ev.headshot, key: Date.now() });
        setTimeout(() => setKillConfirm(null), 1700);
        break;
      case "contract":
        setContracts([...ev.contracts]);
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
          void flushQueue();
          return;
        }

        // First run: create the profile with whatever settings this device has.
        const initial = loadInitialSettings();
        try {
          await fetch("/api/profile", {
            method: "POST",
            headers: JSON_HEADERS,
            body: JSON.stringify({ id, callsign, settings: initial }),
          });
        } catch {
          // Offline: the profile is created on the next successful contact.
        }
        setProfile(fallback);
        applySettings(initial);
      } catch {
        if (cancelled) return;
        // API unreachable: play with the local profile and local settings.
        setProfile(fallback);
        applySettings(loadInitialSettings());
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [applySettings, flushQueue, hydrateSettings]);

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
      game.dispose();
      gameRef.current = null;
    };
  }, [handleEvent, isClient, probeFatal, submitMatch]);

  // Modal overlays own the keyboard: no pause toggling or firing behind them.
  useEffect(() => {
    gameRef.current?.setUiBlocking(settingsOpen || mapOpen);
  }, [settingsOpen, mapOpen]);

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
      if (e.code === "KeyM" && !settingsOpen) setMapOpen((m) => !m);
      if (e.code === "Escape") {
        // The engine pauses during a match; the UI closes its own overlays.
        setSettingsOpen(false);
        setMapOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen]);

  const deploy = useCallback((mode: SquadMode) => {
    audio.ensure();
    audio.uiClick();
    setLastMode(mode);
    setEndStats(null);
    setKillfeed([]);
    // `startMatch` asks for pointer lock from inside this click gesture.
    gameRef.current?.startMatch(mode);
  }, []);

  const backToLobby = useCallback(() => {
    audio.uiClick();
    gameRef.current?.quitToMenu();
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
        />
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
        <EndScreen stats={endStats} profile={profile} onLobby={backToLobby} onAgain={() => deploy(lastMode)} />
      )}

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
