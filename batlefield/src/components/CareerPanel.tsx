"use client";

// ============================================================
// CAREER PANEL ("BARRACKS" tab) — dossier, finishes, history, leaderboard
// ============================================================
//
// Read-only by design: everything here is a projection of data that already
// exists (the career profile, the stored match history, `weaponsData.CAMOS` and
// `GET /api/leaderboard`). Nothing is written from this screen, so it can never
// desynchronise the profile.
//
// The leaderboard is the only network call. It has three honest states:
//   live    — ranked rows, with the local operator highlighted;
//   empty   — the endpoint answered but nobody is ranked yet;
//   offline — the database is unreachable: an explicit banner, no fake rows.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, Bot, Crosshair, Flame, Heart, Medal, RefreshCw, ShieldCheck,
  Skull, Sparkles, Target, Timer, Trophy, UserCheck, Users,
} from "lucide-react";
import { CAMOS } from "@/game/weaponsData";
import { camoUnlocked } from "@/lib/loadouts";
import {
  CALLING_CARDS,
  MEDALS,
  claimChallenges,
  dailyBoard,
  medalCompletion,
  nextMedal,
  type DailyBoardEntry,
  type MedalDef,
} from "@/lib/medals";
import { PERK_BY_ID, perksByTier, perkStatRows, type PerkDef } from "@/lib/perks";
import type { CareerMeta } from "@/lib/career-meta";
import CareerCharts from "./CareerCharts";
import CallingCard from "./CallingCard";
import { rankInfo, xpForLevel, MAX_LEVEL } from "@/lib/progression";
import {
  LEADERBOARD_LIMIT,
  formatLeaderboardRow,
  leaderboardHeadline,
  leaderboardState,
  type LeaderboardResponse,
} from "@/lib/leaderboard";
import type { HistoryItem, ProfileState } from "./GameApp";
import { audio } from "@/game/audio";

interface Props {
  profile: ProfileState | null;
  history: HistoryItem[];
  /** Local operator id, used to highlight the viewer's leaderboard row. */
  viewerId: string | null;
  /** 5L career blob: medals, dailies, perks, calling card. */
  career: CareerMeta | null;
  /** Persists a new blob (local first, then the profile route). */
  onCareer: (next: CareerMeta) => void;
}

type CareerTab = "profile" | "medals" | "dailies" | "perks" | "graph";

const TABS: { id: CareerTab; label: string }[] = [
  { id: "profile", label: "DOSSIER" },
  { id: "medals", label: "MEDALS" },
  { id: "dailies", label: "DAILIES" },
  { id: "perks", label: "PERKS" },
  { id: "graph", label: "TRENDS" },
];

const RARITY_TONE: Record<MedalDef["rarity"], string> = {
  common: "text-[var(--info)] border-[var(--info)]/40",
  rare: "text-[var(--good)] border-[var(--good)]/40",
  epic: "text-[var(--hazard)] border-[var(--hazard)]/40",
  legendary: "text-[var(--danger)] border-[var(--danger)]/40",
};

/** Stat tiles, in reading order. Values are pre-formatted here, not in JSX. */
function statTiles(profile: ProfileState | null) {
  const p = profile;
  const kd = p && p.deaths > 0 ? (p.kills / p.deaths).toFixed(2) : String(p?.kills ?? 0);
  return [
    { icon: Trophy, label: "WINS", value: p?.wins ?? 0, tone: "text-[var(--hazard)]" },
    { icon: Medal, label: "TOP 5", value: p?.topFives ?? 0, tone: "text-[var(--info)]" },
    { icon: Skull, label: "ELIMS", value: p?.kills ?? 0, tone: "text-red-400" },
    { icon: Heart, label: "DEATHS", value: p?.deaths ?? 0, tone: "text-white/60" },
    { icon: Target, label: "K/D", value: kd, tone: "text-[var(--good)]" },
    { icon: Crosshair, label: "MATCHES", value: p?.matchesPlayed ?? 0, tone: "text-white/70" },
    { icon: Flame, label: "BEST", value: p?.bestPlacement ? `#${p.bestPlacement}` : "—", tone: "text-white/70" },
    { icon: Activity, label: "DAMAGE", value: (p?.damageDealt ?? 0).toLocaleString("en-US"), tone: "text-[var(--hazard)]" },
    { icon: ShieldCheck, label: "HEADSHOTS", value: p?.headshots ?? 0, tone: "text-white/70" },
    { icon: Sparkles, label: "CONTRACTS", value: p?.contracts ?? 0, tone: "text-[var(--info)]" },
    { icon: UserCheck, label: "REVIVES", value: p?.revives ?? 0, tone: "text-[var(--good)]" },
  ];
}

