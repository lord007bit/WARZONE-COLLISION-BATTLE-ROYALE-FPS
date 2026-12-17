// ============================================================
// NETCODE — pure wire contract + maths for the online client
// ============================================================
//
// Nothing here touches `fetch`, `window`, `three` or React, so the room parsing,
// the event de-duplication and the peer interpolation can be verified head-less
// (`npm run verify:logic`) and reused by both the polling client and the 3-D
// peer renderer.
//
// The shapes below mirror `serializeRoom()` in `src/lib/mpServer.ts` — that is
// the server's authoritative wire format; this file is the client's strict read
// path for it. Every parser rejects junk instead of trusting it, because the
// room payload comes off the network.

/** Room lifecycle as the server reports it. */
export type RoomStatus = "lobby" | "in_match";

export type SquadModeWire = "solo" | "duo" | "squad";

/** One combatant in a room, human or not (`isHost` marks the host). */
export interface PeerWire {
  id: string;
  callsign: string;
  level: number;
  team: number;
  ready: boolean;
  isHost: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  armor: number;
  alive: boolean;
  downed: boolean;
  crouched: boolean;
  chute: "off" | "freefall" | "chute";
  weaponId: string;
  inVehicle: boolean;
  kills: number;
}

export interface RoomWire {
  id: string;
  code: string;
  name: string;
  mode: SquadModeWire;
  weather: string;
  botDifficulty: string;
  fillBots: boolean;
  seed: number;
  status: RoomStatus;
  maxPlayers: number;
  startedAt: number | null;
  nextSeq: number;
  players: PeerWire[];
}

/** One row of `GET /api/multiplayer?action=list`. */
export interface RoomSummaryWire {
  id: string;
  code: string;
  name: string;
  mode: SquadModeWire;
  weather: string;
  fillBots: boolean;
  status: RoomStatus;
  playerCount: number;
  maxPlayers: number;
}

/** The four event kinds the live client actually transmits. */
export const NET_EVENT_TYPES = ["shot", "hit", "kill", "grenade", "chat", "start"] as const;
export type NetEventType = (typeof NET_EVENT_TYPES)[number];

export interface NetEventWire {
  seq: number;
  from: string;
  type: NetEventType;
  data: Record<string, unknown>;
  t: number;
}

export interface SyncResponseWire {
  players: PeerWire[];
  events: NetEventWire[];
  seq: number;
  status: RoomStatus;
}

/** What a client sends to `/api/multiplayer` on every sync tick. */
export interface LocalStateWire {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  hp: number;
  armor: number;
  alive: boolean;
  downed: boolean;
  crouched: boolean;
  chute: "off" | "freefall" | "chute";
  weaponId: string;
  inVehicle: boolean;
  kills: number;
}

export const ROOM_CODE_LENGTH = 5;
/** Room codes use the same unambiguous alphabet as the server. */
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_CALLSIGN = 14;
const MAX_EVENT_BATCH = 12;

/* ----------------------------- primitives ------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** True for a syntactically valid 5-character room code (canonical casing). */
export function isRoomCode(value: string): boolean {
  if (value.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of value) if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  return true;
}

/** Uppercases and strips spaces so a pasted code always matches. */
export function normalizeRoomCode(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, "");
}

export function isNetEventType(value: unknown): value is NetEventType {
  return typeof value === "string" && (NET_EVENT_TYPES as readonly string[]).includes(value);
}

function parsePeer(raw: unknown): PeerWire | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  const chuteRaw = str(raw.chute, "off");
  const chute: PeerWire["chute"] = chuteRaw === "freefall" || chuteRaw === "chute" ? chuteRaw : "off";
  return {
    id,
    callsign: str(raw.callsign, "OPERATOR").slice(0, MAX_CALLSIGN).toUpperCase(),
    level: Math.max(1, Math.trunc(num(raw.level, 1))),
    team: Math.trunc(num(raw.team)),
    ready: bool(raw.ready),
    isHost: bool(raw.isHost),
    x: num(raw.x),
    y: num(raw.y),
    z: num(raw.z),
    yaw: num(raw.yaw),
    pitch: num(raw.pitch),
    hp: Math.max(0, Math.min(1000, num(raw.hp, 100))),
    armor: Math.max(0, Math.min(1000, num(raw.armor))),
    alive: bool(raw.alive, true),
    downed: bool(raw.downed),
    crouched: bool(raw.crouched),
    chute,
    weaponId: str(raw.weaponId, "p9"),
    inVehicle: bool(raw.inVehicle),
    kills: Math.max(0, Math.trunc(num(raw.kills))),
  };
}

