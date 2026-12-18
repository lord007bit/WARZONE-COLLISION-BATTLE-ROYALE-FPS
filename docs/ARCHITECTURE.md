# Architecture

How the pieces of WARZONE COLLISION fit together, and where a change belongs. Read this
before touching the engine — most of the rules below exist because ignoring one of them has
already cost this project a phase (see [`../REPOSITORY_AUDIT.md`](../REPOSITORY_AUDIT.md)).

Companion documents: [`../CONTRIBUTING.md`](../CONTRIBUTING.md) (standards and gates),
[`../RECOVERY_PLAN.md`](../RECOVERY_PLAN.md) (roadmap), [`../COMPLETION_TRACKER.md`](../COMPLETION_TRACKER.md)
(status with evidence), [`../PROJECT_INVENTORY.md`](../PROJECT_INVENTORY.md) (file inventory).

---

## 1. Runtime shape

```
┌──────────────────────────── browser ────────────────────────────┐
│  React (src/components)                                         │
│    Lobby / OnlineLobby / Armory / CareerPanel / SettingsModal    │
│      │ deploy(loadout, mode, room)      ▲ GameEvent              │
│      ▼                                  │ (hud / toast / end)    │
│  Game (src/game/game.ts)  ── owns one WebGLRenderer + scene ──┐  │
│    World · Player · Bots · Loot · Vehicles · Zone · Weather   │  │
│    AudioEngine · PeerRenderer · ViewModel · Particles · Sky   │  │
│      │ localStorage (profile, settings, loadouts, match queue)│  │
│      │ fetch (profile / matches / multiplayer)                │  │
└──────┼────────────────────────────────────────────────────────┼──┘
       ▼                                                        │
┌────── Next.js route handlers (src/app/api/*) ──────────┐      │
│  src/lib/* (validation, settings, progression, netcode)│      │
│  src/db (lazy Drizzle client, optional)                │      │
└──────┬─────────────────────────────────────────────────┘      │
       ▼                                                        │
  PostgreSQL (or nothing: offline mode)                         │
                                                                │
  src/lib/mpServer.ts — in-process room registry (memory only) ─┘
```

Two properties drive the design:

1. **The game is playable with no backend at all.** Nothing in the render/ simulation path
   awaits a network call; the API is an enhancement that fails soft.
2. **Rules live in pure modules.** Anything with a rule in it (XP, ranks, settings, keybinds,
   palettes, inventory, wire formats, zone timing) is a framework-free module in `src/lib` or
   a DOM-free module in `src/game`, so it can be tested head-lessly and shared with the API.

---

## 2. Layers

| Layer | Location | Runs in | Rule |
|---|---|---|---|
| UI shell | `src/components/**` | browser | React only. Owns modals, menus, HUD *presentation*. No simulation state. |
| Engine | `src/game/**` | browser | Owns the scene, the simulation and the frame loop. May use `three` + `src/lib`. Must not import React or `next/*`. |
| Shared domain | `src/lib/**` | both | Pure logic. No `three`, no DOM, no React, no fetch at import time. |
| API | `src/app/api/**` | server | Validates, then talks to `src/db`. No engine imports. |
| Persistence | `src/db/**` | server | Drizzle schema + a lazy pool that returns `null` when unconfigured. |
| Tooling | `scripts/**` | node | Drives the shipping modules directly. Never a re-implementation. |
| Quarantined v2 | `src/engine/**` + 5 files | nobody | Excluded from `tsc`/`eslint`, not imported. Reference for Phase 4. |

`src/game/` is the only layer allowed to touch WebGL, pointer lock or Web Audio; the UI calls
into it through `Game` and receives events back through a single callback (`GameEvent`) —
`hud` (~12 Hz), `toast`, `callout`, `end`, `death`. There is no global store and no React
context carrying simulation state: one `Game` instance per match, constructed on deploy,
`dispose()`d on exit.

---

## 3. Module map

### Engine (`src/game/`)

