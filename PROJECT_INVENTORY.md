# PROJECT INVENTORY — WARZONE COLLISION: Battle Royale FPS

Baseline snapshot at commit `d4925fe`, **updated for Phase 0** (2026-12-17, see `COMPLETION_TRACKER.md` §0).
Line counts measured with `wc -l`; reachability measured with an import-graph script from `page.tsx`/`layout.tsx`/API routes.

- **Source files:** 57 `.ts`/`.tsx` at baseline, **24,572 lines**; Phase 0 added 3 modules (`next.config.ts`, `drizzle.config.ts`, `src/lib/leaderboard.ts`), rewrote the leaderboard route and deleted the 1-byte `rooms/[code]/sync` route
- **Reachable:** 31 files / 8,470 lines at baseline, minus the deleted dead route (65.5 % of code was unreachable)
- **Unreachable (dead):** 26 files / 16,102 lines — now **quarantined** from TypeScript and ESLint rather than compiled
- **Binary/media assets:** procedural only, except 5 self-hosted WOFF2 fonts (+2 licence texts) in `batlefield/public/fonts/` added in Phase 0
- **Node modules / lockfile:** `package-lock.json` committed, root `.gitignore` added in Phase 0

---

## 0.8 Wave V-Core additions (5K, 5L, 5N — 2026-12-17)

Three phases, three commits — **5K `f57b3f0`** (procedural audio), **5L `2219eba`** (progression +
AAA UI), **5N** (hardening and ship). No new dependencies; one additive migration.

### New modules

| Path | Lines | Purpose | Phase |
|---|---|---|---|
| `batlefield/src/lib/medals.ts` | 404 | 18 medals over four rarities (150 / 350 / 650 / 1 200 XP, paid once ever), 24 daily challenges with a UTC-day-seeded draw (`FNV-1a` → `mulberry32` Fisher–Yates), max-not-sum progress, claim-once, 8 medal-gated calling cards | 5L |
| `batlefield/src/lib/perks.ts` | 371 | 12 perks over 3 tiers, `PERK_CAPS` (±8 % per axis), additive-then-clamped `perkEffects`, strict `parsePerks`, `perkStatRows` | 5L |
| `batlefield/src/lib/career-meta.ts` | 266 | `CareerMeta` = medals + board + perks + card + `pendingXp`; strict `parseCareerMeta` (400s), lenient `sanitizeCareerMeta` (rolls the board over), canonical `sameCareerMeta` (jsonb reorders keys), `warzone.career.v1` | 5L |
| `batlefield/src/lib/career-charts.ts` | 170 | Placement (field-normalised, inverted), K/D and accuracy series for 0..N matches, with `summarize()` | 5L |
| `batlefield/src/lib/range.ts` | 116 | The armory range's damage / headshot / TTK, computed with the shipped `weaponStats` and the engine's own falloff | 5L |
| `batlefield/src/lib/highlights.ts` | 137 | `bestMoment` (rarest achievement first) and `nextUnlock` (claimable daily → nearest → next medal) | 5L |
| `batlefield/src/game/acoustics.ts` | 356 | `zoneAt` / `volumeAt`, `occlusion` (−6 dB, 1.2 kHz), `airAbsorb`, `heartbeatBpm` (60 → 104) and the 4-convolver zone IR table | 5K |
| `batlefield/src/components/ArmoryRange.tsx` | 188 | The `RANGE` tab: distance slider, head/plate toggles, live damage / shots / TTK, TTK curve — all pure reads, no second WebGL context | 5L |
| `batlefield/src/components/CareerCharts.tsx` | 107 | Three SVG trend panels + a four-cell summary, with a real empty state | 5L |
| `batlefield/src/components/MedalToast.tsx` | 81 | Top-right medal toast, three-deep, self-expiring, never a modal | 5L |
| `batlefield/src/components/CallingCard.tsx` | 98 | The identity plate + the 8-card picker with requirements | 5L |
| `batlefield/scripts/gate.ts` | 179 | The seven-step green board (`--list`, `--only`, `--skip`), `DATABASE_URL` scrubbed, one table, non-zero exit | 5N |
| `batlefield/scripts/tests/suites/career.test.ts` | 569 | 24 checks: medals, dailies, perks, blob, charts, range, highlights | 5L |
| `batlefield/scripts/tests/suites/budget.test.ts` | 156 | 6 checks: per-tier envelopes, ceiling, `budgetState`, and the real tree against the JS/asset/font/audio caps | 5N |
| `batlefield/scripts/tests/suites/gate.test.ts` | 80 | 4 checks: `--list`, unknown ids, `--only`, `--skip`, run as a subprocess | 5N |
| `batlefield/drizzle/0002_quick_stingray.sql` | 1 | `ALTER TABLE "profiles" ADD COLUMN "career" jsonb;` — additive and nullable | 5L |

### Extended

| Path | Phase | Change |
|---|---|---|
| `src/game/audio.ts` | 5K | Zone crossfades (0.35 s, click-free), occlusion filter, gas-mask bus, heartbeat bed, 3-D supply hum, `uiCue` kit, three stingers, `telemetry` getter |
| `src/game/game.ts` | 5K / 5N | Acoustic wiring (zone tracking, occlusion per shot, tension bed, mask), then the auto-quality stepper + `audioTelemetry` |
| `src/game/pipeline.ts` | 5N | `AUTO_QUALITY`, `QUALITY_ORDER`, `createQualityState`, `stepQuality` — a pure stepper |
| `src/game/weaponPreview.ts` | 5L | `focusSlot()` — the eased per-mount camera zoom (still one context) |
| `src/db/schema.ts` | 5L | `profiles.career` jsonb (nullable) |
| `src/lib/profile.ts`, `src/app/api/{profile,matches}/route.ts` | 5L | `career` on the wire, `parseCareerMeta` on POST (400 + field errors), `toCareerJson` on write |
| `src/components/{Armory,CareerPanel,EndScreen,Lobby,OnlineLobby,SettingsModal,PerfOverlay,GameApp}.tsx` | 5L / 5N | Range tab + slot zoom + perk read-out; five career tabs; medals/best-moment/next-unlock; calling-card plate + today's orders; 3-2-1 host countdown; UI cue kit + auto-quality toggle; audio telemetry rows; the whole career/blob/XP plumbing |
| `scripts/{soak,bench,db-roundtrip,tests/run}.ts` | 5K–5N | 14 new soak counters (6 acoustic, 8 career), 4 new bench rows + budgets, the 5L career section (77 checks), and three new suites |
| `src/game/types.ts`, `src/lib/settings.ts` | 5N | `autoQuality` setting + the `quality` UI event |