function parseMode(raw: unknown): SquadModeWire {
  return raw === "duo" || raw === "squad" ? raw : "solo";
}

function parseStatus(raw: unknown): RoomStatus {
  return raw === "in_match" ? "in_match" : "lobby";
}

/** Strict read of a room payload; `null` when it is not a room at all. */
export function parseRoom(raw: unknown): RoomWire | null {
  if (!isRecord(raw)) return null;
  const code = str(raw.code);
  if (!code) return null;
  const players = Array.isArray(raw.players)
    ? raw.players.map(parsePeer).filter((p): p is PeerWire => p !== null)
    : [];
  return {
    id: str(raw.id, code),
    code,
    name: str(raw.name, `ROOM ${code}`),
    mode: parseMode(raw.mode),
    weather: str(raw.weather, "dynamic"),
    botDifficulty: str(raw.botDifficulty, "mixed"),
    fillBots: bool(raw.fillBots, true),
    seed: Math.trunc(num(raw.seed)),
    status: parseStatus(raw.status),
    maxPlayers: Math.max(1, Math.trunc(num(raw.maxPlayers, 16))),
    startedAt: typeof raw.startedAt === "number" && Number.isFinite(raw.startedAt) ? raw.startedAt : null,
    nextSeq: Math.max(1, Math.trunc(num(raw.nextSeq, 1))),
    players,
  };
}

/** Strict read of `GET /api/multiplayer?action=list`. */
export function parseRoomList(raw: unknown): RoomSummaryWire[] {
  const list = isRecord(raw) && Array.isArray(raw.rooms) ? raw.rooms : Array.isArray(raw) ? raw : [];
  const rooms: RoomSummaryWire[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const code = str(item.code);
    if (!code) continue;
    rooms.push({
      id: str(item.id, code),
      code,
      name: str(item.name, `ROOM ${code}`),
      mode: parseMode(item.mode),
      weather: str(item.weather, "dynamic"),
      fillBots: bool(item.fillBots, true),
      status: parseStatus(item.status),
      playerCount: Math.max(0, Math.trunc(num(item.playerCount))),
      maxPlayers: Math.max(1, Math.trunc(num(item.maxPlayers, 16))),
    });
  }
  return rooms.sort((a, b) => b.playerCount - a.playerCount || a.code.localeCompare(b.code));
}

function parseEvent(raw: unknown): NetEventWire | null {
  if (!isRecord(raw)) return null;
  const seq = Math.trunc(num(raw.seq, -1));
  if (seq < 0) return null;
  if (!isNetEventType(raw.type)) return null;
  return {
    seq,
    from: str(raw.from),
    type: raw.type,
    data: isRecord(raw.data) ? raw.data : {},
    t: num(raw.t),
  };
}

/** Strict read of a `sync` / `poll` response. */
export function parseSync(raw: unknown): SyncResponseWire | null {
  if (!isRecord(raw)) return null;
  if (!Array.isArray(raw.players)) return null;
  const players = raw.players.map(parsePeer).filter((p): p is PeerWire => p !== null);
  const events = Array.isArray(raw.events)
    ? raw.events.map(parseEvent).filter((e): e is NetEventWire => e !== null)
    : [];
  return {
    players,
    events,
    seq: Math.max(0, Math.trunc(num(raw.seq))),
    status: parseStatus(raw.status),
  };
}

/* ---------------------------- event cursor ----------------------------- */

export interface CursorResult {
  /** New, still-unseen events in ascending `seq` order. */
  events: NetEventWire[];
  /** Cursor to send on the next tick. Never moves backwards. */
  cursor: number;
}

/**
 * Filters a poll/sync event batch down to what this client has not seen.
 *
 * The server drops old events from a bounded ring buffer, so a batch can arrive
 * with gaps, duplicates or out of order. This keeps strictly increasing `seq`
 * values above the cursor, caps the batch (oldest first, so nothing is skipped)
 * and only advances the cursor to the highest accepted sequence.
 */
export function dedupeEvents(events: NetEventWire[], cursor: number, limit = MAX_EVENT_BATCH): CursorResult {
  const start = Number.isFinite(cursor) ? Math.max(0, Math.trunc(cursor)) : 0;
  const seen = new Set<number>();
  const accepted: NetEventWire[] = [];
  const sorted = [...events].sort((a, b) => a.seq - b.seq);
  for (const ev of sorted) {
    if (!Number.isFinite(ev.seq) || ev.seq <= start) continue;
    if (seen.has(ev.seq)) continue;
    seen.add(ev.seq);
    accepted.push(ev);
    if (accepted.length >= limit) break;
  }
  const next = accepted.length > 0
    ? Math.max(start, accepted[accepted.length - 1].seq)
    : Math.max(start, Number.isFinite(cursor) ? Math.trunc(cursor) : 0);
  return { events: accepted, cursor: next };
}