| Module | Owns | Notes |
|---|---|---|
| `game.ts` | Match orchestration: phases, plane/drop, combat resolution, HUD assembly, callouts, tactical map, contracts progress, peer hooks, dispose | The only module that knows the whole match |
| `world.ts` | Terrain, POIs, prop placement, colliders, spawn tables, tactical-map canvas | Builds a `<canvas>` in its constructor → needs a DOM |
| `player.ts` | Movement, collision, weapon state machine, recoil/spread, ADS, heals, bleedout | Receives a `PlayerWorld` interface, so it can run head-lessly |
| `bots.ts` | AI FSM (loot → rotate → engage → flee → heal → revive), difficulty tiers, distance LOD | `BotWorld` interface; scratch pool, no per-tick allocation |
| `spatial.ts` | `SpatialHash` (uniform grid, typed arrays) + `linearQueryRadius` reference | Queries fill a caller-supplied array |
| `loot.ts` | Item rolling, drops, the loot index, supply crates | `rollWeapon`, `rollItem`, `findNearest`, `findCrate` |
| `vehicles.ts` | Ground vehicles, seats, physics, damage | `VehicleWorld` interface for head-less tests |
| `zone.ts` | Six-phase collapsing safe zone: wait/shrink ladder, seeded drift clamped inside the parent circle, gas-wall `ShaderMaterial`, clean closed endgame (5F) | `Zone(scene, rng)`, `nextCircle()`, `radiusForPhase()`, `phaseCount`, `dispose()` |
| `weather.ts` | Seeded weather timeline (`buildWeatherTimeline` → `weatherAt`) | Pure except for the visuals it drives |
| `audio.ts` | The mix: 4 buses → master → limiter → destination, convolution tail, loops, 3-D positioning | `attach(ctx)` for fakes; `stopAllLoops()` for teardown |
| `audioAssets.ts` | Optional recorded cues + manifest validation | Empty manifest ⇒ zero requests |
| `particles.ts`, `viewmodel.ts`, `sky.ts` | FX pools, first-person weapon animation, sky dome | |
| `peers.ts`, `multiplayer.ts` | Remote-operator rendering; the polling transport | |
| `weaponsData.ts` | 9 weapons, attachments, classes, camos, rarities | Data, not behaviour |
| `feel.ts` | Gunplay feel constants and curves: permanent climb, punch decay, sprint-to-fire, breath, inspect (5A) | Pure |
| `locomotion.ts` | Movement model: speeds, stamina, tac sprint, slide curve, mantle band, landing impact (5B) | Pure, head-lessly tested |
| `perf.ts` | `PerfMonitor`: frame budget averages and the quality tiers the overlay switches on (5A) | Pure apart from the canvas it reads |
| `grenades.ts` | The four throwables, cook rules, arc solver, blast/blind/fire curves, HUD readout (5C) | Pure: no `three`, no DOM |
| `smoke.ts` | `SmokeField`: pooled volumes, `blocks(from,to)`, `obscuration()`, `inside()`, lifetime and fade (5C) | Pure; the single source of smoke truth for AI, bullets and HUD |
| `grenadeArc.ts` | Predicted arc line, landing ring and impact marker, rebuilt in place (5C) | Preallocated, no per-frame allocation |
| `feedback.ts` | Kill-chain window and labels, near-miss radius and pan, plate-shard and flinch constants (5C) | Pure; shared by `Game` and the HUD |
| `insertion.ts` | Flight line, jump window, altimeter/airspeed/heading, camera shots, drop maths, FOV warp (5D) | Pure; `advance()` clamps dt to 0.25 s |
| `aircraft.ts` | The C-130: merged per material, instanced props, escorts by quality (5D) | ~9 draw calls; `dispose()` |
| `stations.ts` | 6 fixed + 2 late buy-station sites, nearest-site rules, cash bundles, terminal and bundle props (5E) | Placement is pure; props are one merged hull + one instanced mesh |
| `gasmask.ts` | Mask durability/auto-equip/damage filter, movement and sway costs, HUD bar, `gasGrade()` red-shift (5F) | Pure; the screen grade is a plain function |
| `revive.ts` | Self-revive channel: 12 s, interruption penalty, one kit at a time (5F) | Pure; ε-tolerant completion |
| `inventory.ts`, `contracts.ts`, `placement.ts`, `capabilities.ts` | Backpack rules, contract definitions + six types/stages/threat meter (5E), placement points, WebGL2 probe | Pure |
| `controls.ts` | Pointer lock with drag-to-look fallback, key→action input state | |

### Shared domain (`src/lib/`)

| Module | Owns |
|---|---|
| `progression.ts` | XP curve, levels, ranks, career rollup, `careerAfterMatch` (used by both the client and `POST /api/matches`) |
| `settings.ts` | `DEFAULT_SETTINGS`, `parseSettingsPatch` (strict), `applySettingsPatch`, `sanitizeSettings` (lenient) |
| `economy.ts` | The cash ledger (credit/debit/cap), the eight-item price list, `purchase()` atomics, payouts and `formatCash` (5E) | Pure; the only writer of money in a match |
| `keybinds.ts` | `KEY_ACTIONS` (20), `RESERVED_CODES`, `sanitizeKeybinds`, `findConflicts`, `describeKey`, `bindingHint` |
| `accessibility.ts` | `HUD_PALETTES` (4), `CALLOUT_LABELS`, `CALLOUT_TTL`, `CALLOUT_LIMIT`, `REDUCED_MOTION_SHAKE` |
| `project.ts` | World → screen projection for DOM-space HUD elements: `projectPoint`, `stackOffset`, `normalise`, `distanceToRay`, `REFERENCE_METRES` | Pure; mirrors `Game.cameraFrame()` |
| `loadouts.ts` | Default kits, per-class attachment rules, `parseLoadouts`, `sanitizeLoadouts` |
| `netcode.ts` | `PeerWire`, `RoomState`, parsers/serialisers for every multiplayer payload |
| `validation.ts` | `PayloadReader` (field-level issues, one `400`), patterns and limits |
| `profile.ts`, `matches.ts`, `leaderboard.ts`, `matchQueue.ts` | Response wire types; the offline match queue (dedupe on `clientMatchId`) |
| `mpServer.ts` | Room registry in process memory: create/join/quickmatch/leave/ready/config/start/sync, event log per room |
| `rooms.ts` | **Quarantined** (v2) — not imported |

### UI (`src/components/`)

`GameApp.tsx` is the shell and the single React/engine boundary: it owns the profile,
settings and loadouts state, mounts the canvas, constructs `Game`, routes `GameEvent`s into
`Hud`/`EndScreen`/`DeathCard`/`InventoryOverlay`/`BuyStationOverlay`/`MapOverlay`, and handles pause
(`Esc` in every phase). The rest are presentational: `Lobby`, `OnlineLobby`, `Armory`,
`CareerPanel`, `SettingsModal`, `Hud`, `InsertionHud`, `BuyStationOverlay`, `EndScreen`,
`DeathCard`, `InventoryOverlay`, `MapOverlay`, plus `ErrorBoundary` / `FatalScreen` around the canvas.

