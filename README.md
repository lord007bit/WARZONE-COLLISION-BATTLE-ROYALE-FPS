# WARZONE COLLISION — Battle Royale FPS

A playable first-person military battle royale that runs in the browser: an island of
downtown blocks, an industrial port, a military base, an underground bunker, pine forest,
airport and coastal high ground; 60 combatants; plane insertion and parachute; loot, weapon
rarity, attachments, armour and healing; a seven-phase collapsing safe zone; ground
vehicles; contracts; supply drops; squad down/revive; spectator camera; XP progression and
a settings/career layer.

Built with **Next.js 16** (App Router, Turbopack), **React 19**, **three.js** and optional
**PostgreSQL** (Drizzle ORM) for persistence. All art, geometry, audio and textures are
generated procedurally in code — there are no external model, texture or sound assets.

> **Project status:** Phase 0 (build recovery) is complete and verified. The repository was
> taken over mid-development; the full forensic audit, feature status and the ordered
> roadmap live in [`REPOSITORY_AUDIT.md`](REPOSITORY_AUDIT.md), [`COMPLETION_TRACKER.md`](COMPLETION_TRACKER.md)
> and [`RECOVERY_PLAN.md`](RECOVERY_PLAN.md). Read those before changing gameplay code.

---

## Requirements

| Tool | Version | Notes |
|---|---|---|
| Node.js | **20.9+** (22 LTS recommended) | `package.json#engines` enforces this |
| npm | 10+ | a `package-lock.json` is committed |
| PostgreSQL | 14+ *(optional)* | only for persistent profiles, match history and leaderboards |
| Browser | WebGL2 + Pointer Lock + Web Audio | desktop Chrome/Edge/Firefox/Safari 16+ |

