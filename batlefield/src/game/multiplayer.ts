// ============================================================
// MULTIPLAYER CLIENT — HTTP polling transport for real rooms
// ============================================================
//
// The backend (`/api/multiplayer` + `src/lib/mpServer.ts`) is a per-process
// in-memory room store behind plain HTTP. This client is the only place that
// talks to it, so the rest of the app sees a small, typed surface:
//
//   list() / create() / join() / quickMatch()   lobby actions
//   setReady() / configure() / start()          host + ready flow
//   beginSync(supplier) / stopSync()            ~8 Hz in-match state exchange
//   queueEvent(type, data)                      batched combat events
//   leave() / dispose()                         clean disconnect
//
// Rules it keeps:
//  - one in-flight request per endpoint: a slow network can never build a queue;
//  - every request is abortable, and `dispose()` aborts everything in flight;
//  - the sync interval is created exactly once and always cleared;
//  - a closed room (404) or a leaving peer is reported, never retried forever;
//  - nothing is faked: peers are whatever the server says they are.

import {
  dedupeEvents,
  normalizeRoomCode,
  parseRoom,
  parseRoomList,
  parseSync,
  sanitizeLocalState,
  type LocalStateWire,
  type NetEventType,
  type NetEventWire,
  type PeerWire,
  type RoomStatus,
  type RoomSummaryWire,
  type RoomWire,
  type SquadModeWire,
  type SyncResponseWire,
} from "@/lib/netcode";

/** Sync cadence: 8 Hz is the documented target (125 ms). */
export const SYNC_INTERVAL_MS = 125;
/** A sync older than this is treated as a timeout and re-requested. */
const REQUEST_TIMEOUT_MS = 6000;
/** Consecutive failures tolerated before the client reports a connection loss. */
const MAX_CONSECUTIVE_FAILURES = 4;

export interface MultiplayerIdentity {
  id: string;
  callsign: string;
  level: number;
}

export interface MultiplayerSnapshot {
  room: RoomWire | null;
  peers: PeerWire[];
  pingMs: number;
  /** True while a sync loop is running. */
  syncing: boolean;
  /** Human-readable transport problem, or null. */
  error: string | null;
}

export interface MultiplayerHandlers {
  /** Room state changed (lobby list, ready states, start). */
  onRoom?: (room: RoomWire | null) => void;
  /** Fresh peer positions + measured round-trip time. */
  onPeers?: (peers: PeerWire[], pingMs: number) => void;
  /** Remote combat events, already de-duplicated and ordered. */
  onEvents?: (events: NetEventWire[]) => void;
  /** Transport error / room closed. */
  onError?: (message: string) => void;
}

interface SyncRequest {
  code: string;
  playerId: string;
  since: number;
  state: LocalStateWire | null;
  events: { type: NetEventType; data: Record<string, unknown> }[];
}

export class MultiplayerClient {
  private identity: MultiplayerIdentity | null = null;
  private handlers: MultiplayerHandlers;
  private room: RoomWire | null = null;
  private peers: PeerWire[] = [];
  private pingMs = 0;
  private cursor = 0;
  private syncing = false;
  private disposed = false;
  private consecutiveFailures = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stateSupplier: (() => LocalStateWire | null) | null = null;
  private outbox: { type: NetEventType; data: Record<string, unknown> }[] = [];
  private inFlight = new Map<string, AbortController>();

  constructor(handlers: MultiplayerHandlers = {}) {
    this.handlers = handlers;
  }

  /* ------------------------------- identity ----------------------------- */

  setIdentity(identity: MultiplayerIdentity) {
    this.identity = identity;
  }

  setHandlers(handlers: MultiplayerHandlers) {
    this.handlers = handlers;
  }

  get roomCode(): string | null {
    return this.room?.code ?? null;
  }

  get playerId(): string | null {
    return this.identity?.id ?? null;
  }

  get currentRoom(): RoomWire | null {
    return this.room;
  }

  snapshot(): MultiplayerSnapshot {
    return {
      room: this.room,
      peers: this.peers,
      pingMs: this.pingMs,
      syncing: this.syncing,
      error: null,
    };
  }

  /* -------------------------------- transport --------------------------- */

  private abortController(tag: string): AbortController {
    this.inFlight.get(tag)?.abort();
    const controller = new AbortController();
    this.inFlight.set(tag, controller);
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    controller.signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
    return controller;
  }