`BuyStationOverlay` is the second overlay with an engine-owned decision: the terminal's rows are
rendered from `Game.stationView()` (which already applied `canBuy`), and a click calls
`Game.buyItem()`, which re-runs the same pure check, debits the ledger and pushes a refreshed view.
The UI cannot buy something the engine refused, and cannot show a price the engine would not charge.

Three presentational components are event-driven rather than fed by `Hud`: `DamageNumbers` (pooled
world-space numbers, projected with `lib/project.ts`), `HitFeedback` (kill-chain banners and
near-miss ticks) and `ThrowHud` (throwable selector, cook ring, smoke and flash overlays). They are
mounted beside `Hud` in `GameApp`, consume the same `GameEvent` stream, and own no game state
beyond the arrays `GameApp` prunes on a 250 ms timer.

---

## 4. Match lifecycle

```
menu ──deploy──▶ deploy ──▶ infil ──jump/auto──▶ drop ──touchdown──▶ combat
                   │                                │                  │
                   │                                │                  ├─▶ dead ─▶ spectate
                   │                                │                  └─▶ victory / defeat
                   └──────────── dispose() ─────────┴──────────────────┘
```

- **deploy** — `World` is built from the room seed, the plane route is chosen, the loot table
  is rolled, bots are spawned and equipped.
- **infil** — the camera rides the plane; `Space` jumps.
- **drop** — freefall, canopy at a fixed altitude, `41 m/s²`-class descent with terminal
  clamp; the player's own controller is *not* driving gravity here, `Game` is.
- **combat** — full simulation: movement, weapons, loot, vehicles, zone, weather, peers.
- **dead / spectate / victory / defeat** — input is reduced to spectate controls; the match
  result is rolled up with `careerAfterMatch`, queued in `localStorage` and posted.
- **dispose** (`Game.dispose`) — stops the render and simulation loops, removes every
  listener, clears timers, stops all audio loops and voices, disposes geometries, materials,
  textures and the renderer, and releases peer/listener registrations. `npm run test:soak`
  asserts the world returns to its baseline object count after every cycle.

Zone timing (7 phases, 375 s total, damage 2→30 dps) and weather (a seeded cycle of the four
kinds) are contracts owned by `zone.ts` and `weather.ts`; both are asserted in `npm test`.

---

## 5. Frame loop and budgets

One `requestAnimationFrame` loop: fixed-ish `dt` (clamped), input sampling → player/bots →
loot/vehicles/zone/weather → camera → render → HUD throttle → clear per-frame input.

Measured on the target sandbox with `npm run bench` (60 bots):

| Path | Budget | Measured |
|---|---|---|
| 60-bot AI tick | ≪ 1 ms | ≈ 85–110 µs (no decimation) / 18.3 µs (decimated, nothing engaged) |
| Target acquisition (per frame) | ≪ 100 µs | 16.0 µs — a linear scan of 59 distance tests; the hash measures 349 µs here and is deliberately **not** used |
| Radius queries | ≪ 10 µs | 731 ns at 4 000 entities, ≈ 11x faster than the linear reference |
| AI per-frame allocation | 0 | ≈ 0 KiB/tick (measurements land at −12…−17 KiB/tick, i.e. GC noise) |
| HUD React updates | ≤ 12 / s | one `setState` per `hud` event (`hudAcc > 0.08 s`) |

**Auto-quality (5N).** `pipeline.ts` owns a pure stepper: the loop feeds it one frame time per
rendered frame, and it moves at most one tier when frames are slow for long enough. The rules
are deliberately asymmetric — **> 19 ms for 3 s** steps down, **< 12 ms for 12 s** steps up — with
a **5 s cooldown** after every step so a machine sitting on a boundary cannot oscillate, and
frames longer than 8× the threshold (a tab switch, a hitch) are ignored rather than treated as
a verdict. `stepQuality` is a pure function of `(state, frameMs, dtMs)`, so `budget.test.ts`
pins every transition without a renderer. When the player turns `AUTO-ADJUST QUALITY` off the
stepper is *locked* (Settings is the authority), and every automatic step is announced in the
HUD and emitted as a `quality` UI event — a resolution change is never silent.

Rules: no allocation on the hot path (scratch vectors/pools), merged geometry and
`InstancedMesh` for props, distance culling for loot glow and bot think rate, quality presets
scaling shadows/particles, and a single disposal path.

---

## 6. Rendering conventions

- `World` merges static props into a handful of geometries and uses `InstancedMesh` for
  repeated props; the terrain is one `PlaneGeometry` with a procedurally painted canvas
  texture, and the tactical map is a second, low-resolution canvas rendered once.
- Loot is instanced and distance-culled; only nearby items animate.
- Sky, lighting and weather drive one `HemisphereLight`/`DirectionalLight` pair with
  quality-scaled shadow maps — no shadow-casting per prop.
- Everything the engine creates is disposed explicitly; there is no "let the GC handle it".

---

## 7. Persistence and offline behaviour

```
localStorage ── (profile, settings, loadouts, wc_match_queue) ──▶ fetch ──▶ route ──▶ Drizzle ──▶ PostgreSQL
```

- The client generates the profile id (anonymous UUID), so no account system is needed.
- `settings`, `loadouts` and the **5L career blob** (`warzone.career.v1`) are cached locally
  with a `*_synced_at` timestamp; on load the newer of local/server wins and all three are
  sanitised before use. The career blob is one additive `jsonb` column (`profiles.career`),
  strict at the API (`400` + field errors) and lenient at hydration — a `NULL` column is a
  pre-5L row and hydrates to today's defaults.
