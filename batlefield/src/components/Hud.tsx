"use client";

import { useEffect, useRef, useState } from "react";
import {
  Users, Skull, Shield, Plus, Crosshair, Map as MapIcon, Zap, Bot, ShieldHalf, LogOut,
  ChevronLeft, ChevronRight, Backpack, Wifi,
} from "lucide-react";
import { HudState, KillEntry, ContractState, SquadMode, RARITY_COLORS, CalloutLine } from "@/game/types";
import { Game } from "@/game/game";
import { fmtTime } from "@/game/utils";
import { formatContractTime } from "@/game/contracts";
import { formatCash } from "@/lib/economy";
import { InsertionHud } from "./InsertionHud";
import type { HudPalette } from "@/lib/accessibility";
import { bindingHint, type Keybinds } from "@/lib/keybinds";
import { OpticOverlay } from "./OpticOverlay";
import { moveModeLabel, staminaArc } from "@/game/locomotion";
import WorldMarkers from "./WorldMarkers";
import PingWheel from "./PingWheel";

/** Player-facing presentation options that are not engine state (task 3.5). */
export interface HudAccessibility {
  palette: HudPalette;
  /** Show the engine's callouts as a text strip. */
  subtitles: boolean;
  /** Live key map, so every on-screen hint matches the player's bindings. */
  binds: Keybinds;
}

interface Props {
  hud: HudState;
  killfeed: KillEntry[];
  announce: { title: string; sub?: string; tone: string; key: number } | null;
  flashes: { id: number; angle: number; amount: number }[];
  hitmark: { key: number; headshot: boolean; kill: boolean } | null;
  killConfirm: { victim: string; headshot: boolean; key: number } | null;
  contracts: ContractState[];
  gameRef: React.RefObject<Game | null>;
  mode: SquadMode;
  callsign?: string;
  accessibility: HudAccessibility;
}

const CARDINALS: { deg: number; label: string }[] = [
  { deg: 0, label: "N" }, { deg: 45, label: "NE" }, { deg: 90, label: "E" },
  { deg: 135, label: "SE" }, { deg: 180, label: "S" }, { deg: 225, label: "SW" },
  { deg: 270, label: "W" }, { deg: 315, label: "NW" },
];

/**
 * Contract progress in the right unit: `m:ss / m:ss` for timed contracts,
 * `units / target` for count-based ones.
 */
function contractProgressLabel(c: ContractState): string {
  // Chain contracts report the stage in the label, so "2/2" is never ambiguous
  // about which of the three scavenger beats it belongs to.
  const stage = c.stages && c.stages > 1 ? ` · ${c.stage ?? 1}/${c.stages}` : "";
  if (c.unit === "time") {
    return `${formatContractTime(c.progress)} / ${formatContractTime(c.target)}${stage}`;
  }
  return `${Math.round(c.progress)}/${c.target}${stage}`;
}

/**
 * Spectator bar: who is being watched, their vitals and kit, and the controls.
 *
 * Reads everything from `hud.spectate` (a live engine projection) so the bar can
 * never show a stale name after a target swap.
 */
