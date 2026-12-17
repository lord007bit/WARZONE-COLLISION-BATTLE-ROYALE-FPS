// ============================================================
// Real-time in-memory Multiplayer Room & Matchmaking Store
// Works across real connected browser clients via HTTP sync.
// NEVER fabricates fake human players — bots are strictly local/labeled.
// ============================================================

export interface MpPlayer {
  id: string;
  callsign: string;
  level: number;
  team: number;
  ready: boolean;
  isHost: boolean;
  lastSeen: number;
  // live combat state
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

export interface MpEvent {
  seq: number;
  from: string;
  type: "shot" | "hit" | "kill" | "chat" | "ping" | "start" | "grenade";
  data: Record<string, unknown>;
  t: number;
}

export interface MpRoom {
  id: string;
  code: string;
  name: string;
  mode: "solo" | "duo" | "squad";
  weather: string;
  botDifficulty: string;
  fillBots: boolean;
  seed: number;
  status: "lobby" | "in_match";
  maxPlayers: number;
  createdAt: number;
  startedAt: number | null;
  players: Map<string, MpPlayer>;
  events: MpEvent[];
  nextSeq: number;
}

interface Store {
  rooms: Map<string, MpRoom>;
}

const g = globalThis as typeof globalThis & { __wcMpStore?: Store };
if (!g.__wcMpStore) {
  g.__wcMpStore = { rooms: new Map() };
}
const store = g.__wcMpStore;

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function makeCode(): string {
  let s = "";
  for (let i = 0; i < 5; i++) s += CHARS[Math.floor(Math.random() * CHARS.length)];
  return s;
}

export function pruneRooms() {
  const now = Date.now();
  for (const [id, room] of store.rooms) {
    for (const [pid, p] of room.players) {
      if (now - p.lastSeen > 22000) {
        room.players.delete(pid);
      }
    }
    if (room.players.size === 0 && now - room.createdAt > 15000) {
      store.rooms.delete(id);
      continue;
    }
    // reassign host if needed
    if (room.players.size > 0 && ![...room.players.values()].some((p) => p.isHost)) {
      const first = room.players.values().next().value;
      if (first) first.isHost = true;
    }
    // trim old events
    if (room.events.length > 200) {
      room.events = room.events.slice(-120);
    }
  }
}

function makePlayer(id: string, callsign: string, level: number, isHost: boolean, team: number): MpPlayer {
  return {
    id,
    callsign: (callsign || "OPERATOR").slice(0, 14).toUpperCase(),
    level: Math.max(1, Number(level) || 1),
    team,
    ready: isHost,
    isHost,
    lastSeen: Date.now(),
    x: 0,
    y: 260,
    z: 0,
    yaw: 0,
    pitch: 0,
    hp: 100,
    armor: 100,
    alive: true,
    downed: false,
    crouched: false,
    chute: "freefall",
    weaponId: "x16",
    inVehicle: false,
    kills: 0,
  };
}

function assignTeam(room: MpRoom): number {
  const size = room.mode === "solo" ? 1 : room.mode === "duo" ? 2 : 4;
  if (size === 1) {
    let t = 0;
    const used = new Set([...room.players.values()].map((p) => p.team));
    while (used.has(t)) t++;
    return t;
  }
  const counts = new Map<number, number>();
  for (const p of room.players.values()) counts.set(p.team, (counts.get(p.team) ?? 0) + 1);
  for (let t = 0; t < 32; t++) {
    if ((counts.get(t) ?? 0) < size) return t;
  }
  return 0;
}

export function serializeRoom(room: MpRoom) {
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    mode: room.mode,
    weather: room.weather,
    botDifficulty: room.botDifficulty,
    fillBots: room.fillBots,
    seed: room.seed,
    status: room.status,
    maxPlayers: room.maxPlayers,
    startedAt: room.startedAt,
    nextSeq: room.nextSeq,
    players: [...room.players.values()].map((p) => ({
      id: p.id,
      callsign: p.callsign,
      level: p.level,
      team: p.team,
      ready: p.ready,
      isHost: p.isHost,
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      pitch: p.pitch,
      hp: p.hp,
      armor: p.armor,
      alive: p.alive,
      downed: p.downed,
      crouched: p.crouched,
      chute: p.chute,
      weaponId: p.weaponId,
      inVehicle: p.inVehicle,
      kills: p.kills,
    })),
  };
}

export function listRooms() {
  pruneRooms();
  return [...store.rooms.values()]
    .filter((r) => r.status === "lobby" && r.players.size > 0)
    .map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      mode: r.mode,
      weather: r.weather,
      fillBots: r.fillBots,
      status: r.status,
      playerCount: r.players.size,
      maxPlayers: r.maxPlayers,
    }));
}

export function getRoom(idOrCode: string): MpRoom | undefined {
  pruneRooms();
  const key = idOrCode.trim().toUpperCase();
  return store.rooms.get(key) ?? [...store.rooms.values()].find((r) => r.code === key);
}

export function createRoom(opts: {
  playerId: string;
  callsign: string;
  level: number;
  mode: "solo" | "duo" | "squad";
  weather?: string;
  botDifficulty?: string;
  fillBots?: boolean;
}): MpRoom {
  pruneRooms();
  let code = makeCode();
  while (store.rooms.has(code)) code = makeCode();
  const room: MpRoom = {
    id: code,
    code,
    name: `${(opts.callsign || "OP").slice(0, 10).toUpperCase()}'S LOBBY`,
    mode: opts.mode,
    weather: opts.weather || "dynamic",
    botDifficulty: opts.botDifficulty || "mixed",
    fillBots: opts.fillBots ?? true,
    seed: Math.floor(Math.random() * 900000) + 100000,
    status: "lobby",
    maxPlayers: 16,
    createdAt: Date.now(),
    startedAt: null,
    players: new Map(),
    events: [],
    nextSeq: 1,
  };
  room.players.set(opts.playerId, makePlayer(opts.playerId, opts.callsign, opts.level, true, 0));
  store.rooms.set(code, room);
  return room;
}

export function joinRoom(code: string, playerId: string, callsign: string, level: number): MpRoom | { error: string } {
  const room = getRoom(code);
  if (!room) return { error: "Room not found" };
  if (room.players.has(playerId)) {
    const p = room.players.get(playerId)!;
    p.lastSeen = Date.now();
    p.callsign = (callsign || p.callsign).slice(0, 14).toUpperCase();
    return room;
  }
  if (room.status !== "lobby") return { error: "Match already in progress" };
  if (room.players.size >= room.maxPlayers) return { error: "Room is full" };
  const team = assignTeam(room);
  room.players.set(playerId, makePlayer(playerId, callsign, level, false, team));
  return room;
}

export function quickMatch(opts: {
  playerId: string;
  callsign: string;
  level: number;
  mode: "solo" | "duo" | "squad";
  weather?: string;
  botDifficulty?: string;
}): MpRoom {
  pruneRooms();
  const open = [...store.rooms.values()].find(
    (r) => r.status === "lobby" && r.mode === opts.mode && r.players.size < r.maxPlayers
  );
  if (open) {
    const res = joinRoom(open.code, opts.playerId, opts.callsign, opts.level);
    if (!("error" in res)) return res;
  }
  return createRoom({ ...opts, fillBots: true });
}

export function pushEvent(room: MpRoom, from: string, type: MpEvent["type"], data: Record<string, unknown>) {
  room.events.push({ seq: room.nextSeq++, from, type, data, t: Date.now() });
  if (room.events.length > 200) room.events = room.events.slice(-120);
}
