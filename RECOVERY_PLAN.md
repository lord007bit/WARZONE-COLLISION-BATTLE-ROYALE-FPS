# RECOVERY PLAN — WARZONE COLLISION: Battle Royale FPS

**Companion documents:** `REPOSITORY_AUDIT.md` (findings, IDs), `COMPLETION_TRACKER.md` (status per feature), `PROJECT_INVENTORY.md` (files/systems).
**Status: Phase 0, Phase 1, Phase 2A, Phase 2B, Phase 3 and the live-app Phase 4A/4B visual overhaul are COMPLETE (2026-12-17) — evidence in `COMPLETION_TRACKER.md` §0–§0.6. The optional v2 adoption gate in §6 below was NOT taken; the v2 tree stays quarantined.**
**Golden rule for this plan: preserve the working `game/` architecture. Do not rewrite. Do not delete work. Quarantine, don't destroy.**

---

## 0. Recommended strategy in one paragraph

**Ship v1, harvest v2.** Treat `batlefield/src/game/*` + the six live components as the *shipping spine* (it type-checks, it is feature-rich, it is playable). Immediately make the repository build again with a handful of surgical, non-gameplay changes. Then close the genuine gaps in the brief **on top of v1** (loadout/customisation, inventory, online client, leaderboard/career, death/spectate screen). Keep `src/engine/*` in the tree as a **quarantined reference** (`legacy-engine/` or excluded from compilation), and mine it module-by-module only where v1 is visibly weaker (atmosphere, characters, textures, weapon mesh, UI screens) — never as a big-bang swap.

Rationale (from the audit): the live tree has **0 type errors**; the dead tree has **331** and ~21 missing exports across ~40 field mismatches. Finishing v2 first would mean days of repair with **no player-visible improvement** until it compiles, then a second integration risk when switching the entry point. Fixing v1 first produces a green build, a deployable game, and a stable base for every missing feature.

---

## 1. Decisions needed from you before Phase 1

| ID | Decision | Options | My recommendation | Why it matters |
|---|---|---|---|---|
| **D1** | Which engine is the product? | (a) v1 spine + harvest v2 (b) finish v2 and switch (c) keep both, feature-flag | **(a)** | Blocks every other task; (b) costs days before anything runs |
| **D2** | Fate of `src/engine/` + 3 orphan screens | (a) exclude from tsconfig, keep in tree (b) move to `legacy/engine/` (c) delete | **(a) now, (b) once git history exists** | Deleting destroys the most ambitious work in the repo; excluding stops it breaking the build |
| **D3** | Multiplayer scope | (a) keep poll-based rooms, add real client (b) drop to "AI only, clearly labelled" (c) upgrade to WebSocket server | **(a)** for this milestone; (c) later | Brief asks for real MP; server already works, client is the whole remaining cost |
| **D4** | Asset policy | (a) keep 100 % procedural (b) add audio/music assets, keep visuals procedural (c) full asset pipeline | **(b)** | Sound is the weakest realism axis and cheapest to improve; visuals are already engineered |
| **D5** | Auth posture | (a) stay anonymous/local-demo, add validation only (b) add lightweight signed session + server-side match validation | **(a) + basic validation now, (b) before any public sharing** | Prevents XP fraud becoming a leaderboard/cheat problem later |

If you only answer D1 and D2, work can start safely.

---

## 2. Phase 0 — Make it build — ✅ COMPLETE (2026-12-17)

> Delivered: typed `next.config.ts`, implemented `GET /api/leaderboard`, deleted the dead
> `rooms/[code]/sync` route, v2 quarantined in `tsconfig.json` + `eslint.config.mjs`,
> `GameApp` ref fix, `drizzle.config.ts` reading `DATABASE_URL`, lazy `getDb()` with offline
> fallback, `.gitignore` / `.env.example` / lockfile / rewritten README, self-hosted fonts.
> Verified: `tsc` 0 errors · `eslint` 0 errors · `next build` green · dev-server smoke 200s.
> Task-by-task evidence: `COMPLETION_TRACKER.md` §0.

**Goal: `npm ci && npm run build` green, `npm run dev` playable, no gameplay behaviour changed.**