## 0.7 Wave IV additions (5I, 5J — 2026-12-17)

Two phases, two commits, no new dependencies: **5I `7d6741e`** (tactical AI) and **5J `c8b824e`**
(vehicles 2.0 & mobility). File-by-file record:

### New modules

| Path | Lines | Purpose |
|---|---|---|
| `batlefield/src/game/ai/cover.ts` | 283 | `COVER` table, `CoverField` — bake up to 1 600 points from collider AABBs (2.6 m step, ≥ 1.15 m tall, 1.6–70 m spans, 0.9 m merge), `best()` scoring by facing / height band / stance, `SpatialHash` index with 12 m cells. A 5H door costs 4.5 m shut and 0 m past 1.2 rad. |
| `batlefield/src/game/ai/perception.ts` | 251 | `PERCEPTION` table and the sight model: smoke-aware LOS through `SmokeField`, flash blindness, 180 m gunshot hearing (60 m suppressed), **240 m heavy gunshot** (5J), 26 m footsteps, 3.5 s memory, 6 s give-up, suppression 0.22/hit decaying 0.45/s, pinned 0.55, spread ×2.1. |
| `batlefield/src/game/ai/tactics.ts` | 380 | `TACTICS` table + `planTactics`: peek, strafe, suppress, nade (3 s blocked, 0.18 chance, `nadeSafe` with a 2.5 m self margin), retreat-and-plate at 45 % HP (`plateSeconds` 2.2), flank, third-party (180 m / 4.5 s), each behind per-difficulty cooldowns. |
| `batlefield/src/game/ai/squads.ts` | 262 | `SQUAD` table + role assignment (point / support / flank), phase rotation by time (120 s) or circle (300 / 120 m), target + gunfire sharing, revive urgency (NaN-sanitised), callouts authored with `isAi: true`. |
| `batlefield/src/game/boats.ts` | 577 | `BOAT` spec (19 m/s, 320 HP, 3 seats, 420 rpm pintle), `Boat` (buoyancy, draft 0.45, shoreline wall, wake, seats, damage/fuse/one detonation), `BoatManager.spawnAll/nearest/update/clear`, `VehicleLikeWorld`. |
| `batlefield/src/game/vehicleCamera.ts` | 254 | `CAMERA` table, `segmentAabb`, `ChaseCamera` — collided boom (18 in / 4.5 out damping, min 2.2 m), look-ahead, seeded shake, FOV returned not written. |

### Rewritten / extended

| Path | Phase | Change |
|---|---|---|
| `src/game/vehicles.ts` | 5I/5J | Rewritten: `VehicleKind` (truck 17 m/s 260 HP, buggy 24/150, humvee 15/420 + 900 rpm turret, ATV 30/90), 1/120 substeps (frame ≤ 50 ms), grip/slip tyre filter, handbrake drift (grip ×0.22, steer ×1.5, 28° cap), nitro (1.6×, 3 s burn / 18 s refill), seats, `aimTurret`/`stepGun`, `damage`/`stage`/`fuse`, `VehicleEvents` |
| `src/game/water.ts` | 5J | `WakeTrail` appended: 36 samples, 3 m spacing, 2.6 s life, one dynamic draw, `dispose()` |
| `src/game/world.ts` | 5J | `VehicleSpawn` gains 4 kinds, new `BoatSpawn` + `boatSpawns` (4 docks), `WATER_Y` export, `vehicleSpawns` grown 8 → 12 (humvees and ATVs join the trucks and buggies) |
| `src/game/audio.ts` | 5J | `EngineVoice`/`ENGINE_VOICES` (5 voices), `startEngine`, `horn`, `skid`, `detonationWarning`, `RadioStation`, `startRadio` + generated 8 s buffers cached per rate |
| `src/game/particles.ts` | 5J | `vehicleSmoke`, `vehicleFire`, `tyreSmoke`, `boostFlame` |
| `src/game/player.ts` | 5J | `leanOut`; fire/reload gated on `(!inVehicle \|\| leanOut)` so a driver cannot shoot |
| `src/game/ai/perception.ts` | 5J | `heavyGunshotRadius: 240` |
| `src/game/bots.ts` | 5I | Drives cover / perception / tactics / squads from `think`; animation LOD (90 m full rate, 20 Hz beyond), 30 Hz ground probe |
| `src/game/game.ts` | 5I/5J | Cover bake at match start, AI sensors, bot nades into the real spawn, gunshot broadcast, ping/wetness steppers (5I); driving, seats, guns, fuse + explosions, chase camera, radio, hull HUD, prompts, boat map dots (5J) |
| `src/game/types.ts` | 5I/5J | `HudState` gained squad/AI fields (5I) and ten vehicle fields (5J) |
| `src/components/Hud.tsx` | 5I/5J | SQUAD · AI board (5I); hull dashboard with ON FOOT fallback (5J) |
| `src/lib/keybinds.ts` | 5J | `handbrake`, `boost`, `horn`, `swapSeat`, `radio` + `DRIVING` group |

### Tests and harness

| Path | Change |
|---|---|
| `scripts/tests/suites/ai-cover.test.ts` | new (5I) |
| `scripts/tests/suites/ai-perception.test.ts` | new (5I) |
| `scripts/tests/suites/ai-tactics.test.ts` | new (5I) |
| `scripts/tests/suites/squad.test.ts` | new (5I) |
| `scripts/tests/suites/vehicles2.test.ts` | new (5J, 19 checks): specs, seats, substep NaN sweep, empty-hull refusal, handbrake slip angle, boost burn/refill, stages/fuse, wreck refusal, turret slew, wading, geometry and draw budget, determinism |
| `scripts/tests/suites/boats.test.ts` | new (5J, 19 checks): dock depth, spawn refusal, 0.016–0.05 s dt, bob, beach-as-wall, wake lifecycle, seats/pintle, one detonation, determinism |
| `scripts/tests/suites/vehicles.test.ts` | seated driver + `justPressed` (5J physics makes an empty hull immobile) |
| `scripts/tests/suites/keybinds.test.ts` | conflict matrix widened for the five driving actions |
| `scripts/tests/run.ts` | registers the six new suites |
| `scripts/soak.ts` | 5I added the cover / perception / tactics / squad counters, 5J added 16 more (hulls, boost, drift, stages, detonations, seats, turret, boat spawns / ticks / wake / shots / groundings, chase rig, horn, radio) — **75 counters reported**, and the 5J fixture asserts it leaves zero scene objects behind |
| `scripts/bench.ts` | 5I: AI tick + cover query budgets; 5J: vehicle / chase / boat frame rows with a 350 µs combined gate |

