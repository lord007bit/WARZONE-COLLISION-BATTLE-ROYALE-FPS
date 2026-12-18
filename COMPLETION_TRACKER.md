# COMPLETION TRACKER — WARZONE COLLISION: Battle Royale FPS

Legend: ✅ **Complete** (implemented + reachable; code-traced, runtime unverified) · 🟡 **Partial** (works but thin/incomplete vs brief) · 🟠 **Incomplete** (scaffolded, not reachable/finished) · ❌ **Broken** (implemented but defective) · ⛔ **Missing** (no implementation in the live app) · ⚠️ **Unverified** (cannot confirm without a browser/DB)

"Live" = reachable from `src/app/page.tsx`. "Dead" = unreachable code (see audit §3.2).
Audit baseline: commit `d4925fe`, branch `arena/de0638a4-warzone-collision-battle-royal`.
**Phase 0, Phase 1, Phase 2A, Phase 2B and Phase 3 remediation are applied on top of that baseline — see §0, §0.1, §0.2, §0.3 and §0.4.** Statuses below are updated accordingly.

**Phase 4 (migrating to the quarantined v2 engine) has not been started.** Everything in this file describes the live v1 tree plus the Phase 0–3 remediation on top of it.

**Current state (2026-12-17): Waves I–V-Core of `ELEVATION_PLAN.md` are shipped** — 5A/5B/5C on the
feel pass, 5D/5E/5F on the insertion, economy and endgame, 5G.0/5G/5H on brightness, landmarks,
interiors and the information layer, 5I and 5J on the tactical AI and vehicles 2.0, and then Wave V-Core
(5K cinema audio, 5L progression + AAA UI, 5N hardening and ship). The per-phase records live in
`ELEVATION_PLAN.md` §13.6 (Wave I), §13.7 (Wave II), §13.8 (Wave III), §13.9 (Wave IV) and §13.10
(Wave V-Core); this file keeps the feature matrix honest about what those waves changed.

**Wave V-Core is complete and the next step is a human playtest — not another phase.** `5M`
(online 2.0 prediction) is **deliberately deferred** (see §0.8 and `ELEVATION_PLAN.md` §13.10): the
online model is still the polling transport of §8, and this build makes no claim beyond it.

---

## 0.8 Wave V-Core — Elevation phases 5K, 5L, 5N (applied 2026-12-17)

Scope executed: **5K (cinema-grade procedural audio) → 5L (progression + AAA UI) → 5N (hardening,
telemetry, ship)**, one clean commit per phase, the full gate re-run at every boundary.

| Phase | Commit | Player-visible result |
|---|---|---|
| 5K — audio | `f57b3f0` | The island has rooms: open air / interior / bunker reverb (RT60 1.1 / 0.55 / 2.4 s) crossfading in 0.35 s, walls that cost 6 dB and 1.2 kHz, distance air absorption, supersonic cracks and whiz-bys, five material footsteps, armour crack vs flesh thud vs headshot chime, a 3-D supply-chest hum, gas-mask breath over a muffled bus, and a heartbeat that climbs 60 → 104 BPM with the music ducking under it. Victory/defeat/draw stingers, a five-sound UI kit, and subtitles for every gameplay cue |
| 5L — progression + UI | `2219eba` | 18 medals (150–1 200 XP, paid once ever), 24 daily orders (3 a day, deterministic per UTC day, claim-once), 12 perks over three tiers with every axis capped at ±8 %, 8 medal-gated calling cards; a career panel with dossier / medals / dailies / perks / trends; an **armory firing range** on the same WebGL preview (damage, headshot and TTK from the shipped ballistics); medal toasts; best-moment and next-unlock on the end screen; today's orders and the calling card on the deploy screen; a 3-2-1 host countdown in online rooms |
| 5N — hardening + ship | *(this commit)* | `npm run gate` — seven steps, one table, non-zero exit, `DATABASE_URL` scrubbed; an auto-quality stepper (> 19 ms for 3 s steps down, < 12 ms for 12 s steps up, 5 s hysteresis, Settings lock, announced never silent); F1 telemetry with a frame graph, heap and **audio** rows (loops, timers, convolvers, zone, peak, mask); four new bench rows with budgets; `budget.test.ts` (per-tier draw/triangle envelopes + real-tree JS/asset/font caps + 0 audio files) and `gate.test.ts` |

### Systems added to the live tree (Wave V-Core)

| File | Phase | Role |
|---|---|---|
| `src/game/acoustics.ts` | 5K | `zoneAt` / `volumeAt`, `occlusion`, `airAbsorb`, `heartbeatBpm`, the zone IR table (4 shared convolvers) |
| `src/game/audio.ts` (extended) | 5K | Zone crossfades, occlusion filter, mask bus, heartbeat bed, 3-D hum, `uiCue` kit, three stingers, `telemetry` |
| `src/lib/medals.ts` | 5L | 18 medals, 24 challenges, deterministic daily draw, claim-once, 8 calling cards |
| `src/lib/perks.ts` | 5L | 12 perks / 3 tiers, `PERK_CAPS`, additive-then-clamped `perkEffects`, strict `parsePerks` |
| `src/lib/career-meta.ts` | 5L | `CareerMeta` (medals, board, perks, card, `pendingXp`), strict parse / lenient sanitize, canonical compare, `warzone.career.v1` |
| `src/lib/career-charts.ts` | 5L | Placement (field-normalised), K/D and accuracy series with 0..N match handling |
| `src/lib/range.ts` | 5L | Armory damage / headshot / TTK from `weaponStats` + the engine's falloff curve |
| `src/lib/highlights.ts` | 5L | Best moment + nearest unlock |
| `src/components/{ArmoryRange,CareerCharts,MedalToast,CallingCard}.tsx` | 5L | The new UI surfaces |
| `drizzle/0002_quick_stingray.sql` | 5L | `ALTER TABLE "profiles" ADD COLUMN "career" jsonb` (additive, nullable) |
| `scripts/gate.ts` | 5N | The seven-step green board |
| `src/game/pipeline.ts` (extended) | 5N | `AUTO_QUALITY`, `createQualityState`, `stepQuality` (pure) |
| `scripts/tests/suites/{career,budget,gate}.test.ts` | 5L / 5N | 36 new checks for the career layer, the budgets and the gate |

### Verification at the Wave V-Core boundary (exact commands, run in `batlefield/`)

| Gate | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | **0 errors** (strict, no `any`, no suppressions) |
| Lint | `npx eslint .` | **0 errors / 0 warnings** |
| Unit + suite tests | `npm test` | **635 checks across 57 suites** (5L added `career` 24; 5N added `budget` 6 and `gate` 4) |
| Soak | `npm run test:soak` | **312 470 checks**, 5 lifecycles, **89 counters**, 0 leaks (`scene.children.length === 0`), 0 NaN, 0 surviving loops/timers |
| Bench | `npm run bench` | **PASS** all budgets — AI 84.5–109.1 µs (150), cover 1.7 µs (8), 5J frame add 31.9 µs (350), **recoil 62 ns (2 µs)**, **smoke LOS 1.9 µs (6 µs)**, **audio cue burst 47.1 µs (1 500 µs)**, **auto-quality 61 ns (1 µs)** |
| DB round-trip | `npm run db:roundtrip` | **77/77** — including the 5L career blob, 11 malformed career payloads → `400`, claim-once, day rollover and legacy `NULL` hydration |
| Build | `env -u DATABASE_URL npx next build` | **exit 0**, 7 routes, **1 859 KB** of JS chunks (cap 4 800 KB) |
| Everything | `npm run gate` (from `rm -rf .next`) | **GATE GREEN — 7 of 7 in 71.7 s** |

### Deferred on purpose

| Item | Status | Why, and what would change it |
|---|---|---|
| **5M — Online 2.0 prediction** | ⛔ **deferred, not attempted** | Server-authoritative movement with client prediction and rollback is a rewrite of the netcode, the room model and the hit path, and the plan's cadence rule says the human playtest decides whether the co-op prototype is worth that. The online path is unchanged: polling, client-authoritative movement, victim-authoritative damage, no rollback, no anti-cheat — stated in `README.md` and `docs/ARCHITECTURE.md` §8 |

### Feature-matrix deltas from Wave V-Core

| Item | Was | Now |
|---|---|---|
| Sound | 🟡 100 % procedural | ✅ procedural **and** positional: rooms, occlusion, air, materials, tension, mask, stingers |
| Progression | 🟡 levels/XP only | ✅ medals, dailies, perks, calling cards, career trends, armory range |
| Lobby / career UI | 🟡 no career screens | ✅ DOSSIER / MEDALS / DAILIES / PERKS / TRENDS |
| Verification | 🟡 manual gate list | ✅ one command, one table, non-zero exit, budgets and the gate itself under test |
| Online model | 🟠 polling prototype | 🟠 unchanged — **5M deferred** |

## 0.7 Wave IV — Elevation phases 5I, 5J (applied 2026-12-17)

Scope executed: **Tactical AI (5I) → Vehicles 2.0 & mobility (5J)**, one clean commit per phase, full gate
at each boundary. The plan's as-built record lives in `ELEVATION_PLAN.md` §13.9; this section keeps the
feature matrix honest about what those phases changed in the live app.

| Phase | Commit | Player-visible result |
|---|---|---|
| 5I — Tactical AI | `7d6741e` | Bots use the map: 1 600 baked cover points, smoke-aware LOS, flash blindness, 180 m gunshot hearing, last-known-position hunts (3.5 s memory / 6 s give-up), suppression that widens spread and pins, peek / strafe / suppress / grenade / retreat-and-plate / flank / third-party per difficulty, squad roles that rotate by phase with always-labelled AI callouts, and a SQUAD · AI HUD board |
| 5J — Vehicles 2.0 & mobility | `c8b824e` | Four hulls (truck, buggy, humvee, ATV) with seats, handbrake drift, nitro, damage stages, a 0.9 s fuse and one explosion per wreck; a 900 rpm turret and a 420 rpm boat pintle; four patrol boats with real buoyancy, a wake ribbon and a shoreline that stops you; a collided chase camera with speed/boost FOV; per-kind engine voices, horn, skid, detonation warning and two generated radio stations; a hull dashboard with detonation countdown; boats plotted on the minimap |

### Systems added to the live tree

| File | Phase | Role |
|---|---|---|
| `src/game/ai/cover.ts` | 5I | `CoverField.bake` / `.best` — face sampling, height and stance bands, door cost, `SpatialHash` index (12 m cells, 26 m default query) |
| `src/game/ai/perception.ts` | 5I | Sight and hearing: smoke-aware LOS through the real 5C `SmokeField`, flash, suppression, memory |
| `src/game/ai/tactics.ts` | 5I | Per-difficulty cooldowns for peek / strafe / suppress / nade / retreat+plate / flank / third-party; `nadeSafe` |
| `src/game/ai/squads.ts` | 5I | Point / support / flank assignment, phase rotation, target and gunfire sharing, revive urgency, `isAi` callouts |
| `src/game/vehicles.ts` (rewritten) | 5J | 4 kinds, spec table, 1/120 substeps, grip/slip, drift, nitro, seats, turret, fuse, stages, events |
| `src/game/boats.ts` | 5J | `Boat`, `BoatManager`, `VehicleLikeWorld`, buoyancy, shoreline, wake, pintle |
| `src/game/vehicleCamera.ts` | 5J | `ChaseCamera`, `segmentAabb`, `CAMERA` (boom, damping, FOV push, seeded shake) |
| `src/game/water.ts` (+`WakeTrail`) | 5J | 36-point ribbon, 3 m spacing, 2.6 s life, one draw call |

### Verification at the 5J boundary (exact commands, run in `batlefield/`)

| Gate | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | **0 errors** |
| Lint | `npx eslint .` | **0 errors / 0 warnings** |
| Unit + suite tests | `npm test` | **574 checks passed across 53 suites** (5J added `vehicles2` 19, `boats` 19) |
| Soak | `npm run test:soak` | **311 227/311 227 checks**, 5 lifecycles, **75 counters**, 0 leaks (`scene.children.length === 0`), 0 NaN, 0 surviving audio loops |
| Bench | `npm run bench` | **PASS** all budgets — AI 95–98 µs no-LOD / 78–84 µs LOD (150), cover 1.7–2.1 µs (8), **5J frame add 26–36 µs (350)** |
| DB round-trip | `npm run db:roundtrip` | **52/52** |
| Build | `env -u DATABASE_URL npx next build` | **exit 0**, 7 routes (`/` prerendered, 5 API routes + `_not-found`) |

Both phases are reachable from `src/app/page.tsx` with no flag: bots use cover in every match, and every
vehicle spawn is now one of the four 5J kinds with the new handling.

### Feature-matrix deltas

| Area | Before Wave IV | After |
|---|---|---|
| Bot AI | states + line-of-sight shooting, no cover, no memory of a lost target | cover seeking and peeking, suppression, grenades, retreat-and-plate, flanking, third-party pursuit, squad roles and callouts |
| Vehicles | one flat-driving truck, hits can destroy it | four kinds with seats, drift, nitro, stages, fuse, mounted guns, chase camera, engine voices and radio |
| Mobility | walk / sprint / slide / parachute | + drive a truck, buggy, humvee or ATV, board a patrol boat and man its pintle |
| HUD | vehicle bar with HP % | hull dashboard: label, seat, stage warning, HULL + km/h, NITRO, MOUNTED GUN, radio station, detonation countdown; SQUAD · AI board |
| Map | vehicles as dots | vehicles **and** boats (cyan) |

### Known limits / deferred

* Bots do not yet man vehicle guns or score drivers as kills (5K scoring), and they do not drive.
* The AI never uses the players' driving keys, so controllers have no driving bindings yet (5K).
* Radio stations are generated in-engine; there is no ownership UI and no squad voice (5K/5M).
* Only four boat docks exist, all on the same bay; boats do not tow or carry loot.

## 0.6 Wave III — Elevation phases 5G.0, 5G, 5H (applied 2026-12-17)

Scope executed: **Brightness Regression Fix (5G.0) → 5G → 5H**, continuously, one clean commit per
phase, full gate at every boundary. **No Wave IV work was started** (`5I` onward is untouched).

