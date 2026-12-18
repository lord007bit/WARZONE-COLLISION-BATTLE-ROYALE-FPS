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
| `gate` | `tsx scripts/gate.ts` | **The green board**: tsc, eslint, test, soak, bench, db round-trip, build in one table |
| `test` | `tsx scripts/tests/run.ts` | **The test suite**: 635 checks, 57 suites, no browser or DB |
| `test:soak` | `tsx scripts/soak.ts` | 5 consecutive match lifecycles, leak/NaN/stability checks |
| `test:e2e` | `tsx scripts/e2e.ts` | Playwright journey through the real UI (skips cleanly without Chromium) |
| `bench` | `tsx scripts/bench.ts` | 60-bot tick cost + spatial-query cost, before/after |
| `smoke` | `tsx scripts/e2e.ts --smoke` | The short browser check: boot, deploy, HUD, zero errors |
| `db:push` | `drizzle-kit push` | Apply `src/db/schema.ts` to the database |
| `db:generate` | `drizzle-kit generate` | Write SQL migrations to `drizzle/` (no database needed) |
| `db:migrate` | `drizzle-kit migrate` | Apply the committed migrations in order |
| `db:studio` | `drizzle-kit studio` | Browse tables |
| `db:roundtrip` | `tsx scripts/db-roundtrip.ts` | Real PostgreSQL round-trip in PGlite: schema, 400s, legacy hydration |

`npm test`, `npm run test:soak` and `npm run bench` run **head-lessly** and drive the
shipping modules — no mocks that would let an assertion drift away from the product.

---

## Testing and verification

| Command | What it proves | Cost |
|---|---|---|
| `npm run gate` | **Everything below, in one command**, with one summary table and a non-zero exit. Scrubs `DATABASE_URL` so the build cannot pass by reaching a live database | ~60–75 s |
| `npm test` | 635 checks over 57 suites: placement, progression, contracts, settings, loadouts, inventory, death recap, level crossings, ranks, weather, netcode, validation, keybinds, accessibility, math/RNG, spatial hash, zone phases, weapon table, loot rolls, audio graph + asset loader, acoustics, medals/dailies/perks/career blob, charts, firing range, frame + delivery budgets, and the gate script itself | ~14 s |
| `npm run test:soak` | 312 470 checks across 5 full match lifecycles: deploy → drop → land → loot → 60-bot combat → inventory → vehicle mount/dismount → weather transitions → acoustic zones/occlusion/mask/heartbeat → medals, dailies, perks, career blob, range readout → peer sync/leave → match end → dispose. Asserts identical entity counts per cycle (60 bots · 150 loot · 6 vehicles · 2 scene objects after dispose), 89 exercised-system counters all non-zero, zero surviving audio loops/timers/voices, and no NaN anywhere | ~3 s |
| `npm run bench` | Exact µs/op for the 60-bot AI pass, the spatial hash, the cover query, the vehicle frame, recoil, smoke LOS, audio-cue synthesis and the auto-quality stepper — every one held to a budget that fails the run | ~5 s |
| `npm run db:roundtrip` | 77 checks against a real PostgreSQL engine (PGlite): DDL, migrations, strict validation (malformed payloads → `400`), idempotent match replay, legacy-row hydration and the 5L career blob | ~3 s |
| `npm run test:e2e` | The real browser journey, asserting zero console/page errors and no failed requests. **Skips with a clear message when Chromium is absent** — it never reports a skip as a pass | browser-dependent |

### Measured performance

`npm run bench` (median of 3 runs, one sandbox, 60 bots, `dt = 1/60`; ranges span repeated runs):

| Measurement | Result |
|---|---|
| 60-bot AI tick, no decimation | ≈ 85–110 µs/tick (**0.5–0.7 %** of a 16.67 ms frame) |
| 60-bot AI tick, distance-decimated, nothing engaged | 18.3 µs/tick (≈ 5x cheaper) |
| Radius query, 900 entities (linear → hash) | 2.1 µs → 616 ns (**≈ 3.4x**) |
| Radius query, 4 000 entities (linear → hash) | 8.1 µs → 731 ns (**≈ 11x**) |
| 60-bot target acquisition, linear vs hash | 16.0 µs vs 349 µs — the grid is **≈ 22x slower** here, so acquisition stays a linear scan (measured, and the numbers are in the code comment) |
| 5I cover query (index + score, 26 m) | 1.7 µs |
| 5J vehicle frame (1 driven + 3 idle hulls) | 19.6 µs |
| 5J chase camera (with pull-in query) | 4.8 µs |
| 5J boat frame (1 driven + 3 moored, incl. wake) | 7.5 µs |
| 5N recoil step | 62 ns |
| 5N smoke LOS (4 volumes) | 1.9 µs |
| 5N audio cue synthesis (click + gunshot + stinger) | 47.1 µs per frame burst (budget 1 500 µs) |
| 5N auto-quality step | 61 ns per frame |
| Per-frame allocation in the AI pass | ≈ 0 KiB/tick (measurements land between −12 and −17 KiB/tick, i.e. GC noise) |

Delivery budgets are tested, not asserted by hand: `scripts/tests/suites/budget.test.ts`
holds every quality tier to its draw/triangle envelope (low 320 draws / 0.9 M triangles,
medium 550 / 1.5 M, high 900 / 2.2 M), and measures the real tree against the caps
(`public/` ≤ 16 MB, fonts ≤ 240 KB, built chunks ≤ 4 800 KB, **0 audio files**).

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
| Audio | Master / effects / **ambience** volume, a **TEST** button, and the five-sound **UI cue kit** |
| Video | Field of view, quality (`low`/`medium`/`high`), **auto-adjust quality**, weather (`dynamic` + four fixed presets) |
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

