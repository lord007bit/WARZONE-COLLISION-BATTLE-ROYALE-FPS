# REPOSITORY AUDIT — WARZONE COLLISION: Battle Royale FPS

**Audit date:** 2026-12-17
**Repository:** `lord007bit/WARZONE-COLLISION-BATTLE-ROYALE-FPS`
**Branch audited:** `arena/de0638a4-warzone-collision-battle-royal` (base `d4925fe`, identical to `main`)
**Auditor role:** read-only investigation. **No implementation file was modified, deleted, renamed or replaced during this audit.**

> **Post-audit status (2026-12-17):** the owner approved the recovery decisions D1–D5 (all
> option *a*) and **Phase 0 has been completed**: build blockers B-1/B-2/B-3 are fixed, v2 is
> quarantined (not deleted), the leaderboard endpoint is implemented, the dead rooms route is
> removed, fonts are self-hosted and the database layer is lazy/offline-safe. Everything below
> documents the **pre-Phase-0 state** and remains accurate as the forensic record; for current
> status see `COMPLETION_TRACKER.md` §0.

---

## 0. Verdict (read this first)

The project is **not complete, and it does not build in its committed state** — but the situation is much better than "unfinished prototype".

There are **two parallel game implementations** in the repository:

| Generation | Location | Lines | Wired into the app? | Type-checks? |
|---|---|---|---|---|
| **v1 — "shipped" game** | `batlefield/src/game/*` + `src/components/{GameApp,Lobby,Hud,MapOverlay,EndScreen,SettingsModal}.tsx` | ~8,500 | **Yes** | **Yes** |
| **v2 — "engine" rewrite** | `batlefield/src/engine/*` + `src/components/{Overlays,Gunsmith,Barracks,weaponIcon}.tsx` + `src/lib/rooms.ts` | ~15,800 | **No — 0 imports** | **No — 331 errors** |

* **65.5 % of the source code (≈16,102 of 24,572 lines) is unreachable dead code.**
* The **reachable** slice is a genuinely functional battle-royale engine: procedural island with 10 POIs, 60 combatants, plane insertion, parachute, loot/rarity/attachments, armor/healing, 7-phase shrinking zone, vehicles, contracts, supply drops, squad down/revive, spectator, XP progression persisted to PostgreSQL.
* The project **cannot be built or started** in its committed state for **three independent, small** reasons (invalid `next.config.js`, two empty `route.ts` files, and the 331 v2 type errors). All three are demonstrably fixable without touching gameplay logic — proven in §4.
* Large parts of the user's original brief (**loadout selection, weapon customisation UI, inventory management, networked multiplayer client, leaderboard/career screen, dedicated death/spectator screen**) exist only as **v2 scaffolding** and are **not reachable by a player**.

**Honest completeness estimate: ~60 % of the original brief is playable, ~15 % exists but is broken or unreachable, ~25 % is missing.** This is a code-traced estimate, not a visual one — see §11 for exactly what could not be verified.

---

## 1. What the project was supposed to be

`Prompt` (40 lines, repo root, untracked-name variant of `prompt.txt`) asks for:

> "CREATE: WARZONE COLLISION — BATTLE ROYALE FPS … Create the actual game, not a concept presentation."

with an explicit requirement list: large interconnected map (downtown, industrial, military, residential, forest, coastal, airport, underground, high ground); FPS combat; parachute; loot; rarity + attachments; armour/healing; **inventory management**; dynamic safe zone; tactical map; ground vehicles; contracts; supply drops; squad revival; final circle; diverse arsenal; solo/duo/squad; intelligent bots; **real networked multiplayer if the environment permits, never represent bots as real players**; detailed environments, weapon animation, realistic sound, weather, lighting, FX; complete lobby, **loadout selection**, matchmaking, HUD, death screen, **spectator mode**, victory, progression, settings, save.

`README.md` is two lines and adds nothing.

`error msg shown just before leaving this repo incomplete` is **not** a compiler crash. It is a single `bash -lc` verification script whose `psql` cleanup step failed on shell quoting:

```
ERROR:  syntax error at or near "\"
LINE 1: DELETE FROM profiles WHERE id IN (\x27test123\x27, \x27smoke...
Process exited with code 1
```

The `\x27` sequences are literal escaped quotes that the shell never interpreted. Everything before it in the same script **succeeded**: `drizzle-kit push` printed "✓ Changes applied", and the script was in the middle of exercising `/api/profile`, `/api/matches` and the create/join/sync/leave multiplayer flow. Read together with the code state, the picture is:

> The previous agent had a **working v1 game + working API** and was running end-to-end verification when it was cut off. The v2 `engine/` rewrite and its three UI screens were created **after/alongside** v1 and were never wired in.

I cannot date the two generations from Git: **the repository has exactly one commit** (`d4925fe "Create route.ts"`) containing all 68 files. There is no incremental history, no reflog beyond the clone, no branches, no tags, no `package-lock.json`. The v1→v2 ordering is therefore **inferred from import topology and API drift**, which is strong but not authoritative (see §3.3).

---

## 2. Method, and what was actually executed

Everything below was run against the real code, in this sandbox.

