"use client";

import { useState } from "react";
import {
  User, Users, UsersRound, Settings, Trophy, Crosshair, Target, Skull,
  ChevronRight, Pencil, Check, Medal, Clock, Bot, Keyboard, Layers, Crosshair as CrosshairIcon,
  Wifi,
} from "lucide-react";
import { SquadMode } from "@/game/types";
import { WEAPONS, camoDef } from "@/game/weaponsData";
import { activeLoadout, type Loadouts } from "@/lib/loadouts";
import { rankTitle } from "@/lib/progression";
import type { MultiplayerClient } from "@/game/multiplayer";
import type { RoomWire } from "@/lib/netcode";
import { ProfileState, HistoryItem } from "./GameApp";
import { audio } from "@/game/audio";
import Armory from "./Armory";
import CareerPanel from "./CareerPanel";
import OnlineLobby from "./OnlineLobby";
import { CallingCardPlate } from "./CallingCard";
import { callingCardById, dailyBoard, medalCompletion } from "@/lib/medals";
import type { CareerMeta } from "@/lib/career-meta";

interface Props {
  profile: ProfileState | null;
  history: HistoryItem[];
  onDeploy: (mode: SquadMode) => void;
  onOpenSettings: () => void;
  onSaveCallsign: (cs: string) => void;
  loadouts: Loadouts;
  onChangeLoadouts: (next: Loadouts) => void;
  /** Shared polling client (the ONLINE tab drives it, the match syncs through it). */
  net: MultiplayerClient;
  /** Deploys into an online room the ONLINE tab has joined. */
  onDeployOnline: (room: RoomWire) => void;
  /** 5L career blob: medals, dailies, perks, calling card. */
  career: CareerMeta | null;
  onCareer: (next: CareerMeta) => void;
}

const MODES: { id: SquadMode; name: string; icon: typeof User; desc: string; count: string }[] = [
  { id: "solo", name: "SOLO", icon: User, desc: "60 operators. Every gun for themselves.", count: "60 COMBATANTS" },
  { id: "duo", name: "DUO", icon: Users, desc: "You + 1 AI squadmate. Revive each other.", count: "30 TEAMS" },
  { id: "squad", name: "SQUAD", icon: UsersRound, desc: "You + 3 AI squadmates. Full fireteam.", count: "15 SQUADS" },
];

type Tab = "deploy" | "armory" | "barracks" | "online";

const TABS: { id: Tab; label: string; icon: typeof Layers }[] = [
  { id: "deploy", label: "DEPLOY", icon: Layers },
  { id: "armory", label: "ARMORY", icon: CrosshairIcon },
  { id: "barracks", label: "BARRACKS", icon: Medal },
  { id: "online", label: "ONLINE", icon: Wifi },
];

/** Single tab strip, reused by the deploy view and every overlay. */
function TabBar({
  tab,
  onSelect,
  right,
}: {
  tab: Tab;
  onSelect: (t: Tab) => void;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 rise-in">
      {TABS.map((t) => (
        <button
          key={t.id}
          onClick={() => { onSelect(t.id); audio.uiClick(); }}
          className={`clip-corner px-4 py-2 text-[11px] tracking-[0.25em] font-semibold flex items-center gap-2 transition ${
            tab === t.id ? "bg-[var(--hazard)] text-black" : "btn-ghost text-white/60 hover:text-white"
          }`}
        >
          <t.icon size={13} /> {t.label}
        </button>
      ))}
      {right && <div className="ml-auto flex items-center gap-4">{right}</div>}
    </div>
  );
}

