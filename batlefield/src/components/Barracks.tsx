"use client";

import { useState } from "react";
import { Award, Check, Crosshair, Flame, HeartPulse, Medal, Pencil, Shield, Skull, Target, Trophy, Zap } from "lucide-react";
import { LeaderboardEntry, MatchHistoryItem, ProfileData } from "@/engine/types";
import { CAMOS, rankTitle } from "@/engine/weapons";
import { fmtTime } from "@/engine/math";

const EMBLEMS = [
  { id: "falcon", icon: Shield, label: "VANGUARD" },
  { id: "skull", icon: Skull, label: "REAPER" },
  { id: "cross", icon: Crosshair, label: "MARKSMAN" },
  { id: "flame", icon: Flame, label: "HAVOC" },
  { id: "zap", icon: Zap, label: "TEMPEST" },
  { id: "award", icon: Award, label: "APEX" },
];

export function EmblemIcon({ id, size = 20, className = "" }: { id: string; size?: number; className?: string }) {
  const found = EMBLEMS.find((e) => e.id === id) ?? EMBLEMS[0];
  const Icon = found.icon;
  return <Icon size={size} className={className} />;
}

interface Props {
  profile: ProfileData;
  history: MatchHistoryItem[];
  leaderboard: LeaderboardEntry[];
  onSaveProfile: (patch: { callsign?: string; emblem?: string }) => void;
}

