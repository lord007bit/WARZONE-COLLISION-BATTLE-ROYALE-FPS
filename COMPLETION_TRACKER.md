# COMPLETION TRACKER — WARZONE COLLISION: Battle Royale FPS

Legend: ✅ **Complete** (implemented + reachable; code-traced, runtime unverified) · 🟡 **Partial** (works but thin/incomplete vs brief) · 🟠 **Incomplete** (scaffolded, not reachable/finished) · ❌ **Broken** (implemented but defective) · ⛔ **Missing** (no implementation in the live app) · ⚠️ **Unverified** (cannot confirm without a browser/DB)

"Live" = reachable from `src/app/page.tsx`. "Dead" = unreachable code (see audit §3.2).
As of audit commit `d4925fe`, branch `arena/de0638a4-warzone-collision-battle-royal`.

---

## 1. Build, tooling, repository

| ID | Item | Status | Evidence | Notes |
|---|---|---|---|---|
| BUILD-1 | Production build | ❌ | `next build` → `Failed to load next.config.js … SyntaxError` | next.config.js contains TS (audit B-1) |
| BUILD-2 | Type safety | ❌ | `tsc --noEmit` → 331 errors (all in dead v2) | live `game/` tree: 0 errors (B-3) |
| BUILD-3 | Lint | ❌ | `eslint .` → 5 errors | config parse + 1 real React issue + dead-file JSX (U-6/U-7) |
| BUILD-4 | Dev server boot / page render | ✅ | 200, 11,093 B HTML, 61,999 B CSS compiled | verified with patched config in isolated copy |
| BUILD-5 | Reproducible install | ❌ | no lockfile, no `.gitignore` | caret ranges on `three`/`lucide-react` (B-6) |
| BUILD-6 | DB schema sync | ❌ | `drizzle-kit push` → `drizzle.config.json does not exist` | file is named `drizzel.config.json` (B-6) |
| BUILD-7 | Env configuration | ❌ | `db/index.ts:5-8` throws; no `.env.example` | all APIs 500 without `DATABASE_URL` (B-6) |
| BUILD-8 | Offline/air-gapped build | ❌ | Google Fonts fetch at build time | self-host fonts (B-5) |
| BUILD-9 | Docs | ❌ | README = 2 lines; no setup/controls/architecture | prompt expects a real game, docs irrelevant to gameplay but blocking handoff |
| BUILD-10 | Tests / CI | ⛔ | no test runner, no `test` script, no workflow; only `smoke.mjs` | `smoke.mjs` is a screenshot walkthrough (Q) |
| BUILD-11 | Git history / traceability | ❌ | single commit `d4925fe`, 68 files, all at once | chronology unrecoverable (§3.3) |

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
| GP-25 | Contracts (bounty/scavenger/recon/supply) | 🟡 | rolled `game.ts:288`, progressed; `updateContractsPassive` is a **noop** (G-5); recon hardcoded to one coordinate |
| GP-26 | Supply drops | ✅ | 75 % chance per zone close `game.ts:1330-1340`; crate gives legendary `loot.ts:264-276` |
| GP-27 | Squad down/revive | ✅ | down at `game.ts:801-806`, player revive channel 3.5 s `1164-1185`, bot revive `988-996` |
| GP-28 | Bleedout timer | ✅ | 30 s `game.ts:803`, HUD `bleedout` |
| GP-29 | Solo / Duo / Squad modes | ✅ | `squadSize` 1/2/4, 60 combatants `game.ts:312-320` |
| GP-30 | Bots are never presented as humans | ✅ | explicit lobby disclosure `Lobby.tsx:121`; `isBot` in data model |
| GP-31 | Intelligent bots (loot/rotate/engage/flee/heal/revive/follow) | ✅ | 8+ states `bots.ts:12,273-508`; 3 difficulty tiers `bots.ts:11` | behaviour quality ⚠️ |
| GP-32 | Off-screen combat simulation | 🟡 | `updateSkirmish()` fabricates distant damage `game.ts:1349-1366` (G-10) |
| GP-33 | **Networked multiplayer (playable)** | 🟠 | backend ✅ verified (`create/join/sync/poll`), **no client**: 0 calls from live app (G-7) |
| GP-34 | Matchmaking (quick match) | 🟠 | `mpServer.quickMatch` + `action:"quickmatch"` ✅; unreachable from UI |
| GP-35 | Spectator mode | 🟡 | squad-only fly-cam `game.ts:1406-1420`; no target cycling, no exit control (G-2) |
| GP-36 | Final match resolution / victory | ✅ | `checkMatchEnd` `game.ts:828-838`, `finishMatch` |
| GP-37 | **Correct placement value** | ❌ | off-by-one and `#1` on defeat `game.ts:841-845` (G-1) |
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
| UI-6 | Pause / resume / abandon | 🟡 | works in `combat`/`drop` only (`GameApp.tsx:298`); absent in `infil`/`spectate` (G-2) |
| UI-7 | Tactical map overlay | ✅ | `MapOverlay.tsx`, M toggles |
| UI-8 | Settings (sensitivity/FOV/volumes/quality/weather/invert) | 🟡 | functional; no keybinds, no audio test; DB round-trip broken (A-7, U-5) |
| UI-9 | Death screen | 🟡 | defeat `EndScreen` only; no killer card/damage recap (U-8) |
| UI-10 | Spectator UI | 🟡 | static "SPECTATING <name>" label only (G-2, GP-35) |
| UI-11 | Victory screen | ✅ | `EndScreen.tsx` trophy + "LAST SQUAD STANDING" |
| UI-12 | End-of-match stats | 🟡 | shows elims/damage/time/place/XP; no headshots/contracts/revives (A-5) |
| UI-13 | Progression display (level ring, XP bar, stats grid) | ✅ | `Lobby.tsx` level panel + stat grid |
| UI-14 | Match history | ✅ | last 8 from `/api/profile` + optimistic insert |
| UI-15 | Inventory screen | ⛔ | GP-17 |
| UI-16 | Error/boot screens (WebGL failure, API down) | ⛔ | black screen on WebGL failure (G-11) |
| UI-17 | 404 / favicon / metadata polish | 🟡 | metadata ✅; no `public/`, no not-found page (U-10) |