| Phase | Commit | Player-visible result |
|---|---|---|
| 5G.0 — Brightness regression | `3bba8d6` | Wave II whiteout root-caused (additive gas rings + a full-alpha cloud deck the camera sat inside), re-calibrated grade in every weather, Brightness slider 0.70–1.20 that persists, `lighting` suite widened to pin exposure/sun/hemi/env/bloom/vignette/pass order per tier |
| 5G — Landmarks & living world | `ce4da26` | Ten nameable POIs from 500 m (each with one animated signature) through merged-per-material, distance-LOD geometry, plus a pooled `AmbientDirector`: drifting clouds, bird boids, dust devils, horizon tracers and rain lightning clamped to +2.4 sun |
| 5H — Interiors, wetness, information layer | `79a03d1` | Hinged doors (open/close/kick, non-trapping clearance), 3-stage breakable glass with pooled shards, ladders into 5B's movement, humming loot chests, 3-hop barrel chains; rain darkening + slope puddles + ripples clamped away from specular blowout; map contours/footprints/19 named sub-areas; four-intent ping wheel with pooled world markers, distance read-out, occlusion fade and solo-safe sync |

### Verification at the 5H boundary (exact commands, run in `batlefield/`)

| Command | Result |
|---|---|
| `npx tsc --noEmit` | **exit 0, zero output** |
| `npx eslint .` | **exit 0, zero output** (0 errors / 0 warnings) |
| `npm test` | **522/522 checks across 47 suites** — includes the new `landmarks`, `ambient`, `interiors`, `wetness` and `pings` suites and the widened `lighting` suite |
| `npm run test:soak` | **276,395/276,395 across 5 lifecycles**, 35-counter manifest (adds `interiorTicks`, `interiorDoors`, `glassShatters`, `ladderClimbs`, `chestSearches`, `barrelChains`, `wetnessFrames`, `pingPlaces`, `pingProjects`, `contourLines`, `buildingFootprints`, `subAreaChecks`), 0 leaks / 0 NaN |
| `npm run db:roundtrip` | **52/52** on real PostgreSQL (PGlite): the 5G.0 Brightness/Exposure setting **and** the 5H Ping keybind persist, 11 malformed payloads rejected (the 400 path), pre-3.5/unknown-key/NULL rows hydrate |
| `env -u DATABASE_URL npx next build` | **exit 0** — same 7 routes as Phase 3 |

### Feature-matrix entries this wave changed

| Brief item | Before Wave III | After Wave III |
|---|---|---|
| POI readability | generic blocks, one silhouette | ten unmistakable landmarks with animated signatures, legible from 500 m |
| Living world | static sky | pooled clouds/birds/dust/tracers/lightning, ambient ≤ 3 draws |
| Interiors | props only | doors, breakable glass, ladders, chests and barrel chains are *fightable* |
| Weather response | sky + fog only | surfaces darken and polish, puddles form in low ground, ripples ride them |
| Tactical map | rings and POI names | contours, building footprints, 19 named sub-areas |
| Comms | none | four-intent ping wheel, world markers, distance/occlusion read-out, squad + solo |
| Brightness control | none (regression) | slider 0.70–1.20 with a calibration that cannot whiteout |
| Lobby / armory / progression | partial | **unchanged this wave** (5L owns it) |

---

## 0.5 Wave II — Elevation phases 5D–5F (applied 2026-12-17)

Scope executed: **5D → 5E → 5F**, continuously, one clean commit per phase, full gate at every
boundary. No Wave III work was started.

| Phase | Commit | Player-visible result |
|---|---|---|
| 5D — Cinematic insertion | `5187b89` | C-130 insertion with cabin/ramp/wing cameras, live ALT/SPD/HDG, jump window + horn, drop-point click on both maps with distance/ETA, wind rush and FOV warp, landing handoff into the 5B landing weight, one-key skip (`autoSkipInsertion` off by default) |
| 5E — Economy, buy stations & contracts 2.0 | `44a4f0d` | Cash ledger with animated delta, 6 fixed + 2 late stations with terminals selling 8 items, UAV 20 s/3 pulses/90 m, precision airstrike (8 s warning, 6 bombs, concrete cover), loadout drop, squadmate buyback, six contract types with stages and a threat meter, dramatic supply drops |
| 5F — Final-circle engineering | `5b0a2a6` | Six-phase zone with seeded drift, gas-wall shader, 100-durability auto-equipping gas mask (muffled audio, HUD bar), 12 s interruptible self-revive, heartbeat bed, footstep ducking, red-shift gas grade, prominent `X LEFT` |

### Verification at the 5F boundary (exact commands, run in `batlefield/`)

| Command | Result |
|---|---|
| `npx tsc --noEmit` | **exit 0, zero output** |
| `npx eslint .` | **exit 0, zero output** (0 errors / 0 warnings) |
| `npm test` | **478/478 checks across 42 suites** — includes the new `insertion`, `economy`, `stations`, `contracts2`, `zone-final` and `gasmask` suites |
| `npm run test:soak` | **242,684/242,684 across 5 lifecycles**, with a "systems exercised" manifest (insertion ticks, station props, purchases, contract chains, zone phases, mask steps, self-revive channels, recoil/slide/mantle/grenades/smoke) proving both waves ran |
| `npm run db:roundtrip` | **35/35** on real PostgreSQL (PGlite): Wave I `reticleScale`/`cameraShake`/`recoilScale` and Wave II `autoSkipInsertion` persist, 8 malformed payloads rejected (the 400 path), pre-3.5/unknown-key/NULL rows hydrate |
| `env -u DATABASE_URL npx next build` | **exit 0** — same 7 routes as Phase 3 |

### Feature-matrix entries this wave changed

| Brief item | Before Wave II | After Wave II |
|---|---|---|
| Match opening | plane fly-by | scripted C-130 insertion with a real flight line and a jump decision |
| Economy | none (contracts paid XP) | cash ledger, 8 priced items, 10 stations, buyback |
| Contracts | 2 types | 6 types, stage chains, live threat meter |
| Endgame | static gas, 7 phases | 6 phases with drift, gas mask, self-revive, heartbeat/tension mix |
| Lobby/menu | partial | **unchanged this wave** (5L owns it) |
| Customisation / armory UI | missing | **unchanged this wave** (5L/5M own it) |

Everything else in the matrix below is unchanged by Wave II; where a row still says ⛔ or 🟡 it is
because a *later* wave owns it, not because this wave skipped something in scope.

---

## 0. Phase 0 remediation — COMPLETE (2026-12-17)

Scope approved by the owner: **Phase 0 only (tasks 0.1–0.9)**, decisions D1–D5 = (a) for all.
No gameplay logic was changed. No v2 file was deleted.

### Verification (exact commands, run in `batlefield/`)

| Command | Environment | Result |
|---|---|---|
| `npx tsc --noEmit` | — | **exit 0, zero output** (331 → 0 errors) |
| `npx eslint .` | — | **exit 0, zero output** (5 → 0 errors) |
| `npm run build` | `DATABASE_URL` **unset** | **exit 0** — `✓ Running next.config.ts` · `✓ Compiled successfully in 6.8s` · `✓ Finished TypeScript in 5.8s` · `✓ Generating static pages (5/5)` · 7 routes (`/`, `/_not-found`, health, leaderboard, matches, multiplayer, profile) |
| `npm run dev` | `DATABASE_URL` **unset** | ready in 393 ms; `GET /` → **200** (11,876 B) |
| `GET /api/profile?id=smoke_phase0` | offline | **200** `{"profile":null,"history":[],"offline":true}` |
| `GET /api/profile` (no id) | offline | 400 `{"error":"id required"}` — intentional contract, unchanged |
| `GET /api/leaderboard` | offline | **200** `{"entries":[],"offline":true,"generatedAt":"…"}` |
| `GET /api/multiplayer` | offline | **200** `{"rooms":[]}` |
| `GET /api/health` | offline | 503 `{"ok":false,"configured":false,"error":"DATABASE_URL is not set (offline mode)"}` |
| `POST /api/matches` | offline | **200** `{"ok":false,"offline":true}` |
| `GET /fonts/rajdhani-latin-400.woff2` | dev server | **200**, 14,976 B, `font/woff2` |
| Unreachable DB (`DATABASE_URL` → closed port 5999) | configured | health 503 `database unreachable`; leaderboard 200 offline (0.30 s); profile 200 offline (0.21 s); matches 200 offline (0.17 s) — no hang, no crash |

### Tasks delivered

| Task | Change | Files |
|---|---|---|
| 0.1 | `next.config.js` (TypeScript inside a `.js`) → typed **`next.config.ts`** | `next.config.js` (deleted), `next.config.ts` (new) |
| 0.2 | Implemented `GET /api/leaderboard`; deleted the dead `/api/rooms/[code]/sync` route | `src/app/api/leaderboard/route.ts`, `src/lib/leaderboard.ts` (new), `src/app/api/rooms/` (removed) |
| 0.3 | Quarantined v2 in **both** `tsconfig.json` and `eslint.config.mjs` (excluded, not deleted) | `tsconfig.json`, `eslint.config.mjs` |
| 0.4 | Removed write-during-render ref (`settingsRef`, unused) | `src/components/GameApp.tsx` |
| 0.5 | `drizzel.config.json` → typed **`drizzle.config.ts`** reading `process.env.DATABASE_URL` via `dotenv/config`; hardcoded credentials gone; output dir `./drizzle` | `drizzel.config.json` (deleted), `drizzle.config.ts` (new) |
| 0.6 | Lazy DB access: `getDb()` + `isDatabaseConfigured()`, no import-time throw, single cached pool, fast-fail timeouts; API routes answer `offline: true` instead of 500 | `src/db/index.ts`, `src/app/api/{profile,matches,health}/route.ts` |
| 0.7 | `.gitignore`, `.env.example`, committed `package-lock.json`, package metadata + scripts (`typecheck`, `lint`, `build`, `db:push`, `db:generate`, `db:studio`, `smoke`), rewritten `README.md` | repo root + `batlefield/` |
| 0.8 | Fonts self-hosted (5 WOFF2 + licences in `public/fonts`), `@font-face` in `globals.css`, preload links in layout, `next/font/google` removed → offline builds work | `src/app/{layout.tsx,globals.css}`, `public/fonts/*` |
| 0.9 | This section | `COMPLETION_TRACKER.md` |

### Notes and deliberate non-changes

- **Quarantined, not deleted:** `src/engine/**` (21 files), `Overlays.tsx`, `Gunsmith.tsx`, `Barracks.tsx`, `weaponIcon.tsx`, `src/lib/rooms.ts` remain in the tree, excluded from TypeScript and ESLint. They are still dead code — see §7.
- **Gameplay untouched:** `src/game/**` and the live components are behaviourally unchanged; the only component edit is deleting an unused ref.
- **Known bugs preserved on purpose** for Phase 1: `deaths + 1` on every match, placement off-by-one, settings write-only persistence, offline XP drop.
- `npm run db:push` was **not** executed against a live PostgreSQL (none available in the audit sandbox). The config file, env plumbing and scripts are in place and type-checked; first run against a real instance is part of Phase 1 verification.

---

---

## 0.1 Phase 1 remediation — COMPLETE (2026-12-17)

Scope approved by the owner: **Phase 1 only (tasks 1.1–1.10)**. Phase 2 features (inventory UI,
Gunsmith/loadouts, Barracks, multiplayer client, dynamic weather) were **not** started.
The v2 quarantine is unchanged (excluded, not deleted) and `allowedDevOrigins` (from the Phase 0
preview fix) is intact.

### Verification (exact commands; every one below was executed)

| Command / probe | Environment | Result |
|---|---|---|
| `npx tsc --noEmit` | — | **exit 0**, zero output |
| `npx eslint .` | — | **exit 0**, zero output |
| `npm run build` | `DATABASE_URL` **unset** | **exit 0** — `✓ Compiled successfully in 7.2s`, `Finished TypeScript in 6.4s`, 5/5 static pages, 7 routes |
| `npm run verify:logic` *(retired in Phase 3 — superseded by `npm test`)* | no browser, no DB | **31/31 checks passed** (`scripts/verify-logic.ts`) |
| `npm run db:push` | **real PostgreSQL 19** on an already-populated schema | `ALTER TABLE … ADD COLUMN died/headshots/contracts/revives/accuracy/total_teams/xp_gained` + unique index → `[✓] Changes applied` (additive, no data loss) |
| `npm run db:push` | **real PostgreSQL**, empty database | tables + FK created from the schema |
| `npm run db:generate` | offline | `drizzle/0000_tranquil_speed.sql` + `meta/` written (17 columns per table, 1 FK, 1 unique) |
| `npm run db:migrate` | **real PostgreSQL**, empty database | `[✓] migrations applied successfully!` — same 34 columns as `db:push` |
| `GET /api/health` | DB up | **200** `{"ok":true,"configured":true}` |
| `POST /api/profile` (callsign + partial settings) | DB up | **200** — callsign uppercased (`nightowl` → `NIGHTOWL`), settings merged into a complete object (missing volumes filled with defaults) |
| `GET /api/profile?id=…` | DB up | **200** — profile + settings round-trip byte-identical |
| `POST /api/matches` **win** (`won:true, died:false`) | DB up | **200**, `leveledUp:true`; profile → `level 2, xp 700, kills 3, deaths 0, wins 1, topFives 1, matchesPlayed 1, bestPlacement 1, headshots 2, contracts 1, revives 2` — **`deaths` stayed 0** |
| same `clientMatchId` replayed | DB up | **200** `{"ok":true,"duplicate":true}` — aggregates unchanged, still 2 match rows in SQL |
| `POST /api/matches` **loss** (`died:true`, placement 5) | DB up | **200** → `deaths 1, wins 1 (unchanged), matchesPlayed 2, topFives 2, bestPlacement 1 (unchanged)` |
| `GET /api/leaderboard` | DB up | **200**, `offline:false`, 1 entry: `rank 1 · NIGHTOWL · level 2 · xp 1120 · wins 1 · kills 4 · deaths 1 · kd 4` |
| direct SQL inspection | DB up | `profiles` row and 2 `matches` rows match the API output exactly (unique `client_match_id`, per-match `died/headshots/contracts/revives/accuracy/total_teams/xp_gained`) |
| 10 malformed match payloads | DB up | **all HTTP 400** with a precise field list (see below) |
| malformed JSON body | DB up | **400** `{"error":"invalid JSON body"}` |
| 7 malformed profile payloads (long/short/illegal callsign, `NaN` sensitivity, out-of-range FOV, unknown enum, illegal id) | DB up | **all HTTP 400** with field-level messages |
| database **stopped** mid-run | `DATABASE_URL` set | health **503** `database unreachable`; profile/matches/leaderboard **200** with `offline:true`; page **200**; responses in **9 ms** (no hang, no crash, no stack dump) |
| database **restarted** | `DATABASE_URL` set | health **200** again and the profile read succeeds **without restarting Next** (pool self-heals) |
| dev server + preview proxy headers (`Origin: https://<port>.e2b.app`) | DB up | `/` **200**, 21 `/_next/static/*` assets, no cross-origin block warnings |