The game runs **without a database**. See [Offline mode](#offline-mode).

---

## Quick start

```bash
cd batlefield
npm ci            # or: npm install
npm run dev       # http://localhost:3000
```

That is the whole setup for offline play: no `.env`, no database, no API keys.

### With a database (persistent progression + leaderboard)

```bash
cd batlefield
cp .env.example .env          # then edit DATABASE_URL for your instance
npm run db:push               # create/update the schema from src/db/schema.ts
# or, if you prefer versioned migrations:
npm run db:migrate            # applies drizzle/*.sql in order
npm run dev
```

`DATABASE_URL` is read by both the Next.js API routes (`src/db/index.ts`) and
drizzle-kit (`drizzle.config.ts`). **No credentials are committed.** `db:push` and
`db:migrate` are both verified against PostgreSQL; the checked-in migration
`drizzle/0000_tranquil_speed.sql` creates the same schema `db:push` does. Every schema change is
additive (new columns carry defaults), so applying it to an existing database never rewrites rows.
`db:generate` works without `DATABASE_URL` because it only reads `src/db/schema.ts`.

### Production build

```bash
cd batlefield
npm run build
npm start
```

The build is fully offline-capable: fonts are self-hosted (see
[`batlefield/public/fonts/README.md`](batlefield/public/fonts/README.md)) and no asset is
fetched at build time.

### Previewing through a proxy or tunnel

`next dev` answers cross-origin requests to its dev-only assets and hot-reload socket with
HTTP 403. If you open the dev server through a proxy (for example an Arena preview URL
`https://<port>-<sandbox>.e2b.app`), allow that origin:

```bash
ALLOWED_DEV_ORIGINS="*.e2b.app" npm run dev
```

`*.e2b.app` is the default, so the Arena preview works without configuration; set
`ALLOWED_DEV_ORIGINS` to a comma-separated list for any other proxy domain. Development
only — it has no effect on `next build` / `next start`.

---

## Scripts

Run from `batlefield/`.

| Script | Command | Purpose |
|---|---|---|
| `dev` | `next dev` | Development server with hot reload |
| `build` | `next build` | Production build (includes type checking) |
| `start` | `next start` | Serve the production build |
| `typecheck` | `tsc --noEmit` | Strict TypeScript check across the app |
| `lint` | `eslint .` | ESLint (flat config, Next core-web-vitals) |
| `db:push` | `drizzle-kit push` | Apply `src/db/schema.ts` to the database |
| `db:generate` | `drizzle-kit generate` | Write SQL migrations to `drizzle/` (no database needed) |
| `db:migrate` | `drizzle-kit migrate` | Apply the committed migrations in order |
| `db:studio` | `drizzle-kit studio` | Browse tables |
| `verify:logic` | `tsx scripts/verify-logic.ts` | Head-less proof of placement, XP, career rollups, contracts and settings (31 checks) |
| `smoke` | `node smoke.mjs` | Playwright walkthrough that captures lobby → match screenshots |

---

## Controls

| Input | Action |
|---|---|
| `W A S D` | Move |
| `Shift` | Sprint |
| `Space` | Jump / deploy parachute / jump from the plane |
| `Mouse` (hold `LMB`) | Fire |
| `RMB` (hold) | Aim down sights |
| `R` | Reload |
| `1` `2` `3` | Primary / secondary / sidearm |
| `4` `5` `6` | Armour plate / bandage / medkit |
| `G` | Throw frag grenade |
| `E` | Loot / interact |
| `F` | Enter or exit vehicle — revive a downed squadmate |
| `M` | Tactical map |
| `C` / `Ctrl` | Crouch |
| `Esc` | Pause / resume — available in **every** phase (infil, drop, combat, spectate) |
| `Q` / `E` or `←` / `→` | While spectating: cycle through living squadmates |
| `M` | Tactical map (any phase) |

### If pointer lock is unavailable

Inside a sandboxed iframe (embedded previews) the browser can refuse pointer lock. The game detects
that three ways — the API is missing, the request is rejected, or no lock arrives within 1.5 s — and
switches to a **drag-to-look** fallback: hold any mouse button and move to aim, `LMB` still fires,
`RMB` still aims. A one-line hint on the HUD shows which mode is active, and the simulation never
stalls. Mouse capture returns to native pointer lock automatically whenever the browser allows it.

---

## Offline mode

If `DATABASE_URL` is unset — or PostgreSQL is unreachable — the app degrades cleanly
instead of failing:

| Endpoint | Offline response |
|---|---|
| `GET /api/profile` | `200 { profile: null, history: [], offline: true }` |
| `POST /api/profile` | `200 { ok: false, offline: true }` |
| `POST /api/matches` | `200 { ok: false, offline: true }` |
| `GET /api/leaderboard` | `200 { entries: [], offline: true }` |
| `GET /api/health` | `503 { ok: false, configured: false }` |

`GET /api/profile` requires `?id=`: a request without one is a `400` in both modes (the client
always sends the id it generated on first launch).

The client keeps a local profile id, callsign and settings in `localStorage`, so the game is
fully playable. A finished match is rolled up locally with exactly the same function the API uses
(`src/lib/progression.ts`), then queued in `localStorage` under `wc_match_queue` with a stable
`clientMatchId`. The queue is replayed automatically when the API is reachable again — on load, on
the browser `online` event, and after each successful match — and `POST /api/matches` deduplicates
on that id, so a retry can never double-count a match. Payloads the API permanently rejects are
dropped instead of being retried forever.

---

## Architecture

```
batlefield/
  src/app/                 App Router: layout, page, global styles, API routes
  src/components/          React UI: lobby, HUD, map, end screen, settings
  src/game/                Simulation + rendering engine (live)
  src/db/                  Drizzle schema and lazy PostgreSQL access
  src/lib/                 Multiplayer room store, leaderboard wire types
  public/fonts/            Self-hosted WOFF2 fonts + licences
  src/engine/              QUARANTINED second-generation rewrite (see below)
```

### Live engine (`src/game/`)

| Module | Responsibility |
|---|---|
| `game.ts` | Match orchestration, phases, combat resolution, HUD emission, tactical map |
| `world.ts` | Island terrain, POIs, merged/instanced geometry, spawn tables |
| `player.ts` | Movement, collision, weapon state machine, recoil, heals, bleedout |
| `bots.ts` | AI states (loot/rotate/engage/flee/heal/revive), three difficulty tiers |
| `loot.ts`, `vehicles.ts`, `zone.ts` | Loot rolls, ground vehicles, collapsing safe zone |
| `viewmodel.ts`, `particles.ts`, `sky.ts`, `audio.ts` | First-person weapon animation, FX, weather, procedural sound |
| `weaponsData.ts`, `types.ts`, `utils.ts` | Weapon/attachment data, shared types, math |
| `placement.ts`, `contracts.ts` | Pure ranking maths and contract definitions/progression (no three.js, unit-testable) |
| `controls.ts` | Pointer-lock acquisition with the drag-to-look fallback |
| `capabilities.ts` | WebGL 2 probe and the typed initialisation error |

Shared, framework-free logic used by both the client and the API lives in `src/lib/`:
`progression.ts` (XP curve + career rollup), `validation.ts` (payload reader), `settings.ts`
(settings validation), `matchQueue.ts` (offline queue), `matches.ts` / `profile.ts` /
`leaderboard.ts` (wire types).

Rendering follows the performance conventions established by the original author: merged
geometries and `InstancedMesh` for world props, distance-culled loot updates, HUD emitted at
~12 Hz, quality-scaled shadows/particles, and explicit disposal of renderer, listeners,
timers and audio loops.

### Quarantined rewrite (`src/engine/`, plus four unused components and `src/lib/rooms.ts`)

An unfinished second-generation engine exists in the tree. It is **intentionally excluded
from type checking and linting** (`tsconfig.json`, `eslint.config.mjs`) and is not imported
by anything. It is preserved as reference material to be harvested module by module in
Phase 4 of [`RECOVERY_PLAN.md`](RECOVERY_PLAN.md) — do not delete it, and do not wire it up
without reconciling its internal API drift (audit sections C-1/C-2).

---

## API

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/health` | Liveness + database readiness |
| `GET` | `/api/profile?id=` | Profile + recent match history |
| `POST` | `/api/profile` | Upsert callsign/settings (validated: callsign 3–16 chars, settings strictly checked) |
| `POST` | `/api/matches` | Record a match, roll up XP/level/aggregates. Validated + idempotent on `clientMatchId` |
| `GET` | `/api/leaderboard` | Top 20 operators by level → XP → wins → kills |
| `GET` | `/api/multiplayer?action=list\|poll` | Room list / room state + events |
| `POST` | `/api/multiplayer` | `create`, `join`, `quickmatch`, `leave`, `ready`, `config`, `start`, `sync` |

Multiplayer rooms are held in process memory (`src/lib/mpServer.ts`); the networked **client**
is not built yet (Phase 2), so the shipped game is solo with AI combatants, labelled as such
in the lobby.

---

## Documentation

| Document | Contents |
|---|---|
| [`REPOSITORY_AUDIT.md`](REPOSITORY_AUDIT.md) | Forensic audit: build blockers, dead code, API drift, bugs, security, evidence |
| [`RECOVERY_PLAN.md`](RECOVERY_PLAN.md) | Ordered roadmap (Phases 0–4), decisions, risks, definition of done |
| [`COMPLETION_TRACKER.md`](COMPLETION_TRACKER.md) | Requirement-by-requirement implementation status |
| [`PROJECT_INVENTORY.md`](PROJECT_INVENTORY.md) | File/subsystem inventory, schema, dependencies |

---

## Known limitations

- The networked multiplayer **client** is not implemented; matches are solo vs. AI.
- No automated test suite yet (`smoke.mjs` is a screenshot walkthrough, not assertions).
- Inventory management, loadout selection and the weapon customiser are not reachable in
  the shipped UI (v2 scaffolding only).
- Losing pointer lock pauses the match; there is no fallback look mode yet.
- Audio is 100 % procedurally synthesised — no recorded samples.

These are tracked with evidence and priorities in `COMPLETION_TRACKER.md`.

---

## Fonts

Black Ops One and Rajdhani are bundled under the SIL Open Font License 1.1; see
[`batlefield/public/fonts/README.md`](batlefield/public/fonts/README.md) for provenance and
the full licence texts.