| Check | Command | Result |
|---|---|---|
| Dependency install | `npm install` | 403 packages, OK |
| Type check | `npx tsc --noEmit` | **FAIL — 331 errors** |
| Lint | `npx eslint .` | **FAIL — 5 errors** |
| Production build (as committed) | `next build` | **FAIL — `Failed to load next.config.js … SyntaxError: Unexpected token '{'`** |
| Build ladder (isolated copy `/tmp/audit/*`, repo untouched) | see §4 | config fix → font error → 331 type errors → empty-route `TS2306` → **green build** |
| Dev server boot | `next dev` on HTTP 3010 (isolated copy) | **OK**, page 200, 11,093 B HTML, Tailwind CSS 61,999 B compiled |
| API probes | `curl` health/profile/matches-check/leaderboard/rooms/multiplayer | see §5 |
| Drizzle CLI | `npx drizzle-kit push` | **FAIL — `drizzle.config.json file does not exist`** |
| Module reachability | custom import-graph script from `page.tsx`/`layout.tsx`/API routes | **26 dead files / 16,102 lines** |
| Pure-logic execution | `tsx` harness on `weaponsData`, `world.terrainHeight`, `zone`, `utils` | **OK**, see §7 |
| In-browser gameplay | Playwright `smoke.mjs` | **NOT RUN** — no Chromium binary and `playwright install` download is blocked in this sandbox |

`node -v` → v22.22.3, `npm` 10.9.8. No PostgreSQL server present in this sandbox (so DB-backed paths could only be tested in their "offline" branches).

---

## 3. Repository shape

### 3.1 Layout

```
/                            Prompt, README.md, error msg …, 3 audit docs
/batlefield                  ← the actual Next.js app (folder name is misspelled)
  package.json               name: "nextjs-postgresql-template"   ← leftover template metadata
  next.config.js             ← INVALID (TypeScript in a .js file)
  drizzel.config.json        ← misspelled; drizzle-kit cannot find it
  eslint.config.mjs, postcss.config.mjs, tsconfig.json
  smoke.mjs                  Playwright "screenshot walkthrough", not a test suite
  src/app/                   layout, page (5 lines → <GameApp/>), globals.css, 6 API routes
  src/components/            6 live screens + 4 orphan screens
  src/game/                  v1 engine (live)
  src/engine/                v2 engine (dead, uncompilable)
  src/lib/mpServer.ts        in-memory room store (live API, no client)
  src/lib/rooms.ts           duplicate room store (dead)
  src/db/                    drizzle schema + pg pool
```

Sizes: `engine/` 14,578 lines / 21 files · `game/` 6,578 / 11 · `components/` 2,417 / 10 · `app+lib+db` ≈999 / 12 · **total 24,572 TS/TSX lines in 57 files**.

### 3.2 Reachability (measured, not guessed)

Root set = `src/app/page.tsx`, `src/app/layout.tsx`, all `src/app/api/**/route.ts`; edges = static `import`/`from` with `@/` and relative resolution.

* **Reachable: 31 files, 8,470 lines (34.5 %)**
* **Unreachable: 26 files, 16,102 lines (65.5 %)**
  * `src/engine/*` — all 21 files, 14,578 lines
  * `src/components/Overlays.tsx` (553), `Gunsmith.tsx` (420), `Barracks.tsx` (200), `weaponIcon.tsx` (22)
  * `src/lib/rooms.ts` (330)

### 3.3 Which generation is newer? (inference, stated as such)

Evidence that **`engine/` is the newer, aspirational rewrite** and `game/` is the older-but-coherent shipping build:

1. `GameApp.tsx:4` imports `Game` from `@/game/game`; nothing imports `@/engine/game`. A migration was started but the entry point was never switched.
2. `engine/types.ts` models **more** of the brief (loadouts `LoadoutConfig`, `PerkDef`, `OperatorDef`, camos `CamoDef`, `InventorySnapshot`, `SpectateHud`, `MpPeer`, `BuyStationItem`, `WeatherSetting`, `DropRule`, `pointerFallback`) — features the brief asks for and v1 lacks.
3. `engine/game.ts` emits UI events (`"banner"`, `"toast"`) that `engine/types.ts` does not declare — i.e. `types.ts` is **one revision behind** its own consumer, the signature of an interrupted edit.
4. `engine/` internally contains **two generations of the same subsystems** (see D-1..D-4), including stale modules that still import symbols deleted from the newer `weapons.ts`.

**Caveat:** because there is no Git history, I cannot prove chronology. It is equally consistent that `game/` was a *deliberate fresh restart* after `engine/` failed. Either way the recovery implication is the same (see `RECOVERY_PLAN.md`).

---

## 4. Build & toolchain — the project does not build (3 independent blockers)

The build was bisected in a throwaway copy at `/tmp/audit/` so the repository itself stayed untouched.

### B-1 · `next.config.js` is TypeScript in a `.js` file — **BLOCKER, severity critical**

`batlefield/next.config.js:1-5`
```js
import type { NextConfig } from "next";
const nextConfig: NextConfig = {};
export default nextConfig;
```
* **Evidence:** `next build` → `⨯ Failed to load next.config.js … SyntaxError: Unexpected token '{'`. ESLint also dies on it: `next.config.js 1:12 error Parsing error: Unexpected token, expected "from"`.
* **Impact:** the app **cannot start at all** — `next dev` and `next build` both load this file. Everything else in this report was tested only after patching this file in an isolated copy.
* **Fix:** rename to `next.config.ts` (Next 16 supports TS config) or rewrite as plain JS (`/** @type {import('next').NextConfig} */ export default {}`).

### B-2 · Two empty API route files — **BLOCKER, severity high**

`src/app/api/leaderboard/route.ts` and `src/app/api/rooms/[code]/sync/route.ts` are **1 byte each** (a newline), committed in `d4925fe`.

* **Evidence (build):** Next generates `.next/types/validator.ts` and type-space requires every route to be a module →
  `TS2306: File '…/leaderboard/route.ts' is not a module` (×2 paths, ×2 files).
* **Evidence (runtime):** dev server returns `HTTP/1.1 405 Method Not Allowed` for `GET /api/leaderboard` and `GET /api/rooms/ABC/sync`, logging
  `⨯ No HTTP methods exported in '[project]/src/app/api/leaderboard/route.ts'. Export a named export for each HTTP method.`
