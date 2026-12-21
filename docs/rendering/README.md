# Rendering in Aura3D

Everything that decides what a frame looks like: look presets, materials, lights and shadows, environments and skies,
post-processing and VFX, world systems (terrain, water, vegetation, weather, cities, space), surfaces, textures, shader
graphs and TSL, procedural geometry, and the renderer itself. Every name on this page is exported by `@aura3d/engine`
today; the tables are built from the export surface, so each row is a real call.

## How rendering is organised

- **One app owns the renderer.** `createAuraApp(target, { scene })` mounts a scene, creates the renderer, camera and frame
  loop, and compiles every node you add. You do not create a renderer, scene graph or loader by hand.
- **Scene code is declarative.** `scene().add(...)` takes nodes from the namespaces below. Most builders return a node you
  add directly. A few return a richer object: post passes go to `app.post.addPostPass(...)`, `{ nodes }` results are added
  with `scene().addMany(result.nodes)`, and procedural generators (for example `world.interactiveGrass`) return geometry or simulation handles you mount yourself;
  `scene().add(...)` throws `unknown-node-kind` for those, naming what to mount. The **Returns** column in each table
  says which.
- **Two backends, one scene.** WebGL2 is the default. `renderer: { backend: "auto" }` tries WebGPU first and falls back
  to WebGL2 on the same canvas; `backend: "webgpu"` asks for WebGPU only (`allowFallback` decides what happens when it
  is missing). Built-in shaders ship as paired GLSL ES 3.00 and WGSL. Some features are WebGPU-only (compute,
  `renderer.pathTrace`, `shadows.rayTraced`, storage textures); the table rows say so.
- **Quality is automatic.** `quality: "auto"` (default) renders plain scenes straight into the canvas and switches to the
  HDR multisampled path when the scene uses post-processing, transmission or custom shaders
  ([render path](../api/parity-render-path.md)). Every app gets default ambient occlusion and bloom from the `medium`
  tier and screen-space reflections plus contact-hardening sun shadows from `high`; turn them off with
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

Shadow options on any shadow-casting light (`shadow: { softness, filter, fit, mapSize, cascades, bias }`) are in
[directional shadow softness](../api/shadow-softness.md) and [lights and shadows](../api/parity-lights-shadows.md).
`createAuraApp({ lighting: { maxShadowedLights, autoSunShadow, quality } })` sets the shadow budget.

| API | Returns | What it does |
| --- | --- | --- |
| `shadows.planar` | node | Stencil planar projected shadow on a ground plane. |
| `shadows.planarGeometry` | helper | Recompute planar shadow geometry for a moved caster. |
| `shadows.contact` | node | Screen-space contact shadows, or a footprint blob when given `footprint`. |
| `shadows.vsm` | node | Virtual shadow maps: clipmap pages with a cache. |
| `shadows.atlas` | node | Multi-light shadow atlas sized by screen coverage. |
| `shadows.rayTraced` | node | Ray-traced soft area shadows with denoising (WebGPU). |
| `shadows.blobShadow` | node | Blob footprint shadow (alias of the footprint form of `shadows.contact`). |