Field-level rejections actually observed:

```
kills: null                400  kills: must be a finite number
kills: 999999              400  kills: must be between 0 and 100
kills: 2.5                 400  kills: must be an integer
damage: -500               400  damage: must be between 0 and 100000
xpGained: 1e12             400  xpGained: must be between 0 and 50000
xpGained: 1e999            400  xpGained: must be a finite number
durationSec: 99999         400  durationSec: must be between 0 and 7200
accuracy: 200              400  accuracy: must be between 0 and 100
contracts: 999             400  contracts: must be between 0 and 20
headshots > kills          400  headshots: must not exceed kills
won + placement 5          400  placement: a won match must be placement 1
mode: "trios"              400  mode: must be one of solo, duo, squad
```

### Tasks delivered

| Task | Change | Files |
|---|---|---|
| 1.1 | Placement maths extracted to a pure module: `enemyTeamsAlive + 1`, floored at #2 for a defeat, clamped to the lobby size. `Game` counts enemy teams (excluding team 0) and `totalTeams` now comes from `teamCountForMode`. `checkMatchEnd` no longer declares a mutual wipe a victory. | `src/game/placement.ts` (new), `src/game/game.ts` |
| 1.2 | Additive columns (`died`, `headshots`, `contracts`, `revives`, `accuracy`, `total_teams`, `xp_gained` on `matches`; `headshots`, `contracts`, `revives` on `profiles`) plus unique `matches.client_match_id` for idempotency. The engine tracks `died/headshots/revives/shotsFired/shotsHit`, computes accuracy per projectile and reports it through `MatchEndStats`. `deaths` advances **only** when `died === true`. | `src/db/schema.ts`, `drizzle/*`, `src/app/api/matches/route.ts`, `src/game/{types,game}.ts`, `src/components/{GameApp,EndScreen}.tsx` |
| 1.3 | Deterministic settings precedence: no local cache → server wins; local cache older than the server's `updatedAt` → server wins; local newer → local wins and is pushed back. Every edit writes `localStorage` + posts the full patch; `SettingsModal` stays driven by the same state. The sync timestamp only advances when the server acknowledges. | `src/components/GameApp.tsx`, `src/lib/settings.ts` (new) |
| 1.4 | `prevIsProfile()` deleted. The shared `rollUpCareer` applies XP/level/aggregates on `offline: true` **and** in the network-failure `catch`. Unsynced matches are queued in `localStorage` with their `clientMatchId` and replayed on load, on `online`, and after each successful match; the queue is bounded, validated on read, and drops payloads the API permanently rejects. | `src/components/GameApp.tsx`, `src/lib/matchQueue.ts` (new), `src/lib/progression.ts` (new) |
| 1.5 | Pause/abandon available in `infil`, `drop`, `combat` and `spectate` via `Escape` and the pause panel; pause state is emitted by the engine (`{type:"pause"}`) instead of being guessed from `document.pointerLockElement`. Spectate cycling (`Q`/`E`, arrow keys, HUD buttons) plus `LEAVE` → result screen. Spectating skips player movement but keeps bots/zone running so the squad can still win. | `src/game/game.ts`, `src/components/{GameApp,Hud}.tsx` |
| 1.6 | `PointerControl`: native pointer lock untouched; denial detected three ways (feature probe, promise rejection / `pointerlockerror`, 1.5 s watchdog) and answered with drag-to-look via `setPointerCapture`. Look deltas for both modes now come from one place; the HUD shows a non-intrusive "FALLBACK LOOK — DRAG TO AIM · LMB FIRE · RMB AIM" hint and the engine announces why. | `src/game/controls.ts` (new), `src/game/game.ts`, `src/components/Hud.tsx` |
| 1.7 | `probeWebGL2()` runs before construction (derived on the client, no cascading effect state); `Game.createRenderer` throws a typed `GameInitError`; a React `ErrorBoundary` + `FatalScreen` render a military-styled explanation instead of a black canvas. | `src/game/capabilities.ts` (new), `src/components/{ErrorBoundary,FatalScreen}.tsx` (new), `src/components/GameApp.tsx` |
| 1.8 | One XP curve for client, API and engine: `xpForLevel`, bounded `applyXp`, placement bands, `rollUpCareer`, `accuracyPercent`. Every previous duplicate removed (`GameApp`, `api/matches`, `finishMatch`). | `src/lib/progression.ts` (new) + consumers |
| 1.9 | `updateContractsPassive()` is a real timed-contract tick (SURVIVOR, 3:00) and the recon contract binds to a POI chosen at match start with a 25 m radius — the hard-coded `(300,-350)` + `y > 40` check is gone. Contract definitions/maths live in a pure module; rewards stay in `Game`. | `src/game/contracts.ts` (new), `src/game/game.ts`, `src/components/Hud.tsx` |
| 1.10 | `PayloadReader` validates every inbound field (type, finiteness, integer-ness, range) and collects all issues; caps are enforced as ranges; cross-field rules (`placement ≤ totalTeams`, `headshots ≤ kills`, win ⇒ placement 1) return 400 with a field list. The level-up loop is bounded and `MAX_XP_GAIN` is a hard ceiling. | `src/lib/validation.ts` (new), `src/app/api/{matches,profile}/route.ts` |
| — | Logic harness, needed to *prove* 1.1/1.8/1.9 without a browser: 31 assertions over the shipping modules. | `scripts/verify-logic.ts` (new; **superseded in Phase 3 by `scripts/tests/`**, 21 suites), `tsx` devDependency, `verify:logic` script (now `test`) |

### Notes, limits and deliberate choices

- **Verified without a browser.** Everything above is HTTP/SQL/unit level. The pointer-lock
  fallback, the WebGL failure screens and the offline queue's browser behaviour are code-traced but
  **not** exercised in a real browser in this sandbox (no WebGL, no Chromium) — marked ⚠️ above
  rather than ✅.
- **The "real PostgreSQL" used for verification** was `PGlite` (Postgres 19 compiled to WASM)
  exposed over the actual Postgres wire protocol on `127.0.0.1:55432`, installed **outside the
  repository**. `pg`, `drizzle-kit push` and `drizzle-kit migrate` talked to it unmodified; it is
  not a repo dependency and nothing about it is committed. `db:push` was additionally exercised
  against the *previous* schema, which is what proves the migration is additive.
- **`clientMatchId` is now required** by `POST /api/matches`. A client that omits it gets a 400;
  the shipped client always sends one.
- **A squad win while dead is legitimate**: `won` and `died` may both be true (the team won, the
  player did not). Only `won` + `placement !== 1` is rejected.
- **`db:generate` no longer needs `DATABASE_URL`** (it is a local schema→SQL operation); every
  command that connects still refuses to run without it, with an actionable message.
- **Pool error handler** added in `src/db/index.ts`: an idle client losing its connection now logs
  one line instead of an unhandled `error` event stack dump, and the pool reconnects by itself.
- **Still open after Phase 1** (unchanged, by scope): inventory UI, loadouts/Gunsmith, Barracks
  career screen, multiplayer client, dynamic weather, keybinding remap, audio pass, browser e2e.

---

## 0.2 Phase 2A remediation — COMPLETE (2026-12-17)

Scope approved by the owner: **Phase 2A only — tasks 2.1, 2.2, 2.5, 2.6**. Tasks **2.4** (Barracks /
Leaderboard UI), **2.3** (online multiplayer client) and **2.7** (dynamic weather) were **not
started** and remain open by explicit instruction. The v2 quarantine is unchanged (excluded from
`tsconfig.json`/`eslint.config.mjs`, not deleted) and `allowedDevOrigins` is intact.

### Verification (exact commands; every row below was executed)

| Command / probe | Environment | Result |
|---|---|---|
| `npx tsc --noEmit` | — | **exit 0**, zero output |
| `npx eslint .` | — | **exit 0**, zero output (**0 errors, 0 warnings**) |
| `npm run verify:logic` *(retired in Phase 3 — superseded by `npm test`)* | no browser, no DB | **51/51 checks passed** (`scripts/verify-logic.ts`, +20 for 2.1/2.2/2.5/2.6) |
| `npm run build` | `DATABASE_URL` **unset**, clean `.next` | **exit 0** — Compiled successfully, `Finished TypeScript in 6.9s`, `Generating static pages (5/5)`, 7 routes (`/`, `/_not-found`, health, leaderboard, matches, multiplayer, profile) |
| `npm run db:generate` | offline | `drizzle/0001_clammy_excalibur.sql` = `ALTER TABLE "profiles" ADD COLUMN "loadouts" jsonb;` + `meta/0001_snapshot.json` + journal entry |
| `npx drizzle-kit push --force` | **real PostgreSQL 19**, schema already holding 1 profile + 2 matches | exactly one statement applied (`ADD COLUMN "loadouts" jsonb`); the existing profile row and both match rows survived; `loadouts` is `NULL` on the pre-existing row |
| `npx drizzle-kit migrate` | **real PostgreSQL**, empty scratch database `phase2a_migrate` | `[✓] migrations applied successfully!` — `profiles` **18 columns**, `matches` **17 columns**, indexes `matches_pkey` + `matches_client_match_id_unique` (identical to `db:push`) |
| `POST /api/profile` with a full 4-kit loadout envelope | DB up | **200** `{"ok":true}` |
| `GET /api/profile?id=…` | DB up | **200** — the 4 kits + `activeIndex` round-trip byte-identically |
| `POST /api/profile` changing `activeIndex` 0→2 and one camo→`desert` | DB up | **200**, re-read confirms both |
| **11** malformed loadout payloads | DB up | **all HTTP 400** with a precise field path (list below); the stored kit was unchanged afterwards |
| `POST /api/profile` **without** `loadouts` | DB up | **200** — default 4 kits persisted (`OVERWATCH`…`JUGGERNAUT`), so a fresh profile is never kit-less |
| `POST /api/profile` settings-only update | DB up | **200** — stored kits untouched |
| `POST /api/matches` after the loadout work | DB up | **200**, career rollup unchanged (level/wins/deaths/aggregates from §0.1 still correct) |
| `GET /api/leaderboard` | DB up | **200**, `offline:false`, 4 entries |
| database **stopped** mid-run | `DATABASE_URL` set | `/api/health` **503** `database unreachable`; `GET /api/profile` **200** `offline:true`; `GET /api/leaderboard` **200** `offline:true`; `POST /api/profile` with a valid loadout **200** `{"ok":false,"offline":true}`; `POST` with an invalid `activeIndex` still **400** (validation is local, not DB-dependent); `/` **200** |
| database **restarted** | `DATABASE_URL` set | `/api/health` **200** and all reads succeed **without restarting Next** (pool self-heals; the new column is read immediately) |
| dev server (`-H 0.0.0.0`, `DATABASE_URL` unset) | offline | `/` **200**, `/api/health` **503** `{"ok":false,"configured":false}`, `/api/profile?id=…` **200** `offline:true`, `/api/leaderboard` **200** `offline:true`, `/api/multiplayer` **200** `{"rooms":[]}`; 20 `/_next/static/*.js` assets fetched, **7.27 MB** scanned, all five new UI markers present (`ARMORY`, `BACKPACK`, `K.I.A.`, `SPECTATING`, `LOADOUT`) |
| head-less engine harness (`tsx`, real `Player` + `inventory` + `loadouts`, no WebGL) | no browser | `player.reset(kit)` for the BREACHER kit deploys `m870(6/common/desert)` primary, `ak(30/common/desert)` secondary, `p9` sidearm, `slot 0`, reserve `{12g:18, 762:60, 9mm:15}`; an incompatible `scope4x` pickup is stowed in the backpack (`+4X ACOG (BACKPACK)`) instead of mounting; the backpack snapshot reports mags, mounted mods, empty slots and loose mods as expected |

Field-level rejections actually observed on `POST /api/profile` (all **400**, stored kit unchanged):

```
4x scope on a shotgun primary         loadouts.0.primary.attachments.optic: not compatible with this weapon class
unknown weapon id                     loadouts.0.primary.defId: must be a known weapon
unknown camo                          loadouts.0.primary.camo: must be a known finish
3 kits                                loadouts.loadouts: must be between 4 and 4
activeIndex 9                         loadouts.activeIndex: must be between 0 and 3
muzzle in the mag slot                loadouts.1.secondary.attachments.mag: not compatible …
two primaries                         loadouts.2: primary and secondary must differ
unknown attachment                    loadouts.0.secondary.attachments.muzzle: must be a known attachment
empty kit name                        loadouts.3.name: must be 1–14 characters
numeric defId                         loadouts.0.primary.defId: must be a string
loadouts as a JSON string             loadouts: must be an object
attachments as an array               loadouts.0.primary.attachments: must be an object
```

### Tasks delivered

