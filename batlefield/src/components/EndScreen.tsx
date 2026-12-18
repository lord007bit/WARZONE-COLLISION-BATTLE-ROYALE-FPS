"use client";

// ============================================================
// END SCREEN — the full match report
// ============================================================
//
// Everything here comes from data that is already persisted: `MatchEndStats`
// is the same object `POST /api/matches` receives, and the level figures come
// from the profile the rollup produced (or the local rollup, offline). Nothing
// on this screen is estimated separately, which is what keeps it honest after a
// reload.

import { useEffect, useState } from "react";
import { Trophy, Skull, RotateCcw, Home, ChevronRight, Sparkles, TrendingUp } from "lucide-react";
import { MatchEndStats } from "@/game/types";
import { camosUnlockedBetween } from "@/lib/loadouts";
import type { CareerMeta } from "@/lib/career-meta";
import type { MedalDef } from "@/lib/medals";
import { bestMoment, nextUnlock } from "@/lib/highlights";
import { ProfileState } from "./GameApp";
import { fmtTime } from "@/game/utils";

interface Props {
  stats: MatchEndStats;
  profile: ProfileState | null;
  /** 5L career blob, for the "next unlock" line. */
  career?: CareerMeta | null;
  /** Medals this match earned (already settled; replayed matches earn none). */
  medals?: readonly MedalDef[];
  onLobby: () => void;
  onAgain: () => void;
}

const RARITY_DOT: Record<MedalDef["rarity"], string> = {
  common: "var(--info)",
  rare: "var(--good)",
  epic: "var(--hazard)",
  legendary: "var(--danger)",
};

function pct(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((part / whole) * 100)));
}