| API | Returns | What it does |
| --- | --- | --- |
| `lighting.radianceCache` | node | Online multi-bounce diffuse GI cache, no bake. |
| `lighting.bakeLightMap` | node | Progressive in-browser lightmap baker (diffuse, AO, SH). |
| `lighting.clustered` | node | Clustered forward lighting for many dynamic lights with a shadow atlas and local probes. |
| `lighting.probeSceneCapture` | helper | Adapt the engine renderer to a batch bake. |
| `lighting.bakeProbeGrid` | helper | Bake a light probe grid from a scene capture. |
| `lighting.bakeScene` | helper | Snapshot the visible scene and step the returned job across frames. |
| `lighting.progressiveLightmap` | helper | Progressive linear irradiance. |
| `lighting.probeFromCube` | helper | Project a typed cube or render-target readback into a world-space incident-radiance light. |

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
| `environments.outdoor` | Outdoor environment, optionally from a biome. |
| `environments.room` | Procedural room environment. |
| `environments.space` | Space environment. |
| `environments.underwater` | Underwater environment. |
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
| `sky.hillaire` | node | Physically based multi-scattering atmosphere (`earth`, `mars`, `titan`) with presets, sun, turbidity, ozone, stars, fog and environment capture on WebGL2 and WebGPU; shader-compile and mock-device tested, not yet captured on a real GPU. `volumetricClouds` is ignored with an `option-ignored` warning, and `aerialPerspective` haze is not applied to scene geometry. |
| `sky.aurora` | node | Procedural aurora curtain sky dome. |
| `sky.nebula` | node | Procedural nebula and starfield sky dome. |
| `sky.dayNight` | `.nodes` | Time-of-day sky (sun, moon, stars, clouds) plus a background colour; returns `{ nodes }`. |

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
| `effects.colorGrade` | node | Colour grade: contrast, saturation, temperature, tint, lift/gamma/gain. |
| `effects.antiAlias` | node | Anti-aliasing: `fxaa`, `taa` or `off`. |
| `effects.vignette` | node | Display vignette. |
| `effects.filmGrain` | node | Film grain. |
| `effects.chromaticAberration` | node | Radial chromatic aberration. |
| `effects.outline` | node | Object outline pass, width in pixels. |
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
| `effects.depthOfField` | node | Depth of field; `focus` is a linear-distance fraction. |
| `effects.bokehDof` | post pass | Polygonal or anamorphic bokeh depth of field. |
| `effects.motionBlur` | node | Per-object motion blur from GPU velocity for opaque rigid geometry. |
| `effects.halation` | post pass | Red-emulsion film halation. |
| `effects.filmStock` | post pass | 35 mm film-stock tone curve, grain and shift-lens pass. |
| `effects.bodycam` | post pass | Fisheye bodycam lens pass. |
| `effects.retroDither` | post pass | 360p 4x4 Bayer ordered-dither retro pass. |
| `effects.crtMonitor` | post pass | CRT monitor post pass: curvature, scanlines, phosphor mask. |
| `effects.anamorphicFlare` | post pass | Anamorphic lens flare with anti-firefly HDR downsample. |
| `effects.heatHaze` | post pass | Rising heat-haze refraction. |
| `effects.lensRain` | post pass | Raindrops and condensation on the camera lens (post pass). |
| `effects.underwater` | node | Underwater optics post pass: absorption, Snell's window, god rays, caustics. |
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
| `effects.globalIllumination` | node | Diffuse global illumination: probe GI on WebGPU, screen-space GI fallback. |
| `effects.screenSpaceReflections` | node | Screen-space reflections against renderer depth. |
| `effects.voxelReflections` | node | Voxel cone-traced reflections that fill in off-screen areas SSR cannot see. |
| `effects.contactShadows` | node | Screen-space contact shadows multiplied into the shadow-casting directional light. |
| `effects.ffxDenoise` | node | Temporal denoiser for shadows and reflections, plus a progressive beauty-shot denoiser. |
| `effects.godRays` | node | Screen-space god rays from a light through scene depth. |
| `effects.volumetricBeam` | node | Soft volumetric light shaft (searchlight, window light through haze). |
| `effects.fog` | node | Scene fog (linear, exp, exp2 or height). |
| `effects.depthFog` | node | Depth-based fog. |
| `effects.volumetricFog` | node | Depth-aware volumetric fog with in-scattering. |
| `effects.fogVolume` | node | Froxel volumetric fog volume. |
| `effects.vdbVolume` | node | Raymarched OpenVDB volume (`.vdb`, `.wvdb`) from a typed asset. |

**VFX, particles and destruction**

| API | Returns | What it does |
| --- | --- | --- |
| `effects.particles` | node | CPU particle emitter. |
| `effects.gpuParticles` | node | Compute particles with depth-buffer collision on WebGPU; WebGL2 fallback. |
| `effects.softParticles` | node | Depth-softened billboard particles. |
| `effects.meshParticles` | node | Instanced mesh particles with gravity, drag, spin and ground bounce. |
| `effects.flipbook` | node | Flipbook sprite-sheet effect (explosions, muzzle flashes). |
| `effects.pixelVfx` | node | Procedural pixel-art VFX flipbook from a built-in preset catalogue. |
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
| `effects.tornado` | handle | Volumetric tornado funnel with dust skirt and a vortex force field. |
| `effects.spell` | node | Procedural elemental spell VFX by kind. |
| `effects.bladeSlash` | node | Swept blade-slash ribbon. |
| `effects.cloth` | node | GPU cloth (`net`, `cape`, `flag`, `sail`). |
| `effects.shatterReform` | node | Shatter one mesh into Voronoi shards that reform into another. |
| `effects.splinterBurst` | helper | Directional wood-splinter burst. |
| `effects.metalDent` | helper | Dent a sheet-metal mesh at a point. |
| `effects.decal` | node | GPU projected PBR decal. |
| `effects.meshPaint` | helper | Persistent UV-space painting on a mesh (paint, mud, burn, scorch). |
| `effects.tireTrails` | handle | Tyre skid and drift ribbons on multiple surfaces. |
| `effects.audioReactive` | node | Web Audio spectrum and beat analysis packed into textures for shaders. |

Gameplay impact bursts (`app.effects.burst(kind, position)`) and their sizes: [impact presets](../api/vfx-presets.md).
Flipbook sprite sheets: the `aura3d-game-art` skill.

## World systems

