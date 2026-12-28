# Rendering in Aura3D

Everything that decides what a frame looks like: look presets, materials, lights and shadows, environments and skies,
post-processing and VFX, world systems (terrain, water, vegetation, weather, cities, space), surfaces, textures, shader
graphs and TSL, procedural geometry, and the renderer itself. Every name on this page is exported by `@aura3d/engine`
today; the tables are built from the export surface, so each row is a real call.

## How rendering is organised

- **One app owns the renderer.** `createAuraApp(target, { scene })` mounts a scene, creates the renderer, camera and frame
  loop, and compiles every node you add. You do not create a renderer, scene graph or loader by hand.
- **Scene code is declarative.** `scene().add(...)` takes nodes from the namespaces below. Most builders return a node you
  add directly, including every visual `world.*`, `weather.*` and `effects.*` builder; those that own a simulation also
  expose it as `.handle`. A few return something else: post passes go to `app.post.addPostPass(...)`, `{ nodes }` results
  are added with `scene().addMany(result.nodes)`, and the world director commands (`world.snapshot`, `world.restore`,
  `world.resetDeformations`, `world.layers`, `camera.takes`) act when you call them, so `scene().add(...)` rejects their
  results with `unknown-node-kind`. The **Returns** column in each table says which.
- **Two backends, one scene.** WebGL2 is the default. `renderer: { backend: "auto" }` tries WebGPU first and falls back
  to WebGL2 on the same canvas; `backend: "webgpu"` asks for WebGPU only (`allowFallback` decides what happens when it
  is missing). Built-in shaders ship as paired GLSL ES 3.00 and WGSL. Your own compute shaders and storage textures need
  WebGPU. Built-in features that use compute on WebGPU (GI tracing, GPU particles, physics FX, instance LOD) run the same
  model another way on WebGL2, and the table rows say how.
- **Quality is automatic.** `quality: "auto"` (default) renders plain scenes straight into the canvas and switches to the
  HDR path when the scene uses post-processing, transmission or custom shaders
  ([render path](../api/parity-render-path.md)). Every app gets default ambient occlusion, bloom and temporal
  anti-aliasing from the `medium` tier and screen-space reflections plus contact-hardening sun shadows from `high`; turn them off with
  `effects: false` or one at a time (`effects: { ambientOcclusion: false }`). The
  [runtime quality governor](../api/quality-governor.md) steps quality down on a measured frame-budget overrun.
- **Lower-level package.** [`@aura3d/rendering`](../../packages/rendering/README.md) is the renderer the engine runs on
  (devices, materials, passes, shadows, post, world systems). Use it directly only for renderer extensions; apps use the
  namespaces below. `@aura3d/engine/renderer` re-exports the renderer core (`Renderer`, `createRenderTarget`, PMREM,
  texture format queries) for apps that need render targets or direct draws.

## Minimal example

A look, a physical sky, two materials, an area light, contact shadows and two post effects, on WebGPU when the browser
has it:

```ts
import { createAuraApp, effects, lights, looks, material, primitives, scene, shadows, sky } from "@aura3d/engine";

const stage = scene()
  .add(looks.preset("golden-hour"))
  .add(sky.hillaire({ planet: "earth" }))
  .add(primitives.box({ size: 1, material: material.carPaint({ color: "#b3122e", flakes: true }) }))
  .add(primitives.plane({ size: [12, 12], material: material.wetPavement() }))
  .add(lights.area({ shape: "rect", position: [2, 3, 2], size: [1.5, 0.6], intensity: 4 }))
  .add(shadows.contact({ footprint: [2, 2] }))
  .add(effects.bloom({ intensity: 0.3 }))
  .add(effects.visibilityBitmaskAO());

export const app = createAuraApp("#app", {
  scene: stage,
  renderer: { backend: "auto" }
});
```

Stylized looks (post pass plus scene node) and procedural vegetation, which mounts like any node:

```ts
import { createAuraApp, looks, primitives, scene, world } from "@aura3d/engine";

const ink = looks.preset("moebius-ink");

const app = createAuraApp("#app", {
  scene: scene()
    .add(ink)
    .add(primitives.sphere())
    .add(world.tree({ species: "oak", season: "summer", seed: 3 }).position(4, 0, -3))
});
app.post?.addPostPass?.(ink.postPass);
```

Both blocks are typechecked against the public API.

## Look presets

A look is the art direction for a scene as one node: image-based light, key light with shadow, background, fog,
grade and renderer settings. Start every scene with one (`scene().add(looks.preset(id))`) and change it before adding
lights by hand. [Art direction](../agents/art-direction.md) maps genres to looks and owns the judging loop.

**Core looks** (`looks.list()` returns these; `looks.describe(id)` returns the values). Source:
`packages/engine/src/agent-api/looks/lookPresets.ts`.

| Id | Category | Lighting | Post preset |
| --- | --- | --- | --- |
| `outdoor-day` | outdoor | Daylight HDRI, warm sun at 48°, horizon fog | `daylight-outdoor` |
| `golden-hour` | outdoor | Low amber sun at 12°, warm fog | `cinematic-film` |
| `overcast` | outdoor | Soft grey daylight, flat fog | `daylight-outdoor` |
| `alpine-snow` | outdoor | Bright cold daylight for snow | `daylight-outdoor` |
| `night-city` | night | No HDRI, cool moon key, dark fog | `neon-night` |
| `polar-night` | night | No HDRI, pale moon key, deep blue fog | `cinematic-film` |
| `interior-warm` | interior | Studio HDRI, warm key | `cinematic-film` |
| `interior-neutral` | interior | Studio HDRI, neutral key | `product-studio` |
| `interior-industrial` | interior | Studio HDRI, cool hard key | `arena-fight` |
| `space` | space | No HDRI, single white key | `space` |
| `underwater` | underwater | Teal key, dense near fog | `underwater` |
| `product-studio` | studio | Studio HDRI, strong white key | `product-studio` |
| `character-showcase` | studio | Studio HDRI, warm key, cool rim | `arena-fight` |
| `arena-fight` | studio | Studio HDRI, key plus magenta rim | `arena-fight` |
| `neon-arcade` | studio | No HDRI, cool key, neon fog | `neon-night` |
| `portrait` | studio | Neutral fill, warm key, cool rim, tight framing | `product-studio` |
| `cinematic` | studio | Low fill, warm key, blue rim | `cinematic-film` |
| `illustrated` | studio | Bright fill, soft warm key, saturated grade | `product-studio` |

Aliases: `studio` = `product-studio`, `interior` = `interior-neutral`, `daylight` = `outdoor-day`. `looks.preset("plain")`
asks for the plain look (PBR Neutral output, neutral environment), which is also what a lit scene with no look gets.

**NPR looks** (`looks.preset(id)` or `looks.npr(id)`): `moebius-ink` (wobbly ink contours, hatched shadows),
`engraving-hatch` (tonal crosshatch), `comic-halftone` (CMYK halftone dots and ink), `sumi-e-wash` (brush ink wash on
rice paper), `anime-cel` (cel ramp plus outline material), `ps1-retro` (vertex snap, affine UVs, RGB555),
`oil-impasto-strokes` (world-pinned brushstrokes). Source: `packages/rendering/src/post/NprStylizedLooks.ts`.

**Optical daylight looks** (`looks.preset(id)` or `looks.edinburgh(id)`): `after-rain-white`, `after-rain-haar`,
`after-rain-silver`, `after-rain-firth`, `after-rain-gilt`, `after-rain-loch` (rain-clearing daylight with a split
sky/IBL), and `sunfall-cinema` (depth-aware polarized daylight film grade). Source:
`packages/rendering/src/post/EdinburghOpticsExt.ts`.

**World-pinned painterly looks** (`looks.stylized(mode)`): `painted-valley`, `oil-paint`, `watercolour`, `dither-ps1`,
`after-rain-calton`.

NPR, optical and painterly looks return a builder with a `postPass`; add the node to the scene and the pass with
`app.post?.addPostPass?.(look.postPass)`.

**Output presets** (`output: { preset }` on `createAuraApp`, also the `post` field of a core look): `product-studio`,
`daylight-outdoor`, `neon-night`, `space`, `underwater`, `arena-fight`, `cinematic-film` (`postPresets` holds the values).

The full `looks` namespace:

| API | What it does |
| --- | --- |
| `looks.nodes` | The look's child nodes as a flat list. |
| `looks.appOptions` | Renderer quality and DPR cap a look expects, for `createAuraApp`. |
| `looks.list` | List the core look ids. |
| `looks.describe` | Read a core look's palette, HDRI, key light, fog and grade. |
| `looks.resolveDefault` | Which look a scene snapshot carries. |
| `looks.fogDensityForExtent` | Fog density (per world unit) that reaches `haze` opacity at `extent`, for the given falloff curve. |
| `looks.fogForExtent` | Scene fog sized by scene extent instead of a fixed density: `haze` opacity at `extent` world units. |
| `looks.heroRig` | Warm key + cool fill + back rim, sized to the subject. |
| `looks.heroStage` | Studio IBL, key/fill/rim and a floor that fades into the background, sized to a hero subject. |
| `looks.stylized` | World-pinned painterly look: `painted-valley`, `oil-paint`, `watercolour`, `dither-ps1`, `after-rain-calton`. |
| `looks.npr` | NPR look builder for the seven NPR ids. |
| `looks.pixelArt3D` | 3D pixel-art post pass with palette quantization and crease outlines. |
| `looks.edinburgh` | Optical daylight look builder for `after-rain-*` and `sunfall-cinema` ids. |
| `looks.preset` | Mount a look by id (core, NPR or optical daylight). |

