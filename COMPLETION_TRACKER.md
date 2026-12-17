# COMPLETION TRACKER — WARZONE COLLISION: Battle Royale FPS

Legend: ✅ **Complete** (implemented + reachable; code-traced, runtime unverified) · 🟡 **Partial** (works but thin/incomplete vs brief) · 🟠 **Incomplete** (scaffolded, not reachable/finished) · ❌ **Broken** (implemented but defective) · ⛔ **Missing** (no implementation in the live app) · ⚠️ **Unverified** (cannot confirm without a browser/DB)

"Live" = reachable from `src/app/page.tsx`. "Dead" = unreachable code (see audit §3.2).
Audit baseline: commit `d4925fe`, branch `arena/de0638a4-warzone-collision-battle-royal`.
**Phase 0 and Phase 1 remediation are applied on top of that baseline — see §0 and §0.1.** Statuses below are updated accordingly.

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
| `npm run verify:logic` | no browser, no DB | **31/31 checks passed** (`scripts/verify-logic.ts`) |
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
| — | Logic harness, needed to *prove* 1.1/1.8/1.9 without a browser: 31 assertions over the shipping modules. | `scripts/verify-logic.ts` (new), `tsx` devDependency, `verify:logic` script |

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
| BUILD-10 | Tests / CI | 🟡 | `npm run verify:logic` → 31/31 assertions over placement, XP, rollups, contracts, settings | still no browser e2e, no CI workflow (Phase 3.2) |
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
| GP-9 | Loot collection | ✅ | `loot.ts` `LootManager`, `tryPickup()` `game.ts:887+` |
| GP-10 | Weapon rarity (5 tiers) | ✅ | `RARITY_ORDER`, `rarityDmgBonus` 1.0–1.3 (executed) |
| GP-11 | Attachments (8) with real stat effects | ✅ | extmag +50 % (executed), suppressor/compensator/grip/laser/optics |
| GP-12 | **Player-chosen attachment customisation** | ⛔ | attachments auto-assigned `loot.ts:150-160`; no UI in live app (G-6) |
| GP-13 | Armor plates (up to 5) + armor bar | ✅ | `plates`, `applyDamage`, HUD pips `Hud.tsx:274` |
| GP-14 | Healing: bandage / medkit / plate with channel time | ✅ | `player.ts:184-193,344-350` |
| GP-15 | Grenades (frag) throw + explosion damage | ✅ | `player.ts:332`, `updateGrenades` `game.ts:714+` |
| GP-16 | Smoke grenades | ⛔ | only `frag` in v1 (`Grenade` interface) — engine planned smokes |
| GP-17 | **Inventory management** | 🟠 | `UIEvent "inventory"` + `UiInventoryItem` declared (`types.ts:241-250`) but **never emitted and never handled** (G-4) |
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
| GP-33 | **Networked multiplayer (playable)** | 🟠 | backend ✅ verified (`create/join/sync/poll`), **no client**: 0 calls from live app (G-7) |
| GP-34 | Matchmaking (quick match) | 🟠 | `mpServer.quickMatch` + `action:"quickmatch"` ✅; unreachable from UI |
| GP-35 | Spectator mode | ✅ | **Phase 1**: `cycleSpectate()` (Q/E, arrows, HUD buttons), `exitSpectate()`, squad can still win (G-2) |
| GP-36 | Final match resolution / victory | ✅ | `checkMatchEnd` `game.ts:828-838`, `finishMatch` |
| GP-37 | **Correct placement value** | ✅ | **Phase 1**: `game/placement.ts` — `enemiesAlive + 1`, defeat floored at #2; proven by `verify:logic` (4 teams → #5, final 2 → #2, win → #1) (G-1) |
| GP-38 | XP breakdown (placement/kills/damage/contracts/survival) | ✅ | `finishMatch` `game.ts:854-861` |
| GP-39 | Killstreaks / UAV / airstrike | ⛔ | v2 only (`engine/weapons.ts` BUY_CATALOG, `game.ts` killstreak refs) |
| GP-40 | Buy stations / cash economy | ⛔ | v2 only (`engine/world.ts BuyStationSpawn`, `BuyStationEntity`) |
| GP-41 | Gas mask / self-revive / extra lethals | ⛔ | v2 only (`HudState.gasMask`, `hasSelfRevive`) |
| GP-42 | Perks / operators / camos | ⛔ | v2 data only (`PERKS`, `OPERATORS`, `CAMOS` in `engine/weapons.ts`) |