- Medals and daily claims never pay twice: medals are predicates over a match and are filtered
  against the stored set, claims carry the `YYYY-MM-DD` board they belong to, and the XP they
  unlock is banked in `pendingXp` until the next `POST /api/matches` folds it into `xpGained`.
- A finished match is applied locally *immediately*, then queued. `matchQueue` retries on
  load, on `online`, and after each match; `POST /api/matches` deduplicates on
  `clientMatchId` inside a transaction, so retries are safe.
- `GET/POST /api/profile`, `POST /api/matches` and `GET /api/leaderboard` answer `200` with
  `offline: true` when the database is unset or unreachable; `/api/health` reports `503` so
  a deployment probe can tell the difference.
- Migrations are additive; old rows keep loading because reads are sanitised
  (`sanitizeSettings` / `sanitizeLoadouts` fill every missing key from the defaults).

---

## 8. Network model (multiplayer)

```
client A ─┐  POST sync (8 Hz, one in-flight)   ┌─ room state (memory)
client B ─┼──────────────────────────────────▶ │  peers, events, seed, phase
client C ─┘  GET poll (events since cursor)    └─▶ events: hit, kill, down, revive, leave
```

- Rooms live in the server process's memory (`src/lib/mpServer.ts`); no database, so
  multiplayer needs no schema and no cleanup job.
- The room's `seed` is distributed at start, so bots, loot and weather are identical for
  every client; a client that joins late still agrees because everything derives from it.
- Movement is client-authoritative (each client publishes its own transform at 8 Hz and
  peers are interpolated). Damage is **victim-authoritative**: the shooter publishes `hit`,
  the victim's client clamps and applies it, then publishes `kill`.
- Consequence, stated plainly: no server authority, no rollback, no anti-cheat. It is a
  cooperative prototype, and `README.md` and the lobby both say so.

---

## 9. Audio model

```
synth/recorded cue ──▶ bus gain (sfx | ambience | music | ui) ──▶ master ──▶ limiter ──▶ destination
                                   └──▶ convolver (outdoor tail) ──▶ sfx bus
```

- The limiter (compressor, −8 dBFS threshold, 16:1) makes simultaneous gunfire safe; each
  bus has a user-facing volume, including ambience.
- Gunshots are 3-D panned by distance/azimuth and culled past a radius; suppressed shots drop
  their send and level. Footsteps choose their sample set from the surface.
- Loops (rain, wind, engine) fade with `setTargetAtTime` and are counted by
  `AudioEngine.activeLoopCount`; `dispose()` stops them all and the soak asserts zero left.
- Recorded cues are optional: `AUDIO_CUES` defines ids, `manifest.json` maps them to files,
  `isSafeCuePath` validates the path, and any miss falls back to synthesis **without a
  request**, so the default build produces no 404s.

---

## 10. Testing model

| Layer | How it is verified |
|---|---|
| Pure modules (`src/lib`, `src/game/{zone,weather,loot,weaponsData,inventory,contracts,placement,spatial,utils,pipeline}`) | `npm test` — 635 checks, 57 suites, real modules |
| Engine interfaces (`Player`, `Bot`, `VehicleManager`, `PeerRenderer`, `AudioEngine`) | Driven head-lessly through their `*World` interfaces and fakes (`scripts/tests/fakes.ts`) |
| Whole match | `npm run test:soak` — 5 lifecycles, **312 470** checks and 89 exercised-system counters (every one must be non-zero): counts, disposal, no NaN |
| Performance | `npm run bench` — tick cost, spatial before/after, and 5N rows for recoil, smoke LOS, audio-cue synthesis and the auto-quality stepper, each with a budget that fails the run |
| Delivery | `budget.test.ts` — per-tier draw/triangle envelopes, and the real tree measured against the JS/asset/font caps and **0 audio files** |
| The gate itself | `gate.test.ts` — `--list`, `--only`, `--skip`, unknown ids and a non-zero exit, exercised as a subprocess |
| Everything | `npm run gate` — the seven steps in one table, with `DATABASE_URL` scrubbed |
| Browser journey | `npm run test:e2e` (Playwright; skips without Chromium) |
| API + persistence | HTTP probes (`curl`) against `next dev` with PostgreSQL / unreachable DB / no DB |
| Rendering, feel, mix | **human, in a browser** — unverified by automation, and reported as such |

`scripts/tests/fakes.ts` fakes three boundary surfaces: Web Audio (`FakeAudioContext` with
parametric events, so automation can be asserted), the peer transport, and storage. Nothing
else is mocked — the soak runs the shipped `Player`, `Bot`, `LootSystem`, `Zone`, `Weather`
and `AudioEngine` code.

---

## 11. Where do I add…?

