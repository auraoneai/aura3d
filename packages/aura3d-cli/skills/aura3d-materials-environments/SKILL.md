---
name: aura3d-materials-environments
description: "Chooses and verifies surface looks and lighting environments: built-in `material.*`, `environments.*`, `sky.dayNight`, `weather`, and `water` first, then licensed local textures or HDRIs admitted with `assets add --type texture`, with seam, PBR-channel, and visual-QA checks. Use when a route needs a material, texture set, PBR maps, HDRI or IBL, skybox, night or daytime sky, rain, snow, water, or KTX2 textures."
when-to-use: Choosing or fixing surfaces, skies, HDRI lighting, weather or water for a route.
compatibility: [real-gpu]
related-skills: [aura3d-art-direction, aura3d-retexture, aura3d-assets, aura3d-performance]
---

# Aura3D materials and environments

Order is fixed: looks/biomes/env presets first, then built-ins, then a licensed local file, then a generated plate as a candidate. There is no catalog search for textures or HDRIs today, so `assets search` will not find them. Shared rules live in [../aura3d-core/references/boundaries.md](../aura3d-core/references/boundaries.md). No texture or model admitted: [procedural recipes](https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md) 9, 11, 12, 13 and 15 cover vertex-colour terrain, PBR metal under `environments.neutral`, `material.custom` water, `sky.preetham`, and emissive plus bloom; shader graphs use `material.node`.

## Look target