## 0.6 Wave III additions (5G.0, 5G, 5H, 2026-12-17)

New modules (commits `3bba8d6`, `ce4da26`, `79a03d1`). Line counts at the 5H commit; every file is
reachable from `page.tsx` unless noted.

| Path | Lines | Purpose | Phase |
|---|---|---|---|
| `batlefield/src/game/landmarks.ts` | 1,009 | Ten merged-per-material landmark builders + `LANDMARKS` table (position, height, silhouette radius, animated parts) and `animationRange` | 5G |
| `batlefield/src/game/ambient.ts` | 421 | `AmbientDirector`: pooled cloud drift, bird boids, dust devils, horizon tracers, rain lightning clamped to the `lighting` exposure band | 5G |
| `batlefield/src/game/interiors.ts` | 714 | Door / breakable glass / ladder / chest / chain-barrel rules + `INTERIOR_SITES` + `InteriorSet` (six clusters) | 5H |
| `batlefield/src/game/wetness.ts` | 123 | Damped rain response (`createWetness`/`stepWetness`), polish-only `wetSurface`, slope `puddleMask`, clamped `rippleAlpha` | 5H |
| `batlefield/src/game/cartography.ts` | 191 | Topographic `contourLines`, `footprintsFrom(colliders)`, 19 `SUB_AREAS` + `subAreaAt`/`visibleSubAreas`/`onIsland` | 5H |
| `batlefield/src/lib/pings.ts` | 287 | `PingKind`/`PING_KINDS`/`PING`, lifecycle, cooldown, projection pooling, occlusion fade, wire round-trip, solo-safe `syncPings` | 5H |
| `batlefield/src/components/WorldMarkers.tsx` | 88 | Pooled 3D→screen marker chips with distance/occlusion fade and edge clamping | 5H |
| `batlefield/src/components/PingWheel.tsx` | 86 | Four-intent radial wheel (keyboard + mouse), driven by the engine's selection and cooldown | 5H |
| `batlefield/scripts/tests/suites/landmarks.test.ts` | 226 | Silhouette heights, merge counts, LOD gating, dispose | 5G |
| `batlefield/scripts/tests/suites/ambient.test.ts` | 167 | Pool bounds, draw cap, lightning clamp, dispose | 5G |
| `batlefield/scripts/tests/suites/interiors.test.ts` | 271 | Door clearance contract, glass staging, ladder handoff, chest hum, three-hop chain, kit wiring | 5H |
| `batlefield/scripts/tests/suites/wetness.test.ts` | 117 | Damping, polish-only roughness, slope puddles, ripple clamp | 5H |
| `batlefield/scripts/tests/suites/pings.test.ts` | 250 | Keybind conflicts, intents, pooling, projection, sync/solo, cartography coverage | 5H |

Modified in Wave III: `game.ts` (4,459 lines — landmarks/ambient/interiors/wetness/pings wiring, ping wheel
keys, `drawCartography`), `world.ts` (1,238), `materials.ts` (dry snapshot + `applyWetness`/`entries`),
`types.ts` (`HudState` + `MarkerReadout`), `lighting.ts`/`sky.ts`/`pipeline.ts`/`weather.ts` (5G.0 grade),
`keybinds.ts` (`ping: "KeyX"`), `Hud.tsx` (722 — marker host, wheel, prompts), `MapOverlay.tsx` (111 —
legend for contours/footprints/pings), `settings.ts` + `SettingsModal.tsx` (Brightness slider), `soak.ts`,
`tests/run.ts`, `db-roundtrip.ts`.

---

## 0.5 Wave II additions (5D–5F, 2026-12-17)

New modules and scripts, so the inventory of the live tree stays complete. Line counts as of the 5F
commit; all are reachable from `page.tsx` except `db-roundtrip.ts`, which is a verification script.

| Path | Purpose | Phase |
|---|---|---|
| `batlefield/src/game/insertion.ts` | Flight line, jump window, altimeter/airspeed/heading, camera shots, drop maths, FOV warp | 5D |
| `batlefield/src/game/aircraft.ts` | C-130 mesh (merged per material, instanced props, escorts) + dispose | 5D |
| `batlefield/src/components/InsertionHud.tsx` | ALT/SPD/HDG strip, jump-window bar, jump/skip prompt, cabin vignette | 5D |
| `batlefield/src/lib/economy.ts` | Cash ledger, eight-item price list, `purchase()`, payouts, `formatCash` | 5E |
| `batlefield/src/game/stations.ts` | Station sites, nearest-site rules, cash bundles, terminal and bundle props | 5E |
| `batlefield/src/components/BuyStationOverlay.tsx` | The terminal overlay (balance, rows, refusal reasons) | 5E |
| `batlefield/src/game/gasmask.ts` | Mask durability/auto-equip/damage filter, move+sway costs, HUD bar, gas grade | 5F |
| `batlefield/src/game/revive.ts` | Self-revive channel (12 s, interruption penalty, one kit) | 5F |
| `batlefield/scripts/db-roundtrip.ts` | Real PostgreSQL (PGlite) settings round-trip: persistence, 400 path, legacy hydration | Wave II gate |
| `batlefield/scripts/tests/suites/{insertion,economy,stations,contracts2,zone-final,gasmask}.test.ts` | Six new head-less suites (86 checks: 12+17+12+17+10+18) | 5D–5F |

Modified in Wave II: `game.ts`, `player.ts`, `zone.ts`, `contracts.ts`, `loot.ts` (supply/drop reuse),
`particles.ts` (tall supply pillar), `pipeline.ts` (gas grade), `sky.ts` (cloud deck), `audio.ts` (insertion,
economy and mask/heartbeat cues), `types.ts`, `settings.ts`, `keybinds.ts`, `Hud.tsx`, `MapOverlay.tsx`,
`GameApp.tsx`, `SettingsModal.tsx`, `globals.css`, `scripts/soak.ts`, `scripts/tests/run.ts`,
`package.json` (+`db:roundtrip`, dev-only `@electric-sql/pglite`).

---

## 1. Root