Terrain, water, vegetation, weather, cities, space and persistence. Rows marked **node** go straight into
`scene().add(...)`. Rows marked **handle** are generators: they return `.handle` (simulation state, geometry buffers,
shader sources) plus a descriptor, and you mount what they produce yourself, and `scene().add(...)` throws `unknown-node-kind` if you pass one; for example
`world.groundTrail(...).handle.field` drives a `geometry.custom` patch with `material.custom`.

| API | Returns | What it does |
| --- | --- | --- |
| `world.environmentProfile` | helper | Deterministic environment profile (time of day, weather) for `world.environmentFrame`. |
| `world.environmentFrame` | helper | Evaluate an environment profile at an explicit time. |
| `world.terrain` | node | Heightfield terrain with layered splat materials, holes and LOD patches. |
| `world.water` | node | Water surface: Sierra spectrum by default, `oceanFFT`, `stylized` or `classic` modes. |
| `world.waterNextGen` | node | Next-generation water builder behind `world.water` (`oceanFFT` on WebGPU, `stylized`). |
| `world.underwater` | handle | Underwater biome: kelp, bubbles, plankton, fish schools, god rays, caustics. |
| `world.waterfallVolumetric` | handle | Volumetric backlit waterfall with spray plumes. |
| `world.clouds` | handle | Cloud-deck description (`.spec`) only: no renderer draws volumetric clouds, and `scene().add` rejects it with `unknown-node-kind`. |
| `world.scatter` | helper | Deterministic scatter plan over a surface (instance counts, per-asset placement, checksum). |
| `world.grass` | node | GPU-generated grass field on terrain or a `heightAt` function. |
| `world.interactiveGrass` | handle | Touch-reactive GPU grass with trample, mow, scorch and regrowth. |
| `world.tree` | node | Procedural tree (oak, pine, aspen, ash, mangrove, palm, bush; four seasons); `.geometry`, `.materials` and `.sourceNode` stay available. |
| `world.forest` | node | Procedural forest, instanced per species. Mounted at full detail: its LOD and horizon-impostor bands are not applied when added to a scene. |
| `world.createTreeMaterials` | helper | Bark and leaf materials for a tree species and season. |
| `world.waterfall` | handle | Two-curtain animated waterfall with plunge-pool foam. |
| `world.erodeHeightfield` | helper | Run deterministic seeded droplet hydraulic erosion on a `width × depth` row-major heightfield without mutating the input array. |
| `world.paintSurface` | handle | Persistent wet-paint splat surface with impact ripples and drying. |
| `world.groundTrail` | handle | Deformable snow, sand or mud tracks that follow the camera. |
| `world.destructible` | node | Breakable structure group (`timber`, `brick`, `concrete`, `glass`). |
| `world.snowCover` | node | Snow cover with footprint deformation, sparkle and melt. |
| `world.aeolianSurface` | node | Wind-rippled sand or snow surface with glints and blowing grains. |
| `world.flowerMeadow` | node | Compute-culled wildflower meadow with LOD and wind. |
| `world.flock` | node | GPU boids flock (birds, fish). |
| `world.leaves` | node | Falling and drifting leaves. |
| `world.fireflies` | node | Fireflies and floating motes. |
| `world.crowd` | node | Animated crowd impostors. |
| `world.foliageRustle` | handle | Wind and contact rustle for a foliage node. |
| `world.understory` | node | Ground-cover understory plants. |
| `world.livingTree` | handle | Tree with living wind and growth animation. |
| `world.voxelDestructible` | node | Chunked voxel destruction with live `.carve(...)` and island splitting. |
| `world.metaballs` | node | Marching-cubes metaballs. |
| `world.sdfVolume` | node | CSG SDF volume (sphere, box, cylinder; union, subtract, smooth union) meshed on the GPU or CPU. |
| `world.meshCache` | node | Streaming baked mesh cache player (`.abc`, `.webabc`) for simulations. |
| `world.city` | handle | Procedural city: street graph, lots, modular facades, bridges, highway. |
| `world.roadSpline` | node | Spline-extruded multi-lane road with banking, bridges, guardrails and streetlights; optional `roadMaterial`, `guardrailMaterial`, `pierMaterial`. |
| `world.osmCity` | handle | Streaming city from binary OpenStreetMap data. |
| `world.planet` | node | Planet with atmospheric scattering from ground to orbit, optional rings. |
| `world.blackHole` | node | Black hole with gravitational lensing and an accretion disk. |
| `world.floatingOrigin` | node | Floating-origin recentering for very large worlds. |
| `world.portal` | node | Recursive see-through portal with teleportation. |
| `world.terrainDem` | helper | Terrain from a DEM (GeoTIFF) source. |
| `world.snapshot` | helper | Capture a named world checkpoint. |
| `world.restore` | helper | Restore a named world checkpoint. |
| `world.resetDeformations` | helper | Reset dents, shatters, voxel craters and paint splats. |
| `world.layers` | helper | Enable, disable or toggle named scene layers. |
| `world.pcg` | node | Deterministic procedural-content graph: biome scatter with road and river exclusion. |
| `world.spline` | helper | Catmull-Rom spline handle for roads, rails and placement. |
| `world.extrude` | node | Extrude a profile along a `world.spline`. |
| `world.kits` | value | Prefab kits: `city`, `interior`, `trackside`, `space`. |
| `world.placeAlong` | `.nodes` | Place items along a spline. |
| `world.placeGrid` | `.nodes` | Place items on a grid. |
| `world.placePoisson` | `.nodes` | Poisson-disc placement over a shape. |
| `world.room` | helper | Room shell nodes (floor, walls, ceiling). |
| `world.street` | helper | Street segment nodes. |
| `world.biome` | node | Biome node: sky, fog, sun, post preset and environment as one unit. |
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
| `weather.rainOccluded` | handle | Rain that stops under roofs, with splash ripples. |
| `weather.rain` | handle | Rain builder; `{ occluded: true }` adds roof occlusion and splashes. |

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