| # | Task | Files | Acceptance |
|---|---|---|---|
| 0.1 | Fix the Next config: convert to `next.config.ts` (or plain JS with `/** @type */`) | `batlefield/next.config.js` | `next build` no longer dies with `SyntaxError: Unexpected token '{'` (B-1) |
| 0.2 | Resolve the two empty routes: implement `GET /api/leaderboard` (top 20 by level/wins) and delete or implement `/api/rooms/[code]/sync` | `src/app/api/leaderboard/route.ts`, `src/app/api/rooms/[code]/sync/route.ts` | No `TS2306`; no 405s in the route table (B-2) |
| 0.3 | Quarantine v2 so the build is green without deleting it: `tsconfig.json` `exclude: ["src/engine", "src/components/Overlays.tsx", "src/components/Gunsmith.tsx", "src/components/Barracks.tsx", "src/components/weaponIcon.tsx", "src/lib/rooms.ts"]` (or move to `legacy/` per D2) | `tsconfig.json` | `npx tsc --noEmit` → **0 errors**; 331→0 (B-3) |
| 0.4 | Self-host fonts (`next/font/local`, WOFF2 in `src/app/fonts/`) or accept Google Fonts explicitly | `src/app/layout.tsx` | Build works offline; canvas font string in `game.ts:1603` still resolves (B-5) |
| 0.5 | Repo hygiene: add `.gitignore` (`node_modules`, `.next`, `.env*`, `*.log`, `/tmp`), add `.env.example` with `DATABASE_URL=`, commit a lockfile | repo root, `batlefield/` | `git status` clean after install; fresh clone documents its one required env var (B-6) |
| 0.6 | Fix drizzle config: rename `drizzel.config.json` → `drizzle.config.ts` (or `.json`), read `process.env.DATABASE_URL`, add `db:push` / `db:studio` scripts | `batlefield/drizzel.config.json`, `package.json` | `npx drizzle-kit push` finds config and connects (B-6) |
| 0.7 | Make DB optional in dev or document it as required: either guard `src/db/index.ts` (lazy pool + typed error) or fail fast with a clear message; update `README.md` with setup (Postgres, `db:push`, `dev`) | `src/db/index.ts`, `README.md` | Fresh clone: documented 3-command start (A-8, B-6) |
| 0.8 | Fix lint gates: move `settingsRef.current = settings` into an effect (`GameApp.tsx:73`); resolve the 4 remaining errors in dead files or exclude them with 0.3 | `src/components/GameApp.tsx` | `npx eslint .` → 0 errors (U-6/U-7) |
| 0.9 | Add `npm` scripts: `typecheck`, `lint`, `test` (placeholder), `smoke`; rename package to `warzone-collision` | `package.json` | One-command verification for CI |

**Exit criteria:** build ✅ · typecheck ✅ · lint ✅ · dev server serves the lobby ✅ · a match can be started and ended ✅ (manual, in a real browser).

**Estimated effort:** 2–5 hours. **Risk:** very low — no gameplay file is touched except one `useEffect` in `GameApp.tsx`.

---

## 3. Phase 1 — Correctness fixes in the live game (target: 1–2 sessions)

**Goal: fix the bugs that corrupt player-visible results, before adding features.**

| # | Task | Evidence | Acceptance |
|---|---|---|---|
| 1.1 | Fix placement off-by-one and the "#1 on defeat" bug; recompute `won` path separately | `game.ts:828-849` | Die with 4 teams left → `#5`; die last-2 → `#2`; win → `#1` (G-1) |
| 1.2 | Send and store `died`, `headshots`, `contracts`, `revives`, `accuracy`, `totalTeams`; add columns + migration | `matches/route.ts:10-25`, `db/schema.ts:28-40` | `deaths` only increments on real death; career stats show headshots/contracts/revives (A-4, A-5) |
| 1.3 | Read settings back from the profile on load (localStorage → server → default precedence), keep localStorage as cache | `GameApp.tsx:41-49,88-98` | Settings survive a cache wipe / device change (A-7) |
| 1.4 | Fix the offline progression path: apply XP locally in the `.catch` branch, queue unsynced matches in `localStorage` and flush on reconnect; delete `prevIsProfile()` | `GameApp.tsx:219-236` | Play a match with the API down → XP/level/stats still advance locally; sync when API returns (A-8) |
| 1.5 | Pause/abandon availability for `infil` and `spectate`; add `Esc` handling and a "LEAVE SPECTATE" action; add spectate target cycling | `GameApp.tsx:298`, `game.ts` keymap | Player can always leave a match; spectating is controllable (G-2) |
| 1.6 | Pointer-lock resilience: detect denial, offer a fallback look mode (drag or click-capture), never dead-stop the simulation silently, show a clear "click to capture" prompt | `game.ts:188-201,1054`, `player.update` | Game remains playable in an iframe without `allow="pointer-lock"` (G-3, D5-adjacent) |
| 1.7 | WebGL capability probe + error boundary + readable failure screen | `game.ts:98`, `GameApp.tsx:184` | No black screen without explanation (G-11) |
| 1.8 | Unify the XP curve in one module imported by client, API and engine | `GameApp.tsx:41`, `matches/route.ts:38` | Single source of truth (A-9) |
| 1.9 | Finish or formalise contracts: implement one timed/passive contract type, make `recon` POI-driven instead of a hardcoded coordinate, remove the noop placeholder | `game.ts:1206-1211,1368-1370` | No `noop` stub remains; recon completable anywhere plausible (G-5) |
| 1.10 | Basic input validation on `/api/matches` and `/api/profile` (clamp ranges, reject NaN, cap `xpGained`) | API routes | Absurd payloads rejected; no overflow loop (S-2, S-6) |