| Path | Lines | Purpose | Status |
|---|---|---|---|
| `Prompt` | 40 | The original brief given to the previous agent (untracked name variant of `prompt.txt`) | reference |
| `README.md` | 391 | Setup, offline mode, controls, settings/accessibility, audio, multiplayer, scripts, testing + measured numbers, architecture, API, honest limitations | ✅ **Phase 3**: rewritten |
| `CONTRIBUTING.md` | 180 | Quality gates, code standards, layer rules, test/migration workflow, v2 quarantine policy | ✅ **Phase 3**: new |
| `docs/ARCHITECTURE.md` | 283 | Layers, module map, match lifecycle, frame budgets, persistence/network/audio models, "where do I add…" | ✅ **Phase 3**: new |
| `error msg shown just before leaving this repo incomplete` | — | Verbatim bash script + output of the final verification run (a `psql \x27` quoting failure, not a compiler error) | forensic evidence |
| `REPOSITORY_AUDIT.md` | new | This audit's findings | ✅ added by audit |
| `RECOVERY_PLAN.md` | new | Ordered recovery roadmap | ✅ added by audit |
| `COMPLETION_TRACKER.md` | new | Feature status matrix | ✅ added by audit |
| `PROJECT_INVENTORY.md` | new | This file | ✅ added by audit |

> Note: the app lives in `batlefield/` (misspelled). It is the Next.js project root; every command must be run there.

---

## 2. Application shell (`batlefield/src/app`)

| Path | Lines | Purpose | Status |
|---|---|---|---|
| `layout.tsx` | 31 | Root layout, metadata, `next/font/google` (Black Ops One + Rajdhani) | 🟡 Google Fonts needed at build (B-5) |
| `page.tsx` | 5 | Renders `<GameApp />` | ✅ |
| `globals.css` | 345 | Tailwind v4 import + custom military-UI classes (`panel`, `clip-corner`, `btn-deploy`, `scanlines`, `vignette`, `level-ring`, `compass-strip`, …) | ✅ (61,999 B compiled) |
| `api/health/route.ts` | 14 | `SELECT 1` probe | ✅ |
| `api/profile/route.ts` | 57 | GET profile + last 8 matches; POST upsert callsign/settings | 🟡 no auth (S-1/S-3) |
| `api/matches/route.ts` | 66 | Persist match, roll up XP/level/aggregates | 🟠 deaths always +1 (A-4), drops extra stats (A-5) |
| `api/multiplayer/route.ts` | 157 | Room CRUD: `list/poll` (GET), `create/join/quickmatch/leave/ready/config/start/sync` (POST) | ✅ backend verified |
| `api/leaderboard/route.ts` | **1** | **empty file** | ❌ 405 (A-1) |
| `api/rooms/[code]/sync/route.ts` | **1** | **empty file** | ❌ 405 (A-2) |

---

## 3. Live UI components (`src/components`, reachable)

| Path | Lines | Role | Notes |
|---|---|---|---|
| `GameApp.tsx` | 366 | App shell: canvas + engine lifecycle, event bus → React state, profile/settings persistence, pause overlay, map toggle | 1 lint error `react-hooks/refs` (U-6); offline XP gap (A-8) |
| `Lobby.tsx` | 236 | Pre-match: mode select (SOLO/DUO/SQUAD), callsign edit, level ring, stats grid, last-8 history, AI disclosure | no armory/career/online tabs |
| `Hud.tsx` | 357 | In-match HUD: minimap, zone timer, compass strip, ammo/weapon slots, health/armor/plates/meds, contracts, teammates, spectate label | display-only |
| `MapOverlay.tsx` | 67 | Full-screen tactical map canvas + legend | redraws at 300 ms |
| `EndScreen.tsx` | 90 | Victory/defeat, stats grid, XP breakdown, level bar, REDEPLOY/LOBBY | no headshot/contract/revive stats |
| `SettingsModal.tsx` | 106 | Sensitivity, FOV, master/SFX volume, quality, weather, invert-Y | no keybinds; DB round-trip broken |

### Orphan components (unreachable, uncompilable — v2)

| Path | Lines | Role | Blocking errors |
|---|---|---|---|
| `Overlays.tsx` | 553 | v2 HUD/buy station/inventory/death card/match-end | 32 |
| `Gunsmith.tsx` | 420 | v2 3D weapon customiser with camos/attachments | 20 |
| `Barracks.tsx` | 200 | v2 career + leaderboard screen | 6 |
| `weaponIcon.tsx` | 22 | SVG-ish weapon class icon helper | unused; imported as `./WeaponIcon` (case mismatch) |

---

## 4. v1 game engine (`src/game`, reachable, **0 type errors**)

| Path | Lines | Responsibilities | Notable contents |
|---|---|---|---|
| `game.ts` | 1,616 | Master orchestrator: renderer/camera, input, phases (`menu/infil/drop/combat/spectate/victory/defeat`), match setup, bots/grenades/zone/supply/skirmish updates, damage + kill resolution, revive, vehicles, HUD emission, tactical map drawing, audio hooks | ⚠️ placement bug (G-1), contract noop (G-5) |
| `world.ts` | 1,077 | Island generation: terrain heightfield, 10 POIs, roads, buildings (merged), bunker pit, trees/bushes (instanced), loot/vehicle spawn tables, explosives, tactical map canvas | `MAP_SIZE=1200`, `ISLAND_R=555`, `POIS[10]` |
| `bots.ts` | 680 | Bot AI: `BotState` (drop/loot/rotate/engage/flee/heal/revive/follow/dead), 3 difficulty tiers, sensors/hooks, squad logic | 59 bots per match |
| `player.ts` | 482 | Movement, collision, weapon state machine, recoil/spread, ADS, reload, heals, bleedout, chute, vehicle mount, ammo reserve | starts with common `p9` |
| `audio.ts` | 426 | Procedural WebAudio engine: ~25 SFX + 4 loops (wind/rain/engine/plane), 3D panning, volume buses | **no audio assets used** |
| `particles.ts` | 411 | GPU-friendly particle FX: muzzle flashes, tracers, blood, impacts, rain, smoke, explosions | quality-scaled |
| `loot.ts` | 311 | Loot rolls (rarity table, weighted weapons/attachments/ammo/meds), crates, supply drops, world meshes, pickup queries | 8-entry loot pool; crates give `acrx`/`awm` |
| `viewmodel.ts` | 284 | First-person weapon model builder + sway/bob/recoil/reload/ADS animation, muzzle world position | per-weapon assembly |
| `weaponsData.ts` | 269 | 9 weapon defs (damage/headMult/rpm/mag/reload/auto/pellets/spread/recoil/falloff/zoom/moveMult/bulletSpeed/rarityDmgBonus), 8 attachments, pools, `magSizeWith`, `opticZoom`, caliber names | executed & verified |
| `types.ts` | 251 | `GamePhase`, `SquadMode`, `Rarity`, `WeaponDef`, `LootSpec`, `HudState`, `MatchEndStats`, `SettingsData`, `UIEvent`, `UiInventoryItem` | `inventory` event declared but unused |
| `vehicles.ts` | 236 | 2 vehicle kinds (truck/buggy): hull physics, steering, boost, damage, camera modes | no heli/boat |
| `sky.ts` | 212 | Sky dome, sun/moon, 5 weather presets (`clear/dusk/rain/fog` + config), fog/light grading | weather fixed per match |
| `zone.ts` | 139 | 7-phase safe zone: wait/shrink timers, radius interpolation, gas DPS, wall mesh | executed: ends r=2 m @374 s |
| `utils.ts` | 184 | Math/RNG (`mulberry32`), vectors helpers, `raySphere`, `rayAABB`, `dist2d`, `weightedPick`, `fmtTime`, `uuid` | linear scans (no spatial hash) |