  private release(tag: string) {
    this.inFlight.delete(tag);
  }

  private async request<T>(
    tag: string,
    url: string,
    init?: RequestInit,
    parse?: (raw: unknown) => T | null,
  ): Promise<T | null> {
    if (this.disposed) return null;
    const controller = this.abortController(tag);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
      if (!res.ok) {
        if (res.status === 404 && tag === "sync") this.handleRoomClosed();
        return null;
      }
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        return null;
      }
      return parse ? parse(body) : (body as T);
    } catch {
      // Abort (timeout / dispose) and network failures land here by design.
      return null;
    } finally {
      this.release(tag);
    }
  }

  private fail(message: string) {
    if (this.disposed) return;
    this.handlers.onError?.(message);
  }

  private handleRoomClosed() {
    this.stopSync();
    this.room = null;
    this.peers = [];
    this.handlers.onRoom?.(null);
    this.fail("Room closed");
  }

  private requireIdentity(): MultiplayerIdentity | null {
    if (!this.identity) {
      this.fail("No operator identity");
      return null;
    }
    return this.identity;
  }

  /* --------------------------------- lobby ------------------------------ */

  async list(): Promise<RoomSummaryWire[]> {
    const rooms = await this.request<RoomSummaryWire[]>("list", "/api/multiplayer?action=list", undefined, parseRoomList);
    return rooms ?? [];
  }

  private async post(body: Record<string, unknown>, tag: string): Promise<RoomWire | null> {
    return this.request<RoomWire>(tag, "/api/multiplayer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, (raw) => {
      if (typeof raw !== "object" || raw === null) return null;
      const record = raw as Record<string, unknown>;
      return parseRoom(record.room);
    });
  }

  private adopt(room: RoomWire | null): RoomWire | null {
    if (!room) {
      this.fail("Could not join that room");
      return null;
    }
    this.room = room;
    this.cursor = Math.max(0, room.nextSeq - 1);
    this.handlers.onRoom?.(room);
    return room;
  }

  async create(mode: SquadModeWire, weather?: string): Promise<RoomWire | null> {
    const id = this.requireIdentity();
    if (!id) return null;
    const room = await this.post({
      action: "create",
      playerId: id.id,
      callsign: id.callsign,
      level: id.level,
      mode,
      weather,
    }, "create");
    return this.adopt(room);
  }

  async join(codeInput: string): Promise<RoomWire | null> {
    const id = this.requireIdentity();
    if (!id) return null;
    const code = normalizeRoomCode(codeInput);
    const room = await this.post({
      action: "join",
      code,
      playerId: id.id,
      callsign: id.callsign,
      level: id.level,
    }, "join");
    return this.adopt(room);
  }

  async quickMatch(mode: SquadModeWire): Promise<RoomWire | null> {
    const id = this.requireIdentity();
    if (!id) return null;
    const room = await this.post({
      action: "quickmatch",
      playerId: id.id,
      callsign: id.callsign,
      level: id.level,
      mode,
    }, "quickmatch");
    return this.adopt(room);
  }

  async setReady(ready: boolean): Promise<void> {
    const id = this.requireIdentity();
    const code = this.room?.code;
    if (!id || !code) return;
    const room = await this.post({ action: "ready", code, playerId: id.id, ready }, "ready");
    if (room) this.adoptRoomState(room);
  }

  async configure(patch: { mode?: SquadModeWire; fillBots?: boolean; weather?: string }): Promise<void> {
    const id = this.requireIdentity();
    const code = this.room?.code;
    if (!id || !code) return;
    const room = await this.post({ action: "config", code, playerId: id.id, ...patch }, "config");
    if (room) this.adoptRoomState(room);
  }

  /** Host action: starts the match and returns the seeded room. */
  async start(): Promise<RoomWire | null> {
    const id = this.requireIdentity();
    const code = this.room?.code;
    if (!id || !code) return null;
    const room = await this.post({ action: "start", code, playerId: id.id }, "start");
    if (!room) {
      this.fail("Only the host can start the match");
      return null;
    }
    this.adoptRoomState(room);
    return room;
  }

  /**
   * Lightweight lobby poll: refreshes the room (ready states, status, seed)
   * without touching the in-match event cursor.
   */
  async poll(): Promise<RoomWire | null> {
    const code = this.room?.code;
    const id = this.identity?.id;
    if (!code || !id) return null;
    const url = `/api/multiplayer?action=poll&code=${encodeURIComponent(code)}&playerId=${encodeURIComponent(id)}&since=${this.cursor}`;
    const room = await this.request<RoomWire>("poll", url, undefined, (raw) => {
      if (typeof raw !== "object" || raw === null) return null;
      return parseRoom((raw as Record<string, unknown>).room);
    });
    if (!room) return null;
    this.adoptRoomState(room);
    return room;
  }

  /** Refreshes the lobby view without resetting the event cursor. */
  private adoptRoomState(room: RoomWire) {
    this.room = room;
    this.handlers.onRoom?.(room);
  }

  /* --------------------------------- sync ------------------------------- */

  /**
   * Starts the ~8 Hz exchange.
   *
   * `supplier` is called on every tick and must return the local combat state
   * (or null while the engine is not on the field yet — the server then keeps
   * the last known state).
   */
  beginSync(supplier: () => LocalStateWire | null) {
    if (this.disposed) return;
    this.stopSync();
    this.stateSupplier = supplier;
    this.syncing = true;
    this.consecutiveFailures = 0;
    this.timer = setInterval(() => {
      void this.tick();
    }, SYNC_INTERVAL_MS);
  }

  stopSync() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.syncing = false;
    this.stateSupplier = null;
    this.inFlight.get("sync")?.abort();
  }

  /** Queues a combat event for the next sync tick (bounded batch). */
  queueEvent(type: NetEventType, data: Record<string, unknown> = {}) {
    if (!this.syncing || this.disposed) return;
    if (this.outbox.length >= 12) return;
    this.outbox.push({ type, data });
  }

  private async tick() {
    if (this.disposed || !this.room || !this.identity) return;
    // A slow round trip must not stack requests: skip this tick instead.
    if (this.inFlight.has("sync")) return;

    const supplier = this.stateSupplier;
    const rawState = supplier ? supplier() : null;
    const state = rawState ? sanitizeLocalState(rawState) : null;
    const events = this.outbox;
    this.outbox = [];

    const body: SyncRequest = {
      code: this.room.code,
      playerId: this.identity.id,
      since: this.cursor,
      state,
      events,
    };

    const started = typeof performance !== "undefined" ? performance.now() : Date.now();
    const sync = await this.request<SyncResponseWire>("sync", "/api/multiplayer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "sync", ...body }),
    }, parseSync);
    const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - started;

    if (!sync) {
      this.consecutiveFailures += 1;
      if (this.consecutiveFailures === MAX_CONSECUTIVE_FAILURES) {
        this.fail("Connection unstable — retrying");
      }
      if (this.consecutiveFailures > MAX_CONSECUTIVE_FAILURES * 3) this.handleRoomClosed();
      return;
    }

    this.consecutiveFailures = 0;
    this.pingMs = Math.round(Math.max(0, Math.min(5000, elapsed)));
    this.peers = sync.players;

    const deduped = dedupeEvents(sync.events, this.cursor);
    this.cursor = deduped.cursor;

    this.handlers.onPeers?.(sync.players, this.pingMs);
    if (deduped.events.length > 0) this.handlers.onEvents?.(deduped.events);

    if (this.room.status !== sync.status) {
      this.room = { ...this.room, status: sync.status as RoomStatus };
      this.handlers.onRoom?.(this.room);
    }
  }

  /* ------------------------------- teardown ----------------------------- */

  /** Leaves the room (best effort) and stops every background activity. */
  async leave(): Promise<void> {
    const code = this.room?.code;
    const id = this.identity?.id;
    this.stopSync();
    this.room = null;
    this.peers = [];
    this.outbox = [];
    if (!code || !id) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      await fetch("/api/multiplayer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "leave", code, playerId: id }),
        signal: controller.signal,
        keepalive: true,
      });
    } catch {
      // Leaving is best effort: the server prunes stale players anyway.
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Full teardown: aborts in-flight requests and clears the interval. */
  dispose() {
    this.disposed = true;
    this.stopSync();
    for (const controller of this.inFlight.values()) controller.abort();
    this.inFlight.clear();
    this.outbox = [];
    this.peers = [];
    this.room = null;
  }
}
