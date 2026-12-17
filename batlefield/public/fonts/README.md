# Self-hosted fonts

These files are vendored so the game builds and renders with **no network
access**. They replace the previous `next/font/google` setup, which required
reachability of `fonts.googleapis.com` during `next build` and therefore broke
offline/air-gapped builds.

| File | Family | Weight | Used for |
|---|---|---|---|
| `black-ops-one-latin-400.woff2` | Black Ops One | 400 | display type (`--font-display`): titles, HUD numerals |
| `rajdhani-latin-400.woff2` | Rajdhani | 400 | body copy (`--font-body`) |
| `rajdhani-latin-500.woff2` | Rajdhani | 500 | labels / secondary UI |
| `rajdhani-latin-600.woff2` | Rajdhani | 600 | semi-bold labels, canvas map text |
| `rajdhani-latin-700.woff2` | Rajdhani | 700 | bold accents |

`@font-face` rules live at the top of `src/app/globals.css`; the CSS variables
`--font-display` and `--font-body` are defined there too. The real family names
are kept (not the hashed names produced by `next/font`) so the canvas-rendered
tactical map can reference `'Rajdhani'` directly.

## Provenance

Extracted from the Fontsource packages `@fontsource/black-ops-one@5.3.1` and
`@fontsource/rajdhani@5.3.1` (latin subset, WOFF2). The packages themselves are
not kept as dependencies — only these files are used.

## Licence

Both families are licensed under the **SIL Open Font License 1.1**. The full
licence texts are reproduced next to the binaries:

- `LICENSE-black-ops-one.txt` — Black Ops One, © 2011 The Black Ops One Project Authors
- `LICENSE-rajdhani.txt` — Rajdhani, © 2014 Indian Type Foundry

The OFL permits bundling and self-hosting, including in commercial products, as
long as the licence accompanies the font files. Do not remove these licence
files when updating the binaries.
