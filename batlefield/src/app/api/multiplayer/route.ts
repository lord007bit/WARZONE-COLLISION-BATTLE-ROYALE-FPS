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

export async function GET(req: NextRequest) {
  const action = req.nextUrl.searchParams.get("action") || "list";
  if (action === "list") {
    return NextResponse.json({ rooms: listRooms() });
  }
  if (action === "poll") {
    const code = req.nextUrl.searchParams.get("code") || "";
    const playerId = req.nextUrl.searchParams.get("playerId") || "";
    const since = Number(req.nextUrl.searchParams.get("since") || "0");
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
    const body = await req.json();
    const action = String(body.action || "");
    const playerId = String(body.playerId || "");
    const callsign = String(body.callsign || "OPERATOR");
    const level = Number(body.level || 1);

    if (action === "create") {
      if (!playerId) return NextResponse.json({ error: "playerId required" }, { status: 400 });
      const room = createRoom({
        playerId,
        callsign,
        level,
        mode: body.mode === "duo" || body.mode === "squad" ? body.mode : "solo",
        weather: body.weather,
        botDifficulty: body.botDifficulty,
        fillBots: body.fillBots !== false,
      });
      return NextResponse.json({ room: serializeRoom(room) });
    }

    if (action === "join") {
      const res = joinRoom(String(body.code || ""), playerId, callsign, level);
      if ("error" in res) return NextResponse.json({ error: res.error }, { status: 400 });
      return NextResponse.json({ room: serializeRoom(res) });
    }

    if (action === "quickmatch") {
      const room = quickMatch({
        playerId,
        callsign,
        level,
        mode: body.mode === "duo" || body.mode === "squad" ? body.mode : "solo",
        weather: body.weather,
        botDifficulty: body.botDifficulty,
      });
      return NextResponse.json({ room: serializeRoom(room) });
    }

    const room = getRoom(String(body.code || ""));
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
      if (typeof body.weather === "string") room.weather = body.weather;
      if (typeof body.botDifficulty === "string") room.botDifficulty = body.botDifficulty;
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
      const s = body.state || {};
      if (typeof s.x === "number") me.x = s.x;
      if (typeof s.y === "number") me.y = s.y;
      if (typeof s.z === "number") me.z = s.z;
      if (typeof s.yaw === "number") me.yaw = s.yaw;
      if (typeof s.pitch === "number") me.pitch = s.pitch;
      if (typeof s.hp === "number") me.hp = s.hp;
      if (typeof s.armor === "number") me.armor = s.armor;
      if (typeof s.alive === "boolean") me.alive = s.alive;
      if (typeof s.downed === "boolean") me.downed = s.downed;
      if (typeof s.crouched === "boolean") me.crouched = s.crouched;
      if (s.chute === "off" || s.chute === "freefall" || s.chute === "chute") me.chute = s.chute;
      if (typeof s.weaponId === "string") me.weaponId = s.weaponId;
      if (typeof s.inVehicle === "boolean") me.inVehicle = s.inVehicle;
      if (typeof s.kills === "number") me.kills = s.kills;

      if (Array.isArray(body.events)) {
        for (const ev of body.events.slice(0, 12)) {
          if (ev && typeof ev.type === "string") {
            pushEvent(room, playerId, ev.type, ev.data || {});
          }
        }
      }
      const since = Number(body.since || 0);
      const events = room.events.filter((e) => e.seq > since && e.from !== playerId);
      return NextResponse.json({
        players: serializeRoom(room).players.filter((p) => p.id !== playerId),
        events,
        seq: room.nextSeq - 1,
        status: room.status,
      });
    }

    if (action === "event") {
      pushEvent(room, playerId, body.type, body.data || {});
      return NextResponse.json({ ok: true, seq: room.nextSeq - 1 });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
}
