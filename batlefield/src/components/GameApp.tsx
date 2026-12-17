"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Game } from "@/game/game";
import {
  GamePhase, HudState, KillEntry, MatchEndStats, SettingsData, DEFAULT_SETTINGS,
  UIEvent, SquadMode, ContractState,
} from "@/game/types";
import { uuid } from "@/game/utils";
import Lobby from "./Lobby";
import Hud from "./Hud";
import MapOverlay from "./MapOverlay";
import EndScreen from "./EndScreen";
import SettingsModal from "./SettingsModal";
import { audio } from "@/game/audio";

export interface ProfileState {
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

export interface HistoryItem {
  id: string;
  mode: string;
  placement: number;
  kills: number;
  won: boolean;
  createdAt: string;
}

const xpForLevel = (lvl: number) => 800 + (lvl - 1) * 350;

function loadSettings(): SettingsData {
  try {
    const raw = localStorage.getItem("wc_settings");
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch { /* noop */ }
  return { ...DEFAULT_SETTINGS };
}

export default function GameApp() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState<GamePhase>("menu");
  const [hud, setHud] = useState<HudState | null>(null);
  const [killfeed, setKillfeed] = useState<KillEntry[]>([]);
  const [announce, setAnnounce] = useState<{ title: string; sub?: string; tone: string; key: number } | null>(null);
  const [flashes, setFlashes] = useState<{ id: number; angle: number; amount: number }[]>([]);
  const [hitmark, setHitmark] = useState<{ key: number; headshot: boolean; kill: boolean } | null>(null);
  const [killConfirm, setKillConfirm] = useState<{ victim: string; headshot: boolean; key: number } | null>(null);
  const [endStats, setEndStats] = useState<MatchEndStats | null>(null);
  const [contracts, setContracts] = useState<ContractState[]>([]);
  const [settings, setSettings] = useState<SettingsData>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [locked, setLocked] = useState(false);
  const [profile, setProfile] = useState<ProfileState | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [lastMode, setLastMode] = useState<SquadMode>("solo");
  const flashId = useRef(1);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // ---------- profile ----------
  useEffect(() => {
    let id = localStorage.getItem("wc_pid");
    if (!id) {
      id = uuid();
      localStorage.setItem("wc_pid", id);
    }
    const callsign = localStorage.getItem("wc_callsign") || `OP-${Math.floor(Math.random() * 899 + 100)}`;
    const fallback: ProfileState = {
      id, callsign, level: 1, xp: 0, xpForLevel: xpForLevel(1),
      kills: 0, deaths: 0, wins: 0, topFives: 0, matchesPlayed: 0, damageDealt: 0, bestPlacement: null,
    };
    fetch(`/api/profile?id=${id}`)
      .then((r) => r.json())
      .then(async (data) => {
        if (data.profile) {
          const p = data.profile;
          setProfile({
            id: p.id, callsign: p.callsign, level: p.level, xp: p.xp,
            xpForLevel: xpForLevel(p.level), kills: p.kills, deaths: p.deaths,
            wins: p.wins, topFives: p.topFives, matchesPlayed: p.matchesPlayed,
            damageDealt: p.damageDealt, bestPlacement: p.bestPlacement,
          });
          setHistory(data.history || []);
        } else {
          await fetch("/api/profile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id, callsign, settings: loadSettings() }),
          });
          setProfile(fallback);
        }
      })
      .catch(() => setProfile(fallback));
  }, []);