| Task | Change | Files |
|---|---|---|
| **2.1** Inventory / backpack | The already-declared-but-unused `inventory` UI event is now a real snapshot: `InventorySnapshot` (`weapons[]` with rarity, name, mag/reserve, mounted mods and empty mount slots, `ammo[]` per caliber, `consumables` with carry limits, `loose[]` backpack mods, `activeSlot`). `inventory.ts` is a pure rules module (`canMount`, `attachToWeapon`, `detachFromWeapon`, `moveAttachment`, `stowAttachment`, `takeLoose`, `clearWeaponSlot`, `swapWeaponSlots`, `freeAttachmentSlots`, `weaponView`, `looseViews`, `snapshotInventory`, `CARRY_LIMITS`). `Game` exposes `equipSlot`, `useItem("plate"/"bandage"/"medkit")`, `dropWeapon`, `dropCarry`, `mountLoose`, `unmountAttachment`, `transferAttachment`, `dropLoose`, `attachmentSlotsFor`, `setInventoryOpen`, `dismissDeath`. Dropped items become **real** `LootManager` pickups (weapons keep their rarity, camo and mounted mods; consumables stack into a crate-style pickup), so the backpack interacts with the world instead of deleting items. `Player` carries `weapons: (WeaponInstance \| null)[]` + `looseAttachments` and `giveLoot()` returns a message, stowing what does not fit. `I`/`Tab` toggles the panel mid-match; opening it releases pointer lock through the existing `PointerControl` (which also keeps the drag-to-look fallback intact) and blocks fire/look input through the same `setUiBlocking` path the map overlay already used. | `src/game/{types,inventory,player,game}.ts`, `src/components/{InventoryOverlay,GameApp,Hud}.tsx` (new `InventoryOverlay`, new `inventory`, new `Hud` `[I] PACK` hint) |
| **2.2** Loadouts / Armory | Strictly typed loadout model in `src/lib/loadouts.ts`: `LOADOUT_SLOT_COUNT = 4` kits of `{id, name, primary, secondary}` with per-weapon `{defId, attachments, camo}`, sensible defaults (`OVERWATCH` m4+vector, `BREACHER` m870+ak, `LONGSHOT` svd+p9, `JUGGERNAUT` m249+m4), `weaponStats(defId, attachments)` + `STAT_ROWS` (damage, RPM, mag, ADS zoom, recoil V/H, hip/ADS spread, reload, range) driving **live stat deltas**, `toggleAttachment`/`withWeapon`/`pruneAttachments` compatibility rules, six finishes (`carbon`, `desert`, `woodland`, `arctic`@2, `crimson`@4, `gold`@6) and `camosUnlockedBetween` for the level-up milestone. Persisted through a **new `profiles.loadouts` jsonb column** (additive migration `0001`) holding `{loadouts, activeIndex}` — the active index lives inside the envelope instead of a second column, so there is one validation path. `parseLoadouts` (strict, via `PayloadReader`) guards `POST /api/profile`; `sanitizeLoadouts`/`parseLoadouts` also run on read and on the `localStorage` cache, so a corrupt row or an old profile degrades to the defaults. The client mirrors the **settings precedence rule exactly** (`resolveLoadouts`: no cache → server, cache older than `updatedAt` → server, cache newer → cache wins and is pushed back). `Lobby` gains a **DEPLOY / ARMORY** tab switch; `Armory` renders slot pickers (3 kits + rename), PRIMARY/SECONDARY switch, class-grouped weapon list, a mount matrix with live stat deltas, finish swatches with lock levels, and a **live 3-D preview** (`weaponPreview.ts`, its own canvas/renderer, disposed on unmount *and* on tab switch — `renderer.dispose()` + `forceContextLoss()` + geometry/material disposal) that previews the same `WeaponInstance` the match will spawn. `startMatch(mode, {loadout, level, xp})` → `Game.deployKit()` → `player.reset(kit)`: full mags, reserve = 3/2/1 mags by role (capped at 600 rounds per caliber), 1 plate / 1 bandage, and the chosen camo is applied in the first-person `viewmodel.ts` (`setWeapon(WeaponInstance)` now recolours the gun from the finish). Kits always deploy at **common** rarity so ground loot and crates stay worth chasing. | `src/lib/loadouts.ts` (new), `src/game/weaponPreview.ts` (new), `src/db/schema.ts`, `src/lib/profile.ts`, `src/app/api/profile/route.ts`, `src/game/{types,weaponsData,viewmodel,player,game}.ts`, `src/components/{Armory,Armory 3-D preview,Lobby,GameApp}.tsx`, `drizzle/0001_clammy_excalibur.sql` (new), `drizzle/meta/0001_snapshot.json` (new), `drizzle/meta/_journal.json` |
| **2.5** K.I.A. card + spectator HUD | The engine emits a structured `{type:"death", info: DeathInfo}` event carrying killer callsign, `killerIsAI`, weapon name + rarity (+ finished name), elimination distance in metres, headshot flag, a **damage recap** (last hits, merged within the window by `deathRecap.ts`: `recordRecap`, `recapEntries`, `eliminationDistance`, `RECAP_LIMIT`, `RECAP_MERGE_WINDOW`) and `squadmatesAlive`. The new phase `"dead"` freezes player input and look but keeps the world simulating; `GameApp` renders `DeathCard` (military K.I.A. screen) with **SPECTATE SQUAD** (only when teammates are alive) and **LEAVE MATCH**; `Space`/`Enter` dismiss the card, `Escape` closes it. Solo or a wiped squad goes straight to the Defeat `EndScreen`; `dismissDeath()` decides which. The spectator bar (`Hud.SpectatorBar`) shows the spectated teammate's callsign, health/armour, active weapon, kills, `ALIVE n/m`, `Q`/`E` + arrow-key cycling and an explicit **LEAVE MATCH** button, all fed by `HudState.spectate: SpectateInfo \| null` (`spectateInfo()`). | `src/game/deathRecap.ts` (new), `src/components/DeathCard.tsx` (new), `src/game/{types,game}.ts`, `src/components/{GameApp,Hud}.tsx` |
| **2.6** Match-end depth | `EndScreen` now prints the full Phase 1 stat set — `#X OF Y`, eliminations, damage, survival time (`m:ss`), headshots, accuracy %, contracts, revives — above the existing XP breakdown, plus a previous→new level bar with a real `LEVEL UP` callout on threshold crossing (from `rolled.leveledUp`, not guessed) and a **finish-unlock milestone** (`camosUnlockedBetween(prevLevel, newLevel)`, with the next locked finish named when nothing unlocked). The new phase `"defeat"` exists so a K.I.A. loss and a squad-wipe win render different screens. | `src/components/{EndScreen,GameApp}.tsx`, `src/game/types.ts` |
| — | 20 new head-less assertions for 2.1/2.2/2.5/2.6: default kits valid and deployable, attachment deltas == engine effects, strict parser rejects incompatible/unknown data, sanitiser always yields a playable set, finishes gate by level, deploy kit mags/reserve, mod pruning on weapon switch, loadout equality, attach/detach ammo legality, incompatible mount refused without mutation, atomic transfer, slot clearing falls back, slot swap keeps the active weapon, stow → backpack → refuse, loose mod bookkeeping, snapshot contents, recap merging, distance rounding/bounds, level-up crossing, active kit always indexable. | `scripts/verify-logic.ts` (**retired in Phase 3** → `scripts/tests/suites/*.test.ts`) |

### Notes, limits and deliberate choices

- **Still no browser, no WebGL and no Chromium in this sandbox.** The 3-D armory preview, the
  backpack panel's hit-testing, the K.I.A. card and the spectator bar were verified by
  type-checking, linting, the head-less `Player`/`inventory` harness, HTTP route checks and the
  presence of their code in the compiled client bundles — **not** by clicking them. Every row they
  affect carries a ⚠️ next to its status in §3–§6.
- **"Real PostgreSQL"** was again `PGlite` (Postgres 19/WASM) on the wire protocol at
  `127.0.0.1:55432`, installed **outside** the repo. `pg`, `drizzle-kit push` and `drizzle-kit
  migrate` talked to it unmodified; nothing about it is committed.
- **The migration is strictly additive.** `profiles.loadouts` is nullable; pre-existing rows keep
  `NULL` and are reported to the client as the default 4 kits (same policy as settings), so no data
  backfill is needed. `active_loadout` was **not** added as a column — the index lives in the jsonb
  envelope, one validation path, one migration.
- **One mount rule.** `Player.giveLoot` mounts an attachment on the **active** weapon when the slot
  is free and compatible, otherwise stows it (backpack capacity `CARRY_LIMITS.loose = 6`, refusing
  beyond that). World pickups and the backpack panel now share it — the duplicated slot-guessing
  branch in `tryPickup` is gone.
- **Balance:** loadout weapons are always `common` rarity, reserve is 3/2/1 magazines by role, and
  carry caps are 5 plates / 8 bandages / 3 medkits / 4 grenades — ground loot, crates and rarities
  are still the only way to get better guns.
- **`POST /api/profile` contract is unchanged** except for the optional `loadouts` field; a client
  that omits it keeps whatever it had (and a brand-new profile gets the defaults).
- **Still open after Phase 2A** (by scope): Barracks/Leaderboard UI (**2.4**), online multiplayer
  client (**2.3**), dynamic weather (**2.7**), keybinding remap, audio pass, browser e2e.

---

## 0.3 Phase 2B remediation — COMPLETE (2026-12-17)

Scope approved by the owner: **Phase 2B only (tasks 2.4, 2.3, 2.7)**. Phase 3 (audio asset
pipeline, Playwright e2e, keybinding remapper, SpatialHash) was **not** started. The v2 quarantine is
unchanged: `Barracks.tsx`, `Gunsmith.tsx`, `Overlays.tsx`, `weaponIcon.tsx`, `src/engine/**` and
`src/lib/rooms.ts` are still excluded from TS/ESLint and still present (**none were deleted or
overwritten** — the new career screen is `CareerPanel.tsx` precisely so the quarantined
`Barracks.tsx` could stay untouched). `allowedDevOrigins` is intact.

### Verification (every command below was executed)