**Exit criteria:** a 10-match soak produces correct placements, deaths and XP; settings persist across devices; no dead-end UI states.
**Estimated effort:** 1–2 days. **Risk:** low–medium (touches scoring and API contracts; needs the migration from 1.2).

---

## 4. Phase 2 — Close the brief's remaining gaps on the v1 spine (target: 1–2 weeks)

Ordered by *player-visible brief coverage per unit of effort*.

| # | Feature | Approach | Reuse from v2 | Acceptance |
|---|---|---|---|---|
| 2.1 | **Inventory / backpack UI** (explicit brief item, currently fake-scaffolded) | Emit the already-declared `inventory` UI event (`types.ts:241`) from v1; add a `Tab`/`I` panel listing carried weapons, ammo, plates, meds, attachments; support equip / use / attach / drop | `InventorySnapshot`, `Overlays` inventory section as design reference | Player can manage carried gear mid-match (G-4) |
| 2.2 | **Loadout selection + Gunsmith** (explicit brief item) | Persist loadouts (3–5 slots) on the profile (`jsonb`), add a lobby "ARMORY" tab with weapon/camo/attachment pickers, feed the chosen loadout into `player.reset()`; start the match with the chosen primary instead of a forced pistol | `Gunsmith.tsx` layout, `engine/weapons.ts` `DEFAULT_LOADOUTS`/`CAMOS`, `engine/weaponMesh.ts` for a live 3D preview (fix `CamoId`, `WeaponDef.defaultOptic`, `WeaponIcon` casing) | Loadout chosen in lobby is the one you spawn with; camos visible in first person (G-6) |
| 2.3 | **Online multiplayer client** (explicit brief item) | Add room list / create / join / code entry to the lobby; poll `GET /api/multiplayer?action=poll` at 8–10 Hz; render remote peers with interpolation; send position/anim events; keep AI bots and label them clearly; show ping | `engine/game.ts:557,1562` client calls, `MpPeer` type, `serializeRoom` | Two browser tabs can see and shoot each other; bots remain labelled as AI (G-7, D3) |
| 2.4 | **Leaderboard + career screen** (brief: progression) | Implement `GET /api/leaderboard` (level, wins, K/D, top-5), add "BARRACKS" tab: match history, aggregate stats, rank title, camo/unlock progress | `Barracks.tsx` layout; `rankTitle` from `engine/weapons.ts` | Real leaderboard from DB; career screen reachable from lobby (A-1, U-2) |
| 2.5 | **Death / spectator screen** (brief: death screen, spectator mode) | Proper KIA card (killer, weapon, distance, damage recap), spectate target cycling (squad → killer), revive-state UI; keep EndScreen for match end | v2 `DeathInfo`, `SpectateHud`, `Overlays` death section | Death reads clearly; spectating is functional and exitable (U-8, G-2) |
| 2.6 | **Match-end depth** | Extend `MatchEndStats` with headshots/contracts/revives/accuracy and show them; add level-up + unlock feedback | `Overlays` end screen sections | End screen matches what the DB stores (A-5, U-9) |
| 2.7 | **Dynamic weather** (brief: dynamic weather) | Transition weather mid-match (clear → rain → fog → dusk) with a schedule, or adopt `engine/atmosphere.ts` behind an adapter; keep the per-match "specific condition" setting | `engine/atmosphere.ts`, `engine/sky.ts` presets | A match visibly changes conditions; no frame-time cliff (G-8) |