| I want to add | Touch |
|---|---|
| a weapon | `src/game/weaponsData.ts` (def + class + camo flags), then `npm test` (weapons suite asserts the table) |
| an attachment | `weaponsData.ts` + `ATTACHMENT_CLASSES` (keyed by attachment id) + `loadouts.ts` validation |
| a key binding | `src/lib/keybinds.ts` (`KEY_ACTIONS`), then `Game`/`Player` read it via `bindingHint`/`held` |
| a HUD look or colour | `src/lib/accessibility.ts` (`HUD_PALETTES`) + a `--*` variable in `globals.css`; never a raw hex |
| a callout | `CALLOUT_LABELS` (`src/lib/accessibility.ts`) + `game.emitCallout` |
| a settings field | `DEFAULT_SETTINGS` + `parseSettingsPatch` + `sanitizeSettings` (all in `src/lib/settings.ts`) + the modal row |
| an API field | `src/lib/validation.ts` reader call in the route, wire type in `src/lib/{profile,matches}.ts`, and a suite |
| a database column | `src/db/schema.ts` → `npm run db:generate` → additive migration (see CONTRIBUTING §4) |
| a test | `scripts/tests/suites/<area>.test.ts` + one line in `scripts/tests/run.ts` |
| a medal or a daily | `src/lib/medals.ts` (`MEDALS` / `CHALLENGES` tables; both are data, the predicates are `MedalMatch` reads) — `career.test.ts` iterates the tables |
| a perk | `src/lib/perks.ts` (`PERKS` + `PERK_CAPS`); a value outside its cap fails `career.test.ts` |
| an acoustic zone | `src/game/acoustics.ts` (`ZONES` + `IR` table) and the same zone in `AudioEngine`; four convolvers is the hard ceiling |
| a new simulation system | a module in `src/game/` with a `*World` interface for its inputs, wired from `game.ts`, disposed in `Game.dispose`, asserted in the soak |

---

## 12. Rendering pipeline (Phase 4A)

The engine used to draw everything with flat `MeshStandardMaterial` colours and a hand-written
sky dome. Phase 4A replaced that with an asset-driven, image-lit pipeline. Six modules carry it,
and each one is split so it can be tested without a browser:

| Module | Responsibility |
|---|---|
| `assets.ts` | `AssetManager`: one cache for every texture, HDRI and model. `enabled === false` in head-less Node (no `document`/`Image`) and every accessor then returns `null`, which is what lets the soak and the suites import it. Colour maps are `SRGBColorSpace`; normal/roughness/AO/metalness stay `NoColorSpace` (`textureConfig`). HDRIs decode to a linear `DataTexture`. |
| `materials.ts` | `MaterialLibrary`: 22 named surfaces (`concrete`, `brick`, `steel`, `road`, `glass`, `containerRed`, …) each with a tile size, roughness/metalness and env intensity. Cached by `surface|repeat|tint`; a map that lands later is patched into the live material, so a match can start before the download finishes. |
| `terrain.ts` | Splatted terrain material (`onBeforeCompile`): grass / dirt / rock / sand / asphalt blended by per-vertex `aLayer`, `aSand` and `aRoad` attributes baked by `bakeTerrainAttributes`. `terrainWeights` is a pure function (and is unit-tested) so the CPU and the shader agree on where sand, rock and tarmac belong. |
| `water.ts` | Sea surface: two scrolling ripple normal layers, Fresnel sky reflection from the scene environment, depth-graded colour and a shoreline foam mask baked from the heightfield (`bakeShoreMask`). |
| `foliage.ts` | `FoliageSystem`: instanced conifers (tapered trunk + alpha bough cards), sculpted boulders and wind-swayed grass tufts, one `InstancedMesh` per variant. Trunks and rocks report colliders back to the world. |
| `pipeline.ts` | `RenderPipeline`: the `WebGLRenderer`, `PMREMGenerator` IBL per sky kind (`day`/`overcast`/`night`), a quality-gated `EffectComposer` (`RenderPass` → optional `UnrealBloomPass` → vignette → `OutputPass` for ACES tone mapping + sRGB) and `skyKindFor(weather)`. `postBudget(quality)` is the single place that decides what a quality preset may spend: low = no composer, medium = vignette only, high = subtle bloom + vignette. |

Geometry detail lives in two more modules, both driven through the `SceneBuilder` interface
(`box` / `add` / `collider` / `material`) that `World` implements:

* `props.ts` — tactical cover and street furniture: ribbed containers with corner castings,
  Jersey barriers from a real profile, stacked sandbag courses, lathed oil drums, slatted crates,
  pallets, HVAC plants, antenna masts, street lamps, railings and external stairs.
* `structures.ts` — the POI architecture: `buildTower`, `buildWarehouse`, `buildHouse`,
  `buildHangar` (chord-aligned barrel vault), `buildRadar`, `buildLighthouse` and the recessed
  `windowBay` (frame, sill, header, jambs, mullion, glass inset 12 cm).

Rules that follow from this design:

1. **Never touch the renderer outside `pipeline.ts`.** `game.ts` holds `this.renderer` as a
   convenience alias for `pipeline.renderer`, but every draw goes through `pipeline.render()`.
2. **Environment and exposure are driven by `weather.ts`.** `SkyEnv.setWeatherParams` still owns
   the sun/hemi/fog maths and writes `renderer.toneMappingExposure`; `applyWeather` additionally
   asks the pipeline for the matching HDRI (`skyKindFor(kind)`) and a per-condition intensity.
3. **The sun's shadow frustum follows the player.** `SkyEnv.applyShadowQuality(quality)` sets the
   extent (60/85/110 m), map size (1024/1536/2048) and bias for the preset, and `update` snaps the
   light to whole shadow texels so thin geometry never crawls.
4. **Everything loaded is owned and disposed.** `World.dispose()` disposes the material library,
   terrain and water surfaces, the foliage meshes and the asset cache; `Game.dispose()` then
   disposes the pipeline (composer passes, PMREM targets, environment textures, renderer). The
   soak asserts the scene returns to its 2-object baseline after every lifecycle.
5. **No `any`.** The pipeline uses concrete `three` types throughout — no adapter interfaces,
   no `@ts-ignore`, no `eslint-disable`.