| Command / probe | Environment | Result |
|---|---|---|
| `npx tsc --noEmit` | — | **exit 0**, zero output |
| `npx eslint .` | — | **exit 0** — 0 errors, **0 warnings** |
| `npm run verify:logic` *(retired in Phase 3 — superseded by `npm test`)* | no browser, no DB | **64/64 checks** (51 → 64: **+13** for 2.4/2.7/2.3) |
| `npm run build` | `DATABASE_URL` **unset**, clean `.next` | **exit 0** — `Finished TypeScript`, 5/5 static pages, 7 routes |
| **two-client HTTP flow** (39 assertions) | live dev server | `create → list → join (lower-case code) → ready → guest-start refused → host start (seeded) → sync A→B and B→A → positions + `shot`/`hit` events exchanged per client, own events never echoed → cursor suppresses replays → `leave` → roster shrink → room pruned` |
| **real `MultiplayerClient` ×2** (16 assertions, `tsx` against the live server) | live dev server | `create`/`list`/`join`/`poll` (sees the peer's ready flag)/`start`/`beginSync` on both clients: each received the **other's peer row with its published position**, measured a **real round-trip ping (ms)**, received the other's `shot`/`hit` event, **no duplicate `seq`**, no self-echo, `stopSync` halted traffic, `leave` cleared both rooms, `dispose` let the process exit (no dangling intervals) |
| **payload-hardening probe** (13 assertions) | live dev server | `null`/string where a number belongs is ignored, `z 999999 → 4000`, `hp 99999 → 1000`, `armor -50 → 0`, `kills -5 → 0`, `weaponId` capped at 24 chars, `yaw` bounded, invalid `chute` ignored, unknown event type dropped, oversized event data dropped, batch capped at 12, invalid JSON body → **400**, sync from a non-member → **403**, unknown room → **400** |
| `GET /api/health` | DB up | **200** `{"ok":true,"configured":true}` |
| `POST /api/matches` ×3 for two fresh profiles | DB up | **200** — wins/kills/deaths/XP persisted |
| `GET /api/leaderboard` | DB up | **200** `offline:false`, 6 ranked rows in ascending `rank`, ordered by level → XP; `VULTURE` shows `wins 1`, real `kd`, `level ≥ 2`, `xp > 0` |
| `GET /api/profile?id=…` | DB up | **200** — aggregates match the board; history rows carry `mode/placement/totalTeams/kills/damage/headshots/durationSec/won/died` (what the BARRACKS table renders) |
| database **stopped** mid-run | `DATABASE_URL` set | health **503** (18 ms) · profile **200** `offline:true` (10 ms) · leaderboard **200** `offline:true`, no rows (13 ms) · `POST /api/matches` **200** `offline:true` (9 ms) · **`POST /api/multiplayer` still creates a room (7 ms)** · `/` **200**, 12,498 B |
| database **restarted** | `DATABASE_URL` set | health **200** and the 6-row leaderboard returns **without restarting Next** |
| dev server (`-H 0.0.0.0`, `DATABASE_URL` unset) | offline | `/` **200**, `/api/health` **503** `configured:false`, profile/leaderboard **200** `offline:true`, `/api/multiplayer` **200** `{"rooms":[]}` |
| client bundles | dev server | 22 `/_next/static/*.js` assets, **7.58 MB** scanned; every Phase 2B marker present (`BARRACKS`, `ACTIVE ROOMS`, `DYNAMIC`, `WEAPON FINISHES`, `LIVE LEADERBOARD`, `[HUMAN] `, `QUICK MATCH`, `MATCH HISTORY`) |

### Tasks delivered

| Task | Change | Files |
|---|---|---|
| **2.4** Barracks / career & live leaderboard | New **BARRACKS tab** in the lobby (DEPLOY / ARMORY / BARRACKS / ONLINE, one shared tab strip). `CareerPanel.tsx` shows callsign + **`rankTitle(level)`** rank + next rung, level ring and XP bar, and eleven aggregate tiles (wins, top-5, elims, deaths, K/D, matches, best placement, damage, headshots, contracts, revives). It also lists all **six finishes with lock levels read from `weaponsData.CAMOS`** (one source of truth, `camoUnlocked()` from `lib/loadouts`), the **match-history table** (mode, `#X OF Y`, elims, damage, headshots, duration, VICTORY/K.I.A./EVAC badge) and a **live leaderboard** with manual refresh, loading state, viewer-row highlight and three honest states (`live`/`empty`/`offline` — an explicit banner, never fake rows). `rankInfo`/`RANKS` were added to `lib/progression.ts`; `formatLeaderboardRow`, `leaderboardState` and `leaderboardHeadline` to `lib/leaderboard.ts`. Placeholder copy (`TACTICAL OPERATION // SEASON 01`) is gone. | `src/components/{CareerPanel, Lobby}.tsx` (new + reworked), `src/lib/{progression,leaderboard}.ts`, `src/components/GameApp.tsx` |
| **2.3** Online multiplayer client | **`lib/netcode.ts`** (pure): wire types, strict parsers for room/list/sync, `dedupeEvents` cursor, `peerAlpha`/`interpolatePosition`/`lerpYaw`/`peerTeleported`, `roomReadiness`, `botBackfill`, `callsignTag`, `sanitizeLocalState`. **`game/multiplayer.ts`**: the HTTP polling client (`list/create/join/quickMatch/setReady/configure`/`start`/`poll`/`beginSync`/`queueEvent`/`leave`/`dispose`) — 8 Hz (125 ms) sync, one in-flight request per endpoint, abortable, timeouts, failure counting, room-closed handling, bounded event outbox, real ping measurement. **`game/peers.ts`**: procedural peer figures + `[HUMAN] CALLSIGN` sprite nameplates, frame-rate independent interpolation with teleport snapping, collider export for hit tests, full geometry/material/texture disposal. **`game.ts`**: `setOnlineSession`/`setNetPing`/`setNetEventSink`/`netState`/`applyPeerEvents`, peer ray-colliders in the bullet trace, outbound `shot`/`grenade` events, inbound `shot` (positioned audio + muzzle FX), `hit` (authoritative for the local player, clamped, death card with `killerIsAi:false`), `kill` (killfeed + confirm) and `grenade` (explosion FX), killfeed `human` flags, seeded `startMatch` (`seed`, `humans`) so bots **and** weather are identical across clients, and squad slots held by humans left free of AI. **`OnlineLobby.tsx`**: room browser, create (solo/duo/squad), 5-character code entry, copy code, quick match, roster with `[HUMAN]`/HOST/READY, explicit **AI backfill count**, ready toggle, host-only START, leave, 1.5 s room poll that auto-deploys every client on the seeded start. **`/api/multiplayer`** validation tightened (finite/range-checked state, event whitelist, payload caps, code normalisation, 400 on bad JSON). HUD shows a **ping / humans / LIVE** chip, and killfeed lines involving a human print a HUMAN tag. Offline DEPLOY is untouched. | `src/lib/netcode.ts` (new), `src/game/{multiplayer,peers}.ts` (new), `src/game/game.ts`, `src/game/types.ts`, `src/components/{OnlineLobby(new),Lobby,GameApp,Hud}.tsx`, `src/app/api/multiplayer/route.ts` |
| **2.7** Dynamic mid-match weather | New **pure** `game/weather.ts`: the presets moved out of `sky.ts`, plus `WeatherSetting` (`dynamic|random|clear|rain|dusk|fog`), a **seeded deterministic timeline** (clear → fog → rain → dusk, ±25 s jitter, wraps every cycle), `weatherAt` (transition = the last 20 s of a segment), `weatherParams`/`blendWeather` (numeric + hex interpolation with exact endpoints and clamped, always-finite output) and derived `rainLevel`/`windowGlow`/`lampGlow`. `sky.ts` now only applies a `WeatherParams` (`setWeatherParams`) and keeps `setWeather` for locked presets. `game.ts` drives it at 10 Hz: sky/fog/hemisphere/sun/exposure, rain particle **level** (new `ParticleFX.setRain(0..1)` with opacity + fall-speed scaling and the leaked canvas texture now disposed), building-window and lamp emissives, rain/wind loop **levels** (new click-free `setLevel` using `setTargetAtTime`), lightning gated on the blended rain level, and a `WEATHER SHIFT` announcement when the dominant condition changes. Locked presets build a one-segment timeline and never drift; `random` (legacy value) behaves exactly like `dynamic`; the settings modal now offers **DYNAMIC + 4 fixed presets** with a one-line explanation. | `src/game/weather.ts` (new), `src/game/{sky,game,particles,audio,types}.ts`, `src/lib/settings.ts`, `src/components/SettingsModal.tsx` |
| — | **13 new head-less assertions**: rank ladder monotonicity/clamping + next-rung maths, leaderboard row formatting with junk input, leaderboard panel states, weather determinism/gaps/rotation, locked-preset immutability + legacy `random`, blend bounds and NaN-safety across 200 samples, transition interpolation + exact endpoints + hex mixing, event cursor (dupes/gaps/replays/caps/NaN), peer interpolation at 15 vs 60 fps, teleport detection, yaw shortest-arc, strict room/sync/list parsing, room maths + local-state sanitising. | `scripts/verify-logic.ts` (**retired in Phase 3** → `scripts/tests/suites/*.test.ts`) |

### Notes, limits and deliberate choices

- **No browser, no WebGL, no Chromium here.** The peer figures/nameplates, the weather transition
  visuals, the BARRACKS and ONLINE tabs and the HUD chip are type-checked, linted, logic-tested,
  HTTP-tested and present in the compiled bundles — but **not clicked**. Every row they affect is
  marked ⚠️ in §3–§6.
- **Multiplayer is client-authoritative for movement and victim-authoritative for damage.** Peers are
  rendered from the server's room state; the shooter publishes a `hit`, the victim's client applies
  it (clamped to 140 per hit) and — if it dies — publishes the `kill` event so every killfeed agrees.
  This is a real two-tab exchange, not a prediction system: there is no rollback, no server
  authority over hit registration, and no anti-cheat. Documented, not hidden.
- **AI backfill** is deterministic from the room seed: both clients build the same bots, and squad
  slots owned by humans are left free of AI (`humans` in `startMatch`). Bots are always labelled AI;
  humans are always labelled `[HUMAN]` in the roster, nameplate and killfeed.
- **Rooms live in server memory** and are pruned when empty (`mpServer.pruneRooms`). A closed tab is
  removed after the prune window; the client also calls `leave()` on unmount.
- **Weather is resolved at deployment.** Changing the setting mid-match applies to the next drop
  (documented in the modal). `dynamic` starts from a settled condition rather than a half-blended sky
  and transitions for the last 20 s of each 125–175 s segment.
- **The three-state leaderboard** never invents rows: offline/empty states are explicit banners.
- **Still open after Phase 2B** (by scope): Phase 3 — audio asset pipeline, Playwright e2e,
  keybinding remap, SpatialHash/soak work, plus browser-side verification of everything marked ⚠️.

---

## 0.4 Phase 3 remediation — COMPLETE (2026-12-17)

Scope approved by the owner: **Phase 3, all six tasks (3.1 → 3.6)**. Phase 4 (the v2 engine migration)
was **not** started. The v2 quarantine is unchanged and untouched: `Barracks.tsx`, `Gunsmith.tsx`,
`Overlays.tsx`, `weaponIcon.tsx`, `src/engine/**` and `src/lib/rooms.ts` are still present and still
excluded from TS/ESLint. Two scripts were retired **because their job was absorbed**, not because
coverage was dropped: `scripts/verify-logic.ts` → the `scripts/tests/` suite, and root `smoke.mjs` →
`scripts/e2e.ts` (with a real `SKIP` when Chromium is absent).

### Verification (every command below was executed)

| Command / probe | Environment | Result |
|---|---|---|
| `npx tsc --noEmit` | — | **exit 0**, zero output |
| `npx eslint .` | — | **exit 0** — 0 errors, **0 warnings** |
| `npm test` | no browser, no DB | **All 199 checks passed across 21 suites** |
| `npm run test:soak` | no browser, no DB | **All 10920 soak checks passed across 5 match lifecycles** (5 × 60 bots, 150 loot, 1 crate, 4 vehicles, 2 peers; 72–186 ms per cycle; heap 33.6–50.2 MB (informational); **2 scene objects after dispose, every cycle**) |
| `npm run bench` | no browser | 3-run medians, repeated runs: AI tick **≈100–125 µs** (no LOD) vs **≈17–31 µs** (decimated); acquisition **≈15–18 µs** linear vs **≈310–330 µs** hash (**≈18–20x slower**); radius queries **≈3–4x** (900 entities) and **≈10–13x** (4 000); heap delta **−12 to −17 KiB/tick** (GC noise, i.e. no per-frame allocation) |
| `npm run test:e2e` / `npm run smoke` | no Chromium binary | **SKIP, exit 0** — "Playwright Chromium is not installed… `npx playwright install chromium`". Reported as *not run*, never as a pass |
| `npm run build` | `DATABASE_URL` unset, clean `.next`, dev stopped | **exit 0** — `Compiled successfully in 7.6s`, `Finished TypeScript`, 5/5 static pages, **7 routes** |
| **PGlite DB round-trip** (`POST /api/profile` with every 3.5 field → `GET`) | DB up | **200** — `adsMode:"toggle"`, `colorblind:"deuteranopia"`, `subtitles:false`, `volumeAmbience:0.65`, three custom binds (`forward/sprint/map`) all persisted, untouched keys kept at default, callsign upper-cased |
| **malformed settings** (8 payloads) | DB up | unknown action, reserved key (`Escape`), `keybinds` not an object, bad `colorblind`, bad `adsMode`, non-boolean `subtitles`, out-of-range `volumeAmbience`, bad profile id → **all 400** `invalid profile payload` |
| **legacy profile row** (settings blob written by a pre-3.5 build: 8 keys, no `keybinds`/`adsMode`/`colorblind`/`subtitles`/`volumeAmbience`) | DB up | `GET` **200**, and the **shipped** `sanitizeSettings()` applied to that response yields a complete config: `adsMode:"hold"`, `colorblind:"default"`, `subtitles:true`, `volumeAmbience:0.8`, **20 bindings**, `forward:"KeyW"` — while `fov 82`, `sensitivity 1.2`, `invertY true` are preserved |
| **legacy client patch** (`POST` with only `{fov:88}`) | DB up | **200** — `fov` updated, custom bindings, `colorblind` and `adsMode` untouched (a partial write cannot wipe the 3.5 fields) |
| **database unreachable** (`DATABASE_URL` pointing at a closed port) | dev server | `/` **200** · health **503** `database unreachable` · profile **200** `offline:true` · leaderboard **200** `offline:true` (empty) · `POST /api/matches` **200** `offline:true` · `/api/multiplayer` **200** `{"rooms":[]}` · a malformed match payload still **400** |
| dev server (`-H 0.0.0.0`, `DATABASE_URL` unset) | offline | `/` **200** · health **503** `configured:false` · profile/leaderboard **200** `offline:true` · multiplayer **200** · `/fonts/rajdhani-latin-400.woff2` **200** (14 976 B) · **`/audio/manifest.json` 200** `{"version":1,"cues":{}}` |
| production bundles | `.next/static/chunks` | 7 chunks, **1.38 MB** scanned; every Phase 3 marker present: `KEY BINDINGS`, `ACCESSIBILITY`, `VISUAL CALLOUT SUBTITLES`, `DEUTERANOPIA`/`PROTANOPIA`/`TRITANOPIA`, `AMBIENCE VOLUME`, `HOLD RIGHT MOUSE`, `[HUMAN] `, `ZONE CLOSING`, `SUPPLY DROP INBOUND`, `GUNFIRE NEARBY`, `TACTICAL MAP`, `BACKPACK`, `MATCH HISTORY` |

### Tasks delivered

| Task | Change | Files |
|---|---|---|
| **3.1** Audio pass | The mix is now a real signal chain: four buses (**sfx / ambience / music / ui**) → master gain → **dynamics-compressor limiter** → destination (nothing reaches `destination` directly), plus a procedurally generated 1.6 s impulse response so weapons send an **outdoor tail** by distance and class. Weapon reports are built per class (crack + body + low thump + action + tail), gunshots are 3-D panned and **culled past a radius**, suppressed shots drop their level and reverb send, footsteps pick a sample set by **surface** (grass/hard/sand/water), reloads are three mechanical stages, and rain/wind/engine are loops with **click-free `setTargetAtTime`** fades. A **TEST** button in settings plays a real cue, and `AudioEngine` grew `attach(ctx)` (fakes), `stopAllLoops()`, `activeLoopCount` and `pendingTimerCount` so leaks are countable. **Recorded cues are optional and wired end-to-end**: `AUDIO_CUES` + `public/audio/manifest.json` + `isSafeCuePath` validation + silent fallback — the shipped manifest is **empty**, so a default build requests **zero** audio files and logs nothing. | `src/game/{audio,audioAssets}.ts` (both reworked), `src/game/types.ts`, `src/components/SettingsModal.tsx`, `public/audio/{manifest.json,README.md}` (new) |
| **3.2** Test harness + e2e | **`scripts/tests/`** (new): `harness.ts` (`suite`/`section`/`test`/`report`, async-aware), `fakes.ts` (parametric Web Audio fakes, peer/storage fakes), `run.ts` and **21 suites / 199 checks** over the *shipping* modules — placement, progression, contracts, settings, settings-api, loadouts, inventory, death-recap, level-crossing, ranks, weather, netcode, validation, keybinds, accessibility, utils, spatial, zone, weapons, loot (11) and audio (24). **`scripts/soak.ts`** (task 3.4) and **`scripts/e2e.ts`** (new; the full lobby → deploy → drop → overlays → fire → redeploy journey, plus `--smoke`) with a **clean SKIP** when Chromium is missing. `scripts/verify-logic.ts` and root `smoke.mjs` retired. | `scripts/tests/**` (new, 24 files), `scripts/soak.ts` (new), `scripts/e2e.ts` (new), `scripts/verify-logic.ts` (deleted), `smoke.mjs` (deleted), `package.json` |
| **3.3** Performance pass | **`src/game/spatial.ts`** (new): typed uniform hash grid (one bucket per item, idempotent insert, caller-supplied output arrays, `stats()`), used for **loot proximity**, **explosion splash** and the **collider broadphase** — measured **≈3–4x** (900 entities) and **≈10–13x** (4 000) against the shipped linear reference, which is kept beside it. **Bot LOD**: bots beyond 320 m think at 10 Hz, beyond 150 m at 5 Hz, and an **engaged** bot always ticks at full rate. **Allocation work**: per-tick scratch vectors and a shared `botQueryScratch` (with a documented rule that nested queries need their own array), reuse of `seatWorld(out)` with `game.camC`, cached peer colliders, and the AI pass now allocates ≈ 0 B/tick. **Measured, not assumed**: 60-bot target acquisition through the hash is **≈18–20x slower** than 59 distance tests, so acquisition stays a linear scan with the numbers written into the comment. | `src/game/spatial.ts` (new), `src/game/{game,bots,loot,vehicles,peers,particles}.ts`, `scripts/bench.ts` (rewritten, averaged LOD stats) |
| **3.4** Soak test | **`scripts/soak.ts`**: 5 consecutive match lifecycles run head-lessly through the shipping systems — 60 bots, 150 loot items, a supply crate, 4 vehicles and 2 peers per cycle, all four weather kinds, plane → canopy descent → landing → looting → combat → inventory swaps → vehicle mount/dismount → peer join/leave → match end → `dispose()`. It asserts **identical entity counts in every cycle**, **2 scene objects left after disposal**, **zero surviving audio loops/timers/voices**, and no `NaN` anywhere in position, velocity, health or XP: **10 920 checks**. Two real bugs were found and fixed by it (a canopy clamp with an inverted `Math.min`/`Math.max` that made the descent accelerate upward, and a ground stub that let the player stand on air). | `scripts/soak.ts` (new) |
| **3.5** Keybinding remap + accessibility | **`src/lib/keybinds.ts`** (new, pure): 20 actions, defaults, `RESERVED_CODES` (`Escape`/`Tab`/`F5`/`F11`/`F12`/`Enter`), `sanitizeKeybinds`, `findConflicts`, `describeKey`, `bindingHint`. The settings modal gained a **KEY BINDINGS** grid (click-to-rebind, live conflict warning, reset) and **HOLD vs TOGGLE ADS**. **`src/lib/accessibility.ts`** (new, pure): four **`HUD_PALETTES`** re-theming `--danger/--good/--hazard/--info` plus crosshair, hit markers, damage arc and killfeed victim colour, and **visual callout subtitles** (`CALLOUT_LABELS`, ≤3 at once, 4.5 s TTL, bearing-bearing lines). Engine and HUD read both modules, so the hint text and the bound key can never disagree. | `src/lib/{keybinds,accessibility,settings}.ts`, `src/game/{game,player,controls,types}.ts`, `src/components/{SettingsModal,Hud,GameApp}.tsx`, `src/app/globals.css` |
| **3.6** Docs | **`README.md`** rewritten for a newcomer (requirements, 10-minute quickstart, offline mode, controls, settings/accessibility, audio, multiplayer, scripts, testing + measured numbers, architecture, API, honest limitations). **`CONTRIBUTING.md`** (new) and **`docs/ARCHITECTURE.md`** (new) describe the layer rules, the match lifecycle, the performance budgets, the network and persistence models, the test strategy, the quarantine policy, and exactly where to add a weapon / binding / setting / test. `PROJECT_INVENTORY.md` updated for the new and retired files. | `README.md`, `CONTRIBUTING.md` (new), `docs/ARCHITECTURE.md` (new), `COMPLETION_TRACKER.md`, `PROJECT_INVENTORY.md` |

### Notes, limits and deliberate choices

- **Nothing was "verified" by looking at it.** There is still no GPU, no Chromium and no audio device
  in the environment this work was done in. Phase 3 verification is types, lint, 199 logic checks, a
  10 920-check soak, HTTP/database probes, build output and bundle markers. **Frame rate, lighting,
  weapon feel, hit feedback and the mix itself remain ⚠️** and are called out as such in the README.
- **`npm run test:e2e` has never executed.** It is written, type-checked and wired; without
  `npx playwright install chromium` it prints a SKIP and exits 0. A SKIP is reported as a skip.
- **Soak scope.** `world.ts` builds a terrain texture and a tactical-map canvas in its constructor, so
  `World` cannot be constructed head-lessly; the soak drives `Player`, `Bot`, `LootSystem`,
  `Zone`, `Weather`, `VehicleManager`, `PeerRenderer` and `AudioEngine` through their `*World`
  interfaces with the real collider/terrain maths. World *construction* stays covered by the browser
  path only — documented rather than papered over.
- **The measurement that changed a design.** The obvious "improvement" — routing bot target
  acquisition through the new spatial hash — is **≈18–20x slower** than the linear scan at 60 bots and a
  140 m radius. The hash ships for the queries that won (loot, splash, colliders) and the acquisition
  path keeps the linear scan, with the numbers in the comment so nobody "optimises" it back.
- **Accessibility is a data change, not a theme.** Every HUD accent reads a palette variable and every
  action reads `keybinds`, so the four presets and any rebinding apply to the whole HUD rather than to
  the handful of elements someone remembered to patch.
- **Docs are part of the definition of done.** `CONTRIBUTING.md` §7 lists which document to update for
  each kind of change, and the status vocabulary (✅ / 🟡 / 🟠 / ❌ / ⛔ / ⚠️) is defined at the top of
  this file so "done" cannot quietly mean "written".

---
## 0.5 Phase 4A — visual overhaul — COMPLETE (2026-12-17)

Scope: the part of the Phase 4 visual overhaul that is not a new gameplay asset —
asset pipeline, image-based lighting, post-processing, terrain/water/foliage and detailed
architecture/cover. Hero weapons, arms, rigged soldiers, vehicles and VFX are **Phase 4B** and
were deliberately not started.

### Verification (every command below was executed)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx eslint .` | **0 errors, 0 warnings** |
| `npm test` | **230/230 checks, 23 suites** (was 199/21; +31 from `world-visual` and `structures`) |
| `npm run test:soak` | **10,920/10,920 checks, 5 lifecycles**, heap 42.3 → 59.9 MB, **2 scene objects after dispose** in every cycle |
| `npx next build` (`DATABASE_URL` unset) | **exit 0**, 7 routes (5 static/dynamic pages + API), TypeScript clean |
| `next dev -H 0.0.0.0 -p 3000` | `GET /` **200**; `GET /api/leaderboard` **200**; `GET /api/health` **503 by design** (`{"ok":false,"configured":false,"error":"DATABASE_URL is not set (offline mode)"}`) |
| Asset sweep | **49/49** files under `public/assets/` return **200**; **0** 404s |
| Bundle (production, raw) | 3.07 MB JS total; largest chunk 1,016 KB (three.js + engine); CSS 9 KB |
| Asset payload | 9.43 MB — 45 PBR maps + 3 HDRIs of 1024×512 |

### Tasks delivered

* **4A.1 Asset pipeline** — `src/game/assets.ts`: `AssetManager` with `TextureLoader` +
  `RGBELoader` + `GLTFLoader`, per-`(family, channel)` and per-path caching, anisotropy, sRGB
  albedo vs linear data maps, and a hard fallback: `enabled === false` off-DOM, `null` textures,
  no crash. 45 self-hosted PBR maps (7 real ambientCG families + 5 procedural families) and 3
  CC0 HDRIs, all documented per file in `batlefield/public/assets/CREDITS.md`.
* **4A.2 Rendering** — `src/game/pipeline.ts` + `src/game/sky.ts`: real IBL (`PMREMGenerator`,
  one pre-filtered environment cached per sky kind, swapped by `skyKindFor(weather)`), sun shadow
  frustum fitted per quality (60/85/110 m, 1024/1536/2048) with texel snapping, variance-free
  `PCFSoftShadowMap` bias/normalBias, exponential fog + horizon haze retained, and a
  quality-gated `EffectComposer` (low: none; medium: vignette; high: subtle bloom 0.32 +
  vignette 0.32, `OutputPass` ACES + sRGB). `game.ts` renders only through `pipeline.render()`.
* **4A.3 Terrain/water/foliage** — `terrain.ts` (5-layer splat via `onBeforeCompile`, per-vertex
  `aLayer`/`aSand`/`aRoad`, pure `terrainWeights`), `water.ts` (two scrolling ripple normals,
  Fresnel sky reflection, depth-graded colour, baked shoreline foam), `foliage.ts` (instanced
  conifers from tapered trunks + alpha bough cards, sculpted boulders, wind-swayed grass tufts).
* **4A.4 Architecture** — `structures.ts` (tower, warehouse, house, barrel-vault hangar, radar,
  lighthouse, recessed window bays) and `props.ts` (containers, Jersey barriers, sandbag walls,
  drums, crates, pallets, HVAC, masts, lamps, railings, external stairs), plus
  `World.buildCoverProps()` seeding ~20 cover pieces per POI with matching colliders.
* **4A.5 Tests and docs** — two new suites (`world-visual`, `structures`), refreshed README,
  `docs/ARCHITECTURE.md` §12, and `public/assets/CREDITS.md`.

### Notes, limits and deliberate choices

* **No downloaded `.glb` environment models.** The reachable CC0 model packs are stylised
  low-poly Kenney-style kits; using them would have reproduced the toy-box look Phase 4A exists
  to remove. Every visible prop, building, tree and rock is therefore high-detail procedural
  geometry (bevelled profiles, lathed drums, chord-aligned vaults, sculpted icosahedra).
  `AssetManager.loadModel()` is implemented and tested so Phase 4B can drop real glTF hero assets
  in without touching the load path.
* **`polyhaven.com` / `ambientcg.com` / `raw.githubusercontent.com` were unreachable** (HTTP 000)
  from this environment. Maps and HDRIs were read from the CC0 GitHub mirror
  `petroulacl/fps-buildings-env-kit` through the git-blob API; upstream asset names are recorded
  in `CREDITS.md`.
* **`metal_normal.webp` was flat in the mirror** (1.9 KB of uniform data) and `camo_normal` /
  `sand_normal` / `water_normal` were too weak to read, so those four were regenerated as
  procedural detail maps (brushed sheet metal, twill weave, blown ripples, wind waves).
* **Rendering itself is still unverified by automation** — this sandbox has no browser or WebGL,
  so `npm run test:e2e` skips by design. The build, the type checker, the suites, the soak and
  the HTTP sweep prove the code runs and every asset resolves; whether the scene *looks* like a
  modern tactical shooter is a human judgement and is being handed over as a live preview.
* Known open items carried from Phase 3 (not regressions): muzzle-flash `flashLight.intensity`
  clamp, `Bot.eyePos` allocating per call, no CI workflow.

---
## 0.6 Phase 4B — weapons, soldiers, vehicles, VFX and lighting calibration — COMPLETE (2026-12-17)

Scope: fix the playtest complaint **"lighting is too harsh and over-brightened (washed out /
blown highlights)"**, then replace every remaining blocky actor and prop the player looks at —
hero weapons with hands, rigged soldiers, military vehicles and combat VFX.