  const saveCallsign = useCallback((cs: string) => {
    setProfile((p) => {
      if (!p) return p;
      const next = { ...p, callsign: cs };
      localStorage.setItem("wc_callsign", cs);
      fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: p.id, callsign: cs }),
      }).catch(() => undefined);
      return next;
    });
    if (gameRef.current) gameRef.current.callsign = cs;
  }, []);

  // ---------- game events ----------
  const handleEvent = useCallback((ev: UIEvent) => {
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
        }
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
      case "matchEnd": {
        setEndStats(ev.stats);
        break;
      }
    }
  }, []);

  // ---------- init game ----------
  useEffect(() => {
    if (!canvasRef.current) return;
    const s = loadSettings();
    setSettings(s);
    const game = new Game(canvasRef.current, handleEvent, s);
    gameRef.current = game;
    const cs = localStorage.getItem("wc_callsign");
    if (cs) game.callsign = cs;
    game.onMatchEnd = (stats) => {
      const pid = localStorage.getItem("wc_pid");
      if (!pid) return;
      fetch("/api/matches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId: pid,
          mode: game.mode,
          placement: stats.placement,
          kills: stats.kills,
          damage: stats.damage,
          won: stats.won,
          durationSec: stats.durationSec,
          xpGained: stats.totalXp,
        }),
      })
        .then((r) => r.json())
        .then((data) => {
          if (data.profile) {
            const p = data.profile;
            setProfile((prev) => ({
              id: p.id, callsign: p.callsign, level: p.level, xp: p.xp,
              xpForLevel: xpForLevel(p.level), kills: p.kills, deaths: p.deaths,
              wins: p.wins, topFives: p.topFives, matchesPlayed: p.matchesPlayed,
              damageDealt: p.damageDealt, bestPlacement: p.bestPlacement,
            }));
            setHistory((h) => [{
              id: String(Date.now()), mode: game.mode, placement: stats.placement,
              kills: stats.kills, won: stats.won, createdAt: new Date().toISOString(),
            }, ...h].slice(0, 8));
          } else if (prevIsProfile()) {
            // offline fallback: apply xp locally
            setProfile((prev) => {
              if (!prev) return prev;
              let xp = prev.xp + stats.totalXp;
              let level = prev.level;
              while (xp >= xpForLevel(level)) { xp -= xpForLevel(level); level++; }
              return {
                ...prev, xp, level, xpForLevel: xpForLevel(level),
                kills: prev.kills + stats.kills,
                wins: prev.wins + (stats.won ? 1 : 0),
                matchesPlayed: prev.matchesPlayed + 1,
              };
            });
          }
        })
        .catch(() => undefined);
      function prevIsProfile() { return true; }
    };
    game.init();
    setReady(true);
    return () => {
      game.dispose();
      gameRef.current = null;
    };
  }, [handleEvent]);

  // ---------- settings ----------
  const updateSettings = useCallback((s: SettingsData) => {
    setSettings(s);
    localStorage.setItem("wc_settings", JSON.stringify(s));
    gameRef.current?.setSettings(s);
    const pid = localStorage.getItem("wc_pid");
    if (pid)
      fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pid, settings: s }),
      }).catch(() => undefined);
  }, []);

  // ---------- pointer lock tracking ----------
  useEffect(() => {
    const onLock = () => setLocked(document.pointerLockElement !== null);
    document.addEventListener("pointerlockchange", onLock);
    return () => document.removeEventListener("pointerlockchange", onLock);
  }, []);

  // ---------- map key ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyM") setMapOpen((m) => !m);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const deploy = useCallback((mode: SquadMode) => {
    audio.ensure();
    audio.uiClick();
    setLastMode(mode);
    setEndStats(null);
    setKillfeed([]);
    const g = gameRef.current;
    if (!g) return;
    g.startMatch(mode);
    canvasRef.current?.requestPointerLock?.();
  }, []);

  const backToLobby = useCallback(() => {
    audio.uiClick();
    gameRef.current?.quitToMenu();
  }, []);

  const resume = useCallback(() => {
    canvasRef.current?.requestPointerLock?.();
  }, []);

  const inMatch = phase === "combat" || phase === "drop" || phase === "infil" || phase === "spectate";
  const showPause = !locked && (phase === "combat" || phase === "drop") && !endStats;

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

      {/* PAUSE */}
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