export default function Barracks({ profile, history, leaderboard, onSaveProfile }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(profile.callsign);
  const xpPct = Math.min(100, Math.round((profile.xp / profile.xpForLevel) * 100));
  const kd = profile.deaths > 0 ? (profile.kills / profile.deaths).toFixed(2) : profile.kills.toFixed(2);
  const hsPct = profile.kills > 0 ? Math.round((profile.headshots / profile.kills) * 100) : 0;

  const commit = () => {
    const clean = draft.replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase().slice(0, 14);
    if (clean) onSaveProfile({ callsign: clean });
    setEditing(false);
  };

  return (
    <div className="flex-1 grid grid-cols-12 gap-4 min-h-0 anim-fade">
      {/* Operator Card + Progression */}
      <div className="col-span-4 flex flex-col gap-3 overflow-y-auto pr-1">
        <div className="tac-panel-strong tac-cut p-5">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 tac-cut-sm bg-amber-500/20 border border-amber-400 flex items-center justify-center text-amber-300">
              <EmblemIcon id={profile.emblem} size={30} />
            </div>
            <div className="flex-1 min-w-0">
              {editing ? (
                <div className="flex gap-1.5">
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && commit()}
                    maxLength={14}
                    autoFocus
                    className="bg-white/10 border border-amber-400 px-2 py-1 font-display text-2xl uppercase w-full outline-none"
                  />
                  <button onClick={commit} className="tac-btn px-2.5"><Check size={16} /></button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="font-display text-3xl font-extrabold tracking-wide truncate">{profile.callsign}</span>
                  <button onClick={() => { setDraft(profile.callsign); setEditing(true); }} className="tac-btn p-1.5" aria-label="Edit callsign">
                    <Pencil size={13} />
                  </button>
                </div>
              )}
              <div className="text-xs tracking-[0.25em] text-amber-400 font-semibold">
                {rankTitle(profile.level)} // LVL {profile.level}
              </div>
            </div>
          </div>

          <div className="mt-4">
            <div className="flex justify-between text-[11px] font-mono-tech text-slate-300 mb-1">
              <span>LEVEL {profile.level} → {profile.level + 1}</span>
              <span>{profile.xp} / {profile.xpForLevel} XP</span>
            </div>
            <div className="h-2 bg-white/10 overflow-hidden">
              <div className="h-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all" style={{ width: `${xpPct}%` }} />
            </div>
          </div>

          <div className="mt-4">
            <div className="text-[10px] tracking-[0.25em] text-slate-400 mb-2">CALLING EMBLEM</div>
            <div className="grid grid-cols-6 gap-1.5">
              {EMBLEMS.map((e) => {
                const Icon = e.icon;
                return (
                  <button
                    key={e.id}
                    onClick={() => onSaveProfile({ emblem: e.id })}
                    className={`tac-btn p-2 flex items-center justify-center ${profile.emblem === e.id ? "active" : ""}`}
                    title={e.label}
                  >
                    <Icon size={17} />
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="tac-panel tac-cut-sm p-4">
          <div className="text-[10px] tracking-[0.25em] text-slate-400 font-semibold mb-2.5">CAMO UNLOCK TRACK</div>
          <div className="flex flex-col gap-2">
            {CAMOS.filter((c) => c.unlockLevel > 1).map((c) => {
              const ok = profile.level >= c.unlockLevel;
              return (
                <div key={c.id} className="flex items-center justify-between text-xs bg-white/[0.03] px-2.5 py-2 border border-white/10">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-5 flex border border-white/20">
                      {c.swatch.map((h, i) => <span key={i} className="flex-1" style={{ background: h }} />)}
                    </div>
                    <span className={ok ? "text-white font-semibold" : "text-slate-400"}>{c.name}</span>
                  </div>
                  <span className={`font-mono-tech text-[10px] ${ok ? "text-emerald-400" : "text-amber-300/80"}`}>
                    {ok ? "UNLOCKED" : `LVL ${c.unlockLevel}`}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Career Stats + Match History */}
      <div className="col-span-5 flex flex-col gap-3 min-h-0">
        <div className="grid grid-cols-4 gap-2 shrink-0">
          {[
            { icon: Trophy, label: "WINS", val: profile.wins, col: "text-amber-400" },
            { icon: Medal, label: "TOP 5", val: profile.topFives, col: "text-cyan-400" },
            { icon: Skull, label: "ELIMS", val: profile.kills, col: "text-rose-400" },
            { icon: Target, label: "K/D", val: kd, col: "text-emerald-400" },
            { icon: Crosshair, label: "HS %", val: `${hsPct}%`, col: "text-amber-300" },
            { icon: Zap, label: "CONTRACTS", val: profile.contractsDone, col: "text-yellow-300" },
            { icon: HeartPulse, label: "REVIVES", val: profile.revives, col: "text-emerald-300" },
            { icon: Award, label: "BEST", val: profile.bestPlacement ? `#${profile.bestPlacement}` : "—", col: "text-slate-200" },
          ].map((s) => (
            <div key={s.label} className="tac-panel tac-cut-sm p-3">
              <s.icon size={15} className={s.col} />
              <div className="font-display text-2xl font-bold mt-1 leading-none">{s.val}</div>
              <div className="text-[9px] tracking-widest text-slate-400 mt-1">{s.label}</div>
            </div>
          ))}
        </div>

        <div className="tac-panel tac-cut-sm p-4 flex-1 min-h-0 flex flex-col">
          <div className="text-[10px] tracking-[0.25em] text-slate-400 font-semibold mb-2">
            COMBAT RECORD ({profile.matchesPlayed} MATCHES • {profile.damageDealt.toLocaleString()} DMG)
          </div>
          <div className="flex-1 overflow-y-auto flex flex-col gap-1.5">
            {history.length === 0 ? (
              <div className="text-slate-400 text-xs py-10 text-center">No completed matches saved yet. Deploy to record your stats.</div>
            ) : (
              history.map((m) => (
                <div key={m.id} className={`flex items-center justify-between px-3 py-2 text-xs bg-white/[0.035] border-l-2 ${m.won ? "border-amber-400" : "border-white/20"}`}>
                  <span className="font-display text-base w-20">{m.won ? <span className="text-amber-400">VICTORY</span> : `#${m.placement}/${m.totalTeams || 48}`}</span>
                  <span className="uppercase text-[10px] tracking-widest text-slate-400 w-14">{m.mode}</span>
                  <span className="font-mono-tech text-slate-200">{m.kills} K</span>
                  <span className="font-mono-tech text-slate-400">{m.damage} DMG</span>
                  <span className="font-mono-tech text-slate-400">{fmtTime(m.durationSec)}</span>
                  <span className="font-mono-tech text-amber-300">+{m.xpGained} XP</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Live Server Leaderboard */}
      <div className="col-span-3 tac-panel tac-cut-sm p-4 flex flex-col min-h-0">
        <div className="text-[10px] tracking-[0.25em] text-amber-400 font-semibold mb-2">OPERATOR LEADERBOARD</div>
        <div className="text-[10px] text-slate-400 mb-3">Real saved operator profiles on this server.</div>
        <div className="flex-1 overflow-y-auto flex flex-col gap-1.5">
          {leaderboard.map((e, i) => (
            <div key={e.id} className={`flex items-center gap-2.5 px-2.5 py-2 text-xs ${e.id === profile.id ? "bg-amber-500/15 border border-amber-400/50" : "bg-white/[0.03]"}`}>
              <span className="font-mono-tech text-slate-400 w-5">#{i + 1}</span>
              <EmblemIcon id={e.emblem} size={14} className="text-amber-400 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold truncate">{e.callsign}</div>
                <div className="text-[10px] text-slate-400 font-mono-tech">LVL {e.level}</div>
              </div>
              <div className="text-right font-mono-tech text-[11px]">
                <div className="text-amber-300">{e.wins}W</div>
                <div className="text-slate-400">{e.kills}K</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