function duration(sec: number): string {
  const s = Number.isFinite(sec) ? Math.max(0, Math.round(sec)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}


// ------------------------------------------------------------ 5L sections

/** MEDALS: every award, locked or held, plus the calling card it buys. */
function MedalsSection({ career, onCareer }: { career: CareerMeta; onCareer: (next: CareerMeta) => void }) {
  const held = new Set(career.medals);
  const completion = medalCompletion(career.medals);
  const upcoming = nextMedal(career.medals);
  return (
    <div className="flex flex-col gap-3 min-h-0 overflow-y-auto pr-1">
      <div className="panel clip-corner p-3">
        <div className="flex items-baseline justify-between mb-1.5">
          <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">SERVICE MEDALS</div>
          <div className="text-[11px] text-white/60 tabular-nums">
            {completion.earned}/{completion.total}
          </div>
        </div>
        <div className="h-1.5 bg-white/10 overflow-hidden">
          <div className="h-full bg-[var(--hazard)]" style={{ width: `${Math.round(completion.fraction * 100)}%` }} />
        </div>
        <div className="text-[10px] text-white/40 mt-1.5">
          {upcoming ? `Next: ${upcoming.name} — ${upcoming.desc} (+${upcoming.xp} XP)` : "Every medal earned. Nothing left to prove."}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {MEDALS.map((medal) => {
          const owns = held.has(medal.id);
          return (
            <div
              key={medal.id}
              className={`panel clip-corner px-2.5 py-2 border ${owns ? RARITY_TONE[medal.rarity] : "border-white/5 opacity-55"}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[9px] tracking-[0.2em] uppercase">{medal.rarity}</span>
                <span className="text-[10px] tabular-nums text-white/60">+{medal.xp}</span>
              </div>
              <div className="font-display text-sm text-white/90 leading-tight mt-0.5">{medal.name}</div>
              <div className="text-[10px] text-white/45 leading-tight">{medal.desc}</div>
              <div className="text-[9px] tracking-[0.2em] mt-1 text-white/40">{owns ? "EARNED" : "LOCKED"}</div>
            </div>
          );
        })}
      </div>

      <div className="panel clip-corner p-3">
        <CallingCard
          medals={career.medals}
          value={career.callingCard}
          onChange={(id) => onCareer({ ...career, callingCard: id })}
        />
        <div className="text-[9px] text-white/25 mt-2">
          {CALLING_CARDS.length} cards · unlocked by medals, shown next to your callsign in the lobby.
        </div>
      </div>
    </div>
  );
}

/** DAILIES: today's three challenges, with a claim that pays exactly once. */
function DailiesSection({ career, onCareer }: { career: CareerMeta; onCareer: (next: CareerMeta) => void }) {
  // The blob carries the day its board belongs to; rendering reads that, never
  // the clock (React purity). The clock is read *inside* the claim handler,
  // where a day that turned over mid-session is detected and rolled over.
  const today = career.challenges.day;
  const board: DailyBoardEntry[] = dailyBoard(career.challenges, today);
  const pending = board.filter((entry) => entry.complete && !entry.claimed).map((entry) => entry.def.id);
  const claim = () => {
    // Claims pay against the day the blob belongs to — never against a clock
    // read during render. `sanitizeCareerMeta` rolls the board over on load and
    // after every match, and `claimChallenges` refuses any other day, so this is
    // a pure, double-pay-proof call.
    const result = claimChallenges(career.challenges, today, pending);
    if (result.xp <= 0) {
      audio.uiCue("error");
      return;
    }
    audio.uiCue("confirm");
    // Claim XP is banked in `pendingXp`: the next match folds it into the
    // server's `xpGained`, so offline claims are never lost and never paid twice.
    onCareer({ ...career, challenges: result.state, pendingXp: career.pendingXp + result.xp });
  };
  return (
    <div className="flex flex-col gap-3 min-h-0 overflow-y-auto pr-1">
      <div className="panel clip-corner p-3">
        <div className="flex items-baseline justify-between">
          <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">DAILY ORDERS</div>
          <div className="text-[10px] text-white/35">{today} · resets 00:00 UTC</div>
        </div>
        <div className="text-[10px] text-white/40 mt-1">
          Three objectives a day, drawn deterministically from {`24`} contracts. Progress is the best single
          match of the day, not the sum — so one strong run beats five quiet ones.
        </div>
      </div>

      {board.map((entry) => {
        const pct = Math.min(100, Math.round((entry.progress / entry.def.target) * 100));
        return (
          <div key={entry.def.id} className="panel clip-corner p-3">
            <div className="flex items-baseline justify-between">
              <div className="font-display text-sm text-white/90">{entry.def.name}</div>
              <div className="text-[10px] tracking-[0.2em] text-white/45 uppercase">{entry.def.metric}</div>
            </div>
            <div className="flex items-center gap-2 mt-1.5">
              <div className="flex-1 h-1.5 bg-white/10 overflow-hidden">
                <div
                  className={`h-full ${entry.complete ? "bg-[var(--good)]" : "bg-[var(--hazard)]"}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="text-[10px] tabular-nums text-white/55 w-16 text-right">
                {Math.round(entry.progress)}/{entry.def.target}
              </div>
            </div>
            <div className="flex items-center justify-between mt-1.5">
              <div className="text-[10px] text-white/40">+{entry.def.xp} XP</div>
              <div className="text-[9px] tracking-[0.2em]">
                {entry.claimed ? (
                  <span className="text-[var(--good)]">CLAIMED</span>
                ) : entry.complete ? (
                  <span className="text-[var(--hazard)]">READY</span>
                ) : (
                  <span className="text-white/30">IN PROGRESS</span>
                )}
              </div>
            </div>
          </div>
        );
      })}

      <button
        type="button"
        onClick={claim}
        disabled={pending.length === 0}
        className="btn-ghost px-3 py-2 text-[10px] tracking-[0.2em] font-semibold disabled:opacity-40"
      >
        {pending.length === 0 ? "NOTHING TO CLAIM" : `CLAIM ${pending.length} ORDER${pending.length === 1 ? "" : "S"}`}
      </button>
      <div className="text-[10px] text-white/25">
        Claims are refused for a finished objective you already claimed, for a challenge that is not on
        today&apos;s board, and for a board from another day. Offline, the claim is stored on this device and
        synced later — never paid twice.
      </div>
    </div>
  );
}

/** PERKS: one pick per tier, and the exact numbers the pick moves. */
function PerksSection({ career, onCareer }: { career: CareerMeta; onCareer: (next: CareerMeta) => void }) {
  const equipped = new Set(career.perks);
  const toggle = (perk: PerkDef) => {
    audio.uiCue("click");
    if (equipped.has(perk.id)) {
      onCareer({ ...career, perks: career.perks.filter((id) => id !== perk.id) });
      return;
    }
    // One perk per tier: choosing a second tier-2 perk replaces the first,
    // which is exactly what `parsePerks` will accept back.
    const withoutTier = career.perks.filter((id) => PERK_BY_ID[id]?.tier !== perk.tier);
    onCareer({ ...career, perks: [...withoutTier, perk.id] });
  };
  const rows = perkStatRows(career.perks).filter((row) => row.percent === null || row.percent !== 0);
  return (
    <div className="flex flex-col gap-3 min-h-0 overflow-y-auto pr-1">
      <div className="panel clip-corner p-3">
        <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">TACTICAL PERKS</div>
        <div className="text-[10px] text-white/40 mt-1">
          Three tiers, one perk from each. Every axis is capped at ±8 %: a loadout is a trade, never a
          strictly better version of the same soldier.
        </div>
      </div>
      {([1, 2, 3] as const).map((tier) => (
        <div key={tier} className="flex flex-col gap-1.5">
          <div className="text-[9px] tracking-[0.28em] text-white/30 font-semibold">TIER {tier}</div>
          <div className="grid grid-cols-2 gap-2">
            {perksByTier(tier).map((perk) => {
              const on = equipped.has(perk.id);
              return (
                <button
                  key={perk.id}
                  type="button"
                  onClick={() => toggle(perk)}
                  aria-pressed={on}
                  className={`panel clip-corner px-2.5 py-2 text-left transition ${
                    on ? "border-[var(--hazard)] bg-[var(--hazard)]/10" : "border-white/10 hover:border-white/30"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-display text-sm text-white/90">{perk.name}</span>
                    <span className="text-[9px] tracking-[0.2em] text-white/35">{perk.axis}</span>
                  </div>
                  <div className="text-[10px] text-[var(--good)]/80 leading-tight">{perk.gain}</div>
                  <div className="text-[10px] text-[var(--danger)]/70 leading-tight">{perk.cost}</div>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="panel clip-corner p-3">
        <div className="text-[9px] tracking-[0.25em] text-white/40 font-semibold mb-1">YOUR NUMBERS</div>
        {rows.length === 0 ? (
          <div className="text-[10px] text-white/30">No perks equipped.</div>
        ) : (
          <div className="grid grid-cols-2 gap-x-4">
            {rows.map((row) => (
              <div key={row.label} className="flex justify-between text-[10px] py-0.5">
                <span className="text-white/45 tracking-wider">{row.label}</span>
                <span className="text-white/80 tabular-nums">
                  {row.percent === null ? row.note : `${row.percent > 0 ? "+" : ""}${row.percent.toFixed(1)}%`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function CareerPanel({ profile, history, viewerId, career, onCareer }: Props) {
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Guards the refresh button against overlapping requests. */
  const inFlight = useRef(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/leaderboard", { cache: "no-store" });
      if (!res.ok) throw new Error(`leaderboard request failed (${res.status})`);
      const data = (await res.json()) as LeaderboardResponse;
      if (!mounted.current) return;
      setBoard(data);
    } catch (err) {
      if (!mounted.current) return;
      // A failed fetch is an offline leaderboard, not a broken screen.
      setError(err instanceof Error ? err.message : "leaderboard unavailable");
      setBoard({ entries: [], offline: true, generatedAt: new Date().toISOString() });
    } finally {
      if (mounted.current) setLoading(false);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    // Deferred by a timer so the first fetch never sets state during commit.
    const initial = setTimeout(() => { void refresh(); }, 0);
    return () => {
      clearTimeout(initial);
      // The refresh may still resolve after unmount; never touch state then.
      mounted.current = false;
    };
  }, [refresh]);

  const lvl = profile?.level ?? 1;
  const rank = rankInfo(lvl);
  const xpNeeded = xpForLevel(lvl);
  const xpPct = Math.min(100, Math.round(((profile?.xp ?? 0) / Math.max(1, xpNeeded)) * 100));
  const tiles = useMemo(() => statTiles(profile), [profile]);

  const boardState = leaderboardState(board);
  const rows = useMemo(
    () => (board?.entries ?? []).slice(0, LEADERBOARD_LIMIT).map((e) => formatLeaderboardRow(e, viewerId)),
    [board, viewerId],
  );
  const headline = leaderboardHeadline(board, viewerId);
  const [tab, setTab] = useState<CareerTab>("profile");
  const meta = career;

  return (
    <div className="flex flex-col gap-2 h-full min-h-0">
      {/* 5L tab strip: the dossier is one view of a career, not the whole of it. */}
      <div className="flex items-center gap-1 shrink-0">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => {
              audio.uiCue("click");
              setTab(entry.id);
            }}
            aria-pressed={tab === entry.id}
            className={[
              "px-2.5 py-1 text-[9px] tracking-[0.25em] font-semibold border transition",
              tab === entry.id
                ? "border-[var(--hazard)] text-[var(--hazard)] bg-[var(--hazard)]/10"
                : "border-white/10 text-white/45 hover:border-white/30",
            ].join(" ")}
          >
            {entry.label}
          </button>
        ))}
        <div className="ml-auto text-[9px] tracking-[0.2em] text-white/30">
          {meta ? `${meta.medals.length} MEDALS · ${meta.perks.length} PERKS` : "LOCAL CAREER"}
        </div>
      </div>

      {tab === "medals" && meta && <MedalsSection career={meta} onCareer={onCareer} />}
      {tab === "dailies" && meta && <DailiesSection career={meta} onCareer={onCareer} />}
      {tab === "perks" && meta && <PerksSection career={meta} onCareer={onCareer} />}
      {tab === "graph" && (
        <div className="min-h-0 overflow-y-auto pr-1">
          <CareerCharts history={history} />
        </div>
      )}

      {tab === "profile" && (
    <div className="grid grid-cols-[1fr_1fr] gap-4 h-full min-h-0">
      {/* ============================ LEFT: dossier ============================ */}
      <div className="flex flex-col gap-3 min-h-0 overflow-y-auto pr-1">
        {/* identity */}
        <div className="panel clip-corner p-4 flex items-center gap-4">
          <div
            className="level-ring w-[76px] h-[76px] rounded-full flex items-center justify-center shrink-0"
            style={{ "--p": xpPct } as React.CSSProperties}
          >
            <div className="w-[64px] h-[64px] rounded-full bg-[#0b0f0c] flex flex-col items-center justify-center">
              <span className="font-display text-2xl leading-none">{lvl}</span>
              <span className="text-[8px] tracking-widest text-white/40">LEVEL</span>
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-display text-2xl tracking-wider truncate">{profile?.callsign ?? "…"}</div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-[10px] tracking-[0.25em] text-[var(--hazard)] font-semibold">{rank.title}</span>
              <span className="text-[10px] text-white/30">·</span>
              <span className="text-[10px] tracking-widest text-white/40">
                {rank.nextTitle ? `NEXT ${rank.nextTitle} @ LVL ${rank.nextLevel}` : `MAX LEVEL ${MAX_LEVEL}`}
              </span>
            </div>
            <div className="flex justify-between text-[11px] text-white/50 mt-2 mb-1">
              <span>XP {profile?.xp ?? 0}</span>
              <span>{xpNeeded}</span>
            </div>
            <div className="h-1.5 bg-white/10 overflow-hidden">
              <div className="h-full bg-[var(--hazard)] transition-all" style={{ width: `${xpPct}%` }} />
            </div>
          </div>
        </div>

        {/* aggregate stats */}
        <div className="grid grid-cols-4 gap-2">
          {tiles.map((s) => (
            <div key={s.label} className="panel clip-corner px-2.5 py-2">
              <s.icon size={14} className={s.tone} />
              <div className="font-display text-base leading-none mt-1.5 truncate">{s.value}</div>
              <div className="text-[8px] tracking-widest text-white/40 mt-0.5">{s.label}</div>
            </div>
          ))}
        </div>

        {/* finish progress — one source of truth: weaponsData.CAMOS */}
        <div className="panel clip-corner p-3">
          <div className="flex items-center justify-between mb-2">
            <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">WEAPON FINISHES</div>
            <div className="text-[10px] tracking-wider text-white/35">
              {CAMOS.filter((c) => camoUnlocked(c.id, lvl)).length}/{CAMOS.length} UNLOCKED
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {CAMOS.map((camo) => {
              const unlocked = camoUnlocked(camo.id, lvl);
              return (
                <div
                  key={camo.id}
                  className={`flex items-center gap-2 px-2 py-1.5 border ${unlocked ? "border-white/15 bg-white/[0.04]" : "border-white/5 bg-black/30 opacity-60"}`}
                  title={unlocked ? `${camo.name} — unlocked` : `${camo.name} — unlocks at level ${camo.unlockLevel}`}
                >
                  <span
                    className="w-4 h-4 shrink-0"
                    style={{
                      background: `linear-gradient(135deg, ${camo.primary} 0%, ${camo.secondary} 60%, ${camo.accent} 100%)`,
                      border: "1px solid rgba(255,255,255,0.18)",
                    }}
                  />
                  <div className="min-w-0">
                    <div className="text-[10px] tracking-wider truncate text-white/85">{camo.name}</div>
                    <div className={`text-[8px] tracking-widest ${unlocked ? "text-[var(--good)]" : "text-white/35"}`}>
                      {unlocked ? "UNLOCKED" : `LVL ${camo.unlockLevel}`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="text-[9px] text-white/25 mt-2 leading-snug">
            Finishes are applied from the ARMORY tab and are visible on the first-person weapon.
          </div>
        </div>

        {/* match history */}
        <div className="panel clip-corner p-3 flex-1 min-h-[150px]">
          <div className="flex items-center justify-between mb-2">
            <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">MATCH HISTORY</div>
            <div className="text-[10px] tracking-wider text-white/30">{history.length} RECORDED</div>
          </div>
          {history.length === 0 ? (
            <div className="text-white/30 text-xs py-6 text-center">
              No operations on record. Deploy to begin your service history.
            </div>
          ) : (
            <div className="overflow-y-auto max-h-[260px]">
              <table className="w-full text-[11px]">
                <thead className="text-white/35 text-[9px] tracking-widest">
                  <tr className="text-left">
                    <th className="pb-1 font-normal">MODE</th>
                    <th className="pb-1 font-normal">PLACE</th>
                    <th className="pb-1 font-normal text-right">ELIMS</th>
                    <th className="pb-1 font-normal text-right">DMG</th>
                    <th className="pb-1 font-normal text-right">HS</th>
                    <th className="pb-1 font-normal text-right">TIME</th>
                    <th className="pb-1 font-normal text-right">RESULT</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.id} className="border-t border-white/5">
                      <td className="py-1 uppercase tracking-wider text-white/60">{h.mode}</td>
                      <td className="py-1 text-white/80 tabular-nums">
                        #{h.placement}
                        <span className="text-white/30"> OF {h.totalTeams}</span>
                      </td>
                      <td className="py-1 text-right text-white/80 tabular-nums">{h.kills}</td>
                      <td className="py-1 text-right text-white/60 tabular-nums">{Math.round(h.damage)}</td>
                      <td className="py-1 text-right text-white/60 tabular-nums">{h.headshots}</td>
                      <td className="py-1 text-right text-white/60 tabular-nums">{duration(h.durationSec)}</td>
                      <td className="py-1 text-right">
                        <span
                          className={`text-[9px] tracking-widest px-1.5 py-0.5 font-bold ${
                            h.won
                              ? "bg-[var(--hazard)] text-black"
                              : h.died
                                ? "bg-[var(--danger)]/20 text-[var(--danger)]"
                                : "bg-white/10 text-white/60"
                          }`}
                        >
                          {h.won ? "VICTORY" : h.died ? "K.I.A." : "EVAC"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ========================== RIGHT: leaderboard ========================= */}
      <div className="panel clip-corner p-3 flex flex-col min-h-0">
        <div className="flex items-center justify-between mb-1">
          <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold flex items-center gap-1.5">
            <Trophy size={11} className="text-[var(--hazard)]" /> LIVE LEADERBOARD
          </div>
          <button
            onClick={() => { audio.uiClick(); void refresh(); }}
            disabled={loading}
            className="btn-ghost px-2 py-1 text-[9px] tracking-widest font-semibold flex items-center gap-1 disabled:opacity-50"
            aria-label="Refresh leaderboard"
          >
            <RefreshCw size={10} className={loading ? "animate-spin" : ""} /> {loading ? "SYNC" : "REFRESH"}
          </button>
        </div>
        <div className="text-[10px] tracking-wider text-white/45 mb-2">{headline}</div>

        {boardState === "offline" && (
          <div className="mb-2 px-2.5 py-2 border border-[var(--hazard)]/40 bg-[var(--hazard)]/10 text-[10px] leading-relaxed text-[var(--hazard)]/90 flex items-start gap-2">
            <Bot size={12} className="mt-0.5 shrink-0" />
            <span>
              No database connection. Career totals keep working offline and are stored on this
              device; the global board returns as soon as the server is reachable.
              {error ? <span className="block text-white/40 mt-0.5">({error})</span> : null}
            </span>
          </div>
        )}

        <div className="overflow-y-auto flex-1 min-h-0">
          {boardState === "live" ? (
            <table className="w-full text-[11px]">
              <thead className="text-white/35 text-[9px] tracking-widest sticky top-0 bg-[#080c09]">
                <tr className="text-left">
                  <th className="pb-1 font-normal">#</th>
                  <th className="pb-1 font-normal">OPERATOR</th>
                  <th className="pb-1 font-normal">RANK</th>
                  <th className="pb-1 font-normal text-right">XP</th>
                  <th className="pb-1 font-normal text-right">W</th>
                  <th className="pb-1 font-normal text-right">K/D</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={`${r.rank}-${r.callsign}`}
                    className={`border-t border-white/5 ${r.isViewer ? "bg-[var(--hazard)]/12" : ""}`}
                  >
                    <td className="py-1 text-white/45 tabular-nums">{r.rankLabel}</td>
                    <td className={`py-1 truncate max-w-[130px] ${r.isViewer ? "text-[var(--hazard)] font-bold" : "text-white/85"}`}>
                      {r.callsign}
                      {r.isViewer && <span className="ml-1 text-[8px] tracking-widest text-white/40">YOU</span>}
                    </td>
                    <td className="py-1 text-white/55 text-[10px] tracking-wider">{r.levelLabel}</td>
                    <td className="py-1 text-right text-white/60 tabular-nums">{r.xpLabel}</td>
                    <td className="py-1 text-right text-white/70 tabular-nums">{r.winsLabel}</td>
                    <td className="py-1 text-right text-white/70 tabular-nums">{r.kdLabel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : boardState === "empty" ? (
            <div className="text-white/30 text-xs py-8 text-center flex flex-col items-center gap-2">
              <Users size={18} className="text-white/20" />
              Nobody is ranked yet. Finish a match to claim the first row.
            </div>
          ) : (
            <div className="text-white/25 text-xs py-8 text-center flex flex-col items-center gap-2">
              <Timer size={18} className="text-white/20" />
              The board refreshes when the database is back.
            </div>
          )}
        </div>

        <div className="text-[9px] tracking-wider text-white/25 mt-2 border-t border-white/10 pt-2">
          Ranked by level → XP → wins → eliminations · top {LEADERBOARD_LIMIT}
          {board && !board.offline && (
            <span className="block text-white/20">
              updated {new Date(board.generatedAt).toLocaleTimeString("en-GB")}
            </span>
          )}
        </div>
      </div>
    </div>
      )}
    </div>
  );
}
