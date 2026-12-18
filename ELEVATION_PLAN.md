# ELEVATION PLAN — WARZONE COLLISION → AAA-caliber browser Battle Royale

**Status: PLAN ONLY. Nothing in this document has been implemented.**
No source file, asset, test or config has been modified by this pass — the only change in the
tree is this file.

Branch: `arena/de0638a4-warzone-collision-battle-royal`
Baseline: `7fdfe7f` (Phase 4B complete — 272/272 checks, 28 suites, 10,920/10,920 soak)
Audit date: 2026-12-17

---

## 0. How to read this

| Section | What it gives you |
|---|---|
| §1 | Executive summary, the wave structure, and the recommended first wave to approve |
| §2 | Deep audit of the **live** experience as a player experiences it, with file-level evidence |
| §3 | Design north star: feel targets, pillars, and the constraints that keep this shippable in a browser |
| §4 | Cross-cutting architecture, invariants, new shared infrastructure, budget book, test harness upgrades |
| §5 | The phase ladder — **5A … 5N**, each independently shippable and gate-green |
| §6 | Dependency graph and wave grouping |
| §7 | Verification matrix (per phase and global) |
| §8 | Performance budget book (draw calls, frame time, memory, assets) |
| §9 | Risk register with mitigations and rollback points |
| §10 | Effort estimates and sequencing |
| §11 | Definition of done |
| §12 | What this plan deliberately does **not** do |
| §13 | Approval checklist — the exact decisions I need from you |

Every phase in §5 follows the same template so it can be approved, executed and reviewed in
isolation: **Goal → Player-visible outcome → Files → Mechanics/shader/audio/UI spec → Budget →
Tests → Acceptance criteria → Risks → Dependencies.**

---

## 1. Executive summary

WARZONE COLLISION today is a *complete, honest, tested* battle royale: 60 combatants, a 1 200 m
island with 10 POIs, nine weapons, contracts, vehicles, a collapsing zone, squad revive, offline
degradation, colourblind palettes, rebindable keys and subtitles. Phase 4A/4B gave it real
lighting, real materials, hero weapons with hands, articulated soldiers and pooled combat VFX.

What it is not yet is **unforgettable**. The gap is not assets any more — it is *feel, stakes,
spectacle and consequence*:

* the gun has no recoil **pattern**, no camera punch, no bolt reciprocation, no per-optic sight
  picture, no inspect, no sprint-to-fire; hit feedback is a hitmarker and a line of text;
* movement is walk/sprint/crouch/jump — no tactical sprint, slide, mantle, vault, landing weight
  or breath control, so traversal never feels athletic;
* the match has no **economy** (no cash, no buy stations, no UAV/airstrike/loadout drop), grenades
  are frag-only, the plane is a box that flies past, supply drops are a smoke emitter;
* the final circle is a static shrink with gas DPS — no gas mask, no self-revive, no moving zone,
  so endgames resolve by attrition instead of a firefight;
* bots hold angles and shoot; they do not take cover, peek, suppress, nade a camper, third-party
  gunfire or rotate by phase;
* audio is 25 synthesised cues on one outdoor reverb — no bullet cracks, no indoor acoustics, no
  heartbeat, no mask breathing, no material footsteps;
* UI has a compass and a killfeed but no pings, damage numbers, medals, killstreak banners,
  weapon inspect, firing range, or career charts.

**The response is 14 vertical phases across 5 waves.** Each phase is independently shippable,
adds its own tests, stays inside the performance budget, and leaves `tsc` / `eslint` / `npm test` /
`npm run test:soak` / `next build` green. There is no big-bang rewrite: every phase evolves the
live `src/game/`, `src/lib/`, `src/components/` spine; the quarantined v2 tree is untouched.

### Wave structure

| Wave | Phases | Theme | Why grouped |
|---|---|---|---|
| **I — Feel** | 5A, 5B, 5C | Gunplay, movement, combat tools & feedback | The three systems a player touches every 2 seconds. Fixing them first makes every later phase read better |
| **II — Stakes** | 5D, 5E, 5F | Cinematic insertion, economy & objectives, final-circle engineering | Turns a sandbox into a match with a story arc and decisions |
| **III — World** | 5G, 5H | Landmark POIs + living world, interiors/wetness/map & pings | Makes the island legible from 500 m and rich to fight inside |
| **IV — Opponents & Machines** | 5I, 5J | Tactical AI, vehicles 2.0 & mobility | The two systems that make the world fight back |
| **V — Craft** | 5K, 5L, 5M, 5N | Cinema audio, UI/UX & progression, online 2.0, hardening & ship | Presentation, retention, real multiplayer, and the final green-board pass |

### Recommended first wave (what I would approve now)

**5A + 5B + 5C**, executed in that order, one commit-series each. They are the highest
felt-quality-per-hour in the entire plan, they need no new assets and no new services, and they
are the foundation the later phases lean on (recoil patterns are consumed by AI suppression and
vehicle weapons; the smoke volume in 5C is consumed by AI perception in 5I; aim/reticle data in
5A is consumed by the Armory range in 5L).

If you approve only one phase, approve **5A**: it is the difference between "a recovered game" and
"a shooter that feels good in the hand".

---

## 2. Deep audit of the live experience

### 2.1 The player journey, second by second

| Beat | What happens today | Evidence | Verdict |
|---|---|---|---|
| Launch | Next.js shell, `FatalScreen` on WebGL2 failure, `ErrorBoundary` around the canvas | `GameApp.tsx`, `capabilities.ts`, `FatalScreen.tsx` | ✅ solid, better than most browser games |
| Lobby | Title, mode cards (SOLO/DUO/SQUAD), tabs DEPLOY / ARMORY / BARRACKS / ONLINE, turntable weapon preview | `Lobby.tsx`, `Armory.tsx`, `weaponPreview.ts` | 🟡 good bones; no progression pitch, no "next unlock", no challenge hook |
| Deploy | `announce("INSERTION", …)`, plane group spawns, camera rides it, wind/plane loops | `game.ts:611 buildPlane`, `:737` | 🟠 a box with wings; no cabin, no altimeter, no jump-choice |
| Freefall | `chute: off→freefall→chute`, `chuteOpen()` cue, `drop` phase | `player.ts:127`, `game.ts:2253` | 🟡 functional, no wind FOV warp, no landing dust/impact |
| First loot | `LootSystem` pickup with rarity, `pickup()` cue, backpack overlay | `loot.ts`, `InventoryOverlay.tsx` | ✅ clear; no chests, no hum, no lid animation, no cash |
| First fight | Hitscan, rarity damage, hitmarker, damage arcs, killfeed, kill confirm text | `game.ts:1230-1310`, `Hud.tsx:344` | 🟠 works, but no recoil pattern, no cracks, no damage numbers, no plate shatter |
| Mid-game | Contracts (bounty/scavenger/recon/supply/survivor), supply drop timer, vehicles | `contracts.ts`, `game.ts:2354` | 🟡 systems exist but no money to spend, no objectives worth crossing the map for |
| Rotation | Zone 7 phases, wall mesh, `zoneWarn()` | `zone.ts` | 🟡 static circles; no moving zone, no mask, no self-revive |
| Final circle | gas 30 DPS, heartbeat none, tension is a red vignette | `zone.ts:PHASES`, `Hud.tsx` | ❌ endgames end in the gas, not in a duel |
| Death | `DeathCard` with killer, weapon, distance, damage | `DeathCard.tsx`, `types.ts:DeathInfo` | ✅ one of the best bits in the game |
| Spectate | `SpectatorBar` with prev/next, spectate info | `Hud.tsx:61` | 🟡 no killcam, no team spectate camera polish |
| Result | `EndScreen` with XP breakdown, level crossing animation | `EndScreen.tsx`, `progression.ts` | ✅ strong; no medals, no match replay, no "what you did" beats |
| Barracks | Career rollup, history, rank title, accuracy | `CareerPanel.tsx` | 🟡 numbers without storytelling: no charts, medals, challenges, calling cards |
| Online | HTTP polling rooms, ready-up, bot backfill disclosed | `multiplayer.ts`, `mpServer.ts`, `OnlineLobby.tsx` | 🟡 honest and functional; 125 ms snapshots, no prediction, no reconnect |

### 2.2 Per-system scorecard (today → target)

| Dimension | Today | Target after plan | Phases |
|---|---|---|---|
| Weapon feel | 6.0 — recoil impulse, no pattern, no punch | 9.0 — patterned recoil, camera punch/tilt, inspect, sprint-to-fire | 5A |
| Sight picture | 4.0 — one crosshair, HUD hide on ADS | 9.0 — per-optic reticles, scope vignette/parallax, mil-dots | 5A |
| Movement | 5.0 — walk/sprint/crouch/jump | 8.5 — tac sprint, slide, mantle/vault, landing weight, breath | 5B |
| Combat tools | 3.5 — frags only, no arc, no smoke LOS | 8.5 — cook, arc, smoke/flash/incendiary, plate shatter | 5C |
| Hit feedback | 5.5 — hitmarker + text | 9.0 — numbers, banners, medals, chime, directional damage | 5C |
| Insertion | 3.0 — flying box | 9.0 — C-130 cabin, altimeter, jump choice, wind | 5D |
| Economy/objectives | 3.0 — contracts only | 9.0 — cash, 8 buy items, 6 contract types, UAV/airstrike | 5E |
| Endgame | 3.0 — static gas | 9.0 — moving zones, mask, self-revive, heartbeat | 5F |
| POI identity | 5.5 — good props, no skyline | 9.0 — 10 landmarks legible at 500 m, animated | 5G |
| Interiors | 4.5 — shells with windows | 8.5 — doors, breakable glass, ladders, chests, chain barrels | 5H |
| Map/UI world info | 5.0 — fixed map, no pings | 9.0 — contours, pings, 3-D markers, distances | 5H |
| AI | 5.0 — states + LOS shooting | 8.5 — cover, peek, suppress, nade, third-party, phase rotation | 5I |
| Vehicles | 6.0 — arcade truck/buggy | 8.5 — drift, boost, stages, passengers, 3 new classes | 5J |
| Audio | 6.0 — 25 cues, one reverb | 9.0 — cracks, acoustics, masks, heartbeat, stingers | 5K |
| Progression | 6.5 — XP/ranks/history | 9.0 — medals, challenges, perks, calling cards, charts | 5L |
| Online | 5.5 — polling, no prediction | 8.0 — prediction, reconciliation, reconnect, spectate | 5M |
| Perf visibility | 2.0 — no telemetry | 9.0 — in-game probe, auto-scaler, CI-less gate script | 5N |

### 2.3 Structural debt worth naming (it shapes the phases)

1. **`game.ts` is 2 700+ lines and owns everything.** Every phase below adds a *module* and a
   *hook*, not another 200 lines of switch. Phase 5A introduces the first extraction; by 5N the
   orchestrator should be ≤ 1 800 lines with systems delegated.
2. **No single source of truth for "feel constants".** Recoil, spread, sway and camera punch live
   in `player.ts`, `viewmodel.ts` and `game.ts` in three shapes. 5A creates `src/game/feel.ts` as
   the one tuning surface.
3. **`HudState` is a 50-field flat struct.** It works, but every phase that adds a HUD element
   widens it. 5A adds a versioned `hud.extra` discipline: additive, optional, validated by
   `contracts.test.ts`, never reordered.
4. **No acoustic or occlusion model.** `losClear()` is geometry only; `audio.ts` has one convolver.
   5H/5K introduce `acoustics.ts` + smoke-aware LOS so sight and sound share one visibility model.
5. **Test harness stops at logic.** 28 suites prove maths and state; nothing measures the *render*
   graph or frame budget. 5A adds `perf.ts` and a head-less "budget assert" pattern (draw calls,
   geometry counts, instance counts) usable without a GPU.
6. **No economy means contracts pay XP only.** 5E introduces `lib/economy.ts` as a pure ledger so
   cash is testable and cannot desync from the HUD.

---

## 3. Design north star

### 3.1 Pillars (in priority order when phases conflict)

1. **The gun feels alive.** Every shot is an event: pattern recoil, camera punch, muzzle light,
   casing, bolt, sound, and a sight picture that matches the optic.
2. **Movement is a skill.** Traversal should have a ceiling: slide-cancel into ADS, mantle to high
   ground, tac-sprint to rotate, breath to land the long shot.
3. **Every fight is a decision.** Cover, smoke, flash, plates, money, airstrike — the outcome of a
   fight is a choice, not a dice roll.
4. **The island is a character.** Ten skylines you can name from 500 m, weather that changes the
   fight, buildings you can enter, break and loot.
5. **The endgame is a duel, not a timer.** Moving circle, gas mask, self-revive, heartbeat, and a
   final-circle mix that makes the last 60 seconds the loudest in the match.
6. **Honest about what is AI.** Bots stay labelled (killfeed, death card, squad panel,
   `botBackfill` disclosure). No phase ever dresses a bot up as a human.

### 3.2 Feel targets (measurable, not adjectives)

| Target | Number | How it is proven |
|---|---|---|
| Input-to-muzzle | ≤ 1 frame (≤ 16.7 ms) | `feel.test.ts` asserts the fire path issues in the same tick as input |
| ADS transition | 180 ms SMG → 340 ms sniper, eased | curve sampled in `optics.test.ts` |
| Recoil recovery | 92 % of kick recovered in 380 ms | pattern integration test |
| Slide distance | 4.6 m ± 0.4 from sprint at full stamina | `locomotion.test.ts` |
| Mantle ceiling | 1.35 m ledge, 0.55 s animation | plan solver test against fake AABBs |
| Smoke LOS | 0 % visible through 3 overlapping smoke volumes | `smoke-los.test.ts` |
| AI cover use | ≥ 70 % of engagements start from a scored cover point | `ai-tactics.test.ts` |
| 60 FPS | high quality ≤ 11.0 ms GPU / 6.0 ms CPU on mid-range | `perf.ts` probe + budget asserts in each phase |