* **Impact:** build blocker **and** two advertised endpoints that do nothing. Nothing in the UI calls either one (see A-1/A-2).
* **Fix:** implement, or delete the files, or make them explicit `501` stubs (deleting/implementing is a Phase-0 decision).

### B-3 · 331 TypeScript errors — **BLOCKER, severity high**

`npx tsc --noEmit` → exit 1.

| File | Errors |
|---|---|
| `src/engine/game.ts` | **254** |
| `src/components/Overlays.tsx` | 32 |
| `src/components/Gunsmith.tsx` | 20 |
| `src/engine/entities.ts` | 12 |
| `src/components/Barracks.tsx` | 6 |
| `src/engine/weaponMesh.ts` | 3 |
| `src/engine/particles.ts` | 3 |
| `src/engine/sky.ts` | 1 |

Top codes: `TS2339 property does not exist` ×114, `TS2322` ×55, `TS2305 missing export` ×38, `TS2554 wrong arg count` ×24, `TS2345` ×24, `TS7006 implicit any` ×23, `TS2353` ×20.

**Critically: every single error is in the dead v2 tree or in orphan components.** The live `game/` tree has **zero** type errors. This is the single most important fact for recovery: *the shipping build is type-clean; the dead code is what fails.*

### B-4 · Build ladder (proof the live game is buildable)

| Step | Change (in `/tmp/audit` copy only) | Result |
|---|---|---|
| 0 | none | `Failed to load next.config.js` |
| 1 | `next.config.js` → valid `next.config.mjs` | fails: Google Fonts unreachable (**environment**, not code) |
| 2 | stub `next/font/google` imports in `layout.tsx` | fails: **`Failed to type check`** (331 errors) |
| 3 | exclude `src/engine`, `Barracks`, `Gunsmith`, `Overlays`, `weaponIcon` in `tsconfig.json` | fails: `TS2306` on the two empty routes |
| 4 | add a real handler to both empty routes | **✓ Compiled successfully · ✓ Finished TypeScript · ✓ 5/5 static pages · 8 routes emitted** |

**Conclusion:** the live game is *one config rename + two route files + a tsconfig scope decision* away from a green production build.

### B-5 · Google Fonts network dependency — **environment risk, severity medium**

`src/app/layout.tsx:2,5-14` uses `next/font/google` (`Black_Ops_One`, `Rajdhani`). Build fails with `Failed to fetch … from Google Fonts` when `fonts.googleapis.com` is blocked. Additionally `game.ts:1603` references the `'Rajdhani'` family by literal string inside a canvas 2D font.
* **Impact:** offline/air-gapped CI cannot build; slow first build; third-party dependency at build time.
* **Fix:** `next/font/local` with self-hosted WOFF2.

### B-6 · Tooling/config gaps — severity medium

| Item | Evidence | Impact |
|---|---|---|
| No `.gitignore` anywhere | `ls .gitignore` → not found | `node_modules`, `.next`, `*.lock` are committable; repo currently has no lockfile either |
| No `package-lock.json` | `git ls-files` (68 files) | non-reproducible installs; `three`, `lucide-react` use caret ranges |
| `drizzel.config.json` misspelled | `npx drizzle-kit push` → `drizzle.config.json file does not exist` | schema can never be pushed/migrated as-is |
| DB URL hardcoded in drizzle config | `batlefield/drizzel.config.json:5` → `postgresql://postgres:postgres@127.0.0.1:5432/app_db` | ignores `.env`, leaks a password pattern, drift vs `DATABASE_URL` |
| No migrations | no `drizzle/` folder, only `push` | no versioned schema changes |
| `DATABASE_URL` undocumented & fatal when absent | `src/db/index.ts:5-8` `throw new Error("DATABASE_URL is required")` | all API routes 500 on a fresh clone; no `.env.example` |
| `package.json name` = `nextjs-postgresql-template` | `package.json:2` | leftover template metadata |
| `playwright` in devDependencies, no `test` script | `package.json:5-11` vs `smoke.mjs` | no runnable test command; `smoke.mjs` writes PNGs to `/tmp` and exits non-zero on any console error |
| `dotenv` installed but never imported | `grep -rn dotenv src` → nothing | dead dependency |

---

## 5. Backend, database & API

### Verified live behaviour (dev server, isolated copy)

| Endpoint | Probe | Result |
|---|---|---|
| `GET /` | curl | `200`, 11,093 B, correct `<title>`/description |
| `GET /_next/static/…/globals.css` | curl | `200`, 61,999 B, `.btn-deploy`, `.clip-corner` present |
| `GET /api/health` | curl | `500 {"ok":false}` (no DB in sandbox → expected) |
| `GET /api/auth`-like none | — | **no authentication exists at all** |
| `GET /api/profile?id=x` | curl | `200 {"profile":null,"history":[],"offline":true}` (catch-branch) |
| `GET /api/leaderboard` | curl | **`405 Method Not Allowed`** (empty file) |
| `GET /api/rooms/ABC/sync` | curl | **`405 Method Not Allowed`** (empty file) |
| `POST /api/multiplayer` `action:create` | curl | `200`, room `{code:"EXHNP", mode:"duo", …}` |
| `POST /api/multiplayer` `action:join` | curl | `200`, 2 players, team 0 both |
| `POST /api/multiplayer` `action:sync` | curl | `200`, position `x:12,y:7,z:-40` applied |
| `GET /api/multiplayer?action=poll&since=0` | curl | `200`, peer list + `seq` |
| `POST /api/multiplayer` `action:create` with no id | curl | `400 playerId required` (validation works here) |