---

## 4. Presentation, audio, atmosphere

| ID | Feature | Status | Evidence |
|---|---|---|---|
| V-1 | Atmospheric lighting / tone mapping / shadows | ✅ | `ACESFilmicToneMapping`, `PCFSoftShadowMap`, quality-scaled `game.ts:99-105` |
| V-2 | Sky system + 5 weather presets | ✅ | `sky.ts` `WEATHERS`, chosen per match `game.ts:298-311` |
| V-3 | **Dynamic mid-match weather** | 🟡 | weather resolved once at `startMatch`; no transitions (G-8) |
| V-4 | Rain / fog / dusk visuals + rain audio loop | ✅ | `fx.setRain`, `audio.startRain`, window emissive shifts |
| V-5 | Lighting from lamps/windows by weather | ✅ | `world.windowMat/lampMat.emissiveIntensity` `game.ts:308-309` |
| V-6 | Weapon viewmodel + recoil/reload/sway animation | ✅ | `viewmodel.ts` 285 lines, `kick`, `startReload`, `ads` | visual quality ⚠️ |
| V-7 | Muzzle flash / tracers / blood / impact particles | ✅ | `particles.ts` 412 lines, hitmarkers, cam shake |
| V-8 | Procedural sound design (30+ cues) | ✅ | `audio.ts` `gunshot, distantShot, reload, footstep, hitmarker, hurt, armorCrack, pickup, equip, heal, plate, zoneWarn, contractDone, explosion, chuteOpen, jumpPlane, uiClick, stinger, wind, rain, engine, plane, thunder` |
| V-9 | Recorded/realistic audio assets | ⛔ | **no audio assets in repo** — 100 % synthesis (G-9, D4) |
| V-10 | Image/model assets | ⛔ | none; all procedural (`world.ts`, `viewmodel.ts`) — intentional and well-executed |
| V-11 | HUD: health/armor/ammo/compass/zone/teammates/contracts/killfeed | ✅ | `Hud.tsx` 358 lines |
| V-12 | Damage direction indicator / hitmarkers / kill confirm | ✅ | `damageFlash`, `shotHit`, `killConfirm` events + `Hud` rendering |
| V-13 | Killfeed | ✅ | `emitKillfeed` `game.ts:795-798`, auto-expiring entries `GameApp.tsx:141-146` |
| V-14 | Visual/audio polish pass vs brief ("marvel, pinnacle") | ⚠️ | unverifiable without a browser; code is ambitious for the budget |

---

## 5. Front-end screens