### 3.3 Hard constraints (inherited and restated)

* **Strict TypeScript, zero `any`,** zero `@ts-ignore` / `@ts-expect-error` / `eslint-disable`.
* **Deterministic simulation.** All randomness through the existing seeded `mulberry32`; no
  `Math.random()` on any path that a test or soak observes. Zero runtime AI/LLM APIs.
* **No hotlinked assets.** Anything binary is self-hosted under `public/assets/` with a
  `CREDITS.md` row; anything generated is procedural canvas/geometry at boot.
* **Full head-less compatibility.** Every new module must be constructible in Node for tests
  (`World` remains browser-only; systems take structural `*World` interfaces as they already do).
* **Clean disposal.** Geometry, material, texture, listener, timer, loop and `AudioNode` teardown
  is part of each phase's acceptance criteria.
* **Offline/no-DB degradation.** Every new API-touching feature (5E payouts, 5L medals, 5M rooms)
  must work with `DATABASE_URL` unset.
* **Quarantine untouched.** `src/engine/**`, the four dead components, `src/lib/rooms.ts` remain
  excluded and unimported.
* **`allowedDevOrigins` (`*.e2b.app`) stays intact.**
* **No CI workflow** (owner decision). Verification is the local gate list, plus the new
  `npm run gate` script in 5N.
* **`INVENTORY` / `WEAPONS` ids are never reordered.** New content is appended. `CareerPanel.tsx`
  stays the barracks screen (never `Barracks.tsx`).

---

## 4. Cross-cutting architecture

### 4.1 New shared infrastructure (introduced early, reused everywhere)

| Module | Introduced | Purpose |
|---|---|---|
| `src/game/feel.ts` | 5A | One tuning surface: recoil patterns, camera punch/tilt, sway, breath, sprint-to-fire. Pure data + pure functions; the only place art-directed numbers live |
| `src/game/perf.ts` | 5A | Render/CPU probe: `renderer.info` draw calls & triangles, frame-time ring buffer, `assertBudget()` used by tests and the 5N overlay |
| `src/lib/optics.ts` | 5A | Pure optic table (magnification, reticle geometry, vignette, parallax) shared by HUD, Armory and AI aim |
| `src/game/locomotion.ts` | 5B | Speed/stamina/slide/mantle solver, pure and unit-tested |
| `src/game/grenades.ts` | 5C | Grenade types, fuse/cook, arc solver, effect application |
| `src/game/smoke.ts` | 5C | Smoke volumes + `blocks(from,to)` occlusion shared by bullets, AI and audio |
| `src/game/economy.ts` (or `src/lib/economy.ts`) | 5E | Cash ledger, price table, payout rules (pure) |
| `src/game/acoustics.ts` | 5H/5K | Acoustic zone lookup, occlusion estimate, distance/air absorption curves |
| `src/game/ai/*.ts` | 5I | `cover.ts`, `perception.ts`, `tactics.ts`, `squads.ts` |
| `src/game/insertion.ts` | 5D | C-130 path, cabin camera, jump window, altimeter data |
| `src/game/landmarks.ts` | 5G | Per-POI signature geometry builders |
| `src/game/ambient.ts` | 5G | Animated world detail driver (dish, beam, lamps, birds, clouds) |
| `src/game/interiors.ts` | 5H | Doors, breakable glass, ladders, chests, chain barrels |
| `src/game/medals.ts` (or `lib/medals.ts`) | 5L | Medal/challenge definitions and evaluation (pure) |

**Rule:** a system module never imports `game.ts`. `game.ts` (or a manager it owns) wires modules
to the scene, the HUD and the network. This is what keeps the orchestrator from growing.

### 4.2 HUD contract discipline

`HudState` grows additively and only with optional fields (`adsZoom`, `stamina?`, `cash?`,
`mask?`, `pings?`…). `contracts.test.ts` gains a **forward-compatibility check**: a HUD payload
built by the engine always satisfies the component's expectations, and an older payload missing
new optional fields still renders (offline / replay / stale-event safety).

### 4.3 Event flow

Existing `UIEvent` union is extended, never mutated:

```
5A: { type:"hitFeedback"; damage:number; headshot:boolean; armor:boolean; killed:boolean; x:number; y:number }
    { type:"recoil"; pitch:number; yaw:number; punch:number }
5C: { type:"killstreak"; count:number; label:string }
    { type:"damageNumber"; amount:number; headshot:boolean; screenX:number; screenY:number }
5E: { type:"cash"; total:number; delta:number; reason:string }
    { type:"buyStation"; stock:BuyItemId[]; open:boolean }
5F: { type:"gasMask"; on:boolean; durability:number }
5H: { type:"ping"; ping:PingWire }
5L: { type:"medal"; medal:MedalId; count:number }
```

Every addition is validated in `validation.ts` (server boundary) and asserted in a suite.

### 4.4 Test harness upgrades (one-time, in 5A)

* `scripts/tests/fakes.ts`: `FakeRenderer` (info counters), `FakeClock`, `FakePointerLock`,
  `FakeCanvas` (2-D context recorder for HUD-side pure functions), `FakeAudioParam` extensions for
  the new filter/limiter nodes used by 5K.
* New harness helpers: `testBudget(name, fn, budget)` for draw-call/triangle/time assertions and
  `testDeterminism(seed, fn)` which runs a simulation twice and diffs state.
* Soak gains a "systems exercised" manifest so a phase that adds a system must prove the soak
  touched it (e.g. 5F must show `maskEquips > 0`, 5I must show `coverEngagements > 0`).

---

## 5. The phase ladder

> Every phase below: ships alone, keeps all five gates green, adds tests, and updates docs.
> Numbers marked **(tuning)** are the initial art-direction values and may be tuned inside the
> phase without changing the architecture.

---

### Phase 5A — Gunplay feel: recoil patterns, optics, weapon handling

**Goal.** Make the first shot of the match feel different from the first shot of any other browser
shooter: patterned recoil, camera punch, a real sight picture per optic, an inspect animation and a
sprint-to-fire cost.

**Player-visible outcome.**
* Firing a rifle walks the muzzle in the weapon's own pattern (AK climbs and hooks left, M4 climbs
  then drifts right, Vector is fast and tight, AWM is a single violent kick).
* The camera punches and tilts on every shot; sustained fire shakes the frame but never the screen
  into nausea.
* Aiming through a 6× scope shows a proper circular vignette, mil-dot reticle, parallax sway and
  breath wobble; red-dot/holo/ACOG show crisp illuminated reticles that stay the same size while
  the world zooms.
* Pressing `Y` (new bind — `I` stays inventory) plays a 2.6 s weapon inspect with four distinct
  beats.
* Sprinting then firing costs 220 ms of accuracy (weapon raises, spread blooms).

**Files.**
* **New** `src/game/feel.ts` — `RecoilPattern`, `RECOIL_PATTERNS`, `stepRecoil()`, `cameraPunch()`,
  `sprintToFire()`, `breathSway()`, `FEEL` constants table.
* **New** `src/lib/optics.ts` — `OPTICS`, `reticleFor()`, `scopeVignette()`, `parallaxOffset()`,
  `adsFov()`, `reticleIllumination()`.
* **New** `src/components/OpticOverlay.tsx` — canvas/SVG reticle layer (scope ring, mil-dots,
  chevron, dot-with-halo), driven by `hud.adsZoom` + active optic.
* **New** `src/game/perf.ts` — `PerfMonitor`, `PERF_BUDGETS`, `checkBudget()`, `budgetState()`:
  the frame/draw/triangle budget the F1 overlay draws and the tests assert (pulled forward from
  5N, see §13.5).
* **New** `src/components/PerfOverlay.tsx` — the `F1` panel: FPS, frame time, CPU time, draw
  calls against budget, triangles, geometries/textures, heap and a 120-frame sparkline.
* **New** `src/components/HitFeedback.tsx` — damage numbers, headshot chime flash, killstreak
  banner queue (consumes the 5C events; scaffolded here).
* **Modified** `src/game/player.ts` — recoil consumes `RECOIL_PATTERNS` by `defId`, deterministic
  via per-shot index; breath-hold (`holdBreath`); sprint-to-fire timer; ADS FOV from
  `optics.adsFov()`.
* **Modified** `src/game/viewmodel.ts` — slide/bolt reciprocation (`slideKick`, `boltKick`),
  inspect state machine (`inspect()`, 4 beats, cancels on fire/reload/sprint), sprint dip and
  raise, per-optic sight alignment offsets.
* **Modified** `src/game/weaponModels.ts` — expose `slide` sub-assembly for pistols/long guns so
  reciprocation is geometry, not a texture trick.
* **Modified** `src/game/game.ts` — camera punch application, `adsZoom` in HUD, `hitFeedback`
  event emission, optic id in HUD.
* **Modified** `src/game/types.ts` — `hud.adsZoom` (exists), `hud.optic`, `hud.reticle`, `hud.stamina`.
* **Modified** `src/lib/keybinds.ts` — `inspect`, `holdBreath` actions + labels + defaults.
* **Modified** `src/components/Hud.tsx` — mount `OpticOverlay`, suppress the old crosshair when an
  optic is fitted, hit-feedback layer.
* **Modified** `src/components/SettingsModal.tsx` — camera shake (0–150 %), reticle size
  (60–140 %) and recoil (50–150 %) sliders.
* **New tests** `scripts/tests/suites/feel.test.ts`, `optics.test.ts`, `perf.test.ts`; extended
  `weapons-viewmodel.test.ts`, `keybinds.test.ts`, `settings.test.ts`, `settings-api.test.ts`.

**Mechanics spec (tuning).**

| Class | Pattern length | Vertical/shot | Horiz drift | Recovery | ADS × | Sprint-to-fire |
|---|---|---|---|---|---|---|
| pistol | 8 | 0.42° | ±0.10° | 12°/s | 0.72 | 140 ms |
| smg | 14 | 0.30° | ±0.22° (sin 3.1) | 11°/s | 0.72 | 160 ms |
| ar | 18 | 0.46° | ±0.30° (sin 2.4) | 9.5°/s | 0.72 | 220 ms |
| shotgun | 4 | 1.05° | ±0.25° | 14°/s | 0.72 | 260 ms |
| dmr | 12 | 0.72° | ±0.18° | 8°/s | 0.72 | 300 ms |
| sniper | 6 | 1.30° | ±0.12° | 6°/s | 0.72 | 420 ms |
| lmg | 24 | 0.38° | ±0.40° (sin 1.7) | 7°/s | 0.72 | 320 ms |

* Aim kick recovers at 7/s; a third of each kick (0.34) is a permanent climb the player must pull
  down, which is what makes a long spray a skill instead of a wait.
* Camera punch = 0.55 × weapon kick on pitch, 0.35 × on yaw, roll tilt ≤ 1.2°, decayed at 11/s and
  8.5/s respectively, hard-clamped to 0.055 rad. ADS is a single 0.72 multiplier for every class.
* Breath-hold: ADS only, 4.5 s of hold, 9 s regen, −78 % sway amplitude, spread × 0.72.
* Optics: reflex 1.25×, holo 2×, scope 4× (rifles/DMR) / 6× (sniper); scope vignette radius 47 % of
  the short axis at 6×, parallax ≤ 6 px, mil-dot 4 hashes + 2 half-hashes.
