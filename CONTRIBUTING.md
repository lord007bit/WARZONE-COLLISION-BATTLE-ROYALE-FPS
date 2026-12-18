# CONTRIBUTING

How this repository is worked on. It is deliberately strict: the codebase was taken over
mid-development and every guarantee below exists because something broke without it.

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) first — it explains which layer a change
belongs in. [`COMPLETION_TRACKER.md`](COMPLETION_TRACKER.md) records what is actually done
versus claimed.

---

## 1. The quality gate — one command

There is no CI workflow in this repository. `npm run gate` **is** the gate, and every change must
leave it green before it is pushed. Run it from `batlefield/`:

```bash
npm run gate                      # all seven steps, one table, non-zero exit on any red
npm run gate -- --list            # what it would run
npm run gate -- --only test,soak  # a fast loop while iterating
```

It scrubs `DATABASE_URL` for every step, so a passing build can never be a connected database in
disguise, and it prints a summary table rather than the first failure — one glance shows everything
that is red.

| # | Step | Passing means |
|---|---|---|
| 1 | `npx tsc --noEmit` | **zero output.** Strict mode, no `any`, no `@ts-ignore` |
| 2 | `npx eslint .` | **zero output** — no errors *and* no warnings |
| 3 | `npm test` | `All N checks passed across M suites.` |
| 4 | `npm run test:soak` | `All N soak checks passed across 5 match lifecycles.` |
| 5 | `npm run bench` | every row under its budget (a breach fails the run) |
| 6 | `npm run db:roundtrip` | PGlite: schema, migrations, `400`s, legacy hydration |
| 7 | `npx next build` | exit 0 **with `DATABASE_URL` unset** (offline builds are a hard requirement) |

Budget and delivery limits are tested, not remembered: `budget.test.ts` holds each quality tier to
its draw/triangle envelope and measures the real tree against the JS/asset/font caps and **0 audio
files**. `gate.test.ts` runs the gate itself as a subprocess, so `--only`/`--skip` cannot go green
while running nothing.

Optionally, when the change touches the browser path:

- `npm run test:e2e` — needs `npx playwright install chromium`. **If Chromium is missing the
  command skips and says so**; a skip is not a pass, and must not be described as one.

If you cannot run a gate (no database, no browser), say so explicitly in the PR instead of
implying it ran.

---

## 2. Code standards

**Language and typing**

- TypeScript strict. **No `any`, no `@ts-ignore`, no `@ts-expect-error`, no
  `eslint-disable`.** If a type is genuinely unknowable, model it (`unknown` + a parser) —
  `src/lib/validation.ts` and `src/lib/settings.ts` are the templates.
- No non-null assertions (`!`) on values that can legitimately be null; narrow instead.
  (`this.ctx!` inside a method that has just checked `this.ctx` is fine.)
- Prefer `readonly`, `as const` tables and exhaustive `switch` over string literals sprinkled
  through the code.

**Layer boundaries** (enforced by review, not by the compiler)

| Layer | May import | Must not |
|---|---|---|
| `src/game/` (simulation) | `three`, `src/lib/`, other `src/game/` modules | React, `next/*`, DOM-only APIs outside `ensure()`-style guards |
| `src/lib/` (shared domain) | nothing but each other and `src/game/types` | `three`, React, DOM, fetch at import time |
| `src/components/` (UI) | `src/game/`, `src/lib/`, React | pointer-lock/WebGL work that belongs in the engine |
| `src/app/api/` (routes) | `src/lib/`, `src/db/` | `three`, engine internals |

A pure module (no `three`, no DOM) is the default for anything with rules in it: XP,
settings, keybinds, palettes, wire formats, inventory maths. That is what makes `npm test`
possible without a browser.

**Never import from `src/engine/**`.** It is quarantined (see §5).

**Simulation rules that are easy to break**

- Determinism: anything random per match must come from a seeded `mulberry32(seed)`, not
  `Math.random()`. Bots, loot and weather must be reproducible from the room seed.
- Hit boxes, damage, placement and zone timing are gameplay contracts — assert them in a
  suite before changing them.
- AI must never be presented as a human player: rosters, nameplates and the killfeed label
  humans `[HUMAN]` and everyone else as AI.

**Performance rules**

- Nothing on the per-frame path may allocate. Reuse scratch objects (`Vector3` fields,
  out-arrays for queries); `npm run bench` prints the approximate heap delta per tick.
- Proximity queries go through `src/game/spatial.ts`, **except** where measurement says
  otherwise: 60-bot target acquisition at a 140 m radius is measurably slower through the
  hash, and stays a linear scan with a comment saying so. If you add a query, bench it.
- No new `setInterval`/`setTimeout` that outlives a match, no listener without a matching
  removal in `dispose()`, no audio loop without registering it in `AudioEngine`.