export default function EndScreen({ stats, profile, career = null, medals = [], onLobby, onAgain }: Props) {
  const levelBefore = stats.levelBefore;
  const levelAfter = profile?.level ?? levelBefore;
  const leveledUp = levelAfter > levelBefore;
  const startingPct = pct(stats.xpBefore, Math.max(1, profile?.xpForLevel ?? 1));
  const endingPct = profile ? pct(profile.xp, profile.xpForLevel) : startingPct;
  const unlocked = leveledUp ? camosUnlockedBetween(levelBefore, levelAfter) : [];
  const highlight = bestMoment(stats);
  const unlock = career ? nextUnlock(career, stats) : null;

  // Animate the bar after mount so the fill is a visible event, not a jump.
  const [barPct, setBarPct] = useState(startingPct);
  useEffect(() => {
    const id = window.setTimeout(() => setBarPct(endingPct), 260);
    return () => window.clearTimeout(id);
  }, [endingPct]);

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/78 fade-in">
      <div className="w-[540px] max-w-[94vw] rise-in max-h-[94vh] overflow-y-auto">
        <div className="text-center mb-5">
          {stats.won ? (
            <>
              <Trophy size={42} className="mx-auto text-[var(--hazard)] mb-2" />
              <div className="font-display text-6xl victory-glow text-[var(--hazard)] tracking-wider">VICTORY</div>
              <div className="text-white/60 tracking-[0.35em] text-xs mt-2">LAST SQUAD STANDING — WARZONE SECURED</div>
            </>
          ) : (
            <>
              <Skull size={38} className="mx-auto text-[var(--danger)] mb-2" />
              <div className="font-display text-5xl text-white tracking-wider">OPERATION OVER</div>
              <div className="text-[var(--danger)] tracking-[0.35em] text-xs mt-2">
                PLACEMENT #{stats.placement} OF {stats.totalTeams} TEAMS
              </div>
            </>
          )}
        </div>

        <div className="panel clip-corner p-5">
          {/* -------- best moment + medals (5L) -------- */}
          <div className="grid grid-cols-[1fr_auto] gap-3 mb-3">
            <div className="bg-white/[0.04] px-3 py-2">
              <div className="text-[9px] tracking-[0.3em] text-[var(--hazard)]/80">BEST MOMENT</div>
              <div className="font-display text-lg leading-tight text-white/90">{highlight.title}</div>
              <div className="text-[10px] text-white/45">{highlight.detail}</div>
            </div>
            <div className="bg-white/[0.04] px-3 py-2 min-w-[150px]">
              <div className="text-[9px] tracking-[0.3em] text-white/40">SERVICE MEDALS</div>
              {medals.length === 0 ? (
                <div className="text-[10px] text-white/35 mt-0.5">
                  {career && career.medals.length > 0 ? `${career.medals.length} held · none new` : "None yet"}
                </div>
              ) : (
                <div className="flex flex-col gap-0.5 mt-0.5">
                  {medals.slice(0, 4).map((medal) => (
                    <div key={medal.id} className="flex items-center gap-1.5 text-[10px] text-white/80">
                      <span className="w-1.5 h-1.5" style={{ background: RARITY_DOT[medal.rarity] }} />
                      <span className="truncate">{medal.name}</span>
                      <span className="ml-auto tabular-nums text-[var(--hazard)]">+{medal.xp}</span>
                    </div>
                  ))}
                  {medals.length > 4 && (
                    <div className="text-[9px] text-white/35">+{medals.length - 4} more</div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* -------- headline stats -------- */}
          <div className="grid grid-cols-4 gap-2 mb-2 text-center">
            {[
              { label: "ELIMINATIONS", value: stats.kills },
              { label: "DAMAGE", value: stats.damage },
              { label: "SURVIVAL", value: fmtTime(stats.durationSec) },
              { label: "PLACE", value: `#${stats.placement}`, sub: `of ${stats.totalTeams}` },
            ].map((s) => (
              <div key={s.label} className="bg-white/[0.04] py-2.5">
                <div className="font-display text-xl leading-tight">{s.value}</div>
                <div className="text-[9px] tracking-widest text-white/40 mt-0.5">{s.label}</div>
                {s.sub && <div className="text-[8px] tracking-widest text-white/25">{s.sub} TEAMS</div>}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-4 gap-2 mb-4 text-center">
            {[
              { label: "HEADSHOTS", value: stats.headshots },
              { label: "ACCURACY", value: `${stats.accuracy}%` },
              { label: "CONTRACTS", value: stats.contracts },
              { label: "REVIVES", value: stats.revives },
            ].map((s) => (
              <div key={s.label} className="bg-white/[0.02] py-2">
                <div className="font-display text-base text-white/85">{s.value}</div>
                <div className="text-[9px] tracking-widest text-white/35 mt-0.5">{s.label}</div>
              </div>
            ))}
          </div>

          {/* -------- XP breakdown -------- */}
          <div className="text-[10px] tracking-[0.25em] text-white/40 font-semibold mb-2">XP BREAKDOWN</div>
          <div className="flex flex-col gap-1 mb-3">
            {stats.xpBreakdown.map((x) => (
              <div key={x.label} className="flex justify-between text-xs">
                <span className="text-white/65 tracking-wider">{x.label}</span>
                <span className="text-[var(--hazard)] font-bold tabular-nums">+{x.xp}</span>
              </div>
            ))}
            <div className="h-px bg-white/15 my-1" />
            <div className="flex justify-between text-sm font-bold">
              <span>TOTAL</span>
              <span className="text-[var(--hazard)] tabular-nums">+{stats.totalXp} XP</span>
            </div>
          </div>

          {/* -------- level progress -------- */}
          <div className="bg-white/[0.03] px-3 py-2.5">
            <div className="flex items-center justify-between text-[11px] text-white/55 mb-1.5">
              <span className="flex items-center gap-1.5">
                <TrendingUp size={12} className="text-[var(--hazard)]" />
                LEVEL {levelBefore}
                {leveledUp && (
                  <>
                    <ChevronRight size={12} />
                    <span className="text-[var(--hazard)] font-bold">{levelAfter}</span>
                  </>
                )}
              </span>
              <span className="tabular-nums">
                {profile ? `${profile.xp} / ${profile.xpForLevel} XP` : "—"}
              </span>
            </div>
            <div className="h-2 bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[var(--hazard)] transition-all duration-[900ms] ease-out"
                style={{ width: `${barPct}%` }}
              />
            </div>
            {leveledUp ? (
              <div className="mt-2 flex items-center gap-2">
                <span className="text-[9px] tracking-[0.3em] px-2 py-1 bg-[var(--hazard)] text-black font-bold">
                  LEVEL UP
                </span>
                <span className="text-[10px] tracking-wider text-white/60">
                  {levelAfter - levelBefore > 1
                    ? `+${levelAfter - levelBefore} LEVELS`
                    : "NEW LEVEL REACHED"}
                </span>
              </div>
            ) : (
              <div className="mt-1.5 text-[9px] tracking-[0.2em] text-white/30">
                {profile ? `${Math.max(0, profile.xpForLevel - profile.xp)} XP TO NEXT LEVEL` : ""}
              </div>
            )}

            {unlocked.length > 0 && (
              <div className="mt-2.5 border-t border-white/10 pt-2">
                <div className="text-[9px] tracking-[0.25em] text-white/40 mb-1 flex items-center gap-1">
                  <Sparkles size={9} className="text-[var(--hazard)]" /> UNLOCKED IN THE ARMORY
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {unlocked.map((camo) => (
                    <span
                      key={camo.id}
                      className="flex items-center gap-1.5 px-2 py-1 bg-white/[0.05] text-[10px] tracking-wider text-white/80"
                    >
                      <span
                        className="w-2.5 h-2.5"
                        style={{
                          background: `linear-gradient(135deg, ${camo.primary}, ${camo.secondary} 60%, ${camo.accent})`,
                          border: "1px solid rgba(255,255,255,0.15)",
                        }}
                      />
                      {camo.name}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {unlock && (
          <div className="panel clip-corner px-4 py-3 mt-3">
            <div className="flex items-baseline justify-between">
              <span className="text-[9px] tracking-[0.3em] text-white/40">NEXT UNLOCK</span>
              <span className="text-[9px] tracking-[0.2em] text-white/30 uppercase">{unlock.kind}</span>
            </div>
            <div className="flex items-center justify-between gap-3 mt-0.5">
              <span className="font-display text-sm text-white/90 truncate">{unlock.title}</span>
              <span className="text-[10px] text-white/50 shrink-0">{unlock.detail}</span>
            </div>
            <div className="h-1 bg-white/10 mt-1.5 overflow-hidden">
              <div className="h-full bg-[var(--hazard)]" style={{ width: `${Math.round(unlock.fraction * 100)}%` }} />
            </div>
          </div>
        )}

        <div className="flex gap-3 mt-4">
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