The line counts and gaps above are the audit snapshot of baseline `d4925fe`. Phases 0–3 and 4A–4B
have changed several of them; the authoritative descriptions live in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and the phase sections of
[`COMPLETION_TRACKER.md`](COMPLETION_TRACKER.md).

### Modules added by Phases 4A and 4B (not in the audit snapshot)

| Path | Role |
|---|---|
| `src/game/assets.ts`, `materials.ts` | Texture/HDRI/model cache and the 22-surface PBR material library (45 maps + 3 HDRIs, self-hosted) |
| `src/game/terrain.ts`, `water.ts`, `foliage.ts` | Five-layer splat terrain, Fresnel sea with foam mask, instanced conifers/rocks/grass |
| `src/game/pipeline.ts` | Renderer, single PMREM environment, quality-gated bloom/vignette composer, ACES `OutputPass`, calibrated exposure |
| `src/game/props.ts`, `structures.ts` | Cover props and POI architecture (towers, hangars, warehouses, lighthouse, window bays) |
| `src/game/weaponModels.ts`, `firstPersonArms.ts` | Parametric hero firearms for all nine ids and the gloved first-person arms |
| `src/game/soldierRig.ts` | Shared-geometry articulated soldier rig used by bots and peers |
| `scripts/tests/suites/{lighting,world-visual,structures,weapons-viewmodel,soldier-rig,vehicles,vfx-pooling}.test.ts` | New head-less suites (28 suites / 272 checks total) |

---

## 5. v2 engine (`src/engine`, unreachable, 331 errors)

| Path | Lines | Intended role | State |
|---|---|---|---|
| `game.ts` | 2,524 | `WarzoneGame`: full rewrite with loadouts, killstreaks, buy stations, MP peers, overlays | 254 errors; imports 24 nonexistent symbols |
| `world.ts` | 1,784 | Richer world + buy/contract spawns + colliders | `buyStations`, `collidersNear` referenced elsewhere do not exist here |
| `textures.ts` | 989 | Material library, camo textures, tiled boxes, `MeshBatcher` | missing `makeMuzzleStarTexture`, `makeSmokeTexture` used by particles |
| `weapons.ts` | 782 | 10 weapons (m4a1/ak103/acrx/mp5k/fennec/m870/m249/mk14/ax50/x16), 13 attachments, 6 camos, perks, operators, buy catalog, loadouts | superset of v1 data model |
| `player.ts` | 764 | Richer player controller | consumers expect fields it lacks (`action*`, `stats`, `killstreak`) |
| `viewmodel.ts` | 764 | New viewmodel | duplicates `weaponMesh.ts` |
| `bots.ts` | 647 | New bot AI | missing `OperatorRig`, `makeOperatorRig`, `SQUAD_COLORS` |
| `audio.ts` | 638 | New audio engine (`AudioEngine`, `audio`) | missing `sound` alias used by consumers |
| `entities.ts` | 619 | **Older** entity system (LootItem/LootCrate/AirDrop/Vehicle/EntityManager) | 12 errors (stale imports) |
| `fx.ts` | 569 | **Older** FX manager (`FXManager`) | duplicates `particles.ts` |
| `atmosphere.ts` | 593 | Day/night + weather controller | duplicates `sky.ts` |
| `loot.ts` | 549 | **Newer** loot system (`LootManager`, `BuyStationEntity`, `ContractTablet`) | coexists with `entities.ts` |
| `types.ts` | 509 | Extended type model (loadouts, camos, inventory, spectate, MP peer) | **behind** `game.ts` (missing `banner`/`toast` events, `HudSnapshot`, …) |
| `terrain.ts` | 501 | Terrain heightfield, POIs, bunkers, roads, tactical map | missing `isUnderground` |
| `particles.ts` | 437 | **Newer** `EffectsSystem` | stale texture/utility imports |
| `weaponMesh.ts` | 426 | Weaponsmith-grade mesh builder (`BuiltWeapon`, `buildWeaponMesh`) | missing `CamoId`; `WeaponDef.defaultOptic` |
| `sky.ts` | 409 | `SkySystem` + presets (incl. rejected `"overcast"`) | conflicts with own `WeatherKind` |
| `math.ts` | 352 | RNG/noise, AABB, ramps, raycasts, `SpatialHash`, pick helpers | **missing** `makeId`, `distPointToSegment` |
| `characters.ts` | 252 | Soldier rigs + procedural animation | unused elsewhere |
| `vehicles.ts` | 275 | `VehicleManager` + specs | duplicates `entities.ts` vehicle |
| `zone.ts` | 195 | `Circle`, `Zone` | consumers expect `SafeZone` |
| **Total** | **12,054** | plus `engine/game.ts` (2,524) = **14,578** | |

Also dead: `src/lib/rooms.ts` (330) — an older room backend superseded by `mpServer.ts`.

---

## 6. Backend services (`src/lib`, `src/db`)

| Path | Lines | Purpose | Status |
|---|---|---|---|
| `lib/mpServer.ts` | 276 | In-memory multiplayer store: `MpRoom`/`MpPlayer`/`MpEvent`, `pruneRooms`, `serializeRoom`, `listRooms`, `getRoom`, `createRoom`, `joinRoom`, `quickMatch`, `pushEvent`; rooms live in `globalThis.__wcMpStore` | ✅ used by `/api/multiplayer`, verified live |
| `lib/rooms.ts` | 329 | Older equivalent (`RoomRecord`, `NetPlayerState`, `summarizeRoom`, `leaveRoom`) | 🟠 quarantined (Phase 0) |
| `db/index.ts` | 65 | Lazy `getDb()` + `isDatabaseConfigured()`; cached pool on `globalThis`; fast-fail timeouts; no import-time throw | ✅ Phase 0 (B-6) |
| `lib/leaderboard.ts` | 35 | Wire types + `LEADERBOARD_LIMIT` for `GET /api/leaderboard` (dependency-free) | ✅ Phase 0 |
| `db/schema.ts` | 43 | `profiles` (id, callsign, level, xp, kills, deaths, wins, top_fives, matches_played, damage_dealt, best_placement, settings jsonb, timestamps) and `matches` (uuid, profile_id FK cascade, mode, placement, kills, damage, won, duration_sec, created_at) | no headshots/contracts/revives/accuracy |