| ID | Screen | Status | Evidence / gap |
|---|---|---|---|
| UI-1 | Lobby with mode selection, callsign edit, stats, history | ✅ | `Lobby.tsx` 237 lines |
| UI-2 | Lobby → Armory / loadout selection | ⛔ | no tab; v2 `Gunsmith.tsx` orphaned (G-6) |
| UI-3 | Lobby → Career / leaderboard | ⛔ | v2 `Barracks.tsx` orphaned; `engine/types` lacks even `LeaderboardEntry` |
| UI-4 | Matchmaking UI (browse/join/create rooms) | ⛔ | backend only (GP-34) |
| UI-5 | In-match HUD | ✅ | `Hud.tsx` |
| UI-6 | Pause / resume / abandon | ✅ | **Phase 1**: engine-emitted pause state; `Escape` works in `infil`/`drop`/`combat`/`spectate` (G-2) |
| UI-7 | Tactical map overlay | ✅ | `MapOverlay.tsx`, M toggles |
| UI-8 | Settings (sensitivity/FOV/volumes/quality/weather/invert) | 🟡 | **Phase 1** fixed the round-trip (server hydration + push, verified through the API); keybind remap and an audio test remain (Phase 3.5) (A-7, U-5) |
| UI-9 | Death screen | 🟡 | defeat `EndScreen` only; no killer card/damage recap (U-8) |
| UI-10 | Spectator UI | ✅ | **Phase 1**: live target name + PREV / NEXT / LEAVE controls and a key hint (G-2, GP-35) |
| UI-11 | Victory screen | ✅ | `EndScreen.tsx` trophy + "LAST SQUAD STANDING" |
| UI-12 | End-of-match stats | ✅ | **Phase 1**: second stat row — headshots / contracts / revives / accuracy (A-5) |
| UI-13 | Progression display (level ring, XP bar, stats grid) | ✅ | `Lobby.tsx` level panel + stat grid |
| UI-14 | Match history | ✅ | last 8 from `/api/profile` + optimistic insert |
| UI-15 | Inventory screen | ⛔ | GP-17 |
| UI-16 | Error/boot screens (WebGL failure, API down) | ✅ ⚠️ | **Phase 1**: WebGL 2 probe + `GameInitError` + `ErrorBoundary` + `FatalScreen`; verified by type/lint/build only (no GPU in sandbox) (G-11) |
| UI-17 | 404 / favicon / metadata polish | 🟡 | metadata ✅; no `public/`, no not-found page (U-10) |

---

## 6. Backend, data, security

| ID | Item | Status | Evidence |
|---|---|---|---|
| B-1 | `GET /api/health` | ✅ | returns `{ok}`; 500 when DB absent (correct) |
| B-2 | `GET/POST /api/profile` | ✅ | create/update/read + history; offline catch → 200 |
| B-3 | `POST /api/matches` | ✅ | **Phase 1**: validates, dedupes on `clientMatchId`, stores all per-match stats, `deaths` only on `died`; verified against real PostgreSQL (A-4, A-5) |
| B-4 | `GET /api/leaderboard` | ✅ | top 20 by level → XP → wins → kills → id; `offline: true` with no DB; verified 200 (A-1) |
| B-5 | `POST /api/multiplayer` (create/join/sync/leave/ready/config/start/quickmatch) | ✅ | verified end-to-end via curl |
| B-6 | `GET /api/multiplayer?action=poll` | ✅ | verified: peer positions + event seq |
| B-7 | `GET /api/multiplayer?action=list` | ✅ | route supports it (unused by UI) |
| B-8 | `/api/rooms/[code]/sync` | ✅ | dead empty route deleted (A-2) |
| B-9 | PostgreSQL schema (profiles, matches) | ✅ | `db/schema.ts`; lazy singleton pool behind `getDb()` |
| B-10 | Schema completeness (headshots/contracts/revives/accuracy) | ✅ | **Phase 1**: additive columns on both tables + migration (A-5) |
| B-11 | Migrations | ✅ | **Phase 1**: `drizzle/0000_tranquil_speed.sql` + `meta/` committed; `db:migrate` verified on an empty database, `db:push` on an existing one |
| B-12 | Settings persistence round-trip | ✅ ⚠️ | **Phase 1**: deterministic precedence + API round-trip proven by curl; the browser-side hydration path is code-traced only (A-7) |
| B-13 | Offline progression | ✅ ⚠️ | **Phase 1**: shared `rollUpCareer` on both offline paths + idempotent `localStorage` queue with automatic replay; unit-verified, replay not exercised in a browser (A-8) |
| B-14 | Authentication / session | ⛔ | none; client UUID identity (S-1) |
| B-15 | Server-side stat validation | ✅ | **Phase 1**: `PayloadReader` — type/finite/integer/range checks, cross-field rules, `MAX_XP_GAIN` ceiling, bounded level loop; 10 malformed payloads → 400 (S-2, S-6) |
| B-16 | Rate limiting | ⛔ | none (S-7) |
| B-17 | Duplicate room stores | 🟠 | `lib/rooms.ts` (330) quarantined from TS/ESLint, still superseded by `lib/mpServer.ts` (A-3) |
| B-18 | Room persistence across restarts | ⛔ | in-memory `globalThis` map (A-10) |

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