Assets are self-hosted under `batlefield/public/assets/` (≈9.4 MB: 45 PBR maps + 3 HDRIs) and
every file's origin and licence is recorded in
[`../batlefield/public/assets/CREDITS.md`](../batlefield/public/assets/CREDITS.md). Nothing is
fetched from a CDN at runtime.

---

## 13. Actors and effects (Phase 4B)

Phase 4A covered the world. Phase 4B covers everything that moves in front of it, and it is
organised around one rule: **geometry and materials are built once and shared**.

### Weapons

`weaponModels.ts` generates a hero firearm from a `WeaponShape` table — receiver boxes, handguard
vent patterns, barrel length, stock type, magazine type, muzzle device — and returns a
`HeroWeapon { group, muzzle, mag, bolt, optic, geometries, length }`. Parts accumulate in a
`GunKit` that buckets them by material slot (`metal`, `polymer`, `wood`, `accent`, `rubber`,
`glass`), flattens every primitive to non-indexed triangles and merges each bucket into one
buffer. The result is 8–10 meshes for a full rifle, and `dispose()` has an exact list of what to
free.

`firstPersonArms.ts` builds the two gloved hands the same way (one merge per material, six
buffers) in a local space where the fingers curl towards −Z. `viewmodel.ts` owns the motion and
the material set: it clones the world's PBR surfaces so camo tinting never mutates scenery
materials, animates sway/bob/sprint tilt/ADS/recoil/equip, and runs the three-stage reload
(magazine, support hand, charging handle) from one normalised clock. `weaponPreview.ts` reuses
that same view model with `root.visible = false`, so the Armory cannot drift from the game.

### Soldiers

`soldierRig.ts` holds a process-wide `SoldierLibrary`: eleven merged part geometries (pelvis,
torso, plate carrier + pouches + backpack, head, helmet, visor, upper arm, forearm + glove,
thigh + knee pad, shin + boot, armband), twelve materials and one geometry per weapon class.
`new SoldierRig(library, style)` costs only `Mesh` objects; a 60-bot lobby therefore uploads one
copy of the soldier. The rig is a joint hierarchy (hips → spine → shoulders → elbows, hips →
thighs → knees) posed by `update(dt, SoldierAnimation)`: exponential blends for crouch, aim,
recoil, airborne, downed and dead, a stride phase driven by speed, and a two-mesh silhouette LOD
past 90 m. `Bot` and `PeerRenderer` both drive it, so a `[HUMAN]` and an AI soldier are the same
model.

### Vehicles and effects

`vehicles.ts` keeps the Phase 2 physics untouched and rebuilds only the model: a `VehicleKit`
extrudes the side profiles (hood, cab, bed, tub) and merges per material, while each wheel is its
own group (tread blocks + rim merged) so spin and steering are independent rotations. Every
geometry and material is private to the vehicle and released in `dispose()`.

`particles.ts` is a fixed set of pools — two point clouds, 48 tracers, 6 layered muzzle flashes,
32 instanced casings, 48 instanced bullet holes, a bounded delayed-pulse queue — and a single
`PointLight` whose intensity is clamped to `FLASH_MAX_INTENSITY`. Nothing in the firing path
allocates, and `vfx-pooling.test.ts` fires 500 rounds plus 40 explosions and asserts the caps.

Lighting lives in `weather.ts` (the numbers), `sky.ts` (the rig, with no `AmbientLight`) and
`pipeline.ts` (exposure, environment intensity, bloom). `lighting.test.ts` is the guard rail:
exposure 0.72–0.92, environment 0.24–0.46, hemisphere 0.15–0.5, bloom threshold 1.05–1.25.

---

## 13.5 Insertion, economy and the endgame (Wave II)

The three Wave II phases follow the same rule as Wave I: **the engine orchestrates, the pure module
decides**.

* **Insertion (5D).** `insertion.ts` owns the flight line, the jump window and every read-out; `aircraft.ts`
  owns the mesh. `Game` advances the clock, drives three camera shots (`insertionView`), starts the wind
  and cabin loops, and hands the impact speed to `Player.landFromDrop()` — the same landing-weight path 5B
  uses, so a drop is never a special case. Draw calls stay inside the High ≤ 900 / Medium ≤ 550 budget
  (the C-130 is merged per material and ~9 draws; the escorts are instanced and quality-gated).
* **Economy (5E).** `lib/economy.ts` is the only writer of cash. `Game` translates events (kill, crate,
  pickup, contract) into `credit()` calls and purchases into `purchase()`; the HUD renders the resulting
  ledger, so a displayed balance cannot drift from the real one. The airstrike's "concrete beats steel"
  rule reuses `World.groundHeight` rather than inventing a second collision model, and the UAV reveal is a
  map-layer query over the same bot array the AI uses.
* **Endgame (5F).** `zone.ts` is pure geometry plus one shader; `gasmask.ts` and `revive.ts` are pure state
  machines. `Player` owns both states because the mask costs movement and sway *inside* `update`, and the
  gas grade is a pipeline uniform (`setGasGrade`) rather than a CSS overlay, so it survives a quality
  change. The tension bed is scheduled, not looped: heartbeat cadence tightens with the lobby, footstep
  ducking rides the ambience gain, and both stop the frame the match stops being tense.

**Testability consequence.** Every rule above has a head-less suite (`insertion`, `economy`, `stations`,
`contracts2`, `zone-final`, `gasmask`), and `scripts/soak.ts` drives each system for five full lifecycles
with a printed "systems exercised" manifest — a zero in that table is a regression, not a rounding error.