**Accessibility rules**

- Every HUD colour comes from the palette (`HUD_PALETTES` in `src/lib/accessibility.ts`), not
  a hard-coded hex, so colourblind presets keep working.
- Every action goes through `src/lib/keybinds.ts` (`held`/`pressed` + `bindingHint`), never a
  hard-coded `KeyW`.
- Gameplay-critical audio events also emit a callout (`CALLOUT_LABELS`) so subtitles can
  carry them.

**Audio rules**

- Route new sounds through a bus (`sfx`, `ambience`, `music`, `ui`) — never directly to
  `destination`, which would bypass the master gain and the limiter.
- Move gains with `setTargetAtTime`, not by assigning `.value` on a running source.
- Recorded cues are optional: add a cue id to `AUDIO_CUES` and fall back to synthesis. The
  shipped manifest is empty, so a missing file must never produce a request or a console
  message.

---

## 3. Adding a test

`scripts/tests/harness.ts` is the whole framework: `suite(name)`, `section(title)`,
`test(name, fn)` (sync or async), `report()`.

1. Create `scripts/tests/suites/<area>.test.ts` with `suite("<area>")` at the top.
2. Import the **shipping** module (`../../../src/...`) — never a copy.
3. Add the file to `scripts/tests/run.ts` so `npm test` picks it up.
4. Prefer assertions that compare against an independent reference (`linearQueryRadius`,
   brute-force loops) or against the published contract, not against a recorded snapshot.

Guidelines: one behaviour per `test()`; a failure message that names the value; no reliance
on wall-clock time or `Math.random()`; async checks are fine (see the audio asset tests) and
`report()` drains them.

---

## 4. Database and migrations

- The schema lives in `src/db/schema.ts`. Drizzle Kit writes SQL to `drizzle/`.
- **Migrations are additive.** New columns carry defaults or are nullable; never rename,
  retype or drop a column that an existing profile may hold. That rule is what lets a
  self-hoster run `npm run db:migrate` on a populated database.
- Workflow: edit the schema → `npm run db:generate` (works offline) → review the SQL →
  `npm run db:migrate` against a real PostgreSQL → verify with `npm run db:push` on a second,
  empty database that both paths agree.
- API rules: validate strictly on the way in (`PayloadReader` + `parseSettingsPatch` /
  `parseLoadouts`, `400` on anything malformed), read leniently on the way out
  (`sanitizeSettings`, `sanitizeLoadouts`) so an older row still loads. Never `as Foo` a
  request body.
- No credentials in the repository. `DATABASE_URL` is read from the environment; the app must
  work with it unset.

---

## 5. The quarantined v2 tree

`src/engine/**`, `src/components/{Barracks,Gunsmith,Overlays,weaponIcon}.tsx` and
`src/lib/rooms.ts` are an unfinished second-generation rewrite.

- They are **excluded** from `tsconfig.json` and `eslint.config.mjs` on purpose.
- They are **not deleted** — they are reference material for Phase 4.
- **Do not import them, wire them up, or re-create their filenames.** New UI takes a
  different name (`Barracks.tsx` → `CareerPanel.tsx`) so the quarantined file can stay put.
- Harvesting an idea is fine (the `SpatialHash` and the audio bus design were re-implemented
  from scratch after reading them); copying a module in is not — its internal API drifted.

When Phase 4 starts, that is a plan change: update `RECOVERY_PLAN.md` first.

---

## 6. Commits and pull requests

- One phase (or one coherent change) per branch and per PR; the branch name is set by the
  environment and must not be renamed.
- Commit messages: imperative subject, then *what* and *why* (not *how*). Reference the task
  id from `RECOVERY_PLAN.md` when there is one.
- A PR description states: what changed, the exact gate results (`tsc`, `eslint`, `npm test`
  counts, build, soak, bench numbers), and — explicitly — **what could not be verified**
  (no browser, no database, no audio device). Understating verification is the one mistake
  this repository cannot afford.

---

## 7. Documentation duties

A change is not finished until the docs match reality:

| If you change… | Update |
|---|---|
| a script, dependency or setup step | `README.md` (Scripts / Requirements) |
| a layer, module or data flow | `docs/ARCHITECTURE.md` |
| a requirement's status | `COMPLETION_TRACKER.md` (with evidence) |
| a file, or add/remove one | `PROJECT_INVENTORY.md` |
| what Phase 4 should do | `RECOVERY_PLAN.md` |

Status symbols are honest, not aspirational: ✅ implemented **and reachable**, 🟡 partial,
🟠 scaffolded, ❌ broken, ⛔ missing, ⚠️ unverified without a browser/database. Anything that
could not be executed keeps its ⚠️ until someone runs it.