Helpers in [art direction](../agents/art-direction.md#2-genre-recipe-rows); fog sizing and hero staging are covered there too.

## Materials

Every builder returns an `AuraMaterialSpec` you pass as `material:` to a primitive, an instance set, `geometry.define`
or a model override. Options shared by every lit builder (maps, render state, side, blending) are in
[material render-state options](../api/parity-material-options.md) and [shading models and texture slots](../api/parity-shading-models.md).

**Shading models and shader authoring**

| API | What it does |
| --- | --- |
| `material.pbr` | Metallic-roughness PBR (three.js `MeshStandardMaterial` counterpart). |
| `material.standard` | Alias of the standard PBR material. |
| `material.physical` | PBR plus clearcoat, sheen, transmission, iridescence and other physical lobes. |
| `material.basic` | Unlit colour and maps (`MeshBasicMaterial`). |
| `material.lambert` | Diffuse-only shading (`MeshLambertMaterial`). |
| `material.phong` | Diffuse plus Blinn-Phong highlight (`MeshPhongMaterial`). |
| `material.toon` | Banded cel shading with optional ramp texture and rim. |
| `material.matcap` | Unlit matcap lookup. |
| `material.normal` | View-space normal visualisation. |
| `material.depth` | Depth preview material. |
| `material.distance` | Distance-to-light material (point-light shadow style). |
| `material.shadow` | Shadow catcher: transparent except where shadows fall. |
| `material.velocity` | Velocity output material for motion vectors. |
| `material.custom` | Paired GLSL ES 3.00 / WGSL custom shader with `#include <a3d_*>` chunks. |
| `material.raw` | Raw shader stages with explicit uniforms, no engine chunks. |
| `material.node` | TSL node material (`tsl.*` graph) or shader-graph document, lowered to GLSL and WGSL. |
| `material.pbrHooks` | PBR material with graph hooks (generates forward, depth and skinned variants). |
| `material.clippedCustom` | Custom material with clipping planes. |
| `material.nodeInstance` | Instance a graph material with per-instance property values. |
| `material.graphRegistry` | Allowlist registry for serialized graph materials. |
| `material.importNodeObjects` | Import serialized TSL node objects. |

Custom shaders: [GLSL author chunks](../api/glsl-chunks.md), [TSL node materials](../api/parity-tsl-webgpu.md),
[shader diagnostics](../api/shader-diagnostics.md), and for renderer-level paired GLSL/WGSL materials,
[portable custom materials](portable-custom-materials.md).

**Presets** (physically tuned PBR values; every one takes the same options as `material.pbr` as overrides)

| API | What it does |
| --- | --- |
| `material.metal` | Metal preset over PBR. |
| `material.chrome` | Mirror chrome preset. |
| `material.glass` | Thin transmissive glass preset. |
| `material.clearcoat` | Clearcoat preset. |
| `material.emissive` | Self-lit emissive preset. |
| `material.neon` | Bright emissive neon preset. |
| `material.fabric` | Sheen fabric preset. |
| `material.rubber` | Matte rubber preset. |
| `material.studioMetal` | Metal tuned for studio environments. |
| `material.studioGlass` | Glass tuned for studio environments, optional `tint`. |
| `material.carPaint` | Car paint with optional metallic flakes. |
| `material.clearcoatPaint` | Clearcoat automotive paint. |
| `material.brushedMetal` | Anisotropic brushed metal. |
| `material.turnedMetal` | Radially turned metal. |
| `material.anodizedTitanium` | Anodized titanium microstructure preset. |
| `material.damascusSteel` | Damascus steel lamination preset. |
| `material.galvanizedZinc` | Galvanized zinc spangle preset. |
| `material.castIron` | Cast iron preset. |
| `material.powderCoat` | Powder-coat paint preset. |
| `material.diamondPlate` | Diamond-plate steel preset. |
| `material.patina` | Copper and bronze verdigris patina preset. |
| `material.chippedPaint` | Edge-chipped paint over primer and bare metal. |
| `material.carbonFiber` | Carbon fibre twill preset. |
| `material.asphalt` | Asphalt aggregate preset. |
| `material.brick` | Brick masonry preset. |
| `material.ceramic` | Glazed ceramic preset. |
| `material.ceramicTile` | Ceramic tile preset. |
| `material.marble` | Veined marble preset. |
| `material.terrazzo` | Terrazzo aggregate preset. |
| `material.bark` | Tree bark preset. |
| `material.sandRipples` | Wind-rippled sand preset. |
| `material.tooledLeather` | Tooled leather preset. |
| `material.wovenFabric` | Woven fabric preset. |
| `material.felt` | Felt preset. |
| `material.lacquer` | Glossy lacquer preset. |
| `material.matteClay` | Matte clay preset for look-dev. |
| `material.blackRubber` | Black rubber preset (tyres, grips). |
| `material.sneakerMesh` | Sneaker upper mesh preset. |
| `material.sneakerRubber` | Sneaker sole rubber preset. |
| `material.clearGlass` | Clear glass preset. |
| `material.frostedGlass` | Frosted glass preset. |
| `material.glowingEmissive` | Glowing emissive preset. |
| `material.reflectiveFloor` | Glossy reflective floor preset. |

**Characters, special surfaces and procedural studies**

| API | What it does |
| --- | --- |
| `material.skin` | Skin with subsurface optics. |
| `material.eye` | Eye material with iris depth. |
| `material.realisticEye` | Procedural parallax eyeball: Voronoi iris, limbal ring, `pupilDilation`, refracting cornea; no textures. |
| `material.subsurface` | Single-pass subsurface scattering presets: `skin`, `jade`, `wax`, `marble`, `foliage`. |
| `material.hairCards` | Hair card shading. |
| `material.hairKajiyaKay` | Dual-lobe Kajiya-Kay anisotropic hair with per-strand jitter and root-to-tip gradient. |
| `material.furShells` | Instanced shell fur (4 to 32 layers) with wind and gravity droop. |
| `material.velvet` | Velvet sheen for velvet, felt, baize and moss. |
| `material.textile` | Textile with interior normal detail. |
| `material.opal` | Opal play-of-colour material. |
| `material.wood` | Solid 3D wood rings and grain, seamless across UV seams. |
| `material.gemstone` | Faceted gemstone dispersion study. |
| `material.soapBubble` | Thin-film soap bubble. |
| `material.iceCrystal` | Ice crystal study. |
| `material.lavaCrust` | Cooling lava crust study. |
| `material.slimeGel` | Slime gel study. |
| `material.bioluminescent` | Bioluminescent glow study. |
| `material.strata` | Layered rock strata for cliffs and canyons, with flat-ground colour. |
| `material.caustics` | Animated underwater caustic light on a floor. |
| `material.lightBeam` | Additive soft light-beam material. |
| `material.atmosphere` | Atmosphere shell material for planets. |
| `material.planet` | Planet surface presets (`rocky`, `gas-giant`, `ice`, `moon`, `ringed`, `lava-venus`). |
| `material.solarSun` | Animated sun surface. |
| `material.solarCorona` | Sun corona glow. |
| `material.hexTile` | Stochastic hex tiling that hides texture repetition on terrain and roads. |
| `material.silhouetteRelief` | Silhouette parallax-occlusion relief. |
| `material.wearLayer` | Dirt, rust, soot, lichen and scuff wear masks over a base material. |
| `material.study` | Named procedural material studies (electronics, thermal, minerals, textiles, urban and more). |
| `material.neuralPBR` | Neural-compressed PBR texture set with KTX2 fallback. |
| `material.blueprintWireframe` | Anti-aliased blueprint wireframe with optional dashes and glow. |
| `material.dissolve` | Burn or teleport dissolve with glowing rim (`noise`, `vertical`, `sphere`). |
| `material.forceField` | Force-field shield with `.hit(...)` ripples. |
| `material.ledBillboard` | LED billboard: RGB subpixel grille, scanlines and glitch, optional `atlas` texture. |
| `material.parallaxRoom` | Parallax interior room on a single quad. |
| `material.interiorWindow` | Parallax interior behind a window: room, curtains, lamp, sash muntins, optional rain rivulets. |
| `material.wetPavement` | Wet asphalt, cobble or flagstone with puddles, rain ripples and dry zones. |
| `material.wetCarPaint` | Wet clearcoat car paint with rain beads on the coat and wheel-arch spray grime. |
| `material.wiperGlass` | Rainy windscreen with wiper-cleared arcs. |
| `material.prismLens` | Prism tail-light lens facets over a reflector. |
| `material.weatheredFacade` | Weathered facade: rust, moss, soot and edge wear. |
| `material.generateRunoffWeatheringAtlas` | Generate a seamless RGBA8 runoff mask (rust, moss, soot, edge wear) for weathering materials. |

**TSL colour nodes** (plug into `material.node({ colorNode })` or other node inputs)

| API | What it does |
| --- | --- |
| `material.woodNode` | TSL colour node: solid wood rings and grain. |
| `material.causticsNode` | TSL colour node: animated underwater caustics in world space. |
| `material.damascusNode` | TSL colour node: Damascus steel lamination in object space, no UV seams. |
| `material.energyShieldNode` | TSL colour node: Fresnel energy shield with hex lattice and scan bands. |
| `material.hologramNode` | Animated hologram color node combining scrolling world-Y scanlines, subtle shimmer, and a view-angle Fresnel silhouette. |
| `material.opalNode` | TSL colour node: view-dependent opal play of colour. |
| `material.patinaNode` | TSL colour node: slope- and runoff-driven verdigris patina. |
| `material.rainRipplesNode` | TSL scalar node: expanding raindrop ripple rings in world XZ. |
| `material.slopeCoverNode` | TSL colour node: snow, moss or dust on up-facing slopes. |
| `material.matcapNode` | Unlit matcap graph material. |
| `material.normalNode` | Unlit normal-visualisation graph material. |

**Tools**

| API | What it does |
| --- | --- |
| `material.proceduralTexture` | Build a procedural texture slot spec (normal, roughness, anisotropy detail). |
| `material.proceduralTextures` | Named procedural texture builders (fabric, rubber, rock, sand, carbon fibre twill and more). |
| `material.with` | Copy a material spec with overrides. |
| `material.copy` | Clone a material spec. |
| `material.presets` | List the named material preset specs. |
| `material.parameters` | Extract editable parameters from a material spec. |
| `material.fromParameters` | Rebuild a material spec from editable parameters. |
| `material.labParameters` | Editable parameter sets used by the material lab. |
| `material.inspector` | Build an inspector panel model for a material. |
| `material.capabilityDiagnostics` | Report which material features the current backend supports. |
| `material.visualQA` | Structural QA over material nodes (flat, unlit, missing maps). |

Choosing values and checking a surface: [materials and environments skill](../../packages/aura3d-cli/skills/aura3d-materials-environments/SKILL.md),
[retexture skill](../../packages/aura3d-cli/skills/aura3d-retexture/SKILL.md).

## Lights, shadows and global illumination

| API | Returns | What it does |
| --- | --- | --- |
| `lights.sun` | node | Directional sun with cascaded shadows. |
| `lights.lensFlare` | node | Lens flare attached to a light. |
| `lights.ambient` | node | Ambient light (flattens IBL; prefer an environment). |
| `lights.hemisphere` | node | Sky/ground hemisphere light. |
| `lights.lightProbe` | node | Spherical-harmonics light probe. |
| `lights.directional` | node | Directional light. |
| `lights.key` | node | Key light aimed at a target, shadows on. |
| `lights.point` | node | Point light with distance and decay. |
| `lights.spot` | node | Spot light with cone angles and penumbra. |
| `lights.studio` | node | Three-point studio rig. |
| `lights.rect` | node | Rectangular area light. |
| `lights.rectArea` | node | Rectangular area light (three.js `RectAreaLight` name). |
| `lights.softbox` | node | Studio softbox area light. |
| `lights.productStudio` | node | Product photography rig. |
| `lights.materialLab` | node | Neutral material look-dev rig. |
| `lights.area` | node | Analytic LTC area light: `rect`, `tube`, `disc`, `sphere`. |
| `lights.fromEnvironment` | node | Extract the strongest shadow-casting lights plus residual SH ambient from an HDRI. |

**Area lights.** `size` is `[width, height]` for `rect`, `[radius, radius]` for `disc` and `sphere`, and
`[length, radius]` for `tube`. `textured` takes a live texture handle as the emission image (one textured light per frame
is sampled per pixel; others emit its average colour with `AREA_LIGHT_TEXTURE_LIMIT`). `anisotropic` with `anisotropy`
stretches the highlight. `shadow: true` on `lights.rect`, `lights.softbox` and `lights.area` casts a soft shadow whose
penumbra widens with distance from the blocker; a two-sided panel casts on both sides and uses two atlas tiles.
`disc`, `sphere` and `tube` are integrated inside their outline: against a 250,000-sample reference the mean error is 1.5 to
4% for discs and spheres and about 0.4% for tubes. Before 6.5.2 they came out 6 to 40% too dark, tubes most.

Shadow options on any shadow-casting light (`shadow: { softness, filter, fit, mapSize, cascades, bias }`) are in
[directional shadow softness](../api/shadow-softness.md) and [lights and shadows](../api/parity-lights-shadows.md).

**Local shadow budget.** Spot, point and rect lights share an atlas of 6 slots. The tier sets how many cast at once
(`low` 1, `medium` 1, `high` 2, `ultra` 4). Raise it with `shadows.atlas({ maxLocalLights })` or
`createAuraApp({ lighting: { maxShadowedLights } })`. Lights over the budget still light the scene but cast no shadow, and
`LOCAL_SHADOW_BUDGET_EXCEEDED` names them.

| API | Returns | What it does |
| --- | --- | --- |
| `shadows.planar` | node | Stencil planar projected shadow on a ground plane. |
| `shadows.planarGeometry` | helper | Recompute planar shadow geometry for a moved caster. |
| `shadows.contact` | node | Screen-space contact shadows, or a footprint blob when given `footprint`, `position`, `opacity` or `color`. |
| `shadows.vsm` | node | Virtual shadow maps for the sun: up to 8 camera-centred levels, drawn page by page where visible surfaces need them and kept until something moves. |
| `shadows.atlas` | node | Local-light (spot, point, rect) shadow atlas: how many lights cast, atlas size and tile sizes. |
| `shadows.rayTraced` | node | Ray-traced sun shadows on both backends: per-pixel rays against a BVH of the scene, replacing the sun's shadow map by default. |
| `shadows.blobShadow` | node | Blob footprint shadow (alias of the footprint form of `shadows.contact`). |

- **`shadows.vsm`** needs a shadow-casting directional light (`SHADOW_VSM_NO_SUN` otherwise). A moving caster redraws only
  the pages it touches, drawn once per level, and the coarse levels refresh moving casters every few frames. In Patrol
  Wing, Roadster Rush and Iron Crown (colosseum venue) it cost between nothing and 4% of the frame over the default cascades on an Apple
  M6 (6.5.2). Put the builder in the scene, or add it to a running app with `app.nodes.add(shadows.vsm(...))`: its
  deprecated `postPass` only copies the frame and draws no shadow (`SHADOW_VSM_POST_PASS_INERT`). `enabled: false` keeps
  the node and uses the cascades. It also caches a fixed
  `shadow.fit` box and a variance-filtered sun. When the governor steps the tier down, levels are reduced and reported.
- **`shadows.rayTraced`** traces skinned, morphed, instanced and alpha-cut casters, points, sprites and lines.
  `sunAngularRadius` sets the softness and `samples` the rays per pixel (by tier: 1, 1, 2, 4). `maxTriangles` counts
  distinct triangles; larger scenes trace simplified meshes instead of dropping casters. Anything the trace cannot read is
  covered by the screen-space march and listed in `RAY_TRACED_SHADOWS_PARTIAL`.
- **Cut-out shadows.** Alpha-tested and blended casters cut their shape out of shadow maps: textured alpha, vertex and
  instance alpha, custom and graph materials, points, sprites and lines. `points`, `sprites.sprite` and `lines.*` take
  `castShadow`. The remaining cases that cast as solid shapes are listed under
  [`DEPTH_ALPHA_MASK_DEGRADED`](../agents/error-codes.md).

### Global illumination and reflections

| API | Returns | What it does |
| --- | --- | --- |
| `lighting.radianceCache` | node | Real-time multi-bounce diffuse GI from a voxel grid of surface light, no bake. |
| `lighting.bakeLightMap` | node | Bakes indirect light into lightmaps for static meshes in the browser and re-bakes after a change. |
| `lighting.clustered` | node | Clustered light culling, always on, for scenes with many point, spot and rect lights. |
| `lighting.probeSceneCapture` | helper | Adapt the engine renderer to a batch bake. |
| `lighting.bakeProbeGrid` | helper | Bake a light probe grid from a scene capture. |
| `lighting.bakeScene` | helper | Snapshot the visible scene and step the returned job across frames. |
| `lighting.progressiveLightmap` | helper | Progressive linear irradiance. |
| `lighting.probeFromCube` | helper | Project a typed cube or render-target readback into a world-space incident-radiance light. |

Four nodes add indirect light. Each works on WebGL2 and WebGPU. On WebGPU the rays run in compute shaders; on WebGL2, and
after a WebGPU device loss, a CPU tracer does the same work within a per-frame time budget, so it converges more slowly.

- **`effects.globalIllumination`** (DDGI): a grid of light probes. Size `probeGrid` to cover the lit area: `origin` is the
  minimum corner and `spacing` the gap between probes. `raysPerProbe` defaults to 64 (32 on `low`, 128 on `ultra`) and
  `maxUpdateMs` to 0.4. The default model changed from screen-space GI to DDGI; pass `model: "ssgi"` for the old one.
- **`lighting.radianceCache`**: no probe placement; give it `bounds`, `resolution` and `bounces`.
- **`lighting.bakeLightMap`**: for static rooms. Name meshes in `targets` (default: the first 16 static lit meshes). Direct
  light stays dynamic.
- **`effects.voxelReflections`**: mirror and glossy reflections of off-screen objects inside `bounds`. `resolution: 128` is
  served as 64.

Where several cover the same surface, a lightmap wins, then DDGI, then the radiance cache. Scenes have no triangle cap; one
that exceeds the GPU's storage limit is traced on the CPU and reports `GI_GPU_SCENE_LIMIT`. Compressed and render-target
base-colour textures contribute their real colours. `app.diagnostics().renderer.runtime.sceneLighting` reports the tracing
backend and convergence.

All four were captured on a real Apple GPU on both backends with the expected images. On WebGPU, one
tracing pass in those rooms costs at most 0.34 ms (DDGI) and 0.42 ms (radiance cache) of GPU time
([capture summary](../../evidence/gpu-verify/6.5.0/summary.json)).

`lighting.clustered` uses fixed 64 px tiles and at most 64 lights per cluster; other values are clamped with a
`CLUSTERED_LIGHTING_*` warning.

| API | What it does |
| --- | --- |
| `probes.reflection` | Local reflection probe (box or sphere). |
| `probes.irradianceVolume` | Irradiance probe volume for diffuse indirect light. |

Baking without the root namespace: `@aura3d/engine/lighting` exports `bakeScene`, `progressiveLightmap`,
`bakeProbeGrid`, `probeSceneCapture`, `createVoxelIndirectLighting` and the lightmap/probe types.
[Native capability recipes](../agents/native-capability-recipes.md) shows the advanced-lighting attachment.

## Environments and skies

An environment is the image-based light (IBL) and optionally the background. A look already supplies one; add an
environment only to change it.

| API | What it does |
| --- | --- |
| `environments.pmrem` | PMREM generator for prefiltered environment maps. |
| `environments.prefiltered` | Environment from an already prefiltered map. |
| `environments.outdoor` | Outdoor image-based light, optionally from a biome. Lights the scene only: it adds no sun and no background. |
| `environments.room` | Procedural room light (light only, as above). |
| `environments.space` | Space light (light only, as above). |
| `environments.underwater` | Underwater light (light only, as above). |
| `environments.color` | Uniform linear RGB illumination. |
| `environments.debug` | Calibration room with axis labels, emissive panels and reference swatches. |
| `environments.grounded` | HDRI with a ground-projected floor disc. |
| `environments.preset` | Prebaked HDRI preset (`neutral`, `studio`, `outdoor`, `sunset`, `night`, `indoor`, `softbox`); background on by default. |
| `environments.neutral` | Code-generated room probe; the implicit default (background off). |
| `environments.none` | No image-based light (stylized or unlit scenes). |
| `environments.capture` | Capture the scene's sky into the environment probe. |
| `environments.hdri` | Your own HDRI (typed texture asset or `{ url }`); background on by default. |
| `environments.studio` | Studio environment, optional `softbox` preset. |
| `environments.materialLab` | Neutral material-lab environment. |
| `environments.productHero` | Product hero environment. |
| `environments.nightCinematic` | Night cinematic environment. |
| `environments.metalStudio` | Studio environment tuned for metals. |
| `environments.glassStudio` | Studio environment tuned for glass. |
| `environments.presets` | List environment map presets. |
| `environments.forMaterial` | Pick a studio environment for `metal`, `glass`, `product` or `studio`. |

| API | Returns | What it does |
| --- | --- | --- |
| `sky.preetham` | node | Preetham analytic daylight sky with optional stars and clouds. |
| `sky.gradient` | node | Gradient sky: classic three-colour or stylised banded game sky with painted sun and haze. |
| `sky.hdri` | node | Sky from a typed HDRI texture asset. |
| `sky.stylised` | node | Painted 24-hour cumulus sky dome with weather (`clear`, `fair`, `overcast`, `rain`, `storm`); no assets. |
| `sky.hillaire` | node | Physically based multi-scattering atmosphere (`earth`, `mars`, `titan`; presets add `dusk` and `golden-hour`) with sun, turbidity, ozone, stars, fog and environment capture. `volumetricClouds` adds a raymarched cloud layer and `aerialPerspective: true` hazes distant geometry; see [physical sky and clouds](#physical-sky-and-clouds). |
| `sky.aurora` | node | Procedural aurora curtain sky dome. |
| `sky.nebula` | node | Procedural nebula and starfield sky dome. |
| `sky.dayNight` | `.nodes` | Time-of-day sky (sun, moon, stars, clouds) plus a background colour; returns `{ nodes }`. |

### Physical sky and clouds

`sky.hillaire` and `world.clouds` draw on WebGL2 and WebGPU, and both were captured on a real Apple GPU for noon, golden
hour, Mars, Titan, cumulus and stratus.

```ts
import { createAuraApp, material, primitives, scene, sky, world } from "@aura3d/engine";

export const app = createAuraApp("#app", {
  scene: scene()
    .add(sky.hillaire({ preset: "golden-hour", aerialPerspective: true }))
    .add(world.clouds({ style: "cumulus", coverage: 0.5, wind: [14, 0, 5] }))
    .add(primitives.plane({ size: [4000, 4000], material: material.pbr({ color: "#6d7a55" }) }))
});
```

- **Exposure.** Preset exposures (earth 0.35, golden hour 0.4, dusk 0.55, mars 0.4, titan 0.45) are calibrated for the
  default ACES/AgX output, so a default sky lands in the same brightness range as `sky.gradient` without tuning.
- **Light.** The sky lights the scene (`captureEnvironment`, default on). Without a sky, `world.clouds` is lit by a neutral
  daylight sun.
- **Clouds.** `sky.hillaire({ volumetricClouds: true })` takes the cumulus defaults, or pass `world.clouds` options. There is
  one deck per scene, and a `world.clouds(...)` node replaces the sky's own. Styles: `cumulus`, `stratus`, `anvil`,
  `stylised`. `cloudShadows`, `lightShafts` and `aerialHaze` are on by default. Clouds draw at half resolution (quarter on
  `low`), the quality tier caps the step count, and scene geometry hides them.
- **Aerial perspective** is off unless you pass `aerialPerspective: true`. It fades opaque geometry toward the sky colour
  with distance. Distances are scaled up so the haze reads at game scale; physical Earth air barely shows at a few kilometres.
- **Diagnostics.** `app.diagnostics().atmosphere` reports the cloud source, style, step budget and whether cloud shadows and
  aerial perspective were applied. `"depth-unavailable"` means the frame had no scene-depth copy.

Stylised gradient sky options: [sky.gradient](../api/sky-gradient.md). Transparent page compositing:
[transparent canvas output](../api/transparent-canvas.md).

## Effects and post-processing

Effect nodes go into the scene like any other node; post passes (`AuraCustomPostPass`) go to `app.post.addPostPass(...)`
and chains to `app.post.addChain(...)`. Reference: [postprocess options and evidence](postprocess.md),
[custom passes and chains](../api/parity-postprocessing.md), [`effects.toon`](../api/toon.md),
[effects with compiled examples](../agents/effects-and-scene-kits.md).

**Post-processing, lenses and film**

| API | Returns | What it does |
| --- | --- | --- |
| `effects.bloom` | node | HDR bloom: `intensity`, `threshold`, `knee`, `scatter`, `color`, `clampLuminance`. |
| `effects.neonBloom` | node | Bloom tuned for neon and emissive scenes. |
| `effects.cinematicBloom` | node | Wide cinematic bloom. |
| `effects.bloomGraph` | `.nodes` | Bloom expanded into post-graph nodes. |
| `effects.colorGrade` | node | Colour grade: exposure, contrast, saturation, vibrance, temperature, tint, lift/gamma/gain, shadows/midtones/highlights and a `.cube` LUT. |
| `effects.antiAlias` | node | Anti-aliasing: `auto`, `msaa`, `taa`, `smaa`, `fxaa` or `off`; `intensity` sets how strongly FXAA and SMAA blend. `auto` is 4x MSAA on `medium` and `high`, TAA on `ultra`, FXAA on `low`. |
| `effects.vignette` | node | Display vignette. |
| `effects.filmGrain` | node | Film grain. |
| `effects.chromaticAberration` | node | Radial chromatic aberration. |
| `effects.outline` | node | Object outline pass, width in pixels. Targeted outlines (including groups and `hiddenInkColor`) draw on both backends. |
| `effects.toon` | post pass | Cel post pass: luma banding plus ink outline. |
| `effects.pixelation` | node | Pixelation in square output-pixel blocks. |
| `effects.halftone` | node | Halftone dot pattern post effect. |
| `effects.dotScreen` | node | Dot-screen pattern post effect. |
| `effects.glitch` | node | Digital glitch post effect. |
| `effects.afterimage` | node | Frame feedback afterimage trails. |
| `effects.transition` | node | Screen transition between two inputs. |
| `effects.lensDirt` | node | Lens dirt texture over bright areas. |
| `effects.mask` | node | Blend later native effects by a mask until `effects.clearMask`. |
| `effects.clearMask` | node | End a mask started with `effects.mask`. |
| `effects.depthOfField` | node | Depth of field; `focus` is a linear-distance fraction. Covers textured, instanced, skinned and transparent draws, with MSAA or TAA; surfaces with alpha of 0.5 or more take focus themselves. |
| `effects.bokehDof` | post pass | Polygonal or anamorphic bokeh depth of field. |
| `effects.motionBlur` | node | Motion blur from each object's own velocity (rigid, instanced, skinned, morphed) on `medium` and up; off on `low`. |
| `effects.halation` | post pass | Red-emulsion film halation. |
| `effects.filmStock` | post pass | 35 mm film-stock tone curve, grain and shift-lens pass. |
| `effects.bodycam` | post pass | Fisheye bodycam lens pass. |
| `effects.retroDither` | post pass | 360p 4x4 Bayer ordered-dither retro pass. |
| `effects.crtMonitor` | post pass | CRT monitor post pass: curvature, scanlines, phosphor mask. |
| `effects.anamorphicFlare` | post pass | Anamorphic lens flare with anti-firefly HDR downsample. |
| `effects.heatHaze` | post pass | Rising heat-haze refraction. |
| `effects.lensRain` | post pass | Raindrops and condensation on the camera lens (post pass). |
| `effects.underwater` | node | Underwater optics: absorption, Snell's window, god rays, caustics. The node mounts its own pass and applies it only while the camera is below `waterHeight`. |
| `effects.separableSSS` | post pass | Screen-space separable subsurface scattering for skin (post pass). |
| `effects.shaderPass` | post pass | Your own fullscreen GLSL/WGSL pass for `app.post.addPostPass(...)`. |
| `effects.chain` | helper | Ordered chain of passes for `app.post.addChain(...)`. |
| `effects.pass` | value | Ready-made chain passes: blur, bloom, edge detection, colour filters, LUT, film, CRT. |
| `effects.graph` | helper | Lower a post DAG to passes. |
| `effects.replayChainEdit` | helper | Apply a recorded edit to a mounted post chain. |

**Lighting, reflections, fog and volumes**

| API | Returns | What it does |
| --- | --- | --- |
| `effects.ambientOcclusion` | node | Screen-space ambient occlusion (`ssao`, `sao`, `gtao`). |
| `effects.contactOcclusion` | node | Short-range contact occlusion. |
| `effects.visibilityBitmaskAO` | node | Visibility-bitmask ambient occlusion (`gtvbao`, `n8ao`, `gtao`). |
| `effects.indirectLight` | node | Screen-space indirect light (diffuse bounce). |
| `effects.globalIllumination` | node | Diffuse bounce light. `model: "auto"` (default) and `"ddgi"` use ray-traced probes on both backends; `"ssgi"` is the screen-space pass. See [global illumination](#global-illumination-and-reflections). |
| `effects.screenSpaceReflections` | node | Screen-space reflections against renderer depth. Reflections on curved glossy surfaces are filtered; flat floors and mirrors stay sharp. |
| `effects.voxelReflections` | node | Voxel-traced reflections for what is off screen; screen-space reflections draw over them where they have a hit. |
| `effects.contactShadows` | node | Screen-space contact shadows for every shadow-casting light: sun, spot and point. `lights: "sun"` limits them to the directional light. |
| `effects.ffxDenoise` | node | Temporal denoiser for shadows and reflections, plus a progressive beauty-shot denoiser. Mounts its own post pass. |
| `effects.godRays` | node | Screen-space god rays from a light through scene depth. |
| `effects.volumetricBeam` | node | Soft volumetric light shaft (searchlight, window light through haze). |
| `effects.fog` | node | Scene fog (linear, exp, exp2 or height). |
| `effects.depthFog` | node | Depth-based fog. |
| `effects.volumetricFog` | node | Depth-aware volumetric fog with in-scattering. |
| `effects.fogVolume` | node | Volumetric fog volume. `noise` modulates density on every tier (froxel fog on `high` and `ultra`, analytic fog on `low` and `medium`). |
| `effects.vdbVolume` | node | Raymarched OpenVDB volume (`.vdb`, `.wvdb`) from a typed asset. |

**VFX, particles and destruction**

| API | Returns | What it does |
| --- | --- | --- |
| `effects.particles` | node | CPU particle emitter. |
| `effects.gpuParticles` | node | Compute particles with depth-buffer collision on WebGPU; WebGL2 fallback. |
| `effects.softParticles` | node | Depth-softened billboard particles. |
| `effects.meshParticles` | node | Instanced mesh particles with gravity, drag, spin and ground bounce. |
| `effects.flipbook` | node | Flipbook sprite-sheet effect (explosions, muzzle flashes). Accepts a grid or an `atlas` (sprite JSON, up to 64 frames); `frameStagger` gives each sprite its own start frame. |
| `effects.pixelVfx` | node | Procedural pixel-art VFX from the built-in preset catalogue, drawn as a camera-facing sprite (`worldSize`, `loop`); `.texture` is the live sheet. |
| `effects.trail` | node | Ribbon trail following a runtime node. |
| `effects.beam` | node | Additive thick light beam or fence strip. |
| `effects.laser` | node | Camera-facing laser beam with hit spark. |
| `effects.lightCone` | node | Additive light cone attached to a spot light. |
| `effects.auroraRibbon` | node | Animated aurora curtain ribbon. |
| `effects.warpLines` | node | Instanced hyperspace warp starlines. |
| `effects.shockwave` | node | Refractive expanding shockwave ring. |
| `effects.fire` | node | Raymarched volumetric fire and smoke with presets (`campfire`, `torch`, `bonfire`, `jet`, `candle`, `brazier`) and optional point light. |
| `effects.rain` | node | Rain particle effect. |
| `effects.snow` | node | Snow particle effect. |
| `effects.lightning` | node | Seeded branching lightning bolts with sheet flash and a light curve. |
| `effects.tornado` | node | Raymarched tornado: twisted funnel, ragged top, a dust skirt that settles on the ground and around objects, and orbiting debris. It stands at `position`; `.handle.sampleVortexForce(...)` pulls gameplay objects. |
| `effects.spell` | node | Procedural elemental spell VFX by kind. |
| `effects.bladeSlash` | node | Swept blade-slash ribbon. |
| `effects.cloth` | node | Cloth simulation (`net`, `cape`, `flag`, `sail`) that steps with the app and collides with its physics colliders. |
| `effects.shatterReform` | node | Shatter one mesh into Voronoi shards that reform into another. |
| `effects.splinterBurst` | helper | Directional wood-splinter burst. |
| `effects.metalDent` | helper | Dent a sheet-metal mesh at a point. |
| `effects.decal` | node | Lit decal quad placed on a surface, with texture, incidence fade, TTL and fade-out. |
| `effects.meshPaint` | handle | Persistent UV-space painting on a mesh (`paint`, `mud`, `burn`, `blood`, `scratch`). Show it with `scene().add(handle.toNode())`, an overlay that follows the target, or bind `handle.texture` in your own material. |
| `effects.tireTrails` | node | Tyre skid and drift ribbons on multiple surfaces; `wheels` lays marks from runtime wheel nodes. |
| `effects.audioReactive` | node | Web Audio spectrum and beat analysis written each frame as `audioBands`, `audioLevel` and `audioSpectrum` into the `material.custom` nodes and post passes listed in `bind`. |

Gameplay impact bursts (`app.effects.burst(kind, position)`) and their sizes: [impact presets](../api/vfx-presets.md).
Flipbook sprite sheets: the `aura3d-game-art` skill.

### Wide-gamut (Display-P3) output

`output: { outputColorSpace: "display-p3" }` asks for a Display-P3 canvas; `app.diagnostics().output.colorSpace` reports
the space in use and, after a fallback to sRGB, the reason. Colour grade, vignette, film grain, SMAA, FXAA, a `.cube` LUT
and custom passes all run on it, on WebGL2 and WebGPU. An upscaled render (`renderScale` below 1) keeps sRGB.

It only shows a difference for colours outside sRGB. Author them in CSS form and they reach the display unclipped:

```ts
import { material, primitives } from "@aura3d/engine";

primitives.box({ material: material.pbr({ color: "color(display-p3 1 0 0)", emissive: "color(display-p3 0 1 0)" }) });
```

Material base and emissive colours accept the Rec. 2020 range. Textures are converted to sRGB primaries on upload. Leave
the default for content authored in sRGB: the two canvases then show the same colours.

## World systems

Terrain, water, vegetation, weather, cities, space and persistence. Rows marked **node** go straight into
`scene().add(...)` on WebGL2 and WebGPU; many also expose their simulation as `.handle` for gameplay calls such as
`turf.handle.splat(...)`. Rows marked **command** act when you call them and are not scene content. World systems and
looks are on by default, with no `qualityRebuild` flag. To switch one off, use `qualityRebuild: { flags: ["-world"] }` or
`["-looks"]`, or `?a3d-qr=-world`.

```ts
import { createAuraApp, model, primitives, scene, weather, world } from "@aura3d/engine";

const player = primitives.capsule({ name: "player" }).position(0, 1, 0).runtime({ id: "player" });

export const app = createAuraApp("#app", {
  scene: scene()
    .add(world.groundTrail({ mode: "snow", span: 32, trampleBy: ["player"], follow: "player" }))
    .add(world.waterfall({}).position(-8, 0, -6))
    .add(weather.rain({ occluded: true, count: 6000 }))
    .add(player)
});
```

| API | Returns | What it does |
| --- | --- | --- |
| `world.environmentProfile` | helper | Deterministic environment profile (time of day, weather) for `world.environmentFrame`. |
| `world.environmentFrame` | helper | Evaluate an environment profile at an explicit time. |
| `world.terrain` | node | Heightfield terrain with layered splat materials, holes and LOD patches. |
| `world.water` | node | Water surface: Sierra spectrum by default, `oceanFFT`, `stylized` or `classic` modes. |
| `world.waterNextGen` | node | Next-generation water builder behind `world.water` (`oceanFFT` on WebGPU, `stylized`). |
| `world.underwater` | node | Underwater biome: water surface seen from below, kelp, bubbles, plankton, fish, mantas and a caustic seabed. |
| `world.waterfallVolumetric` | node | Raymarched backlit waterfall with falling strands, foam and spray. |
| `world.clouds` | node | Volumetric cloud layer with ground shadows and light shafts ([physical sky and clouds](#physical-sky-and-clouds)). |
| `world.scatter` | node | Deterministic scatter over a surface, drawn as instanced models. |
| `world.grass` | node | GPU-generated grass field on terrain or a `heightAt` function. Only the chunks in view are drawn. |
| `world.interactiveGrass` | node | Touch-reactive grass; `trampleBy` lists the runtime nodes that bend it, and `.handle` adds mowing, scorching and regrowth. |
| `world.tree` | node | Procedural tree (oak, pine, aspen, ash, mangrove, palm, bush; four seasons); `.geometry` and `.materials` stay available, and `toJSON()` is the tree descriptor. |
| `world.forest` | node | Procedural forest, instanced per species. Each tree picks its own band by distance: full mesh with shadows, simplified mesh, impostor card, then culled. |
| `world.createTreeMaterials` | helper | Bark and leaf materials for a tree species and season. |
| `world.waterfall` | node | Two-curtain animated waterfall with plunge-pool foam. |
| `world.erodeHeightfield` | helper | Run deterministic seeded droplet hydraulic erosion on a `width × depth` row-major heightfield without mutating the input array. |
| `world.paintSurface` | node | Persistent wet-paint surface with impact ripples and drying; `splatBy` paints from runtime nodes, `.handle.splat(...)` from gameplay. |
| `world.groundTrail` | node | Deformable snow, sand or mud. `trampleBy` leaves footprints, `rutsBy` carves ruts and `follow` recentres the field on a node. |
| `world.destructible` | node | Breakable structure group (`timber`, `brick`, `concrete`, `glass`). |
| `world.snowCover` | node | Snow cover with footprint deformation, sparkle and melt. |
| `world.lightning` | node | Same builder as `effects.lightning`. |
| `world.aeolianSurface` | node | Wind-rippled sand or snow surface with glints and blowing grains. |
| `world.flowerMeadow` | node | Compute-culled wildflower meadow with LOD and wind. |
| `world.flock` | node | GPU boids flock (birds, fish). |
| `world.leaves` | node | Falling and drifting leaves. |
| `world.fireflies` | node | Fireflies and floating motes. |
| `world.crowd` | node | Animated crowd impostors. |
| `world.foliageRustle` | node | Foliage that bends in the wind and as `interactors` brush past. |
| `world.understory` | node | Ground-cover understory plants. |
| `world.livingTree` | node | Tree mesh that sways in the wind and reacts to `interactors`. |
| `world.voxelDestructible` | node | Chunked voxel destruction with live `.carve(...)` and island splitting. |
| `world.metaballs` | node | Marching-cubes metaballs. |
| `world.sdfVolume` | node | CSG SDF volume (sphere, box, cylinder; union, subtract, smooth union) meshed on the GPU or CPU. |
| `world.meshCache` | node | Streaming baked mesh cache player (`.abc`, `.webabc`) for simulations. |
| `world.city` | node | Procedural city: street graph, lots, modular facades, bridges, highway. |
| `world.roadSpline` | node | Spline-extruded multi-lane road with banking, bridges, guardrails and streetlights; optional `roadMaterial`, `guardrailMaterial`, `pierMaterial`. |
| `world.osmCity` | node | City from binary OpenStreetMap data. Pass the bytes, or call `.handle.mountBinary(bytes)` before adding a URL-based city (`missing-asset` otherwise). |
| `world.planet` | node | Planet with atmospheric scattering from ground to orbit, optional rings. |
| `world.blackHole` | node | Black hole with gravitational lensing and an accretion disk. |
| `world.floatingOrigin` | node | Floating-origin recentering for very large worlds. |
| `world.portal` | node | Recursive see-through portal with teleportation. |
| `world.terrainDem` | node | Terrain from elevation data: a tile, GeoTIFF or `.dem.bin` bytes, or a URL fetched once at mount. |
| `world.snapshot` | command | Capture a named world checkpoint. |
| `world.restore` | command | Restore a named world checkpoint. |
| `world.resetDeformations` | command | Reset dents, shatters, voxel craters and paint splats. |
| `world.director` | controller | The shared controller behind the commands. `.attach(app)` makes layers, takes and snapshots act on a mounted app. |
| `world.layers` | command | Enable, disable or toggle named layers. After `world.director().attach(app)`, runtime nodes tagged `layer:<name>` show and hide. |
| `world.pcg` | node | Deterministic procedural-content graph: biome scatter with road and river exclusion. |
| `world.spline` | helper | Catmull-Rom spline handle for roads, rails and placement. |
| `world.extrude` | node | Extrude a profile along a `world.spline`. |
| `world.kits` | value | Prefab kits: `city`, `interior`, `trackside`, `space`. |
| `world.placeAlong` | `.nodes` | Place items along a spline. |
| `world.placeGrid` | `.nodes` | Place items on a grid. |
| `world.placePoisson` | `.nodes` | Poisson-disc placement over a shape. |
| `world.room` | helper | Room shell nodes (floor, walls, ceiling). |
| `world.street` | helper | Street segment nodes. |
| `world.biome` | node | Biome node: sky, fog, sun, post settings and environment as one unit. Your own post settings win, then a look, then the biome. |
| `world.biomes` | value | List and describe biome ids. |
| `world.timeOfDay` | node | Time-of-day node driving sun and sky. |
| `world.wind` | node | Global wind node for grass, foliage and particles. |
| `world.useAppFlags` | helper | Declare app flags for builder-time reads. |
| `world.withAppFlags` | helper | Run a builder under one app's flag declaration. |

| API | Returns | What it does |
| --- | --- | --- |
| `weather.precipitation` | `.nodes` | Rain or snow declaration; returns `{ nodes }`. |
| `weather.wetGround` | `.nodes` | Wet-ground darkening nodes for a weather state. |
| `weather.lightning` | `.nodes` | Lightning-flash light for thunderstorm weather; returns `{ nodes }`. |
| `weather.rainOccluded` | node | Rain that stops at the highest surface below it, with splash rings. |
| `weather.rain` | node | Rain streaks; `{ occluded: true }` keeps rain out from under roofs and adds splashes. |

| API | Returns | What it does |
| --- | --- | --- |
| `water.surface` | `.nodes` | Ocean fixture surface nodes from a preset. |
| `water.buoyancy` | helper | Buoyancy sample from an ocean fixture (telemetry, no physics). |

`atmosphere` changes fog, sky and wetness on a running app (`atmosphere.setFog(app, spec, { transitionSeconds })`):

| API | What it does |
| --- | --- |
| `atmosphere.setFog` | Change fog on a running app, with optional transition. |
| `atmosphere.setSky` | Change sky on a running app. |
| `atmosphere.setWetness` | Change surface wetness on a running app. |
| `atmosphere.state` | Read the app's current fog, sky and wetness. |

## Surfaces

Planar reflection and refraction surfaces, plus the wet-urban surface materials (also available on `material`).
Capture size and rate of `surfaces.reflection` follow the quality tier; `REFLECTION_QUALITY_REDUCED` reports a reduction.

| API | What it does |
| --- | --- |
| `surfaces.mirror` | Horizontal planar mirror sampling a live reflection target (three.js `Reflector`). |
| `surfaces.glass` | Vertical refracting glass pane that captures its background each frame (three.js `Refractor`). |
| `surfaces.reflection` | Live reflection surface by `kind`: `planar-reflector`, `refractor-glass` (ripples, blur, thickness absorption) or `water-refraction` (reflection, depth-based absorption, ripples that bend the view of the bed, and moving light on it). Reflections include shadows. |
| `surfaces.wetPavement` | Same as `material.wetPavement`: wet street with puddles and rain ripples. |
| `surfaces.wetCarPaint` | Same as `material.wetCarPaint`: wet clearcoat car paint with rain beads. |
| `surfaces.wiperGlass` | Same as `material.wiperGlass`: rainy windscreen with wiper arcs. |
| `surfaces.prismLens` | Same as `material.prismLens`: tail-light prism lens. |
| `surfaces.weatheredFacade` | Same as `material.weatheredFacade`: rust, moss, soot and edge-wear runoff. |
| `surfaces.interiorWindow` | Same as `material.interiorWindow`: parallax room behind a window. |
| `surfaces.generateRunoffWeatheringAtlas` | Same as `material.generateRunoffWeatheringAtlas`. |

## Textures

`texture.*` builds texture handles for material slots. Typed asset textures come from `aura3d assets add --type texture`
and `assets.<key>`. Render targets, format support and PMREM: [textures and render targets](../api/parity-textures-render-targets.md).
Native image containers (KTX2, DDS, PVR, KTX1): [native asset formats](../api/native-formats.md).

| API | What it does |
| --- | --- |
| `texture.data` | Texture from raw pixel data (three.js `DataTexture`). |
| `texture.canvas` | Texture from a live 2D canvas (three.js `CanvasTexture`). |
| `texture.video` | Texture from an `HTMLVideoElement`, uploaded on displayed frames. |
| `texture.compressed` | Texture from block-compressed mip levels (three.js `CompressedTexture`). |
| `texture.compressedArray` | Block-compressed 2D array texture. |
| `texture.fromNativeImage` | Create a sampleable texture from the public NativeImageAsset importer result. |
| `texture.loadNativeAsset` | Load an admitted native image container into a caller-owned handle. |
| `texture.depth` | Depth attachment texture with optional compare mode (three.js `DepthTexture`). |
| `texture.cube` | Cube texture from six faces (three.js `CubeTexture`). |
| `texture.dataArray` | Layered 2D array texture (three.js `DataArrayTexture`). |
| `texture.data3d` | A sampleable RGBA volume, including independently updatable mip levels. |
| `texture.storage` | Allocate a linear storage texture; unsupported devices report a capability error on use. |
| `texture.compressedCube` | Six independently addressable block-compressed faces and their mip chains. |
| `texture.load` | Load and decode an image URL into a texture (three.js `TextureLoader`). |
| `texture.loadHdrCube` | Load six Radiance faces in +X, -X, +Y, -Y, +Z, -Z order. |
| `texture.loadCube` | Load six face images into a cube texture (three.js `CubeTextureLoader`). |
| `texture.contain` | Fit an image inside a surface aspect ratio without cropping (CSS `object-fit: contain`). |
| `texture.cover` | Fill a surface aspect ratio, cropping the overflow (CSS `object-fit: cover`). |
| `texture.fill` | Stretch an image over the surface (CSS `object-fit: fill`). |
| `texture.byteLength` | Bytes one mip level of a texture format occupies. |
| `texture.toHalfFloat` | Number to half-float bits for `rgba16f` data. |
| `texture.fromHalfFloat` | Half-float bits to a number. |
| `texture.toDataURL` | Encode an image or pixel data as a data URL. |
| `texture.srgbToLinear` | Convert RGBA pixels from sRGB to linear. |
| `texture.linearToSrgb` | Convert RGBA pixels from linear to sRGB. |
| `texture.mapping` | Texture mapping descriptor (equirect, cube, refraction). |
| `texture.mappingUV` | Sample coordinates for a reflection or refraction mapping. |
| `texture.loadSource` | One decode for any number of independently sampled views. |
| `texture.source` | Shared texture source for several views. |
| `texture.tileableNoise` | Seeded periodic value noise packed as a linear RGBA8 texture. |
| `texture.flakes` | Metallic flake normal texture for car paint. |
| `texture.element` | Texture from an HTML-in-canvas element. |
| `texture.videoFrame` | Texture from WebCodecs `VideoFrame`s. |
| `texture.external` | Sample an external `GPUTexture` (WebGPU). |

## Geometry at scale, text and labels

| API | What it does |
| --- | --- |
| `instances.box` | Many boxes as one node and one instanced draw. |
| `instances.sphere` | Many spheres in one instanced draw; `size` is the diameter and a transform `scale` multiplies it. |
| `instances.plane` | Many flat quads in one instanced draw. |
| `instances.cylinder` | Many cylinders in one instanced draw. |
| `instances.capsule` | Many capsules in one instanced draw. |
| `instances.torus` | Many thin rings in one instanced draw. |
| `instances.cone` | Instanced cones, apex on +Y. |
| `instances.circle` | Many flat discs in one instanced draw, each in its own XY plane facing +Z. |
| `instances.ring` | Many flat rings (discs with a hole) in one instanced draw, each in its own XY plane facing +Z. |
| `instances.tube` | Many copies of one tube swept along `params.path`. |
| `instances.lathe` | Many copies of one surface of revolution from `params.points`. |
| `instances.extrude` | Many copies of one outline pushed out along +Z. |
| `instances.shape` | Many copies of one flat polygon from `params.shape`. |
| `instances.torusKnot` | Many knotted tubes in one instanced draw. |
| `instances.polyhedron` | Many regular solids in one instanced draw. |
| `instances.roundedBox` | Many boxes with rounded edges in one instanced draw. |
| `instances.mesh` | Dense instance store over your own geometry (three.js `InstancedMesh`). |
| `instances.custom` | Many copies of your own mesh in one instanced draw. |
| `instances.model` | Many copies of one static GLB, with per-instance LOD, impostors, chunk culling and static merging. |

`instances.model` draw options:

| Option | What it does |
| --- | --- |
| `lod` | `{ levels: [{ maxDistance }], hysteresis? }`. Each instance picks its level by camera distance. Levels come from the asset's `MSFT_lod` chain, or from automatic simplification at about half the triangles per level. Past the last level an instance becomes an impostor, or is culled without one. |
| `impostor` | `"auto"` bakes a camera-facing card from the model at mount; a texture asset supplies a baked atlas; the object form also sets `distance`, `views` and `tileResolution`. |
| `shadowLod` | `"lod1"` casts the simpler mesh; `"impostor"` casts the card silhouette. |
| `chunkSize` | Groups instances into world X/Z cells culled against the view. Defaults to 32 m when another draw option is set and there are more than 256 instances. |
| `static` | Merges each chunk into one mesh per level. LOD is then chosen per chunk. |
| `maxInstancesPerDraw` | Splits draws at this many instances. |

On WebGPU a compute pass picks levels and draws indirectly; WebGL2 sorts instances on the CPU.

| API | What it does |
| --- | --- |
| `batched.mesh` | Batched mesh: many geometries in one draw with per-instance visibility. |

| API | Returns | What it does |
| --- | --- | --- |
| `lod.octahedralImpostor` | node | Full mesh up close, a baked impostor card beyond `lodDistance`. |
| `lod.meshlets` | node | Partition a mesh into GPU meshlets with an LOD hierarchy. |

| API | Returns | What it does |
| --- | --- | --- |
| `decals.project` | node | Free-floating decal quad. |
| `decals.projectOntoMesh` | node | Project a decal onto a mesh and return the clipped decal geometry as a node. |
| `decals.projectIntoBox` | node | Box-projected decal when placement is already solved. |
| `decals.resolveFadeOpacity` | helper | Evaluate the decal fade envelope for one camera sample. |
| `decals.telemetry` | helper | Max-decal telemetry over a flattened scene (or any node list). |
| `decals.resetTelemetry` | helper | Reset the session max-observed counter (tests only). |
| `decals.maxDecals` | value | Root decal budget (32). |
| `decals.budgetNote` | value | Human-readable decal budget note. |
| `decals.gpuPool` | helper | Ring-buffered decal pool. Draw it with `scene().add(pool.toNode())`; the node also steps the pool's TTL clock. |

| API | Returns | What it does |
| --- | --- | --- |
| `splats.load` | node | Gaussian splat loader (`.spz`, `.ply` and more) from a typed asset. |
| `splats.sdfPixelDiorama` | node | Turn an SDF scene into a flat-splat pixel diorama. |
| `splats.sphere` | helper | SDF sphere for `splats.sdfPixelDiorama`. |
| `splats.box` | helper | SDF box. |
| `splats.roundBox` | helper | SDF rounded box. |
| `splats.cylinder` | helper | SDF cylinder. |
| `splats.torus` | helper | SDF torus. |
| `splats.capsule` | helper | SDF capsule. |
| `splats.union` | helper | SDF union. |
| `splats.smoothUnion` | helper | SDF smooth union. |
| `splats.subtract` | helper | SDF subtraction. |
| `splats.intersect` | helper | SDF intersection. |

| API | What it does |
| --- | --- |
| `clipping.clippingGroup` | Attach this controller to group(..., { clippingGroup }) to scope planes to descendants. |
| `clipping.global` | Scene-wide planes are in world coordinates. |
| `clipping.material` | Material planes may be world- or object-local; default is world space. |

| API | What it does |
| --- | --- |
| `lines.line` | Native thin lines have a fixed one-device-pixel width. |
| `lines.loop` | Closed polyline (three.js `LineLoop`). |
| `lines.segments` | Independent segment pairs, with an optional expanded stroke in CSS pixels or world units. |
| `lines.fat` | Width is measured in CSS pixels or world units; both support dashes and per-point color gradients. |
| `lines.conditional` | LDraw-style conditional segments. |
| `lines.distance` | Line graphs expose arc length in the first component of the TSL UV accessor. |
| `lines.edgeIndex` | Zero-based expanded segment ordinal in WebGL2 and WebGPU, constant over each quad. |

| API | What it does |
| --- | --- |
| `points.stream` | Typed mutable point cloud written through the runtime handle. |

| API | What it does |
| --- | --- |
| `sprites.sprite` | Camera-facing sprite. |

| API | What it does |
| --- | --- |
| `text.gpu` | One-draw GPU text (MSDF/SDF) as 3D geometry. |

| API | What it does |
| --- | --- |
| `labels.billboard` | Screen-facing DOM label at a world position. |
| `labels.anchor` | DOM label anchored to a runtime node. |
| `labels.axisTick` | Axis tick label for charts. |
| `labels.callout` | Callout label with leader to a node. |
| `labels.hud` | Screen-space HUD label. |

| API | What it does |
| --- | --- |
| `particles.materialModes` | List particle material modes. |
| `particles.fountain` | Ready-made particle fountain nodes. |
| `particles.diagnostics` | Observed values are always null here and are filled by the `effects` diagnostics section when a live effect system reports. |

Debug helpers (`helpers.*`, visualise a light, camera, skeleton, bounds or probe): `helpers.cascades`, `helpers.axes`, `helpers.grid`, `helpers.polarGrid`, `helpers.box`, `helpers.box3`, `helpers.arrow`, `helpers.camera`, `helpers.directionalLight`, `helpers.spotLight`, `helpers.pointLight`, `helpers.skeleton`, `helpers.animationPath`, `helpers.animationPathOf`, `helpers.audioOf`, `helpers.audioOrientation`, `helpers.probe`, `helpers.probeGrid`, `helpers.probeGridShaded`, `helpers.probeShaded`, `helpers.textureQuad`, `helpers.octree`, `helpers.collider`, `helpers.areaLight`, `helpers.texture`, `helpers.vertexNormals`, `helpers.tangents`, `helpers.dynamic`, `helpers.hemisphereLight`, `helpers.plane`, `helpers.cameraFrustum`, `helpers.positionalAudio`, `helpers.arrowMesh`, `helpers.controlGizmo`, `helpers.liveArrow`, `helpers.liveAxes`, `helpers.planeMesh`, `helpers.planeOf`, `helpers.vertexNormalsOf`, `helpers.live`, `helpers.skeletonOf`, `helpers.boxOf`, `helpers.lightOf`, `helpers.cameraOf`, `helpers.viewGizmo`, `helpers.viewGizmoController`.

Guides: [instancing, LOD, culling and text](geometry-instancing-lod-text.md), [world labels, SDF and mesh text](world-labels-and-text.md),
[streaming point clouds and instance writes](../agents/streaming-buffers.md), [scatter planning and static merge](../api/scatter-merge.md),
[geometry and scene graph](../api/parity-geometry-scene-graph.md), [helpers and addon geometry](../api/parity-geometry-addons-helpers.md).

## Shader graphs, TSL and compute

- **`tsl`** (493 names): a node-graph shading language with a three.js TSL-like surface, implemented by Aura3D
  and lowered to GLSL 300 es and WGSL. It covers types and constructors (`float`, `vec3`, `uniform`), accessors
  (`positionWorld`, `normalWorld`, `uv`, `time`, `cameraPosition`), maths, control flow (`Fn`, `If`, `Loop`),
  lighting and shadow nodes, fog, MaterialX noise (`mx_*`), BSDF building blocks (`BRDF_GGX`, `F_Schlick`), and on
  WebGPU compute, storage and atomics. Use it through `material.node({ colorNode, ... })`.
  Name list and limits: [TSL node materials](../api/parity-tsl-webgpu.md#supported-names).
- **`@aura3d/engine/shader-graph-runtime`**: serialisable shader-graph documents without the engine root —
  `shaderGraph`, `shaderGraphMaterial`, `createCustomShaderMaterial`, `serializeShaderGraph`, `deserializeShaderGraph`,
  `migrateTslShaderGraph`, `graphRegistry`, `importNodeObjects`, `loadNodeObjects`.
- **`compute`**: WGSL compute on WebGPU, bound to the app's device.

| API | What it does |
| --- | --- |
| `compute.available` | `true` once a WebGPU device is bound. |
| `compute.cleanupPending` | Requested compute cleanup is outstanding, including failed or unobservable retirement. |
| `compute.bind` | Bind a WebGPU device for compute. |
| `compute.pipeline` | WGSL `@compute` pipeline. |
| `compute.pipelineAsync` | Compile a dispatchable pipeline without submitting work; optionally cancel the wait. |
| `compute.buffer` | Storage or uniform buffer with `write()`, async `read()` and idempotent `dispose()`. |
| `compute.borrowBuffer` | Borrow a renderer-owned storage buffer without transferring its ownership. |
| `compute.sampler` | A compute sampler for sampled textures, owned by this compute context. |
| `compute.dispatch` | Encode and submit one compute pass. |
| `compute.dispatchIndirect` | Dispatch with three u32 workgroup counts already resident in a GPU buffer. |
| `compute.idle` | Resolves when all submitted compute work has finished. |
| `compute.dispose` | Destroy every buffer and retire every pipeline. |
| `compute.createTextureSimulation` | Ping-pong texture simulation (GPGPU) on WebGPU. |
| `compute.createSorter` | GPU radix sorter. |

## Procedural geometry, sculpting and scatter (subpaths)

| Subpath | What it gives you | Doc |
| --- | --- | --- |
| `@aura3d/engine/procedural` | Seeded noise (`createSimplexNoise2D/3D/4D`, `createFbm2D`), 2D paths (`path2d`), curves (`catmullRomCurve`, `hilbertCurve3D`), `latheGeometry`, `sweepGeometry`, `parametricSurface`, `heightfieldGeometry`, `composeGeometry`, colour maps | [procedural helpers](../agents/procedural-helpers.md) |
| `@aura3d/engine/sculpt` | Mesh sculpting kernel: lathe, loft, tube sweeps, bevels, implicit-SDF sculpting (`sculptOrganicSdfMesh`), SDF limb chains, hair and garments, vertex painting, smoothing, `memoizeGeometry` | [sculpt](../api/sculpt.md) |
| `@aura3d/engine/scatter` | Deterministic placement: `scatterInArea`, `scatterAlongPath`, `splitScatterByDistance`, `scatterTransforms`, `createScatterRandom` | [scatter and merge](../api/scatter-merge.md) |
| `@aura3d/engine/geometry-tools` | Mesh operations: `bevelAuraMesh` ([bevel any closed mesh](../agents/procedural-helpers.md#bevel-a-closed-mesh)), `simplifyAuraMesh`, `tessellateAuraMesh`, `weldAuraGeometry`, `quantizeAuraGeometry`, MikkTSpace tangents, UV atlas, surface sampler, curve deform, extruded text (`createAuraTextGeometry`, `loadTypeface`), procedural car/skyscraper/coaster geometry | [helpers and addon geometry](../api/parity-geometry-addons-helpers.md) |

## Renderer, workers and diagnostics

`createAuraApp` renderer options: `backend` (`"webgl2" | "webgpu" | "auto"`), `allowFallback`, `requiredFeatures`,
`renderScale`, `drawingPath` (`forward | deferred | meshlet | visibility`), `textureBudgetBytes`, `textureResidency`,
`runtimeQualityPolicy`, `targetFrameRate`, `shaderFailures` (`skip | magenta | throw`), `transmission`,
`alphaToCoverage`, and the mount options below. Top-level: `quality`, `effects`, `output` (tone mapping, exposure, preset,
alpha mode), `lighting`, `assets`, `pixelRatio`, `frameMode`, `worker`.

| Mount option | What it does |
| --- | --- |
| `renderer.resolution` | Pixel-ratio policy: `pixelRatio`, `maxPixelRatio`, `dynamic` (let the governor lower the render scale), `minRenderScale`, `targetFrameMs`, `allowSubCssResolution`. |
| `renderer.msaa` | `4` or `1` samples for the forward target. A request the device or tier cannot honour falls back to SMAA with `MSAA_REQUEST_UNAVAILABLE`. |
| `renderer.compile` | Warm shaders and pipelines before the first frame is shown. |
| `renderer.strictMount` | Fail the mount on its first error, so `app.ready()` rejects, without the rest of `strict`. |
| `renderer.debug` | WebGPU debug groups (`labels`) and validation errors in `diagnostics().errors`. WebGL2 has no label API and reports `"unsupported"`. |
| `assets: { variant }` | Load each model's `optimized` (default), `source` or `mobile` file. Each file is checked against its own SHA-256; `diagnostics().assets[i].variant` shows what loaded. |

`app.diagnostics().rendererMount` reports what `resolution`, `msaa`, `compile` and `debug` did.

| API | What it does |
| --- | --- |
| `renderer.upscaler` | Temporal or spatial upscaler. Add the node to the scene and it mounts its own post pass. |
| `renderer.pathTrace` | Progressive path tracer for the whole scene, as a scene node. See [path tracing](#path-tracing). |
| `renderer.residency` | Static GPU buffer residency tracker with a VRAM budget. |
| `renderer.virtualGeometry` | Virtualized meshlet geometry with a visibility-buffer pipeline. |
| `renderer.colorManagementPreset` | Default colour management settings. |
| `renderer.exposurePresets` | Exposure presets per scene category. |
| `renderer.exposureFor` | Exposure preset for one scene category. |
| `renderer.qualityPresets` | Interactive and screenshot quality presets. |
| `renderer.qualityProfiles` | Quality profiles: `safe-basic`, `production`, `cinematic`, `experimental-webgpu`. |
| `renderer.qualityProfile` | One quality profile by id. |
| `renderer.screenshotQuality` | Quality preset used for screenshots. |
| `renderer.diagnostics` | Static renderer diagnostics for a scene before mount. |

| Entry | What it is | Doc |
| --- | --- | --- |
| `@aura3d/engine/renderer` | Renderer core: `Renderer`, `createRenderTarget`, `readRenderTargetPixels`, `createPmremGenerator`, texture format queries, `isWebGPUAvailable`, `createDefaultShaderLibrary`, `PortableShaderMaterial`, `createAnimationRenderPreset` | [textures and render targets](../api/parity-textures-render-targets.md), [renderer lifecycle](renderer-lifecycle.md), [animation render preset](animation-render-preset.md) |
| `@aura3d/engine/worker` | Render in a worker with `OffscreenCanvas`: `createWorkerRenderer`, `createWorkerRendererOrFallback`, `installWorkerRenderer`, `supportsWorkerRendering` | [worker renderer](../api/worker-renderer.md) |
| `@aura3d/engine/lighting` | Lightmap and probe baking (see above) | [native capability recipes](../agents/native-capability-recipes.md) |
| `@aura3d/rendering` | The lower-level renderer package | [package README](../../packages/rendering/README.md) |
| `@aura3d/engine/media-node` | Node-side video export: `createVideoExportPipeline`, PNG-sequence and ffmpeg encoders (`createFfmpegFrameEncoderAdapter`, `probeFfmpeg`), audio muxing (`createAudioMuxer`), caption export (`captionsToSrt`, `captionsToVtt`), cloud render and YouTube packaging (`createYouTubeUploadPackage`) | Used by the `animation-studio` template |

### Path tracing

`scene().add(renderer.pathTrace({ maxBounces: 6 }))` path traces every frame of that app: a compute shader on WebGPU, a
fragment shader on WebGL2. Samples accumulate while the camera and scene are still and restart on any change, so use it
for stills, product shots and reference frames.

- It traces PBR materials with their textures, transmission, directional, point, spot and rect lights and the environment.
  Sky, particles and other pixels that hit no mesh keep the raster image.
- `denoise` is `"hush"` (default), `"oidn"` or `"none"`; `maxSamples` defaults to 4096; `resolutionScale` follows the tier.
- `sampler` is `"random"` (default) or `"sobol"`. `"sobol"` uses Owen-scrambled Sobol points, which spread the samples of each
  pixel more evenly, so the same number of samples usually leaves less noise ([measured below](#sobol-against-random)). It works
  on both backends, and changing it restarts the accumulation. Alpha cut-outs always use random numbers.
- `material.custom` surfaces keep their raster shading, and bounced light uses their declared colour uniforms. A custom
  material that declares none bounces neutral grey (`PATH_TRACE_CUSTOM_MATERIAL_UNDECLARED`).
- `pathTrace.stats()` returns the backend, sample count, timings and warnings.

The path tracer was captured on a real Apple GPU on both backends.

```ts
import { renderer, scene } from "@aura3d/engine";

const pathTrace = renderer.pathTrace({ sampler: "sobol", maxSamples: 1024 });
export const still = scene().add(pathTrace);
```

#### Sobol against random

RMS error of `"sobol"` divided by that of `"random"`. Below 1 means less error.

| Scene | 16 samples | 64 samples | 256 samples |
| --- | ---: | ---: | ---: |
| Lit by area lights | 0.46 | 0.44 | 0.48 |
| Glossy product | 0.78 | 0.72 | 0.69 |
| Diffuse room | 1.00 | 0.91 | 0.81 |

Measured for 6.7 at 640x360 with 4 seeds and no denoiser, on the displayed frame decoded to linear, against a 16,384-sample
random reference ([evidence](../../evidence/gpu-verify/6.7.0/summary.json)). The ratios were the same to three decimals on WebGL2
and WebGPU, on a virtualised Apple M4 Mac (headless Chrome 159, Metal) and an NVIDIA L40S (headless Chromium 150, Linux, Vulkan).

Time per frame at 256 samples was within 5% of random in every case on the M4. On the L40S the glossy product took 7.2% longer on
WebGPU. `"random"` stays the default because of that case. Choose `"sobol"` for stills, above all with area lights.

### Screenshots and frame capture

- `app.screenshot({ includeLabels: true })` and `app.screenshotAsync(...)` draw the visible DOM labels into the PNG. The
  default leaves them out. `labelBurnInInstructions(app.diagnostics().labels)` returns the exact boxes and
  `drawLabelBurnIn(ctx, instructions, { leaderCap })` draws them on your own 2D canvas, which can hold a screenshot or
  several averaged frames. `leaderCap` sets the ends of leader lines (default `"round"`).
- `app.requestFrameCapture(frame)`, then a step, then `app.getFrameCapture(frame)` returns the linear HDR radiance of that
  frame; no runtime ids are needed. Pass an id map to also get an object-id image: nodes without a runtime id are counted
  in `unidentified`, and a node that has an id but is missing from the map throws `FRAME_CAPTURE_UNKNOWN_OBJECT`.
- `getFrameCapture(frame, { tonemapped: true, includeLabels: true })` adds `display`, the presented pixels with labels
  drawn in. Without `tonemapped`, labels come back as a separate RGBA overlay to composite after tone mapping.
- `await app.ready()` covers the latest mount, including one started by `app.setScene(...)`.

Diagnostics and recovery: `app.diagnostics()` reports `renderPath`, backend, passes, shadows and `shaderFailures`
([shader diagnostics](../api/shader-diagnostics.md)); `installSafetyNet` from `@aura3d/debug` detects black frames and
reloads one quality rung down ([safety net](../api/safety-net.md)); the [quality governor](../api/quality-governor.md)
moves quality at runtime. Order-independent transparency (`scene().transparencyMode("weighted")`): [weighted transparency](native-transparency.md).
Skinning and morph rendering: [skinning and morphs](skinning-and-morphs.md). Controls, picking, XR and context loss:
[controls, picking, XR and context](controls-picking-xr-context.md). Animation rendering: [animation](animation.md).

## Performance and bundle size

- [Performance skill](../../packages/aura3d-cli/skills/aura3d-performance/SKILL.md): measure first, then instancing, LOD,
  KTX2 and scene-kit budgets.
- [Bundle sizes](../../BUNDLE_SIZES.md): generated by `pnpm check:bundle-size` from `tests/reports/bundle-size.json`.
- [Bundle size of a small app](../api/parity-bundle-size.md): what a one-cube app loads and why.
- [Benchmarks](../benchmarks/readme.md): the three.js comparison harness and its evidence.

## Claims

The feature captures mentioned on this page ran on one Apple M6 Mac; [the summary](../../evidence/gpu-verify/6.5.0/summary.json) lists them per area, with what is
still open. The sampler comparison is newer and ran on the two machines it names. Rendering claims need pixel evidence: read [rendering proof required](../agents/rendering-proof-required.md) and
[claims and boundaries](../agents/claims-and-boundaries.md) before writing README, showcase or release text.