/* --------------------------- peer interpolation ------------------------ */

export interface Vec3Wire {
  x: number;
  y: number;
  z: number;
}

/**
 * Frame-rate independent smoothing factor for remote peers.
 *
 * `1 - e^(-rate * dt)` reaches ~63 % of the remaining error after `1/rate`
 * seconds and never overshoots, so a peer that teleports (respawn, parachute)
 * still settles without a visible snap after the first few frames.
 */
export function peerAlpha(dt: number, rate = 12): number {
  const d = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
  const r = Number.isFinite(rate) ? Math.max(0.001, rate) : 12;
  const a = 1 - Math.exp(-r * d);
  return Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 0;
}

/** Moves `from` toward `to` by `alpha` (0..1), returning a fresh vector. */
export function interpolatePosition(from: Vec3Wire, to: Vec3Wire, alpha: number): Vec3Wire {
  const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0;
  const mix = (f: number, t: number): number => {
    const value = f + (t - f) * a;
    return Number.isFinite(value) ? value : t;
  };
  return { x: mix(from.x, to.x), y: mix(from.y, to.y), z: mix(from.z, to.z) };
}

/** Shortest-arc angular interpolation in radians; always finite. */
export function lerpYaw(from: number, to: number, alpha: number): number {
  const a = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0;
  const f = Number.isFinite(from) ? from : 0;
  const t = Number.isFinite(to) ? to : 0;
  let delta = (t - f) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  const value = f + delta * a;
  return Number.isFinite(value) ? value : t;
}

/** Distance beyond which a peer is considered to have teleported (metres). */
export const PEER_SNAP_DISTANCE = 60;

/**
 * True when a peer moved so far between two syncs that interpolating would
 * drag the visual across the map: respawn, parachute deploy or a reconnect.
 */
export function peerTeleported(from: Vec3Wire, to: Vec3Wire): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  return !Number.isFinite(d) || d > PEER_SNAP_DISTANCE;
}

/* ------------------------------- room maths ---------------------------- */

/** Combatants a full lobby deploys (the same 60 the offline mode uses). */
export const MATCH_COMBATANTS = 60;

export function humanCount(room: Pick<RoomWire, "players"> | null): number {
  return room ? room.players.length : 0;
}

/** How many AI bots fill the remaining slots of an online match. */
export function botBackfill(humans: number, total = MATCH_COMBATANTS): number {
  const h = Math.max(0, Math.trunc(Number.isFinite(humans) ? humans : 0));
  return Math.max(0, Math.trunc(total) - h);
}

/** Ready/host summary the online lobby prints above the START button. */
export function roomReadiness(room: RoomWire | null): {
  humans: number;
  ready: number;
  allReady: boolean;
  canStart: boolean;
} {
  if (!room) return { humans: 0, ready: 0, allReady: false, canStart: false };
  const humans = room.players.length;
  const ready = room.players.filter((p) => p.ready).length;
  return {
    humans,
    ready,
    allReady: humans > 0 && ready === humans,
    canStart: room.status === "lobby" && humans > 0 && ready >= humans,
  };
}

/** Nameplate / killfeed tag. Humans are always labelled; bots never masquerade as humans. */
export function callsignTag(callsign: string, isHuman: boolean): string {
  const name = callsign.trim().toUpperCase().slice(0, MAX_CALLSIGN) || "OPERATOR";
  return isHuman ? `[HUMAN] ${name}` : name;
}

/** Validates the local state a client is about to publish. */
export function sanitizeLocalState(input: unknown): LocalStateWire | null {
  if (!isRecord(input)) return null;
  const chuteRaw = str(input.chute, "off");
  const chute: LocalStateWire["chute"] = chuteRaw === "freefall" || chuteRaw === "chute" ? chuteRaw : "off";
  return {
    x: num(input.x),
    y: num(input.y),
    z: num(input.z),
    yaw: num(input.yaw),
    pitch: num(input.pitch),
    hp: Math.max(0, Math.min(1000, num(input.hp, 100))),
    armor: Math.max(0, Math.min(1000, num(input.armor))),
    alive: bool(input.alive, true),
    downed: bool(input.downed),
    crouched: bool(input.crouched),
    chute,
    weaponId: str(input.weaponId, "p9").slice(0, 24),
    inVehicle: bool(input.inVehicle),
    kills: Math.max(0, Math.trunc(num(input.kills))),
  };
}