### Verification (every command below was executed)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx eslint .` | **0 errors, 0 warnings** |
| `npm test` | **272/272 checks, 28 suites** (was 240/24; +32 from `weapons-viewmodel`, `soldier-rig`, `vehicles`, `vfx-pooling`) |
| `npm run test:soak` | **10,920/10,920 checks, 5 lifecycles**, **2 scene objects after dispose** in every cycle, no NaN |
| `npx next build` (`DATABASE_URL` unset) | **exit 0**, 7 routes, TypeScript clean |
| `next dev -H 0.0.0.0 -p 3000` | `GET /` **200**, every dev chunk **200** |
| Asset sweep | every file under `public/assets/` returns **200**; **0** 404s |

### 4B.0 — the lighting fix (numbers, not adjectives)

The wash-out had four causes stacked: exposure ≈1.0 on all four presets, a bloom threshold of
0.86 (which picked up sunlit ground and concrete as if it were emissive), `AmbientLight(0.12)`
added *on top of* the image-based lighting, and `scene.environmentIntensity` /
`backgroundIntensity` left at their default of 1.0.

| Preset | Exposure | Sun | Hemisphere | Environment / background | Bloom threshold / strength |
|---|---|---|---|---|---|
| clear | 1.00 → **0.86** | 2.6 → **2.05** | 0.85 → **0.32** | **0.40 / 0.55** (was 1.0/1.0) | 0.86 → **1.15** / 0.32 → **0.24** |
| rain | 0.90 → **0.80** | 0.9 → **0.58** | 0.65 → **0.30** | **0.28 / 0.42** | same collapse |
| dusk | 1.05 → **0.90** | 2.1 → **1.35** | 0.55 → **0.24** | **0.30 / 0.48** | same collapse |
| fog | 0.95 → **0.84** | 0.8 → **0.62** | 0.80 → **0.40** | **0.34 / 0.50** | same collapse |

`AmbientLight` was deleted outright, bloom radius went 0.72 → 0.62, and the Armory preview lost
its own over-exposure (1.2 → 0.9, hemisphere 1.5 → 0.6). Surface albedo is now explicit per
material (asphalt 0.30 … containers 0.85) with matte roughness clamped at 0.95, so no surface
reflects more light than it should. Exactly one ACES tone-map and one sRGB encode remain, both in
`OutputPass` — verified against three r182's `WebGLPrograms`, which only applies tone mapping to
the default framebuffer.

### 4B.1–4B.4 — what replaced the boxes

* **Hero weapons** (`weaponModels.ts`, `firstPersonArms.ts`, `viewmodel.ts`) — all nine ids built
  parametrically: chamfered receivers, ventilated/railed handguards, lathed barrels with the right
  muzzle device, contoured grips, four stock types, curved/drum/box magazines, iron sights and
  red-dot/holo/magnified optics with tinted glass. Parts merge per material (6 slots); a hero
  weapon is 8–10 meshes and 616–1 368 triangles. Gloved hands with articulated fingers, sleeves and
  a watch grip the weapon; the reload animation is three staged beats (mag out → mag in → bolt
  rack) driving the magazine, the support hand and the charging handle.
* **Soldiers** (`soldierRig.ts`, `bots.ts`, `peers.ts`) — one shared library (11 part geometries,
  12 materials, per-class weapon geometries) renders 59 bots plus every peer: helmet with rails,
  NVG mount and visor, balaclava, plate carrier with pouches and pads, backpack, articulated
  arms/elbows/gloves, thighs/shins/boots, 3-D weapon. Procedural stride, crouch, aim, recoil,
  freefall under canopy, bleed-out and elimination collapse; a two-mesh silhouette past 90 m.
  `Bot.eyePos` no longer allocates (the Phase 3 carry-over).
* **Vehicles** (`vehicles.ts`) — contoured 4×4 and roll-caged buggy: sloped hoods, bull bar, cargo
  bed, tinted glass, seats/dash/steering wheel, spare wheel, jerry cans, emissive lights, four
  independently spinning treaded wheels with rims. 15 meshes, ≈3 900 triangles each, and every
  geometry/material is disposed on `clear()` (they used to leak per respawn).
* **VFX** (`particles.ts`) — layered muzzle flash (core sprite + two crossed star quads) with the
  light clamped to 80, one instanced mesh of 32 tumbling brass casings, surface-matched impacts
  (metal sparks, concrete dust, dirt spray, blood mist, blue/amber armour sparks), a 48-instance
  ring buffer of bullet holes, and explosions built from a flash, ember burst, dark core plume and
  two delayed smoke pulses. All pooled; `dispose()` releases the lot.

### Notes and deliberate choices

* **Still no downloaded `.glb` hero assets.** `polyhaven`, `ambientcg` and `raw.githubusercontent`
  remain unreachable (HTTP 000) and the reachable CC0 model sets are the stylised low-poly kits the
  brief rules out, so every weapon, soldier and vehicle is sculpted procedural geometry (extruded
  bevelled profiles, lathed barrels, merged PBR parts) with local metal/polymer/wood/camo surfaces.
  No new binary assets were added, so `public/assets/CREDITS.md` is unchanged.
