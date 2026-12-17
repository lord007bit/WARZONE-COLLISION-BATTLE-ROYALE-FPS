# Asset credits — `public/assets/`

Every byte the renderer loads at runtime lives in this directory and is served
from our own origin. Nothing is hot-linked: a match works with the network
unplugged once the app itself has booted.

**Total: 9.43 MB across 48 asset files** (45 textures + 3 environments).
That budget is deliberate: the whole Phase 4A look — real PBR surfaces, image
based lighting and a full HDRI sky — costs less than one uncompressed 2K PNG.

## Licensing summary

| Source | Licence | What we ship |
| --- | --- | --- |
| ambientCG (via the `petroulacl/fps-buildings-env-kit` GitHub mirror) | **CC0 1.0** (public domain) | 24 albedo / normal / roughness / AO / metalness maps for 7 families |
| Poly Haven | **CC0 1.0** (public domain) | 3 HDRIs (day, overcast, night), 1024×512 Radiance `.hdr` |
| Generated in-house (`/tmp/proc_tex2.py`, `/tmp/extra_tex.py`, `/tmp/fix_tex.py`) | **ours**, released under the project licence | 21 procedural maps (rock, sand, wood, camo, steel, water normals, foliage cards) |

CC0 needs no attribution, so nothing here is a legal obligation — it is a
courtesy record so a future texture swap can be traced back to its origin.

### Why a GitHub mirror?