function SpectatorBar(props: {
  spectate: NonNullable<HudState["spectate"]>;
  aliveCount: number;
  onPrev: () => void;
  onNext: () => void;
  onLeave: () => void;
}) {
  const { spectate, aliveCount, onPrev, onNext, onLeave } = props;
  const hpPct = Math.max(0, Math.min(100, (spectate.hp / Math.max(1, spectate.maxHp)) * 100));
  return (
    <div className="panel clip-corner px-4 py-3 mt-2 pointer-events-auto w-[400px]">
      <div className="flex items-center justify-between">
        <div className="text-[9px] tracking-[0.3em] text-white/45">SPECTATING</div>
        <div className="text-[9px] tracking-[0.25em] text-white/35">
          {spectate.index} / {spectate.total} · {aliveCount} ALIVE · {spectate.teamsAlive} TEAMS
        </div>
      </div>
      <div className="flex items-baseline gap-2">
        <div className="font-display text-xl tracking-wider text-white/95 truncate">{spectate.name}</div>
        {spectate.downed && (
          <span className="text-[8px] tracking-widest px-1.5 py-0.5 bg-[var(--danger)] text-black font-bold">DOWN</span>
        )}
        <span
          className="ml-auto text-[10px] tracking-wider shrink-0"
          style={{ color: RARITY_COLORS[spectate.weaponRarity] }}
        >
          {spectate.weaponName}
        </span>
      </div>

      <div className="flex items-center gap-2 mt-2">
        <Shield size={12} className={spectate.armor > 0 ? "text-[#6fa8ff]" : "text-white/25"} />
        <div className="flex-1 h-1.5 bg-white/10 overflow-hidden">
          <div
            className={hpPct > 50 ? "h-full bg-[var(--good)]" : hpPct > 25 ? "h-full bg-[var(--hazard)]" : "h-full bg-[var(--danger)]"}
            style={{ width: `${hpPct}%` }}
          />
        </div>
        <span className="text-[10px] text-white/70 tabular-nums w-14 text-right">
          {spectate.hp} HP
        </span>
        <span className="flex items-center gap-1 text-[10px] text-white/55 tabular-nums">
          <ShieldHalf size={10} /> {spectate.armor}
        </span>
        <span className="flex items-center gap-1 text-[10px] text-white/55 tabular-nums">
          <Skull size={10} className="text-red-400" /> {spectate.kills}
        </span>
      </div>

      <div className="flex items-center justify-center gap-1.5 mt-2.5">
        <button
          onClick={onPrev}
          className="btn-ghost px-2 py-1 text-[10px] tracking-wider font-semibold flex items-center gap-0.5"
          aria-label="Spectate previous squadmate"
        >
          <ChevronLeft size={11} /> PREV
        </button>
        <button
          onClick={onNext}
          className="btn-ghost px-2 py-1 text-[10px] tracking-wider font-semibold flex items-center gap-0.5"
          aria-label="Spectate next squadmate"
        >
          NEXT <ChevronRight size={11} />
        </button>
        <button
          onClick={onLeave}
          className="btn-ghost px-2.5 py-1 text-[10px] tracking-wider font-semibold text-red-400 hover:text-red-300 flex items-center gap-1"
          aria-label="Leave the match"
        >
          <LogOut size={11} /> LEAVE MATCH
        </button>
      </div>
      <div className="text-[9px] tracking-[0.2em] text-white/30 mt-1.5 text-center">
        Q / E OR ← / → TO CYCLE · ESC FOR MENU
      </div>
    </div>
  );
}

/** Colour for a subtitle line: warnings read as danger, the rest as info. */
function calloutTone(kind: CalloutLine["kind"]): string {
  switch (kind) {
    case "zone-closing":
    case "down":
    case "explosion":
      return "text-[var(--danger)] font-bold";
    case "supply":
      return "text-[var(--good)] font-bold";
    case "thunder":
      return "text-[var(--info)]";
    default:
      return "text-[var(--hazard)] font-bold";
  }
}

function wrapDeg(d: number) {
  let x = d % 360;
  if (x > 180) x -= 360;
  if (x < -180) x += 360;
  return x;
}