**Persistence proof.** `npm run db:roundtrip` runs real PostgreSQL (PGlite) with the app's own `profiles`
DDL and writes settings through the route's own parser/merger, proving Wave I (`reticleScale`,
`cameraShake`, `recoilScale`) and Wave II (`autoSkipInsertion`) survive jsonb, that the 400 path rejects
malformed payloads without writing a row, and that legacy rows hydrate with defaults.

---

## 13.6 Landmarks, living world, interiors and pings (Wave III)

Wave III keeps the same shape — a pure rule module decides, `Game` orchestrates, React renders — and adds
the first systems whose *budget* is part of their contract.

* **Landmarks (5G).** `landmarks.ts` builds each POI from boxes/cylinders merged per material, exposes a
  `LANDMARKS` table (id, position, height, silhouette radius) and returns the merged/dynamic counts that
  `landmarks.test.ts` and the soak assert. Animation is distance-gated by `animationRange` (320–520 m), so
  a far POI costs one draw and zero CPU; the signature silhouette is what the player reads from 500 m.
* **Living world (5G).** `ambient.ts` is a director, not a pile of effects: clouds, birds, dust and tracers
  are pooled instanced meshes (≤ 3 draws at high), and lightning is capped at `+2.4` sun and requires rain
  > 0.35, so it can never stick bright — the 5G.0 regression is now a *test*, not a memory.
* **Interiors (5H).** `interiors.ts` holds the rules (`DOOR`, `GLASS`, `LADDER`, `CHEST`, `BARREL`) and
  `InteriorSet` holds the meshes. `Game` routes interactions: `binds.use` kicks a door, `tryPickup()` asks
  `InteriorSet.nearest()` first, bullets call `breakGlass()`, explosions call `chainBarrels()`. The door
  rule is a *clearance contract* rather than an angle: past `DOOR.blockAngle` the frame always offers
  `DOOR.clearance`, so a door can never trap a player.
* **Wetness (5H).** `wetness.ts` is stepped from the weather each frame (`stepWetness`), and
  `Materials.applyWetness` rewrites roughness/albedo from a stored `dry` snapshot — always recomputed from
  dry, never accumulated, so a thousand rainy frames cannot drift a surface. Water may only polish: the
  pass cannot raise roughness, which is what keeps 5G.0's whiteout from coming back through the back door.
* **Information layer (5H).** `cartography.ts` is pure (contours from `terrainHeight`, footprints from
  colliders, `SUB_AREAS`); `Game.drawMap` paints it under the zone rings. `lib/pings.ts` owns the pings:
  the engine projects them into a pooled `MarkerReadout[]` in the HUD state, `WorldMarkers.tsx` renders at
  most `PING.maxProjected` chips keyed by id, and `PingWheel.tsx` is driven by `hud.pingKind` so keyboard
  and mouse cannot disagree. `syncPings(peers ≤ 0)` is a no-op, which is how solo play stays a clean
  local-only mode on the same code path.

**Testability consequence.** New head-less suites `landmarks`, `ambient`, `interiors`, `wetness`, `pings`
run without a renderer or a browser; the soak drives every one of them for five lifecycles and prints the
counts (interior ticks, glass shatters, ladder climbs, chest searches, barrel chains, wetness frames, pings
placed/projected, contour lines, footprints, sub-area checks).

**Brightness discipline (5G.0).** `lighting.ts` is the single source of truth for exposure, sun/hemi/env/bg,
bloom and the per-tier composer plan; `lighting.test.ts` pins every number and the additive sources that
caused the Wave II whiteout (gas wall, cloud deck) are asserted to stay inside their alpha/luma budgets.

---

## 13.7 Tactical AI and vehicles (Wave IV)

Wave IV added the two systems that make the world fight back: `src/game/ai/*` (5I) and the driving stack
(5J). The as-built record with every deviation is `ELEVATION_PLAN.md` §13.9; this section is the map for
someone who has to change the code.

### The AI is four modules and one consumer

```
bots.ts (the consumer)
  ├─ ai/perception.ts  what can this bot see and hear?
  ├─ ai/cover.ts       where should it stand?
  ├─ ai/tactics.ts     what should it do this window?
  └─ ai/squads.ts      what did its squad just decide?
```

Each module is a pure function over a small struct, which is what lets the suites test them without a
`Game`: `CoverField.bake(boxes)` then `.best(x, z, threat, stance, radius)`; `observe(perception, …)`
returns a boolean and updates memory; `planTactics(...)` returns a plan object with cooldowns in it;
`assignRoles` / `rotatePhase` / `scoreCallout` are plain functions over arrays.

**The tick budget is the design.** Bots think per frame but *plan* per window (1.5 s), poll perception per
frame with a cheap LOS test, and animate at 90 m full rate / 20 Hz beyond / not at all past the visibility
cut, with the ground probe at 30 Hz. Measured: 95–98 µs/frame for 60 bots without LOD, 78–84 µs with it,
against a 150 µs gate that `scripts/bench.ts` enforces.

**Everything the AI knows is in one table.** `PERCEPTION` (3.5 s memory, 6 s give-up, 0.22 suppression
per near miss decaying at 0.45/s, 180 m gunshot / 240 m heavy gunshot / 26 m footsteps, 12 m close
awareness) and `COVER` (1 600 points, 2.6 m step, 1.15 m minimum height, 26 m query, 12 m index cell) are
exported `as const`, read by `bots.ts` and asserted by the suites. Retuning the AI is a table edit, not a
hunt for magic numbers.

**Callouts are labelled where they are authored.** `SquadCallout.isAi` is set by `ai/squads.ts` itself, so
no HUD path can present an AI line as a human one; the SQUAD · AI board renders the chip from that field.