---

## 7. API surface (as implemented)

| Method | Route | Body / query | Behaviour |
|---|---|---|---|
| GET | `/api/health` | — | `{ok, configured, error?}`; 200 when reachable, 503 when unset/unreachable |
| GET | `/api/profile` | `?id=` | `{profile, history[]}` or `{profile:null, history:[], offline:true}` |
| POST | `/api/profile` | `{id, callsign?, settings?}` | upsert, returns profile |
| POST | `/api/matches` | `{profileId, mode, placement, kills, damage, won, durationSec, xpGained}` | insert + XP/level/aggregate rollup, returns profile |
| GET | `/api/leaderboard` | — | top 20 by level → XP → wins → kills; `{entries, offline, generatedAt}`; **200 offline** |
| GET | `/api/multiplayer` | `?action=list` \| `?action=poll&code=&playerId=&since=` | room list / room+events |
| POST | `/api/multiplayer` | `{action: create\|join\|quickmatch\|leave\|ready\|config\|start\|sync, …}` | room lifecycle + state sync |
| ~~`/api/rooms/[code]/sync`~~ | — | deleted in Phase 0 (was a 1-byte file returning 405) |

Client-side callers: `GameApp.tsx` → profile (GET/POST), matches (POST). **No live caller for multiplayer or leaderboard** — those exist only in dead `engine/game.ts`.

---

## 8. Configuration files

| File | State | Notes |
|---|---|---|
| `package.json` | ✅ | name `warzone-collision` v0.1.0, `engines.node >=20.9`, scripts `dev/build/start/lint/typecheck/db:push/db:generate/db:studio/test/test:soak/test:e2e/bench/smoke` (`verify:logic` retired in Phase 3 — the suites superseded it) |
| `next.config.ts` | ✅ | Typed config, `poweredByHeader: false`; keyword/parse bug from B-1 fixed |
| `tsconfig.json` | ✅ | strict, `@/*` alias, **quarantines v2** in `exclude` (B-3) |
| `drizzle.config.ts` | ✅ | Typed config, schema `./src/db/schema.ts`, `out: ./drizzle`, URL from `process.env.DATABASE_URL` via `dotenv/config` (B-6, S-5 fixed) |
| `eslint.config.mjs` | ✅ | flat config, `eslint-config-next/core-web-vitals`, ignores build output + quarantined v2 |
| `postcss.config.mjs` | ✅ | `@tailwindcss/postcss` |
| `.gitignore` | ✅ | root-level; ignores deps, Next output, env files, logs, test artifacts |
| `.env` / `.env.example` | ✅ | `.env` ignored; `batlefield/.env.example` documents `DATABASE_URL` and offline mode |
| `batlefield/scripts/e2e.ts` | ✅ ⚠️ | **Replaces root `smoke.mjs`** (deleted in Phase 3). Full Playwright journey — tabs, DEPLOY, ZONE HUD, Space drop, `I`/`M` overlays, fire, in-session redeploy — plus `--smoke`; asserts zero page errors, zero non-allowlisted console errors and zero 4xx/5xx; **prints a SKIP and exits 0 when Chromium is absent**. Written and type-checked, **never executed here** (no Chromium) |

---

## 9. Dependencies

**Runtime (8):** `next 16.4.6` (App Router + Turbopack), `react 19.2.6`, `react-dom 19.2.6`, `three ^0.187.0` (+`@types/three ^0.187.0`), `drizzle-orm 0.45.2`, `pg 8.20.0`, `lucide-react ^1.91.0`, `dotenv 17.3.1` *(unused)*.

**Dev (12):** `typescript 5.9.3`, `@types/node 22.19.15`, `@types/react 19.2.14`, `@types/react-dom 19.2.3`, `@types/pg 8.18.0`, `eslint 9.39.4`, `eslint-config-next 16.4.6`, `tailwindcss 4.1.17`, `@tailwindcss/postcss 4.1.17`, `postcss 8.5.23`, `drizzle-kit 0.31.10`, `playwright ^1.66.0`, **`tsx`** (added in Phase 1; runs `test`/`test:soak`/`test:e2e`/`bench`/`smoke`).

**Observations:** exact pins for the framework, caret ranges for `three`/`lucide-react`/`playwright`; no lockfile committed; `playwright` present but no test script; `dotenv` unused; `@types/three` may shadow three's bundled types.

---

## 10. Generated content (no asset files)

| Category | How it is produced | Where |
|---|---|---|
| Terrain, roads, water | heightfield + `mergeGeometries` | `game/world.ts` |
| Buildings, windows, props | box/cylinder geometry with merged buffers | `game/world.ts:400-700` |
| Trees, bushes | `InstancedMesh` | `game/world.ts:1043-1055` |
| Sky, sun, stars, fog | procedural dome + shader-ish materials | `game/sky.ts` |
| Textures/materials | canvas-generated | `engine/textures.ts` (v2 only; v1 uses flat materials) |
| Weapons (3D) | per-part mesh assembly | `game/viewmodel.ts`, `engine/weaponMesh.ts` |
| All audio | WebAudio oscillators/noise buffers | `game/audio.ts` |
| Map art | 2D canvas painting | `game.drawMap()` |
| Icons | `lucide-react` | throughout |

There are **no image, audio, model or video assets** — so there are no missing-asset 404s to fix, and no art pipeline to repair. The only binaries are the five self-hosted WOFF2 fonts (+ licences) added in Phase 0. This also means the brief's "realistic sound" cannot exceed procedural synthesis until audio assets are introduced (decision D4).

---

## 11. Environment & runtime requirements

| Requirement | Details |
|---|---|
| Node | 22.x used for the audit (`.nvmrc` absent) |
| PostgreSQL | required by `src/db/index.ts`; schema must be pushed via drizzle (currently broken by config filename) |
| `DATABASE_URL` | required env var; nothing documents it |
| Network at build | Google Fonts (`next/font/google`) |
| Browser | WebGL2 + pointer lock + Web Audio; no fallbacks implemented (G-3, G-11) |
| Deployment | any Node host for Next; room state is per-process memory |

---

## 12. Verification artifacts from this audit