| API | What it does |
| --- | --- |
| `surfaces.mirror` | Horizontal planar mirror sampling a live reflection target (three.js `Reflector`). |
| `surfaces.glass` | Vertical refracting glass pane that captures its background each frame (three.js `Refractor`). |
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
| `instances.model` | P2 instanced GLB models: one draw class for repeated static models. |

| API | What it does |
| --- | --- |
| `batched.mesh` | Batched mesh: many geometries in one draw with per-instance visibility. |

| API | Returns | What it does |
| --- | --- | --- |
| `lod.octahedralImpostor` | handle | Bake an octahedral impostor for distant copies of a model. |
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
| `decals.gpuPool` | helper | Ring-buffered GPU decal pool. |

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

- **`tsl`** (459 members): a node-graph shading language with a three.js TSL-like surface, implemented by Aura3D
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
| `@aura3d/engine/geometry-tools` | Mesh operations: `simplifyAuraMesh`, `tessellateAuraMesh`, `weldAuraGeometry`, `quantizeAuraGeometry`, MikkTSpace tangents, UV atlas, surface sampler, curve deform, extruded text (`createAuraTextGeometry`, `loadTypeface`), procedural car/skyscraper/coaster geometry | [helpers and addon geometry](../api/parity-geometry-addons-helpers.md) |

## Renderer, workers and diagnostics

`createAuraApp` renderer options: `backend` (`"webgl2" | "webgpu" | "auto"`), `allowFallback`, `requiredFeatures`,
`renderScale`, `drawingPath` (`forward | deferred | meshlet | visibility`), `textureBudgetBytes`, `textureResidency`,
`runtimeQualityPolicy`, `targetFrameRate`, `shaderFailures` (`skip | magenta | throw`), `transmission`,
`alphaToCoverage`. Top-level: `quality`, `effects`, `output` (tone mapping, exposure, preset, alpha mode),
`lighting`, `pixelRatio`, `frameMode`, `worker`.

| API | What it does |
| --- | --- |
| `renderer.upscaler` | Temporal upscaler with a WebGL2 fallback. |
| `renderer.pathTrace` | Progressive WebGPU path tracer with denoiser. |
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

Diagnostics and recovery: `app.diagnostics()` reports `renderPath`, backend, passes, shadows and `shaderFailures`
([shader diagnostics](../api/shader-diagnostics.md)); `installSafetyNet` from `@aura3d/debug` detects black frames and
reloads one quality rung down ([safety net](../api/safety-net.md)); the [quality governor](../api/quality-governor.md)
moves quality at runtime. Weighted transparency on the lower-level renderer: [weighted transparency](native-transparency.md).
Skinning and morph rendering: [skinning and morphs](skinning-and-morphs.md). Controls, picking, XR and context loss:
[controls, picking, XR and context](controls-picking-xr-context.md). Animation rendering: [animation](animation.md).

## Performance and bundle size

- [Performance skill](../../packages/aura3d-cli/skills/aura3d-performance/SKILL.md): measure first, then instancing, LOD,
  KTX2 and scene-kit budgets.
- [Bundle sizes](../../BUNDLE_SIZES.md): generated by `pnpm check:bundle-size` from `tests/reports/bundle-size.json`.
- [Bundle size of a small app](../api/parity-bundle-size.md): what a one-cube app loads and why.
- [Benchmarks](../benchmarks/readme.md): the three.js comparison harness and its evidence.

## Claims

Rendering claims need pixel evidence: read [rendering proof required](../agents/rendering-proof-required.md) and
[claims and boundaries](../agents/claims-and-boundaries.md) before writing README, showcase or release text.
