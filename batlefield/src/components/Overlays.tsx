"use client";

import { useEffect, useRef, useState } from "react";
import {
  DollarSign, Eye, Home, RotateCcw, Shield, Skull, Sparkles, Trash2, Trophy, X,
} from "lucide-react";
import {
  AttachSlot, Caliber, DeathInfo, HudSnapshot, InventorySnapshot, LoadoutSlot,
  MatchEndStats, ProfileData, RARITY_COLORS, SettingsData,
} from "@/engine/types";
import {
  ATTACHMENTS, ATTACH_SLOTS, BUYBACK_PRICE, BUY_CATALOG, CALIBER_LABELS, WEAPONS,
} from "@/engine/weapons";
import { WarzoneGame } from "@/engine/game";
import { fmtTime } from "@/engine/math";
import { WeaponIcon } from "./WeaponIcon";
import { sound } from "@/engine/audio";

// ==================== 1. FULL TACTICAL MAP ====================
export function MapOverlay({ gameRef, hud, onClose }: { gameRef: React.RefObject<WarzoneGame | null>; hud: HudSnapshot | null; onClose: () => void }) {
  const cvRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const draw = () => {
      const g = gameRef.current, cv = cvRef.current;
      if (!g || !cv) return;
      const ctx = cv.getContext("2d");
      if (ctx) g.drawMap(ctx, cv.width, cv.height, true);
    };
    draw();
    const id = setInterval(draw, 180);
    return () => clearInterval(id);
  }, [gameRef]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    gameRef.current?.pingFromMapNorm((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-sm anim-fade">
      <div className="tac-panel-strong tac-cut p-4 max-w-[95vw]">
        <div className="flex items-center justify-between mb-2.5">
          <div>
            <div className="font-display font-extrabold text-2xl tracking-[0.16em]">TACTICAL MAP // KASTOVIA</div>
            <div className="text-[10px] font-mono-tech text-slate-400">
              CLICK ANYWHERE TO PLACE / CLEAR WAYPOINT PING
              {hud && ` • ZONE ${hud.zonePhase} (${fmtTime(hud.zoneTime)}) • ${hud.aliveCount} ALIVE`}
            </div>
          </div>
          <button onClick={onClose} className="tac-btn p-2" aria-label="Close map"><X size={18} /></button>
        </div>
        <canvas
          ref={cvRef}
          width={720}
          height={720}
          onClick={handleClick}
          className="block w-[72vmin] h-[72vmin] max-w-[700px] max-h-[700px] border border-white/20 cursor-crosshair"
        />
        <div className="flex flex-wrap items-center gap-4 mt-2.5 text-[10px] font-mono-tech text-slate-300">
          <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 bg-yellow-400 inline-block" /> YOU / PING</span>
          <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block" /> SQUAD</span>
          <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full border-2 border-lime-300 inline-block" /> GAS</span>
          <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full border-2 border-white inline-block" /> NEXT SAFE</span>
          <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full border border-cyan-400 bg-cyan-950 inline-block" /> BUY $</span>
          <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 bg-amber-500 inline-block" /> DROP</span>
          <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 bg-rose-500 inline-block" /> BOUNTY / SHOT</span>
          <span className="ml-auto text-slate-400">[M / ESC] CLOSE</span>
        </div>
      </div>
    </div>
  );
}

