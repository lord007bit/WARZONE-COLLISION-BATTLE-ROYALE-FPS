import { NextRequest, NextResponse } from "next/server";
import {
  createRoom,
  getRoom,
  joinRoom,
  listRooms,
  pushEvent,
  quickMatch,
  serializeRoom,
} from "@/lib/mpServer";

export const dynamic = "force-dynamic";

/** Only these event kinds are accepted from a client. */
const EVENT_TYPES = new Set(["shot", "hit", "kill", "grenade", "chat"]);
const MAX_CALLSIGN = 14;
const MAX_PLAYER_ID = 64;
const MAX_EVENT_DATA_CHARS = 400;

function str(value: unknown, fallback = "", max = 64): string {
  const s = typeof value === "string" ? value.trim() : "";
  return (s || fallback).slice(0, max);
}

/**
 * A finite number inside a range, or `null`.
 *
 * Wired state used to accept any `typeof === "number"`, which let `NaN` /
 * `Infinity` into the room — and `JSON.stringify(NaN)` is `null`, so every other
 * client would read the peer at 0,0,0. Anything non-finite is now rejected.
 */
function num(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, value));
}

function mode(value: unknown): "solo" | "duo" | "squad" {
  return value === "duo" || value === "squad" ? value : "solo";
}

export async function GET(req: NextRequest) {
  const action = req.nextUrl.searchParams.get("action") || "list";
  if (action === "list") {
    return NextResponse.json({ rooms: listRooms() });
  }
  if (action === "poll") {
    const code = req.nextUrl.searchParams.get("code") || "";
    const playerId = req.nextUrl.searchParams.get("playerId") || "";
    const rawSince = Number(req.nextUrl.searchParams.get("since") || "0");
    const since = Number.isFinite(rawSince) ? Math.max(0, Math.trunc(rawSince)) : 0;
    const room = getRoom(code);
    if (!room) return NextResponse.json({ error: "Room closed" }, { status: 404 });
    const me = room.players.get(playerId);
    if (me) me.lastSeen = Date.now();
    const events = room.events.filter((e) => e.seq > since && e.from !== playerId);
    return NextResponse.json({ room: serializeRoom(room), events, seq: room.nextSeq - 1 });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = str(body.action, "", 24);
    const playerId = str(body.playerId, "", MAX_PLAYER_ID);
    const callsign = (str(body.callsign, "OPERATOR", MAX_CALLSIGN) || "OPERATOR").toUpperCase();
    const level = num(body.level, 1, 100) ?? 1;

    if (action === "create") {
      if (!playerId) return NextResponse.json({ error: "playerId required" }, { status: 400 });
      const room = createRoom({
        playerId,
        callsign,
        level,
        mode: mode(body.mode),
        weather: str(body.weather, "dynamic", 16),
        botDifficulty: typeof body.botDifficulty === "string" ? str(body.botDifficulty, "mixed", 16) : undefined,
        fillBots: body.fillBots !== false,
      });
      return NextResponse.json({ room: serializeRoom(room) });
    }

    if (action === "join") {
      const res = joinRoom(str(body.code, "", 12).toUpperCase(), playerId, callsign, level);
      if ("error" in res) return NextResponse.json({ error: res.error }, { status: 400 });
      return NextResponse.json({ room: serializeRoom(res) });
    }

    if (action === "quickmatch") {
      const room = quickMatch({
        playerId,
        callsign,
        level,
        mode: mode(body.mode),
        weather: str(body.weather, "dynamic", 16),
        botDifficulty: typeof body.botDifficulty === "string" ? str(body.botDifficulty, "mixed", 16) : undefined,
      });
      return NextResponse.json({ room: serializeRoom(room) });
    }

    const room = getRoom(str(body.code, "", 12));
    if (!room) return NextResponse.json({ error: "Room not found" }, { status: 404 });

    if (action === "leave") {
      room.players.delete(playerId);
      return NextResponse.json({ ok: true });
    }

    const me = room.players.get(playerId);
    if (!me) return NextResponse.json({ error: "Not in room" }, { status: 403 });
    me.lastSeen = Date.now();

    if (action === "ready") {
      me.ready = Boolean(body.ready);
      return NextResponse.json({ room: serializeRoom(room) });
    }

    if (action === "config" && me.isHost) {
      if (body.mode === "solo" || body.mode === "duo" || body.mode === "squad") room.mode = body.mode;
      if (typeof body.fillBots === "boolean") room.fillBots = body.fillBots;
      if (typeof body.weather === "string") room.weather = str(body.weather, room.weather, 16);
      if (typeof body.botDifficulty === "string") room.botDifficulty = str(body.botDifficulty, room.botDifficulty, 16);
      return NextResponse.json({ room: serializeRoom(room) });
    }

    if (action === "start" && me.isHost) {
      room.status = "in_match";
      room.startedAt = Date.now();
      room.seed = Math.floor(Math.random() * 900000) + 100000;
      for (const p of room.players.values()) {
        p.alive = true;
        p.downed = false;
        p.hp = 100;
        p.armor = 100;
        p.kills = 0;
      }
      pushEvent(room, playerId, "start", { seed: room.seed, mode: room.mode, weather: room.weather });
      return NextResponse.json({ room: serializeRoom(room) });
    }

    if (action === "sync") {
      const s = body.state && typeof body.state === "object" && !Array.isArray(body.state)
        ? body.state as Record<string, unknown>
        : {};
      // Every numeric field is range-checked; only finite values are stored, so
      // a bogus client cannot inject NaN/Infinity into the shared room state.
      const x = num(s.x, -4000, 4000); if (x !== null) me.x = x;
      const y = num(s.y, -500, 2000); if (y !== null) me.y = y;
      const z = num(s.z, -4000, 4000); if (z !== null) me.z = z;
      const yaw = num(s.yaw, -Math.PI * 8, Math.PI * 8); if (yaw !== null) me.yaw = yaw;
      const pitch = num(s.pitch, -Math.PI, Math.PI); if (pitch !== null) me.pitch = pitch;
      const hp = num(s.hp, 0, 1000); if (hp !== null) me.hp = hp;
      const armor = num(s.armor, 0, 1000); if (armor !== null) me.armor = armor;
      if (typeof s.alive === "boolean") me.alive = s.alive;
      if (typeof s.downed === "boolean") me.downed = s.downed;
      if (typeof s.crouched === "boolean") me.crouched = s.crouched;
      if (s.chute === "off" || s.chute === "freefall" || s.chute === "chute") me.chute = s.chute;
      if (typeof s.weaponId === "string") me.weaponId = str(s.weaponId, me.weaponId, 24);
      if (typeof s.inVehicle === "boolean") me.inVehicle = s.inVehicle;
      const kills = num(s.kills, 0, 1000); if (kills !== null) me.kills = Math.trunc(kills);

      if (Array.isArray(body.events)) {
        for (const ev of body.events.slice(0, 12)) {
          if (!ev || typeof ev !== "object") continue;
          const record = ev as Record<string, unknown>;
          const type = str(record.type, "", 16);
          if (!EVENT_TYPES.has(type)) continue;
          const data = record.data && typeof record.data === "object" && !Array.isArray(record.data)
            ? record.data as Record<string, unknown>
            : {};
          // Bound the payload so a client cannot stuff the room's ring buffer.
          let serialized = "";
          try {
            serialized = JSON.stringify(data);
          } catch {
            continue;
          }
          if (serialized.length > MAX_EVENT_DATA_CHARS) continue;
          pushEvent(room, playerId, type as "shot" | "hit" | "kill" | "grenade" | "chat", data);
        }
      }
      const rawSince = Number(body.since ?? 0);
      const since = Number.isFinite(rawSince) ? Math.max(0, Math.trunc(rawSince)) : 0;
      const events = room.events.filter((e) => e.seq > since && e.from !== playerId);
      return NextResponse.json({
        players: serializeRoom(room).players.filter((p) => p.id !== playerId),
        events,
        seq: room.nextSeq - 1,
        status: room.status,
      });
    }

    if (action === "event") {
      const type = str(body.type, "", 16);
      if (!EVENT_TYPES.has(type)) return NextResponse.json({ error: "Unknown event type" }, { status: 400 });
      const data = body.data && typeof body.data === "object" && !Array.isArray(body.data)
        ? body.data as Record<string, unknown>
        : {};
      pushEvent(room, playerId, type as "shot" | "hit" | "kill" | "grenade" | "chat", data);
      return NextResponse.json({ ok: true, seq: room.nextSeq - 1 });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
}