| What | Where |
|---|---|
| Type-check output (331 errors) | `/tmp/tsc.txt` (sandbox only) |
| Reachability script | `/tmp/reach.mjs` (sandbox only) |
| Isolated build/test copy (config fixed, fonts stubbed, v2 excluded) | `/tmp/audit/b`, `/tmp/audit/b2` (sandbox only) |
| Dev-server probes | HTTP 3010, isolated copy |
| Logic harness (weapons/zone/terrain/utils) | `logic-test.ts` in the isolated copy |

None of these artifacts are committed; the repository contains only the four audit documents as additions.

---

## Phase 2A addendum (2026-12-17)

Baseline for the tables above is still `d4925fe` + Phase 0; this section records what Phase 2A
(tasks 2.1, 2.2, 2.5, 2.6) added or changed, so the tables above are not misread as current for
those files. See `COMPLETION_TRACKER.md` §0.2 for verification.

**New modules (9)**

| Path | Lines | Purpose |
|---|---|---|
| `batlefield/src/lib/loadouts.ts` | 694 | Loadout model, defaults, weapon/stats maths (attachment deltas), finishes and level locks, strict `parseLoadouts`, lenient `sanitizeLoadouts`, `toWeaponInstances`, `startingReserve`, `activeLoadout` |
| `batlefield/src/components/Armory.tsx` | 419 | ARMORY tab: 4 kits, rename, PRIMARY/SECONDARY, class-grouped weapons, mod matrix with live stat deltas, finishes, live 3-D preview |
| `batlefield/src/components/InventoryOverlay.tsx` | 274 | In-match backpack panel driven by `InventorySnapshot` |
| `batlefield/src/game/inventory.ts` | 269 | Pure inventory rules: mount/attach/detach/move/stow/take, slot clear/swap, snapshot |
| `batlefield/src/components/EndScreen.tsx` | 193 (rewritten) | Full stat set, `#X OF Y`, XP breakdown, previous→new level bar, LEVEL UP, finish unlock |
| `batlefield/src/game/weaponPreview.ts` | 151 | Standalone Three.js weapon-preview renderer (dispose + context release) |
| `batlefield/src/components/DeathCard.tsx` | 134 | K.I.A. / death recap screen |
| `batlefield/src/game/deathRecap.ts` | 73 | Damage-recap merging + elimination distance |
| `batlefield/drizzle/0001_clammy_excalibur.sql` + `meta/0001_snapshot.json` | — | Additive `profiles.loadouts jsonb` migration |

**Changed modules**

| Path | Lines | Change |
|---|---|---|
| `batlefield/src/game/game.ts` | 2293 | `dead`/`defeat` phases, `startMatch(mode, opts)`, `deployKit`, inventory + death events, 12 new command methods, `dispose()` completeness |
| `batlefield/src/game/player.ts` | 533 | `weapons: (WeaponInstance \| null)[]`, `looseAttachments`, `reset(kit)`, `giveLoot` returns a message |
| `batlefield/src/game/types.ts` | 388 | `DeathInfo`, `SpectateInfo`, `MatchStartOptions`, `StartingKit`, inventory view types, `CamoId`/`CamoDef` |
| `batlefield/src/game/weaponsData.ts` | 362 | `CAMOS`, `camoDef`, `camosUnlockedAt`, `compatibleAttachments`, `ATTACHMENT_CLASSES`, `attachmentSlot`, `CLASS_ORDER`/`CLASS_LABELS` |
| `batlefield/src/components/GameApp.tsx` | 839 | Loadouts state + persistence, backpack/K.I.A. wiring, `I`/`Tab`, deploy with the active kit |
| `batlefield/src/components/{Lobby,Hud}.tsx` | 339 / 466 | DEPLOY/ARMORY tabs + kit summary; `[I] PACK` hint, richer spectator bar |
| `batlefield/src/db/schema.ts`, `src/lib/profile.ts`, `src/app/api/profile/route.ts` | — | `loadouts` jsonb column, read/write plumbing, API validation |
| `batlefield/scripts/verify-logic.ts` | 908 | 31 → **51** checks (loadouts, attachment deltas, inventory invariants, death recap, level-up) |

**Not started (explicitly out of scope):** 2.4 Barracks/leaderboard UI, 2.3 online multiplayer
client, 2.7 dynamic weather. The v2 quarantine (`src/engine/**`, `Gunsmith.tsx`, `Overlays.tsx`,
`Barracks.tsx`, `weaponIcon.tsx`, `lib/rooms.ts`) is unchanged — still excluded, still not deleted.

---

## Phase 2B addendum (2026-12-17)

Same baseline note as the Phase 2A addendum: the tables above describe `d4925fe` + Phase 0. This
section records what Phase 2B (tasks 2.4, 2.3, 2.7) added or changed.

**New modules (6)**

| Path | Lines | Purpose |
|---|---|---|
| `batlefield/src/game/weather.ts` | 369 | Pure weather domain: presets, `WeatherSetting`, seeded deterministic timeline, `weatherAt`, `blendWeather`/`weatherParams`, derived rain/emissive levels |
| `batlefield/src/game/multiplayer.ts` | 448 | HTTP polling client (lobby actions + 8 Hz in-match sync, ping, abortable requests, clean teardown) |
| `batlefield/src/lib/netcode.ts` | 420 | Pure wire contract + maths: strict room/sync parsers, event cursor/dedupe, peer interpolation, room readiness, bot backfill, local-state sanitising |
| `batlefield/src/game/peers.ts` | 272 | Three.js peer figures with `[HUMAN]` nameplates, interpolated movement and full disposal |
| `batlefield/src/components/OnlineLobby.tsx` | 438 | ONLINE tab: room browser, create/quick match, code join, roster, ready/host flow |
| `batlefield/src/components/CareerPanel.tsx` | 346 | BARRACKS tab: rank, career aggregates, finish tracker, match history, live leaderboard |

`CareerPanel` is deliberately **not** called `Barracks.tsx`: the quarantined v2 `src/components/
Barracks.tsx` (still excluded from TS/ESLint) had to remain untouched.

**Changed modules**