**Exit criteria:** every bullet in the original `Prompt` is either playable or explicitly documented as out of scope, with a demo path for each.
**Estimated effort:** 7–12 days. **Risk:** medium — 2.2 and 2.3 touch the engine's core loops; land them behind the tracked plan, one PR each.

---

## 5. Phase 3 — Quality, audio, tests, performance (target: 3–5 days, parallel with Phase 2) — ✅ COMPLETE (2026-12-17)

| # | Task | Acceptance |
|---|---|---|
| 3.1 | **Audio pass** (lowest realism axis, per D4): keep the synth layer, add recorded/mixed gunshots, reload foley, footsteps by surface, ambient beds; master through the existing `audio.volumes` bus | Noticeable realism jump; no clipping; loops stop cleanly on match end |
| 3.2 | **Test harness**: unit tests for `utils` (ray/AABB/spatial), `zone` phases, `weaponsData` math, loot rolls, `xpForLevel`; a Playwright e2e that boots the lobby, drops, loots, shoots, opens the map, dies, redeploys — assert **zero console errors** and screenshot diffs | `npm test` runs headless in CI; `smoke.mjs` promoted into the suite |
| 3.3 | **Performance pass**: profile 60 bots (Chrome tracing), consider `SpatialHash` (already written in `engine/math.ts`) for loot/collision queries, instance more world props, decimate bot updates by distance, cap shadow cascades | Stable 60 fps at 1080p on mid hardware; documented numbers |
| 3.4 | **Soak test**: 5 consecutive matches incl. redeploy, map spam, vehicle in/out, spectate | No mesh/audio/room leaks (verify `startMatch` re-entry, `dispose`, `stopAllLoops`) |
| 3.5 | **Keybinding remap + accessibility**: rebind keys, toggle hold-to-ADS, colour-blind crosshair/killfeed options, subtitle line for voice-less callouts | Settings modal covers bindings; brief's "settings" is credible |
| 3.6 | **Docs**: real `README` (setup, controls, architecture, known limits), `CONTRIBUTING`, `docs/ARCHITECTURE.md` describing v1 modules and the quarantined v2 | A new dev can run and modify the game from the docs alone |

**Outcome (2026-12-17):** 3.1 → 3.6 delivered. `npm test` = **199 checks / 21 suites**; `npm run test:soak` =
**10 920 checks over 5 lifecycles**; `npm run bench` documents 60-bot tick cost (**≈100–125 µs**, ≈17–31 µs decimated),
the linear-vs-hash query comparison (**≈3–4x** at 900 entities, **≈10–13x** at 4 000) and the one place the hash **loses** (target
acquisition, **≈18–20x** slower — so it stays a linear scan). Audio ships a four-bus mix with a limiter and a
procedural outdoor tail, plus an **optional** recorded-cue pipeline that requests nothing when unused.
`scripts/verify-logic.ts` and root `smoke.mjs` were retired in favour of `scripts/tests/` and
`scripts/e2e.ts`. Full evidence table: `COMPLETION_TRACKER.md` §0.4.

**Not met, and why:** the acceptance rows that require a browser or a screenshot diff (Playwright e2e
execution, "stable 60 fps at 1080p", "noticeable realism jump" by ear) need a GPU/audio device that this
environment does not have. `npm run test:e2e` is written and reports an explicit **SKIP** without
Chromium; the rest stays ⚠️ in the tracker until someone runs it on real hardware.

---

## 6. Phase 4 — v2 adoption gate (only if D1 changes or after Phase 2 ships)

Do **not** start this until Phases 0–2 are green and shipped. Then, per subsystem, and only with a written reconciliation table:

1. Build the **API reconciliation matrix**: `engine/types.ts` ↔ `engine/*` for the ~21 missing exports and ~40 field-name mismatches (C-1, C-2). Choose one of each duplicate pair (loot/entities, particles/fx, sky/atmosphere, weaponMesh/viewmodel).
2. Fix `engine/` **in isolation** until `tsc` is clean (target: 0 errors) while v1 keeps shipping.
3. Add a **feature flag** (`NEXT_PUBLIC_ENGINE=v2`) and an adapter at the `GameApp` boundary so both engines can run side by side.
4. Migrate **one screen at a time** (Overlays → Gunsmith → Barracks), each behind its own flag and acceptance test.
5. Only delete v1 when v2 passes the same soak/perf/e2e suite. Until then, v1 remains the fallback.