So the **multiplayer backend genuinely works**; it is only the **client** that is missing (see G-9).

### A-1 · Leaderboard endpoint is empty and unreachable — **missing feature**

`src/app/api/leaderboard/route.ts` (1 byte) + no `fetch("/api/leaderboard")` anywhere in `src` (verified by grep). `Barracks.tsx:5` expects a `leaderboard` prop but `Barracks` is never rendered, and `engine/types.ts` does not even contain `LeaderboardEntry`.
**Impact:** the brief's "progression / career" surface has no ranking view; the API path exists but returns 405.

### A-2 · `/api/rooms/[code]/sync` is empty and unreachable — **dead endpoint**

Same story; `lib/rooms.ts` (329 lines) was clearly built to back this route but is imported by nothing.
**Impact:** dead code + a 405 route; confusing for any future maintainer.

### A-3 · Duplicate room backends — **duplication, severity medium**

`src/lib/rooms.ts` (329 lines: `RoomRecord`, `NetPlayerState`, `summarizeRoom`, `leaveRoom`) vs `src/lib/mpServer.ts` (275 lines: `MpRoom`, `MpPlayer`, `serializeRoom`, `quickMatch`). Only `mpServer.ts` is imported (by `api/multiplayer/route.ts`). Both implement `pruneRooms/createRoom/joinRoom/quickMatch/getRoom/pushEvent`.
**Impact:** two incompatible room models, two sources of truth; any multiplayer work must first pick one.

### A-4 · `deaths` is incremented on every match — **logic bug, severity medium**

`src/app/api/matches/route.ts:51` → `deaths: p.deaths + 1` unconditionally, while the client never sends a `died` flag (`GameApp.tsx:188-206` sends `profileId, mode, placement, kills, damage, won, durationSec, xpGained`).
**Impact:** wins are recorded as deaths; K/D and `matchesPlayed`/`deaths` progression is wrong. The previous agent's own smoke test posted `died:false` (see the error file) — and the route silently ignored it.

### A-5 · Rich match stats are silently discarded — **data loss**

The smoke test and `engine` both model `headshots`, `contracts`, `revives`, `accuracy`, `totalTeams`; `src/db/schema.ts:28-40` only stores `mode, placement, kills, damage, won, durationSec`. `matches/route.ts:10-25` destructures only the subset it stores, so anything else is dropped without error.
**Impact:** career stats can never display headshot %, contract or revive counts; the "XP breakdown" on the end screen cannot be audited later.

### A-6 · XP is fully client-authoritative — **security, severity high**

`POST /api/matches` trusts `xpGained`, `placement`, `kills`, `won` from the browser with **no authentication, no signature, no bounds check** (`matches/route.ts:3-25`). `POST /api/profile` likewise lets anyone overwrite any `id`'s callsign/settings (`profile/route.ts:35-53`). `GET /api/profile?id=…` enumerates any profile.
**Impact:** trivial XP/level/leaderboard fraud once a leaderboard exists; profile vandalism. Acceptable for a local demo, **not** for anything shared.

### A-7 · Settings are written to the DB but never read back — **broken round-trip**

* Write: `GameApp.tsx:246-258` posts `{id, settings}` after every settings change.
* Read: `GameApp.tsx:41-49` `loadSettings()` reads **only** `localStorage`; the `profile.settings` column returned by `GET /api/profile` is ignored (`GameApp.tsx:88-98`).
* **Impact:** cross-device/cross-browser settings silently reset; a DB column is write-only; users lose settings after cache clear even though the server has them.

### A-8 · Offline XP fallback is effectively unreachable — **logic smell**

`GameApp.tsx:219` guards the local-XP path with `prevIsProfile()`, and `GameApp.tsx:236` defines `function prevIsProfile() { return true; }`. Because the fallback sits in the `.then()` branch (which only runs on HTTP 200 *without* a profile), a network failure (`.catch`, `GameApp.tsx:235`) drops the match result entirely.
**Impact:** if the API is down (the normal case on a fresh clone with no `DATABASE_URL`), **all XP/progress is lost**, while the code *looks* like it has an offline path.

### A-9 · Duplicate XP curve in three places — **drift risk**

`xpForLevel = 800 + (lvl-1)*350` appears in `GameApp.tsx:41`, `matches/route.ts:38`, and `game`-equivalent logic; `engine/weapons.ts` has its own `xpForLevel`. Any tuning change must be applied in 3-4 places or client/server levels diverge.
**Impact:** level desync between client display, DB rollup and end-screen.

### A-10 · In-memory rooms, no persistence, no auth — **architectural limitation**

`src/lib/mpServer.ts:59-84` stores rooms in a `globalThis` map, pruned on activity; no WebSocket/SSE (client polls), no host migration, no player authentication (`playerId` is whatever the client says).
**Impact:** all rooms vanish on restart/redeploy; a malicious client can join/spoof/overwrite any player in a room; multi-instance deployments cannot share rooms.

---

## 6. Cross-module contract breakage (why v2 cannot simply be "wired up")

`engine/` is not merely unwired — it is **internally inconsistent**, which means finishing it is a repair job, not a plug-in job. Every symbol below is imported by a v2 module and **does not exist** in the file it is imported from (evidence: tsc `TS2305/TS2724`, and direct `export` greps).

### C-1 · `engine/game.ts` → sibling modules (21 missing symbols)