| Path | Lines | Change |
|---|---|---|
| `batlefield/src/game/game.ts` | 2612 | Weather driver + `applyWeather`/`updateWeather`, peer renderer, online session API (`setOnlineSession`/`setNetPing`/`setNetEventSink`/`netState`/`applyPeerEvents`), peer hit registration, `seed`/`humans` match options, human killfeed flags |
| `batlefield/src/components/{GameApp,Lobby,Hud}.tsx` | 945 / 398 / 490 | Online client lifecycle + deploy, four-tab lobby, ping/humans chip, HUMAN killfeed tag |
| `batlefield/src/game/{sky,particles,audio}.ts` | 194 / 433 / 443 | Sky applies blended params; rain became a 0..1 level (texture leak fixed); rain/wind loops gained click-free `setLevel` |
| `batlefield/src/lib/{progression,leaderboard,settings}.ts` | 300 / 103 / 161 | `RANKS`/`rankTitle`/`rankInfo`, leaderboard row formatting + panel states, `dynamic` weather option (legacy `random` kept) |
| `batlefield/src/game/types.ts` | 410 | `WeatherSetting` on `SettingsData`, `NetState` on `HudState`, `KillEntry.human` |
| `batlefield/src/app/api/multiplayer/route.ts` | 207 | Payload hardening (finite/range-checked state, event whitelist + caps, normalisation) |
| `batlefield/scripts/verify-logic.ts` | 1258 | 51 → **64** checks (ranks/leaderboard, weather, netcode) |

**Still not started (Phase 3):** audio asset pipeline, Playwright e2e suite, keybinding remapper,
SpatialHash/soak/perf work. The v2 quarantine is unchanged — excluded from `tsconfig.json` and
`eslint.config.mjs`, present in the tree, never imported.

---

## Phase 3 addendum (2026-12-17)

Same baseline note as the Phase 2A/2B addenda: the tables above describe `d4925fe` + Phase 0. This
section records what Phase 3 (tasks 3.1 → 3.6) added, changed or removed. **Phase 4 has not started**;
the v2 quarantine (`src/engine/**`, `Barracks.tsx`, `Gunsmith.tsx`, `Overlays.tsx`, `weaponIcon.tsx`,
`lib/rooms.ts`) is unchanged — still present, still excluded from TS/ESLint, still never imported.

**New modules (9)**

| Path | Lines | Purpose |
|---|---|---|
| `batlefield/src/lib/keybinds.ts` | 248 | Pure keymap domain: 20 actions, `RESERVED_CODES`, `sanitizeKeybinds`, `findConflicts`, `describeKey`, `bindingHint` |
| `batlefield/src/lib/accessibility.ts` | 179 | `HUD_PALETTES` (4 colourblind presets), `CALLOUT_LABELS`, `CALLOUT_TTL`/`CALLOUT_LIMIT` |
| `batlefield/src/game/spatial.ts` | 251 | Uniform hash grid (`SpatialHash`) + the linear reference it is measured against |
| `batlefield/src/game/audioAssets.ts` | 271 | Optional recorded cues: `AUDIO_CUES`, manifest parsing, `isSafeCuePath`, silent fallback |
| `batlefield/public/audio/manifest.json` | 4 | **Empty by design** — a default build requests zero audio files |
| `batlefield/public/audio/README.md` | 29 | Cue schema and how to drop in recordings |
| `batlefield/scripts/soak.ts` | 449 | 5-lifecycle soak (60 bots, 150 loot, crate, 4 vehicles, 2 peers): counts, disposal, no NaN → **10 920 checks** |
| `batlefield/scripts/e2e.ts` | 220 | Playwright journey + `--smoke`; clean SKIP without Chromium |
| `batlefield/scripts/tests/**` | 3 500 | `harness.ts` (147), `fakes.ts` (296), `run.ts` (60) and **21 suites**: accessibility 140, audio 449, contracts 112, death-recap 44, inventory 142, keybinds 198, level-crossing 65, loadouts 160, loot 246, netcode 150, placement 59, progression 248, ranks 97, settings 71, settings-api 232, spatial 225, utils 231, validation 178, weapons 192, weather 101, zone 160 → **199 checks** |

**Changed modules**

| Path | Lines | Change |
|---|---|---|
| `batlefield/src/game/audio.ts` | 1023 | Four buses → master → limiter → destination, procedural convolution tail, per-class weapon reports, surface footsteps, 3-stage reloads, 3-D culling, click-free loop fades, `attach`/`stopAllLoops`/`activeLoopCount` |
| `batlefield/src/game/game.ts` | 2720 | Spatial queries for loot/splash/colliders, bot LOD driving, callout emission, palette-driven HUD, keybind reads, ADS mode, audio loop lifecycle, disposal |
| `batlefield/src/game/{bots,player,loot,vehicles,peers,particles}.ts` | 802 / 586 / 353 / — / — / — | Allocation removal (`botQueryScratch`, scratch vectors, `seatWorld(out)`, cached peer colliders), LOD gating, hash-backed loot proximity |
| `batlefield/src/lib/settings.ts` | 218 | `adsMode`, `colorblind`, `subtitles`, `volumeAmbience`, `keybinds` in defaults, strict parse and lenient sanitise |
| `batlefield/src/components/{SettingsModal,Hud,GameApp}.tsx` | 374 / 549 / 954 | Key-binding grid, hold/toggle ADS, palette selector, subtitle strip, audio test button, settings sync |
| `batlefield/src/app/globals.css` | — | Palette variables (`--danger/--good/--hazard/--info`) consumed by the HUD |
| `batlefield/scripts/bench.ts` | 349 | Rewritten: 3-run medians, averaged LOD stats, linear-vs-hash comparison |
| `batlefield/package.json` | — | Added `test`, `test:soak`, `test:e2e`, `bench`; `smoke` → `scripts/e2e.ts --smoke`; removed `verify:logic` |

**Deleted**

| Path | Reason |
|---|---|
| `batlefield/scripts/verify-logic.ts` | Superseded by `scripts/tests/` (64 assertions → 199 checks across 21 suites) |
| `smoke.mjs` (repository root) | Superseded by `batlefield/scripts/e2e.ts`, which also reports a real SKIP instead of failing |

**Root documentation**

| Path | Lines | Change |
|---|---|---|
| `README.md` | 391 | Rewritten for a newcomer: requirements, 10-minute quickstart, offline mode, controls, settings/accessibility, audio, multiplayer, scripts, testing + measured numbers, architecture, API, honest limitations |
| `CONTRIBUTING.md` | 180 | New: gate list, code standards, layer boundaries, simulation/perf/accessibility/audio rules, test recipe, migration workflow, quarantine policy, commit/PR and docs duties |
| `docs/ARCHITECTURE.md` | 283 | New: runtime shape, layers, module map, match lifecycle, frame budgets, rendering conventions, persistence, network and audio models, testing model, "where do I add…", quarantine |
| `COMPLETION_TRACKER.md` | 595 (was 529) | New **§0.4 Phase 3** section (verification table, per-task delivery, limits); Phase 1/2 rows annotated where they cited the retired `verify:logic` |
| `PROJECT_INVENTORY.md` | this section | Unchanged elsewhere except the root/config/dependency rows above |
