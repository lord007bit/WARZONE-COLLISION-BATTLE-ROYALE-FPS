// ============================================================
// Real-time networked multiplayer room store (server-side)
// Only real connected browser clients are ever stored here.
// AI bots are NEVER placed into room.players.
// ============================================================

export interface NetPlayerState {
  id: string;
  callsign: string;
  operatorId: string;
  team: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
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
  ready: boolean;
  lastSeen: number;
}

export type NetEventPayload =
  | {
      kind: "shot";
      fromId: string;
      ox: number; oy: number; oz: number;
      dx: number; dy: number; dz: number;
      weaponId: string;
      suppressed: boolean;
    }
  | {
      kind: "hit";
      fromId: string;
      fromName: string;
      targetId: string;
      damage: number;
      headshot: boolean;
      weaponName: string;
      ox: number; oz: number;
    }
  | {
      kind: "kill";
      killerId: string;
      killerName: string;
      victimId: string;
      victimName: string;
      weaponName: string;
      headshot: boolean;
    }
  | {
      kind: "ping";
      fromId: string;
      team: number;
      x: number; y: number; z: number;
      label: string;
    };

export interface NetEvent {
  seq: number;
  t: number;
  payload: NetEventPayload;
}

export interface RoomRecord {
  code: string;
  hostId: string;
  mode: "solo" | "duo" | "squad";
  weather: "dynamic" | "clear" | "dusk" | "rain" | "fog";
  botDifficulty: "mixed" | "recruit" | "regular" | "veteran";
  dropRule: "classic" | "loadout";
  fillBots: boolean;
  seed: number;
  status: "waiting" | "live" | "ended";
  createdAt: number;
  startedAt: number | null;
  maxHumans: number;
  players: Map<string, NetPlayerState>;
  events: NetEvent[];
  nextSeq: number;
}

export interface RoomSummary {
  code: string;
  hostId: string;
  hostCallsign: string;
  mode: RoomRecord["mode"];
  weather: RoomRecord["weather"];
  botDifficulty: RoomRecord["botDifficulty"];
  dropRule: RoomRecord["dropRule"];
  fillBots: boolean;
  seed: number;
  status: RoomRecord["status"];
  startedAt: number | null;
  humanCount: number;
  maxHumans: number;
  players: {
    id: string;
    callsign: string;
    operatorId: string;
    team: number;
    ready: boolean;
    alive: boolean;
    kills: number;
  }[];
}

const g = globalThis as typeof globalThis & { __wcRooms?: Map<string, RoomRecord> };
const rooms: Map<string, RoomRecord> = g.__wcRooms ?? new Map();
g.__wcRooms = rooms;

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const STALE_MS = 18_000;
const ROOM_TTL_MS = 35 * 60_000;

function makeCode(): string {
  for (let attempt = 0; attempt < 40; attempt++) {
    let s = "";
    for (let i = 0; i < 5; i++) s += CHARS[Math.floor(Math.random() * CHARS.length)];
    if (!rooms.has(s)) return s;
  }
  return String(Date.now()).slice(-5);
}

export function pruneRooms() {
  const now = Date.now();
  for (const [code, room] of rooms) {
    for (const [pid, p] of room.players) {
      if (now - p.lastSeen > STALE_MS) room.players.delete(pid);
    }
    if (room.players.size === 0 || now - room.createdAt > ROOM_TTL_MS) {
      rooms.delete(code);
      continue;
    }
    if (!room.players.has(room.hostId)) {
      const first = room.players.keys().next().value;
      if (first) room.hostId = first;
    }
    if (room.events.length > 240) {
      room.events.splice(0, room.events.length - 160);
    }
  }
}

export function summarizeRoom(room: RoomRecord): RoomSummary {
  const host = room.players.get(room.hostId);
  return {
    code: room.code,
    hostId: room.hostId,
    hostCallsign: host?.callsign ?? "HOST",
    mode: room.mode,
    weather: room.weather,
    botDifficulty: room.botDifficulty,
    dropRule: room.dropRule,
    fillBots: room.fillBots,
    seed: room.seed,
    status: room.status,
    startedAt: room.startedAt,
    humanCount: room.players.size,
    maxHumans: room.maxHumans,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      callsign: p.callsign,
      operatorId: p.operatorId,
      team: p.team,
      ready: p.ready,
      alive: p.alive,
      kills: p.kills,
    })),
  };
}

