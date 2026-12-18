"use client";

// ============================================================
// ONLINE LOBBY — browse / create / join real rooms, ready up, deploy
// ============================================================
//
// The transport lives in `src/game/multiplayer.ts`; this component only drives
// it and renders the result. Two rules it never breaks:
//
//  1. Human players are always labelled `[HUMAN]`, and the AI backfill is always
//     labelled AI. Nothing here can present a bot as a person.
//  2. Leaving (button, tab switch or unmount) always calls `leave()` and clears
//     its intervals, so a closed tab does not leave a ghost in the room.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, Check, ClipboardCopy, DoorOpen, Loader2, LogOut, Play, Plus, RefreshCw,
  Search, Signal, Users, Wifi, X,
} from "lucide-react";
import type { SquadMode } from "@/game/types";
import type { MultiplayerClient } from "@/game/multiplayer";
import {
  botBackfill,
  callsignTag,
  isRoomCode,
  normalizeRoomCode,
  roomReadiness,
  type PeerWire,
  type RoomSummaryWire,
  type RoomWire,
} from "@/lib/netcode";
import { audio } from "@/game/audio";

interface Props {
  client: MultiplayerClient;
  playerId: string | null;
  onDeploy: (room: RoomWire) => void;
  /** Called after the local player leaves a room, to reset parent state. */
  onLeftRoom: () => void;
}

const MODES: { id: SquadMode; label: string }[] = [
  { id: "solo", label: "SOLO" },
  { id: "duo", label: "DUO" },
  { id: "squad", label: "SQUAD" },
];

const ROOM_POLL_MS = 1500;
/** Drop countdown: three seconds, one tick a second (5L). */
const COUNTDOWN_FROM = 3;
const COUNTDOWN_TICK_MS = 1000;
const LIST_REFRESH_MS = 6000;