| Imported by `engine/game.ts` | From | Actual export(s) | Kind |
|---|---|---|---|
| `SafeZone` | `./zone` | `Circle`, `Zone` | rename/replace |
| `makeId`, `distPointToSegment` | `./math` | *(neither)* | **missing function** |
| `isUnderground` | `./terrain` | *(none)* | **missing function** |
| `BuyStationDef` | `./world` | `BuyStationSpawn` | rename |
| `OperatorRig`, `SQUAD_COLORS`, `makeOperatorRig` | `./bots` | `Bot`, `BOT_SKILL`, `BotState`… | **missing types/factory** |
| `sound` | `./audio` | `audio` (`AudioEngine` instance) | rename |
| `AMMO_MAX`, `BUYBACK_PRICE`, `CALIBER_LABELS`, `CLASS_LABELS` | `./weapons` | `AMMO_CAP`, `BUY_CATALOG`, `CALIBER_NAMES` | rename/missing |
| `BotDifficultyPreset` | `./types` | `BotDifficultySetting` | rename |
| `ContractState` | `./types` | `ActiveContract` | rename |
| `HudSnapshot`, `SpectateInfo`, `MpPeer`, `KillstreakKind`, `HitmarkKind`, `LoadoutSlot` | `./types` | **none of these exist** | **missing design** |

Beyond imports, the v2 engine writes to fields its own model lacks: `Player.action`, `.actionT`, `.actionTotal`, `.damage`, `.reloading`, `.stats`, `.killstreak`, `.currentSpreadDeg`; `Bot.chuteOpen`, `.deathHandled`; `SoldierRig.hips`; `World.buyStations`, `.collidersNear`; `SettingsData.shadows`, `.volumeAmbient`, `.minimapRotate`, `.botDifficulty`; `InteractPrompt.key`; `HitResult.lethal`; `DeathInfo.killer/weapon/canSpectate`; `MatchEndStats.newLevel/prevLevel/unlockedCamo`; `WeaponDef.code/.defaultOptic`; `ComputedWeaponStats.noFlash/.zoom`; `VehicleKind."rover"`; `WeatherKind."overcast"`; `Caliber."50cal"`; `BotTier` `3`; `KillEntry.killerIsYou`.

### C-2 · `engine/` contains two generations of the same systems

| Duplicate pair | Newer-looking | Older-looking | Proof |
|---|---|---|---|
| Loot/crates | `loot.ts` (`LootManager`, `LootEntity`, `CrateEntity`, `BuyStationEntity`) | `entities.ts` (`EntityManager`, `LootItem`, `LootCrate`, `AirDrop`) | both export `describeLoot`; `entities.ts:7,10` imports `CamoId`, `AMMO_PACK`, `CALIBER_LABELS`, `GROUND_WEAPON_POOL` — none exist |
| Particles/FX | `particles.ts` (`EffectsSystem`) | `fx.ts` (`FXManager`) | both export `SmokeCloud`; `particles.ts:6` wants `makeMuzzleStarTexture`/`makeSmokeTexture` — absent from `textures.ts` |
| Sky/weather | `sky.ts` (`SkySystem`) | `atmosphere.ts` (`Atmosphere`) | both export `WeatherPreset` + `WEATHER_PRESETS` (divergent: `sky.ts:102` adds an `"overcast"` preset its own `Record<WeatherKind,…>` rejects) |
| Weapon mesh | `weaponMesh.ts` + `viewmodel.ts` | — | **both** export `BuiltWeapon` and `buildWeaponMesh`; `weaponMesh.ts:6` imports `CamoId` (absent) |
| Vehicles | `vehicles.ts` | `entities.ts` (`Vehicle`, `VehicleKind`) | `entities.ts:193` passes `"rover"` to a `VehicleKind` that doesn't include it |

### C-3 · v2 UI is written against an API that was never finished

| Component | Breakage |
|---|---|
| `Overlays.tsx` | missing `HudSnapshot`, `LoadoutSlot`, `ProfileData`, `BUYBACK_PRICE`, `CALIBER_LABELS`, `sound`; `./WeaponIcon` (file on disk is `weaponIcon.tsx` — **case mismatch**, fails on Linux); reads `DeathInfo.killer/.weapon/.canSpectate`, `MatchEndStats.newLevel/.prevLevel/.unlockedCamo`, `SettingsData.minimapRotate/.shadows/.volumeAmbient`, `BuyStationItem.price/.tag` — none exist |
| `Gunsmith.tsx` | missing `CamoId`, `LoadoutSlot`, `CLASS_LABELS`, `sound`, `./WeaponIcon`; treats `WeaponDef` as string; `CamoDef.swatch`, `AttachmentDef.short`, `ComputedWeaponStats.zoom` absent |
| `Barracks.tsx` | missing `LeaderboardEntry`, `MatchHistoryItem`, `ProfileData`; `CamoDef.swatch` absent; `react/jsx-no-comment-textnodes` lint error |
| Inbound too | `engine/types.ts` lacks the `"banner"`/`"toast"` UI events that `engine/game.ts` emits (19 + 15 type errors at those emit sites) — so the types file is **behind** its consumer |

**Impact:** bringing v2 to life requires reconciling ~21 missing exports, ~40 wrong field names, 6 missing types (including a HUD snapshot contract), plus choosing one of each duplicated subsystem. That is a multi-day job **before any gameplay runs**, with high regression risk and no player-facing gain until it is complete.

---

## 7. Gameplay findings (live v1 engine)

Verified by code trace, plus executing the pure-logic modules under Node (`tsx`).

**Measured game data (actually executed):**