function assignTeam(room: RoomRecord, playerId: string, sameSquad = false): number {
  const existing = room.players.get(playerId);
  if (existing) return existing.team;
  const squadSize = room.mode === "solo" ? 1 : room.mode === "duo" ? 2 : 4;
  if (squadSize > 1 && sameSquad) {
    const counts = new Map<number, number>();
    for (const p of room.players.values()) counts.set(p.team, (counts.get(p.team) ?? 0) + 1);
    for (let t = 0; t < 24; t++) {
      if ((counts.get(t) ?? 0) < squadSize) return t;
    }
  }
  const used = new Set(Array.from(room.players.values()).map((p) => p.team));
  // In solo every human gets a distinct team (0, 100, 101...) so they fight each other cleanly
  for (let t = 100; t < 200; t++) {
    if (!used.has(t)) return t;
  }
  return 100 + room.players.size;
}

function makePlayer(id: string, callsign: string, operatorId: string, team: number): NetPlayerState {
  return {
    id,
    callsign: (callsign || "OPERATOR").slice(0, 16).toUpperCase(),
    operatorId: operatorId || "vanguard",
    team,
    x: 0, y: 240, z: 0,
    vx: 0, vy: 0, vz: 0,
    yaw: 0, pitch: 0,
    hp: 100, armor: 100,
    alive: true, downed: false, crouched: false,
    chute: "freefall",
    weaponId: "x16",
    inVehicle: false,
    kills: 0,
    ready: true,
    lastSeen: Date.now(),
  };
}

export function listRooms(): RoomSummary[] {
  pruneRooms();
  return Array.from(rooms.values())
    .filter((r) => r.status !== "ended")
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 16)
    .map(summarizeRoom);
}

export function createRoom(opts: {
  playerId: string;
  callsign: string;
  operatorId?: string;
  mode?: RoomRecord["mode"];
  weather?: RoomRecord["weather"];
  botDifficulty?: RoomRecord["botDifficulty"];
  dropRule?: RoomRecord["dropRule"];
  fillBots?: boolean;
}): RoomRecord {
  pruneRooms();
  const code = makeCode();
  const room: RoomRecord = {
    code,
    hostId: opts.playerId,
    mode: opts.mode ?? "solo",
    weather: opts.weather ?? "dynamic",
    botDifficulty: opts.botDifficulty ?? "mixed",
    dropRule: opts.dropRule ?? "classic",
    fillBots: opts.fillBots ?? true,
    seed: Math.floor(Math.random() * 900_000) + 100_000,
    status: "waiting",
    createdAt: Date.now(),
    startedAt: null,
    maxHumans: 16,
    players: new Map(),
    events: [],
    nextSeq: 1,
  };
  room.players.set(
    opts.playerId,
    makePlayer(opts.playerId, opts.callsign, opts.operatorId ?? "vanguard", 0)
  );
  rooms.set(code, room);
  return room;
}

export function joinRoom(
  code: string,
  playerId: string,
  callsign: string,
  operatorId = "vanguard",
  sameSquad = false
): { room?: RoomRecord; error?: string } {
  pruneRooms();
  const room = rooms.get(code.trim().toUpperCase());
  if (!room) return { error: "Room not found or expired." };
  if (!room.players.has(playerId)) {
    if (room.players.size >= room.maxHumans) return { error: "Room is full." };
    if (room.status === "ended") return { error: "Match has ended." };
    const team = assignTeam(room, playerId, sameSquad);
    room.players.set(playerId, makePlayer(playerId, callsign, operatorId, team));
  } else {
    const p = room.players.get(playerId)!;
    p.lastSeen = Date.now();
    p.callsign = (callsign || p.callsign).slice(0, 16).toUpperCase();
  }
  return { room };
}

export function quickMatch(opts: {
  playerId: string;
  callsign: string;
  operatorId?: string;
  mode: RoomRecord["mode"];
  weather?: RoomRecord["weather"];
  botDifficulty?: RoomRecord["botDifficulty"];
  dropRule?: RoomRecord["dropRule"];
}): RoomRecord {
  pruneRooms();
  for (const r of rooms.values()) {
    if (r.status === "waiting" && r.mode === opts.mode && r.players.size < r.maxHumans) {
      const res = joinRoom(r.code, opts.playerId, opts.callsign, opts.operatorId, opts.mode !== "solo");
      if (res.room) return res.room;
    }
  }
  return createRoom(opts);
}

export function getRoom(code: string): RoomRecord | undefined {
  pruneRooms();
  return rooms.get(code.trim().toUpperCase());
}

export function leaveRoom(code: string, playerId: string) {
  const room = rooms.get(code.trim().toUpperCase());
  if (!room) return;
  room.players.delete(playerId);
  if (room.players.size === 0) rooms.delete(room.code);
  else if (room.hostId === playerId) {
    const first = room.players.keys().next().value;
    if (first) room.hostId = first;
  }
}

export function pushEvent(room: RoomRecord, payload: NetEventPayload) {
  room.events.push({ seq: room.nextSeq++, t: Date.now(), payload });
  if (room.events.length > 240) room.events.splice(0, room.events.length - 160);
}