export default function OnlineLobby({ client, playerId, onDeploy, onLeftRoom }: Props) {
  const [rooms, setRooms] = useState<RoomSummaryWire[]>([]);
  const [room, setRoom] = useState<RoomWire | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [codeDraft, setCodeDraft] = useState("");
  const [mode, setMode] = useState<SquadMode>("squad");
  const [copied, setCopied] = useState(false);
  const [loadingRooms, setLoadingRooms] = useState(true);
  /** Host-side drop countdown, in seconds; `null` when idle. */
  const [countdown, setCountdown] = useState<number | null>(null);
  const countdownTimer = useRef<number | null>(null);
  const deployed = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Unmounting outside a deploy (tab switch, back to the lobby) must not
      // leave a ghost operator in the room. A deploy keeps the session alive —
      // `deployed.current` is already true by then.
      if (!deployed.current) void client.leave();
    };
  }, [client]);

  /* ------------------------------- room list ---------------------------- */

  const refreshRooms = useCallback(async () => {
    setLoadingRooms(true);
    const list = await client.list();
    if (!mounted.current) return;
    setRooms(list);
    setLoadingRooms(false);
  }, [client]);

  useEffect(() => {
    // Both the first load and the refresh run off a timer rather than during the
    // effect body, so the component never sets state while React is committing.
    const load = () => { void refreshRooms(); };
    const initial = setTimeout(load, 0);
    const id = setInterval(load, LIST_REFRESH_MS);
    return () => {
      clearTimeout(initial);
      clearInterval(id);
    };
  }, [refreshRooms]);

  /* ------------------------------ inside a room ------------------------- */

  // While in a lobby we poll the room so ready states and the host's START
  // arrive without a manual refresh. Once the room is in_match we deploy —
  // exactly once, whether we are the host or a guest.
  useEffect(() => {
    if (!room || deployed.current) return;
    const id = setInterval(async () => {
      const next = await client.poll();
      if (!mounted.current || !next) return;
      setRoom(next);
      if (next.status === "in_match" && !deployed.current) {
        deployed.current = true;
        audio.uiClick();
        onDeploy(next);
      }
    }, ROOM_POLL_MS);
    return () => clearInterval(id);
  }, [client, onDeploy, room]);

  const run = useCallback(async (tag: string, fn: () => Promise<RoomWire | null>) => {
    setBusy(tag);
    setError(null);
    try {
      const next = await fn();
      if (!mounted.current) return null;
      if (!next) {
        setError("That did not work — check the code and try again.");
        audio.uiCue("error");
      }
      else setRoom(next);
      return next;
    } finally {
      if (mounted.current) setBusy(null);
    }
  }, []);

  const create = useCallback(() => {
    audio.uiClick();
    void run("create", () => client.create(mode));
  }, [client, mode, run]);

  const quick = useCallback(() => {
    audio.uiClick();
    void run("quick", () => client.quickMatch(mode));
  }, [client, mode, run]);

  const join = useCallback((code: string) => {
    audio.uiClick();
    const clean = normalizeRoomCode(code);
    if (!isRoomCode(clean)) {
      setError("Room codes are 5 characters (letters and digits)");
      return;
    }
    void run("join", () => client.join(clean));
  }, [client, run]);

  const leave = useCallback(async () => {
    audio.uiCue("back");
    deployed.current = false;
    await client.leave();
    if (!mounted.current) return;
    setRoom(null);
    setCodeDraft("");
    setCopied(false);
    onLeftRoom();
    void refreshRooms();
  }, [client, onLeftRoom, refreshRooms]);

  const toggleReady = useCallback(async () => {
    const me = room?.players.find((p) => p.id === playerId);
    if (!me) return;
    audio.uiCue("confirm");
    await client.setReady(!me.ready);
  }, [client, playerId, room]);

  const start = useCallback(async () => {
    audio.uiCue("confirm");
    setBusy("start");
    try {
      const started = await client.start();
      if (!started) {
        setError("Only the host can start the match.");
        return;
      }
      deployed.current = true;
      onDeploy(started);
    } finally {
      if (mounted.current) setBusy(null);
    }
  }, [client, onDeploy]);

  const copyCode = useCallback(async () => {
    const code = room?.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      audio.uiCue("confirm");
      setCopied(true);
      setTimeout(() => { if (mounted.current) setCopied(false); }, 1600);
    } catch {
      // Clipboard permission denied: the code is on screen and selectable.
      audio.uiCue("error");
      setCopied(false);
    }
  }, [room]);

  /**
   * Host drop countdown (5L).
   *
   * Three audible ticks and then `start()` — the same three-second beat the
   * offline deploy button uses, so the two paths feel like one game. Ticks are
   * cleared on unmount and can never fire twice: the interval is owned here and
   * `countdown !== null` is the latch.
   */
  const beginCountdown = useCallback(() => {
    if (countdown !== null) return;
    audio.uiCue("confirm");
    let n = COUNTDOWN_FROM;
    setCountdown(n);
    countdownTimer.current = window.setInterval(() => {
      n -= 1;
      if (n > 0) {
        audio.uiCue("click");
        if (mounted.current) setCountdown(n);
        return;
      }
      if (countdownTimer.current !== null) window.clearInterval(countdownTimer.current);
      countdownTimer.current = null;
      if (!mounted.current) return;
      setCountdown(null);
      void start();
    }, COUNTDOWN_TICK_MS);
  }, [countdown, start]);

  useEffect(() => {
    return () => {
      if (countdownTimer.current !== null) window.clearInterval(countdownTimer.current);
      countdownTimer.current = null;
    };
  }, []);

  /* ------------------------------- rendering ---------------------------- */

  const readiness = useMemo(() => roomReadiness(room), [room]);
  const me = room?.players.find((p) => p.id === playerId) ?? null;
  const isHost = me?.isHost ?? false;
  const bots = room ? botBackfill(readiness.humans) : 0;

  if (room) {
    return (
      <div className="grid grid-cols-[1.1fr_1fr] gap-4 h-full min-h-0">
        {/* room + roster */}
        <div className="panel clip-corner p-4 flex flex-col min-h-0">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">ROOM CODE</div>
              <div className="font-display text-4xl tracking-[0.35em] text-[var(--hazard)]">{room.code}</div>
              <div className="text-[10px] tracking-wider text-white/40 mt-1">
                {room.name} · {room.mode.toUpperCase()} · SEED {room.seed}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <button
                onClick={() => void copyCode()}
                className="btn-ghost px-2.5 py-1.5 text-[10px] tracking-widest font-semibold flex items-center gap-1.5"
              >
                {copied ? <Check size={11} /> : <ClipboardCopy size={11} />} {copied ? "COPIED" : "COPY"}
              </button>
              <button
                onClick={() => void leave()}
                className="btn-ghost px-2.5 py-1.5 text-[10px] tracking-widest font-semibold text-red-400 hover:text-red-300 flex items-center gap-1.5"
              >
                <LogOut size={11} /> LEAVE
              </button>
            </div>
          </div>

          <div className="mt-3 text-[10px] tracking-[0.25em] text-white/40 font-semibold flex items-center gap-1.5">
            <Users size={11} /> {readiness.humans} HUMAN{readiness.humans === 1 ? "" : "S"} · {readiness.ready} READY
          </div>
          <div className="mt-1.5 flex flex-col gap-1 overflow-y-auto min-h-0 flex-1">
            {room.players.map((p) => (
              <PlayerRow key={p.id} peer={p} isSelf={p.id === playerId} />
            ))}
            <div className="flex items-center gap-2 px-2 py-1.5 border border-dashed border-white/10 text-white/35">
              <Bot size={12} />
              <span className="text-[11px] tracking-wider">
                + {bots} AI COMBATANTS (backfill — never counted as humans)
              </span>
            </div>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={() => void toggleReady()}
              disabled={countdown !== null}
              className={`clip-corner px-4 py-2 text-[11px] tracking-[0.2em] font-semibold flex items-center gap-2 disabled:opacity-60 ${
                me?.ready ? "bg-[var(--good)] text-black" : "btn-ghost text-white/70"
              }`}
            >
              {me?.ready ? <Check size={12} /> : <X size={12} />} {me?.ready ? "READY" : "NOT READY"}
            </button>
            {isHost ? (
              <button
                onClick={beginCountdown}
                disabled={!readiness.canStart || busy === "start" || countdown !== null}
                className="btn-deploy clip-corner px-5 py-2 text-sm flex items-center gap-2 disabled:opacity-40"
              >
                {busy === "start" ? (
                  <>
                    <Loader2 size={14} className="animate-spin" /> INSERTING
                  </>
                ) : countdown !== null ? (
                  <>
                    <Play size={14} /> DROP IN {countdown}
                  </>
                ) : (
                  <>
                    <Play size={14} /> START MATCH
                  </>
                )}
              </button>
            ) : (
              <div className="text-[10px] tracking-widest text-white/40">
                WAITING FOR THE HOST TO START
              </div>
            )}
          </div>
          {countdown !== null && (
            <div className="text-[10px] tracking-[0.25em] text-[var(--hazard)] mt-1.5">
              DROP IMMINENT · {countdown}
            </div>
          )}
          {!readiness.canStart && isHost && (
            <div className="text-[10px] text-white/35 mt-1.5">
              Everyone in the room must READY up before the drop.
            </div>
          )}
          {error && <div className="text-[10px] text-red-400 mt-1.5">{error}</div>}
        </div>

        {/* briefing */}
        <div className="panel clip-corner p-4 flex flex-col gap-3">
          <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">BRIEFING</div>
          <Briefing label="MODE" value={room.mode.toUpperCase()} />
          <Briefing label="WEATHER" value={room.weather.toUpperCase()} />
          <Briefing label="BOTS" value={`${bots} AI BACKFILL · ${room.botDifficulty.toUpperCase()}`} />
          <Briefing label="HUMANS" value={`${readiness.humans} / ${room.maxPlayers}`} />
          <div className="text-[10px] text-white/40 leading-relaxed mt-auto">
            Every squad slot held by a human stays free of AI. Hostiles you meet may be AI
            backfill or another operator — the nameplate and the killfeed always say which.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-[1.15fr_1fr] gap-4 h-full min-h-0">
      {/* room list */}
      <div className="panel clip-corner p-3 flex flex-col min-h-0">
        <div className="flex items-center justify-between mb-2">
          <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold flex items-center gap-1.5">
            <Signal size={11} className="text-[var(--good)]" /> ACTIVE ROOMS
          </div>
          <button
            onClick={() => { audio.uiClick(); void refreshRooms(); }}
            disabled={loadingRooms}
            className="btn-ghost px-2 py-1 text-[9px] tracking-widest font-semibold flex items-center gap-1 disabled:opacity-50"
          >
            <RefreshCw size={10} className={loadingRooms ? "animate-spin" : ""} /> REFRESH
          </button>
        </div>
        <div className="overflow-y-auto flex-1 min-h-0 flex flex-col gap-1.5">
          {rooms.length === 0 && !loadingRooms && (
            <div className="text-white/30 text-xs py-10 text-center">
              No open rooms right now. Create one — a second browser or device can join it.
            </div>
          )}
          {rooms.map((r) => (
            <div key={r.code} className="flex items-center gap-3 bg-white/[0.03] border border-white/10 px-2.5 py-2">
              <div className="min-w-0">
                <div className="font-display text-sm tracking-widest text-[var(--hazard)]">{r.code}</div>
                <div className="text-[10px] text-white/40 truncate">{r.name}</div>
              </div>
              <div className="ml-auto text-right">
                <div className="text-[10px] tracking-wider text-white/70">{r.mode.toUpperCase()}</div>
                <div className="text-[9px] text-white/35">
                  {r.playerCount}/{r.maxPlayers} HUMANS · {r.weather.toUpperCase()}
                </div>
              </div>
              <button
                onClick={() => void join(r.code)}
                disabled={busy !== null}
                className="btn-ghost px-2.5 py-1 text-[10px] tracking-widest font-semibold text-[var(--hazard)] disabled:opacity-40"
              >
                JOIN
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* create / join */}
      <div className="panel clip-corner p-4 flex flex-col gap-3">
        <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">DEPLOY ONLINE</div>

        <div>
          <div className="text-[10px] tracking-wider text-white/50 mb-1.5">SQUAD SIZE</div>
          <div className="grid grid-cols-3 gap-1.5">
            {MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => { setMode(m.id); audio.uiClick(); }}
                className={`py-1.5 text-[10px] tracking-wider font-semibold btn-ghost ${mode === m.id ? "!border-[var(--hazard)] text-[var(--hazard)]" : ""}`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <button
          onClick={create}
          disabled={busy !== null}
          className="btn-deploy clip-corner py-2.5 text-sm flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {busy === "create" ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} CREATE ROOM
        </button>
        <button
          onClick={quick}
          disabled={busy !== null}
          className="btn-ghost clip-corner py-2.5 text-sm flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {busy === "quick" ? <Loader2 size={14} className="animate-spin" /> : <Wifi size={14} />} QUICK MATCH
        </button>

        <div className="border-t border-white/10 pt-3">
          <div className="text-[10px] tracking-wider text-white/50 mb-1.5">JOIN WITH A CODE</div>
          <div className="flex items-center gap-2">
            <input
              value={codeDraft}
              onChange={(e) => setCodeDraft(normalizeRoomCode(e.target.value).slice(0, 5))}
              onKeyDown={(e) => e.key === "Enter" && join(codeDraft)}
              placeholder="XXXXX"
              maxLength={5}
              className="bg-white/10 px-2.5 py-2 text-sm tracking-[0.3em] font-bold outline-none w-32 uppercase"
              aria-label="Room code"
            />
            <button
              onClick={() => void join(codeDraft)}
              disabled={busy !== null || codeDraft.length !== 5}
              className="btn-ghost clip-corner px-3 py-2 text-[10px] tracking-widest font-semibold flex items-center gap-1.5 disabled:opacity-40"
            >
              {busy === "join" ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />} JOIN
            </button>
          </div>
          {error && <div className="text-[10px] text-red-400 mt-2">{error}</div>}
        </div>

        <div className="text-[10px] text-white/35 leading-relaxed mt-auto flex items-start gap-2">
          <DoorOpen size={12} className="mt-0.5 shrink-0" />
          <span>
            Rooms live in server memory and expire when empty. Two browser tabs in the same room
            see each other move, shoot and take hits; the rest of the lobby is AI.
          </span>
        </div>
      </div>
    </div>
  );
}

function PlayerRow({ peer, isSelf }: { peer: PeerWire; isSelf: boolean }) {
  return (
    <div className={`flex items-center gap-2 px-2 py-1.5 border ${isSelf ? "border-[var(--hazard)]/50 bg-[var(--hazard)]/10" : "border-white/10 bg-white/[0.03]"}`}>
      <span className="text-[9px] tracking-widest px-1 py-0.5 bg-[var(--hazard)] text-black font-bold">HUMAN</span>
      <span className="text-[11px] tracking-wider text-white/85 truncate">
        {peer.callsign}
        {isSelf && <span className="ml-1 text-[8px] text-white/40">YOU</span>}
      </span>
      {peer.isHost && <span className="text-[8px] tracking-widest text-[var(--info)]">HOST</span>}
      <span className={`ml-auto text-[9px] tracking-widest ${peer.ready ? "text-[var(--good)]" : "text-white/35"}`}>
        {peer.ready ? "READY" : "WAITING"}
      </span>
    </div>
  );
}

function Briefing({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-white/40 tracking-wider">{label}</span>
      <span className="text-white/80 tracking-wider">{value}</span>
    </div>
  );
}

/** Nameplate preview so the online tab can show the tag format it uses. */
export function humanTagPreview(callsign: string): string {
  return callsignTag(callsign, true);
}