```
WEAPONS: 9  p9,vector,m4,ak,m870,svd,m249,awm,acrx
  p9      pistol  dmg=26→32.2 @legendary  380rpm  mag 15→23(ext)  auto=false
  vector  smg     dmg=21→27.3             950rpm  mag 32→48        auto=true
  m4      ar      dmg=27→35.1             720rpm  mag 30→45        auto=true
  ak      ar      dmg=33→42.9             610rpm  mag 30→45        auto=true
  m870    shotgun dmg=11 x9 pellets        75rpm  mag  6→9         auto=false
  svd     dmr     dmg=62→80.6             175rpm  mag 10→15        auto=false
  m249    lmg     dmg=26→33.8             800rpm  mag 75→113       auto=true
  awm     sniper  dmg=112→143.4             42rpm  mag  5→8         auto=false
  acrx    ar      dmg=30→37.8             780rpm  mag 40→60        auto=true
ATTACHMENTS: 8   LOOT_WEAPON_POOL: 8 entries (acrx is supply-crate/bot only)
POIs: 10  DOWNTOWN(-250,-150) INDUSTRIAL PORT(260,-80) MILITARY BASE(-280,260)
      BUNKER 07(-300,250) HILLSIDE HOMES(0,300) AIRPORT(350,300) PINE FOREST(0,-320)
      VERDANSK HEIGHTS(300,-350,y=46) RADAR STATION(-400,-320) LIGHTHOUSE POINT(-500,60)
ZONE: 7 phases, shrink@54s→closed@99s r432 → … → closed@374s r=2m, dps 1→30
```

### G-1 · Placement is off by one, and can display "#1" on defeat — **logic bug, severity medium**

`src/game/game.ts:841-845`
```ts
private placement(): number {
  const teamsAlive = new Set<number>();
  for (const b of this.bots.bots) if (b.alive) teamsAlive.add(b.team);
  return teamsAlive.size + (this.player.dead ? 0 : 1);
}
```
When the player is **dead**, `placement()` returns `teamsAlive` — but a dead player's team has *finished below* every surviving team, so the correct value is `teamsAlive + 1`. Consequences:
* Player dies with 4 enemy teams alive → shows `#4` instead of `#5` (and `topFives` in A-4/`matches` counts it as top-5 when it should not).
* Player is dead and one enemy team remains (`checkMatchEnd`, `game.ts:828-838`) → `finishMatch(false)` with `place = 1` → **"PLACEMENT #1 OF 15" on a defeat screen**, with full winner-level XP weighting for `place <= 5`.
* `src/game/game.ts:855` then feeds that wrong `place` into the XP breakdown, so XP is inflated/deflated by one band.
**Fix:** `return teamsAlive.size + 1;` for the eliminated case (and recompute the `won` branch separately).

### G-2 · No pause/abandon control while spectating or in the plane — **UX gap, severity medium**

`GameApp.tsx:298`
```ts
const showPause = !locked && (phase === "combat" || phase === "drop") && !endStats;
```
`GamePhase` also includes `infil` and `spectate`. In `infil` the player can recover by clicking the canvas (`game.ts:188-201` re-requests pointer lock), but **in `spectate` there is no pause overlay, no "abandon match", and no key handler** (`grep Escape` → nothing in `game.ts` or `GameApp.tsx`).
**Impact:** after dying with squadmates alive, the only way out is to wait for the squad to be wiped. The HUD shows a static "SPECTATING <name>" label (`Hud.tsx` spectate block) with no camera cycling and no exit.

### G-3 · Pointer-lock is a single point of failure — **robustness, severity high in embedded contexts**

* `game.ts:1054`: `this.paused = !this.pointerLocked && (phase combat|drop) && document.hasFocus();` → **the match simulation stops** whenever pointer lock is lost.
* `player.update(…, locked, …)` gates movement/firing on `locked`.
* There is **no fallback mouselook** (drag-to-look), no on-screen "click to capture" affordance other than the PAUSED panel, and `GameApp` `showPause` is the only escape hatch.
* v2 explicitly added `pointerLock` / `pointerFallback` events and a `settings.shadows`… i.e. **v2 was aware of this problem and v1 has no fix**.

**Impact:** in a sandboxed iframe without `allow="pointer-lock"` (a very plausible deployment target for a browser game preview), the game is **unplayable**: the player sees the PAUSED panel whenever focus is lost, and clicking may not restore capture. Must be verified in a real browser and given a fallback.

### G-4 · Inventory management is declared but not implemented — **missing feature (explicit brief item)**

* `game/types.ts:232-242` declares `{ type: "inventory"; items: UiInventoryItem[] }` and `UiInventoryItem` (`equip|use|attach`).
* `grep inventory src/game/game.ts` → **no emitter**; `grep 'case "' GameApp.tsx` → 9 cases, **no `inventory`**; no `KeyI`/`Tab` inventory handler (`game.ts:180` only uses Tab for `preventDefault`).
* **Impact:** no backpack, no item dropping, no manual attachment swapping. Loot is auto-equipped/auto-applied (`game.ts:tryPickup`, `player.giveLoot`).
* This is scaffolding that "looks done" in the type system but is *not* reachable — exactly the kind of thing that must not be mistaken for a finished feature.

### G-5 · Contracts are partially a no-op — **incomplete feature**

* Rolled at `game.ts:288` (`bounty`/`scavenger`/`recon`/`supply`), progressed via `contractProgress`.
* `game.ts:1368-1370`:
  ```ts
  private updateContractsPassive() {
    // noop placeholder for future timed contracts
  }
  ```
  This is the **only TODO-style comment in the entire `src` tree**.
* `recon` completion is a hardcoded 12 m radius around `(300,-350)` with `y > 40` (`game.ts:1206-1211`) — it ignores which building/POI it is and cannot be completed from the ground.
**Impact:** timed/escort/objective contracts do not exist; recon is brittle; contract XP still pays out (`game.ts:858`).

### G-6 · Weapon customisation and loadouts are absent from the shipped build — **missing feature (explicit brief item)**