`api.polyhaven.com`, `dl.polyhaven.org`, `ambientcg.com` and
`raw.githubusercontent.com` were **not reachable** from this environment (all
four returned `000` on a HEAD probe). `github.com` and `api.github.com` were, so
the ambientCG / Poly Haven sets were read out of
[`petroulacl/fps-buildings-env-kit`](https://github.com/petroulacl/fps-buildings-env-kit)
— a CC0 mirror of the same ambientCG 2K sets and Poly Haven 2K HDRIs — through
the authenticated git-blob API. The upstream provenance of each file is the
ambientCG / Poly Haven asset named below.

## Real PBR sets (ambientCG, CC0)

Each row is one `{family}_{channel}.webp` set. Maps were downloaded as 2K
PNG/JPG, converted to WebP (quality 88–92) and, where a set exceeded ~400 KB,
downsampled to 768 px so the first load stays fast. Albedo is sRGB; every other
channel is linear data (see `src/game/assets.ts` → `textureConfig`).

| Family | ambientCG asset | Channels shipped | Total |
| --- | --- | --- | --- |
| `asphalt` | Asphalt021 | colour, normal, roughness | 541 KB |
| `brick` | Bricks066 | colour, normal, roughness, ao | 454 KB |
| `concrete` | Concrete012 | colour, normal, roughness | 506 KB |
| `dirt` | Ground037 | colour, normal, roughness, ao | 888 KB |
| `grass` | Grass004 | colour, normal, roughness, ao | 891 KB |
| `metal` | Metal063 (weathered painted sheet) | colour, normal*, roughness, metalness | 498 KB |
| `road` | Road001 | colour, normal, roughness | 455 KB |

\* `metal_normal.webp` is procedural (brushed-sheet height field) rather than the
mirror's map, whose exported normal was flat (1.9 KB of uniform data). It is a
low-amplitude detail map, so it adds sheet-metal breakup without fighting the
weathered albedo.

## Environments (Poly Haven, CC0)

| File | Poly Haven HDRI | Size |
| --- | --- | --- |
| `hdri/sky_day.hdr` | `kloppenheim_06_puresky` (clear sky) | 1.18 MB |
| `hdri/sky_overcast.hdr` | `urban_street_01` (overcast) | 1.80 MB |
| `hdri/sky_night.hdr` | `kloppenheim_02_puresky` (night) | 1.38 MB |

Converted from the 2K exports with `cv2` (2× box downsample → 1024×512, Radiance
RGBE). `src/game/pipeline.ts` decodes one of them once, pre-filters it with
`PMREMGenerator` and caches the result per weather condition.

## Procedural maps (generated, no third-party rights)

Built because the quality rule is "real PBR detail, never a flat box": each one
is a tileable spectral-noise / Worley height field turned into albedo, normal,
roughness and AO. Seeds are fixed, so they are reproducible.

| Family | Channels | Notes |
| --- | --- | --- |
| `rock` | colour, normal, roughness, ao | bedding planes + worley cracks, for cliffs and boulders |
| `sand` | colour, normal, roughness | dune fbm + blown ripples, for the tideline |
| `wood` | colour, normal, roughness | six weathered planks with dark seams, for crates and pallets |
| `camo` | colour, normal, roughness | quantised multi-tone blobs + twill weave, for sandbags and fabric |
| `steel` | colour, normal, roughness, metalness | corrugated sheet with rust streaks, for containers and hangars |
| `water_normal` | normal | 18 summed directional waves, scrolled twice by the water shader |
| `foliage_bough` | colour + alpha | pine bough card (branch, side branches, needle fans) |
| `foliage_grass` | colour + alpha | 130 leaning blades in a 256² tuft |

## Not from this directory: everything else you can see

There are **no downloaded `.glb` models** in this build. Every building, cover
prop, tree trunk, boulder and terrain feature is procedural geometry generated
at boot by `src/game/structures.ts`, `src/game/props.ts` and
`src/game/foliage.ts` (bevelled `ExtrudeGeometry`, `LatheGeometry`, sculpted
icosahedra, merged instanced meshes), because the reachable CC0 model packs were
stylised low-poly and would have reproduced the toy-box look Phase 4A exists to
remove. `AssetManager.loadModel()` is wired and tested so Phase 4B can drop real
glTF hero assets in without changing the load path.

Weapon arms, soldier bodies, vehicle hulls and VFX are **Phase 4B** and are still
procedural primitives in this build.

## Full file listing

| File | Size |
| --- | --- |
| `CREDITS.md` | 7 KB |
| `hdri/sky_day.hdr` | 1.15 MB |
| `hdri/sky_night.hdr` | 1.35 MB |
| `hdri/sky_overcast.hdr` | 1.76 MB |
| `textures/asphalt_color.webp` | 298 KB |
| `textures/asphalt_normal.webp` | 183 KB |
| `textures/asphalt_roughness.webp` | 60 KB |
| `textures/brick_ao.webp` | 24 KB |
| `textures/brick_color.webp` | 255 KB |
| `textures/brick_normal.webp` | 167 KB |
| `textures/brick_roughness.webp` | 8 KB |
| `textures/camo_color.webp` | 81 KB |
| `textures/camo_normal.webp` | 34 KB |
| `textures/camo_roughness.webp` | 21 KB |
| `textures/concrete_color.webp` | 265 KB |
| `textures/concrete_normal.webp` | 173 KB |
| `textures/concrete_roughness.webp` | 68 KB |
| `textures/dirt_ao.webp` | 45 KB |
| `textures/dirt_color.webp` | 548 KB |
| `textures/dirt_normal.webp` | 239 KB |
| `textures/dirt_roughness.webp` | 56 KB |
| `textures/foliage_bough.webp` | 34 KB |
| `textures/foliage_grass.webp` | 15 KB |
| `textures/grass_ao.webp` | 100 KB |
| `textures/grass_color.webp` | 465 KB |
| `textures/grass_normal.webp` | 237 KB |
| `textures/grass_roughness.webp` | 89 KB |
| `textures/metal_color.webp` | 270 KB |
| `textures/metal_metalness.webp` | 60 KB |
| `textures/metal_normal.webp` | 120 KB |
| `textures/metal_roughness.webp` | 49 KB |
| `textures/road_color.webp` | 269 KB |
| `textures/road_normal.webp` | 144 KB |
| `textures/road_roughness.webp` | 42 KB |
| `textures/rock_ao.webp` | 37 KB |
| `textures/rock_color.webp` | 70 KB |
| `textures/rock_normal.webp` | 146 KB |
| `textures/rock_roughness.webp` | 12 KB |
| `textures/sand_color.webp` | 26 KB |
| `textures/sand_normal.webp` | 40 KB |
| `textures/sand_roughness.webp` | 4 KB |
| `textures/steel_color.webp` | 25 KB |
| `textures/steel_metalness.webp` | 9 KB |
| `textures/steel_normal.webp` | 17 KB |
| `textures/steel_roughness.webp` | 9 KB |
| `textures/water_normal.webp` | 9 KB |
| `textures/wood_color.webp` | 151 KB |
| `textures/wood_normal.webp` | 313 KB |
| `textures/wood_roughness.webp` | 4 KB |