Wave V made the mix *positional and material-aware*, still with zero audio files:

- **Acoustic zones** — open air (RT60 1.1 s), interior (0.55 s), bunker (2.4 s) — crossfade
  over 0.35 s, click-free, through **four shared convolvers** (one per zone plus the mask bus;
  never one per sound).
- **Occlusion** costs 6 dB per wall down to 1.2 kHz, and distance adds air absorption
  (high-frequency roll-off plus level loss), so a fight behind a bunker wall is audibly behind it.
- **Bullets**: a supersonic crack for near misses, a whiz-by pan, and calibre-specific reports.
- **Feet**: grass, hard, sand, wood and metal are five different synthesized impacts.
- **Tension**: a heartbeat bed that climbs 60 → 104 BPM as the top three closes in, ducking the
  music as it rises; **gas mask** breath with a muffled bus (only while the mask is on); a
  **3-D supply-chest hum**; victory/defeat/draw stingers that are three different phrases.
- **Subtitles** cover every gameplay-critical cue, so the mix is never the only channel.

Recorded sounds are **optional** and off by default: drop `.wav`/`.ogg` files into
`batlefield/public/audio/` and list them in `manifest.json` (schema in
[`public/audio/README.md`](batlefield/public/audio/README.md)). With the shipped empty
manifest **not a single audio file is requested** — no 404s, no console noise — and anything
missing or undecodable silently falls back to the synthesiser.

---

## Career: medals, dailies, perks, calling cards

Everything a player earns outside a match — awards, the daily board, the three tiers of
perks and the calling card — lives in **one additive `jsonb` column** (`profiles.career`,
migration `drizzle/0002_quick_stingray.sql`). It is strictly validated at the door
(`400` on a malformed blob) and leniently repaired on the way out, so a profile written by
an older build, a partial blob and a hand-edited one all resolve to something usable. With
no database, the same blob lives in `localStorage` under `warzone.career.v1` and is pushed
the moment the API is reachable.

| System | Shipped |
|---|---|
| Medals | **18**, four rarities (150 / 350 / 650 / 1 200 XP). Paid **once ever**: replaying the same match — which a retried `POST` does — pays nothing |
| Daily orders | **24** contracts, **3 drawn per day** from a UTC day key (FNV-1a seed → `mulberry32` Fisher–Yates). The same board on every device, no server call, no double-claim offline |
| Perks | **12** across three tiers, one per tier. Every axis capped at ±8 %: Lightweight +6 % speed, Quick Hands −18 % reload, Cold Blooded (invisible to UAVs), Tracker, Scavenger, Iron Lungs +2 s hold-breath |
| Calling cards | **8**, unlocked by medals — the plate in the lobby is a service record, not a free cosmetic |
| Reward XP | Claimed XP is banked in `pendingXp` and folded into the next match's `xpGained`, so a claim is never lost and never paid twice |
| Armory range | `INSPECT` / `RANGE` tabs on the **same** WebGL preview (one context, no leaks). Damage, headshot and TTK readouts call the shipped `weaponStats` and the engine's own falloff curve, so a dummy at 63 m takes exactly what a bot at 63 m takes |

The career panel (`BARRACKS` → `DOSSIER / MEDALS / DAILIES / PERKS / TRENDS`) also draws three
lifetime trend lines — placement (normalised by field size), K/D and accuracy — as SVG, with a
deliberate empty state for a player with no matches yet.

---

## Performance: budgets, auto-quality and telemetry

| Layer | What is enforced |
|---|---|
| Frame budget | Per-tier draw/triangle envelopes (low 320 / 0.9 M, medium 550 / 1.5 M, high 900 / 2.2 M) plus a hard ceiling, asserted by `budget.test.ts` |
| Auto-quality | Sustained **> 19 ms** for 3 s steps one tier **down**; sustained **< 12 ms** for 12 s steps one tier **up**; a 5 s cooldown after any step stops it oscillating, and the `AUTO-ADJUST QUALITY` setting locks it entirely. Every step is announced in the HUD, never silent |
| Telemetry | `F1` overlay: frame-time sparkline, draws/triangles against the tier, heap, and **audio** rows (live loops, pending timers, shared convolvers, current acoustic zone, output peak, mask state) |
| Delivery | `public/` ≤ 16 MB, fonts ≤ 240 KB, built JS chunks ≤ 4 800 KB (**1 859 KB measured**), **0 audio files** — all measured against the real tree |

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
  checked without a browser is checked (types, lint, 635 logic checks, a 5-lifecycle soak of
  312 470 assertions, 77 database round-trips, HTTP probes, bundle budgets); frame rate,
  lighting, weapon feel, hit feedback and how the mix actually sounds need a human with a
  browser. **That playtest is the next step of this wave, and the only step.**
- **Wave V's `5M` (online 2.0 prediction) is deliberately deferred.** The online path is
  still the polling transport described below — client-authoritative movement,
  victim-authoritative damage, no server rollback — and `5M` is the phase that would have
  replaced it. It is recorded as deferred in `ELEVATION_PLAN.md` §13.10 and in
  `COMPLETION_TRACKER.md`; nothing in this build claims otherwise.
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