---

## 6. Backend, data, security

| ID | Item | Status | Evidence |
|---|---|---|---|
| B-1 | `GET /api/health` | ✅ | returns `{ok}`; 500 when DB absent (correct) |
| B-2 | `GET/POST /api/profile` | ✅ | create/update/read + history; offline catch → 200 |
| B-3 | `POST /api/matches` | 🟠 | persists + rollup, but `deaths+1` always (A-4), drops headshots/contracts/revives (A-5) |
| B-4 | `GET /api/leaderboard` | ❌ | file empty → **405** (A-1) |
| B-5 | `POST /api/multiplayer` (create/join/sync/leave/ready/config/start/quickmatch) | ✅ | verified end-to-end via curl |
| B-6 | `GET /api/multiplayer?action=poll` | ✅ | verified: peer positions + event seq |
| B-7 | `GET /api/multiplayer?action=list` | ✅ | route supports it (unused by UI) |
| B-8 | `/api/rooms/[code]/sync` | ❌ | empty → 405; no client (A-2) |
| B-9 | PostgreSQL schema (profiles, matches) | ✅ | `db/schema.ts`; pg pool with dev singleton |
| B-10 | Schema completeness (headshots/contracts/revives/accuracy) | ❌ | missing columns (A-5) |
| B-11 | Migrations | ⛔ | only `push`, and the config filename is broken (B-6) |
| B-12 | Settings persistence round-trip | ❌ | write-only column (A-7) |
| B-13 | Offline progression | ❌ | lost on network failure; `prevIsProfile()` always true (A-8) |
| B-14 | Authentication / session | ⛔ | none; client UUID identity (S-1) |
| B-15 | Server-side stat validation | ⛔ | client-authoritative XP (S-2) |
| B-16 | Rate limiting | ⛔ | none (S-7) |
| B-17 | Duplicate room stores | ❌ | `lib/rooms.ts` (330) dead vs `lib/mpServer.ts` live (A-3) |
| B-18 | Room persistence across restarts | ⛔ | in-memory `globalThis` map (A-10) |

---

## 7. Dead / quarantined code (must not be mistaken for features)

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
| Spectator mode | 🟡 |
| Victory screen | ✅ |
| Progression | 🟡 levels/XP ✅, unlocks/leaderboard ⛔ |
| Settings | 🟡 |
| Save functionality | 🟡 DB ✅, settings round-trip ❌, offline lossy ❌ |

**Tally (38 brief items):** ✅ 18 · 🟡 12 · 🟠 3 · ⛔ 5.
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