* Sway is camera-only: the shot cone uses the unswayed aim, so wobble is a readability cost, never a
  hit-registration cost. (This is the one place the plan's original wording was ambiguous.)
* Inspect: 2.6 s, beats at 0.0 / 0.65 / 1.35 / 1.95 s (tilt-in, mag check, bolt pull, return).

**Shaders/visual.** Reticles are DOM/CSS + canvas (no WebGL cost, no VRAM); scope vignette is a
CSS radial mask plus a subtle chromatic ring so it reads as glass; illumination comes from a
`filter: drop-shadow` glow tinted by the palette so colourblind modes stay correct.

**Budget.** +0.0 draw calls in world, +2 DOM layers, +6 KB JS, ≤ 0.15 ms CPU for pattern stepping.
ViewModel gains 1–2 meshes per weapon (slide), still ≤ 12 draws.

**Acceptance criteria.**
1. All seven recoil patterns integrate to ≤ 0.05° residual after 500 ms idle.
2. Recoil and camera shake are deterministic for a fixed seed (two runs produce identical pitch/yaw arrays).
3. Every optic id has a reticle, and `adsZoom` matches the optic's magnification ±2 %.
4. Inspect cannot fire, cannot clip through the camera, and cancels cleanly on every exit path.
5. Settings sliders change shake/recoil by the stated factor and persist.
6. `tsc` 0 · `eslint` 0/0 · `npm test` green (≈ +26 checks) · soak green · build green.

**Risks.** Camera shake nausea → scale slider + cap + "reduce motion" respect. Pattern
determinism vs. accessibility → maximal compatibility (patterns are data, not randomness).
Optic overlay cost on low-end → canvas redraw only on optic/ADS change.

**Dependencies.** none.

---

### Phase 5B — Movement & traversal: tac sprint, slide, mantle, landing weight, breath

**Goal.** Give movement a skill ceiling and a physical cost.

**Player-visible outcome.** Double-tap `W` (or new bind) for a weapon-lowered tactical sprint;
`Ctrl` while sprinting to slide, and slide-cancel into ADS; jump into a 1.35 m ledge and mantle
over it with hands on the lip; drop from height and feel the landing (camera dip, screen dust,
audible thud, brief slowdown); hold breath while aiming for the long shot.

**Files.**
* **New** `src/game/locomotion.ts` — `LOCOMOTION` table, `speedFor()`, `Stamina`, `slideCurve()`,
  `mantleProbe(colliders, pos, dir) → MantlePlan | null`, `landingImpact()`, `crouchSlide()`.
* **Modified** `src/game/player.ts` — states `slide`, `mantle`, `climb`; tactical sprint; stamina;
  landing impact → camera dip + `landDust` hook; footstep cadence from speed.
* **Modified** `src/game/viewmodel.ts` — tac-sprint pose (weapon low & canted), slide pose, mantle
  hand-plant, landing recovery dip.
* **Modified** `src/game/game.ts` — camera dip application, dust VFX on landing, footstep surface
  routing, stamina/landing HUD, mantle collider queries via `collidersNear`.
* **Modified** `src/lib/keybinds.ts` — `tacticalSprint`, `slide` (defaults `Shift`+`Shift` detection
  helper, `ControlLeft`).
* **Modified** `src/components/Hud.tsx` — stamina arc around the crosshair (fades when full), mantle
  prompt, "SLIDE" state tick, landing vignette pulse.
* **New tests** `locomotion.test.ts`; extended `utils.test.ts`, `keybinds.test.ts`, soak.

**Mechanics spec (tuning).**

| State | Speed (m/s) | Notes |
|---|---|---|
| walk | 4.3 | current |
| sprint | 6.4 | current |
| tactical sprint | 8.1 | weapon lowered, 22 stamina/s, cancels on ADS/fire |
| crouch | 2.3 | current |
| ADS | 2.7 | per weapon `moveMult` still applies |
| slide | 8.6 → 3.2 over 1.1 s | impulse from sprint; steering 35 %; slide-cancel to ADS at 0.35 s |
| mantle | 1.35 m max | 0.55 s, position lerp + camera arc |
| vault | 2.1 m max | 0.75 s, over the top, retains 40 % speed |
| climb (ladder) | 2.2 m/s | new state, enter/exit snap |

* Stamina 100; sprint 12/s, tac sprint 22/s, slide costs 12 instantly, regen 16/s after 1.2 s.
* Landing: fall speed 8 m/s → 4° dip/0.18 s; 14 m/s → 9° dip + 6 fall damage; > 22 m/s → downed
  (chute required below 400 m as today).
* Mantle probe: 3 rays (knee/chest/head) + clearance sphere; rejects if body box collides.

**Budget.** +0 draw calls, +0.2 ms CPU (probe is 3 raycasts against `collidersNear` results only
when jump is pressed near geometry).

**Acceptance criteria.** Slide distance 4.6 m ±0.4 from full sprint; mantle never clips geometry
(8 fixture cases incl. window bay and container); stamina cannot underflow; landing damage matches
table; all states exit through one validated state machine; soak exercises every state ≥ once.
Gates green.

**Risks.** Mantle clipping → fixture-based tests against real POI colliders. Slide spam → stamina
cost + 0.25 s cooldown.

**Dependencies.** 5A (viewmodel pose hooks) — soft; can ship first if needed.

---

### Phase 5C — Combat tools & feedback: grenades, smoke, flash, plates, hit feel

**Goal.** Turn every fight into a decision, and every hit into an unmistakable event.

**Player-visible outcome.** Hold `G` to cook a frag (ring timer, warning click), throw with a
3-second predicted arc; carry smoke, flash and incendiary; smoke actually blocks AI and player
vision and bullets pass through it; flashbangs white out the screen with a ring; armour plates
shatter into shards when broken; damage numbers pop off targets, headshots chime, double/triple
kills banner, and near-missed bullets crack past your ear.

**Files.**
* **New** `src/game/grenades.ts` — `GRENADES` (frag/smoke/flash/incendiary), `cookState()`,
  `solveThrowArc()`, `blastDamage()`, `flashBlind()`, `applyGrenade()`.
* **New** `src/game/smoke.ts` — `SmokeField`: pooled volumes, `blocks(from,to)`, `opacityAt()`,
  lifetime 18 s with 4 s fade, layered billboard shader.
* **New** `src/game/grenadeArc.ts` — predicted arc + landing ring as a single `Line` + ring mesh
  (rebuilt in place, no allocation).
* **New** `src/components/ThrowHud.tsx` — cook ring, grenade type cycler, arc landing marker.
* **New** `src/components/DamageNumbers.tsx` — pooled DOM nodes, world→screen projection helper in
  `src/lib/project.ts` (pure, tested).
* **Modified** `src/game/game.ts` — grenade inventory (4 types), cooking state, damage application
  through `grenades.ts`, smoke-aware `losClear()`, armor-break shards, killstreak counters, crack
  cue emission, chain detonation of barrels.
* **Modified** `src/game/particles.ts` — smoke volume shader, plate shatter shards, flash pop,
  incendiary embers.
* **Modified** `src/game/audio.ts` — `crack()`, `whizBy()`, `pinPull()`, `cookTick()`,
  `smokeHiss()`, `flashRing()`, `plateShatter()`, `headshotChime()`, `multiKill()`.
* **Modified** `src/game/bots.ts` — bots nade + react to smoke (full behaviour lands in 5I).
* **Modified** `src/components/Hud.tsx` — grenade cycling, damage numbers host, killstreak banner.
* **Modified** `src/game/types.ts` — `GrenadeKind`, `hud.grenadeKind`, `hud.cookT`, hit-feedback
  and damage-number events.
* **New tests** `grenades.test.ts`, `smoke-los.test.ts`, `feedback.test.ts`, `project.test.ts`.

**Mechanics spec (tuning).** Frag: 3.5 s fuse, cook ≤ 2.5 s (detonates in hand at 0 → self-damage),
120 dmg @1.5 m → 12 @9 m, wall-aware LOS blast. Smoke: 9 m radius, 3 volumes × 6 layers, blocks
when ≥ 2 layers intersect the ray, density 1.0 for 14 s then linear fade. Flash: 200° cone,
14 m, blind 0.4–3.2 s by angle/distance, 3 s cooldown debuff. Incendiary: 12 s area, 12 dps,
no LOS block. Plate break: 8 shards + 0.35 s flinch. Bullet crack: within 4 m of the ray.

**Shaders.** Smoke: soft-particle fbm billboard, 3 depth-fade terms, alpha from density ×
camera-facing thickness; flash: full-screen additive quad with 6-stage decay; shards: instanced
tris with brass/plate materials reused from `weaponModels`.

**Budget.** Smoke ≤ 6 concurrent volumes × 6 quads = 36 draws worst case (pooled, LOD to 2 quads
past 45 m); damage numbers ≤ 24 DOM nodes; arc 1 draw. ≤ +0.4 ms CPU, ≤ +0.25 ms GPU.

**Acceptance criteria.** Smoke blocks AI LOS in ≥ 95 % of sampled rays (property test over 2 000
rays); 200 cooked/uncooked throws never leak a mesh or a timer; flash blindness monotonic in
distance/angle; damage numbers project correctly for all four aspect ratios and behind-camera
cases; killstreak resets on death; crack cue plays once per near-miss (deduped per bullet).

**Status: shipped** — see §13.6 for the as-built record and the deviations from the numbers above.
Gates green.

**Risks.** Smoke shader cost → pool + LOD + quality gate. DOM damage numbers in burst fire →
sustained 24-node pool with recycling.

**Dependencies.** 5A (camera/recoil hooks), 5B (throw while moving) — both soft.

---

### Phase 5D — Cinematic insertion: the C-130, cabin, jump window, wind

**Status: shipped in Wave II** (`5187b89`) — see §13.7 for the as-built record and the deviations.

**Goal.** Replace "a box flies past" with the most cinematic 40 seconds of the match.

**Player-visible outcome.** Match starts inside a C-130 cabin: jump lights, crew silhouette,
open ramp with the island scrolling below; a HUD altimeter/airspeed/heading bar; a jump-window
prompt with distance-to-target; a marked drop point chosen on the map before takeoff; jump →
wind rush, FOV warp, chute flare, landing dust and an impact camera dip.

**Files.**
* **New** `src/game/insertion.ts` — `FLIGHT` path (cubic spline over the island), `CabinState`,
  `jumpWindow()`, `altimeter()`, `airspeed()`, `flightVectors()` (pure).
* **New** `src/game/aircraft.ts` — hero C-130 builder (fuselage lathe, wing box, 4 nacelles with
  spinning props, ramp, gear, nav lights) merged per material, plus 2 escort aircraft at distance.
* **New** `src/components/InsertionHud.tsx` — ALT / SPD / HDG readout, jump prompt, cabin vignette.
* **Modified** `src/game/game.ts` — insertion phase drives `insertion.ts`, camera modes (cabin /
  ramp / wing), FOV warp during freefall, drop-point selection wiring.
* **Modified** `src/components/MapOverlay.tsx` — pre-jump drop-point selection (click/tap marker,
  distance readout, ETA to ground), also reused by 5H pings.
* **Modified** `src/components/Hud.tsx` — insertion overlay host.
* **Modified** `src/game/audio.ts` — cabin drone, prop wash, jump horn, wind rush layer with
  speed-linked filter, distant formation rumble.
* **Modified** `src/game/sky.ts` — cloud layer visible from altitude (shared with 5G).
* **New tests** `insertion.test.ts` (path, jump window, altimeter maths), extended `weather.test.ts`.

**Budget.** Aircraft ≤ 9 draws (merged), props instanced (1), cabin ≤ 6; +0.3 ms during insertion
only. Insertion is the one phase allowed a temporary budget bump (≤ 850 draws) since combat is not
running yet.

**Acceptance criteria.** Flight path crosses all POIs within 900 m of its axis; jump window is
reachable for every spawn; altimeter/airspeed are monotonic and finite; skipping the cinematic is
one key; the transition to freefall has no camera pop (≤ 2° angular step). Gates green.

**Risks.** Motion sickness → skip + `reduceMotion` honoured. Long cinematic on repeat matches →
"skip to jump" default after the third match (local flag).

**Dependencies.** 5B (landing), 5H (map selection UI shell).

---

### Phase 5E — Economy, buy stations & contracts 2.0

**Status: shipped in Wave II** (`44a4f0d`) — see §13.7 for the as-built record and the deviations.

**Goal.** Give mid-game a purpose: money, choices, and objectives worth crossing the island for.

**Player-visible outcome.** Loot and kills pay cash (HUD ledger with animated delta). Six buy
stations glow on the map. Interacting opens a terminal with prices: armour bundle, gas mask,
self-revive, munitions box, UAV sweep, precision airstrike, loadout drop, dead-teammate buyback.
Contracts become six: Bounty (live threat-distance meter), Most Wanted (you are the bounty),
Scavenger chain (3 stages), Recon capture, Supply intercept, Survivor timer. Supply drops fly
over with a red smoke pillar visible across the island.

**Files.**
* **New** `src/lib/economy.ts` — `CASH` rewards, `BUY_ITEMS` price table, `ledger()` pure reducer,
  `canAfford()`, `payoutFor()`.
* **New** `src/game/stations.ts` — station props (terminal, screen, canopy), interaction, stock
  refresh, UAV/airstrike/loadout-drop effects, `BuyStationOverlay.tsx` (new component).
* **Modified** `src/game/contracts.ts` — six contract defs, threat meter, chain stages, capture
  volumes; `lib/`-safe (still pure).
* **Modified** `src/game/game.ts` — cash wiring, station interaction, airstrike run (line of
  detonations + plane flyover), UAV pulse (reveal ring + HUD sweep), loadout drop (crate with
  loadout weapons), buyback (revive a dead squadmate at the station).
* **Modified** `src/game/loot.ts` — cash pickups, crate value tiers, chest loot table.
* **Modified** `src/components/Hud.tsx` — cash row, contract cards with threat meter, UAV sweep
  indicator, airstrike warning banner.
* **Modified** `src/components/MapOverlay.tsx` — station markers, contract POI pins.
* **Modified** `src/game/audio.ts` — ledger tick, terminal boot/hum, purchase confirm, UAV sweep,
  airstrike whistle + impacts, drop plane + chute.
* **New tests** `economy.test.ts`, `stations.test.ts`, `contracts2.test.ts`.

**Numbers (tuning).** Start 0. Pickup +80 (tier 1) / +160 / +300. Kill +250. Contract 900–1500.
Crate +1200. Prices: plates 1500, mask 600, self-revive 4000, munitions 2000, UAV 3800,
airstrike 6200, loadout drop 9500, buyback 4500. Station count 6 fixed + 2 spawned at phase 3.
Airstrike: 6 bombs over 60 m, 140 dmg centre, 0.9 s between impacts, 8 s warning.
UAV: 20 s, 3 pulses, 90 m radius, reveals AI and peers on the minimap.

**Budget.** Stations 8 × 5 draws = 40; UAV ring 1; airstrike pooled explosions (existing pools).
≤ +0.2 ms CPU.

**Acceptance criteria.** Cash never negative, never desyncs from HUD (ledger is the only writer);
every purchase is atomic (deduct + grant + audio + event); offline (no DB) still pays and persists
via localStorage; contracts complete exactly once; airstrike cannot damage through 3 m of concrete;
buyback restores a real teammate at the station with 60 HP and no weapons lost. Gates green.

**Risks.** Economy inflation → tunable table + `economy.test.ts` asserts a match can't exceed
24 000 cash. Airstrike griefing → team damage off by default, self-damage halved.

**Dependencies.** 5C (effects), 5D (drop plane reuse), 5H (map markers).

---

### Phase 5F — Final circle engineering: moving zones, gas mask, self-revive, tension

**Status: shipped in Wave II** (`5b0a2a6`) — see §13.7 for the as-built record and the deviations.

**Goal.** Endgames end in firefights, not gas deaths.

**Player-visible outcome.** From phase 4 the circle *moves* while shrinking (two centres, drift
spline), the gas visibly thickens, a gas mask auto-equips when you enter it (muffled audio,
breathing loop, durability bar), self-revive gives you a 12 s second chance, and the last 60
seconds get a heartbeat bed, red-shift grade, and a mix that ducks everything but footsteps.

**Files.**
* **Modified** `src/game/zone.ts` — moving zones (from/to centre per phase with easing), final
  "closed" state, damage ramp, wall shader upgrade (animated noise + depth fade), phase timeline
  rebalanced to 6 phases (total ~19 min).
* **New** `src/game/gasmask.ts` — durability, auto-equip rules, breath cadence, muffled filter
  params, mask-on movement/aim penalties.
* **Modified** `src/game/player.ts` — self-revive (kit, 12 s, interruptible), mask state, bleedout
  tuning, revive-from-downed by teammates unchanged.
* **Modified** `src/game/audio.ts` — mask breath loop, muffled low-pass bus, heartbeat bed
  (intensity from alive-count + zone phase), final-circle stinger, gas hiss.
* **Modified** `src/game/pipeline.ts` — final-circle grade (cool shadows, red gas haze), gas
  overlay opacity from zone state.
* **Modified** `src/components/Hud.tsx` — mask durability, self-revive ring, final-circle styling,
  alive-count emphasis ("3 LEFT").
* **New tests** `zone-final.test.ts`, `gasmask.test.ts`; extended `zone.test.ts`.

**Numbers.** 6 phases: 60/40, 45/30, 35/25, 28/20, 20/16, 14/12 (wait/shrink seconds), radii
0.62/0.46/0.32/0.20/0.11/0.0, drift 30–120 m per phase, DPS 1/2/4/7/11/18. Mask durability 100,
drain 0.85/s in gas from phase 5, movement −8 %, aim sway +15 %. Self-revive 12 s, interrupt on
damage with 1.6× penalty, one per match unless bought.

**Budget.** +0 draws (wall exists), +0.1 ms.

**Acceptance criteria.** Zone centre/drift deterministic from seed; wall never traps a player in
geometry (corridor test); mask auto-equip/off is idempotent and audible; self-revive cannot be
started in gas without a kit; final-circle audio ducks within 300 ms; a full soak match reaches
"closed" without NaN. Gates green.

**Risks.** Muffled audio fatigue → mask filter scaled by gas density, auto-off outside. Moving
zones confusing → HUD shows both current and next circle (already partially present).

**Dependencies.** 5B (states), 5E (buyable mask/self-revive), 5K (mask audio).

---

### Phase 5G — Landmarks & living world: ten unmistakable POIs

**Status: shipped in Wave III** (`ce4da26`; its brightness prerequisite 5G.0 is `3bba8d6`) — see §13.8 for
the as-built record and the deviations.

**Goal.** From 500 m up, a player should be able to name every POI, and every POI should have one
animated thing happening.

**Player-visible outcome.**
* DOWNTOWN: twin towers + antenna beacon + rooftop signage.
* INDUSTRIAL PORT: two gantry cranes (one slowly traversing), stacked container canyon.
* MILITARY BASE: parade ground, radar array, hangars, flagpole with wind-driven flag.
* BUNKER 07: blast door, exhaust stacks venting steam, emergency lamps flickering.
* HILLSIDE HOMES: water tower with stencilled number, cul-de-sac, satellite dishes.
* AIRPORT: control tower with rotating beacon, runway edge lights, windsock, parked wreck.
* PINE FOREST: fire lookout tower, logging road, drifting pollen/leaves.
* VERDANSK HEIGHTS: cable-car pylons + a car that crawls the wire.
* RADAR STATION: rotating dish (the signature silhouette), dish shadow sweeping the ground.
* LIGHTHOUSE POINT: lighthouse with a real sweeping beam at night/dusk, keeper's cottage.
* Plus: drifting cloud layer, birds that scatter from gunfire, dust devils in the desert band,
  distant tracer flicker on the horizon, lightning flashes in rain.

**Files.**
* **New** `src/game/landmarks.ts` — ten builders + `LANDMARKS` table (position, height, silhouette
  radius, animated parts), merged per material, instanced where repeated.
* **New** `src/game/ambient.ts` — `AmbientDirector`: dish rotation, beam sweep (spotlight + cone
  shader), lamp flicker (emissive noise), flag/windsock vertex sway, bird flock boids (≤ 40, cheap),
  cloud plane drift, dust devils, distant tracer sprites — all pooled and LOD-gated.
* **Modified** `src/game/world.ts` — landmark placement, colliders, loot/cover seeding per POI,
  skyline readability check in tests.
* **Modified** `src/game/sky.ts` — cloud layer + lightning flash hook.
* **Modified** `src/game/pipeline.ts` — lightning exposure pulse (clamped), beam volumetric pass
  (additive cone, quality-gated).
* **Modified** `src/game/weather.ts` — wind vector exposed to ambient + foliage.
* **New tests** `landmarks.test.ts`, `ambient.test.ts`; extended `world-visual.test.ts`.

**Shaders.** Lighthouse beam: additive cone with distance falloff + noise (1 draw, 2 at high).
Radar dish shadow: real shadow map (already supported). Steam vents: reuse smoke pool. Flag: vertex
sin driven by `windDir` uniform. Lightning: `scene.backgroundIntensity` spike + directional flash.

**Budget.** ≤ +70 draws at high (LOD-culled to ±60 beyond 220 m), ≤ +1.1 M triangles total,
≤ +0.45 M with LOD; +0.2 ms CPU ambient; beam ≤ 0.15 ms. Hard cap: high quality ≤ 1 450 draws.

**Acceptance criteria.** Each POI has a unique silhouette test (AABB height + footprint signature);
landmarks never intersect a building or a road; ambient parts are pooled and dispose cleanly;
lightning never exceeds the exposure band from `lighting.test.ts`; the whole world still builds
head-lessly? — no: `World` stays browser-only; landmark builders are unit-tested standalone.

**Risks.** Draw-call creep → each builder returns a merged count asserted in tests. Visual noise →
`AMBIENT_MAX` per-POI budget.

**Dependencies.** 5H (interiors share geometry), 5K (audio for vents/flags).

---

### Phase 5H — Interiors, weather response, and the information layer (map + pings)

**Status: shipped in Wave III** (`79a03d1`) — see §13.8 for the as-built record and the deviations.

**Goal.** Make buildings fightable and the map a tool, not a picture.

**Player-visible outcome.** Doors swing open/closed (and can be shot/blocked), windows break in
three crack stages with glass shatter audio, ladders and stairs connect floors, loot chests hum and
their lids open, fuel barrels chain-react. In rain every surface darkens and puddles form in
low ground; lightning lights interiors for a frame. The tactical map gains contour lines, building
footprints, named sub-areas, and a ping system (enemy / loot / location / "going here") with 3-D
world markers, distance readouts and squad-shared pings.

**Files.**
* **New** `src/game/interiors.ts` — `Door` (hinge, swing, collider toggle, kick-open), `Breakable`
  (3 crack stages, shatter → pooled shards), `Ladder`, `Chest` (lid, hum, loot spawn), `ChainBarrel`.
* **New** `src/game/wetness.ts` — rain-response driver: material roughness/colour lerp per surface
  family, puddle mask (procedural, terrain-based), splash ripples on the water/ground.
* **New** `src/lib/pings.ts` — `PingWire`, `PING_KINDS`, `pingLifetime()`, `pingLabel()` pure.
* **New** `src/components/WorldMarkers.tsx` — 3-D → screen markers with distance and occlusion
  fade; `PingWheel.tsx` (hold `Q`/`Alt` radial).
* **Modified** `src/game/world.ts` — interior fixtures, breakables list, puddle mask texture,
  contour data export for the map.
* **Modified** `src/components/MapOverlay.tsx` — contours, footprints, ping placement, filter toggles.
* **Modified** `src/components/Hud.tsx` — markers host, ping confirmation toast.
* **Modified** `src/game/game.ts` — door/chest interaction, breakable hit routing, ping events
  (local + net), wetness update on weather change.
* **Modified** `src/game/materials.ts` — `wetVariant` per surface (roughness −0.35, colour −8 %).
* **New tests** `interiors.test.ts`, `wetness.test.ts`, `pings.test.ts`.

**Budget.** Interiors: doors 1 draw each (≤ 40 near), chests merged per POI, breakables pooled
shards (already have plates). Wetness: uniform writes only. Markers ≤ 16 DOM nodes. ≤ +35 draws,
≤ +0.25 ms.

**Acceptance criteria.** Doors cannot trap a player (swing clearance test); glass stages are
ordered and audio matches; chest loot spawns once; chain barrels detonate in ≤ 3 hops; puddles only
form below a slope threshold; pings expire, dedupe and survive a network round-trip (offline too);
markers fade correctly behind geometry. Gates green.

**Risks.** Door colliders vs. AI pathing → doors default open in AI navigation cost map, closed
doors are "costly" not blocking (5I consumes this). Pings in solo mode → local-only, no net calls.

**Dependencies.** 5G (fixture geometry), 5C (shards, chain), 5K (door/glass cues).

---

### Phase 5I — Tactical AI: cover, peek, suppress, nade, third-party, phase rotation

**Goal.** Bots should feel like competent opponents who use the map, not targets who stand in it.

**Player-visible outcome.** A bot that loses the trade breaks line of sight and re-engages from a
flank; a bot behind cover peeks in rhythm and suppresses your position; if you hold an angle for
three seconds a grenade lands behind you; gunfire 150 m away attracts a third party; late-game bots
rotate early, hold buildings, and use smokes to cross open ground; squadmates ping, call out, and
sprint to revive urgency-first.

**Files.**
* **New** `src/game/ai/cover.ts` — cover point sampling from collider AABBs (bake once per world),
  `coverScore(point, threat, stance)`, `coverNear(x,z,r)` via spatial hash.
* **New** `src/game/ai/perception.ts` — smoke-aware LOS, flash blindness, hearing (gunshot radius),
  memory decay of last-known positions, "I am being suppressed" model.
* **New** `src/game/ai/tactics.ts` — `peek`, `strafe`, `suppress`, `nade`, `retreatAndPlate`,
  `flank`, `thirdParty` behaviours with cooldowns and stamina-ish budgets.
* **New** `src/game/ai/squads.ts` — roles (point/support/flank), revive urgency, ping sharing,
  phase-aware rotation, squad-level "we heard a fight" targeting.
* **Modified** `src/game/bots.ts` — `Bot.update` delegates to the new modules; public API, LOD,
  decimation and roster logic unchanged (no big-bang rewrite).
* **Modified** `src/game/game.ts` — AI hooks for smoke/nade/airstrike reactions, squad pings into HUD.
* **Modified** `src/components/Hud.tsx` — squad AI panel: role, status, ping history, always tagged
  as AI.
* **New tests** `ai-cover.test.ts`, `ai-perception.test.ts`, `ai-tactics.test.ts`, `squad.test.ts`;
  `bench.ts` gains AI assertions.

**Numbers.** Cover bake ≤ 1 600 points, query ≤ 8 µs. Peek 0.6–1.1 s, strafe 0.4–0.9 s, suppression
burst 1.2 s at 25–90 m, nade chance 0.18 after 3 s of being blocked, third-party radius 180 m,
retreat threshold HP < 45 % or armour broken, plates 2.2 s. AI tick target ≤ 150 µs for 60 bots
(current 100–125 µs) with decimation preserved.

**Budget.** +0.02 ms/bot worst case, ≤ +25 µs mean; memory +1.2 MB for the cover bake.

**Acceptance criteria.** ≥ 70 % of engagements resolve from a cover point (instrumented counter);
bots never shoot through smoke (property test); bots never nade themselves (blast-safe check);
cover bake is deterministic for a seed; bench shows ≤ 150 µs and zero per-tick allocation; AI
labelling still explicit in killfeed, death card and squad panel. Gates green.

**Risks.** Difficulty spike → per-difficulty multipliers on all tactic probabilities (easy bots
keep current behaviour). Cost → tactics run on the existing decimated cadence, not per frame.

**Dependencies.** 5C (smoke/nades), 5H (doors/interiors cost map), 5A (recoil for suppression feel).

---

### Phase 5J — Vehicles 2.0 & mobility: drift, boost, stages, passengers, three new classes

**Goal.** Vehicles become a real axis of play: fast, fragile, loud, and worth fighting over.

**Player-visible outcome.** Handbrake drift with tyre smoke; boost with exhaust flames and a
speed-linked FOV push; damage stages (smoke → fire → imminent detonation with a warning tone);
passengers lean out and fire their own weapons; horn and a radio with two procedural stations;
a chase camera that avoids clipping through geometry; and three new vehicles — armoured humvee
(mounted gun, slow, tanky), ATV (fast, no cover), coastal patrol boat (water only, wake, mounted
light gun).

**Files.**
* **Modified** `src/game/vehicles.ts` — drift model (lateral slip, handbrake), boost meter, damage
  stages with timers, seats (driver + 2 passengers), lean-out weapon mount, horn/radio, new kinds.
* **New** `src/game/vehicleCamera.ts` — chase camera with raycast pull-in, shake, look-ahead.
* **New** `src/game/boats.ts` — water-only physics on `WATER_Y`, wake ribbon, buoyancy bob.
* **Modified** `src/game/water.ts` — wake interaction (foam term reuse).
* **Modified** `src/game/audio.ts` — engine load/RPM model, tyre screech, boost whoosh, horn,
  radio (2 procedural stations), stage warning beeps, explosion tail.
* **Modified** `src/components/Hud.tsx` — speed/gear/boost, vehicle health stages, passenger list,
  mounted-gun ammo.
* **Modified** `src/game/world.ts` — spawn tables for 3 new classes, docks for boats.
* **New tests** `vehicles2.test.ts` (drift, boost, stages, seats), `boats.test.ts`, extended soak.

**Numbers.** Truck 17 m/s, buggy 24, humvee 15 (HP 420, gun 900 rpm), ATV 30 (HP 90), boat 19.
Boost: 1.6× for 3 s, 18 s regen. Drift: lateral grip 0.35 with handbrake, slip angle up to 28°.
Stages at 60 % / 30 % / 0 % HP: smoke / fire / detonation (0.9 s warning). Passengers: 2, lean
−25°, own weapon, reduced accuracy 15 %.

**Budget.** +1 500 triangles per new class, ≤ 20 draws each; wake 1 draw; ≤ +0.35 ms physics.

**Acceptance criteria.** Drift is stable at all speeds (no NaN at 0.016–0.05 s steps); boost meter
never negative; stage transitions fire once; passengers cannot fire while the vehicle is
destroyed; boat cannot drive on land and truck cannot drive on water; camera never enters geometry
over 500 sampled frames; every vehicle disposes. Gates green.

**Risks.** Physics instability → fixed-substep integration in `update` (2 × dt/2). New classes
diluting spawns → spawn table weights + tests.

**Dependencies.** 5B (landing/vehicle exit), 5G/5H (docks, POIs), 5K (engine audio).

---

### Phase 5K — Cinema-grade procedural audio & tension design

**Goal.** The mix should be the reason a clip of this game looks expensive.

**Player-visible outcome.** Bullets crack and whine past; gunfire inside a warehouse booms with a
long tail and outside it snaps; walking from gravel to wood to metal changes footsteps; armour
cracks, flesh thuds, headshots chime; supply crates hum when near; the gas mask muffles the world;
the top-3 heartbeat bed rises; victory/defeat stingers land; every UI action clicks softly.

**Files.**
* **Modified** `src/game/audio.ts` — 3 acoustic zones (open / interior / bunker) with procedural
  impulse responses and 0.35 s crossfades, occlusion filters, distance/air-absorption curves,
  `crack`, `whizBy`, `footstepMaterial`, `plateCrack`, `headshotChime`, `heartbeat bed`,
  `maskBreath` loop, `supplyHum` 3-D loop, UI click kit, master limiter metering, ducking bus.
* **New** `src/game/acoustics.ts` — `zoneAt(pos)` (interior volumes from world), `occlusion(a,b)`,
  `airAbsorb(distance)`, `reverbSendFor()` — pure and unit-tested.
* **Modified** `src/game/game.ts` — zone transitions on entering interiors, heartbeat wiring from
  alive-count/zone phase, stingers on match end.
* **Modified** `src/lib/accessibility.ts` — callout kinds for new cues (mask, heartbeat, stage).
* **New tests** `acoustics.test.ts`; extended `audio.test.ts` (double the cue coverage, loop
  lifecycle, limiter ceiling, zone crossfade).

**Numbers.** Zones: open RT60 1.1 s, interior 0.55 s, bunker 2.4 s. Occlusion: −6 dB/obstruction,
low-pass 2.2 kHz behind cover. Heartbeat: 60 → 104 BPM over the last 3 alive. Crack distance ≤ 4 m
from the bullet path. Cue budget: +34 synthesised cues, ≤ 4 new loops, zero audio files.

**Budget.** ≤ 1.5 ms audio-thread work, ≤ 4 extra convolvers (shared by zone), no new asset bytes.

**Acceptance criteria.** Zone crossfade is click-free (envelope test); every new cue has a
subtitle callout or is explicitly non-diegetic; loops stop and are cleared on every exit path
(soak asserts 0 live loops after dispose); limiter never clips (sample peak ≤ 1.0); heartbeat
intensity monotonic in alive-count. Gates green.

**Risks.** Fatigue → mask filter and heartbeat only in the last 2 phases. Node count → one shared
convolver per zone, reused.

**Dependencies.** 5C, 5F, 5H, 5J (all cue owners).

---

### Phase 5L — AAA UI/UX, progression & replayability

**Goal.** Give players a reason to come back tomorrow.

**Player-visible outcome.** Armory becomes a workbench: rotate/inspect any weapon, zoom attachment
slots, and fire it at a test dummy in a range with live damage readout. Career shows medals,
challenges, lifetime charts (placement, K/D over time, accuracy trend), calling cards, and perks
you unlock and equip. Lobby shows "next unlock", daily challenges and a squad ready-up flow with
copy-able room codes, invite state and a real ready countdown.

**Files.**
* **New** `src/lib/medals.ts` — 18 medals + 24 challenges (definitions, evaluation, rarity, XP).
* **New** `src/lib/perks.ts` — 12 tactical perks in 3 tiers (balanced, documented, deterministic).
* **New** `src/components/ArmoryRange.tsx` — test dummy + live damage readout (reuses `ViewModel`
  and `weaponStats`; no new renderer).
* **New** `src/components/CareerCharts.tsx` — SVG charts from career history (pure data in
  `progression.ts`).
* **New** `src/components/MedalToast.tsx`, `CallingCard.tsx`.
* **Modified** `src/components/Armory.tsx` — inspect, slot zoom, camo preview, range tab.
* **Modified** `src/components/CareerPanel.tsx` — medals, challenges, charts, calling card picker.
* **Modified** `src/components/OnlineLobby.tsx` — ready-up flow, invite/copy, countdown, roster.
* **Modified** `src/components/EndScreen.tsx` — medal strip, "best moment", next-unlock tease.
* **Modified** `src/components/SettingsModal.tsx` — reticle, audio zones, HUD density.
* **Modified** `src/lib/profile.ts`, `src/db/schema.ts` — persist medals/perks/calling card (with
  offline fallback).
* **Modified** `src/game/game.ts` — medal evaluation hooks, perk effects.
* **New tests** `medals.test.ts`, `perks.test.ts`, `career-charts.test.ts`, extended `settings-api.test.ts`.

**Numbers.** Medal XP 150–1 200. Challenges reset daily (seeded by date, deterministic). Perks:
Lightweight (+6 % speed), Quick Hands (−18 % reload), Cold Blooded (no UAV reveal), Tracker
(footprint markers), Scavenger (+ammo), Iron Lungs (+2 s breath), etc. — each with a documented
trade-off, no perk above 8 % on any axis.

**Budget.** UI-only; Armory range reuses the preview renderer (1 context, already owned);
charts are SVG; ≤ +40 KB JS.

**Acceptance criteria.** Medals award once per match and survive reload; challenges cannot be
double-claimed offline; perks apply and are visible in the stat readout; range damage matches the
ballistics table exactly; career charts render with 0..N matches; every new screen is keyboard
navigable and uses palette variables (colourblind). Gates green.

**Risks.** Scope creep in the Armory → range is a second tab of the existing preview, not a new
scene. Perk balance → single-axis caps + tests.

**Dependencies.** 5A (optic data), 5E (contracts/medals hooks), 5K (UI sounds).

---

### Phase 5M — Online 2.0 & netcode: prediction, reconciliation, reconnect, spectate

**Goal.** Make the ONLINE tab feel like a real multiplayer game, not a polling demo.

**Player-visible outcome.** Your own movement is instant (client prediction) and corrects smoothly;
peers interpolate with ≤ 100 ms buffer and no rubber-banding; hits register on moving targets;
reconnect returns you to the same match within 20 s; after death you spectate teammates (and the
room) with camera smoothing; the ready-up flow starts a synchronized countdown and seed.

**Files.**
* **New** `src/lib/prediction.ts` — command buffer, `reconcile(state, ack, replay)`, `interpolate()`
  — pure and property-tested with 1 000 synthetic command streams.
* **Modified** `src/game/multiplayer.ts` — input command upload (10 Hz), snapshot apply, ack
  handling, reconnect with backoff, spectator sync.
* **Modified** `src/app/api/multiplayer/route.ts` + `src/lib/mpServer.ts` — server tick, command
  store, snapshot builder, hit validation, room lifecycle, reconnect tokens, rate limits.
* **Modified** `src/lib/netcode.ts` — wire v2: `snapshot`, `commands`, `ack`, `seats`; parsers
  remain strict and backward-compatible (v1 rooms still parse).
* **Modified** `src/game/peers.ts` — snapshot interpolation buffer, extrapolation cap 120 ms,
  hit-flash and death animation from events.
* **New tests** `prediction.test.ts`, `netcode-v2.test.ts`, `mpServer-v2.test.ts`.

**Numbers.** Tick 20 Hz server, 10 Hz upload, 20 Hz snapshot, interpolation 100 ms, extrapolation
cap 120 ms, correction threshold 0.4 m (smooth) / 3 m (snap), reconnect window 20 s.

**Budget.** Serverless route work ≤ 3 ms per call at 8 players; client ≤ +0.3 ms/frame; payload
≤ 1.8 KB/snapshot.

**Acceptance criteria.** Reconcile converges under 5 % packet loss (simulated); no oscillation on
correction; v1 and v2 parsers both pass fuzz-shaped inputs; offline mode still starts a match with
bot backfill and explicit disclosure; reconnecting never duplicates a peer. Gates green.

**Risks.** Serverless state (in-memory rooms) → documented single-instance limitation preserved,
with a DB-backed option behind `DATABASE_URL` as a stretch. Complexity → prediction is pure and
tested before it is wired.

**Dependencies.** 5C/5E (events to sync), 5L (lobby flow).

---

### Phase 5N — Hardening, telemetry & ship: the green-board pass

**Goal.** Land the plane: measurable budgets, no leaks, complete docs, one-command verification.

**Player-visible outcome.** The `F1` performance HUD (shipped in 5A, §13.5) gains auto quality
stepping; quality drops one step if frame time exceeds 19 ms for 3 s and recovers with hysteresis;
the game never stutters on a mid-range laptop at medium.

**Files.**
* **Modified** `src/components/PerfOverlay.tsx` — already shipped in 5A; 5N adds the auto-quality
  read-out and the "budget exceeded" latch.
* **New** `scripts/gate.ts` + `package.json` script `gate` — runs `tsc`, `eslint`, `npm test`,
  `npm run test:soak`, `next build` and prints one table (no CI workflow).
* **Modified** `src/game/pipeline.ts` — auto quality stepper with hysteresis, budget asserts in dev.
* **Modified** `scripts/bench.ts` — new rows: recoil step, cover query, smoke LOS, prediction
  reconcile, audio cue synthesis.
* **Modified** docs — README, ARCHITECTURE (§15–§20), COMPLETION_TRACKER (§0.7+), INVENTORY,
  CREDITS (if any asset added).
* **New tests** `budget.test.ts` (head-less draw/geometry asserts), `gate.test.ts` (script exists,
  exits non-zero on failure).

**Acceptance criteria.** Full gate table green from a clean `rm -rf .next`; soak 5 lifecycles with
0 live loops, 0 renderer children, ≤ 2 scene objects after dispose, heap plateau; build ≤ 4.2 MB
raw JS; all assets 200 on the preview; docs list every new module, phase and number.

**Risk.** Auto-quality hiding regressions → it logs and the budget suite fails in dev.

**Dependencies.** all phases.

---

## 6. Dependency graph & waves

```
Wave I   5A ──┬─> 5B ──> 5C
              └──────────┘
Wave II        5C ─> 5D ─> 5E ─> 5F
Wave III            5G ─> 5H
Wave IV     5C ─> 5I ;  5B/5G/5H ─> 5J
Wave V      5C/5F/5H/5J ─> 5K ;  5A/5E ─> 5L ;  5C/5E/5L ─> 5M ;  all ─> 5N
```

| Phase | Hard deps | Soft deps |
|---|---|---|
| 5A | — | — |
| 5B | — | 5A (viewmodel pose hooks) |
| 5C | 5A | 5B |
| 5D | 5B | 5H (map shell) |
| 5E | 5C | 5D, 5H |
| 5F | 5B, 5E | 5K |
| 5G | — | 5H, 5K |
| 5H | 5C, 5G | 5K |
| 5I | 5C, 5H | 5A |
| 5J | 5B, 5G | 5K |
| 5K | 5C, 5F, 5H, 5J | — |
| 5L | 5A, 5E | 5K |
| 5M | 5C, 5E, 5L | — |
| 5N | all | — |

Parallel-safe pairs if you want speed: (5B ∥ 5G), (5D ∥ 5I), (5J ∥ 5L). Everything else is serial by
dependency, not by taste.

---

## 7. Verification matrix

### 7.1 Global gates (every phase, no exceptions)

| Gate | Command | Bar |
|---|---|---|
| Types | `npx tsc --noEmit` | 0 errors |
| Lint | `npx eslint .` | 0 errors, 0 warnings |
| Logic | `npm test` | all checks pass (grows 272 → ≈ 430) |
| Soak | `npm run test:soak` | 5 lifecycles, 0 leaks, 0 NaN (grows 10 920 → ≈ 14 000 checks) |
| Build | `npx next build` (`DATABASE_URL` unset) | exit 0, ≤ 7 routes + any new API |
| Preview | `next dev -H 0.0.0.0 -p 3000` | `/` 200, all `/assets/**` 200, 0 404s |
| Docs | manual | phase section + module rows + numbers recorded |

### 7.2 New suites per phase (expected counts)

| Phase | Suites | Checks |
|---|---|---|
| 5A | `feel`, `optics` (+3 extended) | +26 |
| 5B | `locomotion` | +14 |
| 5C | `grenades`, `smoke-los`, `feedback`, `project` | +30 |
| 5D | `insertion` | +10 |
| 5E | `economy`, `stations`, `contracts2` | +26 |
| 5F | `zone-final`, `gasmask` | +16 |
| 5G | `landmarks`, `ambient` | +18 |
| 5H | `interiors`, `wetness`, `pings` | +22 |
| 5I | `ai-cover`, `ai-perception`, `ai-tactics`, `squad` | +34 |
| 5J | `vehicles2`, `boats` | +20 |
| 5K | `acoustics` (+audio extended) | +20 |
| 5L | `medals`, `perks`, `career-charts` | +24 |
| 5M | `prediction`, `netcode-v2`, `mpServer-v2` | +28 |
| 5N | `budget`, `gate` | +10 |

### 7.3 Regression guardrails introduced by the plan

* `perf.ts` budget asserts: draw calls, triangle count, instance count, per-system CPU time —
  head-less where possible, dev-only in browser.
* `contracts.test.ts` forward-compatibility for `HudState` / `UIEvent`.
* `bench.ts` rows for AI tick, cover query, smoke LOS, prediction reconcile — any regression
  > 25 % fails the review checklist.
* Soak "systems exercised" manifest: every phase must prove its system ran in the soak.
* Determinism suite: fixed seed → identical recoil, zone, AI decision log hashes.

---

## 8. Performance budget book

Baseline today (measured): 60-bot AI 100–125 µs/tick, decimated 17–31 µs; per-frame AI allocation
≈ 0 KiB; assets 9.43 MB; largest production chunk 1 016 KB; 272 checks; 2 scene objects after
dispose. No GPU exists in this sandbox, so **draw-call and frame-time budgets are targets enforced
by the probe and by geometry accounting in tests**, and confirmed by eye on the live preview.

| Resource | Today (est.) | After 5N (target) | Hard cap |
|---|---|---|---|
| Draw calls, high quality, combat | ~900 | ≤ 900 | 1 100 |
| Draw calls, medium | ~600 | ≤ 550 | 700 |
| Triangles, high | ~1.6 M | ≤ 2.2 M | 2.8 M |
| GPU frame (1080p mid-range) | unknown | ≤ 11.0 ms | 13.5 ms |
| CPU frame (engine only) | ~4.5 ms | ≤ 6.0 ms | 7.0 ms |
| AI tick, 60 bots | 100–125 µs | ≤ 150 µs | 190 µs |
| JS heap | ~50–75 MB | ≤ 220 MB | 260 MB |
| Assets on disk | 9.43 MB | ≤ 16 MB | 20 MB |
| Prod JS, raw | 3.07 MB | ≤ 4.2 MB | 4.8 MB |
| Audio nodes (peak) | ~90 | ≤ 140 | 180 |

Per-phase increments are stated in each phase section; the sum fits the cap because every phase
runs its own accounting test (merged geometry counts, pool sizes, instance counts).

---

## 9. Risk register

| Risk | Likelihood | Impact | Mitigation | Rollback |
|---|---|---|---|---|
| Scope overwhelms delivery | High | High | 14 independently shippable phases; each is one to three sittings; waves can stop anywhere | Every phase lands as its own commit series; revert one phase without touching others |
| Frame budget creeps past 60 FPS | Medium | High | `perf.ts` asserts + per-phase draw/tri accounting + auto-scaler in 5N | Quality stepper, LOD, and phase-local "reduce" switches |
| Camera shake / mask audio nausea | Medium | High | Shake scale, reduce-motion flag, mask filter only in gas, heartbeat only top-3 | Settings toggles are non-destructive |
| Determinism lost (seeded RNG bypassed) | Medium | Medium | `testDeterminism` in every sim-touching suite; lint rule via review | Seed pass-through is centralised in `feel.ts`/`locomotion.ts` |
| Head-less coverage gap (World is browser-only) | Medium | Medium | Builders take structural interfaces; landmark/interior builders unit-tested standalone; preview is the visual gate | Documented, as today |
| Netcode complexity (5M) | Medium | Medium | Prediction is pure and tested first; serverless limits documented; v1 parsers stay | Ship 5A–5L without 5M; ONLINE keeps current polling |
| Audio node leaks | Low | Medium | Soak asserts 0 live loops/nodes; `dispose()` per phase | Per-phase teardown tests |
| Two engines of truth (HUD struct growth) | Medium | Low | Additive optional fields + contract test | Trivial to fix per phase |
| Asset licensing | Low | High | No downloaded binaries required by any phase; if added, CC0 + `CREDITS.md` row + git-blob mirror only | Procedural fallback always implemented |

---

## 10. Effort & sequencing

Estimates are for focused execution with the current toolchain (each includes its own tests, docs
and gate run).

| Phase | Effort | Cumulative | Ship value (felt quality) |
|---|---|---|---|
| 5A | 1.5× | 1.5 | ★★★★★ |
| 5B | 1.0× | 2.5 | ★★★★★ |
| 5C | 1.5× | 4.0 | ★★★★★ |
| 5D | 1.0× | 5.0 | ★★★★ |
| 5E | 1.5× | 6.5 | ★★★★ |
| 5F | 1.0× | 7.5 | ★★★★ |
| 5G | 1.5× | 9.0 | ★★★★★ |
| 5H | 1.5× | 10.5 | ★★★★ |
| 5I | 2.0× | 12.5 | ★★★★★ |
| 5J | 1.5× | 14.0 | ★★★ |
| 5K | 1.5× | 15.5 | ★★★★ |
| 5L | 1.5× | 17.0 | ★★★★ |
| 5M | 2.0× | 19.0 | ★★★ |
| 5N | 1.0× | 20.0 | ★★★ (ship confidence) |

(1.0× ≈ one focused working session of implementation + tests + docs + gates.)

---

## 11. Definition of done

**Per phase**
1. All five gates green, run in order, results recorded in `COMPLETION_TRACKER.md`.
2. New module(s) documented in `docs/ARCHITECTURE.md` and listed in `PROJECT_INVENTORY.md`.
3. New tests named, counted, and proving the phase's *acceptance criteria* (not just "it runs").
4. Soak exercises the new system and proves zero leaks/NaN.
5. Budget accounting in the phase (draw calls, memory, CPU) inside its stated cap.
6. No `any`, no suppressions, no console noise, no dead code, full disposal.
7. Preview left running on `0.0.0.0:3000` for visual review.

**Global (after 5N)**
* 14 phases shipped, ≥ 430 checks / ≥ 42 suites, soak ≥ 14 000 checks, 5 lifecycles clean.
* The three reportable tables (lighting, budgets, phase verification) all filled with measured
  numbers, not adjectives.
* `npm run gate` reproduces the whole board in one command.

---

## 12. What this plan deliberately does not do

* **No rewrite of the live engine or the HUD.** Every phase adds modules and hooks.
* **No v2 adoption.** `src/engine/**` stays quarantined, unimported, excluded from tsconfig/eslint.
* **No runtime AI/LLM.** All "smart" behaviour is deterministic heuristics with seeded randomness.
* **No pretending bots are humans.** Labels stay everywhere; 5I adds squad *AI* transparency.
* **No hotlinked or unlicensed assets.** Procedural geometry/audio/canvas first; any binary must be
  CC0/MIT, self-hosted, credited.
* **No CI workflow.** Verification is local via the gate script (owner decision).
* **No server-authoritative rewrite in waves I–IV.** 5M improves prediction and validation inside
  the existing HTTP-polling model; a true dedicated-server tick is explicitly out of scope and
  documented as such.
* **No reordering of `INVENTORY` / `WEAPONS` ids, no `Barracks.tsx` resurrection, no
  `allowedDevOrigins` changes.**

---

## 13. Approval checklist

Please confirm any of the following, and I will start execution with the approved subset only.

1. **Wave I (5A + 5B + 5C) first?** — recommended; highest feel-per-effort and the foundation the
   rest lean on.
2. **Or a different subset/order** (e.g. "5A only", "5A + 5D for the spectacle", "all of Wave I+II").
3. **Any pillar to deprioritise** — my suggested cuts if you need to trim: 5M (online 2.0) first,
   then 5J (new vehicle classes), then 5L charts.
4. **Any pillar to *expand*** — e.g. more POIs (two extra named locations), a 4-person squad with
   shared money, or a ranked/ELO ladder in 5L/5M.
5. **Art-direction confirmations** that change numbers rather than architecture: camera shake
   intensity, mask-audio strength, how loud the final-circle heartbeat gets, whether the insertion
   cinematic auto-skips after the third match.

**Status: approved 2026-12-17.** The answers are locked below and are normative where they
disagree with anything earlier in this document.

### 13.1 Locked decisions

| # | Question | Decision |
|---|---|---|
| 1 | Wave I first? | **Yes.** Execute `5A → 5B → 5C` end-to-end, then stop for playtest. |
| 2 | Subset / order | Wave I only. Waves II–V stay in the plan and wait for the playtest. |
| 3 | Deprioritise | **5M (Online 2.0) deferred** until after 5K/5L. Everything else proceeds. |
| 4 | Expand | No expansion yet — Wave V scope is reviewed after the playtest. |
| 5 | Art direction | See §13.2. |

### 13.2 Art-direction answers (normative)

* **Camera shake is punchy and crisp at 100 %** — the default. Clamped so a 24-step LMG burst
  cannot spin the frame; exposed as a **0–150 % slider**; `prefers-reduced-motion` caps it at
  **35 %** whatever the slider says.
* **Mask audio and the final-circle heartbeat are strong**, but only where they mean something:
  while the gas mask is on, and while the player is in the **last three alive**. Outside those
  windows the cues are absent, not merely quiet.
* **The C-130 insertion cinematic is skippable with one key** and never blocks the jump. An
  explicit **Settings → auto-skip** toggle ships **default OFF** (opt-in, not forced).
* **Reticle and recoil are separate sliders** (size 60–140 %, recoil 50–150 %), because the two
  complaints blind players actually report are "the dot is too small" and "the gun kicks too much".

### 13.3 Keybind corrections (normative)

* **`I` is inventory and stays inventory.** Weapon inspect is **`Y`**.
* **Hold breath is `ShiftLeft`**, active **only while aiming down sights**; tactical sprint and
  slide keep separate binds and `findConflicts()` must report **zero** entries for the shipped
  defaults. The two actions are declared as a shared-bind group so the settings modal does not
  warn about a pair the game ships that way.

### 13.4 Cadence and checkpoints

* The whole of Wave I is executed **continuously**, with no review stop between 5A, 5B and 5C.
* **Strictly ordered phases, no interleaving.** Between every phase boundary the full gate runs —
  `npx tsc --noEmit`, `npx eslint .`, `npm test`, `npm run test:soak`, `npx next build` — and only
  at 100 % green does the finished phase get its own clean commit.
* The build stops **after 5C** for the playtest.

### 13.5 Budget and overlay changes (normative, supersedes §8)

* **High ≤ 900 draw calls / ≤ 2.2 M triangles; Medium ≤ 550 draw calls.** The tightened numbers
  replace the §8 "after 5N" row: Wave I already spends them, so the ceiling cannot be deferred.
* The **`F1` performance overlay ships in 5A**, not 5N. It is the only way to see the budget while
  the feel work is being tuned, and 5N inherits it instead of introducing it.

### 13.6 Wave I as built (record)

Wave I is complete: **5A `c796604`**, **5B `c527513`**, **5C** (the commit that added this section). Each phase ran the full
gate (§13.4) to 100 % before its commit. Final numbers: `tsc` 0 · `eslint` 0/0 · **392/392 checks,
36 suites** · soak **10,920/10,920** over 5 lifecycles · `next build` exit 0.

**What the phases added, in the order a player meets it**

| Phase | Player-visible |
|---|---|
| 5A | Patterned recoil with permanent climb, camera punch and tilt, sprint-to-fire delay, breath hold, weapon inspect, per-optic reticles with scope vignette, `F1` frame-budget overlay |
| 5B | Tactical sprint with a stamina budget, slide and slide-cancel into ADS, mantle over 0.58–1.35 m ledges, landing weight with camera dip and dust, footstep cadence from speed |
| 5C | Hold `G` to cook a frag (ring + accelerating clicks, detonates in hand past 2.5 s), 3-second predicted arc with landing ring, smoke/flash/incendiary, smoke that hides players from AI and from each other, plate shatter with stagger, damage numbers, headshot chime, double/triple/quad/multi banners, directional near-miss cracks |

**As-built deviations from the phase specs** (all deliberate; the code carries the reasoning):

* **Grenades are driven by the match layer, not the player.** Cooking needs the fuse, the arc solve
  and the effects in one place, so `Player.update` no longer owns the throw; `Game.updateThrowables`
  does, and the `throwGrenade` player hook is a no-op kept for interface compatibility.
* **One smoke field, three consumers.** `SmokeField` is queried by AI acquisition (`losClear`),
  by the HUD (`smokeAtAim` → `obscuration`) and by blast LOS. A cloud blocks when the ray crosses
  **55 % of its diameter**, *or* when either endpoint stands inside a live volume — the second rule
  closes the hole where two players in the same cloud could see each other perfectly.
* **Smoke radius is 5.2 m, not 9 m.** Nine metres of radius is an 18 m cloud: it swallowed whole
  POIs, read as fog rather than a smoke screen, and made the 6-volume pool useless. 5.2 m matches
  the frag's 9 m *diameter* and the visual puff that carries it.
* **Flash saturates in the near field.** Blindness is full inside a quarter of the radius and falls
  off linearly to the rim; without the near field a flash at 2 m was *weaker* than one at 5 m, which
  players read as a bug. The white-out is a CSS-variable peak, so `prefers-reduced-motion` dims it to
  45 % without JavaScript (a full-brightness white frame is a photosensitivity hazard).
* **Plate breaks stagger.** A broken plate sets `bot.flinch = 0.35 s`, during which the bot tracks
  but cannot fire. Shard count is fixed at 8 regardless of the quality multiplier: it is a read-out,
  so it must not change shape with the graphics setting.
* **A blinded bot is genuinely out of the fight.** `think()` returns early while `blinded > 0` and
  the FSM gains a `blind` state. Without that early return the next think tick re-acquired the
  target and the flashbang did nothing.
* **A kill chain is a window, not a counter.** 4.5 s (`feedback.ts`), reset on death along with the
  cook state. Two kills outside the window are two kills.
* **Feedback motion is CSS, expiry is React.** Damage numbers and banners animate with keyframes;
  `GameApp` prunes the arrays on one 250 ms timer. No component reads a clock during render
  (the lint rule that enforces it is `react-hooks/purity`), and the DOM node ceiling stays at 24.
* **New keybind `V` cycles the throwable.** `B` was already `fireMode`.

**Deferred to later waves, as planned:** bots throwing grenades of their own and full smoke-aware
tactical behaviour (5I); barrel chains and world reaction (5G); the audio mix that scores the new
cues (5K). The playtest after 5C is the gate for all of Wave II–V.

### 13.7 Wave II as built (record)

Wave II is complete: **5D `5187b89`**, **5E `44a4f0d`**, **5F `5b0a2a6`**. Each phase ran the full gate
(§13.4) to 100 % before its own commit. Final numbers: `tsc` 0 · `eslint` 0/0 · **478/478 checks,
42 suites** · soak **242,684/242,684** over 5 lifecycles, every Wave I and Wave II system counted in
the soak's "systems exercised" manifest · `next build` exit 0 · PostgreSQL (PGlite) settings
round-trip **35/35** (`npm run db:roundtrip`).

**What the phases added, in the order a player meets it**

| Phase | Player-visible |
|---|---|
| 5D | A C-130 insertion over the island: real flight line (every POI within 900 m of the axis), cabin → ramp → wing camera cuts, live ALT/SPD/HDG strip, jump-window bar and horn, drop-point click on both maps with distance/ETA, wind rush, speed-linked FOV warp, landing handoff into 5B's landing weight, one-key skip (`autoSkipInsertion` off by default) |
| 5E | Cash ledger with animated HUD delta; six fixed + two late buy stations with map markers and a terminal selling all eight items (plates, mask, self-revive, munitions, UAV 20 s/3 pulses/90 m, precision airstrike 8 s warning + six bombs, loadout drop from the active Armory kit, squadmate buyback); six contract types with stages and a live threat meter; loud supply drops with a flyover and a tall red smoke pillar |
| 5F | Six-phase zone with drifting late circles (current + next drawn on the minimap and tactical map), a gas-wall shader, a 100-durability gas mask that equips itself in gas and muffles the world, a 12 s interruptible self-revive channel, and the final-circle bed: heartbeat from three alive, footstep ducking, red-shifted gas grade, prominent `X LEFT` |

**As-built deviations from the phase specs** (all deliberate; the code carries the reasoning):

* **The zone clock is 5:45, not ~19 minutes.** The six phases keep the plan's *per-phase* numbers exactly
  (60/40, 45/30, 35/25, 28/20, 20/16, 14/12 = 345 s). The "~19 min" line in §5F counted a whole match
  including warm-up, looting and the endgame shoot-out; the circle clock itself is what the phase table
  defines, so §5F's parenthetical is superseded by this record.
* **Drift is banded *and* clamped.** Late circles roll 30–120 m, but the offset is also clamped to the room
  inside the parent circle (`radius_parent − radius_child`). Without the clamp the last circles — 79 m and
  then a point — would have to poke outside the circle they replace, which gases players the map calls safe.
  The seed still decides the distance and direction, so a replay is identical.
* **`wallMat` changed type.** The flat additive `MeshBasicMaterial` cylinder is now a `ShaderMaterial`
  (vertical bands + flowing sheets + phase-driven density), so `Zone.wallMat` is no longer a basic material.
  `zone.test.ts` was rebased on the six-phase ladder and on the shader contract.
* **The mask runs dry permanently.** At 0 durability the filter comes off and `owned` goes false: the mask is
  spent, not repaired, and a replacement must be bought or found. Durability only drains while *filtering*
  (phase 5+ and inside the gas), so an early-circle mask is not silently taxed.
* **Self-revive completion uses a 1e-6 tolerance.** 60 frames of 1/60 s sum to 11.999999999999973, and the
  difference between that and 12 s is "the channel finished" versus "press F again". Interruption adds a
  flat 1.6 s to the *next* attempt (it does not stack) and does not consume the kit.
* **Airstrike cover is the world's own ground query.** A target under ≥ 2.6 m of overhead geometry takes
  nothing; the check reuses `World.groundHeight` from 4.2 m up, the same geometry bullets collide with. Six
  bombs land 10 m apart along the aim axis over ~4.5 s after the 8 s warning, 140 damage at the centre.
* **UAV is a map reveal, not a world-space radar.** Three pulses over 20 s reveal hostiles inside 90 m on
  both maps (and as a real-time ring on the minimap while a pulse is live). §5H's pings extend the same layer.
* **MOST WANTED marks the player at match start.** The plan's "become the target" trigger belongs to the
  objective layer in 5H; for now the contract arms at the drop, runs a 120 s timer that freezes (never resets)
  when the player is not the mark, and raises the bots' acquisition weight while it is live.
* **Loadout drop is a crate, not a bag.** It lands 18 m ahead as a supply crate (70 m fall) carrying the
  player's own Armory kit; opening it re-equips that kit and adds two plates.
* **Heartbeat is a cadence, not a loop.** `audio.heartbeat(intensity)` is scheduled from the engine at a
  cadence that tightens with the shrinking lobby (1.05 s → 0.63 s), so it stops the moment the match is not
  tense — no loop to leak, and no ear fatigue.
* **`Player` exposes accessors, not new public fields.** `hasMask`/`maskDurability`/`selfRevives` are getters
  over `MaskState`/`SelfReviveState`, so the mask can apply its movement and sway costs inside `update`
  without the engine holding a second copy of the truth.
* **A second devDependency ships with this wave.** `@electric-sql/pglite` (plus `npm run db:roundtrip`) exists
  only to prove settings persistence against real PostgreSQL; the app still runs with no database.

**Deferred to later waves, as planned:** world-space objective pings and contract HUD extensions (5H),
armoury/career UI (5L), and the full cue-scoring mix (5K). The playtest after 5F is the gate for Wave III.

### 13.8 Wave III as built (record)

Wave III is complete: **5G.0 `3bba8d6`**, **5G `ce4da26`**, **5H `79a03d1`**. Every phase ran the full gate
(§13.4) to 100 % before its own commit. Final numbers: `tsc` 0 · `eslint` 0/0 · **522/522 checks,
47 suites** · soak **276,395/276,395** over 5 lifecycles with a 35-entry "systems exercised" manifest ·
PostgreSQL (PGlite) settings round-trip **52/52** · `env -u DATABASE_URL npx next build` exit 0.

#### 13.8.1 The brightness regression, root-caused (5G.0)

The Wave II whiteout was **not** a tone-mapping, colour-space or pass-order bug — those three paths were
checked and are correct. It was two additive light sources that had each been calibrated against nothing:

1. **The gas wall.** Seven translucent rings, each `AdditiveBlending` into a HalfFloat target *before*
   ACES. Per-layer contribution had risen **4.85× (green) / 6.89× (red)** against the original grade, so a
   ring near `(0.99, 0.14, 0.07)` per layer × 2 overlapping rings pushed the framebuffer well past white
   before tone mapping could roll it off. Fix: `NormalBlending`, alpha 0.10–0.26 clamped at 0.34, six
   rings grading `0x2f6f86 → 0x7c4034`, max luma 0.42 — a *fog* you can see through, not a wall of light.
2. **The cloud deck.** `cloud * 1.5 + 0.15` produced alpha **0.525 clear / 1.000 rain & fog** on two
   2600 m pure-white `MeshBasicMaterial` planes the 240 m camera sits *inside*. Fix: alpha ≤ 0.22, zero
   within 34 m of the camera and below the 58 m ground cutoff, texture alpha ≤ 0.85.

Calibrated numbers now fixed by `lighting.test.ts`: exposure clear 0.82 / rain 0.78 / dusk 0.86 / fog 0.82
(clamped to [0.45, 1.15]); sun/hemi/env/bg 1.95/0.28/0.34/0.46 clear, 0.58/0.28/0.26/0.40 rain,
1.3/0.22/0.26/0.44 dusk, 0.62/0.36/0.30/0.46 fog; bloom threshold 1.35 / radius 0.62 / strength 0.20
(band 0.14–0.22); vignette 0.24 (0.30 while aiming); composer plan low `[]`, medium
`["render","vignette","output"]`, high `["render","bloom","vignette","output"]`. The Brightness slider was
added because the calibration is per-machine: 0.70–1.20, step 0.01, default 1.00, tier-blind.

#### 13.8.2 What the phases added

| Phase | Player-visible |
|---|---|
| 5G.0 | The whiteout is gone: readable colour in every weather, a Brightness slider that persists, and a `lighting` suite that pins the whole grade |
| 5G | Ten nameable silhouettes from 500 m (twin towers + beacon, gantry cranes, parade ground/radar/wind flag, bunker blast door + steam + emergency lamps, water tower, control tower + rotating beacon + runway lights + windsock, fire lookout + drifting leaves, cable-car pylons + a crawling car, a rotating dish whose shadow sweeps the ground, a sweeping lighthouse beam + keeper's cottage), plus a pooled living world: drifting clouds, bird boids, dust devils, horizon tracers, and rain lightning |
| 5H | Fightable interiors (hinged doors that open/close/kick, three-stage breakable glass with pooled shards, ladders into 5B's movement, humming loot chests, three-hop barrel chains), rain wetness (darkening + polish + slope puddles + ripples, clamped away from specular blowout), and an information layer (topographic contours, building footprints, 19 named sub-areas, a four-intent ping wheel with pooled world markers, distance read-out, occlusion fade and solo-safe sync) |

#### 13.8.3 As-built deviations (all deliberate; the code carries the reasoning)

* **The ping wheel binds `X`, not `Q`/`Alt`.** `Q` and `E` are hard-coded for spectating and `Alt` is a
  browser key; `X` is unused and `findConflicts(DEFAULT_KEYBINDS)` is asserted empty in `pings.test.ts`.
  The wheel opens on `X`, picks with `1`–`4` or a click, and closes with `Escape`, `X` or a pick.
* **The door clearance angle is 1.2 rad, not 0.62.** The plan asked for a 0.72 m walkway past the block
  angle; at 1.15 m leaf width that is only true past `acos(1 − 0.72/1.15) = 1.19`. The collider toggle and
  the walkway now share one number, and `doorGap` saturates at the frame width past 90°.
* **Water polishes, never roughens.** A first implementation floored roughness at 0.22 for *every* surface,
  which would have made glass and sand rougher when wet. `wetSurface` now returns the dry value untouched
  below the floor and only pulls roughness *down* above it, so the new pass cannot re-create 5G.0.
* **Wetness is damped, not switched.** 3.5 s time constant both ways: 12 s of rain reaches > 0.9, 12 s of
  clear drops below 0.1. A test that expected full soak in 5 s was wrong, not the model.
* **Sub-areas overlap and the smallest wins.** 19 named areas cover all 10 POIs (five more than the plan's
  15, added so every POI resolves to a name); overlapping centres resolve to the most specific name, and
  the suite asserts every area sits on named ground rather than naming itself.
* **The ambient director is three draws, not "a pass per effect".** Clouds, birds, dust and tracers share
  one instanced draw each; landmark animation is distance-gated (320–520 m) and lightning is clamped at
  +2.4 sun so it can never stick bright.
* **`climb` is not a new `MoveMode`.** Ladders translate the player up and hand back to 5B's existing
  movement on exit (1.05 m past the top rail), which keeps `locomotion.ts` free of a state the physics
  cannot test head-lessly.
* **Barrel chains are capped at three hops by construction**, nearest-first, 0.18 s apart, damage
  `110 · 0.55^hop`, radius `7.5 · 0.8^hop` — a district cannot chain-reaction itself.
* **The soak's 35-counter manifest now includes the interiors, wetness, ping and cartography counts**, so
  the wave cannot silently stop being exercised.

**Deferred to later waves, as planned:** bots using door/glass/cover knowledge (5I), door/glass/chest cue
scoring (5K), the ping wheel's controller bindings and squad voice cues (5K/5M), and armoury/career UI
(5L). The playtest after 5H is the gate for Wave IV.

### 13.9 Wave IV as built (record)

Wave IV is complete: **5I `7d6741e`**, **5J `c8b824e`**. Each phase ran the full gate (§13.4) to 100 %
before its own commit.

| Phase | `tsc` | `eslint` | tests | soak | bench | build |
|---|---|---|---|---|---|---|
| 5I | 0 | 0/0 | **544 checks, 51 suites** | **310 530/310 530**, 5 lifecycles, 48 counters, 0 leaks, 0 NaN | AI tick 101.2 µs no-LOD / 79.0 µs LOD-middle / 78.5 µs LOD-corner (limit 150), cover query 1.6 µs (limit 8) | exit 0, 7 routes |
| 5J | 0 | 0/0 | **574 checks, 53 suites** (vehicles2 19, boats 19) | **311 227/311 227**, 5 lifecycles, 75 counters, 0 leaks, 0 NaN | 5J frame add 26.1–35.6 µs (limit 350): four hulls 18.3–46.9 µs, chase rig 1.3–5.3 µs, four boats 6.3–16.1 µs | exit 0, 7 routes |

`npm run db:roundtrip` stayed at **52/52** at both boundaries, and `npm run bench` now fails the run on a
breach, so "the tick got slower" is a red gate rather than a footnote.

#### 13.9.1 What the phases added

| Phase | Player-visible |
|---|---|
| 5I | Bots that use the map: baked cover (1 600 points, `COVER`), smoke-aware line of sight, flash blindness, 180 m gunshot hearing, a memory that hunts a last-known position for 3.5 s and gives up at 6 s, suppression that widens their spread and pins them, peek / strafe / suppress / grenade / retreat-and-plate / flank / third-party behind per-difficulty cooldowns, squads with point / support / flank roles that rotate by match phase and call each other out (`isAi: true`, always), and a SQUAD · AI board on the HUD |
| 5J | Four hulls that feel like machines (truck, buggy, humvee, ATV) with seats, handbrake drift, nitro, damage stages, a fuse and one explosion per wreck; a 900 rpm turret on the humvee and a 420 rpm pintle on the boat; four patrol boats with buoyancy that is never still, a wake ribbon and a shoreline that stops you; a collided chase camera with speed/boost FOV; per-kind engine voices, horn, skid, detonation warning and two generated radio stations; a hull dashboard on the HUD with a detonation countdown; boats on the minimap |

#### 13.9.2 5I as built — deviations that matter

* **Cover is baked from colliders, not authored.** `CoverField.bake` samples up to `COVER.maxPoints`
  (1 600) points at 2.6 m spacing along every face that is at least 1.15 m tall and between 1.6 m and 70 m
  wide, merges duplicates inside 0.9 m and indexes them in a `SpatialHash` with 12 m cells. A 5H door is a
  *cost*, not a wall: 4.5 m of detour shut, 0 m past the 1.2 rad clearance angle the door itself uses.
* **Perception, not omniscience.** `PERCEPTION` is the single source of truth: 3.5 s memory, 6 s give-up,
  0.22 suppression per near miss decaying at 0.45/s, pinned at 0.55, spread ×2.1 at full suppression,
  180 m gunshot audibility (60 m suppressed), 26 m footsteps, 12 m close awareness. A heavy mounted gun is
  louder and carries 240 m — that constant is what 5J added to the same table.
* **Grenades are blast-safe by construction.** `nadeSafe` refuses a throw whose landing point is inside the
  bot's own blast radius (7.5 m plus a 2.5 m margin) or inside a squadmate's, so the AI cannot suicide for
  a kill it cannot see.
* **The AI does not run at full rate.** Animation LOD gives 90 m full rate, 20 Hz beyond it and nothing past
  the visibility cut, and the ground probe runs at 30 Hz. That is the whole reason the 60-bot tick is
  *faster* than the pre-5I baseline despite doing far more work.
* **Callouts are labelled at the source.** `SquadCallout.isAi` is set where the callout is authored, not
  where it is drawn, so no HUD path can ever present an AI line as a human one.
* **`game.ts` learned to step 5H.** The ping wheel shipped in 5H without a per-frame stepper; it now ages
  and expires, and rain wetness is stepped per frame in the same place.

#### 13.9.3 5J as built — deviations that matter

* **`speed` is engine output, `slip` is the lateral component.** The first implementation re-assigned
  `this.speed` from the tyre-filtered forward component every substep. That silently zeroed throttle (hulls
  crawled at ~2.8 m/s) and deleted the drift, because a drift *is* the gap between heading and velocity.
  Both `vehicles.ts` and `boats.ts` now keep the two separate.
* **Nitro overspeeds the limiter instead of being clamped away.** `Math.min(speed + accel·h, maxSpeed)`
  made boost invisible; a boosted hull now charges past `maxSpeed` and bleeds back through a damped
  term (measured: ATV peaks at 39.0 m/s against a 30 m/s limiter).
* **Drift is measured as a slip angle, not a speed.** Grip-only yaw produces ~7.9 m/s of lateral slip;
  handbrake drift produces 8.3 m/s at 24–28°, so the suite asserts *angle* (> grip + 4°, ≥ 24°) rather
  than a number that both cases pass.
* **An empty hull cannot drive.** `Vehicle.update` ignores input unless `enter()` was called, which is what
  makes a wreck refuse a driver — and what broke the legacy wheel-spin test until it seated a driver.
* **A `Boat` is not a `Vehicle` with a different mesh.** `boats.ts` also owns the buoyancy
  (never still: swell + squat + turn-driven roll), the shoreline (a wall at the draft line, with impact
  damage), and its own `WakeTrail`. `VehicleLikeWorld` keeps the two modules from importing each other.
* **The chase camera returns its FOV; it does not write it.** `ChaseCamera.update` hands back
  `baseFov + clamp(speed/20, 0, 1.4)·3 + (boosting ? 9 : 0)` so the caller owns the lens (the ADS path
  already does). The boom is damped 18× in and 4.5× out, never nearer than 2.2 m, and the shake is seeded
  — a replay matches frame for frame.
* **Radio is generated, not streamed.** Two stations (96 BPM A-minor, 138 BPM E-minor) are synthesised into
  an 8 s buffer, cached per sample rate, and played through a bandpass (1 100 / 1 500 Hz) on the music bus,
  so `activeLoopCount` stays honest and the soak can prove no loop survives a match.
* **The HUD derives one hull, not two.** `emitHud` picks `drivenVehicle ?? drivenBoat` once and reports
  `hullLabel` / `hullSeat` / `hullStage` from it; `hullStageOf` (0 intact, 1 ≤ 60 %, 2 ≤ 30 %, 3 dead) is
  exported so the suite can pin the thresholds without building a `Game`.
* **Boat docks are four, and all four are in deep water.** `BoatManager.spawnAll` refuses a dock shallower
  than the draft and returns the count; the soak asserts that count is 0 every cycle.

**Deferred to later waves, as planned:** the AI's use of vehicle-mounted guns and drivers as targets (5K
scoring), career/armoury UI for the new hulls (5L), radio station ownership and squad voice (5K/5M), and
controller bindings for the driving keys (5K). The playtest after 5J is the gate for Wave V.

### 13.10 Wave V-Core as built (record): 5K, 5L, 5N — and 5M deferred

Wave V-Core is complete: **5K `f57b3f0`**, **5L `2219eba`**, **5N** (the commit that adds this
section). Each phase ran the full gate (§13.4) to 100 % green before its own commit, and the wave
ends with `npm run gate` — the seven-step board that replaces a CI workflow in this repository.

| Phase | `tsc` | `eslint` | tests | soak | bench | db | build |
|---|---|---|---|---|---|---|---|
| 5K | 0 | 0/0 | **599 checks, 54 suites** | **311 504**, 5 lifecycles, 81 counters | PASS | — | exit 0, 7 routes |
| 5L | 0 | 0/0 | **624 checks, 55 suites** (`career` 24) | **312 470**, 5 lifecycles, **89 counters** | PASS | **77/77** | exit 0, 7 routes |
| 5N | 0 | 0/0 | **635 checks, 57 suites** (`budget` 6, `gate` 4) | **312 470**, 5 lifecycles, 89 counters, 0 leaks, 0 NaN | PASS, every row under budget | **77/77** | exit 0, 7 routes, **1 859 KB** JS |

`npm run gate` from `rm -rf .next`: **GATE GREEN — 7 of 7 steps in 71.7 s** (TypeScript 12.1 s,
ESLint 13.7 s, suites 13.4 s, soak 3.1 s, bench 4.7 s, db round-trip 2.8 s, build 21.9 s).

#### 13.10.1 What the phases added

| Phase | Player-visible |
|---|---|
| 5K | Rooms: open air / interior / bunker reverb (RT60 **1.1 / 0.55 / 2.4 s**) crossfading in **0.35 s** with no click, through **4 shared convolvers**. Walls cost **−6 dB and 1.2 kHz** per surface; distance adds air absorption. Supersonic cracks and whiz-bys, five material footsteps (grass / hard / sand / wood / metal), armour crack vs flesh thud vs headshot chime, a 3-D supply-chest hum, gas-mask breath over its own muffled bus, and a heartbeat that climbs **60 → 104 BPM** with the top three alive, ducking the music. Victory / defeat / draw stingers, a five-sound UI kit, and subtitles for every gameplay cue |
| 5L | **18 medals** (four rarities, 150 / 350 / 650 / 1 200 XP, once ever), **24 daily orders** (3 a day, deterministic per UTC day, claim-once), **12 perks** over three tiers with every axis capped at **±8 %**, **8 calling cards** unlocked by medals. A career panel with five tabs and three lifetime trend graphs; an **armory firing range** whose damage / headshot / TTK readouts are the shipped ballistics; medal toasts; best-moment and next-unlock on the end screen; the calling-card plate and today's orders on the deploy screen; a 3-2-1 host countdown in online rooms |
| 5N | `npm run gate` (seven steps, one table, non-zero exit, `DATABASE_URL` scrubbed); an **auto-quality stepper** (sustained > 19 ms for 3 s steps down, sustained < 12 ms for 12 s steps up, 5 s hysteresis, Settings lock, every step announced); F1 telemetry with a frame graph, heap and **audio** rows (loops, timers, convolvers, zone, peak, mask); four new bench rows with budgets; delivery budgets measured against the real tree |

#### 13.10.2 5K as built — deviations that matter

* **Four convolvers, not one per zone per sound.** The zone IRs are pre-rendered once and shared;
  `activeLoopCount` and `telemetry.convolvers` are both asserted in the soak, so a future "just one
  more reverb" cannot ship silently.
* **Crossfades are ramp, not crossfade-and-pray.** `setAcousticZone` ramps the outgoing return down
  and the incoming up over 0.35 s with `setTargetAtTime`, so zones change under sustained fire
  without a click — the acoustic suite asserts the last scheduled event time, not a fake `currentTime`.
* **The heartbeat is a bed with an explicit timer set.** `startHeartbeatBed(alive)` keeps a `Set` of
  timers and stops every one of them, which is why "0 surviving loops / timers" is provable after a
  match rather than hopeful.
* **A missed crack is signed.** `crack(volume, pan)` must not `Math.abs()` its pan: a bullet that
  passes on the left and one that passes on the right are the same sound, and the pan is what makes
  them different.
* **`stinger()` synthesizes its root synchronously.** A draw/defeat phrase that waits for a timer
  arrives after the screen has already changed; the root lands on the call, the tail decays after.

#### 13.10.3 5L as built — deviations that matter

* **"Once per match" is really "once ever".** `newlyEarned(match, held)` filters against the stored
  set, so a retried `POST /api/matches` (the offline queue does exactly that) pays nothing the second
  time. The soak asserts the replay is empty on every lifecycle.
* **The daily board is a pure function of the day.** `dayKey(UTC)` → FNV-1a → `mulberry32` →
  Fisher–Yates; an offline client and a connected one draw the same three, and re-opening the game an
  hour later shows the same three. Progress is the **max** of the day's matches, not the sum, and
  `claimChallenges` refuses a wrong day, an off-board id and a repeat — all three are tested.
* **Claims are paid through `pendingXp`.** Paying XP at claim time would need a second write path and
  would drift from the server's `xpGained` rollup; instead the claim banks the XP in the blob and the
  next `POST /api/matches` folds it in. A claim cannot be lost offline and cannot be paid twice.
* **The career blob is one nullable jsonb, strict at the door and lenient at hydration.** The route
  answers `400` with field errors for 19 malformed shapes (unknown perk, two perks from one tier, a
  claim that is not on the day's board, a negative `pendingXp`, …), and `sanitizeCareerMeta` repairs a
  `NULL` column, a partial blob or a hand-edited one — rolling the board over when the day changed.
* **`sameCareerMeta` compares canonically.** `jsonb` does not preserve key order, so the first
  `JSON.stringify` comparison reported a change after every database round-trip and would have
  re-POSTed forever. It now sorts keys before comparing; the round-trip suite caught it.
* **The armory range reuses the preview renderer.** `INSPECT` / `RANGE` are two panels on one canvas
  and one `WeaponPreview`; the range adds **zero** WebGL contexts, and its numbers come from
  `weaponStats` + the engine's falloff, so the dummy and a bot at the same distance take the same
  damage (asserted for every weapon at eight distances).
* **End screen and lobby are additive, not rewritten.** `EndScreen` gained best-moment, a medal strip
  and next-unlock; `Lobby` gained the plate and today's orders. `Barracks.tsx` stays quarantined and
  was not resurrected — the career work lives in `CareerPanel.tsx`, as §13.1 requires.

#### 13.10.4 5N as built — deviations that matter

* **The gate is a script, not a workflow.** Seven steps, one table, a non-zero exit on any red step,
  and `DATABASE_URL` scrubbed before every step so a passing build can never be a connected database
  in disguise. `gate.test.ts` runs it as a subprocess (`--list`, unknown ids, `--only`, `--skip`), so
  the gate cannot go green while running nothing.
* **The stepper is pure and asymmetric.** `stepQuality(state, frameMs, dtMs)` holds every rule in
  data (`AUTO_QUALITY`): drop at > 19 ms sustained for 3 s, climb at < 12 ms sustained for 12 s, a 5 s
  cooldown after any step, and frames longer than 8× the threshold ignored as hitches. `budget.test.ts`
  pins every transition without a renderer, and `Settings → AUTO-ADJUST QUALITY` locks it.
* **Every automatic step is announced.** The engine emits a `quality` UI event and the HUD says
  "QUALITY → MEDIUM · AUTO-ADJUST". A silent resolution change reads as a bug; an announced one reads
  as a feature.
* **Telemetry covers the audio thread, not just the GPU.** The F1 overlay shows live loops, pending
  timers, shared convolver count, the current acoustic zone, the output peak and the mask state —
  the four promises 5K made, visible while a match runs.
* **Budgets are measured, not asserted.** `budget.test.ts` walks `public/` itself: 0 audio files,
  ≤ 16 MB of assets, ≤ 240 KB of fonts, and ≤ 4 800 KB of built JS (1 859 KB measured).

#### 13.10.5 Deferred on purpose: 5M (Online 2.0 prediction)

**`5M` was deliberately not executed in this wave, and nothing in this build implies it was.**
Server-authoritative movement with client prediction and rollback is a rewrite of the netcode, the
room model and the hit path; the plan's cadence rule (§13.4) says the human playtest decides whether
the co-op prototype is worth that. The online model is unchanged from 5J: **HTTP polling at 8 Hz,
client-authoritative movement, victim-authoritative damage, no rollback, no anti-cheat, rooms in
process memory.** `README.md`, `docs/ARCHITECTURE.md` §8 and `COMPLETION_TRACKER.md` §0.8 all say so.

**Next step: the human end-to-end playtest.** No further phase starts until that playtest reports.