* Player always starts with a common `p9` pistol (`player.ts:118`), no presets, no pre-match loadout screen (`Lobby.tsx` has only mode selection + callsign + stats).
* Attachments exist as loot and are auto-installed with random slots when rarity ≥ uncommon (`loot.ts:150-160`), with +50 % mag / -recoil / -spread effects; `viewmodel` renders optics; but **the player can never choose an attachment**.
* `Gunsmith.tsx` (420 lines, 3D weapon preview, camos, per-slot attach picker) and `engine/weaponMesh.ts` exist and are **unreachable and uncompilable** (C-3).

### G-7 · Networked multiplayer exists on the server, not in the game — **missing feature (explicit brief item)**

* Backend: verified working (create/join/sync/poll/leave/quickmatch/ready/start — §5).
* Client: `fetch("/api/multiplayer")` appears **only** in `src/engine/game.ts:557,1562` (dead). The live `GameApp`/`Lobby` never call it; the lobby offers only `solo | duo | squad` with AI squadmates and states plainly at `Lobby.tsx:121`: *"All 59 opposing combatants and any squadmates are AI-controlled. No real players in this build."*
* **Impact:** the brief's "support actual networked multiplayer" is **server-complete, client-missing**. Credit is due for the honesty about bots (the brief's "never represent bots as real players" is satisfied).

### G-8 · Weather is picked per match, not dynamic — **partial**

`game.ts:298-311` resolves `settings.weather` (`random|clear|rain|dusk|fog`) at `startMatch` and calls `sky.setWeather` + `fx.setRain` once. `grep weather game.ts` has no mid-match transition. Rain loop, wind loop, window/lamp emissive adjustment are wired.
**Impact:** "dynamic weather" in the brief is really "per-match random weather"; `engine/atmosphere.ts` (593 lines, day/night + overcast + lightning) suggests v2 intended the real thing.

### G-9 · Contract objective, sound and asset realism — **partial by design**

* **Audio is 100 % procedural WebAudio synthesis** (`game/audio.ts:426` lines: `gunshot`, `reload`, `footstep`, `hitmarker`, `armorCrack`, `zoneWarn`, `explosion`, `chuteOpen`, `startWind/Rain/Engine/PlaneLoop`, `thunder`, `stinger`). There are **no audio assets in the repository at all** (no `public/`, no media files). This is respectable engineering, but "realistic sound" in the brief is approximated, not delivered.
* **No image/model assets either** — every texture and mesh is generated in code (`world.ts` builds buildings, roads, trees via `mergeGeometries` + `InstancedMesh`; `viewmodel.ts` builds the gun model; `weaponsData`+`texture` code generates materials). No favicon, no `public/` directory.

### G-10 · Off-screen combat is faked — **authenticity note**

`game.ts:1349-1366 updateSkirmish()` periodically picks two distant bots, plays a distant gunshot, and applies `20 + rng()*90` damage out of thin air to "thin the lobby". This is a **deliberate simulation short-cut** for performance, not fake players, but it means the alive-count curve is partly scripted rather than emergent.

### G-11 · No WebGL/error fallback — **robustness, severity medium**

`game.ts:98` constructs `new THREE.WebGLRenderer(...)` with no try/catch; `GameApp.tsx:184` constructs `Game` inside `useEffect` with no error boundary. On a machine without WebGL2 / with blocklisted GPU / in a hardened iframe, the result is a **black screen with a dead lobby** and no explanation.
**Fix:** capability probe + graceful "WebGL unavailable" screen; wrap init in try/catch.

### G-12 · `startMatch` re-entry looks safe — (checked, **not** a bug)

`startMatch` (`game.ts:277-300`) resets loot (`loot.spawnAll` → `clear()`), vehicles (`vehicles.spawnAll` → `clear()`), bots (`bots.clear()`), player, contracts, grenades, and **does** call `audio.stopAllLoops()` in the weather block. "REDEPLOY" from `EndScreen` therefore does not leak meshes/loops. Reported here only to record that it was verified and is **not** an issue (avoiding a false positive).

### G-13 · Zone end-state is a 2 m circle, not 0 — **cosmetic/by design**

`Zone` clamps the final radius to 2 (`zone.ts`), so the "final circle" never closes; with 30 dps the last players die to gas. Acceptable, but the brief's "final-circle battles" will usually end in gas rather than a duel. Worth a design pass.

### G-14 · Teammate HUD and revive flows are complete — (checked, **working**)

`hud.teammates` built from friendly bots (`game.ts:1526-1530`), player revive channel 3.5 s (`game.ts:1164-1185`), bot revives of the player via `finishRevivePlayer` (`game.ts:988-996`), bleedout 30 s (`game.ts:801-806`), squad-wipe → defeat, squad-alive → spectate.

### G-15 · Hardcoded HUD fields — **minor**

`game.ts:1533-1534` always emits `hitmark: 0, headshotMark: false`; hitmarkers are delivered by separate `shotHit` events instead. Dead HUD fields invite bugs later.

---

## 8. Front-end / UX findings