export default function Hud(props: Props) {
  const { hud, killfeed, announce, flashes, hitmark, killConfirm, contracts, gameRef, callsign, accessibility } = props;
  const { palette, subtitles, binds } = accessibility;
  /**
   * The whole HUD is themed through four CSS custom properties, so a
   * colour-blind preset repaints panels, bars, contract rows and warnings by
   * overriding them here instead of touching every className.
   */
  const paletteVars = {
    "--danger": palette.danger,
    "--good": palette.good,
    "--hazard": palette.hazard,
    "--info": palette.info,
  } as React.CSSProperties;
  const mapRef = useRef<HTMLCanvasElement>(null);

  // Phase 5H: the marker layer needs the viewport in CSS pixels, and it must
  // follow a resize — tracked with one listener, not re-measured per render.
  const [viewport, setViewport] = useState(() =>
    typeof window === "undefined" ? { width: 1280, height: 720 } : { width: window.innerWidth, height: window.innerHeight },
  );
  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      const g = gameRef.current;
      const cv = mapRef.current;
      if (!g || !cv) return;
      const ctx = cv.getContext("2d");
      if (ctx) g.drawMap(ctx, cv.width, cv.height, false);
    }, 250);
    return () => clearInterval(id);
  }, [gameRef]);

  const heading = ((-(hud.compass * 180) / Math.PI) % 360 + 360) % 360;
  const toneColor = announce?.tone === "warn" ? "text-[var(--danger)]" : announce?.tone === "good" ? "text-[var(--good)]" : "text-[var(--info)]";
  const lowHp = hud.hp <= 30 && !hud.downed;
  // Phase 5B: the stamina arc is the only movement read-out, and it hides itself
  // when the bar is full and the player is not in the second gear.
  const stamina = staminaArc({ amount: hud.stamina, engaged: hud.tacSprint });
  const modeLabel = hud.sliding ? "SLIDE" : moveModeLabel(hud.moveMode as Parameters<typeof moveModeLabel>[0]);
  const ARC_R = 26;
  const ARC_LEN = 2 * Math.PI * ARC_R;

  return (
    <div className="absolute inset-0 z-20 pointer-events-none" style={paletteVars}>
      {lowHp && <div className="lowhp" />}
      {hud.downed && <div className="downed-overlay" />}
      {/* Phase 5H: pooled squad markers and the ping wheel. Markers are hidden
          while the wheel is up so the two never fight for the same pixels. */}
      <WorldMarkers
        markers={hud.markers}
        width={viewport.width}
        height={viewport.height}
        hidden={hud.pingWheel}
      />
      <PingWheel
        open={hud.pingWheel}
        selected={hud.pingKind}
        cooldown={0}
        onPick={(kind) => gameRef.current?.placePing(kind)}
        onClose={() => gameRef.current?.closePingWheel()}
      />
      {/* Phase 5A: the real sight picture replaces the two-line "scope". It
          draws only while aiming, and the crosshair below yields to it. */}
      <OpticOverlay
        optic={hud.optic}
        palette={palette}
        breath={hud.breath}
        holdingBreath={hud.holdingBreath}
        sprintLock={hud.sprintLock}
      />

      {/* Phase 5D: the insertion strip, prompt and cabin frame. */}
      {hud.insertion && (
        <InsertionHud
          insertion={hud.insertion}
          dropPoint={hud.dropPoint}
          jumpHint={bindingHint(binds, "jump")}
          skipHint={bindingHint(binds, "skipCinematic")}
          palette={palette}
          inDrop={hud.phase === "drop"}
        />
      )}

      {/* ============ TOP LEFT: minimap + zone ============ */}
      <div className="absolute left-4 top-4">
        <div className="panel clip-corner p-1.5">
          <canvas ref={mapRef} width={176} height={176} className="block" />
        </div>
        <div className="panel clip-corner mt-2 px-3 py-2 text-xs">
          <div className="flex items-center justify-between gap-4">
            <span className="text-white/50 tracking-widest text-[10px]">ZONE {hud.zonePhase}</span>
            <span className={hud.zoneState === "shrinking" ? "text-[var(--danger)] font-bold pulse-warn" : "text-white/90 font-semibold"}>
              {hud.zoneState === "shrinking" ? "COLLAPSING" : "NEXT"} {fmtTime(hud.zoneTime)}
            </span>
          </div>
          {!hud.inZone && (
            <div className="text-[var(--danger)] font-bold text-[11px] mt-1 pulse-warn">
              OUTSIDE ZONE — {Math.abs(hud.zoneDist)}m
            </div>
          )}
        </div>
        {/* Final circle (task 5F): "X LEFT" is shouted, not whispered. */}
        {hud.finalCircle && hud.aliveCount > 0 && (
          <div className="mt-2 text-center final-left">
            <span className="font-display text-2xl tracking-[0.22em] text-[var(--danger)] text-stroke">
              {hud.aliveCount} LEFT
            </span>
          </div>
        )}
        <div className="panel clip-corner mt-2 px-3 py-2 flex items-center gap-4 text-xs">
          <span className="flex items-center gap-1.5">
            <Users size={13} className="text-[var(--info)]" />
            <b className="text-base">{hud.aliveCount}</b>
          </span>
          <span className="flex items-center gap-1.5">
            <Skull size={13} className="text-red-400" />
            <b className="text-base">{hud.kills}</b>
          </span>
          <span className="text-white/40 text-[10px] tracking-wider">{hud.teamCount} TEAMS</span>
        </div>
        {/* Gas mask (task 5F): only shown once the player owns one. */}
        {hud.mask.visible && (
          <div className="panel clip-corner mt-2 px-3 py-1.5 w-[168px]">
            <div className="flex items-center justify-between text-[9px] tracking-[0.2em]">
              <span className={hud.mask.active ? "text-[var(--info)]" : "text-white/45"}>
                {hud.mask.active ? "MASK SEALED" : "GAS MASK"}
              </span>
              <span className="tabular-nums text-white/55">{Math.round(hud.mask.fraction * 100)}%</span>
            </div>
            <div className="h-[3px] bg-white/10 mt-1">
              <div
                className="h-full transition-[width] duration-200"
                style={{
                  width: `${Math.round(hud.mask.fraction * 100)}%`,
                  background:
                    hud.mask.tone === "ok" ? "var(--info)" : hud.mask.tone === "low" ? "var(--hazard)" : "var(--danger)",
                }}
              />
            </div>
          </div>
        )}
        {hud.net && (
          <div className="panel clip-corner mt-2 px-3 py-1.5 flex items-center gap-2 text-[10px] tracking-wider">
            <Wifi
              size={11}
              className={
                hud.net.pingMs < 90 ? "text-[var(--good)]"
                  : hud.net.pingMs < 180 ? "text-[var(--hazard)]"
                    : "text-[var(--danger)]"
              }
            />
            <span className="text-white/75 tabular-nums">{hud.net.pingMs} MS</span>
            <span className="text-white/25">·</span>
            <span className="text-white/60">
              {hud.net.humans} HUMAN{hud.net.humans === 1 ? "" : "S"}
            </span>
            <span className="text-white/25">·</span>
            <span className="text-[var(--info)]">LIVE</span>
          </div>
        )}
      </div>

      {/* ============ TOP CENTER: compass ============ */}
      <div className="absolute left-1/2 top-3 -translate-x-1/2 w-[420px]">
        <div className="compass-strip relative h-7 overflow-hidden">
          <div className="absolute inset-x-0 top-0 h-full bg-black/35 backdrop-blur-sm" style={{ clipPath: "polygon(8% 0, 92% 0, 100% 100%, 0 100%)" }} />
          {CARDINALS.map((c) => {
            const off = wrapDeg(c.deg - heading);
            if (Math.abs(off) > 70) return null;
            return (
              <div
                key={c.deg}
                className={`absolute top-1/2 -translate-y-1/2 text-[13px] font-bold tracking-widest ${c.label.length === 1 ? "text-white" : "text-white/45 text-[10px]"}`}
                style={{ left: `calc(50% + ${off * 3}px)`, transform: "translate(-50%, -50%)" }}
              >
                {c.label}
              </div>
            );
          })}
          {Array.from({ length: 25 }).map((_, i) => {
            const deg = i * 15;
            const off = wrapDeg(deg - heading);
            if (Math.abs(off) > 70) return null;
            return (
              <div
                key={i}
                className="absolute top-[4px] w-px h-1.5 bg-white/30"
                style={{ left: `calc(50% + ${off * 3}px)` }}
              />
            );
          })}
          <div className="absolute left-1/2 top-0 w-[2px] h-2 bg-[var(--hazard)] -translate-x-1/2" />
        </div>
        {/* announcements */}
        {announce && (
          <div key={announce.key} className="announce-in mt-3 text-center">
            <div className={`font-display text-2xl tracking-[0.2em] ${toneColor} text-stroke`}>{announce.title}</div>
            {announce.sub && <div className="text-white/70 text-xs tracking-wider mt-0.5">{announce.sub}</div>}
          </div>
        )}
      </div>

      {/* ============ TOP RIGHT: killfeed + contracts ============ */}
      <div className="absolute right-4 top-4 w-[300px] flex flex-col items-end gap-1.5">
        {killfeed.map((k) => (
          <div key={k.id} className="killfeed-in panel px-2.5 py-1 text-[11px] flex items-center gap-1.5 max-w-full">
            <span className={k.killer === callsign ? "text-[var(--hazard)] font-bold" : "text-white/85"}>{k.killer}</span>
            <span className="text-white/35 text-[10px]">[{k.weapon}{k.headshot ? " • HEADSHOT" : ""}]</span>
            <span style={{ color: palette.victim }}>{k.victim}</span>
            {k.human ? (
              <span className="text-[8px] tracking-widest px-1 bg-[var(--hazard)] text-black font-bold shrink-0">HUMAN</span>
            ) : (
              <Bot size={11} className="text-white/30 shrink-0" />
            )}
          </div>
        ))}
        {/* ===== CASH (task 5E): balance plus the animated delta ===== */}
        {(hud.phase === "combat" || hud.phase === "infil" || hud.phase === "drop" || hud.phase === "victory" || hud.phase === "defeat") && (
          <div className="panel px-2.5 py-1 mt-2 flex items-center gap-2 self-end">
            <span className="text-[9px] tracking-[0.25em] text-white/40">CASH</span>
            <span className="font-display text-base tabular-nums text-[var(--hazard)]">{formatCash(hud.cash)}</span>
            {hud.cashDelta > 0 && (
              <span key={hud.cashDelta} className="cash-delta text-[11px] font-bold text-[var(--good)] tabular-nums">
                +{formatCash(hud.cashDelta)}
              </span>
            )}
            {hud.uav > 0 && (
              <span className="text-[8px] tracking-widest px-1 border border-[#5ac8ff]/50 text-[#5ac8ff]">
                UAV {Math.ceil(hud.uav)}s
              </span>
            )}
            {hud.airstrikeWarn > 0 && (
              <span className="text-[8px] tracking-widest px-1 border border-[#ff5a4d]/60 text-[#ff8a7a]">
                STRIKE {Math.ceil(hud.airstrikeWarn)}s
              </span>
            )}
            {hud.wanted && (
              <span className="text-[8px] tracking-widest px-1 bg-[var(--hazard)] text-black font-bold">WANTED</span>
            )}
          </div>
        )}
        {contracts.length > 0 && (
          <div className="panel clip-corner w-full p-2.5 mt-2">
            <div className="text-[9px] tracking-[0.25em] text-white/40 font-semibold mb-1.5 flex items-center gap-1">
              <Zap size={10} className="text-[var(--hazard)]" /> CONTRACTS
            </div>
            {contracts.map((c) => (
              <div key={c.id} className="mb-1.5 last:mb-0">
                <div className="flex justify-between text-[11px]">
                  <span className={c.done ? "text-[var(--good)] line-through" : "text-white/85 font-semibold"}>{c.name}</span>
                  <span className="text-white/45">{contractProgressLabel(c)}</span>
                </div>
                <div className="h-[3px] bg-white/10 mt-1">
                  <div className={`h-full ${c.done ? "bg-[var(--good)]" : "bg-[var(--hazard)]"}`} style={{ width: `${(c.progress / c.target) * 100}%` }} />
                </div>
                {/* Threat meter (task 5E): nearer hostile = longer red bar. */}
                {typeof c.threat === "number" && c.threat > 0.02 && !c.done && (
                  <div className="flex items-center gap-1 mt-1">
                    <span className="text-[8px] tracking-[0.2em] text-white/35">THREAT</span>
                    <div className="h-[2px] flex-1 bg-white/8">
                      <div
                        className="h-full transition-[width] duration-300"
                        style={{ width: `${Math.round(c.threat * 100)}%`, background: "#ff5a4d" }}
                      />
                    </div>
                    <span className="text-[8px] tabular-nums text-[#ff8a7a]">{Math.round(c.threat * 100)}%</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ============ SUBTITLES: audio callouts as text (task 3.5) ============ */}
      {subtitles && hud.callouts.length > 0 && (
        <div className="absolute left-1/2 bottom-[30%] -translate-x-1/2 flex flex-col items-center gap-1">
          {hud.callouts.map((c: CalloutLine) => (
            <div
              key={c.id}
              className="panel px-2.5 py-1 text-[11px] tracking-wider flex items-center gap-2 subtitle-in"
            >
              <span className={calloutTone(c.kind)}>[{c.text}]</span>
              {c.detail && <span className="text-white/60 text-[10px]">{c.detail}</span>}
            </div>
          ))}
        </div>
      )}

      {/* ============ CENTER: crosshair + hitmarker + damage arcs ============ */}
      {!hud.downed && hud.adsZoom < 3.5 && (hud.optic?.ads ?? 0) < 0.5 && hud.phase === "combat" && (
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <div className="crosshair-dot w-[3px] h-[3px] rounded-full absolute -translate-x-1/2 -translate-y-1/2 left-0 top-0" style={{ background: palette.crosshair }} />
          <div className="crosshair-line absolute w-[2px] h-[7px] left-[-1px] top-[-14px]" style={{ background: palette.crosshair }} />
          <div className="crosshair-line absolute w-[2px] h-[7px] left-[-1px] top-[7px]" style={{ background: palette.crosshair }} />
          <div className="crosshair-line absolute h-[2px] w-[7px] top-[-1px] left-[-14px]" style={{ background: palette.crosshair }} />
          <div className="crosshair-line absolute h-[2px] w-[7px] top-[-1px] left-[7px]" style={{ background: palette.crosshair }} />
        </div>
      )}
      {hitmark && (
        <div key={hitmark.key} className="hitmark-pop absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <svg width="34" height="34" viewBox="0 0 34 34">
            {[[8, 8, 2, 2], [26, 8, 32, 2], [8, 26, 2, 32], [26, 26, 32, 32]].map(([x1, y1, x2, y2], i) => (
              <line key={i} x1={x1} y1={y1} x2={x2} y2={y2}
                stroke={hitmark.kill ? palette.kill : hitmark.headshot ? palette.headshot : palette.hit}
                strokeWidth={hitmark.kill ? 3 : 2} transform="translate(-8.5,-8.5) scale(1.5)" />
            ))}
          </svg>
        </div>
      )}
      {flashes.map((f) => (
        <div
          key={f.id}
          className="damage-arc absolute left-1/2 top-1/2"
          style={{ transform: `translate(-50%,-50%) rotate(${f.angle}rad)` }}
        >
          <div
            className="w-[120px] h-[120px] rounded-full border-[6px] border-transparent"
            style={{ borderTopColor: palette.arc, transform: "translateY(-46px)" }}
          />
        </div>
      ))}
      {killConfirm && (
        <div key={killConfirm.key} className="kill-confirm absolute left-1/2 top-[58%] -translate-x-1/2 text-center">
          <div className="font-display text-lg tracking-widest text-[var(--hazard)]">
            {killConfirm.headshot ? "HEADSHOT ELIMINATION" : "ELIMINATED"}
          </div>
          <div className="text-xs text-white/70 tracking-wider">{killConfirm.victim} +120 XP</div>
        </div>
      )}

      {/* ============ CENTER BOTTOM: interact / heal / prompts ============ */}
      <div className="absolute left-1/2 bottom-[24%] -translate-x-1/2 text-center w-[440px]">
        {hud.canJump && (
          <div className="announce-in">
            <div className="font-display text-3xl tracking-[0.25em] text-[var(--hazard)] pulse-warn">
              {bindingHint(binds, "jump")} — JUMP
            </div>
            <div className="text-white/60 text-xs tracking-widest mt-1">CHOOSE YOUR DROP ZONE</div>
          </div>
        )}
        {hud.phase === "infil" && !hud.canJump && (
          <div className="text-white/60 tracking-[0.3em] text-sm font-semibold">STAND BY FOR JUMP POINT…</div>
        )}
        {hud.parachute && (
          <div className="text-white/70 text-xs tracking-widest">
            {hud.altitude > 120
              ? `FREEFALL — ${bindingHint(binds, "jump")} TO DEPLOY CANOPY`
              : `CANOPY DEPLOYED — ALT ${hud.altitude}m`}
          </div>
        )}
        {hud.interacting && (
          <div className="panel inline-block px-4 py-2 text-sm font-semibold tracking-wider text-[var(--hazard)]">
            {hud.interacting}
          </div>
        )}
        {hud.healing && (
          <div className="mt-2 mx-auto w-56">
            <div className="text-[10px] tracking-widest text-white/70 mb-1">{hud.healing}…</div>
            <div className="h-1.5 bg-white/15">
              <div className="h-full bg-[var(--good)] transition-all" style={{ width: `${hud.healProgress * 100}%` }} />
            </div>
          </div>
        )}
        {hud.lookMode === "drag" && (hud.phase === "combat" || hud.phase === "drop") && (
          <div className="text-[10px] tracking-[0.22em] text-white/40 mt-2">
            FALLBACK LOOK — DRAG TO AIM · LMB FIRE · RMB AIM
          </div>
        )}
        {hud.downed && (
          <div className="mt-2">
            <div className="font-display text-xl tracking-[0.2em] text-[var(--danger)] pulse-warn">YOU ARE DOWN</div>
            <div className="text-xs text-white/70 mt-1">
              {hud.beingRevived ? "SQUADMATE REVIVING — HOLD ON" : `Squadmate inbound — bleedout in ${Math.ceil(hud.bleedout)}s`}
            </div>
            <div className="h-1.5 bg-white/15 mt-2 mx-auto w-64">
              <div className="h-full bg-[var(--danger)]" style={{ width: `${(hud.bleedout / 45) * 100}%` }} />
            </div>
            {/* Self-revive channel (task 5F): a ring and a countdown, no text soup. */}
            {hud.selfRevive > 0 && (
              <div className="mt-3 flex flex-col items-center">
                <div className="relative w-16 h-16">
                  <svg viewBox="0 0 36 36" className="w-16 h-16 -rotate-90">
                    <circle cx="18" cy="18" r="15.5" fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="3" />
                    <circle
                      cx="18"
                      cy="18"
                      r="15.5"
                      fill="none"
                      stroke="var(--good)"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeDasharray={`${Math.max(0.5, hud.selfRevive) * 97.4} 97.4`}
                    />
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center text-[11px] tabular-nums text-white/90">
                    {hud.selfReviveSeconds.toFixed(1)}s
                  </span>
                </div>
                <div className="text-[10px] tracking-[0.25em] text-[var(--good)] mt-1">SELF-REVIVE</div>
              </div>
            )}
          </div>
        )}
        {hud.spectate && (
          <SpectatorBar
            spectate={hud.spectate}
            aliveCount={hud.aliveCount}
            onPrev={() => gameRef.current?.cycleSpectate(-1)}
            onNext={() => gameRef.current?.cycleSpectate(1)}
            onLeave={() => gameRef.current?.exitSpectate()}
          />
        )}
      </div>

      {/* ============ BOTTOM LEFT: squad + vitals ============ */}
      <div className="absolute left-4 bottom-4 w-[300px]">
        {hud.teammates.length > 0 && (
          <div className="flex flex-col gap-1 mb-2">
            {/* Phase 5I: the squad board names every member's job and says, on
                every row, that the member is a bot. The disclosure is not a
                tooltip or a footnote — it is a chip in the row. */}
            <div className="text-[9px] tracking-[0.2em] text-white/35 px-1">SQUAD · AI</div>
            {hud.teammates.map((t) => (
              <div key={t.name} className="panel px-2.5 py-1 flex items-center gap-2 text-[11px]">
                <span className={`w-1.5 h-1.5 rounded-full ${!t.alive ? "bg-white/25" : t.downed ? "bg-[var(--danger)] pulse-warn" : "bg-[var(--good)]"}`} />
                <span className={t.alive ? "text-white/85" : "text-white/30 line-through"}>{t.name}</span>
                <span className="text-[8px] tracking-[0.14em] text-white/40">{t.role.toUpperCase()}</span>
                <span className="text-[8px] tracking-[0.12em] text-[var(--info)] border border-white/15 px-1">AI</span>
                {t.alive && <span className="ml-auto text-white/45">{t.downed ? "DOWN" : `${t.hp}`}</span>}
              </div>
            ))}
            {hud.squadPings.length > 0 && (
              <div className="text-[9px] tracking-[0.1em] text-white/45 px-1 truncate">
                {hud.squadPings[hud.squadPings.length - 1].name} · {hud.squadPings[hud.squadPings.length - 1].label} ·{" "}
                {hud.squadPings[hud.squadPings.length - 1].kind.toUpperCase()}
              </div>
            )}
          </div>
        )}
        <div className="panel clip-corner p-3">
          <div className="flex gap-1 mb-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className={`armor-pip ${hud.armor > i * 50 ? "on" : ""}`} />
            ))}
          </div>
          <div className="flex items-end gap-2">
            <Shield size={16} className={hud.armor > 0 ? "text-[#6fa8ff]" : "text-white/30"} />
            <div className="font-display text-4xl leading-none">{hud.hp}</div>
            <div className="text-white/40 text-xs mb-1">/ {hud.maxHp} HP</div>
          </div>
          <div className="hud-bar mt-1.5">
            <div
              className={hud.hp > 50 ? "bg-gradient-to-r from-[#3aff72] to-[#1fd45c]" : hud.hp > 25 ? "bg-[var(--hazard)]" : "bg-[var(--danger)]"}
              style={{ transform: `scaleX(${hud.hp / hud.maxHp})` }}
            />
          </div>
        </div>
      </div>

      {/* ============ BOTTOM CENTER: stamina arc + movement mode ============ */}
      {hud.phase === "combat" && !hud.downed && (
        <div className="absolute left-1/2 bottom-[92px] -translate-x-1/2 flex flex-col items-center gap-1">
          {modeLabel && (
            <div className="text-[9px] tracking-[0.34em] text-white/55">{modeLabel}</div>
          )}
          {stamina.visible && (
            <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden style={{ opacity: stamina.alpha }}>
              <circle cx="32" cy="32" r={ARC_R} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="3" />
              <circle
                cx="32"
                cy="32"
                r={ARC_R}
                fill="none"
                stroke={stamina.tone === "low" ? "var(--danger)" : stamina.tone === "empty" ? "var(--warn, #ffae3d)" : "var(--info)"}
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={`${(ARC_LEN * stamina.sweep).toFixed(1)} ${ARC_LEN.toFixed(1)}`}
                transform="rotate(-90 32 32)"
                style={{ transition: "stroke-dasharray 90ms linear" }}
              />
            </svg>
          )}
        </div>
      )}

      {/* ============ BOTTOM CENTER: quickbar ============ */}
      <div className="absolute left-1/2 bottom-4 -translate-x-1/2 flex items-end gap-1.5">
        {[
          { key: bindingHint(binds, "armorPlate"), label: "PLATE", n: hud.plates, icon: Shield, color: "text-[#6fa8ff]" },
          { key: bindingHint(binds, "heal"), label: "BANDAGE", n: hud.bandages, icon: Plus, color: "text-[var(--good)]" },
          { key: bindingHint(binds, "medkit"), label: "MEDKIT", n: hud.medkits, icon: Plus, color: "text-[var(--good)]" },
          { key: bindingHint(binds, "grenade"), label: "FRAG", n: hud.grenades, icon: Zap, color: "text-[var(--hazard)]" },
        ].map((q) => (
          <div key={q.key} className={`panel px-2.5 py-1.5 text-center min-w-[52px] ${q.n === 0 ? "opacity-40" : ""}`}>
            <q.icon size={13} className={`mx-auto ${q.color}`} />
            <div className="font-display text-base leading-tight">{q.n}</div>
            <div className="text-[8px] tracking-widest text-white/40">[{q.key}] {q.label}</div>
          </div>
        ))}
        <div className="panel px-2.5 py-1.5 text-center opacity-60">
          <MapIcon size={13} className="mx-auto text-white/60" />
          <div className="text-[8px] tracking-widest text-white/40 mt-1">[{bindingHint(binds, "map")}] MAP</div>
        </div>
        <div className="panel px-2.5 py-1.5 text-center opacity-60">
          <Backpack size={13} className="mx-auto text-white/60" />
          <div className="text-[8px] tracking-widest text-white/40 mt-1">[{bindingHint(binds, "inventory")}] PACK</div>
        </div>
      </div>

      {/* ============ BOTTOM RIGHT: weapon ============ */}
      <div className="absolute right-4 bottom-4 w-[280px]">
        <div className="flex flex-col gap-1 mb-2 items-end">
          {hud.slots.map((s, i) => (
            s.name !== "—" && (
              <div
                key={i}
                className={`panel px-2.5 py-1 text-[10px] tracking-wider flex items-center gap-2 ${s.active ? "border-l-2" : "opacity-50"}`}
                style={s.active ? { borderLeftColor: RARITY_COLORS[s.rarity] } : {}}
              >
                <span className="text-white/35">[{i + 1}]</span>
                <span style={{ color: RARITY_COLORS[s.rarity] }}>{s.name}</span>
              </div>
            )
          ))}
        </div>
        <div className="panel clip-corner p-3" style={{ borderRight: `3px solid ${RARITY_COLORS[hud.weaponRarity]}` }}>
          <div className="flex items-center justify-between">
            <div className="text-[10px] tracking-[0.2em] font-semibold" style={{ color: RARITY_COLORS[hud.weaponRarity] }}>
              {hud.weaponRarity.toUpperCase()}
            </div>
            {hud.reloading && <div className="text-[10px] tracking-widest text-[var(--hazard)] pulse-warn">RELOADING</div>}
          </div>
          <div className="font-semibold tracking-wider text-white/90 text-sm truncate">{hud.weaponName}</div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="font-display text-4xl leading-none">{hud.magAmmo}</span>
            <span className="text-white/40 text-sm">/ {hud.reserveAmmo}</span>
            <Crosshair size={14} className="ml-auto text-white/30" />
          </div>
        </div>
        {(hud.inVehicle || hud.speed > 40) && (
          <div className="panel clip-corner mt-2 p-2.5 text-xs">
            {hud.inVehicle ? (
              <>
                {/* 5J dashboard: hull, its damage stage, speed, nitro, seat and gun. */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] tracking-[0.18em] text-white/45 truncate">{hud.vehicleLabel}</span>
                  <span className="text-[9px] tracking-[0.14em] text-white/40">{hud.seat}</span>
                </div>
                {hud.vehicleStage > 0 && (
                  <div
                    className={`mt-1 text-[9px] tracking-[0.16em] ${hud.vehicleStage >= 2 ? "text-[var(--danger)] pulse-warn" : "text-[var(--hazard)]"}`}
                  >
                    {hud.vehicleStage >= 3 ? "CRITICAL — DETONATION" : hud.vehicleStage === 2 ? "ENGINE FIRE" : "ENGINE SMOKE"}
                  </div>
                )}
                <div className="flex items-center gap-2 mt-1.5">
                  <span className="text-white/50 tracking-widest text-[10px]">HULL</span>
                  <div className="h-1.5 flex-1 bg-white/10">
                    <div
                      className={`h-full ${hud.vehicleHp > 40 ? "bg-[var(--good)]" : "bg-[var(--danger)]"}`}
                      style={{ width: `${hud.vehicleHp}%` }}
                    />
                  </div>
                  <span className="font-display text-lg leading-none">
                    {Math.round(hud.speed)}
                    <span className="text-[10px] text-white/40"> km/h</span>
                  </span>
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <span className={`text-[9px] tracking-widest ${hud.boostActive ? "text-[var(--info)]" : "text-white/40"}`}>NITRO</span>
                  <div className="h-1 flex-1 bg-white/10">
                    <div
                      className={`h-full ${hud.boostActive ? "bg-[var(--info)]" : "bg-white/35"}`}
                      style={{ width: `${Math.round(hud.boost * 100)}%` }}
                    />
                  </div>
                  {hud.onGun && <span className="text-[9px] tracking-widest text-[var(--hazard)]">MOUNTED GUN</span>}
                  <span className="text-[9px] tracking-widest text-white/35">
                    {hud.radioStation === 0 ? "RADIO OFF" : hud.radioStation === 1 ? "88.3" : "102.9"}
                  </span>
                </div>
                {hud.fuseLeft > 0 && (
                  <div className="mt-1 text-[10px] tracking-[0.16em] text-[var(--danger)] pulse-warn">
                    DETONATION IN {hud.fuseLeft.toFixed(1)} s — GET OUT
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center justify-between">
                <span className="text-[10px] tracking-widest text-white/40">ON FOOT</span>
                <span className="font-display text-lg">
                  {Math.round(hud.speed)}
                  <span className="text-[10px] text-white/40"> km/h</span>
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