* **Rendering is still verified by code, not by eye.** This sandbox has no GPU or browser, so the
  lighting calibration is asserted by `lighting.test.ts` (bands, ordering, blended presets) rather
  than by a screenshot; the live preview on `0.0.0.0:3000` is the hand-over for visual judgement.
* **No CI workflow was added** (owner decision, unchanged).

---

## 1. Build, tooling, repository

| ID | Item | Status | Evidence | Notes |
|---|---|---|---|---|
| BUILD-1 | Production build | ✅ | `npm run build` → exit 0, compiled + type-checked, 7 routes | **Phase 0:** typed `next.config.ts` (audit B-1) |
| BUILD-2 | Type safety | ✅ | `tsc --noEmit` → exit 0, 0 errors | **Phase 0:** v2 quarantined from `tsconfig` (B-3) |
| BUILD-3 | Lint | ✅ | `eslint .` → exit 0, 0 errors | **Phase 0:** v2 ignored, GameApp ref fixed (U-6/U-7) |
| BUILD-4 | Dev server boot / page render | ✅ | 200, 11,093 B HTML, 61,999 B CSS compiled | verified with patched config in isolated copy |
| BUILD-5 | Reproducible install | ✅ | `package-lock.json` committed, root `.gitignore` added | **Phase 0** (B-6) |
| BUILD-6 | DB schema sync | ✅ | `db:push` **and** `db:migrate` executed against real PostgreSQL; 34 columns verified by SQL; `drizzle/0000` committed | **Phase 1**: additive columns + unique `client_match_id` (B-6, B-11) |
| BUILD-7 | Env configuration | ✅ | lazy `getDb()` + `isDatabaseConfigured()`; offline responses verified; `.env.example` added | **Phase 0** (B-6) |
| BUILD-8 | Offline/air-gapped build | ✅ | build succeeds with no network: fonts vendored in `public/fonts` | **Phase 0** (B-5) |
| BUILD-9 | Docs | ✅ | `README.md` rewritten: setup, offline mode, scripts, controls, architecture, API, limitations | **Phase 0** |
| BUILD-10 | Tests / CI | 🟡 | **Phase 3**: `npm test` → **199 assertions / 21 suites** over the shipping modules, `npm run test:soak` → 10 920 checks over 5 lifecycles, `npm run test:e2e` written (SKIPs without Chromium) | still **no executed browser e2e** (no Chromium here) and **no CI workflow** — both are Phase 4 / owner decisions |
| BUILD-11 | Git history / traceability | ❌ | history still thin (audit + Phase 0 commits only) | chronology of v1/v2 remains unrecoverable (§3.3) |

---

## 2. Map & world

| ID | Feature | Status | Evidence |
|---|---|---|---|
| MAP-1 | Large interconnected island (1200 m, radius 555) | ✅ | `world.ts:8-9` `MAP_SIZE=1200 ISLAND_R=555` |
| MAP-2 | Downtown district | ✅ | POI `DOWNTOWN(-250,-150)`, building clusters `world.ts` |
| MAP-3 | Industrial facilities | ✅ | POI `INDUSTRIAL PORT(260,-80)` |
| MAP-4 | Military installation | ✅ | POI `MILITARY BASE(-280,260)` |
| MAP-5 | Residential neighbourhood | ✅ | POI `HILLSIDE HOMES(0,300)` |
| MAP-6 | Forest | ✅ | POI `PINE FOREST(0,-320)` + instanced trees `world.ts:1043-1055` |
| MAP-7 | Coastal areas | ✅ | POI `LIGHTHOUSE POINT(-500,60)`; island edge height −5.7 (water at y=0) |
| MAP-8 | Airport | ✅ | POI `AIRPORT(350,300)` |
| MAP-9 | Underground facility | ✅ | `BUNKER 07(-300,250)` + pit geometry `world.ts:52,684-714`, bunker point lights `game.ts:125-129` | interior traversal ⚠️ unverified |
| MAP-10 | Strategic high ground | ✅ | `VERDANSK HEIGHTS(-350) y≈46 m`, `RADAR STATION` |
| MAP-11 | Roads / terrain materials / water | ✅ | `ROADS`, `surfaceAt`, `terrainHeight` (executed: surfaces grass/hard/sand) |
| MAP-12 | Draw-call efficiency (merged + instanced) | ✅ | `mergeGeometries` at `world.ts:445,550,1043`; `InstancedMesh` `1045,1055` |
| MAP-13 | Map/minimap rendering | ✅ | `game.drawMap()` `game.ts:1544+`, used by `Hud` + `MapOverlay` | visual quality ⚠️ |

---

## 3. Core gameplay

| ID | Feature | Status | Evidence / gap |
|---|---|---|---|
| GP-1 | First-person shooting (hitscan, spread, recoil, falloff, headshots) | ✅ | `player.ts` fire path, `weaponsData` per-gun stats (executed) |
| GP-2 | Distinct arsenal (9 weapons, 7 classes) | ✅ | p9, vector, m4, ak, m870, svd, m249, awm, acrx (executed) |
| GP-3 | Shotgun pellets / sniper zoom / LMG belts | ✅ | `pellets`, `zoom`, `magSize` per def |
| GP-4 | Recoil handling + ADS + breathing/scope | ✅ | `player.ts` recoil, `adsAmt`, `viewmodel` optics |
| GP-5 | Weapon switching (1/2/3 + wheel) | ✅ | `player.ts:233-247` |
| GP-6 | Reload with staged animation + reserve ammo | ✅ | `reloadTime`, `audio.reload(stage)`, `player.ts:274` |
| GP-7 | Plane insertion | ✅ | `startMatch` plane path `game.ts:325-356`, `infil` phase |
| GP-8 | Parachute deployment (freefall, manual + auto at altitude) | ✅ | `player.chute` states, `updateDrop()` `game.ts:1215+` | feel ⚠️ |
| GP-9 | Loot collection | ✅ | `loot.ts` `LootManager`, `tryPickup()`; **Phase 2A**: pickups go through the shared mount rule — a mod that fits the active weapon mounts, anything else is stowed in the backpack |
| GP-10 | Weapon rarity (5 tiers) | ✅ | `RARITY_ORDER`, `rarityDmgBonus` 1.0–1.3 (executed) |
| GP-11 | Attachments (8) with real stat effects | ✅ | extmag +50 % (executed), suppressor/compensator/grip/laser/optics |
| GP-12 | **Player-chosen attachment customisation** | ✅ ⚠️ | **Phase 2A**: loadout attachments chosen in the ARMORY tab (compatibility-gated, with live stat deltas) **and** attached / detached / moved / stowed mid-match in the backpack; verified by `npm test` (inventory suite) + a head-less `Player` harness, UI not clicked (no browser) (G-6) |
| GP-13 | Armor plates (up to 5) + armor bar | ✅ | `plates`, `applyDamage`, HUD pips `Hud.tsx:274` |
| GP-14 | Healing: bandage / medkit / plate with channel time | ✅ | `player.ts:184-193,344-350` |
| GP-15 | Grenades (frag) throw + explosion damage | ✅ | `player.ts:332`, `updateGrenades` `game.ts:714+` |
| GP-16 | Smoke grenades | ⛔ | only `frag` in v1 (`Grenade` interface) — engine planned smokes |
| GP-17 | **Inventory management** | ✅ ⚠️ | **Phase 2A**: `inventory` event now carries a real `InventorySnapshot`; `I`/`Tab` opens the backpack (`InventoryOverlay.tsx`) — equip/swap, heals/plates, attach/detach/move mods, drop weapons/consumables/mods into the world as real loot; carried state lives in `game/inventory.ts` (proven head-lessly, panel not clicked) (G-4) |
| GP-18 | Dynamic safe zone (7 phases, shrink, gas DPS) | ✅ | executed: 54 s → 99 s r432 … 374 s r=2 m, dps 1→30 |
| GP-19 | Zone wall visual + damage out of zone | ✅ | `zone.wall`, `zoneDps`, `inZone` HUD |
| GP-20 | Final-circle resolution | 🟡 | zone bottoms out at r=2 m; most endings are gas deaths (G-13) |
| GP-21 | Tactical map (M) + legend | ✅ | `MapOverlay.tsx`, `drawMap(...,true)` |
| GP-22 | Compass + bearing strip | ✅ | `Hud.tsx:98-102` |
| GP-23 | Ground vehicles | 🟡 | 2 kinds only (truck, buggy) `world.ts:937-944`; drive, exit, run-over, engine loop | handling ⚠️ |
| GP-24 | Vehicles: variety (rover/heli/boat) | ⛔ | v2 `VEHICLE_SPECS` foresaw more (`entities.ts:193 "rover"`) |
| GP-25 | Contracts (bounty/scavenger/recon/supply/survivor) | ✅ | **Phase 1**: `game/contracts.ts` — timed SURVIVOR contract, recon bound to a rolled POI (25 m), no noop left (G-5) |
| GP-26 | Supply drops | ✅ | 75 % chance per zone close `game.ts:1330-1340`; crate gives legendary `loot.ts:264-276` |
| GP-27 | Squad down/revive | ✅ | down at `game.ts:801-806`, player revive channel 3.5 s `1164-1185`, bot revive `988-996` |
| GP-28 | Bleedout timer | ✅ | 30 s `game.ts:803`, HUD `bleedout` |
| GP-29 | Solo / Duo / Squad modes | ✅ | `squadSize` 1/2/4, 60 combatants `game.ts:312-320` |
| GP-30 | Bots are never presented as humans | ✅ | explicit lobby disclosure `Lobby.tsx:121`; `isBot` in data model |
| GP-31 | Intelligent bots (loot/rotate/engage/flee/heal/revive/follow) | ✅ | 8+ states `bots.ts:12,273-508`; 3 difficulty tiers `bots.ts:11` | behaviour quality ⚠️ |
| GP-32 | Off-screen combat simulation | 🟡 | `updateSkirmish()` fabricates distant damage `game.ts:1349-1366` (G-10) |
| GP-33 | **Networked multiplayer (playable)** | ✅ ⚠️ | **Phase 2B**: `game/multiplayer.ts` + `OnlineLobby.tsx` + `game/peers.ts` — two clients exchange positions and combat events at 8 Hz with real ping; verified with two `MultiplayerClient` instances against the live server (peers, positions, `shot`/`hit`, dedupe, clean leave). In-browser visuals not clicked (G-7) |
| GP-34 | Matchmaking (quick match) | ✅ ⚠️ | **Phase 2B**: ONLINE tab — browse rooms, create (solo/duo/squad), 5-character code join, quick match; the second quick match joins the first room (verified over HTTP) |
| GP-35 | Spectator mode | ✅ | **Phase 1**: `cycleSpectate()` (Q/E, arrows, HUD buttons), `exitSpectate()`, squad can still win (G-2) |
| GP-36 | Final match resolution / victory | ✅ | `checkMatchEnd` `game.ts:828-838`, `finishMatch` |
| GP-37 | **Correct placement value** | ✅ | **Phase 1**: `game/placement.ts` — `enemiesAlive + 1`, defeat floored at #2; proven by `npm test` (placement suite: 4 teams → #5, final 2 → #2, win → #1) (G-1) |
| GP-38 | XP breakdown (placement/kills/damage/contracts/survival) | ✅ | `finishMatch` `game.ts:854-861` |
| GP-39 | Killstreaks / UAV / airstrike | ⛔ | v2 only (`engine/weapons.ts` BUY_CATALOG, `game.ts` killstreak refs) |
| GP-40 | Buy stations / cash economy | ⛔ | v2 only (`engine/world.ts BuyStationSpawn`, `BuyStationEntity`) |
| GP-41 | Gas mask / self-revive / extra lethals | ⛔ | v2 only (`HudState.gasMask`, `hasSelfRevive`) |
| GP-42 | Perks / operators / camos | 🟡 | **Phase 2A**: 6 weapon finishes with level unlocks, applied in the viewmodel and the armory preview, now tracked per-account on the BARRACKS screen; perks and operators remain v2-only (`engine/weapons.ts`) |

---

## 4. Presentation, audio, atmosphere

| ID | Feature | Status | Evidence |
|---|---|---|---|
| V-1 | Atmospheric lighting / tone mapping / shadows | ✅ | `ACESFilmicToneMapping`, `PCFSoftShadowMap`, quality-scaled `game.ts:99-105` |
| V-2 | Sky system + 5 weather presets | ✅ | `sky.ts` `WEATHERS`, chosen per match `game.ts:298-311` |
| V-3 | **Dynamic mid-match weather** | ✅ ⚠️ | **Phase 2B**: seeded `game/weather.ts` schedule with 20 s blends — sky/fog/light/exposure, rain particle level, window/lamp emissives and rain/wind audio all interpolate; locked presets never drift; legacy `random` still accepted. Visual smoothness not observed in a browser (G-8) |
| V-4 | Rain / fog / dusk visuals + rain audio loop | ✅ | `fx.setRain`, `audio.startRain`, window emissive shifts |
| V-5 | Lighting from lamps/windows by weather | ✅ | `world.windowMat/lampMat.emissiveIntensity` `game.ts:308-309` |
| V-6 | Weapon viewmodel + recoil/reload/sway animation | ✅ | `viewmodel.ts`, `kick`, `startReload`, `ads`; **Phase 2A**: `setWeapon(WeaponInstance)` recolours the gun from the equipped finish (camos are visible in first person) | visual quality ⚠️ |
| V-7 | Muzzle flash / tracers / blood / impact particles | ✅ | `particles.ts` 412 lines, hitmarkers, cam shake |
| V-8 | Procedural sound design (30+ cues) | ✅ | `audio.ts` `gunshot, distantShot, reload, footstep, hitmarker, hurt, armorCrack, pickup, equip, heal, plate, zoneWarn, contractDone, explosion, chuteOpen, jumpPlane, uiClick, stinger, wind, rain, engine, plane, thunder` |
| V-9 | Recorded/realistic audio assets | ⛔ | **no audio assets in repo** — 100 % synthesis (G-9, D4) |
| V-10 | Image/model assets | ⛔ | none; all procedural (`world.ts`, `viewmodel.ts`) — intentional and well-executed |
| V-11 | HUD: health/armor/ammo/compass/zone/teammates/contracts/killfeed | ✅ | `Hud.tsx`; **Phase 2A**: `[I] PACK` hint and a richer spectator bar; **Phase 2B**: online chip (ping / humans / LIVE) and HUMAN tags in the killfeed |
| V-12 | Damage direction indicator / hitmarkers / kill confirm | ✅ | `damageFlash`, `shotHit`, `killConfirm` events + `Hud` rendering |
| V-13 | Killfeed | ✅ | `emitKillfeed` `game.ts:795-798`, auto-expiring entries `GameApp.tsx:141-146` |
| V-14 | Visual/audio polish pass vs brief ("marvel, pinnacle") | ⚠️ | unverifiable without a browser; code is ambitious for the budget |