| ID | Finding | Evidence | Impact |
|---|---|---|---|
| U-1 | Lobby advertises **"SEASON 01"** but no season/battle-pass system exists | `Lobby.tsx:70` | misleading copy |
| U-2 | No loadout/career/leaderboard tabs; only deploy + settings + callsign | `Lobby.tsx` (236 lines) | brief items missing from the only navigable screen |
| U-3 | Map overlay legend promises `SUPPLY DROP` + `VEHICLE` markers | `MapOverlay.tsx:47-52` | verify `drawMap` actually plots them (`game.ts:1544+` does draw crates/vehicles — **likely fine, unverified visually**) |
| U-4 | `MapOverlay` redraws at 300 ms and calls `game.drawMap(ctx, w, h, true)` | `MapOverlay.tsx:18-30` | works, but the map freezes if `gameRef` is null; no keyboard close when focus is in canvas (M is global — OK) |
| U-5 | Settings modal has no keybinding remap, no sensitivity preview, no audio test | `SettingsModal.tsx:1-107` | brief asks for "settings"; scope is thin but functional |
| U-6 | `react-hooks/refs` lint error: `settingsRef.current = settings` during render | `GameApp.tsx:73` | React 19 concurrent-mode footgun; lint-gated build would fail |
| U-7 | Two `react/jsx-no-comment-textnodes` lint errors | `Gunsmith.tsx:162,214`, `Barracks.tsx:75` | build noise, files are dead anyway |
| U-8 | Death → spectator has no killer card, no damage recap, no spectate target cycling | `GameApp.tsx` / `Hud.tsx` | brief's "death screen" is only the defeat EndScreen |
| U-9 | `EndScreen` shows XP + profile but never shows headshots/contracts/revives (not in `MatchEndStats`) | `EndScreen.tsx:44-52`, `game/types.ts:173-183` | thinner than `engine`'s version (`Overlays.tsx`) intended |
| U-10 | No 404/error page customisation; no favicon | no `public/`, no `not-found.tsx` | polish |

---

## 9. Security summary

| ID | Issue | Severity | Evidence |
|---|---|---|---|
| S-1 | No authentication or session anywhere; identity is a client-generated UUID in `localStorage` (`wc_pid`) | High | `GameApp.tsx:78-84` |
| S-2 | Client-authoritative XP/placement/kills (`xpGained` accepted raw) | High | `matches/route.ts:3-25` |
| S-3 | Any client can overwrite another profile's callsign/settings by id; profile enumeration | Medium | `profile/route.ts:35-53` |
| S-4 | Multiplayer rooms: no auth, player ids self-asserted, anyone can `sync` any room they know the code for | Medium | `mpServer.ts:237-290` |
| S-5 | DB URL + password committed in `drizzel.config.json` | Medium | `drizzel.config.json:5` |
| S-6 | Unbounded `xpGained` → integer overflow/NaN risk in `while (xp >= xpForLevel)` loop if a huge value is posted | Low | `matches/route.ts:38-43` |
| S-7 | No rate limiting on `/api/multiplayer` (room creation) or `/api/matches` | Low | route files |
| S-8 | No CSP/headers; `next.config` is empty | Low | `next.config.js` |

No `dangerouslySetInnerHTML`, no `eval`, no untrusted SQL (drizzle parameterises) — **SQL injection is not an issue**, and that was checked.

---

## 10. Performance & architecture

* **World building is properly engineered**: merged geometries (`mergeGeometries`) for buildings/windows (`world.ts:445,550,1043`) and `InstancedMesh` for trees/bushes (`world.ts:1045,1055`), LOD-ish loot visibility culled to 80 m (`loot.ts:279-286`), HUD emitted at ~12 Hz (`game.ts:1078-1083`), particle/audio loops gated by quality setting. This is well above typical AI-generated quality.
* **Risks:** 59 bots each running a state machine every frame; `updateSkirmish` iterates all bots; `SpatialHash` exists in `engine/math.ts` but **not** in `game/utils.ts`, so v1 collision/loot queries are linear scans. No profiler data exists and I could not run the game, so frame rate is **unverified**.
* **Architecture debt:** two engines, two room backends, three XP formulas, `game`-vs-`engine` type duplication (`Rarity`, `HudState`, `SettingsData`, `KillEntry` all defined twice). Any future work must pick a spine first (see recovery plan decision D1).

---

## 11. What I could NOT verify (stated plainly)

1. **Any visual/gameplay behaviour.** No Chromium in this sandbox and `npx playwright install chromium` failed (`Download failure`). No GPU/WebGL either. Therefore: rendering, lighting, sky, weapon viewmodel animation, hit feedback, AI fighting quality, vehicle handling, parachute feel, FPS/frame-time, memory growth over a match, and the whole of `smoke.mjs` are **unverified**. Every gameplay statement in §7 is a **code trace**, plus executed logic-only tests for weapons/zone/terrain.
2. **Database-backed paths.** No PostgreSQL server here. Verified only the code path and the "offline" responses; `drizzle-kit push` could not reach a DB (and is broken by B-6 anyway). The schema/route reconciliation in A-4/A-5 is from code, not from live rows.
3. **A real production deployment.** Build was validated only after config/font/route/typecheck workarounds in an isolated copy.
4. **Browser-specific concerns** (pointer lock in iframes, AudioContext autoplay policy, WebGL2 support) — reasoned from code and platform knowledge, not observed.
5. **Chronology of v1 vs v2.** Single commit, no history (§3.3).

---

## 12. Root-cause narrative

1. A capable v1 battle-royale was built and wired end-to-end (game + HUD + lobby + progression + API).
2. A **second-generation "engine" rewrite** was started for polish and for the brief's unmet items (loadouts, camos, inventory, buy stations, killstreaks, MP client, atmosphere). It was written module-by-module against an **evolving type model**, leaving 24 dangling imports, duplicated subsystems, and 331 errors. Its screens (`Overlays`, `Gunsmith`, `Barracks`) were written against an API that never landed.
3. The entry point was never switched, so v2 became **invisible dead weight that breaks compilation** while v1 kept working at runtime under `next dev`.
4. The agent's final verification command had a shell-quoting bug (`\x27`), producing the error file. It had already confirmed the DB push and the API smoke tests, so this was very likely **near the end of a verification pass**, not a design failure — but the run ended before the config/build hygiene issues were fixed, which is why the repo as committed does not build.

**Practical consequence:** this is not a "start again" project. It is a working game with a broken build configuration, a large dead second draft, and roughly a quarter of the brief missing from the playable path.
