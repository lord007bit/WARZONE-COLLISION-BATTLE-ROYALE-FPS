"use client";

import { Trophy, Skull, RotateCcw, Home, ChevronRight } from "lucide-react";
import { MatchEndStats } from "@/game/types";
import { ProfileState } from "./GameApp";
import { fmtTime } from "@/game/utils";

interface Props {
  stats: MatchEndStats;
  profile: ProfileState | null;
  onLobby: () => void;
  onAgain: () => void;
}

export default function EndScreen({ stats, profile, onLobby, onAgain }: Props) {
  const xpPct = profile ? Math.min(100, Math.round((profile.xp / profile.xpForLevel) * 100)) : 0;
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/75 fade-in">
      <div className="w-[520px] max-w-[92vw] rise-in">
        <div className="text-center mb-6">
          {stats.won ? (
            <>
              <Trophy size={44} className="mx-auto text-[var(--hazard)] mb-3" />
              <div className="font-display text-6xl victory-glow text-[var(--hazard)] tracking-wider">VICTORY</div>
              <div className="text-white/60 tracking-[0.35em] text-xs mt-2">LAST SQUAD STANDING — WARZONE SECURED</div>
            </>
          ) : (
            <>
              <Skull size={40} className="mx-auto text-[var(--danger)] mb-3" />
              <div className="font-display text-5xl text-white tracking-wider">OPERATION OVER</div>
              <div className="text-[var(--danger)] tracking-[0.35em] text-xs mt-2">PLACEMENT #{stats.placement} OF {stats.totalTeams}</div>
            </>
          )}
        </div>

        <div className="panel clip-corner p-5">
          <div className="grid grid-cols-4 gap-2 mb-2 text-center">
            {[
              { label: "ELIMS", value: stats.kills },
              { label: "DAMAGE", value: stats.damage },
              { label: "TIME", value: fmtTime(stats.durationSec) },
              { label: "PLACE", value: `#${stats.placement}` },
            ].map((s) => (
              <div key={s.label} className="bg-white/[0.04] py-2.5">
                <div className="font-display text-xl">{s.value}</div>
                <div className="text-[9px] tracking-widest text-white/40 mt-0.5">{s.label}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-4 gap-2 mb-5 text-center">
            {[
              { label: "HEADSHOTS", value: stats.headshots },
              { label: "CONTRACTS", value: stats.contracts },
              { label: "REVIVES", value: stats.revives },
              { label: "ACCURACY", value: `${stats.accuracy}%` },
            ].map((s) => (
              <div key={s.label} className="bg-white/[0.02] py-2">
                <div className="font-display text-base text-white/85">{s.value}</div>
                <div className="text-[9px] tracking-widest text-white/35 mt-0.5">{s.label}</div>
              </div>
            ))}
          </div>

          <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold mb-2">XP BREAKDOWN</div>
          <div className="flex flex-col gap-1 mb-4">
            {stats.xpBreakdown.map((x) => (
              <div key={x.label} className="flex justify-between text-xs">
                <span className="text-white/65 tracking-wider">{x.label}</span>
                <span className="text-[var(--hazard)] font-bold">+{x.xp}</span>
              </div>
            ))}
            <div className="h-px bg-white/15 my-1" />
            <div className="flex justify-between text-sm font-bold">
              <span>TOTAL</span>
              <span className="text-[var(--hazard)]">+{stats.totalXp} XP</span>
            </div>
          </div>

          {profile && (
            <div>
              <div className="flex justify-between text-[11px] text-white/50 mb-1">
                <span>LEVEL {profile.level}</span>
                <span>{profile.xp} / {profile.xpForLevel} XP</span>
              </div>
              <div className="h-2 bg-white/10 overflow-hidden">
                <div className="h-full bg-[var(--hazard)] transition-all duration-700" style={{ width: `${xpPct}%` }} />
              </div>
            </div>
          )}
        </div>

        <div className="flex gap-3 mt-5">
          <button onClick={onAgain} className="btn-deploy clip-corner flex-1 py-3.5 px-6 text-sm flex items-center justify-center gap-2">
            <RotateCcw size={16} strokeWidth={2.5} /> REDEPLOY
          </button>
          <button onClick={onLobby} className="btn-ghost clip-corner flex-1 py-3.5 px-6 text-sm font-semibold tracking-wider flex items-center justify-center gap-2">
            <Home size={16} /> LOBBY <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