// ==================== 2. INVENTORY / BACKPACK ====================
export function InventoryModal({
  inv, onAction, onClose,
}: {
  inv: InventorySnapshot;
  onAction: (a: { type: string; slot?: number; attachSlot?: AttachSlot; idx?: number; id?: number; kind?: string }) => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/72 backdrop-blur-sm anim-fade">
      <div className="tac-panel-strong tac-cut w-[920px] max-w-[95vw] max-h-[86vh] p-5 flex flex-col gap-4 overflow-y-auto">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div>
            <div className="font-display font-extrabold text-2xl tracking-[0.16em]">TACTICAL BACKPACK</div>
            <div className="text-[11px] font-mono-tech text-emerald-400">CASH ${inv.cash.toLocaleString()}</div>
          </div>
          <button onClick={onClose} className="tac-btn p-2"><X size={17} /></button>
        </div>

        <div className="grid grid-cols-12 gap-4">
          {/* Nearby ground loot */}
          <div className="col-span-3 flex flex-col gap-1.5">
            <div className="text-[10px] tracking-[0.22em] text-slate-400 font-semibold">NEARBY GROUND ({inv.nearby.length})</div>
            <div className="flex flex-col gap-1 max-h-[340px] overflow-y-auto">
              {inv.nearby.length === 0 ? (
                <div className="text-xs text-slate-500 py-6 text-center border border-dashed border-white/10">No loot within reach</div>
              ) : inv.nearby.map((n) => (
                <button
                  key={n.id}
                  onClick={() => onAction({ type: "pickup", id: n.id })}
                  className="tac-btn p-2 text-left border-l-2"
                  style={{ borderLeftColor: n.color }}
                >
                  <div className="text-xs font-bold truncate" style={{ color: n.color }}>{n.label}</div>
                  <div className="text-[9px] font-mono-tech text-slate-400">{n.sub}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Equipped Weapons & Attachment Slots */}
          <div className="col-span-6 flex flex-col gap-2.5">
            <div className="text-[10px] tracking-[0.22em] text-slate-400 font-semibold">EQUIPPED WEAPONS (CLICK ATTACHMENT TO DETACH)</div>
            {inv.weapons.map((w, i) => (
              <div
                key={i}
                className={`tac-panel p-3 border-l-[3px] ${inv.activeSlot === i ? "!border-amber-400" : ""}`}
                style={{ borderLeftColor: w ? RARITY_COLORS[w.rarity] : "#334155" }}
              >
                {w ? (
                  <>
                    <div className="flex items-center justify-between">
                      <button onClick={() => onAction({ type: "selectSlot", slot: i })} className="text-left cursor-pointer">
                        <div className="text-[9px] font-mono-tech" style={{ color: RARITY_COLORS[w.rarity] }}>
                          SLOT {i + 1} • {w.rarity.toUpperCase()} {inv.activeSlot === i ? "• IN HAND" : ""}
                        </div>
                        <div className="font-display font-bold text-xl leading-tight">{WEAPONS[w.defId]?.name}</div>
                      </button>
                      <div className="flex items-center gap-2">
                        <WeaponIcon id={w.defId} className="w-20 h-7 text-slate-200" />
                        <button onClick={() => onAction({ type: "dropWeapon", slot: i })} className="tac-btn p-1.5 text-rose-400" title="Drop weapon">
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-5 gap-1 mt-2">
                      {ATTACH_SLOTS.map((s) => {
                        const aid = w.attachments[s.id];
                        return (
                          <button
                            key={s.id}
                            disabled={!aid}
                            onClick={() => onAction({ type: "detach", slot: i, attachSlot: s.id })}
                            className={`px-1.5 py-1 text-left border text-[9px] font-mono-tech ${aid ? "border-amber-400/50 bg-amber-500/10 text-amber-200 cursor-pointer hover:bg-rose-500/20" : "border-white/10 text-slate-500"}`}
                          >
                            <div className="text-[8px] opacity-60">{s.label.slice(0, 5)}</div>
                            <div className="truncate">{aid ? ATTACHMENTS[aid]?.short : "—"}</div>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-slate-500 py-3">SLOT {i + 1} — EMPTY</div>
                )}
              </div>
            ))}
          </div>

          {/* Consumables, Ammo & Loose Attachments */}
          <div className="col-span-3 flex flex-col gap-3">
            <div>
              <div className="text-[10px] tracking-[0.22em] text-slate-400 font-semibold mb-1.5">SUPPLIES (CLICK TO USE)</div>
              <div className="grid grid-cols-2 gap-1.5 text-xs font-mono-tech">
                <button onClick={() => { onAction({ type: "use", kind: "plate" }); onClose(); }} className="tac-btn p-2 text-left">
                  <div className="text-sky-300 font-bold">{inv.plates}/8</div><div className="text-[9px] text-slate-400">PLATES [4]</div>
                </button>
                <button onClick={() => { onAction({ type: "use", kind: "bandage" }); onClose(); }} className="tac-btn p-2 text-left">
                  <div className="text-emerald-300 font-bold">{inv.bandages}/6</div><div className="text-[9px] text-slate-400">STIMS [5]</div>
                </button>
                <button onClick={() => { onAction({ type: "use", kind: "medkit" }); onClose(); }} className="tac-btn p-2 text-left">
                  <div className="text-emerald-400 font-bold">{inv.medkits}/3</div><div className="text-[9px] text-slate-400">MEDKIT [6]</div>
                </button>
                <div className="tac-panel p-2">
                  <div className="text-amber-300 font-bold">{inv.frags}F / {inv.smokes}S</div><div className="text-[9px] text-slate-400">NADES</div>
                </div>
              </div>
            </div>

            <div>
              <div className="text-[10px] tracking-[0.22em] text-slate-400 font-semibold mb-1.5">STOWED MODS ({inv.backpackAttachments.length}/6)</div>
              <div className="flex flex-col gap-1">
                {inv.backpackAttachments.length === 0 ? (
                  <div className="text-[11px] text-slate-500">Empty</div>
                ) : inv.backpackAttachments.map((aid, idx) => (
                  <button key={idx} onClick={() => onAction({ type: "attach", idx })} className="tac-btn px-2 py-1.5 text-left text-[11px] flex justify-between">
                    <span className="text-purple-300 font-semibold">{ATTACHMENTS[aid]?.short}</span>
                    <span className="text-[9px] text-slate-400">EQUIP →</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[10px] tracking-[0.22em] text-slate-400 font-semibold mb-1.5">AMMO RESERVE</div>
              <div className="grid grid-cols-3 gap-1 text-[10px] font-mono-tech">
                {(Object.keys(inv.reserve) as Caliber[]).map((c) => (
                  <div key={c} className="bg-white/5 px-2 py-1">
                    <div className="text-slate-400 text-[8px]">{CALIBER_LABELS[c]}</div>
                    <div className="font-bold">{inv.reserve[c]}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ==================== 3. BUY STATION ====================
export function BuyStationModal({
  hud, onBuy, onBuyBack, onClose,
}: {
  hud: HudSnapshot;
  onBuy: (id: string) => void;
  onBuyBack: (botId: string) => void;
  onClose: () => void;
}) {
  const deadMates = hud.teammates.filter((t) => !t.alive);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/72 backdrop-blur-sm anim-fade">
      <div className="tac-panel-strong tac-cut w-[560px] max-w-[94vw] p-5">
        <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-3">
          <div>
            <div className="font-display font-extrabold text-2xl tracking-[0.16em] text-cyan-300">BUY STATION</div>
            <div className="font-mono-tech text-sm text-emerald-400 font-bold flex items-center gap-1">
              <DollarSign size={14} />{hud.cash.toLocaleString()} AVAILABLE
            </div>
          </div>
          <button onClick={onClose} className="tac-btn p-2"><X size={17} /></button>
        </div>

        {deadMates.length > 0 && (
          <div className="mb-3">
            <div className="text-[10px] tracking-[0.22em] text-rose-400 font-semibold mb-1.5">REDEPLOY SQUADMATE</div>
            <div className="flex flex-col gap-1.5">
              {deadMates.map((m) => (
                <button
                  key={m.id}
                  disabled={hud.cash < BUYBACK_PRICE}
                  onClick={() => onBuyBack(m.id)}
                  className="tac-btn px-3 py-2 flex items-center justify-between disabled:opacity-40"
                >
                  <span className="font-semibold text-sm">{m.name} <span className="text-[10px] text-slate-400">[BOT]</span></span>
                  <span className="font-mono-tech text-emerald-400 font-bold">${BUYBACK_PRICE.toLocaleString()}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          {BUY_CATALOG.map((it) => {
            const can = hud.cash >= it.price;
            return (
              <button
                key={it.id}
                disabled={!can}
                onClick={() => onBuy(it.id)}
                className="tac-btn px-3.5 py-2.5 flex items-center justify-between text-left disabled:opacity-40"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-mono-tech px-1.5 py-0.5 bg-cyan-500/20 text-cyan-300">{it.tag}</span>
                    <span className="font-display font-bold text-lg tracking-wider">{it.name}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">{it.desc}</div>
                </div>
                <span className={`font-mono-tech font-bold text-sm ${can ? "text-emerald-400" : "text-rose-400"}`}>
                  ${it.price.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ==================== 4. LOADOUT DROP PICKER ====================
export function LoadoutPickModal({ loadouts, onPick, onClose }: { loadouts: LoadoutSlot[]; onPick: (i: number) => void; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-sm anim-fade">
      <div className="tac-panel-strong tac-cut w-[540px] max-w-[94vw] p-5">
        <div className="flex items-center justify-between mb-3">
          <div className="font-display font-extrabold text-2xl tracking-[0.16em] text-rose-400">SELECT LOADOUT</div>
          <button onClick={onClose} className="tac-btn p-2"><X size={17} /></button>
        </div>
        <div className="flex flex-col gap-2.5">
          {loadouts.map((lo, i) => (
            <button key={lo.id} onClick={() => onPick(i)} className="tac-btn p-3.5 flex items-center justify-between text-left">
              <div>
                <div className="font-display font-extrabold text-xl">{lo.name}</div>
                <div className="text-xs font-mono-tech text-slate-300">
                  {WEAPONS[lo.primary.defId]?.name} + {WEAPONS[lo.secondary.defId]?.name}
                </div>
              </div>
              <WeaponIcon id={lo.primary.defId} className="w-24 h-9 text-rose-300" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ==================== 5. DEATH SCREEN ====================
export function DeathScreen({
  info, onSpectate, onRedeploy, onLobby,
}: {
  info: DeathInfo; onSpectate: () => void; onRedeploy: () => void; onLobby: () => void;
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-gradient-to-b from-rose-950/55 via-black/70 to-black/85 anim-fade">
      <div className="w-[480px] max-w-[92vw] text-center">
        <Skull size={42} className="mx-auto text-rose-500 mb-2" />
        <div className="font-display font-extrabold text-6xl tracking-[0.1em] text-white">ELIMINATED</div>
        <div className="text-xs font-mono-tech tracking-[0.25em] text-rose-400 mt-1">
          {info.squadStillAlive ? "YOUR SQUAD IS STILL FIGHTING" : `PLACEMENT #${info.placement} OF ${info.totalTeams}`}
        </div>

        <div className="tac-panel-strong tac-cut p-5 mt-5 text-left">
          <div className="text-[10px] font-mono-tech tracking-widest text-slate-400">ELIMINATED BY</div>
          <div className="flex items-center justify-between mt-1">
            <div className="font-display font-extrabold text-3xl">
              {info.killer}{" "}
              <span className="text-xs font-mono-tech px-1.5 py-0.5 bg-white/10 text-cyan-300">
                {info.killerIsBot ? "AI BOT" : "PLAYER / ENV"}
              </span>
            </div>
            {info.headshot && <span className="text-[10px] font-mono-tech px-2 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-400">HEADSHOT</span>}
          </div>
          <div className="text-xs font-mono-tech text-slate-300 mt-1">
            {info.weapon}{info.distance > 0 ? ` • ${info.distance}m` : ""}
          </div>
          <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-white/10 text-center font-mono-tech">
            <div><div className="text-xl font-bold">{info.kills}</div><div className="text-[9px] text-slate-400">ELIMS</div></div>
            <div><div className="text-xl font-bold">{info.damage}</div><div className="text-[9px] text-slate-400">DAMAGE</div></div>
            <div><div className="text-xl font-bold">#{info.placement}</div><div className="text-[9px] text-slate-400">RANK</div></div>
          </div>
        </div>

        <div className="flex gap-2.5 mt-4">
          {info.canSpectate && (
            <button onClick={onSpectate} className="tac-btn tac-cut-sm flex-1 py-3 text-sm font-bold tracking-wider flex items-center justify-center gap-2">
              <Eye size={16} /> SPECTATE
            </button>
          )}
          <button onClick={onRedeploy} className="tac-btn-primary tac-cut-sm flex-1 py-3 text-base flex items-center justify-center gap-2">
            <RotateCcw size={16} /> PLAY AGAIN
          </button>
          <button onClick={onLobby} className="tac-btn tac-cut-sm px-4 py-3 text-sm font-bold flex items-center justify-center">
            <Home size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ==================== 6. VICTORY / DEFEAT END SCREEN ====================
export function EndScreen({
  stats, profile, onRedeploy, onLobby,
}: {
  stats: MatchEndStats; profile: ProfileData; onRedeploy: () => void; onLobby: () => void;
}) {
  const xpPct = Math.min(100, Math.round((profile.xp / profile.xpForLevel) * 100));
  return (
    <div className={`fixed inset-0 z-40 flex items-center justify-center anim-fade ${stats.won ? "bg-gradient-to-b from-amber-950/60 via-black/75 to-black/90" : "bg-black/80"}`}>
      <div className="w-[540px] max-w-[94vw]">
        <div className="text-center mb-5">
          {stats.won ? (
            <>
              <Trophy size={48} className="mx-auto text-amber-400 mb-2 drop-shadow-[0_0_24px_rgba(251,191,36,0.7)]" />
              <div className="font-display font-extrabold text-6xl tracking-[0.08em] text-amber-300">WARZONE VICTORY</div>
              <div className="text-xs font-mono-tech tracking-[0.3em] text-slate-200 mt-1">#1 OF {stats.totalTeams} • KASTOVIA SECURED</div>
            </>
          ) : (
            <>
              <Shield size={40} className="mx-auto text-slate-400 mb-2" />
              <div className="font-display font-extrabold text-5xl tracking-[0.1em]">MATCH COMPLETE</div>
              <div className="text-xs font-mono-tech tracking-[0.3em] text-rose-400 mt-1">PLACEMENT #{stats.placement} OF {stats.totalTeams}</div>
            </>
          )}
        </div>

        <div className="tac-panel-strong tac-cut p-5">
          <div className="grid grid-cols-5 gap-2 text-center font-mono-tech mb-4">
            {[
              ["ELIMS", stats.kills],
              ["HS", stats.headshots],
              ["DMG", stats.damage],
              ["CONTRACTS", stats.contracts],
              ["TIME", fmtTime(stats.durationSec)],
            ].map(([l, v]) => (
              <div key={String(l)} className="bg-white/5 py-2.5">
                <div className="text-lg font-bold">{v}</div>
                <div className="text-[8px] text-slate-400 tracking-widest">{l}</div>
              </div>
            ))}
          </div>

          <div className="text-[10px] tracking-[0.25em] text-slate-400 font-semibold mb-2">XP PROGRESSION</div>
          <div className="flex flex-col gap-1 text-xs font-mono-tech">
            {stats.xpBreakdown.map((x) => (
              <div key={x.label} className="flex justify-between">
                <span className="text-slate-300">{x.label}</span>
                <span className="text-amber-300">+{x.xp}</span>
              </div>
            ))}
            <div className="border-t border-white/15 pt-1.5 mt-1 flex justify-between text-sm font-bold">
              <span>TOTAL EARNED</span>
              <span className="text-amber-400">+{stats.totalXp} XP</span>
            </div>
          </div>

          <div className="mt-4">
            <div className="flex justify-between text-[11px] font-mono-tech text-slate-300 mb-1">
              <span>LEVEL {profile.level} {stats.newLevel > stats.prevLevel ? "▲ LEVEL UP!" : ""}</span>
              <span>{profile.xp} / {profile.xpForLevel} XP</span>
            </div>
            <div className="h-2 bg-white/10 overflow-hidden">
              <div className="h-full bg-gradient-to-r from-amber-500 to-yellow-300 transition-all duration-700" style={{ width: `${xpPct}%` }} />
            </div>
            {stats.unlockedCamo && (
              <div className="mt-2 text-xs text-amber-300 flex items-center gap-1.5 font-semibold">
                <Sparkles size={14} /> UNLOCKED CAMO: {stats.unlockedCamo}
              </div>
            )}
          </div>
        </div>

        <div className="flex gap-3 mt-4">
          <button onClick={onRedeploy} className="tac-btn-primary tac-cut-sm flex-1 py-3.5 text-lg flex items-center justify-center gap-2">
            <RotateCcw size={17} /> REDEPLOY
          </button>
          <button onClick={onLobby} className="tac-btn tac-cut-sm flex-1 py-3.5 text-sm font-bold tracking-widest flex items-center justify-center gap-2">
            <Home size={16} /> RETURN TO LOBBY
          </button>
        </div>
      </div>
    </div>
  );
}

// ==================== 7. SETTINGS MODAL ====================
export function SettingsModal({ settings, onChange, onClose }: { settings: SettingsData; onChange: (s: SettingsData) => void; onClose: () => void }) {
  const [tab, setTab] = useState<"controls" | "video" | "audio" | "keys">("controls");
  const set = <K extends keyof SettingsData>(k: K, v: SettingsData[K]) => onChange({ ...settings, [k]: v });

  const slider = (label: string, val: number, min: number, max: number, step: number, fmt: string, onV: (n: number) => void) => (
    <div>
      <div className="flex justify-between text-xs mb-1.5">
        <span className="text-slate-300 tracking-wider">{label}</span>
        <span className="font-mono-tech text-amber-300 font-bold">{fmt}</span>
      </div>
      <input type="range" className="tac-range" min={min} max={max} step={step} value={val} onChange={(e) => onV(parseFloat(e.target.value))} />
    </div>
  );

  const toggle = (label: string, val: boolean, onV: (b: boolean) => void) => (
    <div className="flex items-center justify-between text-xs text-slate-300 tracking-wider">
      <span>{label}</span>
      <button onClick={() => { sound.uiClick(); onV(!val); }} className={`w-11 h-6 relative transition cursor-pointer ${val ? "bg-amber-400" : "bg-white/15"}`}>
        <span className={`absolute top-0.5 w-5 h-5 bg-slate-950 transition-all ${val ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 backdrop-blur-sm anim-fade">
      <div className="tac-panel-strong tac-cut w-[500px] max-w-[94vw] p-5">
        <div className="flex items-center justify-between mb-3">
          <div className="font-display font-extrabold text-2xl tracking-[0.16em]">SETTINGS</div>
          <button onClick={onClose} className="tac-btn p-2"><X size={17} /></button>
        </div>
        <div className="grid grid-cols-4 gap-1.5 mb-4">
          {(["controls", "video", "audio", "keys"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`tac-btn py-1.5 text-[11px] font-semibold uppercase tracking-wider ${tab === t ? "active" : ""}`}>
              {t}
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-4 min-h-[240px]">
          {tab === "controls" && (
            <>
              {slider("MOUSE SENSITIVITY", settings.sensitivity, 0.2, 2.5, 0.05, settings.sensitivity.toFixed(2), (v) => set("sensitivity", v))}
              {slider("ADS SENSITIVITY MULT", settings.adsSensitivity, 0.25, 1.2, 0.05, `${settings.adsSensitivity.toFixed(2)}×`, (v) => set("adsSensitivity", v))}
              {toggle("INVERT Y-AXIS", settings.invertY, (v) => set("invertY", v))}
              {toggle("ROTATING MINIMAP", settings.minimapRotate, (v) => set("minimapRotate", v))}
            </>
          )}
          {tab === "video" && (
            <>
              {slider("FIELD OF VIEW (FOV)", settings.fov, 65, 110, 1, `${settings.fov}°`, (v) => set("fov", v))}
              <div>
                <div className="text-xs text-slate-300 tracking-wider mb-1.5">GRAPHICS QUALITY</div>
                <div className="grid grid-cols-3 gap-2">
                  {(["low", "medium", "high"] as const).map((q) => (
                    <button key={q} onClick={() => set("quality", q)} className={`tac-btn py-2 text-xs uppercase font-bold ${settings.quality === q ? "active" : ""}`}>
                      {q}
                    </button>
                  ))}
                </div>
              </div>
              {toggle("DYNAMIC SUN SHADOWS", settings.shadows, (v) => set("shadows", v))}
              {toggle("SHOW FPS COUNTER", settings.showFps, (v) => set("showFps", v))}
            </>
          )}
          {tab === "audio" && (
            <>
              {slider("MASTER VOLUME", settings.volumeMaster, 0, 1, 0.05, `${Math.round(settings.volumeMaster * 100)}%`, (v) => set("volumeMaster", v))}
              {slider("COMBAT SFX", settings.volumeSfx, 0, 1, 0.05, `${Math.round(settings.volumeSfx * 100)}%`, (v) => set("volumeSfx", v))}
              {slider("AMBIENT / WEATHER", settings.volumeAmbient, 0, 1, 0.05, `${Math.round(settings.volumeAmbient * 100)}%`, (v) => set("volumeAmbient", v))}
              {slider("MUSIC / TENSION", settings.volumeMusic, 0, 1, 0.05, `${Math.round(settings.volumeMusic * 100)}%`, (v) => set("volumeMusic", v))}
            </>
          )}
          {tab === "keys" && (
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs font-mono-tech">
              {[
                ["WASD", "Move / Drive"], ["MOUSE / ARROWS", "Aim / Look"],
                ["LMB / RMB", "Fire / ADS"], ["R", "Reload"],
                ["1 / 2 / 3 / WHEEL", "Switch Weapon"], ["SHIFT", "Sprint / Boost"],
                ["C / CTRL", "Crouch / Slide / Cut Chute"], ["SPACE", "Jump / Mantle / Chute"],
                ["E", "Loot / Crate / Buy / Contract"], ["F", "Vehicle / Revive / Self-Rev"],
                ["4 / 5 / 6", "Plate / Stim / Medkit"], ["G / Q", "Frag / Smoke"],
                ["7", "Use Killstreak"], ["V", "Melee / Vehicle Cam"],
                ["Z / MMB", "Ping Waypoint"], ["J", "Inspect Weapon"],
                ["TAB", "Backpack / Mods"], ["M", "Tactical Map"],
              ].map(([k, d]) => (
                <div key={k} className="flex justify-between border-b border-white/5 py-1">
                  <span className="text-amber-300">{k}</span>
                  <span className="text-slate-300">{d}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="text-[10px] text-slate-400 border-t border-white/10 pt-3 mt-4">
          Settings &amp; loadouts auto-save to your PostgreSQL operator profile and local browser storage.
        </div>
      </div>
    </div>
  );
}
