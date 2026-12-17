# WARZONE COLLISION — Battle Royale FPS

A playable first-person military battle royale that runs in the browser: an island of
downtown blocks, an industrial port, a military base, an underground bunker, pine forest,
airport and coastal high ground; 60 combatants; plane insertion and parachute; loot, weapon
rarity, attachments, armour and healing; a seven-phase collapsing safe zone; ground
vehicles; contracts; supply drops; squad down/revive; spectator camera; XP progression,
loadouts, a career panel and a settings layer with rebindable keys and colourblind palettes.

Built with **Next.js 16** (App Router, Turbopack), **React 19**, **three.js** and optional
**PostgreSQL** (Drizzle ORM) for persistence. All art, geometry and audio are generated
procedurally in code — there are no external model or texture assets, and the audio assets
are optional (see [Audio](#audio)).

> **Project status:** Phases 0–3 of [`RECOVERY_PLAN.md`](RECOVERY_PLAN.md) are complete and
> verified (build recovery → gameplay integrity → inventory/weather/multiplayer → audio,
> tests, performance, accessibility, docs). **Phase 4 — migrating to the quarantined v2
> engine — has not been started**; the v2 tree stays in the repository as reference only.
> Start with [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) before changing gameplay code,
> and read [`CONTRIBUTING.md`](CONTRIBUTING.md) for the standards this tree is held to.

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

## Quick start (10 minutes)

```bash
git clone <repo> && cd <repo>/batlefield
npm ci                 # install (≈1 min); `npm install` also works
npm run dev            # http://localhost:3000
```

Open the URL, press **DEPLOY**, and you are in a match: the squad jumps from the plane,
`Space` opens the canopy, and the safe zone starts closing about a minute later. No `.env`,
no database, no API keys, no network access needed.

Then, whenever you want to know whether the tree is healthy:

```bash
npm run typecheck      # strict TypeScript, must print nothing
npm run lint           # ESLint, must print nothing
npm test               # 199 head-less checks across 21 suites
npm run build          # production build (works with DATABASE_URL unset)
```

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
drizzle-kit (`drizzle.config.ts`). **No credentials are committed.** Every schema change is
additive (new columns carry defaults), so applying a migration to an existing database never
rewrites rows. `db:generate` works without `DATABASE_URL` because it only reads
`src/db/schema.ts`.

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
only — it has no effect on `next build` / `next start`. The dev server must bind
`0.0.0.0` (`npm run dev -- -H 0.0.0.0`) to be reachable from outside its container.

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
| `test` | `tsx scripts/tests/run.ts` | **The test suite**: 199 checks, 21 suites, no browser or DB |
| `test:soak` | `tsx scripts/soak.ts` | 5 consecutive match lifecycles, leak/NaN/stability checks |
| `test:e2e` | `tsx scripts/e2e.ts` | Playwright journey through the real UI (skips cleanly without Chromium) |
| `bench` | `tsx scripts/bench.ts` | 60-bot tick cost + spatial-query cost, before/after |
| `smoke` | `tsx scripts/e2e.ts --smoke` | The short browser check: boot, deploy, HUD, zero errors |
| `db:push` | `drizzle-kit push` | Apply `src/db/schema.ts` to the database |
| `db:generate` | `drizzle-kit generate` | Write SQL migrations to `drizzle/` (no database needed) |
| `db:migrate` | `drizzle-kit migrate` | Apply the committed migrations in order |
| `db:studio` | `drizzle-kit studio` | Browse tables |

`npm test`, `npm run test:soak` and `npm run bench` run **head-lessly** and drive the
shipping modules — no mocks that would let an assertion drift away from the product.

---

## Testing and verification

| Command | What it proves | Cost |
|---|---|---|
| `npm test` | 199 checks over 21 suites: placement, progression, contracts, settings, loadouts, inventory, death recap, level crossings, ranks, weather, netcode, validation, keybinds, accessibility, math/RNG, spatial hash, zone phases, weapon table, loot rolls, audio graph + asset loader | ~1 s |
| `npm run test:soak` | 10 920 checks across 5 full match lifecycles: deploy → drop → land → loot → 60-bot combat → inventory → vehicle mount/dismount → weather transitions → peer sync/leave → match end → dispose. Asserts identical entity counts per cycle, zero surviving audio loops/timers/voices, and no NaN in any position, velocity, health or XP | ~1 s |
| `npm run bench` | Exact ms/tick for a 60-bot AI pass and before/after numbers for the spatial hash | ~8 s |
| `npm run test:e2e` | The real browser journey, asserting zero console/page errors and no failed requests. **Skips with a clear message when Chromium is absent** — it never reports a skip as a pass | browser-dependent |

### Measured performance

`npm run bench` (median of 3 runs, one sandbox, 60 bots, `dt = 1/60`; ranges span repeated runs):

| Measurement | Result |
|---|---|
| 60-bot AI tick, no decimation | ≈ 100–125 µs/tick (**0.6–0.8 %** of a 16.67 ms frame) |
| 60-bot AI tick, distance-decimated, nothing engaged | ≈ 17–31 µs/tick (≈ 4–6x cheaper) |
| Radius query, 900 entities (linear → hash) | ≈ 2–3 µs → ≈ 0.8 µs (**≈ 3–4x**) |
| Radius query, 4 000 entities (linear → hash) | ≈ 7.5–8.5 µs → ≈ 0.7 µs (**≈ 10–13x**) |
| 60-bot target acquisition, linear vs hash | ≈ 15–18 µs vs ≈ 310–330 µs — the grid is **≈ 18–20x slower** here, so acquisition stays a linear scan (measured, and the numbers are in the code comment) |
| Per-frame allocation in the AI pass | ≈ 0 KiB/tick (measurements land between −12 and −17 KiB/tick, i.e. GC noise) |

---

## Controls

Every key below is **rebindable** (Settings → KEY BINDINGS); the table shows the shipped
defaults. Each action is one entry in [`src/lib/keybinds.ts`](batlefield/src/lib/keybinds.ts),
so the HUD hints, the settings rows and the engine can never disagree.

| Input | Action |
|---|---|
| `W A S D` | Move |
| `Shift` | Sprint |
| `Space` | Jump / deploy parachute / jump from the plane |
| `Mouse` (hold `LMB`) | Fire |
| `RMB` | Aim down sights (hold, or tap-to-toggle — Settings → ACCESSIBILITY) |
| `R` | Reload |
| `1` `2` `3` | Primary / secondary / sidearm |
| `4` `5` `6` | Armour plate / bandage / medkit |
| `G` | Throw frag grenade |
| `E` | Loot / interact |
| `F` | Enter or exit vehicle — revive a downed squadmate |
| `M` | Tactical map |
| `I` | Backpack (inventory overlay) |
| `B` | Fire mode (auto / single) |
| `C` | Crouch |
| `Esc` | Pause / resume — available in **every** phase (infil, drop, combat, spectate) |
| `Q` / `E` or `←` / `→` | While spectating: cycle through living squadmates |

`Escape`, `Tab`, `F5`, `F11`, `F12` and `Enter` are reserved for the UI and cannot be bound;
a key used by two actions is flagged in the settings grid instead of being silently stolen.

### If pointer lock is unavailable

Inside a sandboxed iframe (embedded previews) the browser can refuse pointer lock. The game
detects that three ways — the API is missing, the request is rejected, or no lock arrives
within 1.5 s — and switches to a **drag-to-look** fallback: hold any mouse button and move
to aim, `LMB` still fires, `RMB` still aims. A one-line hint on the HUD shows which mode is
active, and the simulation never stalls.

---

## Settings, accessibility and audio

The settings modal (lobby → `SETTINGS`) writes to `localStorage` and is mirrored to
`POST /api/profile` when a database is configured. Everything is validated on the way in
(strict, `400` on junk) and on the way out (lenient, always complete), and a profile saved
by an older build keeps working — missing keys fall back to the shipped defaults.

| Group | Settings |
|---|---|
| Audio | Master / effects / **ambience** volume, and a **TEST** button that plays a real cue |
| Video | Field of view, quality (`low`/`medium`/`high`), weather (`dynamic` + four fixed presets) |
| Control | Mouse sensitivity, invert Y, **ADS hold vs toggle** |
| Accessibility | **Colourblind palettes** (`default`, `deuteranopia`, `protanopia`, `tritanopia`), **visual callout subtitles** |
| Key bindings | 20 actions, click-to-rebind, live conflict warning, one-click reset |

**Colourblind palettes** re-theme the four accent colours the whole HUD is built from
(`--danger`, `--good`, `--hazard`, `--info`) plus the crosshair, hit markers, damage arc and
killfeed victim name. No palette relies on a red/green difference, and the redundant cues
(icons, text labels, `[HUMAN]` tags, hit-marker shape) are untouched.

**Callout subtitles** print what the mix tells you: `[ZONE CLOSING]`, `[SUPPLY DROP INBOUND]`,
`[THUNDER]`, `[GUNFIRE NEARBY]`, `[EXPLOSION]` and squadmate-down lines, each with a bearing
where it applies and never more than three at once. Audio is never the only channel for a
gameplay-critical event.

**Audio** is a real mix, not a pile of one-shots: four buses (SFX, ambience, music, UI) feed
a master gain and a **dynamics-compressor limiter** before the speakers, with a convolver
providing a procedural outdoor tail that weapons send into by distance and class. Weapon
reports are built per class (crack + body + low thump + mechanical action + tail), footsteps
are surface-specific (grass, hard, sand, water) and reloads are three distinct mechanical
stages. Loops fade in and out with `setTargetAtTime`, so weather transitions and match end
never click.

Recorded sounds are **optional** and off by default: drop `.wav`/`.ogg` files into
`batlefield/public/audio/` and list them in `manifest.json` (schema in
[`public/audio/README.md`](batlefield/public/audio/README.md)). With the shipped empty
manifest **not a single audio file is requested** — no 404s, no console noise — and anything
missing or undecodable silently falls back to the synthesiser.

---

## Multiplayer

Two to four operators can play together on the same server:

1. Both open the game → **ONLINE** tab → one **creates** a room (solo/duo/squad) and shares
   the 5-character code, or either presses **QUICK MATCH**.
2. Both mark **READY**; the host presses **START**. Every client receives the same `seed`, so
   bots, loot and weather are identical on both screens.
3. Humans are always labelled `[HUMAN]` in the roster, the nameplate and the killfeed; every
   AI combatant is labelled as AI, and the lobby states how many slots the bots backfill.

The transport is **HTTP polling** (`src/game/multiplayer.ts`, 8 Hz sync, one in-flight
request per endpoint, real ping measurement) against process-memory rooms in
`src/lib/mpServer.ts`. Movement is client-authoritative and damage is victim-authoritative:
the shooter publishes a `hit`, the victim's client applies it (clamped) and publishes the
`kill`. There is **no server authority over hit registration, no rollback and no anti-cheat** —
this is a co-op-capable prototype, and the README says so rather than implying more.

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
| `GET /api/multiplayer` | `200 { rooms: [] }` (rooms are in process memory, not the DB) |
| `GET /api/health` | `503 { ok: false, configured: false }` |

`GET /api/profile` requires `?id=`: a request without one is a `400` in both modes (the client
always sends the id it generated on first launch).

The client keeps a local profile id, callsign, settings and loadouts in `localStorage`, so the
game is fully playable. A finished match is rolled up locally with exactly the same function
the API uses (`src/lib/progression.ts`), then queued in `localStorage` under `wc_match_queue`
with a stable `clientMatchId`. The queue is replayed automatically when the API is reachable
again — on load, on the browser `online` event, and after each successful match — and
`POST /api/matches` deduplicates on that id, so a retry can never double-count a match.

---

## Architecture

```
batlefield/
  src/app/                 App Router: layout, page, global styles, API routes
  src/components/          React UI: lobby, HUD, overlays, settings, career
  src/game/                Simulation + rendering engine (live)
  src/lib/                 Shared, framework-free domain logic (also used by the API)
  src/db/                  Drizzle schema and lazy PostgreSQL access
  public/fonts/            Self-hosted WOFF2 fonts + licences
  public/audio/            Optional recorded cues + manifest (empty by default)
  public/assets/           Self-hosted PBR maps + HDRIs (+ CREDITS.md: source and licence per file)
  scripts/                 Test suite, soak, bench, e2e
  src/engine/              QUARANTINED second-generation rewrite (never imported)
docs/
  ARCHITECTURE.md          How the layers fit together, and where to add a feature
```

### Live engine (`src/game/`)

| Module | Responsibility |
|---|---|
| `game.ts` | Match orchestration, phases, combat resolution, HUD emission, callouts, tactical map |
| `world.ts` | Island terrain, POIs, merged/instanced geometry, collider broadphase, spawn tables |
| `assets.ts`, `materials.ts` | Cached, strictly typed texture/HDRI/model loading, and the 22-surface PBR material library |
| `terrain.ts`, `water.ts`, `foliage.ts` | Splatted terrain shader, reflective animated sea, instanced trees/rocks/grass |
| `pipeline.ts` | Renderer, PMREM image-based lighting, quality-gated post-processing (bloom + vignette + ACES) |
| `props.ts`, `structures.ts` | Tactical cover props and POI architecture (towers, hangars, warehouses, lighthouse, window bays) |
| `player.ts` | Movement, collision, weapon state machine, recoil, heals, bleedout, ADS |
| `bots.ts` | AI states (loot/rotate/engage/flee/heal/revive), three difficulty tiers, distance LOD |
| `spatial.ts` | Typed uniform hash grid for proximity queries (+ the linear reference implementation) |
| `loot.ts`, `vehicles.ts`, `zone.ts` | Loot rolls and the loot index, contoured tactical truck and assault buggy, collapsing safe zone |
| `audio.ts`, `audioAssets.ts` | The mix (buses, limiter, reverb, loops) and the optional recorded cues |
| `weaponModels.ts`, `firstPersonArms.ts`, `viewmodel.ts` | Parametric hero firearms for all nine weapons, gloved first-person arms, and the sway/ADS/recoil/reload animation that drives them |
| `soldierRig.ts` | Articulated tactical soldiers (helmet, plate carrier, limbs, 3-D weapon) shared by 59 bots and every online peer |
| `particles.ts`, `sky.ts`, `weather.ts` | Layered muzzle flashes, brass casings, tracers, surface-matched impacts, bullet-hole decals, explosions, sky and the seeded weather timeline |
| `peers.ts`, `multiplayer.ts` | Peer rendering + the HTTP polling client |
| `weaponsData.ts`, `types.ts`, `utils.ts` | Weapon/attachment data, shared types, math and collision primitives |
| `placement.ts`, `contracts.ts`, `inventory.ts` | Pure ranking maths, contract definitions, backpack rules |
| `keybinds` / `capabilities.ts` | Key helpers live in `src/lib/keybinds.ts`; `capabilities.ts` is the WebGL2 probe |

Shared, framework-free logic used by both the client and the API lives in `src/lib/`:
`progression.ts` (XP curve, ranks, career rollup), `validation.ts` (payload reader),
`settings.ts` (strict/lenient settings), `keybinds.ts`, `accessibility.ts` (palettes,
callouts), `loadouts.ts`, `netcode.ts` (wire types + parsers), `matchQueue.ts`,
`leaderboard.ts`, `matches.ts` / `profile.ts`.

### Visual pipeline (Phase 4A)

Every surface in the game is a real PBR material — weathered asphalt, poured concrete, brick,
corrugated steel, wet sand, plank wood, camo fabric — sampled from 45 self-hosted maps under
`public/assets/textures/` (albedo sRGB, normal/roughness/AO linear). Lighting is image-based:
one of three CC0 HDRIs is pre-filtered once with `PMREMGenerator` and swapped per weather
condition, so clear/fog/rain/dusk each get a matching sky, horizon and bounce light. The ground
is a five-layer splat (grass, dirt, cliff rock, tideline sand, road) driven by per-vertex
weights, the sea scrolls two ripple normal maps with a Fresnel sky reflection and a foam mask
baked from the heightfield, and buildings carry recessed glass window bays, parapets, HVAC,
antennae and barrel-vault hangars instead of flat boxes. Medium and high quality add a
post-processing chain (subtle bloom + vignette + ACES output); low renders straight to the
canvas. The whole asset budget is ≈9.4 MB, and
[`batlefield/public/assets/CREDITS.md`](batlefield/public/assets/CREDITS.md) records the source
and licence of every file.

Rendering follows the performance conventions established by the original author and
enforced since: merged geometries and `InstancedMesh` for world props, distance-culled loot
updates, HUD emitted at ~12 Hz, quality-scaled shadows/particles, no per-frame allocation on
the AI or camera path, and explicit disposal of renderer, listeners, timers and audio loops.
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) explains the layers, the match lifecycle and
the measured budgets.

### Weapons, soldiers, vehicles and effects (Phase 4B)

Nothing the player looks at is a box any more. Weapons are generated parametrically in
`weaponModels.ts`: each of the nine ids gets a chamfered upper/lower receiver, a ventilated or
railed handguard, a lathed barrel with the right muzzle device, a contoured grip, the correct
stock (buffer tube, folding wire, wooden AK, thumbhole), a curved/drum/box magazine, iron
sights and — when the attachment is fitted — a red-dot, holo or magnified optic with a tinted
lens. Parts are merged per material (metal/polymer/wood/rim/rubber/glass), so a hero weapon is
eight to ten draw calls. `firstPersonArms.ts` adds the gloved hands and sleeves that hold it:
four fingers and a thumb per hand wrap the grip and handguard, the support wrist carries a
watch, and the reload animation moves the magazine, the support hand and the charging handle
through their three stages.

`bots.ts` and `peers.ts` render through `soldierRig.ts`: a human-proportioned rig with a helmet
(rails, NVG mount, visor), balaclava, plate carrier with pouches and shoulder pads, backpack,
articulated arms with gloves, trousers, shin guards and combat boots, holding a 3-D weapon that
matches the bot's weapon class. All 59 bots and every peer share one geometry/material library
and swap to a two-mesh silhouette past 90 m. `vehicles.ts` builds a contoured 4×4 and a
roll-caged buggy with sloped hoods, bull bars, cargo beds, tinted glass, interiors, emissive
lights and four independently spinning treaded wheels. `particles.ts` layers the muzzle flash
(core sprite + crossed star quads, clamped light), ejects bounded brass, matches impacts to
metal/concrete/dirt/armour, stamps a 48-slot ring buffer of bullet holes and builds explosions
from a flash, an ember burst and two delayed smoke pulses.

Lighting was recalibrated in the same pass (`weather.ts`, `sky.ts`, `pipeline.ts`,
`materials.ts`): one ACES tone-map, one environment map, no `AmbientLight`, exposure
0.80–0.90, environment intensity 0.28–0.40, a hemisphere key of 0.24–0.40 and a bloom threshold
of 1.15 so only true HDR emissives glow. `scripts/tests/suites/lighting.test.ts` asserts those
bands across all four weather presets.

### Quarantined rewrite (`src/engine/`, plus four unused components and `src/lib/rooms.ts`)

An unfinished second-generation engine exists in the tree. It is **intentionally excluded
from type checking and linting** (`tsconfig.json`, `eslint.config.mjs`) and is not imported
by anything. It is preserved as reference material for Phase 4 (see
[`RECOVERY_PLAN.md`](RECOVERY_PLAN.md)) — do not delete it, do not import it, and do not
re-create its filenames.

---

## API

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/health` | Liveness + database readiness |
| `GET` | `/api/profile?id=` | Profile + recent match history |
| `POST` | `/api/profile` | Upsert callsign/settings/loadouts (strictly validated; `400` on junk) |
| `POST` | `/api/matches` | Record a match, roll up XP/level/aggregates. Validated + idempotent on `clientMatchId` |
| `GET` | `/api/leaderboard` | Top 20 operators by level → XP → wins → kills |
| `GET` | `/api/multiplayer?action=list\|poll` | Room list / room state + events |
| `POST` | `/api/multiplayer` | `create`, `join`, `quickmatch`, `leave`, `ready`, `config`, `start`, `sync` |

---

## Documentation

| Document | Contents |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Layers, data flow, match lifecycle, budgets, where to add a feature |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Standards, quality gates, test/migration workflow, v2 quarantine policy |
| [`REPOSITORY_AUDIT.md`](REPOSITORY_AUDIT.md) | Forensic audit of the inherited code (historical snapshot, commit `d4925fe`) |
| [`RECOVERY_PLAN.md`](RECOVERY_PLAN.md) | Ordered roadmap (Phases 0–4), decisions, risks, definition of done |
| [`COMPLETION_TRACKER.md`](COMPLETION_TRACKER.md) | Requirement-by-requirement implementation status and verification logs |
| [`PROJECT_INVENTORY.md`](PROJECT_INVENTORY.md) | File/subsystem inventory, schema, dependencies |

---

## Known limitations

- **Visual and audio quality are unverified in this environment** — there is no GPU/WebGL
  and no Chromium in the sandbox the project was completed in. Everything that can be
  checked without a browser is checked (types, lint, 199 logic checks, a 5-lifecycle soak,
  HTTP probes, bundle markers); frame rate, lighting, weapon feel, hit feedback and how the
  mix actually sounds need a human with a browser.
- `npm run test:e2e` **skips** unless Playwright's Chromium is installed
  (`npx playwright install chromium`). It is written and wired, but has not been executed
  against a real browser here.
- The soak drives the simulation systems directly: `world.ts` builds its terrain texture and
  tactical map on a `<canvas>`, so **`World` construction needs a DOM** and is covered by the
  browser path only. The world's simulation functions (`terrainHeight`, collider queries) are
  exercised head-lessly throughout.
- Multiplayer is polling-based and cooperative-ish: no server authority, no rollback, no
  anti-cheat, and rooms live in the server process's memory.
- Bots are AI, always labelled AI. They are never presented as human players.
- Quarantined v2 code is dead weight by design until Phase 4.
- Audio ships as synthesis only; no recorded samples are bundled (`public/audio/` is empty on
  purpose so nothing 404s).

---

## Fonts

Black Ops One and Rajdhani are bundled under the SIL Open Font License 1.1; see
[`batlefield/public/fonts/README.md`](batlefield/public/fonts/README.md) for provenance and
the full licence texts.