### The driving stack

| Module | Owns | Does not own |
|---|---|---|
| `vehicles.ts` | `VehicleKind` / `VEHICLE_SPECS`, substeps (1/120), grip and slip, drift, nitro, seats, turret, stages, fuse | input mapping, camera, audio, explosions |
| `boats.ts` | buoyancy, shoreline, wake, pintle, `BoatManager`, `VehicleLikeWorld` | the same input mapping, and vehicles' collision shape |
| `vehicleCamera.ts` | the chase boom (damping + `segmentAabb` pull-in), look-ahead, seeded shake, the FOV *value* | writing the lens (it returns the FOV; `game.ts` applies it, so ADS still wins) |
| `game.ts` | mounting, seat selection, the mounted gun's real hitscan, the fuse → `explodeVehicle`/`explodeBoat`, prompts, HUD fields, map dots | per-hull physics |

Three invariants are load-bearing and each has a test:

1. **`speed` is engine output; `slip` is the lateral component.** Re-assigning `speed` from the
   tyre-filtered forward component deletes both throttle and drift — that bug cost a debugging session in
   5J and `vehicles2.test.ts` now asserts the slip *angle* under a handbrake (> grip-only + 4°, ≥ 24°).
2. **A hull with nobody in the driver's seat does not move.** `Vehicle.update` / `Boat.update` ignore
   input unless `enter()` succeeded, and `enter()` refuses a wreck. That is what makes "the truck is on
   fire, get out" a real decision.
3. **One detonation per wreck.** `damage()` → `kill()` starts a 0.9 s fuse; `events.detonated` fires
   exactly once and the hull stays in the scene as a wreck.

**Audio is a loop, not a sound effect.** `startEngine(voice)` is the only thing that creates a vehicle
loop, so `AudioEngine.activeLoopCount` stays truthful and the soak can prove nothing survives a match end.
Radio is generated (96 BPM A-minor / 138 BPM E-minor, 8 s buffer, cached per sample rate) and played
through a bandpass on the music bus — no files, no streaming.

### Where to extend

* **A new hull kind:** add to `VehicleKind` + `VEHICLE_SPECS`, give it seats and a gun block if it has
  one, add a spawn in `world.ts`, and let `vehicles2.test.ts` pick it up by iterating the spec table.
* **A new boat behaviour:** `boats.ts` `step()` is the only place that reads input; buoyancy, wake and
  shoreline all live in `update()` after it, in that order.
* **AI that drives or mans hulls:** the seam is `game.ts`'s mount/dismount block — `BoatManager.nearest`
  and `VehicleManager.nearest` already return the hull and its seats, and `stepGun` is input-agnostic, so a
  bot can man a pintle without touching `boats.ts`.

## 13.10 Wave V as built (5K · 5L · 5N)

| Phase | What landed | Where |
|---|---|---|
| **5K** — cinema audio | zone RT60 (open 1.1 s / interior 0.55 s / bunker 2.4 s) with 0.35 s click-free crossfades through **4 shared convolvers**, occlusion (−6 dB, 1.2 kHz), air absorption, bullet cracks and whiz-bys, five material footsteps, armour crack vs flesh thud vs headshot chime, 3-D supply hum, gas-mask breath + muffled bus, a 60 → 104 BPM heartbeat bed with music ducking, three stingers, a five-sound UI kit, subtitles | `acoustics.ts`, `audio.ts`, `game.ts`, `accessibility.ts` |
| **5L** — progression + UI | 18 medals, 24 date-seeded dailies, 12 perks over 3 tiers (±8 % caps), 8 calling cards, all in one additive `jsonb` blob; SVG career trends; the armory firing range on the existing preview renderer; medal toasts; host countdown; the `INSPECT`/`RANGE` zoom | `lib/{medals,perks,career-meta,career-charts,highlights,range}.ts`, `components/{CareerPanel,Armory,ArmoryRange,CareerCharts,MedalToast,CallingCard,EndScreen,Lobby,OnlineLobby,SettingsModal}.tsx`, `db/schema.ts`, `drizzle/0002_quick_stingray.sql` |
| **5N** — hardening | `npm run gate` (7 steps, one table, non-zero exit), the auto-quality stepper, F1 telemetry (frame graph + heap + audio loops/timers/convolvers/zone/peak), four new bench rows with budgets, `budget.test.ts` + `gate.test.ts` | `scripts/gate.ts`, `game/pipeline.ts`, `game/game.ts`, `components/PerfOverlay.tsx`, `scripts/bench.ts`, `scripts/tests/suites/{budget,gate}.test.ts` |

**`5M` (online 2.0 prediction) is deliberately deferred.** The online path is unchanged: HTTP
polling, client-authoritative movement, victim-authoritative damage, no rollback and no server
authority (section 8). Nothing in the build implies otherwise.

## 14. Quarantine (v2)

`src/engine/**`, `src/components/{Barracks,Gunsmith,Overlays,weaponIcon}.tsx` and
`src/lib/rooms.ts` are an unfinished second-generation rewrite: a different state model, a
different renderer wrapper and no HUD wiring. They are excluded from `tsconfig.json` and
`eslint.config.mjs`, imported by nothing, and kept as reference material for Phase 4.

Ideas have been harvested (the spatial hash and the audio bus layout were re-implemented
from scratch after reading them); code has not. Do not import them, do not delete them, and
do not re-create their filenames — the live tree names things around them
(`Barracks.tsx` → `CareerPanel.tsx`).