Most scenes need no per-file HDRI at all: `looks.preset(<genre>)` already supplies environment light, sky/background, fog and grade — pick it from the recipe row in `../aura3d-art-direction/references/look-recipes.md` and only descend into manual environments when the look cannot express the mood.
A look takes overrides (a catalogued `hdri` id, environment intensity and rotation, key, rim, fog, grade, post) and the app changes light,
environment, fog and post at runtime: [look overrides, HDRI ids and runtime setters](references/look-overrides.md).
The full list of looks, materials, lights, skies, world systems and effects, with one line each, is the
[rendering guide](https://github.com/auraoneai/aura3d/blob/main/docs/rendering/README.md).

## Establish the contract

1. Run `npx @aura3d/cli@latest --help` and read the `assets add` line and its
   `--type texture|environment` option.
2. Read `src/aura-assets.ts` and `aura.assets.json`. Map slots take typed
   `assets.<key>` refs only, never a URL string.
3. Everything here ships from `@aura3d/engine` (`material`, `environments`,
   `sky`, `weather`, `water`, `world`, `surfaces`, `lights`, `shadows`,
   `looks`). The Node-side material and HDRI validators (names such as
   `validateGameReadyMaterialPreset`, `inspectProductionHDR`) live in
   `packages/engine/src/devtools/` and are not exported from the root or the
   `@aura3d/engine/devtools` subpath, so do not import them from a project;
   use the capture checks below.
4. Benchmark mode: `npm install && npm run build`, then stop.

## Procedure

Step 1, presets (always try first):

0. Looks and biomes: a core look (`looks.preset("outdoor-day" | "golden-hour" | "night-city" | "product-studio" | ...)`), an NPR look (`moebius-ink`, `engraving-hatch`, `comic-halftone`, `sumi-e-wash`, `anime-cel`, `ps1-retro`, `oil-impasto-strokes`) or an optical daylight look (`after-rain-white` .. `after-rain-loch`, `sunfall-cinema`); `world.biome(<id>)` supplies sky, fog, sun and post as one unit. NPR and optical looks return a `postPass` for `app.post.addPostPass(...)`.
1. Materials: `material.pbr(...)` / `material.physical(...)`, then the named presets (`material.metal`, `material.glass`, `material.rubber`, `material.fabric`, `material.brushedMetal`, `material.ceramic`, `material.matteClay`, `material.clearcoatPaint`, `material.carPaint` with `flakes: true`, `material.emissive`), microstructure presets (`material.damascusSteel`, `material.anodizedTitanium`, `material.asphalt`, `material.patina`, `material.carbonFiber`, `material.brick`, `material.marble`, `material.bark`, `material.sandRipples` and more), character surfaces (`material.subsurface`, `material.velvet`, `material.hairKajiyaKay`, `material.furShells`, `material.realisticEye`), tiling and wear (`material.hexTile`, `material.wearLayer`, `material.chippedPaint`), wet urban surfaces (`surfaces.wetPavement`, `surfaces.wetCarPaint`, `surfaces.wiperGlass`, `surfaces.weatheredFacade`, `surfaces.interiorWindow`) and TSL colour nodes (`material.damascusNode` .. `material.hologramNode`). `material.presets()` lists specs.
2. Environments, lights and shadows: `environments.studio`, `environments.materialLab`,
   `environments.productHero`, `environments.nightCinematic`,
   `environments.metalStudio`, `environments.glassStudio`, or
   `environments.forMaterial("metal" | "glass" | "product" | "studio")`.
   Metal and glass that must read: [metal-glass](references/metal-glass.md) (`material.studioMetal`, `material.studioGlass`, softbox).
   Area and extracted lights: `lights.area` (rect, tube, disc, sphere), `lights.fromEnvironment`. Shadows: `shadows.contact`, `shadows.vsm`, `shadows.atlas`, `shadows.rayTraced`; `shadow: true` also works on `lights.area`, `lights.rect` and `lights.softbox`. Indirect light: `effects.visibilityBitmaskAO()`, `effects.globalIllumination()` (ray-traced probes; size `probeGrid` to the room), `lighting.radianceCache`, `lighting.bakeLightMap` (static rooms), `effects.voxelReflections`. Use one of the GI nodes, not all. Many lights: `lighting.clustered`.
3. Outdoor, water, sky, vegetation and weather:
   - **Water:** `world.water` (Sierra spectrum by default; `mode: "oceanFFT" | "stylized" | "classic"`), `effects.underwater()`, `world.underwater()`, `water.surface(...)`.
   - **Sky, space, fire:** `sky.hillaire({ planet: "earth" | "mars" | "titan" })`, `sky.stylised(...)`, `sky.aurora()`, `sky.nebula()`, `effects.fire(...)`, `sky.dayNight({ hour })`, and `sky.gradient({ horizon, mid, zenith, sun: { glow } })` (not a custom dome). Volumetric clouds with ground shadows: `world.clouds({ style: "cumulus" | "stratus" | "anvil" | "stylised", coverage })` or `sky.hillaire({ volumetricClouds: true })`; add `aerialPerspective: true` for distance haze (off by default). Painted clouds: `sky.stylised`.
   - **Vegetation, ground and weather:** `world.tree({ species, season })` (a scene node; `.geometry` and `.materials` are also exposed), `world.forest()`, `world.pcg(...)`, `world.flowerMeadow()`, `world.understory()`, `world.aeolianSurface()`, `world.snowCover()`, `world.erodeHeightfield()`, `effects.lensRain()`, `effects.lightning()`, `weather.precipitation(...)`, `weather.wetGround(...)`. Surfaces that react to runtime nodes: `world.interactiveGrass({ trampleBy })`, `world.groundTrail({ mode, trampleBy, rutsBy, follow })`, `world.paintSurface({ splatBy })`, `effects.tireTrails({ wheels })`. Also `world.waterfall()`, `effects.tornado()`, `weather.rain({ occluded: true })`. All are plain `scene().add(...)` nodes and need no flag. Strata, caustics, god rays, beams: [visual helpers](references/visual-helpers.md).
4. Choosing values: [material values](references/material-values.md) (paint, chrome, glass, tyres; never lower specular, A13), then the
   named builders above (car paint `material.clearcoatPaint`, thin glass `material.glass`, brushed metal `material.brushedMetal`); `GAME_READY_MATERIAL_PRESETS` in
   `packages/engine/src/devtools/materials/MaterialValidation.ts` is a source
   reference for values, not an import.

Step 2, a licensed local file (Poly Haven or another CC0 / CC-BY source you
downloaded yourself):

5. Admit each map and each HDRI as a texture:

   ```sh
   npx @aura3d/cli@latest assets add ./textures/oak_diff_2k.jpg --name oakBase --type texture --license CC0-1.0 --source-page <page> --author "<author>"
   npx @aura3d/cli@latest assets add ./hdri/night_1k.hdr --name nightSky --type texture --license CC0-1.0 --source-page <page> --author "<author>"
   npx @aura3d/cli@latest assets typegen
   ```

   Use `--type texture` for HDRIs too: `environments.hdri({ texture })` only
   accepts a texture-typed ref, and an `--type environment` ref fails to
   type-check there. Radiance `.hdr` and OpenEXR `.exr` both work for IBL; pick an
   EXR part or layer with `exr: { part, layer }`.
6. Wire maps into one material: `texture` (base color), `normal`,
   `roughnessMap`, `metalnessMap`, `occlusionMap`, `emissiveMap`, with
   `texTransforms` for tiling. Wire the sky with
   `environments.hdri({ texture: assets.nightSky, intensity, rotation })` and an
   optional sharper `reflectionTexture`.
7. Reject a PBR set that is missing roughness or metalness data where the
   role expects PBR (metal, painted, or product surfaces). Do not invent the
   missing map with a flat color and call it PBR.

Step 3, a generated plate (optional, from an image skill outside Aura3D): keep
it under `artifacts/`, admit it with `--quality candidate`, and label the
route `prototype` until the checks below pass.

Checks (all steps):

8. HDRI file: it must be a Radiance `.hdr` with a 2:1 aspect ratio (check with
   `file` or an image viewer before `assets add`); `assets add` records the
   hash, and `assets validate` fails on a missing or changed file. Watch the
   console for memory and PMREM warnings on the first load.
9. Equirect seam: capture the sky at a yaw that puts the left and right edge
   in frame and confirm no visible seam. `environments.hdri` renders a
   procedural studio fallback first and swaps in the HDRI after load, so
   judge only frames where diagnostics report `iblPixelBacked` true.
10. Tiling: capture a surface at a texture scale that repeats the map at least
    3 times and confirm no visible seam or mirrored repeat.
11. On material showcase scenes, `structuralQA.material(nodes)` reports
    `ok` plus per-class structural-name checks (nodes named like
    chrome/glass/rubber actually present). These are diagnostics only —
    acceptance comes from the captured frames.
12. KTX2: `.ktx2` files are accepted by `assets add --type texture`, and
    renderer coverage exists only for selected tested cases. Keep a
    PNG/JPG fallback, and make no compression or memory claim without a
    route-level capture.
13. Screenshots (normal mode only) run through `npm run test` on a remote
    runner, never local Playwright or GitHub Actions (`RUN_ID=mat-1
    SPECS="tests/browser/<route>.spec.ts" tools/remote-acr/run.sh` in the
    Aura3D repository). Hand the claim label to `aura3d-evidence-review`.

14. Custom shaders (`material.custom`): write linear light, use
    `#include <colorspace_decode>` with `toneMapping: "none"` for authored hex
    colours, take hash/noise/sky/fog from the `a3d_*` chunks, and keep every
    `pow`, `normalize`, `sqrt` and divide NaN-safe —
    [custom shader chunks](references/custom-shader-chunks.md).

## Look-dev loop

Run `@aura3d/mcp` `material_preview` (Three Lights Check: Afternoon Sun, Backlight, Dusk) plus `compare_takes` / `screenshot_compare` (lighting, grade & reflection diff) or `aura3d materials preview` + remote capture (`aura3d-art-direction`) and `aura3d look lint`. Judge only frames where `iblPixelBacked` is true; re-check seams at another yaw. One change per round.

## Stop and report

- No built-in matches and no licensed file is available: stop, label the look
  `prototype`, and say a texture or HDRI source is needed. Do not fetch a URL
  you have not verified, and do not claim a catalog texture exists.
- License or source page is unknown: do not admit the file.
- The HDRI is not 2:1, has a seam, or never reaches `iblPixelBacked`: report
  it and keep the built-in environment.
- A PBR role is missing roughness or metalness: reject the set.
- A custom-shader colour looks grey or the frame goes black on a real GPU: fix the colour contract or the NaN source; do not pin post off.
- Any check above was not run: the route is `prototype`, not release.

## References

- [Rendering guide: every look, material, light, sky and effect](https://github.com/auraoneai/aura3d/blob/main/docs/rendering/README.md)
- [Custom shader chunks](references/custom-shader-chunks.md)
- [Material values for imported GLBs (A11 to A13)](references/material-values.md)
- [Shading models and texture slots](https://github.com/auraoneai/aura3d/blob/main/docs/api/parity-shading-models.md)
- [Textures, render targets and PMREM](https://github.com/auraoneai/aura3d/blob/main/docs/api/parity-textures-render-targets.md)
- [Material validation source](https://github.com/auraoneai/aura3d/blob/main/packages/engine/src/devtools/materials/MaterialValidation.ts)
- [HDRI environment source](https://github.com/auraoneai/aura3d/blob/main/packages/engine/src/devtools/environments/HDRIEnvironment.ts)
- [Sky, weather, and water browser harness](https://github.com/auraoneai/aura3d/blob/main/tests/browser/d3-atmosphere-water-harness.ts)