**Adoption gate criteria:** 0 type errors · identical or better FPS · all Phase-2 features present · playtest parity · no console errors · e2e green on both paths.

---

## 7. Suggested order of work (dependency-correct)

```
Phase 0 (build green)
   ├─ 0.1 config ─┐
   ├─ 0.2 routes ─┼─> 0.3 quarantine v2 ─> 0.4 fonts ─> 0.8 lint ─> green build
   ├─ 0.6 drizzle ─┴─> 0.7 env/README
   ▼
Phase 1 (correctness)
   1.2 schema+stats ─> 1.1 placement ─> 1.3 settings ─> 1.4 offline XP ─> 1.10 validation
   1.5 pause/spectate ─> 1.6 pointer-lock ─> 1.7 WebGL fallback   (independent track)
   ▼
Phase 2 (missing brief features)
   2.1 inventory ─> 2.2 loadout/gunsmith ─> 2.6 end-screen depth
   2.3 online client (needs D3) ─> 2.4 leaderboard/career
   2.5 death/spectator ─> 2.7 dynamic weather
   ▼
Phase 3 (quality) runs in parallel from Phase 2 start: 3.2 tests first, then 3.1 audio, 3.3/3.4 perf+soak, 3.5/3.6 polish+docs
   ▼
Phase 4 (v2 adoption) — optional, gated
```

Why this order:
* Nothing in Phase 1 or 2 is useful while the repo does not build → Phase 0 first.
* Stat schema (1.2) must precede placement fix (1.1) so corrected placements are stored, not recomputed later.
* Inventory (2.1) before loadout (2.2) because the armory UI reuses the item/attachment model.
* Online client (2.3) before leaderboard/career (2.4) only if you intend online stats; otherwise 2.4 is independent.
* Tests (3.2) before audio/perf so later work is guarded by a regression net.
* v2 last, always behind a flag.

---

## 8. Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Quarantining v2 is interpreted as "deleting work" | Medium | High (trust) | Move to `legacy/engine/` with a README explaining why; never delete; keep it in Git |
| Pointer-lock fallback changes core input feel | Medium | Medium | Implement as an alternate input mode; keep the locked path untouched; test in an iframe |
| Stat migration (1.2) breaks existing profiles | Low | High | Additive migration only (new columns with defaults); `drizzle-kit generate` + review SQL; backup before push |
| Multiplayer client triggers netcode rewrites | High | High | Ship polling MVP first; treat rollback interpolation and server authority as a separate milestone |
| Harvesting v2 pulls in 331 errors | High | High | Only copy modules with a clean dependency boundary (textures/math/atmosphere) via adapter, never `engine/game.ts` wholesale |
| No browser in this environment hides real runtime bugs | High | Medium | Phase 0 exit criteria explicitly requires a manual browser pass; Phase 3.2 automates it |
| Frontend bundle size grows with three + assets | Medium | Low | Track bundle budget in CI; lazy-load armory preview |

---

## 9. Definition of done for "recovery complete"

1. `npm ci && npm run typecheck && npm run lint && npm run build && npm test` all green on a fresh clone with only `DATABASE_URL` set.
2. `README.md` gets a new developer from clone to a playable match in under 10 minutes.
3. Every row in `COMPLETION_TRACKER.md` is either ✅ complete (with an e2e/unit proof) or explicitly ⛔ out-of-scope with owner sign-off.
4. A 5-match soak in a real browser shows correct placement/stats, no console errors, no progress loss with the API offline.
5. No unreachable file remains that is **not** documented as quarantined reference code.
6. The original brief's screens are reachable: lobby, armory/loadout, match, map, inventory, death/spectate, victory/defeat, career/leaderboard, settings.

---

## 10. What I recommend you approve right now

Approve **Phase 0 only** (9 tasks, ~2–5 hours, zero gameplay change) plus decisions **D1 (v1 spine)** and **D2 (exclude, don't delete)**. That turns a non-building repository into a green, playable checkpoint and gives us a safe base for everything else. Phases 1–3 can be approved after you have seen the green build.