export default function Lobby({
  profile,
  history,
  onDeploy,
  onOpenSettings,
  onSaveCallsign,
  loadouts,
  onChangeLoadouts,
  net,
  onDeployOnline,
  career,
  onCareer,
}: Props) {
  const [tab, setTab] = useState<Tab>("deploy");
  const [mode, setMode] = useState<SquadMode>("squad");
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [deploying, setDeploying] = useState(false);

  const lvl = profile?.level ?? 1;
  const kit = activeLoadout(loadouts);
  const kitPrimary = WEAPONS[kit.primary.defId];
  const kitSecondary = WEAPONS[kit.secondary.defId];
  const xpPct = profile ? Math.min(100, Math.round((profile.xp / profile.xpForLevel) * 100)) : 0;
  const kd = profile && profile.deaths > 0 ? (profile.kills / profile.deaths).toFixed(2) : String(profile?.kills ?? 0);
  // The blob's own day, not `Date.now()`: rendering must be pure, and the blob
  // is already rolled over to today by `sanitizeCareerMeta` on load and by every
  // finished match. `dailyBoard` is a pure read of that day's board.
  const today = career?.challenges.day ?? "";
  const orders = career ? dailyBoard(career.challenges, today) : [];
  const completion = career ? medalCompletion(career.medals) : { earned: 0, total: 0, fraction: 0 };
  const card = career ? callingCardById(career.callingCard) : null;

  const startEdit = () => {
    setNameDraft(profile?.callsign ?? "");
    setEditingName(true);
  };
  const commitEdit = () => {
    const cs = nameDraft.trim().slice(0, 14).toUpperCase();
    if (cs) onSaveCallsign(cs);
    setEditingName(false);
  };

  const handleDeploy = () => {
    if (deploying) return;
    setDeploying(true);
    setTimeout(() => {
      onDeploy(mode);
      setDeploying(false);
    }, 1400);
  };

  const headerRight = (
    <>
      <span className="text-[10px] tracking-[0.25em] text-white/35">
        {tab === "armory" ? (
          <>LEVEL <span className="text-white/75">{lvl}</span> · FINISHES UNLOCK AS YOU RANK UP</>
        ) : tab === "online" ? (
          <>ROOMS ARE PER-SERVER · HUMANS ARE ALWAYS LABELLED</>
        ) : (
          <>OPERATOR <span className="text-white/75">{profile?.callsign ?? "—"}</span> · {rankTitle(lvl)}</>
        )}
      </span>
      <button onClick={onOpenSettings} className="btn-ghost clip-corner p-2" aria-label="Settings">
        <Settings size={16} />
      </button>
    </>
  );

  /* ------------------------------- overlays ------------------------------ */
  if (tab !== "deploy") {
    return (
      <div className="absolute inset-0 z-30 flex flex-col p-8 lg:p-10 bg-[#060907]/96 fade-in">
        <div className="mb-5">
          <TabBar tab={tab} onSelect={setTab} right={headerRight} />
        </div>
        <div className="flex-1 min-h-0">
          {tab === "armory" && (
            <Armory
              loadouts={loadouts}
              level={lvl}
              onChange={onChangeLoadouts}
              perks={career?.perks ?? []}
            />
          )}
          {tab === "barracks" && (
            <CareerPanel
              profile={profile}
              history={history}
              viewerId={profile?.id ?? null}
              career={career}
              onCareer={onCareer}
            />
          )}
          {tab === "online" && (
            <OnlineLobby
              client={net}
              playerId={profile?.id ?? null}
              onDeploy={onDeployOnline}
              onLeftRoom={() => undefined}
            />
          )}
        </div>
      </div>
    );
  }

  /* -------------------------------- deploy ------------------------------- */
  return (
    <div className="absolute inset-0 z-30 flex fade-in">
      {/* gradient wash */}
      <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/55 to-black/25 pointer-events-none" />

      {/* ============ LEFT: title + modes ============ */}
      <div className="relative flex-1 flex flex-col justify-between p-10 lg:p-14">
        <div className="flex items-center gap-2 rise-in">
          <TabBar tab={tab} onSelect={setTab} />
          <span className="ml-auto text-[10px] tracking-[0.25em] text-white/35">
            ACTIVE KIT · <span className="text-white/70">{kit.name}</span>
          </span>
        </div>

        <div className="rise-in">
          <div className="flex items-center gap-3 mb-4">
            <div className="h-[2px] w-10 bg-[var(--hazard)]" />
            <span className="text-[11px] tracking-[0.35em] text-[var(--hazard)] font-semibold">
              TACTICAL OPERATION // ISLAND DROP
            </span>
          </div>
          <h1 className="font-display leading-[0.92] text-[64px] lg:text-[92px] text-stroke">
            WARZONE
            <br />
            <span className="text-[var(--hazard)]">COLLISION</span>
          </h1>
          <p className="mt-4 max-w-md text-white/60 text-[15px] leading-relaxed">
            60 combatants drop onto a contested island — downtown towers, military bunkers,
            a storm-lashed coast. Loot fast, rotate smart, and be the last one breathing.
          </p>
        </div>

        <div className="rise-in" style={{ animationDelay: "0.12s" }}>
          <div className="text-[11px] tracking-[0.3em] text-white/40 mb-3 font-semibold">SELECT DEPLOYMENT</div>
          <div className="grid grid-cols-3 gap-3 max-w-2xl">
            {MODES.map((m) => {
              const Icon = m.icon;
              return (
                <button
                  key={m.id}
                  onClick={() => { setMode(m.id); audio.uiClick(); }}
                  className={`mode-card clip-corner p-4 text-left ${mode === m.id ? "active" : ""}`}
                >
                  <Icon size={22} className={mode === m.id ? "text-[var(--hazard)]" : "text-white/50"} />
                  <div className="font-display text-lg mt-2 tracking-wider">{m.name}</div>
                  <div className="text-[11px] text-white/45 mt-1 leading-snug">{m.desc}</div>
                  <div className="text-[10px] tracking-widest text-[var(--hazard)]/80 mt-2 font-semibold">{m.count}</div>
                </button>
              );
            })}
          </div>

          <button
            onClick={handleDeploy}
            disabled={deploying}
            className="btn-deploy clip-corner deploy-pulse mt-6 px-12 py-4 text-xl flex items-center gap-3 disabled:opacity-80"
          >
            {deploying ? (
              <>
                <span className="w-24 h-2 bg-black/20 overflow-hidden rounded">
                  <span className="block w-8 h-full bg-black load-slide" />
                </span>
                INSERTING…
              </>
            ) : (
              <>
                DEPLOY <ChevronRight size={22} strokeWidth={3} />
              </>
            )}
          </button>

          <div className="mt-6 flex items-center gap-2 text-[11px] text-white/40">
            <Bot size={13} className="text-[var(--info)]" />
            <span>
              Offline deployment: all 59 opposing combatants and any squadmates are{" "}
              <b className="text-white/60">AI-controlled</b>. Use the ONLINE tab to play with another operator.
            </span>
          </div>
        </div>

        <div className="flex items-center gap-5 text-[11px] text-white/35 tracking-wider rise-in" style={{ animationDelay: "0.2s" }}>
          <span className="flex items-center gap-1.5"><Keyboard size={13} /> WASD MOVE</span>
          <span>SHIFT SPRINT</span>
          <span>E LOOT</span>
          <span>F VEHICLE / REVIVE</span>
          <span>M MAP</span>
          <span>G GRENADE</span>
          <span>I BACKPACK</span>
          <span>4/5/6 ARMOR & MEDS</span>
        </div>
      </div>

      {/* ============ RIGHT: operator panel ============ */}
      <div className="relative w-[340px] p-8 lg:p-10 flex flex-col gap-4 rise-in" style={{ animationDelay: "0.08s" }}>
        <div className="flex items-center justify-between">
          <span className="text-[11px] tracking-[0.3em] text-white/40 font-semibold">OPERATOR</span>
          <button onClick={onOpenSettings} className="btn-ghost clip-corner p-2" aria-label="Settings">
            <Settings size={16} />
          </button>
        </div>

        {/* callsign */}
        <div className="panel clip-corner p-4">
          {editingName ? (
            <div className="flex items-center gap-2">
              <input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={14}
                autoFocus
                onKeyDown={(e) => e.key === "Enter" && commitEdit()}
                className="bg-white/10 px-2 py-1 text-lg font-bold tracking-wider outline-none w-full uppercase"
              />
              <button onClick={commitEdit} className="btn-ghost p-1.5"><Check size={16} /></button>
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <div>
                <div className="font-display text-2xl tracking-wider">{profile?.callsign ?? "…"}</div>
                <div className="text-[10px] tracking-[0.25em] text-white/40 mt-0.5">
                  CALLSIGN · <span className="text-[var(--hazard)]">{rankTitle(lvl)}</span>
                </div>
              </div>
              <button onClick={startEdit} className="btn-ghost p-2" aria-label="Edit callsign">
                <Pencil size={14} />
              </button>
            </div>
          )}
        </div>

        {/* level */}
        <div className="panel clip-corner p-4 flex items-center gap-4">
          <div
            className="level-ring w-[72px] h-[72px] rounded-full flex items-center justify-center shrink-0"
            style={{ "--p": xpPct } as React.CSSProperties}
          >
            <div className="w-[60px] h-[60px] rounded-full bg-[#0b0f0c] flex flex-col items-center justify-center">
              <span className="font-display text-xl leading-none">{lvl}</span>
              <span className="text-[8px] tracking-widest text-white/40">LEVEL</span>
            </div>
          </div>
          <div className="flex-1">
            <div className="flex justify-between text-[11px] text-white/50 mb-1">
              <span>XP {profile?.xp ?? 0}</span>
              <span>{profile?.xpForLevel ?? 800}</span>
            </div>
            <div className="h-1.5 bg-white/10 overflow-hidden">
              <div className="h-full bg-[var(--hazard)] transition-all" style={{ width: `${xpPct}%` }} />
            </div>
            <div className="text-[10px] text-white/35 mt-1.5">Earn XP from eliminations, placement & contracts</div>
          </div>
        </div>

        {/* stats grid */}
        <div className="grid grid-cols-2 gap-2">
          {[
            { icon: Trophy, label: "WINS", value: profile?.wins ?? 0, color: "text-[var(--hazard)]" },
            { icon: Medal, label: "TOP 5", value: profile?.topFives ?? 0, color: "text-[var(--info)]" },
            { icon: Skull, label: "ELIMS", value: profile?.kills ?? 0, color: "text-red-400" },
            { icon: Target, label: "K/D", value: kd, color: "text-[var(--good)]" },
            { icon: Crosshair, label: "MATCHES", value: profile?.matchesPlayed ?? 0, color: "text-white/70" },
            { icon: Clock, label: "BEST", value: profile?.bestPlacement ? `#${profile.bestPlacement}` : "—", color: "text-white/70" },
          ].map((s) => (
            <div key={s.label} className="panel clip-corner px-3 py-2.5 flex items-center gap-2.5">
              <s.icon size={16} className={s.color} />
              <div>
                <div className="font-display text-base leading-none">{s.value}</div>
                <div className="text-[9px] tracking-widest text-white/40 mt-0.5">{s.label}</div>
              </div>
            </div>
          ))}
        </div>

        {/* 5L: identity plate + today's three orders, so the deploy screen
            answers "who am I and what pays today" without opening BARRACKS. */}
        {card && career && (
          <button
            type="button"
            onClick={() => { setTab("barracks"); audio.uiCue("click"); }}
            className="text-left"
            aria-label="Open career"
          >
            <CallingCardPlate
              card={card}
              callsign={profile?.callsign ?? "OPERATOR"}
              rank={`${completion.earned}/${completion.total} MEDALS`}
            />
          </button>
        )}

        {career && (
          <div className="panel clip-corner p-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">TODAY&apos;S ORDERS</span>
              <button
                onClick={() => { setTab("barracks"); audio.uiCue("click"); }}
                className="text-[9px] tracking-widest text-[var(--hazard)] hover:text-white transition"
              >
                CAREER ▸
              </button>
            </div>
            <div className="flex flex-col gap-1">
              {orders.map((entry) => {
                const pct = Math.min(100, Math.round((entry.progress / entry.def.target) * 100));
                return (
                  <div key={entry.def.id} className="flex items-center gap-2">
                    <span className="text-[10px] text-white/65 truncate flex-1">{entry.def.name}</span>
                    <span className="w-16 h-1 bg-white/10 overflow-hidden">
                      <span
                        className={`block h-full ${entry.claimed ? "bg-[var(--good)]" : "bg-[var(--hazard)]"}`}
                        style={{ width: `${entry.claimed ? 100 : pct}%` }}
                      />
                    </span>
                    <span className="text-[9px] tabular-nums text-white/35 w-9 text-right">
                      {entry.claimed ? "PAID" : `${Math.round(entry.progress)}/${entry.def.target}`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* active loadout */}
        <button
          onClick={() => { setTab("armory"); audio.uiClick(); }}
          className="panel clip-corner p-3 text-left hover:border-white/30 transition"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">ACTIVE LOADOUT</span>
            <span className="text-[9px] tracking-widest text-[var(--hazard)]">EDIT ▸</span>
          </div>
          <div className="text-[11px] tracking-wider text-white/85 truncate">{kit.name}</div>
          <div className="flex items-center gap-2 mt-1">
            <span
              className="w-2 h-2 shrink-0"
              style={{ background: camoDef(kit.primary.camo).primary, border: "1px solid rgba(255,255,255,0.2)" }}
            />
            <span className="text-[10px] tracking-wider truncate text-white/85">
              {kitPrimary?.name ?? "—"}
            </span>
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span
              className="w-2 h-2 shrink-0"
              style={{ background: camoDef(kit.secondary.camo).primary, border: "1px solid rgba(255,255,255,0.2)" }}
            />
            <span className="text-[10px] tracking-wider text-white/55 truncate">
              {kitSecondary?.name ?? "—"}
            </span>
          </div>
        </button>

        {/* history */}
        <div className="panel clip-corner p-3 flex-1 min-h-[120px]">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] tracking-[0.25em] text-white/40 font-semibold">RECENT OPERATIONS</span>
            <button
              onClick={() => { setTab("barracks"); audio.uiClick(); }}
              className="text-[9px] tracking-widest text-[var(--hazard)] hover:text-white transition"
            >
              BARRACKS ▸
            </button>
          </div>
          {history.length === 0 && (
            <div className="text-white/30 text-xs px-1 py-4 text-center">No operations on record. Deploy to begin your service history.</div>
          )}
          <div className="flex flex-col gap-1 max-h-[220px] overflow-y-auto">
            {history.map((h) => (
              <div key={h.id} className={`hist-row ${h.won ? "win" : ""} flex items-center justify-between px-2 py-1.5 bg-white/[0.03] text-xs`}>
                <span className="uppercase tracking-wider text-white/60">{h.mode}</span>
                <span className={h.won ? "text-[var(--hazard)] font-bold" : "text-white/70"}>
                  {h.won ? "VICTORY" : `#${h.placement} OF ${h.totalTeams}`}
                </span>
                <span className="text-white/40">{h.kills} elims</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