---

## 5. Front-end screens

| ID | Screen | Status | Evidence / gap |
|---|---|---|---|
| UI-1 | Lobby with mode selection, callsign edit, stats, history | ✅ | `Lobby.tsx`; **Phase 2A**: DEPLOY / ARMORY tabs, active-kit summary; **Phase 2B**: four tabs (DEPLOY / ARMORY / BARRACKS / ONLINE), rank title in the operator card, `TACTICAL OPERATION // SEASON 01` placeholder replaced |
| UI-2 | Lobby → Armory / loadout selection | ✅ ⚠️ | **Phase 2A**: `Armory.tsx` — 4 kits, rename, PRIMARY/SECONDARY switch, class-grouped weapons, compatibility-gated mods with live stat deltas, finishes with lock levels, live 3-D preview (own renderer, disposed on unmount/tab switch); kits persist to `profiles.loadouts` and feed `startMatch()`. UI not clicked in this sandbox (no WebGL) (G-6) |
| UI-3 | Lobby → Career / leaderboard | ✅ ⚠️ | **Phase 2B**: BARRACKS tab (`CareerPanel.tsx`) — rank title, level/XP, 11 career aggregates, finish tracker, history table and a live leaderboard with refresh, viewer highlight and honest live/empty/offline states. Rendering not clicked; the quarantined v2 `Barracks.tsx` was left untouched |
| UI-4 | Matchmaking UI (browse/join/create rooms) | ✅ ⚠️ | **Phase 2B**: ONLINE tab (`OnlineLobby.tsx`) — room browser with refresh, create, code entry, copy code, quick match, roster with `[HUMAN]`/HOST/READY, AI-backfill count, ready toggle, host START, leave; not clicked in a browser (GP-34) |
| UI-5 | In-match HUD | ✅ | `Hud.tsx` |
| UI-6 | Pause / resume / abandon | ✅ | **Phase 1**: engine-emitted pause state; `Escape` works in `infil`/`drop`/`combat`/`spectate` (G-2) |
| UI-7 | Tactical map overlay | ✅ | `MapOverlay.tsx`, M toggles |
| UI-8 | Settings (sensitivity/FOV/volumes/quality/weather/invert) | 🟡 | **Phase 1** fixed the round-trip (server hydration + push, verified through the API); keybind remap and an audio test remain (Phase 3.5) (A-7, U-5) |
| UI-9 | Death screen | ✅ ⚠️ | **Phase 2A**: military K.I.A. card (`DeathCard.tsx`) — killer + AI flag, weapon + rarity, distance in metres, headshot, damage recap, squadmates-alive; SPECTATE / LEAVE; new `dead` phase keeps the world running. Render not clicked (no browser) (U-8) |
| UI-10 | Spectator UI | ✅ | **Phase 1**: live target name + PREV / NEXT / LEAVE controls and a key hint; **Phase 2A**: health/armour, active weapon, kills, `ALIVE n/m` and an explicit LEAVE MATCH button from `HudState.spectate` (G-2, GP-35) |
| UI-11 | Victory screen | ✅ | `EndScreen.tsx` trophy + "LAST SQUAD STANDING" |
| UI-12 | End-of-match stats | ✅ | **Phase 1**: second stat row — headshots / contracts / revives / accuracy; **Phase 2A**: `#X OF Y`, damage, survival time, XP breakdown, previous→new level bar with a real LEVEL UP callout and the finish-unlock milestone (A-5) |
| UI-13 | Progression display (level ring, XP bar, stats grid) | ✅ | `Lobby.tsx` level panel + stat grid |
| UI-14 | Match history | ✅ | last 8 from `/api/profile` + optimistic insert |
| UI-15 | Inventory screen | ✅ ⚠️ | **Phase 2A**: `InventoryOverlay.tsx` (backpack) — weapons with rarity/mag/reserve/mods, loose mods with move/attach/drop, armour plates, bandages, medkits, grenades, ammo reserves; every action mutates live engine state. Not clicked (no browser) |
| UI-16 | Error/boot screens (WebGL failure, API down) | ✅ ⚠️ | **Phase 1**: WebGL 2 probe + `GameInitError` + `ErrorBoundary` + `FatalScreen`; verified by type/lint/build only (no GPU in sandbox) (G-11) |
| UI-17 | 404 / favicon / metadata polish | 🟡 | metadata ✅; no `public/`, no not-found page (U-10) |

---

## 6. Backend, data, security

| ID | Item | Status | Evidence |
|---|---|---|---|
| B-1 | `GET /api/health` | ✅ | returns `{ok}`; 500 when DB absent (correct) |
| B-2 | `GET/POST /api/profile` | ✅ | create/update/read + history; offline catch → 200; **Phase 2A**: optional `loadouts` envelope (4 kits + `activeIndex`) validated server-side and round-tripped |
| B-3 | `POST /api/matches` | ✅ | **Phase 1**: validates, dedupes on `clientMatchId`, stores all per-match stats, `deaths` only on `died`; verified against real PostgreSQL (A-4, A-5) |
| B-4 | `GET /api/leaderboard` | ✅ | top 20 by level → XP → wins → kills → id; `offline: true` with no DB; verified 200 (A-1) |
| B-5 | `POST /api/multiplayer` (create/join/sync/leave/ready/config/start/quickmatch) | ✅ | verified end-to-end via HTTP **and** through two real `MultiplayerClient` instances; **Phase 2B** hardened the payloads (see B-20) |
| B-6 | `GET /api/multiplayer?action=poll` | ✅ | verified: peer positions + event seq; **Phase 2B**: `since` is clamped to a finite non-negative integer and the lobby tab polls it every 1.5 s |
| B-7 | `GET /api/multiplayer?action=list` | ✅ | route supports it (unused by UI) |
| B-8 | `/api/rooms/[code]/sync` | ✅ | dead empty route deleted (A-2) |
| B-9 | PostgreSQL schema (profiles, matches) | ✅ | `db/schema.ts`; lazy singleton pool behind `getDb()` |
| B-10 | Schema completeness (headshots/contracts/revives/accuracy/loadouts) | ✅ | **Phase 1**: additive columns on both tables + migration; **Phase 2A**: nullable `profiles.loadouts jsonb` (existing rows stay `NULL` → defaults) (A-5) |
| B-11 | Migrations | ✅ | **Phase 1**: `0000_tranquil_speed.sql`; **Phase 2A**: `0001_clammy_excalibur.sql` (`ADD COLUMN "loadouts" jsonb`) — `db:push --force` on a populated database preserved every row, `db:migrate` on an empty one produced the identical 18/17-column schema |
| B-12 | Settings persistence round-trip | ✅ ⚠️ | **Phase 1**: deterministic precedence + API round-trip proven by curl; the browser-side hydration path is code-traced only (A-7) |
| B-13 | Offline progression | ✅ ⚠️ | **Phase 1**: shared `rollUpCareer` on both offline paths + idempotent `localStorage` queue with automatic replay; unit-verified, replay not exercised in a browser (A-8) |
| B-14 | Authentication / session | ⛔ | none; client UUID identity (S-1) |
| B-15 | Server-side stat validation | ✅ | **Phase 1**: `PayloadReader` — type/finite/integer/range checks, cross-field rules, `MAX_XP_GAIN` ceiling, bounded level loop; 10 malformed payloads → 400. **Phase 2A**: `parseLoadouts` reuses the same reader — 11 malformed loadout payloads → 400 with exact field paths, rejected payloads never touch the stored row (S-2, S-6) |
| B-16 | Rate limiting | ⛔ | none (S-7) |
| B-17 | Duplicate room stores | 🟠 | `lib/rooms.ts` (330) quarantined from TS/ESLint, still superseded by `lib/mpServer.ts` (A-3) |
| B-18 | Room persistence across restarts | ⛔ | in-memory `globalThis` map (A-10) |
| B-19 | Loadout storage + offline cache | ✅ ⚠️ | **Phase 2A**: `src/lib/loadouts.ts` — strict API parser, lenient sanitiser for stored/cached data, `localStorage` cache using the **same deterministic precedence as settings** (server wins unless the local copy is newer); API round-trip verified, the browser cache path is code-traced only |
| B-20 | Multiplayer payload hardening | ✅ | **Phase 2B**: state numbers must be finite and are range-clamped (`hp 0–1000`, `x/z ±4000`, `yaw` bounded), `null`/wrong types never overwrite room state, `weaponId` capped at 24 chars, events are whitelisted (`shot/hit/kill/grenade/chat`) with a 400-character data cap and a 12-per-sync batch limit, codes/callsigns normalised, and invalid JSON earns a 400 instead of a stack trace |

---

## 7. Dead / quarantined code (must not be mistaken for features)

**Phase 0:** every path in this section is now excluded from TypeScript and ESLint (`tsconfig.json`, `eslint.config.mjs`). Quarantining makes the build green; it does **not** make this code functional or reachable.

| Path | Lines | Status | What it is |
|---|---|---|---|
| `src/engine/game.ts` | 2,524 | 🟠 | v2 master engine — **254 type errors**, unreachable |
| `src/engine/{world,textures,weapons,weaponMesh,viewmodel,player,bots,audio,atmosphere,sky,fx,particles,loot,entities,vehicles,zone,terrain,characters,types,math}.ts` | 12,054 | 🟠 | v2 subsystems; contains **two generations** of loot/FX/sky/vehicle code (C-2) |
| `src/components/Overlays.tsx` | 553 | 🟠 | v2 HUD/overlays incl. buy station, inventory, death card — 32 errors |
| `src/components/Gunsmith.tsx` | 420 | 🟠 | v2 3D weapon customiser — 20 errors, wrong `WeaponIcon` casing |
| `src/components/Barracks.tsx` | 200 | 🟠 | v2 career/leaderboard screen — 6 errors, types don't exist |
| `src/components/weaponIcon.tsx` | 22 | 🟠 | icon helper never imported (and mis-cased vs the `./WeaponIcon` import) |
| `src/lib/rooms.ts` | 329 | 🟠 | superseded room backend (A-3) |
| **Total** | **16,102** | | **≈65 % of the codebase** |

---

## 8. Requirement-by-requirement verdict against `Prompt`

| Brief line | Status |
|---|---|
| "Create the actual game, not a concept presentation" | ✅ a real, playable engine exists (unverified visually) |
| Downtown / industrial / military / residential / forest / coastal / airport / underground / high ground | ✅ all 9 + radar station |
| First-person weapon combat | ✅ |
| Parachute deployment | ✅ |
| Loot collection | ✅ |
| Weapon rarity and attachments | ✅ rarity + effects; ⛔ player choice of attachment |
| Armor and healing | ✅ |
| Inventory management | ⛔ (scaffolded only) |
| Dynamic safe-zone contraction | ✅ |
| Tactical map and navigation | ✅ |
| Ground vehicles | 🟡 2 types |
| Contracts and optional objectives | 🟡 one branch is a noop |
| Supply drops | ✅ |
| Squad revival | ✅ |
| Final-circle battles | 🟡 gas-dominant ending |
| Diverse arsenal w/ distinctive behaviour, recoil, reloads, damage, attachments, customisation | 🟡 9 guns ✅ / **customisation ⛔** |
| Solo / duo / squad | ✅ |
| Intelligent bots, varied difficulty, looting, combat, survival | ✅ code; quality ⚠️ |
| Real networked multiplayer if environment permits; never fake players | 🟠 server ✅ / client ⛔; bots honestly labelled ✅ |
| Detailed environments | ✅ code |
| Convincing weapon animations | ✅ code, ⚠️ visual |
| Realistic sound | 🟡 100 % procedural synthesis |
| Dynamic weather | 🟡 per-match preset only |
| Atmospheric lighting | ✅ |
| Polished combat effects | ✅ code, ⚠️ visual |
| Complete lobby | 🟡 no armory/career/online tabs |
| **Loadout selection** | ⛔ (v2 only) |
| Matchmaking where available | 🟠 backend only |
| Match HUD | ✅ |
| Death screen | 🟡 |
| Spectator mode | ✅ |
| Victory screen | ✅ |
| Progression | 🟡 levels/XP ✅ (unified curve), unlocks/leaderboard UI ⛔ |
| Settings | 🟡 |
| Save functionality | ✅ DB ✅, settings round-trip ✅, offline queue ✅ |

**Tally (38 brief items):** ✅ 20 · 🟡 10 · 🟠 3 · ⛔ 5. *(Phase 0 + Phase 1 applied.)*
Weighted by player-visible value, **≈60 % of the brief is playable today**, once the build is fixed.

---

## 9. Items that look suspicious but are NOT bugs (checked)

| Suspicion | Finding |
|---|---|
| `KeyF` used twice (fire-mode toggle + vehicle enter) | **Not a bug** — `player.ts:362 hooks.toggleFire` is wired to `game.ts:429 toggleFire: () => this.tryUse()`; single handler, misleading name only |
| `settings.weather === "random"` compared against a union without "random" | **Not a bug** — `game/types.ts:192` includes `"random"`; settings modal offers the same value |
| acrx weapon defined but absent from the loot pool | **Not a bug** — supplied by crates (`loot.ts:269`) and carried by veteran bots (`bots.ts:188`) |
| `startMatch` leaking meshes on redeploy | **Not a bug** — `loot.spawnAll`/`vehicles.spawnAll` call `clear()`, and weather setup calls `audio.stopAllLoops()` |
| Zone state `"done"` not in `HudState.zoneState` type | **Not a bug** — `zone.timeLabel()` narrows to `waiting|shrinking` (`zone.ts:136-137`) |
| SQL injection in API routes | **Not present** — drizzle parameterises all queries |
| Bots presented as real players | **Not present** — explicitly disclosed in the lobby |
