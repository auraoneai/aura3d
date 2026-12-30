# Changelog

Version: 6.7.0

Public claims and release wording are governed by `docs/project/product-studio-claim-registry.md`.

## Unreleased

- **Lost graphics device:** a `createGame` game draws again after the browser's GPU process restarts, and the recovery screen offers
  Resume. It used to stay on "Recovering graphics". `createContextLostScreen` and `wireContextLoss` accept `onResume`.
- **Games:** Top Tennis no longer freezes its court when the venue changes. Roadster Hours and Last Train no longer log an error when the
  route or the time of day changes.
- **Less flashing in the games:** passing scenery, lane marks, gates, hit effects and full-screen colour flashes are calmer, and fast camera
  moves smear or soften what rushes past. This is always on. `tools/real-gpu/flash-check.mjs` records a game with its full-screen HTML
  layers and runs `aura3d film qa` on it. A pass is evidence, not a safety certification.
- **Games, loading and memory:** Saltwind Highway and Lamplight Line no longer start more and more timers while the page is open; Saltwind Highway's
  page used to grow from 2 to 14 GB in three minutes. Craterline GP no longer stops at its loading screen on an iPhone. Aura Links changes holes
  without a two-second freeze on WebGL2.
- **New effects in 23 games:** for example wheel ruts, puddles and tyre spray, turf scars, chalk marks, paint blobs, stream foam, wreckage and
  blocks that break. They are height fields and thrown pieces, not physics simulations.

## 6.7.0 (2026-12-28)

A feature release: material simulation that meets moving objects, liquid surfaces, a safety check for finished films, and a lower-noise path-tracing option. Some defaults behave differently. Upgrade notes: [Upgrading to 6.7.0](docs/migration/6.1.md#upgrading-to-670).

- **Film checks:** `aura3d film qa <video|frames>` finds unsafe flashing, black, dark and frozen spans, one-frame pops and bad loop points. `aura3d render take` now runs it on the film it encodes and reports failure on unsafe flashing (the file is kept). The check needs `ffprobe` beside `ffmpeg`, and the command also reports failure when it cannot run; `--no-qa` skips it. The Animation Studio flash gate also catches flashing in part of the frame, so a video that passed before can fail.
- **Sand, snow and mud:** `physics.mpm` resolves sphere, box and capsule colliders inside the solver with friction, so material reacts differently to them than before. New `"wet-sand"` material, several materials in one simulation, and `substeps: "auto"`, which runs in slow motion instead of becoming unstable when a budget caps it.
- **Path tracing:** `renderer.pathTrace({ sampler: "sobol" })`, opt-in. In three test scenes on an Apple M4 and an NVIDIA L40S its error was 0.46 to 1.00 times that of `"random"` at the same sample count. The default stays `"random"`, because one case took 7% longer per frame on the L40S.
- **Fluids (prototype):** `physics.fluidSurface` draws a particle fluid as a liquid mesh; `physics.whitewater` adds spray, foam and bubbles.
- **Geometry:** `bevelAuraMesh` in `@aura3d/engine/geometry-tools` bevels the sharp edges of any closed mesh.
- **Reflections:** screen-space reflections on curved glossy surfaces are filtered, so they show fewer dots and bands. Flat floors are unchanged.
- **WebGPU start-up:** the renderer asks for an adapter a second time when the browser first answers with none, which Chrome can do while its GPU process starts. A simulation whose device arrives late keeps its own substep budget.

## 6.6.2 (2026-12-25)

A small speed patch for rendering in a worker and for motion blur, both off by default in the showcase games. No API changes. Upgrade notes: [Upgrading to 6.6.2](docs/migration/6.1.md#upgrading-to-662).

- **Worker rendering (opt-in):** a frame that ends just past its refresh no longer costs the next one, and transforms that did not change are not sent to the worker again. In ten showcase games it now shows 0.965 to 1.19 times the page's frames.
- **Motion blur** does less work per frame: groups that are out of view, too slow to show or new this frame are not drawn into its velocity pass, see-through objects keep no history for it, and its per-object records are reused. In Roadster Rush on WebGPU, uncapped, it adds 5.3% per frame instead of 6.5%; at 60 Hz it costs no frames.
- **Bunker Zero:** the panels on screen during play no longer blur the picture behind them, which cost about 3 ms of GPU time a refresh with worker rendering.

## 6.6.1 (2026-12-24)

A speed patch: every showcase game now runs on WebGPU at 0.92 or more of its WebGL2 frame rate. No API changes. Upgrade notes: [Upgrading to 6.6.1](docs/migration/6.1.md#upgrading-to-661).

### Speed

- **WebGPU:** draws share one block of light, shadow and fog data instead of uploading their own, and post passes no longer read back what they overwrite. Against WebGL2, in drawn frames on one Apple M6 Mac: Drift and Deliver went from 0.79 to 0.98, Heatsink (port) from 0.84 to 1.01, Ninja Runner from 0.92 to 0.98, Aura FC from 0.92 to 1.00 and Splat Turf from 0.95 to 1.00.
- **Motion blur** reads fewer texels, and objects that barely move are not drawn a second time. On WebGPU it adds about 3% to the frame in Heatsink instead of about 8%. In Roadster Rush it still adds 4 to 7%.

### Games

- Splat Turf, Ninja Runner, Aura FC, Drift and Deliver and Heatsink (port) default to WebGPU.

## 6.6.0 (2026-12-24)

A feature release: more games run at full speed on WebGPU, new projects build with Vite 8, and several starter templates that could not be played are fixed. No API changes incompatibly. Upgrade notes: [Upgrading to 6.6.0](docs/migration/6.1.md#upgrading-to-660).

### Added

- `createGame({ warmUp })` holds play, `ready()` and the page's ready flag until your own warm-up ends. `createAuraApp` gains `routeReadyAfter`.
- `app.effects.decal` takes a `texture` (asset or URL), `fadeOut` and `fade`. Labels take `occlusionPolicy: "dim" | "hide"`. Both worked before but were missing from the types.
- New projects build with Vite 8: a template needs a 125 MB Node heap instead of 1.4 to 1.7 GB. They need Node 20.19+ or 22.12+; Vite 7 still works. On Vite 8, `auraDecodersPlugin` puts a one-page app's startup code in one file; `groupStartup: false` turns that off.
- `@aura3d/assets` has a Backblaze B2 storage adapter, and `@aura3d/debug` can report to Sentry through `SENTRY_DSN`.

### Speed

- **WebGPU does less work per draw:** opaque shadow casters draw in one pass, moving a node no longer scans the scene for sky and fog, and layouts, pipelines and textures are looked up less often. Against WebGL2, Roadster Rush went from 0.81 to 0.98 of the drawn frames, Strange Orbit from 0.83 to 0.97 and Aura Diamond from 0.86 to 0.98 (Apple M6 Mac).
- **Rendering in a worker** draws more frames: Ramayan 40 a second instead of 33, Bunker Zero 33 instead of 28, Cross Hop 47 instead of 39. Five of ten games now reach 97% of the page's frame rate. It stays opt-in.

### Fixed

- `installSafetyNet` judges only frames that were drawn. It could read the canvas before a draw, see black and reload a healthy game at lower quality.
- `UnlitMaterial` meshes and lines draw in a low-level `Renderer` on WebGPU. They were skipped.

### Templates

- **Falling blocks** is playable: the first piece moves and rotates, and the board is drawn at its real size. **Game slice** too: the player moves, jumps and collects pickups.
- The character-controller hero is 1.62 m tall, characters in the three animation templates stand on the ground, and the asset inspector shows assets at their real size.
- Templates report `data-aura3d-ready` only once a complete frame is on screen.

### Games

- Roadster Rush, Aura Diamond, Patrol Wing, Teleoperator, Last Train, Number Surge and Tidebound default to WebGPU. Heatsink (port) and Ninja Runner default to WebGL2, where they draw more frames.
- Tidebound starts on WebGPU with Chrome's frame cap off. Roadster Rush no longer shows an empty screen after loading on WebGL2, and Glint Courier no longer starts with pieces missing.
- Soundglass (not on the site yet): readable title, the engine's audio, and it builds on its own.

## 6.5.3 (2026-12-24)

A patch release: every `create-aura3d` template starts again, and motion blur on WebGPU costs less than half as much. No API changes incompatibly. Upgrade notes: [Upgrading to 6.5.3](docs/migration/6.1.md#upgrading-to-653).

### Fixed

- **Diagnostics overlay:** an app that opens the overlay starts again, on WebGL2 and WebGPU. While shaders compiled, a long list of waiting draws cut later sections out of the overlay's report, and the app stopped with "Cannot read properties of undefined (reading 'exposure')" and an empty canvas. The `racing-starter`, `asset-inspector`, `animation-channel`, `episode-builder` and `prompt-animation-channel` templates were affected. Seen in 6.4.2, 6.5.1 and 6.5.2.
- **`app.diagnostics().renderer`** keeps every section while shaders compile.
- **Toon materials on WebGPU:** `AnimationToonMaterial` draws meshes that have no vertex colours. The `animation-studio` template was black there.
- **Label occlusion:** `occlusionPolicy` on a label works. It was documented but had no effect.
- **`cinematic-scene` template:** screenshots taken by automated browsers show the lit scene instead of a black frame.

### Speed

Frame times on one Apple M6 Mac, WebGPU, counted in drawn frames.

- **Motion blur on WebGPU costs less than half as much.** It adds about 7% to the frame in Roadster Rush (25% in 6.5.2), 6% in Heatsink (19%) and 5% in Strange Orbit (13%). On WebGL2 it adds 21% in Roadster Rush (28%). The 13% in the 6.5.2 notes was measured another way and was too low.
- Iron Crown is back to its 6.4.2 frame time; 6.5.2 took 6% longer. Aura Links takes 7% less time than in 6.5.2. Ramayan did not change.
- WebGPU remembers which shader program each draw uses, and simple moving objects skip most of the per-draw work for motion blur and contact shadows.

### Building and tools

- The release checks now scaffold and build every template and start it on WebGL2 and WebGPU.

## 6.5.2 (2026-12-23)

A patch release that fixes missing effects, freezes and black frames. No API changes incompatibly. Some pictures change: see [Upgrading to 6.5.2](docs/migration/6.1.md#upgrading-to-652).

### Fixed

- **Physical materials in bundled apps:** an app that uses `@aura3d/rendering` and `@aura3d/assets` without `@aura3d/engine` keeps clearcoat, sheen, transmission and the other coatings in a production build. They load in a separate file only when a scene uses one.
- **Colours:** every CSS colour name, `oklch()` and `hwb()` work from the first scene of a production build. In 6.5.1 a name such as `"tomato"` threw `COLOR_INVALID` and drew a black page.
- **Environments and geometry in bundles:** `environments.outdoor`, `room`, `space` and `underwater` draw their own light in a production build instead of the studio's, and `environments.pmrem` and `geometry.load` / `parse` work there. Also on `@aura3d/engine/v5`.
- **Scene switches on WebGPU** keep the last frame on screen until the new scene draws, instead of a blank canvas.
- **A light that arrives** no longer freezes the picture for 1 to 3 frames. The new light itself appears when its shaders are ready.
- **Model opacity:** changing a loaded model's opacity while the app runs switches it between solid and see-through.
- **Decals:** `app.effects.decal` lies flat on the surface it marks.
- **Tornado:** `effects.tornado` strands show no grain up close, at no extra cost.
- **Physics:** a body moved and put to sleep stays where it was put, instead of waking, falling and making every later step expensive.
- **Camera:** `app.camera.evidence()` answers before the app has mounted. A `game.juice` shake in the first frames threw inside `onFrame`.
- **Virtual shadow maps:** 13 showcase apps mounted `shadows.vsm(...).postPass`, which draws nothing. They add the node now, and the engine warns once when an app uses that pass.

### Lights

- Disc, sphere and tube area lights are integrated inside their outline. Against a high-sample reference the mean diffuse error falls from 6 to 40% to under 4%. They were mostly too dark, so these lights get brighter.

### Speed

- Contact shadows under spot and point lights take far fewer draws with the same picture. Iron Crown's mask went from 82 depth draws a frame to about 13.
- `shadows.vsm` draws each caster once per level. In three games it costs between 2% less and 4% more than the default cascades.
- WebGPU TAA drops one full-screen copy per frame.
- Lit materials without diffuse roughness, and fog without noise, no longer pay for those terms.
- Motion blur without TAA skips a mask, a copy of the draw list and objects that are slow or out of view. In Roadster Rush it still adds about 13%.
- `app.diagnostics()` computes its large sections only when you read them.
- WebGPU filters the smaller levels of data textures on the GPU.
- The smallest app starts with about 2 KB less JavaScript (gzip).

### Worker rendering

- Apps that render in a worker (`worker: { createWorker }`) draw the same picture as other apps: visual defaults, post effects, world nodes, live text and cloned characters. **An existing worker app may look different.**
- They support physics, DOM labels, the diagnostics overlay, `app.precompile`, `app.capture`, `app.quality`, model `materials` / `animation` handles and `onShaderError`.
- Fixed: calls made before a worker app had finished loading were lost.
- It stays opt-in. It frees the page's main thread, but does not make games faster: in ten games the frame rate changed by between +6% and -24%, and input delay rose. Measured numbers: [`docs/api/worker-renderer.md`](docs/api/worker-renderer.md).

### Wide colour

- On a Display-P3 canvas, colours outside sRGB reach the screen unclipped on WebGL2 and WebGPU, for base and emissive colours, also in the first scene of a production build. Custom `after-tonemap` passes run there on WebGL2 too.

### Building and tools

- `vite build` with `auraDecodersPlugin()`, which every template uses, needs about 225 to 500 MB less memory.
- New in `@aura3d/rendering`: `ensureMaterialLobes()` and `prepareProbeSky()`.
- `aura3d import-three` keeps the three.js look in new scenes. For a scene generated earlier, add the `effects` option by hand.
- `aura3d info` lists the real options of `material.carPaint`.

### Games

- Aura Hoops: no white flash during camera swings at Rucker, the chase camera no longer passes through floodlight masts, and jams leave spray tags that fade over 20 seconds.
- Slingshot Siege: physics steps cost less in crowded levels.
- Veer Wonder World: Home Nook and Moonlit Nursery use disc lights again.
- Every game runs on both backends, and most default to the one that drew more frames for them on a real GPU. (Corrected 2026-12-24: five ported games stayed on WebGPU, which drew 0.83 to 0.90 times the WebGL2 frames for them. Fixed in 6.6.0.)

## 6.5.1 (2026-12-23)

A patch release: no API changes incompatibly and no default changes. Upgrade notes: [`docs/migration/6.1.md`](docs/migration/6.1.md#upgrading-to-651).

### Speed

- Contact shadows check each object once per frame instead of twice when only built-in shader features are in use, and shader text and texture slots are read once instead of every frame. Against 6.5.0 on one Apple M6 Mac: Aura Diamond 0.86 of the frame time, Aura Links 0.92, Patrol Wing 0.92, Iron Crown 0.93. Slingshot Siege, Aura Hoops, Strange Orbit and Ramayan did not change by more than 2%.
- Motion blur and TAA cost less in scenes with many moving objects. In Roadster Rush, motion blur adds 13% to the frame instead of 32%.
- `world.grass` draws only the grass in view, in far fewer draws. In Aura Links it adds under 1% to the frame instead of about 5%.

### Effects and world

- `effects.tornado` has twisted strands, a ragged top and a dust skirt that meets the ground and objects. In a close-up test scene it takes about half the frame time.
- Fixed: a tornado without a runtime id stood at twice its `position`.
- `surfaces.reflection({ kind: "water-refraction" })` shows natural ripples and moving light on the bed instead of a steep checker pattern.
- `world.waterfallVolumetric` no longer shows a crosshatch.

### Assets

- Five Kenney library models include their textures, and `assets resolve` copies the texture files a library model keeps beside it.

### Packages and licences

- `@aura3d/assets` no longer loads the whole renderer. An app that imports it next to `@aura3d/engine` needs about 400 MB less memory to build.
- New entries `@aura3d/rendering/asset-runtime` and `@aura3d/animation/asset-runtime`: the parts `@aura3d/assets` uses.
- `@aura3d/rendering`, `physics`, `animation`, `assets`, `cli` and `create-aura3d` now include `THIRD_PARTY_NOTICES.md` with the copyright lines and licence texts of the projects they adapt. `@aura3d/assets` and `create-aura3d` also include the Aura3D `LICENSE`.
- Corrected the GLSL Studies copyright line and added missing notices, including three.js, Baking Lab, AMD FidelityFX, Intel OIDN and AVBD.

### Animation Studio and labels

- The studio draws its labels with the engine's label drawing, the same way in single and motion-blurred frames. Single frames are unchanged.
- `drawLabelBurnIn` accepts an optional `leaderCap` for the ends of leader lines. The default is unchanged.

### Games

- Craterline GP: the checkpoint gates have a new light curtain.

## 6.5.0 (2026-12-22)

Aura3D 6.5.0 makes most of the engine's one-call builders into scene nodes that draw on WebGPU and WebGL2: volumetric clouds, cities, waterfalls, reactive ground, ray-traced global illumination, soft area-light shadows and physics sims that step themselves. On one Apple M6 Mac, 725 of 726 real-GPU cases pass; the other, the cost of TAA on WebGPU, ran 1.04 to 1.15 times as long as MSAA against a limit of 1.1 (`evidence/gpu-verify/6.5.0/summary.json`). Upgrade notes: [`docs/migration/6.1.md`](docs/migration/6.1.md#upgrading-to-65).

### Behaviour changes to check

- **TAA works on both backends and is opt-in:** `effects: { antiAlias: "taa" }`. `medium` and `high` draw with 4x MSAA, `low` with FXAA, and only `ultra` uses TAA on its own. TAA adds a velocity pass that draws every moving object a second time, so a scene with many moving draws pays for it on the CPU. 6.4.2 asked for TAA on `high` and fell back to 4x MSAA when it could not track every moving object; `high` now always starts from MSAA.
- **`effects.motionBlur()` draws in more apps.** It was often skipped in 6.4.2. It uses the same velocity pass as TAA, so scenes with many moving draws get slower; remove the node if you do not want it.
- **`effects.globalIllumination()` now ray-traces light probes** (`model: "auto"` means DDGI). Pass `model: "ssgi"` for the screen-space pass.
- **`effects.contactShadows()` covers shadowed spot and point lights**, so contacts near lamps get darker. Pass `lights: "sun"` for the old behaviour.
- **World systems and looks are on without a flag.** `world.grass`, `world.scatter` and WebGPU `world.terrain` now draw in apps where they drew nothing. They add frame time: a dense `world.grass` field nearly doubled it in one of our games, so check yours. A look also sets the background colour if you set none. Turn them off with `qualityRebuild: { flags: ["-world"] }` or `["-looks"]`.
- **`environments.outdoor`, `room`, `space` and `underwater`** light the scene with their own sky or room instead of the studio. They add no sun and no background.
- **`aerialPerspective` on `sky.hillaire` is off** unless you pass `true`.
- **Physics-FX nodes step themselves** and collide with the app's physics world. Calling `step(dt)` in `onFrame` still works and replaces the automatic step. `autoStep: false` turns it off.
- **`shadows.vsm(...).postPass` and `shadows.rayTraced(...).postPass` no longer darken the picture.** The shadow is computed in the lighting now, so the pass only copies the frame and is disabled. `postPass`, `shaders` and `uniformPack` are deprecated. Add the shadow node itself with `scene().add(...)`.
- **Some returned handle types gained required members:** the handles of `world.forest`, `lod.octahedralImpostor`, `effects.meshPaint`, `decals.gpuPool`, `effects.underwater` and `renderer.pathTrace`, the result of `prefabs.articulated`, and the builders of the shadow, cloth, rope, fluid, `mpm`, deformable, destructible, `gpuAvbd`, pixel-VFX and audio-reactive effects. Code that uses what the engine returns is not affected. A hand-written mock of one of these types, usually in a test, no longer compiles until it has the new members; write it as `{ ... } as Partial<T> as T` to keep it short.
- **`tsl.supportedNames` lists more names, and only the leading ones keep their index.** Look names up with `includes`, not by position.
- **What `scene().add` mounts:** `physics.particleFluids` and `physics.mpm` draw as `points`, `physics.destructible` and `physics.gpuAvbd` as groups of instanced blocks, and `world.*` generators as groups. `toJSON()` on the fluids, `mpm` and the `world.*` builders returns the same descriptor as in 6.4.2.
- **`app.ready()` also waits after `app.setScene(...)`.** Before, it resolved before the new scene had mounted.
- **FBX imports may change pose or facing.** Rotations on several axes combine in the right order, and the default axis conversion no longer mirrors the model.
- **Rough and cloth materials shift slightly.** Diffuse roughness conserves energy and the sheen table is more accurate at grazing angles.
- The `low` tier keeps one shadow-casting local light instead of none.

### Sky and world

- `world.clouds()` and `sky.hillaire({ volumetricClouds })` draw a raymarched cloud layer with wind, ground shadows and light shafts.
- `sky.hillaire` draws earth, mars and titan atmospheres that light the scene, with optional distance haze (`aerialPerspective: true`).
- These builders are now plain `scene().add(...)` nodes: `world.city`, `osmCity`, `waterfall`, `waterfallVolumetric`, `underwater`, `interactiveGrass`, `paintSurface`, `groundTrail`, `livingTree`, `foliageRustle`, `terrainDem`, `tree`, `forest`, `roadSpline`, `effects.tireTrails`, `effects.tornado`, `weather.rain`, `lod.octahedralImpostor` and `prefabs.articulated`.
- Surfaces react to your runtime nodes: `trampleBy`, `splatBy`, `rutsBy`, `wheels`, `interactors` and `follow`.
- `world.forest` picks a detail level for each tree. `world.biome` applies its post settings.
- `world.director().attach(app)` makes layers, camera takes and snapshots act on a running app. `world.lightning` is an alias of `effects.lightning`.

### Lighting and shadows

- Area lights: `disc`, `sphere` and `tube` shapes, textured and anisotropic emission, and soft shadows from rect, softbox and area lights, including two-sided panels.
- `shadows.vsm` (up to 8 cached levels), `shadows.atlas` and `shadows.rayTraced` do what their names say, on both backends. All three are opt-in. `shadows.vsm` is for large, mostly still scenes: each moving caster redraws the shadow pages it touches on every level, so with many moving casters it is slower than ordinary cascades.
- Alpha-tested, hashed and blended casters cut their shape out of shadows. `points`, `sprites.sprite` and `lines.*` accept `castShadow`.
- `lighting.radianceCache`, `lighting.bakeLightMap` and `effects.voxelReflections` add indirect light and off-screen reflections, traced in compute shaders on WebGPU and on the CPU on WebGL2. In the test rooms on WebGPU, one tracing pass costs at most 0.34 ms of GPU time for DDGI and 0.42 ms for the radiance cache. The 6 to 7 ms quoted before was the GPU queue's completion delay on the test Mac, not GI work; `summary.json` explains the method.
- `lighting.clustered` culls by depth correctly, so crowded scenes shade far fewer lights per pixel.
- Shadowed lights over the budget are named in a `LOCAL_SHADOW_BUDGET_EXCEEDED` warning.

### Effects and post-processing

- `effects.decal`, `decals.gpuPool().toNode()`, `effects.pixelVfx`, `effects.gpuParticles`, `effects.meshPaint().toNode()` and `effects.audioReactive({ bind })` draw or drive visuals once added.
- GPU particles run at full count on WebGL2 as well as WebGPU and bounce off the scene's current depth.
- `renderer.upscaler`, `effects.ffxDenoise` and `effects.underwater` mount their own post pass.
- WebGPU runs depth of field, motion blur, chromatic aberration, film grain, contact shadows and targeted outlines. Depth of field handles glass, instancing, skinning, MSAA and TAA.
- Motion blur follows each object's own movement.
- Flipbooks accept an atlas file and `frameStagger`; fog `noise` works on every tier; `effects.antiAlias({ intensity })` sets FXAA and SMAA strength.
- An effect that nothing can draw reports `EFFECT_NO_CONSUMER`.

### Materials

- `material.custom({ sceneDepth: true })` reads scene depth for soft edges and thickness.
- glTF transmission, volume, dispersion, clearcoat, sheen, specular, anisotropy, iridescence and diffuse roughness are checked against reference formulas. A material can use every extension texture at once on WebGL2.
- TSL materials gain `aoNode`, `envNode`, `lightsNode`, `shadowNode`, `outputNode`, `fragmentNode`, `vertexNode`, `depthNode` and `backdropNode`. Lit materials accept loops, early return, noise and derivatives.
- Textures can use UV sets 0 to 7.
- `material.solarSun` and `solarCorona` use real sun shaders, and `practical: true` ties a glowing surface to the time of day.

### Physics

- Fluids, snow, sand, rope, cloth, deformables and breakable structures are scene nodes that collide with Rapier bodies. `coupling: { twoWay: true }` lets them push back.
- `mpm`, `gpuAvbd` and `deformable` run in WebGPU compute and draw the frame they solve. On WebGL2 they run on the CPU with a smaller budget.
- Wheel rays that start inside a capsule return a hit instead of throwing.

### Large scenes, path tracing and reflections

- `instances.model` gains `lod`, `impostor`, `shadowLod`, `static`, `chunkSize` and `maxInstancesPerDraw`.
- `renderer.pathTrace()` is a scene node that path traces the whole scene on both backends, with a denoiser.
- `surfaces.reflection({ kind })` adds live mirrors, rippled glass and water, with shadows in the reflection.

### File formats

- FBX: blend shapes, cameras, lights, NURBS, constraints, IK, HumanIK characters, every texture slot and reflection maps.
- OpenEXR: every compression including HTJ2K, multipart files, layer selection, and EXR material textures.
- USD binary (`.usdc`), Rhino 3DM without a separate decoder, VOX materials and animation, OBJ vertex alpha, PVR with ETC and PVRTC, and NRRD volumes with 32-bit integer, float64 or split data.
- `scene().transparencyMode("weighted")` works in ordinary apps on both backends.

### App and renderer options

- `renderer.strictMount`, `compile`, `debug`, `resolution` and `msaa` take effect and report in `app.diagnostics().rendererMount`. 6.4.2 ignored the last four whatever you passed; a value they cannot use is still ignored, now with an `OPTION_IGNORED` warning, and throws under `strict`.
- `assets: { variant }` loads the `optimized`, `source` or `mobile` file of each model and checks its hash.
- `app.screenshot({ includeLabels: true })` draws DOM labels into the image. `app.getFrameCapture(frame, { tonemapped: true })` returns the presented pixels, and frame capture no longer needs runtime ids.
- `camera.roll` rolls the view.
- `timeline.sequence` and `timeline.ease` place and ease motion relative to other items.

### Animation Studio

- ExplainerMotion: 24 style packs, script-to-storyboard, 21 data and map overlays, 9 kinds of 3D explainer beat, procedural sound, text-safety checks, a thumbnail lab, launch films from a repository and localized versions.
- `scene qc` runs 11 gates. One 16:9 and one 9:16 reference episode passed all 11 on a real Apple GPU.
- `aura3d looks` finds and applies look recipes, and `aura3d look judge --compare` judges a look against the same shot without it.
- `@aura3d/mcp` grows from 16 to 25 tools, including validated edits to an episode document.

### Fixed

- Strict TypeScript consumers (`skipLibCheck: false`) can typecheck `@aura3d/engine` without Rapier or Recast installed. The package now ships `THIRD_PARTY_NOTICES.md`.
- `await app.ready()` after `setScene`, handle layers and parent transforms set before mount, and effects used before mount.
- Several built-in WebGPU shaders that Chrome refused to compile: GTAO, visibility AO, GPU particles, shader-graph noise and acoustics.
- WebGPU spot and point shadows no longer show wide acne stripes.
- Loading credentials set by the app are kept for hashed assets.
- A game or app that uses `prefabs` without physics no longer bundles Rapier.
- A bare scene with one model places the hero floor under the model's feet.

### Known limits

- `shadows.vsm` with many moving casters, and TAA in scenes with many moving draws, cost noticeably more CPU time than the defaults.
- No Windows, mobile or headset GPU was tested. See [known limits](docs/project/status/known-limits.md).

## 6.4.2 (2026-12-18)

### Highlights

- **Unified Aura3D Animation & YouTube Broadcast Factory (`templates/animation-studio/` + `editorial/`):**
  - Merged Animation Studio, the zero-Three.js Remotion hybrid editorial compositor (`editorial/`), and the generalized YouTube Broadcast toolchain into one `$0`-generative-video-cost, 100% Aura3D WebGPU & WebGL2 production factory (`0` `fal.ai` video dependencies, `0` `Three.js` / `R3F` / `@remotion/three`).
  - **True `createAuraApp` Broadcast Stage Host (`src/broadcast-stage-host.ts`) & `SceneDirectorRuntime` (`src/scene-director-runtime.ts`):** Mounts real `world.blackHole`, `world.planet`, `sky.nebula`, `effects.warpLines`, `world.terrainDem`, `world.osmCity`, `world.water`, `effects.fire`, `effects.filmStock`, `looks.npr`, and `looks.stylized` with a Frame-0 `whenReady()` post-pass barrier, locked `resolution.dynamic: false`, automatic `camera.cut()` TAA resets, independent `9:16` `cameraPortrait` + `cameraRail` framing, per-episode `dynamicInputs`, and `ShotTimeline.ts` camera/cut/morph runtime playback glue.
  - **10 Deterministic Built-In Sets & 3 Runnable Broadcast Pilots:** Upgraded all 7 classic sets (`studio`, `garage`, `office`, `kitchen`, `moon-garden`, `space-station`, `meadow`) and added 3 YouTube broadcast stages (`cosmic-stage`, `history-diorama`, `broadcast-desk`) plus runnable pilots (`pilot-black-hole-short.ts`, `pilot-saturn-earth-doc.ts`, `pilot-history-diorama-short.ts`).
  - **O(1)-RAM Real-GPU Streaming Capture & Shot-Boundary Sharding:** Upgraded `render-live.ts`, `render-core.ts`, and `render-parallel.ts` to stream frames directly via `ffmpeg -f image2pipe` (`16:9`, `9:16`, `both`, `--alpha`), enforce a strict Real-GPU Guard (Apple Silicon Metal WebGPU / Linux NVIDIA L4 ANGLE Vulkan WebGL2; refuses SwiftShader / `dpr < 1` / `frameStride > 1` on `final`), and shard cleanly along `doc.shots` boundaries.
  - **Remotion Hybrid Broadcast Compositor & Automated Broadcast Pipeline:** Added 9 zero-Three.js compositions (`ShortsVertical`, `DocMaster16x9`, `EpisodeCut`, `Hero3D12`, `Demo30`, `Trailer15`, `Data15`, `Portrait12`, `Voice20`) with Shorts-safe word-highlighted captions & archival `ArchivalCutawayLayer`, plus generalized CLI verbs (`set-look`, `audio-sync`, `repace`, `editorial set|overlay|cutaway|fetch-cutaway`, `compose`, `mix`, `qc`, `thumbnail`, `publish`) covering Kiro Prism ElevenLabs/Cartesia/Eleven Music (`PAID_TIERS`), NASA/Wikimedia PD/CC0/CC-BY cutaway fetching, `-14 LUFS` look-ahead ducking, 8-gate perceptual dHash motion-delta QC, `1280×720` thumbnails, `Unlisted`-first YouTube upload, and rebuilt Studio Web UI (`EditorialPanel.tsx`).
- **Relativistic Black Hole, Pinpoint Nebula Stars & NPR Engraving Shader Refinements (`@aura3d/rendering`):**
  - Replaced the thick unoccluded photon hoop in `RelativisticBlackHole.ts` with a foreground-occluded razor-thin golden-amber Kerr periapsis photon rim and gravitationally-lensed cosmic nebula.
  - Upgraded `AuroraAndNebula.ts` from coarse voxel cells to 3-band jittered radial Gaussian pinpoint stars (dual GLSL ES 3.00 + WGSL) and softened `NprStylizedLooks.ts` `engraving-hatch` diagonal cross-hatching.
- **Fleet & Storybook Polish (`veer.auraone.ai` + Showcase):**
  - Completed Pass 2 Pixar-storybook visual overhaul across all 8 worlds of `apps/veer-wonder-world/` (botanical `world.tree` groves, 1-draw WebGPU+WebGL2 swaying clover grass, wildflower drifts, crystal water, aurora night skies) and tree-shook public `@aura3d/engine` namespaces + cold-load streaming across all 40 live routes.

## 6.4.1 (2026-12-17)

### Highlights

- **Live WebGPU + WebGL2 Scene-Compiler Render Bridge for all 11 `6.4.0` Declarative World Primitives (`0 B` added to `one-cube`):**
  - Added lazy-loaded GPU compilation, per-frame animation, and disposal handlers in `@aura3d/engine` (`v64WorldHandlers.ts`) for `world.flock` (`living-flock`), `world.fireflies` (`living-fireflies`), `world.leaves` (`living-leaves`), `world.understory` (`living-understory`), `world.crowd` (`living-crowd`), `world.flowerMeadow` (`flowerMeadow`), `prefabs.neonSign` (`neon-sign`), `effects.lightning` (`branchingLightning`), `world.snowCover` (`snowCover`), `world.aeolianSurface` (`aeolianSurface`), and `world.pcg` (`pcg-biome-graph` / `pcg`).
  - Widened `scene().add(...)` / `addMany(...)` TypeScript types to accept all 11 builders directly without casts; minimal `one-cube` startup stays `33.32 KB gz` (`0 B` WASM).
- **Directing Stage Interactive Supercar & Physical River Wake (`apps/directing-stage/`):**
  - Split the bespoke Meshy PBR Emerald GT Supercar into body + 4 independent rolling and front-steering wheels mounted flush inside the wheel arches (zero sliding).
  - Replaced floating splash spheres with genuine `WATER_Y - 0.44` river submersion and a paired GLSL + WGSL hull bow-wave / concentric ripple / Kelvin V-wake shader, plus matte weathered Highland granite boulders and bridge-parapet guidance.
- **Wave 2 Deep Visual Integration Across All 36 Showcase Games + Core Showpieces (40/40 WebGPU Pixel-Verified):**
  - **4 new bespoke Meshy PBR hero GLBs:** Wheel-split spinning/steering *Apex Hypercar* (`showcase-roadster-rush`), wheel-split spinning/steering *Saltwind Spyder* (`showcase-roadster-hours-port`), *Thermal Racer* (`showcase-heatsink`), and *Siege Catapult* (`showcase-slingshot-siege`).
  - **Live `6.4.0`/`6.4.1` world systems across the entire 36-game fleet:** Relativistic `world.blackHole` & `sky.nebula` (*Polarity Orbs*, *Strange Orbit*), ringed Bruneton `world.planet` & `world.aeolianSurface` (*Craterline GP*, *Duneglide*, *Top Tennis*), `prefabs.neonSign` & `material.parallaxRoom` / `material.ledBillboard` (*Ember Courier*, *Gridlock Courier*, *Lamplight Line*, *Shadowstep Gauntlet*, *Beat Hopper*, *Vault Breakers*, *Blockfall Reactor*, *Aura Hoops 3D*, *Bank Shot*, *Bunker Zero*), `world.flock` / `world.flowerMeadow` / `world.leaves` / `world.fireflies` / `world.understory` (*Ramayan*, *Bellkeeper's Walk*, *Aura Links 3D*, *Pip's Big Leap*, *Tidebound*, *Slingshot Siege*, *Patrol Wing*, *Cross Hop*, *Cumulus Dash*, *Serpentine Sky Run*), and `world.crowd` cheering stands (*Aura FC 3D*, *Aura Diamond 3D*, *Iron Crown*, *Aura Hoops 3D*).
  - **Anti-Slop Visual QA Pass:** Eliminated artificial cyan/neon character & vehicle rim halos (*Iron Crown*, *Apex Overdrive*, *Thermal Drift*, *Beat Hopper*, *Slingshot Siege*, *Aura FC 3D*), replaced white caustic webbing with natural sapphire/Caribbean blue water (*Tidebound*, *Aura Links 3D*, *Patrol Wing*, *Slingshot Siege*), upgraded *Bunker Zero* to supersonic `62 m/s` incandescent tracers, sharpened *Dot Dash 3D* obsidian-navy maze readability, and refreshed 101 WebGPU showcase/hero preview cards.

## [6.4.0] - 2026-12-17

Aura3D 6.4.0 ships **26 major built-in WebGPU/WebGL2 engine systems** (18 frontier visual, world, physics & workflow systems + 8 Unreal Engine 5-class browser pillars), a **botanical multi-leaflet alpha-cutout `world.tree` foliage overhaul**, a brand-new **Live 60 FPS WebGPU 4-Toggle Directing Stage** (`/apps/directing-stage/`, zero external GLBs), and an **anti-slop visual reinvention across all 40 live routes** (`36` showcase games + `3` core showpieces + Directing Stage) — all verified on real Apple Metal-3 WebGPU with **`0` console errors**, **`0` 4xx/5xx**, and a **`33.53 KB gz` minimal WebGL2 startup (`0 B` WASM, smaller than 6.3.2's `34.84 KB gz`)**:

- **18 Core 6.4.0 Visual, World, Physics & CLI Systems (`WP-01`..`WP-17`, `WP-20`):**
  - **FFT Ocean & Wave Optics (`world.water`, `OceanFftCompute.ts`):** WebGPU radix-2 Stockham compute FFT heightfield + folding-crest foam, `world.underwater()` biome optics (god rays, suspended plankton, thermal plumes), and `world.stylizedWater()` (`ghibli | wind-waker | cel-foam`).
  - **Interactive Weather & Living Ecosystems:** Height-map occluded rain & wet-lens streaks (`effects.rain`, `effects.lensRain`), persistent snow accumulation (`world.snow`), branching lightning (`effects.lightning`), GPU boids flocks (`world.flock`), VAT/octahedral GPU crowds (`world.crowd`, `instances.impostor`), aeolian sand ripples & wind-swaying wildflower meadows (`world.dunes`, `world.meadow`).
  - **Procedural Architecture, Cities, Interiors & Space:** Zero-photo parallax interior rooms (`surfaces.parallaxRoom`), procedural road/city blocks (`world.city`), neon/LED signage (`surfaces.neonSign`), Bruneton ringed planetary atmospheres & relativistic lensing (`sky.planet`, `effects.gravitationalLens`), and real-time SDF Marching Cubes terrain/sculpting (`world.sdfMesh`).
  - **Active Ragdoll, Procedural IK, GPU Soft Bodies & Volumetric Audio:** Spring-driven active ragdolls (`physics.activeRagdoll`), 2-bone/FABRIK procedural IK rigs (`animation.proceduralIk`), GPU XPBD soft-body & cable harnesses (`physics.xpbdCable`), FFT audio-reactive drivers (`audio.reactive`), stylized NPR/pixel-art 3D looks (`looks.npr`, `looks.pixelArt3D`, `looks.edinburgh`), and standalone CLI commands (`aura3d assets compress`, `assets terrain`, `render take`, `build --standalone`, `studio`).
- **8 Browser UE5-Class Engine Pillars (`UE5-01`..`UE5-08`):**
  - **Browser Virtualized Meshlet LOD & Hi-Z Occlusion (`rendering/virtualMesh`):** Meshlet DAG clustering, screen-space error LOD selection, and GPU Hi-Z occlusion culling.
  - **Virtual Shadow Maps & Contact RT Shadows (`shadows/VirtualShadowMap.ts`):** Clipmap page table allocation, shadow cache invalidation, and screen-space contact shadows.
  - **Composable PCG Biome Graph (`world/pcg/PcgBiomeGraph.ts`):** Deterministic slope/altitude/noise/spline scatter pipelines for rocks, flora, and props.
  - **Interactive Viewport Studio & AST Writeback (`studio/ViewportStudio.ts`):** Live scene outliner, transform gizmos, and source-location metadata bindings.
  - **Pure-TS Motion Matching & ARKit-52 FaceRig (`animation/MotionMatching.ts`, `FaceRig.ts`):** Trajectory-matching pose search and 52-blendshape facial retargeting.
  - **Pure-TS NavMesh, ORCA Crowds & Game AI (`ai/NavMeshAndCrowds.ts`):** Zero-WASM navigation mesh pathfinding, funnel smoothing, and ORCA local collision avoidance.
  - **Raytraced Acoustics & MetaSounds Node Graph (`audio/AcousticsAndMetaSounds.ts`):** Early-reflection acoustic occlusion/reverb probes and modular Web Audio synthesis graphs.
  - **Deterministic Multiplayer Replication & Rollback (`net/MultiplayerReplication.ts`):** Snapshot delta compression, client-side prediction, and input rollback reconciliation.
- **Botanical `world.tree` Foliage Overhaul ([ProceduralTreeGenerator.ts](packages/rendering/src/world/vegetation/ProceduralTreeGenerator.ts)):** Replaced faceted blocky blob canopies with true alpha-cutout multi-leaflet SDF foliage cards (oak, pine, aspen, maple, sakura, palm, birch) with backlit subsurface scattering, wind flutter, and matching alpha-tested shadow depth.
- **Live 60 FPS WebGPU 4-Toggle Directing Stage ([apps/directing-stage/](apps/directing-stage/)):** New zero-GLB showpiece highland gorge with a curved 5-arch stone viaduct, backlit waterfall, botanical trees, 10k wildflower meadow, rover exploration (`WASD`), and real-time `Low Sun/Lantern`, `Clear/Rain`, `Still/Gust`, and `Close/High/Orbit` switches running at `61 fps` on Apple Metal-3 WebGPU.
- **40/40 Live App Visual Reinvention & Pixel Audit:** Rebuilt materials, shaders (paired GLSL ES 3.00 + WebGPU WGSL), sky/lighting balance, botanical trees, parallax interiors, wet roads, and visual effects across all 36 showcase games and 3 core showpieces (`The Bellkeeper's Walk`, `Ember Courier`, `Vesper GT`, `Relay Workcell`, `Ramayan`, `Aura Links 3D`, plus all 30 remaining games) — fixing `Pip's Big Leap` WGSL reserved-word pipeline errors, `Aura FC 3D` WebGPU `@location(12)` instancing validation, `Aura Links 3D` far-clipping, `Thermal Drift` megacity shaders, `Serpentine Sky Run` / `Apex Overdrive` / `Grid Dispatch` lighting balance, and refreshing all 40 showcase cards & social OG artwork.

## [6.3.2] - 2026-12-16

Eliminates WebGPU texture-upload main-thread freezes (370× faster GPU mipmap generation), cuts duplicate GLB downloads by up to 10× across showcase games, restores the rigged Idol martial-arts hero in `Serpentine Sky Run`, and adds an instant tactical boot curtain to `Bunker Zero`:

- **WebGPU GPU Mipmap Blit Pass ([WebGPUDevice.ts](packages/rendering/src/WebGPUDevice.ts)):** Replaced the CPU 2D `OffscreenCanvas` + `getImageData` mipmap readback stall on source-backed textures (`generateMipmaps: true`) with `queue.copyExternalImageToTexture` (mip 0) + a cached WGSL fullscreen-triangle linear-blit GPU pass (`level - 1 → level`) in a single command submission — eliminating 2.5–6.7 s single-frame loader freezes across WebGPU games while keeping hardware sRGB linear filtering and `0 B` added to the minimal WebGL2 cube startup.
- **Content-Hashed Static Asset Cache Deduplication ([assets.ts](packages/engine/src/agent-api/nodes/assets.ts)):** `defineAuraAssets()` now defaults `request.credentials: "omit"` on content-hashed static assets without explicit caller credential/header/security policies, activating the engine's shared GLB fetch, parse, texture, and resource caches (cutting repeated GLB downloads up to 10× — e.g. `Bunker Zero`, `Lamplight Line`, `Gridlock Courier`, `Serpentine Sky Run`) while preserving app-level `ctx.request.credentials` overrides and strict credential isolation.
- **Auto-Enabled Meshopt/Draco/KTX2 Decoders on `cloneSkinned` & `loadCrowdPoses` ([clone.ts](packages/engine/src/agent-api/characters/clone.ts), [CrowdKit.ts](packages/engine/src/instances-model/CrowdKit.ts)):** `cloneSkinned()` and `loadCrowdPoses()` now pass default `decoders: {}` for `.glb` and `requiredDecoders` assets just like `model()`, fixing `Serpentine Sky Run`'s fallback from its rigged meshopt Idol hero (`ssrHeroTide.glb`) to the procedural figure.
- **Bunker Zero Tactical Boot Loader & Faster Warmup ([index.html](apps/showcase-bunker-zero/index.html), [main.ts](apps/showcase-bunker-zero/src/main.ts)):** Added an instant loading curtain with live progress and phase status (`#bz-boot-loader`), deferred HUD reveal until `loading.done()` so the player never sees HUD over a black frame, capped Floor 3 volumetric flames to 3 hero fires, and tightened startup shader warmup.

## [6.3.1] - 2026-12-16

Visual fidelity patch audited across all 39 live apps (`51/51` real 3D routes verified in native Apple Metal WebGPU with `0` console errors and `0` Dawn WGSL warnings):

- **Sierra Water Shoreline Voronoi Foam Lace ([WaterMaterial.ts](packages/rendering/src/world/water/WaterMaterial.ts), [water.ts](packages/rendering/src/world/water/shaders/water.ts)):** Sharpened open-cell Voronoi bubble filaments and exponential shoreline falloff so shallow bays show crystal-clear sandy shoals and caustics instead of opaque white foam sheets, and restored tight physical `foam.shoreDepth` bands across `Tidebound`, `Aura Links 3D`, `Slingshot Siege`, `Aura Diamond 3D`, `Patrol Wing`, and `Aura Hoops 3D`.
- **Saltwind Highway Coastal Afternoon Balance ([visualUpgrade.ts](apps/showcase-roadster-hours-port/src/visualUpgrade.ts)):** Restored crisp coastal cobalt sky (`#1450b6` → `#78bce8`) and realistic slate damp asphalt without excessive daytime crimson tail-light bleed.
- **Slingshot Siege Grounded Volumetric Braziers ([stage.ts](apps/showcase-slingshot-siege/src/game/stage.ts)):** Seated gatehouse and watchtower `effects.fire` braziers onto the stone battlements.

## [6.3.0] - 2026-12-16

Aura3D 6.3.0 ships **all 12 multi-day open-source visual systems built in as 1-line Aura3D primitives** — running natively on **dual WebGPU (WGSL) + WebGL2 (GLSL ES 3.00)** with **`0 B` minimal WebGL2 cube startup overhead** (`34.68 KB gz`, `<= 34.87 KB gz`, `0 B` WASM), verified **MIT / CC0-1.0** provenance documented in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md), **Sierra-grade physical water ON by default across all 17 water showcase games**, and live visual upgrades across flagship homepage scenes and showcase games.

- **1. Sierra-Grade Physical Water (`world.water`, ON by default / opt-out `optics: "classic"`):**
  - 2-band directional `k⁻⁴` wave spectrum + mipmapped `surfaceAtlas` + uniform screen-footprint derivative LOD (zero horizon moiré), measured two-way Beer-Lambert clear-water optics (`[0.298, 0.058, 0.044]`), Jacobian receiver-space optical focusing caustics, Voronoi bubble-edge foam lace, interactive Kelvin V-wakes & splash ripples (`water.handle.setWake` / `ripple`), and 4-point hull buoyancy (`sampleBuoyancy`).
  - Live across **all 17 water games**: `Tidebound` (skiff buoyancy + V-wake), `Patrol Wing`, `Ramayan`, `Saltwind Highway`, `Apex Overdrive`, `Cross Hop`, `Aura Links 3D`, `Slingshot Siege`, `Bellkeeper's Walk`, `Gridlock Courier`, `Pip's Big Leap`, `Duneglide`, `Shadowstep Gauntlet`, `Iron Crown`, `Aura FC 3D`, `Aura Diamond 3D`, and `Aura Hoops 3D`.
- **2. Hillaire EGSR 2020 Physical Sky & 3D Volumetric Clouds (`sky.hillaire`, `sky.stylised`, `world.clouds`):**
  - Multi-scattering Rayleigh/Mie/Ozone atmosphere (`earth | mars | titan`), zero-asset 24-hour painted cumulus (`clear | fair | overcast | rain | storm`), 3D raymarched Perlin-Worley clouds, Beer-Powder silver lining, crepuscular light shafts, and analytical ground Beer Shadow Maps — live in `Cumulus Dash` and `Serpentine Sky Run`.
- **3. Zero-Asset 3D Volumetric Raymarched Fire (`effects.fire`):**
  - 64-step 3D SDF flame & smoke volume across 6 presets (`campfire | torch | bonfire | jet | candle | brazier`) with optional flickering point light — live in `Ember Courier`.
- **4. Edinburgh Wet Urban Streets, Wet Automotive, Architectural Weathering & Anamorphic Flares (`surfaces.wetPavement`, `wetCarPaint`, `wiperGlass`, `prismLens`, `weatheredFacade`, `interiorWindow`, `effects.anamorphicFlare`):**
  - Meniscus puddles + dry-tunnel exclusion, 3D Voronoi F1 rain beads on Coat Normal, dual-arc wiper glass, optical prism tail-light lenses, gravity-damped rust/moss/soot runoff atlas, 1.3–2.2 m parallax backlit sash windows, and Karis anti-firefly bloom — live in `Vesper GT` and `Relay Workcell`.
- **5. 200k-Blade Interactive GPU Grass, 7-Species Procedural Trees, Forest Impostors & Droplet Erosion (`world.interactiveGrass`, `world.tree`, `world.forest`, `world.waterfall`, `world.erodeHeightfield`):**
  - Persistent toroidal footprints/trample/mow/wildfire state map, zero-GLB procedural `oak | pine | aspen | ash | mangrove | palm | bush` × 4 seasons, 10k–1M forest LOD/impostors, droplet hydraulic erosion, and two-curtain waterfalls.
- **6. Persistent Ground Trails (`world.paintSurface`, `world.groundTrail`, `effects.tireTrails`):**
  - C² cubic B-spline wet-ink meniscus + 24-slot GPU ripples (live in `Splat Turf`), toroidal zero-copy deformable snow/sand/mud tracks with displaced berms & snow sparkle, and multi-surface ring-buffer tire skidmarks.
- **7. World-Pinned Stylized Looks, Optical Bodycam, 360p Bayer Retro & 35mm Film Stock (`looks.stylized`, `effects.bodycam`, `effects.retroDither`, `effects.filmStock`):**
  - `painted-valley` (Ghibli), `oil-paint`, `watercolour`, and `after-rain-calton` world-pinned looks, equidistant fisheye bodycam, 4×4 Bayer 360p retro pass, and Edinburgh 35mm film curve + vertical shift-lens.
- **8. Next-Gen AO (`effects.visibilityBitmaskAO` GT-VBAO / N8AO) & Real-Time Diffuse GI (`effects.globalIllumination` WebGPU DDGI + universal SSGI):**
  - 32-bit horizon sector visibility bitmask AO and 3D octahedral Chebyshev probe GI with universal SSGI fallback — live lighting/AO upgrades on `Bank Shot`, `Vault Breakers`, and `Blockfall Reactor`.
- **9. GPU Cloth, 3D Blade Slash Ribbons, Elemental Spells, AVBD Destruction, Solid Mesh Slicing & PBF Particle Fluids (`effects.cloth`, `effects.bladeSlash`, `effects.spell`, `effects.softParticles`, `world.destructible`, `geometry.sliceSolid`, `physics.particleFluids`):**
  - Verlet/XPBD GPU cloth, swept 3D blade slash ribbons, depth-soft particles & 8 elemental spell shaders, 3D AVBD structural destruction, exact solid mesh plane slicing, and spatial-hash PBF particle fluids — live visual upgrades on `Top Tennis`, `Heatsink`, and `Beat Hopper`.
- **Zero Minimal-Boot Overhead & Provenance (`<= 34.87 KB gz`, `0 B` Added, `0 B` WASM):**
  - Every new 6.3.0 visual system tree-shakes cleanly out of the minimal WebGL2 cube startup (`34.68 KB gz`, `<= 34.87 KB gz`, `0 B` WASM), and all upstream MIT / CC0-1.0 attributions are recorded in [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).

## [6.2.1] - 2026-12-16

Aura3D 6.2.1 expands the zero-MB procedural material library with the **Architectural, Industrial, Organic, Environment & VFX Procedural Material Pack** — adding **9 new seamless toroidal PBR texture generators** (18 total), **9 new architectural/organic PBR one-liners** (19 total), and **4 new Environment & VFX WebGPU/WebGL2 TSL solid nodes** (8 total) while adding **0 B** to the **`34.68 KB gz`** (`0 B` WASM) minimal WebGL2 cube startup, and wiring all 9 new presets into `@aura3d/mcp` `material_preview` and `aura3d materials preview`.

- **9 New Seamless Toroidal PBR Texture Generators (18 Toroidal Generators Total):**
  - Added `carbon-fiber-twill-normal`, `diamond-plate-normal`, `brick-masonry-normal`, `ceramic-tile-normal`, `marble-vein-roughness`, `terrazzo-aggregate-roughness`, `woven-fabric-normal`, `tree-bark-normal`, and `sand-ripples-normal` alongside the 9 existing 6.2.0 toroidal generators (`car-paint-flakes-normal`, `damascus-steel-roughness`, `galvanized-zinc-roughness`, `radial-brushed-anisotropy`, `powder-coat-normal`, `cast-iron-normal`, `tooled-leather-normal`, `asphalt-aggregate-normal`, `verdigris-patina-roughness`).
- **9 New Architectural, Industrial & Organic PBR One-Liners (19 Microstructure One-Liners Total):**
  - Added `material.carbonFiber`, `material.diamondPlate`, `material.brick`, `material.ceramicTile`, `material.marble`, `material.terrazzo`, `material.wovenFabric`, `material.bark`, and `material.sandRipples` alongside the 10 existing 6.2.0 one-liners (`damascusSteel`, `galvanizedZinc`, `turnedMetal`, `anodizedTitanium`, `powderCoat`, `castIron`, `tooledLeather`, `asphalt`, `patina`, `opal`, plus metallic-flake `carPaint({ flakes: true })`).
- **4 New Environment & VFX WebGPU/WebGL2 TSL Solid Nodes (8 Solid Study Nodes Total):**
  - Added `material.causticsNode`, `material.slopeCoverNode`, `material.energyShieldNode`, and `material.hologramNode` alongside `damascusNode`, `opalNode`, `patinaNode`, and `rainRipplesNode` (running on both WebGPU WGSL and WebGL2 GLSL).
- **Zero Minimal-Boot Overhead (`34.68 KB gz`, `0 B` Added):**
  - Lazy procedural material tree-shaking adds **`0 B`** to the minimal WebGL2 cube startup (`34.68 KB gz`, `0 B` WASM).
- **Three-Lights Material Verification Parity (`@aura3d/mcp` & `@aura3d/cli`):**
  - Registered all 9 new architectural/organic presets (`carbonFiber`, `diamondPlate`, `brick`, `ceramicTile`, `marble`, `terrazzo`, `wovenFabric`, `bark`, `sandRipples`) with calibrated PBR fallbacks in both `@aura3d/mcp` `material_preview` and `aura3d materials preview` (28+ CLI presets, 38 MCP presets).

## [6.2.0] - 2026-12-16

Aura3D 6.2.0 ships the **first-class public `@aura3d/mcp` AI-agent closed-loop server** (`npx @aura3d/mcp`) for Claude Code, Codex, and Cursor, the **Three-Lights Material Verification Loop** (`aura3d materials preview`), **1-line public deterministic replay** (`game.record()` / `game.replay()`), **Live Orbit Presentation Mode & HMR state preservation** (`createPresentationMode`, `createHotState`, `preserveHotState`), **9 seamless toroidal PBR microstructure generators + 10 one-liner PBR materials + 4 WebGPU/WebGL2 TSL solid nodes**, **Vesper GT studio lighting recalibration**, and the **4-way AI 3D Engine Showdown** (`/docs/showdown`).

- **Public `@aura3d/mcp` 14-Tool Closed Loop for Claude Code, Codex & Cursor (`native-2` inventory, 26 public packages):**
  - Promoted `@aura3d/mcp` to a public npm package (`bin: { "mcp": "dist/cli.js", "aura3d-mcp": "dist/cli.js" }`) ready for `npx -y @aura3d/mcp`, `claude mcp add aura3d -- npx -y @aura3d/mcp`, `codex mcp add aura3d -- npx -y @aura3d/mcp`, and `.cursor/mcp.json`.
  - Added 6 closed-loop verification tools alongside all 8 version-pinned docs/symbol/asset tools (with dot-style alias resolution in `tools/call`):
    - `scene_check` (`aura.scene.check`): static & look-lint critic catching raw `three` imports, invented asset URLs, exposure/envMap/bloom glare blowout, dark-scene risk, missing disposal, and asset manifest drift.
    - `material_preview` (`aura.material.preview`): **Three Lights Check** rendering any named Aura3D preset, custom PBR JSON, or live URL/dist on a studio shaderball under **Afternoon Sun**, **Grazing Backlight**, and **Dusk** in headless WebGPU Chrome (Playwright + zero-dep Chrome CDP fallback), computing pure-Node perceptual luminance percentiles, white-glare clipping (`clippedWhitePct`), crushed-black detection, and actionable parameter fix hints.
    - `screenshot_compare` (`aura.screenshot.compare`): 1- or 3-angle WebGPU capture with pixel-level RMSE/MAE, changed-pixel %, luminance delta, and clipping regression reporting against baseline frames.
    - `playtest` (`aura.playtest`): headless WebGPU boot + scripted/auto input replay + pixel-diff `deadControls`/`softLock` detection + `AudioContext` silent-audio check + console/page/HTTP error reporting.
    - `profile_scene` (`aura.profile`): 60+ frame rAF percentile sampling (`p50`/`p95`/`p99`/`fps`) + Aura3D diagnostics ranked descending by estimated `ms` savings with concrete code hints.
    - `assets_generate` (`aura.assets.generate`): safe `--dry-run`-by-default wrapper around `aura3d assets generate`.
  - Registered `aura3d materials preview <preset-or-json>` and `aura3d mcp` in `@aura3d/cli`, and updated `create-aura3d` to auto-generate `.mcp.json` for `--agent claude|cursor|all`.
- **Public 1-Line Deterministic Replay (`@aura3d/engine/game`):**
  - Added `game.record()` and `game.replay()` directly on `Prd09Game` plus standalone `createInputRecorder`, `createDeterministicReplayer`, `hashReplayState`, `serializeReplayRecording`, and `parseReplayRecording` (`aura3d.game-replay/1` schema, seeded `GameRng`, canonical 64-bit FNV-1a checkpoint hashing, synchronous `runHeadless()` and realtime playback).
- **Live Orbit Presentation Mode & Vite HMR State Preservation (`@aura3d/engine/game`):**
  - Added `createPresentationMode` and `shouldEnablePresentationMode` (`?present=1` / `?presentation=true`): smooth camera orbit with instant pause on user input, idle auto-resume, and a self-contained dark-glassmorphic Live AI Activity Feed overlay driven by `pushActivity()` or `"aura3d:ai-activity"` CustomEvents (live demo at `/apps/relay-workcell/?present=1`).
  - Added `createHotState`, `preserveHotState`, and `emitAiActivity` so script/shader edits under Vite HMR keep simulation state, scores, and camera poses alive without restarting.
- **Procedural Surface Microstructures & TSL Solid Nodes (`gokayfem/glsl-studies`, MIT):**
  - Added 9 seamless toroidal PBR texture generators (`car-paint-flakes-normal`, `damascus-steel-roughness`, `galvanized-zinc-roughness`, `radial-brushed-anisotropy`, `powder-coat-normal`, `cast-iron-normal`, `tooled-leather-normal`, `asphalt-aggregate-normal`, `verdigris-patina-roughness`), 10 one-liner PBR materials (`damascusSteel`, `galvanizedZinc`, `turnedMetal`, `anodizedTitanium`, `powderCoat`, `castIron`, `tooledLeather`, `asphalt`, `patina`, `opal`, plus metallic-flake `carPaint`), and 4 WebGPU/WebGL2 TSL solid nodes (`damascusNode`, `opalNode`, `patinaNode`, `rainRipplesNode`).
- **Flagship Visuals, Audio & Showcase Polish:**
  - Recalibrated **Vesper GT** studio lighting (`exposure: 1.3 → 1.04`, balanced Daylight/Tungsten softboxes, obsidian smoked glass, rich oxblood clearcoat, `0.000%` clipped white), shipped the universal game audio engine entry fix (`GameAudio.ts` + `lanes/gameEntry.ts`), upgraded 11 showcase games (including sunlit Ramayan + animated river and zero-freeze Tidebound), and removed the intrusive center steer-cue pill from Splat.
- **AI-Agent & Showdown Positioning:**
  - Published `/docs/showdown` (**Aura3D 6.2.0 vs Three.js r187 vs Unreal Engine 5 vs Talos Engine**) and refreshed `aura3d.auraone.ai`, `README.md`, `packages/engine/README.md`, `llms.txt`, `llms-full.txt`, and 4 core agent skills.

## [6.1.4] - 2026-12-16

Aura3D 6.1.4 pushes Three.js `r187` (`0.187.0`) feature parity to **`717/751` (`95.47%`) full `equivalent` (`+23` closures, `0` missing)**, slashes WebGL2 CPU frame times by **`-42%` to `-80%`** across Apple Metal and SwiftShader, cuts cold game & example startup JS by **`-80%` to `-87%`** with **`817.45 MiB` (`-77.72%`)** binary asset compression, verifies **`35/35` Apple Metal-3 WebGPU** Playwright checks with `0` console errors and `0` steady-frame GPU allocations, launches the interactive 50/50 Three.js `r187` vs Aura3D WebGPU homepage visual comparator, and ships a complete SEO/AEO overhaul across `aura3d.auraone.ai`, README, npm metadata, and `llms.txt`.

- **Three.js `r187` Parity Surges to `717/751` (`95.47%` Full `equivalent`, `+23` Closures, `0` Missing):**
  - Updated `docs/comparisons/threejs-r187-parity/matrix.csv` across all `798` audited rows: **`717` `equivalent` (`95.47%` of `751` applicable rows, up from `694`)**, **`0` `missing`**, **`34` `weaker` (down from `57`)**, **`47` `na`**, and **`0` silent no-ops (`W8`)**.
  - **Skinning, materials & lighting:** 8-influence `JOINTS_1`/`WEIGHTS_1` skinning, deformable `material.distance()` and `material.normal()`, first-class `HemisphereLight`, and typed `LightShadow`.
  - **Serialization & loaders:** `CallbackLoader`/`LoadingManager`, `MaterialLoader`, `ObjectLoader`/`toJSON` full primitive & `SkinnedMesh` round-trip, `NodeLoader`/`NodeMaterialLoader`/`NodeObjectLoader` + `uv3`, `AMFLoader`, `VRMLLoader`, `ColladaLoader`, `FBXLoader`, `LWOLoader`, `USDLoader` (multiblock LZ4 + LIVRPS + PreviewSurface), and zero-WASM `UltraHDRLoader`.
  - **Geometry, shadow debug & XR:** RTL/TB & self-crossing `TextGeometry`, `MeshletGeometryUtils` LOD proxy + backface cones + WebGL2 execution, `ShadowMapViewer` WebGL2 pass, and XR `OculusHandPointerModel` ray mesh + triangle raycasting.
- **WebGL2 CPU Hot-Path Speedups (`-42%` to `-80%`) & Minimal Startup (`34.84 KB gz`):**
  - **Minimal startup bundle:** **`34.84 KB gz`** (`35,674 B`, `0 B` WASM, `5` chunks / `6` requests) vs Three.js `r187` `129.08 KB gz` (**`3.70×` smaller**).
  - **Apple M4 Max Metal WebGL2 CPU:** `baseline` `0.30 → 0.10 ms (-67%)`, `game-loop` `1.3–1.7 → 0.5–0.6 ms (-63%)`, `skinned-character` `3.7–3.8 → 1.2 ms (-68%, GL calls 338 → 180)`, `pbr-viewer` `1.5–1.6 → 0.6 ms (-61%)`, `forest` `1.2–1.5 → 0.7–1.0 ms (-48%)`, `shader-water` `0.70 → 0.30 ms (-57%, totalMs 0.7 ms beats Three.js 0.9–1.0 ms)`.
  - **SwiftShader Software WebGL2:** `baseline` `P2` `0.5–0.6 → 0.1–0.2 ms` (`totalMs` `1.1 ms` vs Three.js `5.7–7.0 ms` = **`5×` faster**), `game-loop` `totalMs` `12.6–13.3 ms` (**beats Three.js `13.3–13.9 ms`**), `skinned-character` `totalMs` `36.3–37.3 ms` vs Three.js `76.4–96.0 ms` (**`2×` faster**).
- **Sub-Second Game & Example Load Speeds (`-80%` to `-87%` Cold JS + `817.45 MiB` Asset Compression):**
  - Cold startup JS gzip dropped across flagship interactive apps: `relay-workcell` `1,262 → 160.0 KB gz (-87.3%, 847 ms cold)`, `vesper-gt` `1,259 → 211.3 KB gz (-83.2%)`, `showcase-ramayan` `2,044 → 378.7 KB gz (-81.5%, -60.2% cold 9.3s → 3.7s)`, `ember-courier` `1,763 → 350.8 KB gz (-80.1%, -44.3% cold, 4.6 KB warm)`.
  - Saved **`817.45 MiB` (`-77.72%`)** across binary assets: `/hdri/studio_small_08_1k.hdr` `1.44 MiB → 198.2 KiB (-86.55%)`, `316/316` heavy showcase GLBs `950.2 → 234.2 MiB (-75.35%, largest <= 1.35 MiB)`, plus `82` hero `<link rel="preload" as="fetch" crossorigin>` tags and immutable CDN `Cache-Control` headers across `/hdri/*`, `/aura-environments/*`, `/aura-decoders/*`, and `/models/*`.
- **Visual Quality Out of the Box & Real Apple Metal-3 WebGPU Verification:**
  - Real Apple Metal-3 WebGPU Playwright sweep passed **`35/35` (100%)** with `0` console errors and `0` steady-frame GPU allocations; WebGPU instanced TAA fixed (`WebGPUDevice.ts`), flagship visual punch-up landed on Ramayan, Ember Courier, and Vesper GT, and the interactive 50/50 split-screen comparison (Three.js `r187` bare default vs Aura3D `6.1.4` WebGPU default) launched on `aura3d.auraone.ai` alongside `hero-split-50-50.webp` / `.jpg` for README, npm, and docs.
- **Bold Positioning & Full SEO/AEO Overhaul:**
  - Upgraded homepage `<h1>` (`Aura3D: WebGPU 3D beyond Three.js.`), `<title>`, and `<meta description>` for unambiguous entity disambiguation, added visible SSR FAQ + 1:1 `FAQPage` JSON-LD on `/` and `/docs/aura3d-vs-threejs`, added canonical Wikidata `sameAs` (`https://www.wikidata.org/wiki/Q140935081`) on `parentOrganization: AuraOne, Inc.`, added visible `Published`/`Updated` `<time>` and publisher transparency metadata, refreshed `README.md`, `packages/engine/README.md`, `@aura3d/engine` npm keywords/description, `docs/comparisons/threejs-positioning.md`, `docs/agents/claims-and-boundaries.md`, `marketing/docs/{aura3d-vs-threejs,claims,evidence,migrate-from-threejs,webgpu-vs-webgl2}.html`, and regenerated `llms.txt` (`< 25 KB`), `llms-full.txt` (`< 600 KB`), and `.well-known/llms*.txt`.
  - **Open external verification cells (explicitly disclosed):** `windows-integrated`, `windows-discrete`, physical Android/iOS devices, physical XR headset (`C1`), full 10-scene sharded Cycles `B01–B10` offline scoring beyond OptiX L4 `B02`/`B03`, encrypted `W6` blind corpus, and `W9` 100-participant external survey remain open.

## [6.1.3] - 2026-12-16

Aura3D 6.1.3 delivers the minimal WebGL2 startup boot kernel, universal opt-out modern rendering defaults, CPU retained draw-list and WebGPU shadow-batching speedups, hardware stability fixes across Apple Metal and Vulkan, full Three.js r187 parity reconciliation, and consolidated verification receipts (`evidence/vs-threejs/6.1.3/`).

- **Minimal WebGL2 Boot Kernel & Bundle (`W3`/`W4`):**
  - Minimal WebGL2 cube startup ships at `31.85–34.87 KB gz` (`32,617 B` at `8bf5ddc7`; `35,705 B` across `5` JS chunks / `6` total requests, `0 B` WASM in packed consumer verification at `ef953286b`) with `47.7 ms` cold first frame vs Three.js `0.187.0` `129.08 KB gz` (`132,183 B`) / `59.9 ms` — `3.7×–4.05×` smaller initial transfer (`w3EmittedPass` remains `false` for the full emitted lazy chunk graph of `3,055.98 KB gz` across `294` chunks).
  - Lean `defineStage` cuts `baseline` startup `72×` from `2.6 MB` to `~36 KB gz`.
  - Clean `typeof` declarations in `fullSurface.d.ts` (`0` invalid `/packages/` paths); `public-api-contract` passes (`130/130` suites; `316/316` applicable React 18 & React 19 `NodeNext`/`Bundler` checks, `0` failed).
- **Universal Opt-Out Modern Rendering Defaults (`WP-5`):**
  - GTAO, per-pixel roughness/metallic SSR (`effects.ssrMaterialGuides` + `#include <a3d_ssr>` wired across `58` custom showcase shaders), PCSS contact-hardening sun shadows, HDR bloom, filmic color grade + vignette, eligible native WebGPU TAA (`sampleCount === 1` guarded so MSAA targets never inject TAA), the rolling `p95-120` adaptive quality governor (`[1.0, 0.92, 0.85, 0.78, 0.70]` render-scale ladder + `ssrGtaoRays` step-down), and transparent async `physics.worldAsync()` / `physics.worldFromSceneAsync()` are all **ON by default** with one-key opt-out per capability (see [`docs/migration/6.1.md`](docs/migration/6.1.md#upgrading-to-613)).
  - Explicit `effects: false` (or `quality: "safe-basic"`) retains the bare 1-draw WebGL2 direct path with zero post-processing targets or allocations.
- **CPU Retained Draw List & WebGPU Instancing (`WP-1`/`WP-2`):**
  - Added retained scene epoch caching, zero-`Map.clear()` `ForwardPass` uniform pools, and `O(1)` `StaticInstanceBatch` validation in `DepthPass`.
  - WebGPU `forest` shadow batching cuts draw calls from `286` to `7` (`-97.6%`) and frame time by `-39%` to `2.20 ms` on Apple M4 Max Metal WebGPU (tied with Three.js `0.187.0` 4x MSAA at `2.20 ms`).
  - Reduced steady-state cube per-frame allocation churn by `-40%`.
- **Hardware & Stability Fixes (`WP-4`/`WP-6`):**
  - Fixed `WEBGPU_MRT_SUBMISSION_ACTIVE` pass-group reentrancy (`0` occurrences across all `13` verified showcase/example routes on Apple M4 Max WebGPU).
  - Fixed the WebGL2 `READ_FRAMEBUFFER` Metal ANGLE leak (`24/24` Apple M4 Max Metal WebGL2 benchmark apps pass with `0` console warnings or errors).
  - Eliminated `/aura-environments/neutral.manifest.json` and `softbox.manifest.json` 404s via embedded fallbacks (`Q2 = 0` console warnings/errors across software GL ACR and M4 Max Metal WebGL2/WebGPU, down from `60` in pre-Wave-4 `8bf5ddc7`).
  - Fixed deferred `createAuraApp` facades (`app.input`, `handle.setInstances`, and namespace accessors), the `showcase-ramayan` `PRD07_RENDERER_MOUNT_REVOKED` race, `xr` `simulationTicks === 2`, WebGPU-first homepage examples (`Ember Courier`, `Vesper GT`, `Relay Workcell` — all mounting cleanly on native WebGPU with `0` errors), and `7` `f4d` route lifecycle leak fixes.
- **Three.js r187 Parity Matrix (`WP-7`/`WP-7b`):**
  - Reconciled all `798/798` parity rows: `694` `equivalent` (`92.4%` of `751` applicable rows), `0` `missing`, `57` documented `weaker`, `47` `n/a`.
  - `100%` TSL/WGSL family coverage (`341+` supported node names); `995/995` documented public options covered with `0` silent no-ops and `240` non-skipping draw frames (`W8`).
- **Blender Cycles OptiX & Verification Harnesses (`WP-8`–`WP-10`):**
  - Shipped `tools/bench-vs-threejs/visual/cycles_render.py` (`B01–B10`, restoring `trim_mat` Base Color texture links in `update_material_override` after Wave-3 L4 OptiX surfaced the `B01` convergence bug while `B02`/`B03` passed Phase-1 `512->1024->2048 spp` OptiX convergence), `tools/bench-vs-threejs/harness/run-cycles-gcp.sh` (root `@aura3d/engine` tarball staging), `run-w6-prism.sh`, `run-device-matrix.mjs`, and `collect-w9-survey.mjs`.
  - **Open external verification cells (explicitly disclosed):** external physical-device matrix cells (`windows-integrated`, `windows-discrete`, `android-adreno`, `android-mali`, `iphone-safari`, `ipad-safari`, `xr-headset`), external blinded human preference survey (`W9`), multi-model blind agent authoring trials (`W6`), full 240-frame `B01–B10` Cycles OptiX ground-truth renders (`W10`), matched Three.js diagnosis/repair workflow timing (`W11` comparator arm), and multi-device `W12` spread remain open and are tracked in [`evidence/vs-threejs/6.1.3/README.md`](evidence/vs-threejs/6.1.3/README.md).

## 6.1.2 (2026-12-15)

A performance patch. A real-GPU gate of 6.1 against 5.9.1 on the same machine (M4 Pro, ANGLE Metal, 1280x720) found nine showcase routes below 90% of their 5.9.1 frame rate; the causes were engine CPU work added in 6.0 and 6.1.

- **Contact shadows:**
  - The contact-mask depth skips items that are off screen or too far away to show a contact shadow (contact length under one half-resolution pixel). Items within 64 contact lengths of the camera are always kept, and strict mode is unchanged.
  - The contact proof checks a material's texture bindings as one list and reuses clean texture proofs for up to 60 frames. Prototypes are still checked every pass, and an unproven object is still refused.
  - Effect: the contact pass fell from 3.6 ms to 1.7 ms on Shadowstep Gauntlet.
- **Shadow casters:** each caster's alpha check is answered once per frame; a degradable masked depth no longer builds an `Error` per caster per cascade; the contact-hardening receiver uniform and the cascaded-shadow, fog and environment uniforms are patched in place on WebGPU.
- **Batching:** batched members are culled and sorted without per-member allocation.
- **Showcase routes:** Vault Breakers builds route evidence only when read; Cross Hop updates flipbook progress through uniforms instead of swapping materials; Ramayan opts out of the default SSR and contact hardening on its GPU-fill-bound scene.
- **Result vs 5.9.1:** Vault Breakers 132%, Cross Hop 106%, Saltwind 92%, Lamplight 92%, Shadowstep about 90–95%, Ramayan about 99% with the opt-out.

### Known limits

- Thermal Drift runs at about 78% of 5.9.1. It is GPU-fill bound (Dawn command scheduling about 17.5 ms per frame against 0.25 ms in 5.9.1) and renders at full resolution until the governor steps down; the governor does not go below 0.85 render scale.
- Craterline GP runs at 85–89% of 5.9.1.
- Slingshot Siege is GPU-bound and noisy: 87–94% of 5.9.1.

## 6.1.1 (2026-12-15)

A patch release.

- **Lens flares mount on WebGPU again.** 6.1.0 loads the line compiler only for scenes with `line`, `points` or `sprite` nodes, and that module registers the only native WebGPU billboard sprite program. A scene with `lensFlare` elements (billboard sprites) therefore failed to mount with `RENDERER_MOUNT_FAILED: Native WebGPU billboard sprites require a dedicated shader`, drawing nothing. Apex Overdrive, Gridlock Courier and Ion Circuit were affected. The lens-flare runtime now registers the sprite program when it loads; the lean-bundle split is kept for every other scene. Verified on Apple Metal WebGPU: all three routes mount and render with 0 errors.

## 6.1.0 (2026-12-15)

Aura3D 6.1.0 is a minor release over 6.0 adding Three.js r187 rendering/API parity, TSL/WGSL compute, per-pixel SSR material guides, native WebGPU TAA, the opt-in 120-frame p95 runtime quality governor, lean startup bundle splits, governor step-down resource stability, and expanded `aura3d migrate three` coverage (149 exact, 96 approximate, 14 none, 0 pending). Physical XR headset, mobile device farm, and external human survey evaluations remain explicitly bounded and unmeasured:

- **Reusable manual-clock stages (`defineStage`):** mount the same stage definition across independent canvases, advance with `stage.frame(dtSeconds)` and release with `await stage.dispose()`.
- **TSL/WGSL node graphs and compute:** `tsl.supportedNames` expands from 181 to 341 names across GLSL and WGSL (`docs/api/parity-tsl-webgpu.md`), adding `tsl.compute` (storage buffers/textures, workgroup arrays, integer atomics and barriers — WebGPU WGSL only, refused for WebGL2 at compile time), `app.compute.dispatchIndirect`, MaterialX (`mx_*`), BSDF and lighting helpers, flow/non-square matrices, `tsl.pass`, `tsl.waterRefraction`, UV channel 2 (`uv(2)` / `a_uv2`), explicit mip `level`/`gradients` on `tsl.texture`, and optional GLSL/ShaderToy `tsl.translator`.
- **SSR per-pixel material roughness and WebGPU TAA:** forward SSR material guides (`a3d.ssrMaterialGuides`, plus `#include <a3d_ssr>` for custom GLSL and WGSL twins) run on single-sample and 4x MSAA targets on both backends, retaining `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE` where guides are absent. Native WebGPU TAA runs on eligible single-sample frames (`webgpuTaaEligible`, `validateWebGPUTemporalInputs`, `webgpuTaaResolveUniforms`, `WEBGPU_TAA_V2_RESOLVE_FRAGMENT`); MSAA + TAA and `cpu-deterministic` stay ineligible on WebGPU (`docs/api/parity-postprocessing.md`, `docs/rendering/postprocess.md`).
- **Opt-in 120-frame p95 quality governor:** `renderer: { quality: "auto", runtimeQualityPolicy: "p95-120" }` (or `new RuntimeQualityGovernor({ policy: "p95-120" })`) steps one eligible cost center at a time (`probeCadence`, `particleResolution`, `shadowTaps`, `renderScale`) using nearest-rank p95 over 120 frames (3 consecutive overrun windows down, 6 below 80% up), alongside the unchanged 6.0 trimmed-mean default (`policy: "p95"`) (`docs/api/quality-governor.md`).
- **Water, physics, animation, loading, XR and migration r187 parity:** `rippleMaterial` and `skyDomeMaterial` with shared sun direction and CPU/shader water wave alignment; browser-deferred Rapier via `preloadPhysics()`, `physics.worldAsync()` and `ensurePhysics()` with cycle-free browser readiness; eight-influence skinning and skinned `MSFT_lod` transitions; `KHR_materials_variants` live switching, `EXT_meshopt_compression` / `KHR_meshopt_compression` without uncompressed fallback bytes, and `AudioLoader` abort cancellation; stereo/array camera and simulated WebXR eye-target/device-loss validation (physical headset remains open); `aura3d migrate three` expanded to 149 exact, 96 approximate, 14 none and 0 pending mappings with offline model/compute diagnostics (`docs/migration/6.1.md`).

## 6.0.0 (2026-12-15)

*Not published to npm on its own: everything in this entry ships in 6.1.0.*

**Production rendering is on by default.** Aura3D 6.0 turns the rendering capabilities added in 5.8 and 5.9 from opt-in into opt-out: screen-space ambient occlusion (GTAO), roughness-aware screen-space reflections, contact-hardening sun shadows, HDR bloom, a filmic grade with vignette, and physical transmission, volume and dispersion on any material. An unchanged app, a `createGame` game, a `looks.preset(...)` scene and a plain `createAuraApp` scene all get them on capable hardware, each with one opt-out key, and the runtime quality governor steps them down only after a sustained frame-budget overrun. Content a scene carries (a transmissive material, a runtime decal, a glTF LOD chain) is used without a flag. Readiness now means a complete frame.

It is a major release because an existing app renders differently, and costs more per frame, with no code change. Public types change additively only: `effects` on `createAuraApp` / `createGame` (`false`, or per-feature keys `ambientOcclusion`, `screenSpaceReflections`, `contactHardeningShadows`, `bloom`, `grade`), `diagnostics().visualDefaults`, two optional fields on the runtime quality ladder, and `medianMs` on governor decisions. Upgrade guide: [`docs/migration/5-to-6.md`](docs/migration/5-to-6.md).

### Breaking changes in 6.0

Every default that changed, with the opt-out that restores the 5.9 picture. An explicit app setting always wins over a default.

| Feature | 5.9.1 default | 6.0 default | Opt-out (restores 5.9) |
| --- | --- | --- | --- |
| Screen-space ambient occlusion (GTAO, post stage S2; intensity 1, falloff 0.7, radius = camera-to-target distance x 0.08, clamped 0.4-3 m) | Off unless `effects.ambientOcclusion()` or a look | On from the `medium` tier (2 directions, half resolution), `high` (4 directions, half resolution), `ultra` (full resolution, temporal). Off on `low` and `quality: "safe-basic"` | `effects: { ambientOcclusion: false }` |
| Screen-space reflections (S3; intensity 0.6, roughness hint = median roughness of the scene's glossy surfaces, 0.05-0.3) | Off unless `effects.screenSpaceReflections()` | On from the `high` tier in scenes with a glossy surface (a decoded GLB or authored material with roughness <= 0.35, or metallic >= 0.5 with roughness <= 0.5); matte-only scenes get no SSR | `effects: { screenSpaceReflections: false }` |
| Contact-hardening (PCSS) sun shadows on `material.pbr` receivers (`lightSize` 0.05) | Off unless `shadow: { contactHardening: true }` | On from the `high` tier for a shadowed directional sun with a soft filter | `effects: { contactHardeningShadows: false }`, or `shadow: { contactHardening: false }` on the light |
| HDR bloom (threshold 1, knee 0.35, intensity 0.3, scatter 0.65) | Only from the look or an authored node | On from the `medium` tier when neither the scene nor its look/`output.preset` authors bloom; off under `output.toneMapping: "none"`/`"linear"` or an output LUT | `effects: { bloom: false }` |
| Filmic grade (contrast 1.1, saturation 1.05, vibrance 0.15) and vignette 0.2 (smoothness 2: ~17% in the corners, ~3% half way to the side) | Only from the look or an authored node | On from the `medium` tier when neither the scene nor its look authors a colour grade (the vignette only when none is authored); same display-referred exception as bloom | `effects: { grade: false }` |
| Plain-scene direct path (`quality: "auto"`) | A scene with no post effect drew straight to the canvas | Takes the HDR target, because the defaults are post stages | `effects: false` (or `quality: "safe-basic"`) |
| Physical transmission, volume and dispersion (`A3D_QR_MATERIALS_TRANSMISSION`) | Only for scenes using `material.studioGlass` | Any material with `transmission > 0` (`material.pbr`, `material.glass`, glTF `KHR_materials_transmission` / `_volume` / `_dispersion`) | `qualityRebuild: { flags: { A3D_QR_MATERIALS_TRANSMISSION: false } }` or `?a3d-qr=-materials.transmission` |
| Runtime decals (`A3D_QR_VFX_DECALS`): `app.effects.decal()`, preset `decal` layers | Dropped silently | Drawn | `qualityRebuild: { flags: { A3D_QR_VFX_DECALS: false } }` |
| glTF `MSFT_lod` chains (`A3D_QR_ASSETS_LOD`) | LOD0 only | Distance LOD with dither fade | `qualityRebuild: { flags: { A3D_QR_ASSETS_LOD: false } }` |

- **Restore all of 5.9 at once:** `effects: false` (the five post defaults and the plain-scene direct path) plus the three `qualityRebuild` flags above set to `false`. `quality: "safe-basic"` also turns the post defaults off.
- **Readiness means a complete frame.** `app.readiness({ stage: "first-frame" })`, `app.ready()`, `game.ready()` and the page-level route marker (`data-aura3d-ready`, `window.__AURA3D_ROUTE_READY__`) settle only after a frame with no draws pending on shader compilation, capped at 15 s. Until then the frame loop reports 0 draws. In 5.9, a cold shader cache could publish ready over a black canvas. Code that read the route marker as "mount finished" should await `app.ready()` instead; capture and QA tools that waited a fixed delay after ready can drop it. There is no opt-out: a ready signal over a black frame was a bug.

`effects: false` turns all five visual defaults off at once. `?aura3d-defaults=off` (or `?aura3d-defaults=-ao,-ssr,-ch,-bloom,-grade` for some) turns them off for one page load, for a same-build A/B; it can only turn defaults off and is reported as `visualDefaults.queryOff`. An authored or look-supplied stage always replaces the default one, so a game that already authors AO, SSR, bloom and grade only gains contact-hardening shadows; `visualDefaults.contentOff` names each default the scene's own content replaced or did not need. The quality tier is `renderer.quality` when the app names one, otherwise `medium` on a coarse pointer and `high` elsewhere. `compat: { post: "3.0" }` apps get no visual defaults (the legacy chain has no tier gating).

### Runtime quality governor

On `quality: "auto"` the governor (`A3D_QR_TIERS_GOVERNOR`) steps the defaults down only after a **sustained** frame-budget overrun, most expensive first: rung 1 drops default contact hardening, rung 2 caps post at `medium` (SSR off, GTAO at 2 directions), rung 3 renders at 0.85 scale, rung 4 halves the shadow map and drops the default AO. An authored effect is never removed by this step-down beyond its existing post-tier gate, and an app that names `renderer.quality` is not governed.

- **Budget:** the app's target frame time (`renderer.targetFrameRate`, default 60 fps = 16.67 ms). Overrun = the frame time of the last 90 presented frames (mean after dropping the slowest 5%) above target x 1.15 (19.2 ms at 60 fps, a ~15% frame-rate drop to 52 fps), evaluated every 15 frames; not the median, because vsync quantises frames to 16.7 / 33.3 ms and a 46 fps route (Cross Hop) has a 16.7 ms median; a step down needs that on every evaluation for 3 s, and 3 s since the previous step.
- **Not overrun:** the first 2 s / 90 frames after mount, shader-compile frames, and stalls over 100 ms (tab switch, asset decode; a stall restarts the 3 s window). Isolated hitches fall in the dropped 5%.
- **Only effective steps stay:** the first full window at least 3 s after a step down is compared with the frame time that triggered it. If it is not at least 5% faster, the step bought nothing (a CPU-bound app loses quality for no frame time): it is reverted at once and the governor stops descending for the session. `visualDefaults.governor.ineffective` lists each reverted step (`{ rung, steppedAtMs, revertedAtMs, beforeMs, afterMs }`), and the revert is a decision with `ineffective: true`.
- **Recovery:** frame time within target x 1.05 and p90 under the threshold for 10 s steps one rung back up. A vsync-locked rAF cannot show headroom, so a step up is a probe: an overrun within 12 s locks the ceiling (60 s, then for the session).
- **Fixed in 6.0:** the old rule (p95 of 120 frames over budget on three windows) tripped on ordinary vsync jitter, so routes holding 58-60 fps (Aura Slam, Apex Overdrive, Thermal Drift, Aura FC, Ramayan) stepped the defaults down on capable machines and never stepped back up (the step up needed p95 < 13.3 ms). Frames presented through `app.step()` with `autoStart: false`, and asynchronously presented WebGPU frames, were never offered to the governor at all, so games driving their own loop (Shadowstep Gauntlet) were never governed.

`app.diagnostics().visualDefaults` reports `{ tier, enabled, optedOut, tierOff, queryOff, query, contentOff, steppedDown, governor: { rung, decisions, ineffective, stats } }` live.

### Content that now activates on its own

Displacement, alpha and light maps, glTF clearcoat, sheen, iridescence, anisotropy, specular, IOR, emissive strength, texture transforms and the second UV set already activated whenever a material carried them; no flag gated them. Specular anti-aliasing was already on for every generated PBR program. 6.0 closes the three remaining "data present, ignored without a flag" cases above (transmission outside studio glass, runtime decals, `MSFT_lod`).

### Post and material changes from the 6.0 game uplift

The per-game uplift ran into engine limits that capped what the defaults and authored effects could show. Each one changes behaviour an existing app can see:

- **One node per post stage, chosen by source.** When a look and the scene both supplied the same single-node stage (AO or contact occlusion, SSR, bloom, depth of field, motion blur, god rays, vignette, grain, chromatic aberration, screen-space indirect light), the first in scene order drove it and the other was dropped; the look group usually comes first, so Aura FC lost its own AO and bloom and Aura Links its own AO. Now an effect the app or scene authors wins over the look's, and the look's over a 6.0 default, in any order (`resolvePostStagePrecedence`, also used by the legacy pass bag). `POST_DUPLICATE_STAGE` names the winner, the dropped nodes and why, in `diagnostics().post.warnings` (`POST_DUPLICATE_STAGE:S9-bloom:fc-bloom(authored) over look bloom(look)`). Colour grades still merge field by field. Look AO and bloom nodes carry `lookEffect: true`, so `looks.nodes()` children count as the look's too.
- **Per-pixel roughness for SSR on frames that request selective bloom.** S3 already reads per-pixel normal, F0, metalness and roughness from two forward-pass guide attachments (fading from roughness 0.35 to nothing at 0.5), but a selective-bloom request (any material with a `bloom` weight) kept the guides off, and those frames fell back to the frame-wide roughness hint, so matte surfaces next to a glossy court reflected. Selective bloom always declines on an SSR frame (S3 runs before bloom; WebGPU never serves it), so the request no longer blocks the guides. The frame-wide hint now only applies where no guides exist (deferred frames, splats, scalar volumes, custom draws), reported as `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`. The SSR default still runs only in scenes with a glossy surface, because a matte-only scene has nothing for S3 to show.
- **Custom shaders write SSR roughness (`#include <a3d_ssr>`).** A `material.custom` fragment stage that includes the new `a3d_ssr` chunk and calls `a3dWriteSsrMaterial(worldNormal, worldPosition, roughness)` (or `..., roughness, metalness, f0)`) writes its surface into the SSR material guides like a built-in PBR draw, so S3 reflects it by its own per-pixel roughness. The adapter compiles a second program for it (`<shaderKey>/ssr`: the guide outputs at locations 1 and 2, the author output pinned to location 0, both guides cleared before the author `main`), and the WebGL2 forward pass draws opaque items with it only into an SSR forward target; every other pass and target uses the ordinary program, in which the write is a no-op. Before, a scene whose reflective ground was all custom shaders (Saltwind Highway: road, terrain, sea) had no guides, so S3 used the frame-wide roughness hint (`POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`) and the whole road mirrored at roughness 0.22. Saltwind's road, cliffs and sea now write their roughness (the polished-asphalt coat is smoother than the base asphalt; sea roughness follows its filtered GGX width), so paint, curbs, rock and far water no longer mirror. On a frame with guides, a custom draw without `a3d_ssr` is not a reflection receiver. On WebGPU the WGSL twin does the same: `#include <a3d_ssr>` in `spec.wgsl.fragment` (and in the GLSL twin, whose reflection binds `aura.u_viewMatrix`) and a call to `a3dWriteSsrMaterial(worldNormal, worldPosition, roughness)` or `a3dWriteSsrMaterialPbr(worldNormal, worldPosition, roughness, metalness, f0)` (WGSL has no overloads) give the variant a WGSL program whose fragment entry is wrapped to return the colour at location 0 and the guides at locations 1 and 2 (`ssrGuides` on the native stages); the WebGPU device then draws it with all three forward attachments. An entry that returns a struct or `frag_depth` keeps its ordinary program on WebGPU SSR frames. Saltwind's WGSL road, cliffs and sea write the same values as their GLSL twins, so the WebGPU route (the default on desktop Chrome) gets per-pixel roughness too.
- **SSR and AO on flat floors.** The WebGL2 SSR trace marched every pixel at the same step positions (one band per step across a floor) and the WebGPU trace's per-pixel march offset was composited unfiltered. Both backends now offset the march per pixel and filter the half-resolution trace with a 3x3 tent over reflective pixels in the composite; pixels the trace did not treat as receivers keep their forward colour, so reflections do not bleed onto players or matte surfaces. WebGL2 GTAO reads 32-bit linear depth (fp16 depth steps of 3 cm at 30-60 m read as self-occluding ridges). The diagonal hatching on Aura Slam's hard court was neither stage: it stayed with AO off, AO at 2.5 and SSR filtered, on both backends; it was the court's `fabric-normal` grain (a +-45 degree twill by construction) under the 6.0 clearcoat specular, and the acrylic courts now use the isotropic `soil-normal` grain.
- **AO intensity above 1.** GTAO clamped `intensity` to 1, so authored 1.3-1.7 did nothing. Up to 1 it still scales the occlusion (1 is the 5.x look); from 1 to 3 it is an exponent on visibility, which deepens contact and crevices much more than open ground.
- **Bloom intensity is the authored value on every path.** `effects.bloom` capped `intensity` at `maxIntensity` (0.92 by default) on the node, so the compat/legacy bloom pass and diagnostics used 0.92 while the v2 chain used the authored value. The node now keeps the authored value clamped to [0, 4] (`BLOOM_MAX_INTENSITY`); a clamp is reported as `BLOOM_INTENSITY_CLAMPED`. `antiBlowout` / `maxIntensity` only bound the luminance feeding bloom, as on v2. A cap at or under the bloom threshold left nothing to bloom (`effects.cinematicBloom` and `effects.neonBloom` defaulted it to 0.92 over a 0.68-0.72 threshold; Thermal Drift had no glow): they no longer set a default cap, and a cap at or under the threshold falls back to the default firefly clamp (64) with `BLOOM_CLAMP_BELOW_THRESHOLD`.
- **Vignette leaves the centre alone.** Every vignette stage darkened by `(|p| x intensity) ^ smoothness`, so a smoothness under 1 darkened the whole frame (the first 6.0 default, 0.6, took ~35% half way to the side edge). The exponent is now `1.5 + smoothness / 4`: smoothness 2 looks exactly as before, and no value darkens the centre. The default vignette uses smoothness 2 (~3% half way, ~13% at the side edge, ~17% in the corners at 16:9). Authored smoothness values other than 2 render with a slightly different falloff.
- **Reflection probes with transmissive or line materials.** A reflection or irradiance probe face in a scene with a transmissive material threw `Current frame transmission capture is unavailable` on every face (a black frame every frame; Vault Breakers' glass), and one with a screen-space line threw `Shader is not registered: aura3d/screen-space-line` (Tidebound fell to the safety-net reload). Probe faces plan no transmission capture, so transmissive materials draw their opaque lobe there; a transmissive draw on any frame without a capture refracts a neutral backdrop instead of throwing; and probe faces use the renderer's own shader library (lines, custom and portable shaders resolve, and the device program cache is shared with the main frame).
- **Real-GPU check (Apple M4 Pro, headless Chrome, 1280x720, same-build before/after, WebGPU unless noted):** Aura FC's own AO and bloom drive their stages with the look's AO and bloom left in place; Aura Links' authored AO now wins over the look's; Aura Hoops runs S3 with material guides (was `material-guides-unavailable`); Tidebound and Vault Breakers render with no errors. Frame rate: Aura Slam 59.4 to 60.0 fps, Aura FC 41.3 / 41.2 to 40.0 / 41.0, Aura Links 40.7 to 40.5, Aura Hoops 56.1 / 55.8 to 50.7 / 54.4 (the guide attachments), plain `createAuraApp` scene 60.2 to 60.0; WebGL2 Aura Slam 59.4, Links 52.0, plain 60.0.
- **Contact hardening on every sun-shadow receiver.** Contact-hardening sun shadows (authored or the 6.0 default) only reached `material.pbr` receivers; `material.custom` shaders with `receiveShadow: true` or `#include <a3d_shadow>`, the classic materials (`material.lambert` / `phong` / `toon` / `basic`) and shadow catchers (`material.shadow`) kept the fixed PCF kernel, so their shadows stayed uniformly soft next to hardening ones. The `a3d_shadow` chunk now declares `u_shadowPcss` and runs the generated programs' blocker search and penumbra filter (one shared `SHADOW_PCSS_FACTOR_GLSL`) whenever the sun's map carries contact-hardening values; maps without them keep the fixed kernel, unchanged.
- **WGSL `a3d_shadow` for custom WebGPU twins.** `#include <a3d_shadow>` (and `<a3d_scene>`) on its own line in `material.custom({ wgsl })` now expands the engine's WGSL chunk (`A3D_SHADOW_WGSL` / `A3D_AUTHOR_WGSL_CHUNKS` from `@aura3d/rendering`): `a3dSunShadow`, `a3dSunShadowAuto` and `a3dSunShadowPx(worldPosition, normal, toLight, fragCoord)` over the same forward bindings, with the same contact-hardening path. The classic and shadow-catcher WebGPU twins use it, and the showcase twins' hand copy (`examples/shared/wgsl-author-lights.ts`) is now the include.
- **`diagnostics().post.skipped` on WebGPU and in production builds.** Production builds listed every submitted post pass as `POSTPROCESS_PASS_NOT_GPU:<pass>` (the plan's "pixel-backed" list is every submitted pass, GPU ones included), and WebGPU frames reported `POSTPROCESS_LEGACY_ROUTE:backend` for the backend's own native post route, so bloom, tone mapping, grade and GTAO read as skipped while they rendered. Only passes the renderer actually skips (`postCpuPassSkipped`) and real v2 declines are reported now.
- **Cube-camera probes on GLB materials.** `model(asset, { material: material.pbr({ envMap: { cubeCamera } }) })` and a runtime `handle.setMaterial` on a model (before or after its GLB loads) now reflect the named `cameras.cube` probe; only code-built primitives did. The model option bridge rejected `envMap` with `MODEL_OPTION_UNSUPPORTED` (the route failed to mount); it now accepts `{ cubeCamera }` (only that shape) and binds the capture to every draw of the GLB once it resolves.
- **Terrain procedural normals.** `material.proceduralTexture` gains `"grass-normal"`, `"rock-normal"`, `"sand-ripple-normal"` and `"soil-normal"` (tileable tangent-space detail normals for the `normal` slot), with presets `material.proceduralTextures.grass()`, `.rock()`, `.sand()` and `.soil()`.

### Fixes

- **Readiness on the first complete frame.** A frame whose generated programs were still compiling counted as presented, so `first-frame` readiness and `game.ready()` resolved on a black canvas (Bank Shot on a cold shader cache: ready at ~5.6 s with 40-57 draws pending, table drawn at ~10 s). The renderer exposes `presentationIncomplete()`, the loop withholds `onFirstFrame` until the first complete frame (bounded to 15 s), and the page-level route marker follows it.
- **WebGL2 `errorCheckMode` stall.** 5.9.0 made `"off"` the default WebGL2 error-check mode, but the legacy post pipeline took its cached-state presentation path only for `"sampled"`, so every default WebGL2 app with a post chain issued ~16 synchronous `getParameter` / `isEnabled` reads per frame, each draining the GPU queue (Patrol Wing: 2.3 s of a 4 s CPU profile; 0 ms after). Only the exact-state modes (`frame`, `strict`) query GL now.
- **Lens-flare depth occlusion on instanced scenes.** `lights.lensFlare({ occlusion: "depth" })` casts nine CPU rays per flare against the frame's opaque draws; an instanced draw had no broad-phase box, so every ray tested every triangle of every instance, and each query re-compared the mesh's whole vertex and index bytes. Apex Overdrive (pooled towers, traffic and gantries under headlight flares) ran at 0.7 fps on both backends (~1.4 s of CPU per frame). Each instance is now its own bounded occluder, and the rays of one flare compare each cached mesh tree once (`withSceneQueryBatch`). Real GPU (Daytona macOS, Apple paravirtual Metal, 1280x720, same host, interleaved): Apex Overdrive 0.7 to 47-48 fps on WebGPU (52-53 before the flare occlusion landed; the remaining ~2 ms is the occlusion rays themselves on a CPU-bound route) and 53.7 fps on WebGL2.
- **Reflection probe and cube-camera cost.** A `probes.reflection` probe halved a WebGPU route's frame rate after it had captured (Iron Crown 60 to 30 fps with a box probe over the deck, `update: "once"` or `everyNFrames: 30`): a probe switches WebGPU to asynchronous frames, and on those frames, and on every probe or cube-camera face, frame culling read the module-level default flags instead of the renderer's, so it computed the exact CPU-skinned bounds of every skinned draw every frame. Culling now takes the renderer's flags (cached joint-box bounds). Also: a new scene snapshot (every frame in an animated game) restarted a time-sliced `everyNFrames` capture at face 0, so it re-rendered one face every frame and never published; it now captures six faces on six frames and then waits for its interval. A moving `cameras.cube` got a fresh capture (new GPU targets, captured at once) on every frame it moved, whatever `updateEvery` said; it now moves its capture and keeps its cadence. The GPU roughness filter of a cube capture compiled its program and pipeline per capture and, asynchronously, waited for the GPU queue after each of its 48 face and mip copies; both are now once per device and queue-ordered. Probe-lit draws share one cube binding per probe instead of new bindings per draw per frame. Real GPU (Daytona macOS, Apple paravirtual Metal, WebGPU, 1280x720): Iron Crown with the deck probe `once` 30 to 60 fps (60 without it), `everyNFrames: 30` 29 to 56-57; Gridlock Courier with a `cameras.cube` following the car and bound to the GLB body mounted (it failed with `MODEL_OPTION_UNSUPPORTED` before) at 3-4 fps before these fixes and 13 fps after with the default every-frame cadence, 21 fps with `updateEvery: 4`.
- **Lens-flare occlusion with skinned characters, and its per-frame cost.** Skinned and morphed draws had no broad-phase box, so each of the nine occlusion rays per depth-occluded flare re-skinned every vertex of every skinned draw on the CPU. Gridlock Courier (sixteen rigged walkers, headlight flare) spent about 56 s of program warm-up in it before Start (ready at 74 s, 15.6 s in 5.9.1) and ran at 20-30 fps; it is ready at 15.7 s again. Occluders now carry a conservative posed box (the morph-grown rest box unioned under every joint matrix). A flare's rays are also pre-filtered with one capsule-versus-box test per occluder, and a steady flare casts three of its nine rays per frame (round robin), re-casting all nine when one of them changed, on a camera cut or for a new flare.
- **Gridlock Courier opts out of default contact-hardening shadows** (`effects: { contactHardeningShadows: false }`). On its city of shadowed receivers they cost about 17% of the frame until the governor's first step, about 10 s after Start (WebGPU, real GPU: 30.5 fps with the defaults, 36.9 with them off, 39-40 in 5.9.1). Its look authors its own AO and SSR.
- **Texture-streaming candidate ids.** Two live primitives sharing a node name made `app.diagnostics()` throw from the residency duplicate-id guard; repeated names now get a per-entry suffix.
- **Site build:** `AURA3D_ONLY_ROUTE=<app> node marketing/scripts/build-showcase-routes.mjs` into an existing full dist exited 1 with "Stale generated alias" after writing the route, and the route's alias URLs (for example `/apps/duneglide/`) kept the old build. A single-route build now refreshes that route's aliases and keeps every other route's rules.
- **Runtime quality governor.** See above: sustained-overrun step-down, recovery probes, and frames presented through `app.step()` or asynchronously on WebGPU now reach the governor.

Showcase games, shipped with the site rather than in npm packages:

- **Bank Shot:** black at ready (fixed by the readiness change) and a flatter table under 5.9's honoured `decay: 1.6`; the pendant spot keeps its decay with a 2.8 m range window. Real-GPU stills (Apple Metal) are within 2% of 5.8.1 on the cloth and rails.
- **Bunker Zero:** with the real hangar HDRI loading since 5.9, corridors fell to about half their 5.8.1 luminance and enemies read as silhouettes. The IBL is re-graded (`BZ_HDRI_GAIN = 7`) and keeps the HDRI: mean luma on floor 1 is 65 / 31 / 69 (5.8.1 / 5.9.1 / 6.0).
- **Vegetation frame rate:** Patrol Wing (54.5 to 6.5 fps on 5.9.1), Cumulus Dash, The Bellkeeper's Walk and Aura Links instanced 98k-163k-triangle Meshy trees ~1,400 times with shadows. The six vegetation GLBs are simplified to ~3k triangles with the same materials: Patrol Wing 33-53 fps, Bellkeeper's Walk 59-60, Cumulus Dash 53-59 on the same Mac (M4 Pro, real GPU).
- **Aura Hoops:** the SDF scoreboard has a stable runtime id, so a score rebuild replaces the board instead of stacking stale score texts (which also produced the duplicate texture-streaming ids above).

### Known limits

- Temporal anti-aliasing stays tier-driven (MSAA on `medium`/`high`, TAA on `ultra`): moving `high` to TAA is open design work (CCR-03-4), ghosts on fast game motion, and has no native WebGPU stage.
- Grain and depth of field stay with the look that implies them (`looks.preset(...)`, `output.preset`).
- SSR falls back to one roughness for the whole frame where the forward pass writes no material guides (deferred frames, Gaussian splats, scalar volumes, custom shader draws without `#include <a3d_ssr>` (on WebGPU: without it in the WGSL twin); `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`). Matte surfaces on those frames can still read wet next to a glossy one.
- Aura FC is CPU-bound on WebGPU (trimmed-mean frame time 20-22 ms on an M4 Pro with an idle host, also with contact hardening off). The governor now reverts its first step (contact hardening) as ineffective and stops there instead of stepping down all four rungs for nothing; the frame rate itself is a content cost. Aura Hoops on WebGPU holds 16.7-17.8 ms and is not stepped down on an idle host; its earlier step-downs came from host contention (other GPU work on the same machine).
- A `cameras.cube` with the default cadence re-captures every frame, which renders the scene six more times per frame (Gridlock Courier with a cube camera following the car: 13 fps, 21 with `updateEvery: 4`, 30-37 without it). Set `updateEvery` for a probe on a moving object.
- Default AO can double-darken GLBs that carry baked AO (opt out with `effects: { ambientOcclusion: false }`).
- Contact-hardening shadows cost frame rate on outdoor sun-shadow scenes until the governor's first step (Shadowstep Gauntlet 52 to 45 fps, WebGPU, 720p, Apple M4 Pro).
- Worker-rendered apps (`worker: { createWorker }`) and `compat: { post: "3.0" }` apps keep the 5.9 behaviour for now.
- The GPU morph and volumetric-fog quality flags stay off: morphs render through a CPU fallback, and volumetric fog is not tied to content.
- Frame-cost baselines for plain scenes were taken on the 5.9 direct path; with the defaults on, a plain scene renders through the HDR post chain and needs new baselines (`effects: false` restores the old path).
- Apex Overdrive runs about 15% below its 5.9.1 frame rate (47–49 against 51–56 fps on an M4 Pro, WebGPU): about 4 ms more CPU per frame, the largest share from the depth-occluded sun lens flare.
- Saltwind Highway runs 7–10% below 5.9.1 (54 against 58–59 fps).
- The real-GPU before and after capture of all 37 showcase routes gates the 6.0 publish; numbers above that name a machine are from real-GPU runs, everything else in this entry is from unit and software-WebGL2 tests.

## 5.9.1 (2026-12-14)

A documentation and package-metadata patch. No code, API or behaviour change. Every package is the 5.9.0 build apart from its README, `package.json` version and metadata, and the `create-aura3d` default engine pin (`5.9.1`).

- **npm README (`@aura3d/engine`):** states the 5.9.0 Three.js r187 parity work and where Aura3D exceeds it, with the measured software-WebGL2 candidate metrics and the checks still open on real hardware.
- **Docs and site:** current-version stamps, pinned `npx` commands and JSON-LD `softwareVersion` move to 5.9.1; the showcase game pages, which still said 5.8.1, now say 5.9.1.
- **Game upgrade guide:** [`docs/migration/UPGRADING-AURA3D-GAMES-TO-5.9.0.md`](docs/migration/UPGRADING-AURA3D-GAMES-TO-5.9.0.md) lists the 5.9.0 behaviour changes below with a per-game re-check plan.

## 5.9.0 (2026-12-14)

A minor release that extends Three.js r187 parity while retaining 5.8.1 as the compatibility baseline.

- **Materials and lighting:** Material-level wireframe, Radiance HDR loading in all axis orders and directions, WebGPU shader-graph derivatives and TSL `fwidth`, PBR displacement, alpha and light maps, and cube-camera roughness filtering and off-center probes.
- **Scene authoring:** Geometry, animation, morph target and batching additions; expanded post-processing, cameras, controls, math and helpers; and additional audio and XR APIs.
- **Rendering and diagnostics:** Stylized rendering and diagnostics improvements; frame-resource restoration (WP20), water optics and WebGPU scene copies (WP21), and reproducible frame timings and screenshot integrity checks (WP24).

These additions do not establish full r187 parity. See the [parity execution checkpoint](docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#current-execution-status--remaining-work) for the evidence and remaining checks.

### Behaviour changes existing apps see

These reach an unchanged app through the engine. Full table and per-game notes: [`docs/migration/UPGRADING-AURA3D-GAMES-TO-5.9.0.md`](docs/migration/UPGRADING-AURA3D-GAMES-TO-5.9.0.md#d-re-check-the-590-behaviour-changes-every-game-inherits).

- **Point and spot `decay` is honoured.** 5.8.x always used 2. A light with a lower decay now reaches further and reads brighter at range; re-tune `intensity` or `distance` if needed.
- **Fog.** Linear fog ramps with `smoothstep`, fog distance is view depth rather than radial distance, and an explicit non-height mode no longer gets a default height falloff.
- **HDRI backgrounds.** `background.intensity` and `blurriness` on `environments.hdri` apply; an omitted `background.rotation` follows the lighting rotation; the equirect sampler clamps at the poles.
- **`environments.hdri` throws `HDRI_TEXTURE_INVALID`** for a `texture` or `reflectionTexture` that is not a full typed asset ref, instead of silently using the neutral fallback.
- **Sun cascades** are configured only by a directional light, not by the first shadowed light of any kind.
- **WebGL2 `toneMapping: "none"`** can render into a float target (less banding); glTF `NEAREST` samplers are kept, including on normal maps.
- **Shadows and frame cost.** Dense instanced casters (more than 64) are culled to the fixed WebGL2 shadow box; steady-state frames issue far fewer GL calls, and WebGL2 error polling is off unless `?diag=1` or strict mode.
- **Direct-to-canvas scenes** hold the frame while forward programs compile instead of drawing partially.
- **Game art audit.** The key must be a shadowed light of the direction's key type; shadowed point and spot practicals are budgeted per quality tier; dropped local shadows fail the audit.
- **Physics.** In a plain browser build without the Vite plugin, Rapier loads on first use; a missing Rapier or Recast optional peer fails only when physics or navigation is called.

## 5.8.0 (2026-11-30)

A minor release: the library work that brings `@aura3d/engine` toward three.js 0.187.0 (r187). Renderer lifecycle fixes, a cheaper path for plain scenes, per-material render state, built-in loading of non-glTF formats, a larger animation, controls and post-processing surface, several shadow-casting point lights, and WebGPU node materials. 14 steps of work, each one with a test and a note for existing apps (`docs/comparisons/threejs-r187-parity/updates/`).

**Evidence scope.** Every rendered check behind this release ran on software: SwiftShader WebGL2 and software WebGPU (SwiftShader over Vulkan). Nothing in this work was measured on a real GPU, a phone or an XR headset. The parity matrix (`docs/comparisons/threejs-r187-parity/matrix.csv`) lists 798 three.js capabilities: 301 equivalent, 364 weaker, 86 missing, 47 not applicable. A row counts as equivalent only with a source reference and a test. Parity is not complete.

### Behaviour changes and upgrade notes

Full notes with before and after code: [`docs/migration/games-update-threejs-parity.md`](docs/migration/games-update-threejs-parity.md).

- **Cones are half as wide.** The unit cone now has a base radius of 0.5, the same as the unit cylinder and sphere (it was 1, so a cone drew twice as wide as its `size`). Height and apex are unchanged. This covers `primitives.cone`, `instances.cone`, `batched.mesh().addGeometry("cone")` and `instances.mesh("cone", ...)`. A cone that passes `params.radius` or `params.radiusBottom` is unchanged. To keep the old width, pass `params: { radius: 1 }`. `circle` and `ring` still default to radius 1.
- **Plain scenes draw on a direct path.** With no authored look, output or post effect, and `quality: "auto"`, the scene renders straight to the canvas instead of through an HDR multisampled target and a blit. Silhouette pixels differ slightly (mean difference 0.012 to 0.036 of 255 over five test scenes, edges only). An app that later calls `setOutput`, spawns effects or sets a transparent material remounts once on the HDR target and logs `DIRECT_PATH_REMOUNT:`. `quality: "production"` or `?aura3d-render=production` forces the HDR target; `quality: "safe-basic"` forces the direct path. `createGame` apps, looks, post effects and WebGPU apps do not change route.
- **Non-glTF models load instead of throwing.** `model(assets.x)` with OBJ, FBX, USD, COLLADA, 3MF, AMF, 3DS, VRML, LDraw, KMZ, PLY, STL, VOX, PCD, PDB, VTK, XYZ, G-code, MD2 or SVG no longer needs a `formatRegistry`. Each parser loads on first use. Rhino 3DM still needs an app-supplied decoder.
- **Repeated glTF mesh names are kept.** A glTF with two meshes of one name used to draw the last for both nodes. Both are kept now; `asset.meshes[i].name` of a repeated mesh gets a `#<index>` suffix and the authored name is in `authoredName`. Scene node names (`hiddenNodeNames`, `nodeTransforms`) are unchanged.
- **GLSL-only custom post passes draw on WebGPU.** The engine generates WGSL from the GLSL, so a pass that was skipped (`WGSL_PROGRAM_MISSING:<id>`) now draws, including the engine's own screen-feel pass. A pass using `struct`, `switch`, `#if` or a matrix or array uniform is still skipped, with one warning naming the construct.
- **SMAA edges are sharper.** Only the pixel the true boundary crosses is blended. This changes pixels for apps that ask for `mode: "smaa"`, render above 2.4 megapixels, or fall back from temporal anti-aliasing.
- **`Renderer.render()` on a lost WebGL context throws `CONTEXT_LOST`** instead of `TEMPORAL_FRAME_CANCELLED`. Code that drives the low-level `Renderer` and matches the old code must change; `createAuraApp` apps skip frames while the context is lost, as before. `TEMPORAL_FRAME_CANCELLED` is still thrown for other cancelled frames.
- **`app.disposeAsync()` waits for native texture deletion** on WebGL2, so a level reload that awaits it starts the next app with the old textures gone.
- **Material options that were ignored now work.** `material.pbr` honours `side: "back"`, `depthTest` and `flatShading`. `fog: false` on `material.pbr` now leaves the surface out of scene fog.
- **`lighting` options.** `lighting.maxShadowedLights` (capped at 6) now takes effect. Passing any `lighting` option still switches a plain-look scene to the ACES path; add `output: { toneMapping: "neutral", neutralCurve: "khronos", exposure: 1 }` to keep the colours.
- **`material.toon` reads texture slots**; its program is unchanged for `color`, `steps`, `ramp`, `shadowColor` and `rim`.
- **A node material's `shaderKey` string differs** because its sources now include WGSL. Nothing drawn depends on it; regenerate a snapshot test that stores one.

### Rendering and frame cost (`@aura3d/rendering`, `@aura3d/engine`)

- **Lifecycle and context loss.** `disposeAsync` waits for native texture retirements; GPU timing recovers after a context restore (the timer extension and queries are recreated); `WebGL2Device.whenDisposed()` joins `WebGPUDevice`. The lifecycle browser specs went from 11 of 16 to 16 of 16.
- **Frame cost (software WebGL2).** One cube: 2 draws and 1 blit per frame become 1 draw, 210 GL calls per frame become 49, mount time 381 to 168 ms, allocation per frame 163 to 121 KB. A material that authors no sheen no longer compiles the sheen lobe, and the first frame's placeholder environment is smaller.
- **Bundle.** The GLB actor module loads with the first model (Vite entry chunk 1,673,751 to 1,517,234 gzip bytes), and the `agent-api` builder namespaces are marked side-effect free so an unused namespace is dropped (starter bundles 1,779,157 to 1,747,924, 1,785,863 to 1,777,828 and 1,888,145 to 1,860,506 gzip bytes).
- **Per-material render state:** `depthFunc`, `polygonOffset`, `colorWrite`, `stencil` and `blendEquation` on `material.pbr` (decals without z-fighting, x-ray overlays, portals and masks), plus `flatShading`, `side: "back"` and `shadowSide`.
- **Classic shading models:** `material.basic`, `material.lambert` and `material.phong`, a shader hook in place of a full custom shader, and `colorSpace` on `material.custom` texture uniforms. Standard PBR gains light, alpha and displacement map slots on the shader side.
- **Lights and shadows.** Several point lights cast shadows, each with its own shadow map size and shadow camera; spot and point lights have their own shadow settings; static scenes can stop redrawing shadows (`app.lighting?.setShadowAutoUpdate?.(false)`); contact-hardening sun shadows are a program variant, and default programs are byte-identical.
- **Textures and WebGPU.** A PMREM generator, extra data-texture formats, forced context loss and restore, and TSL node materials lowered to WGSL with fog and math functions (`fog: true` on a node material is applied on WebGPU; `backend: "wgsl"` accepts `Fn`, `If`, `Loop` and newer functions; a displaced node material can cast its displaced shadow).
- **Post-processing.** A composable pass chain with ready-made passes, multiple render targets, texture uniforms for custom passes, integer and boolean pass uniforms on WebGL2, `app.post.whenReady()` and an SMAA fix.

### Loading, geometry and math

- **Loading.** `model.unverifiedUrl(url)` is an explicit opt-in for a URL with no pre-computed SHA-256 (reported as `provenance.source: "unsafe-url"` with one warning; the typed path still verifies). Meshopt works with no decoder setup, there is an app loading manager, HDR textures and environments, cube textures, loader utilities, glTF UV sets 2 and 3, opt-in `embeddedLights`, XMP metadata, and built-in non-glTF loaders and exporters (a scene built in code can be exported). FBX models show vertex colours, and FBX and USD parts that share a name all render.
- **Geometry.** Named vertex attributes with partial uploads, shapes and extrusion, addons and helpers.
- **Math, audio, XR.** The missing math classes, sound filters, and an XR input rig.

### Animation and controls (`@aura3d/animation`, `@aura3d/controls`)

- Action fades and cross-fade, additive blending, curve endings, clip editing (edit tracks without rebuilding), custom interpolants, CCD IK, skeleton retargeting and morph target influences; ready-made clips and clips from morph targets; tracks that animate nothing are reported; mixer release; direct animation of plain objects.
- A shared `Controls` base that binds to the canvas itself, new orbit options and an orbit up-axis, first-person and fly options, pointer-lock helpers, perspective zoom and view helpers, and stereo, array, cube and portal/mirror cameras.
- Saved mixer state has one more field.

### Documentation and tooling

- Exports with a description went from 30.5% to 55.4%; with an example from 1.2% to 17.7%. 670 of 692 `@example` blocks type-check as stand-alone modules (`tools/parity/check-doc-examples.mjs`).
- The dist finalizer no longer rewrites import specifiers inside shipped `@example` comments.
- `tools/bench-vs-threejs` is repaired and pinned to three 0.187.0. In the interim after-run one cube went from 21.9 to 3.4 ms per frame on software WebGL2; the other five scenes were unchanged.
- The parity matrix and per-step notes for existing games are in `docs/comparisons/threejs-r187-parity/`.

### Known limits

Found while doing this work and left unchanged, because fixing them changes existing pictures or needs a design decision:

- **Frame cost gate.** The `frame-cost.spec.ts` "cube: auto quality" CPU gate reads 1.0 ms against a 0.5 ms target. It needs structural work: skipping the per-frame program warm-up and render-input rebuild when nothing changed.
- **Dark banding on WebGL2** with `output.toneMapping: "none"` (8-bit scene target).
- **WebGPU tone pass** ignores the Khronos neutral curve.
- **NEAREST glTF samplers** are filtered linearly on WebGL2.
- **`lights.point({ decay })`** is not read; `filter: "pcss"` and `lightSize` still draw the fixed kernel.
- **Transmission** draws flat grey.
- **Runtime node handles** go stale after a scene-replacing `add`.
- **76 root builder members** lose their JSDoc in built declarations (cross-file spread).
- **Rows not reached** in most areas: GTAO, SSAO, SSR and depth of field, SkinnedMesh bind modes, TransformControls rendering, most glTF material extension renderer work, and XR on a real session.
- Four provenance digests changed by this work need a person's re-review (`ConvexHull.ts` and `MeshCompression.ts`, comment only; `mutable/Plane.ts` and `mutable/index.ts`, code).

## 5.7.2 (2026-11-20)

A documentation and package-metadata release. No code, API or behaviour change; every package is byte-for-byte the same build as 5.7.1 apart from its README and `package.json` metadata.

### npm and GitHub READMEs (`@aura3d/engine`)

- **The README leads with what Aura3D is.** A TypeScript 3D engine for browser games and interactive 3D apps, with its own WebGPU renderer and WebGL2 fallback, then a game screenshot, a three.js comparison table, measured results and the features grouped by area (rendering and look, assets, animation, game kit, tooling). Per-version notes moved out; history stays in this changelog.
- **Links work on npm.** README links are absolute, so they resolve on npmjs.com as well as GitHub.

### Package metadata

- Clearer `description` and `keywords` for `@aura3d/engine`, `create-aura3d`, `@aura3d/cli`, `@aura3d/rendering` and `@aura3d/addons`, so the packages show up for searches such as "WebGPU game engine", "three.js alternative" and "AI 3D generation".

### Docs

- Internal planning documents (PRDs, lane and task files, phase logs, dated audits) are removed from the repository. What they recorded about current behaviour now lives in the developer guides: art direction, sculpt, post-processing bloom options, three.js bloom migration, the app render-path report, game-kit pause keys, asset `resolve` budgets, and model tint colour modes.
- `docs/agents/api-surface.md` documents `handle.part()`, the transient-light fallback, `captureEnvironment: false`, model opacity blending, `texture.data` by reference, instances under a parent group, and `createAssetThumbnailsAsync`; `sky`, `water`, `weather` and `workflows` are listed as live root exports.

## 5.7.1 (2026-11-19)

A patch release: two WebGL2 renderer fixes. No public API change.

### Fix: alpha-preserving output no longer fails to mount at random (`@aura3d/engine`, `@aura3d/rendering`)

- **Symptom.** With `output: { alphaMode: "premultiplied", inputAlphaMode: "premultiplied" }` on WebGL2, some page loads failed with `RENDERER_MOUNT_FAILED: RenderDeviceError: The active post chain cannot apply the requested output color or alpha policy`, `onUnavailable` fired and nothing drew. On an Apple M4 Max 3 to 5 of 10 loads of the AuraOne homepage hero failed on 5.7.0 (5 of 6 on 5.6.0).
- **Cause.** Alpha output can only present through the v2 OutputPass route, which needs the deferred `post/v2Entry` module. The mount started that `import()` without waiting for it, and the sync frame path ran the first frame with whatever had loaded. When the first frame won the race, the frame fell through to the fused present, which cannot keep alpha, and threw (`packages/rendering/src/webgl2/LegacyPost.ts`, `executePostGraphWebGL2`). Whether it won depended on network and chunk-evaluation timing, so the same page failed on some loads and not others.
- **Fix.** The mount now waits for that module, alongside the scene compile, when the canvas keeps alpha on WebGL2 (`packages/engine/src/agent-api/compiler/renderer.ts`). The renderer no longer throws if a sync alpha frame still arrives before the module: it presents a transparent frame, records `POSTPROCESS_ALPHA_OUTPUT_DEFERRED:v2-modules-loading` in `diagnostics().output.postSkipped`, and the next frame takes the OutputPass route (`packages/rendering/src/renderer/PostprocessExecution.ts`). Opaque output does not take either path and renders exactly as in 5.7.0.
- **Tests.** `tests/unit/rendering/alpha-output-v2-race-571.test.ts` runs a sync alpha frame before the module loads (it threw the production error before this fix), checks that the next frame takes the OutputPass route, and checks that opaque output is unchanged.

### Fix: WebGL2 clearcoat is no longer blurrier than authored (`@aura3d/rendering`)

- **Symptom.** On the legacy WebGL2 textured-PBR program, glTF and textured-PBR clearcoat set below about 0.19 roughness rendered blurrier than authored, and blurrier than on WebGPU and the default WebGL2 route. The Vesper GT paint authors 0.05.
- **Cause.** The WebGL2 textured-PBR program floored the coat roughness at 0.18 (0.19 plus a normal-map term in the clearcoat-texture variants). Those floors came from 4.x car-paint tuning. The WebGPU generated program and the WebGL2 physical path use 0.0525 plus a geometric-roughness term instead.
- **Fix.** The coat lobes (direct GGX, environment Fresnel and the environment sample) now use the WebGPU resolution: the authored roughness, floored at 0.0525, plus the screen-space derivative of the geometric normal. That derivative is the specular anti-aliasing term: it widens the coat where curvature or minification would alias. A clearcoat normal texture still widens the coat by its old normal-map term. Materials without clearcoat keep their old inputs to the anisotropy and transmission-specular lobes, so they render as before.
- **Who sees a change.** Only clearcoat drawn by the legacy WebGL2 textured-PBR program changes: apps that turn the generated-program route off (`A3D_QR_CORE_GENERATOR` off, for example `?a3d-qr=-core_generator`) and direct `Renderer` users of `TexturedPBRMaterial` without it. The default route already used the WebGPU resolution. A per-draw count over the 30 live games and the 3 examples on WebGL2 found no clearcoat draw on the legacy program, and the default Vesper GT frame is pixel-identical before and after. With the generated route turned off, the Vesper GT coat highlight is tighter and brighter and matches the default route.
- **Tests.** `tests/unit/rendering/clearcoat-roughness-floor-571.test.ts` pins the GLSL for the base and texture variants and checks that it matches the WebGPU and physical-path sources.

## 5.7.0 (2026-11-19)

A minor release: the 30 showcase games' motion player, autoplay, interpolation, feel and VFX kits move into the library; a stylised `sky.gradient`, working shadow `softness` and `fit`, transparent canvas output by default, parent-local nested handles, watertight extrusion caps, and less CPU work per frame.

### Behaviour change: nested model and primitive handles are parent-local (`@aura3d/engine`)

- **What changed.** A model or primitive that has a runtime id and is authored inside a `group(...)` now has a parent-local handle, the same as groups, nodes added with `app.nodes.add(node, { parent })`, and three.js `Object3D`. `setPosition`, `translate`, `setRotation`, `setScale` and `setTransform`, the `position`, `rotation` and `scale` properties, and `snapshot()` all work in the parent group's space. The node moves, turns and scales with its parent.
- **What it was.** In 5.6 and earlier these handles took and returned world coordinates. A rig whose `setPosition` was fed a seat offset landed near the world origin instead of on its vehicle (lessons-learned M18: Bellkeeper's keeper, Splat Turf's and Saltwind's drivers).
- **Migration.** If you passed world coordinates to a nested handle, either convert them into the parent's space or make the node top-level. To read a world pose, use `getWorldPosition()`, `getWorldQuaternion()` and `getWorldScale()`. Top-level nodes behave as before. So does the legacy flattened path (`A3D_QR_CORE` off).
- **Engine helpers still use world space.** Physics `bindNodes`, `createGameSceneBridge().syncBody`, `attachToBone` targets, camera subjects and follow targets, and look-at constraint targets resolve or write a nested node's world pose through its live parent, as they did before.
- **Games.**
  - Cumulus Dash divides its cloud-steed billow by the cloud group's scale, so the steed draws at the same size as in 5.6.
  - Bunker Zero's enemy visor lamp and Idol hound were fed parent-local poses, which 5.6 placed near the world origin. They now sit on the enemy.
  - The top-level rig workarounds in the other games still draw identically.
- **Tests.** `tests/unit/engine/nested-model-handle-local.test.ts` covers static, skinned and primitive nodes under a moving parent on the WebGL2 and WebGPU device paths.

### Humanoid Clip Player & Pose Helpers (`@aura3d/animation`, `@aura3d/engine/animation`)

- **New `createHumanoidAnimator` (alias `createMotionAnimator`).** Plays canonical `HumanoidClip`s (from `aura3d animation generate`, `aura3d animation import` or `encodeHumanoidClip`) on any rigged humanoid through its `HumanoidDriver`. Source changes (clip, mirrored clip, code pose) cross-fade from the last output over `fade` seconds (default 0.18). Clip time is explicit (`time`) or free-running (`rate`); loop or clamp follows the clip's `meta.loop` unless overridden. Root motion is never applied. Types: `HumanoidAnimator`, `HumanoidMotionRequest`, `HumanoidClipSet`.
- **New clip-timing helpers.** `humanoidClipGroundSpeed`, `humanoidLocomotionTime` (distance-driven, so planted feet do not slide), `humanoidLocomotionRate`, `humanoidEventTime` (lands a key frame such as `footRPeakTime` on the game's event) and `humanoidAirTime` (lines a captured jump up with a ballistic one).
- **Pose and quaternion helpers are public.** `mirrorHumanoidPose`, `blendHumanoidPoses`, `layerHumanoidPose`, `ARM_ROLES`, `loadIdolHumanoid`, `QUAT_IDENTITY`, `quatMul`, `quatInv`, `quatNorm`, `quatAxisAngle`, `quatFromTo`, `quatSlerp`, `quatPow`, `rotateVec`, `eulerZYX`, and the `HumanoidAnimationPose`, `HumanoidBonePose` and `GltfJsonLike` types. They were module-internal in 5.6.0.
- These are the player and helpers the Idol showcase games used from `apps/showcase-port-shared/idol/`; the maths is unchanged (a golden test compares the old game implementation frame by frame). The shared game modules are now thin re-exports, and the games import from `@aura3d/engine/animation` directly. Docs: `docs/api/humanoid-motion.md`.

### Game kits from the 30 live games (`@aura3d/engine/game`)

- **New autoplay kit: `readAutoplayFlag`, `AUTOPLAY_FLAG_NAMES`, `createAutoplayHarness`.** `readAutoplayFlag(search | URLSearchParams)` is the one `?autoplay=1` reader: names `autoplay`, `autopilot` and `demo` (the union the games accepted; `{ names }` narrows or widens it), on for any value except `"0"`/`"false"`. `createAutoplayHarness({ bot, isFinished, restartDelay, onRestart })` feeds a per-game bot and owns the results-hold-then-restart loop, with an `enabled` toggle and a `diag()` QA snapshot. The 13 per-game `autoplayRequested` copies now use the reader; Ion Circuit, Shadowstep and Last Train run their results loop on the harness. See `docs/api/game-autoplay.md`.
- **New `createSnapshotInterpolator`, `mixNumber`, `mixVec3`.** Fixed-step render interpolation in the `shownOf` / `blendShown` / snap-distance shape the games hand-rolled, driven by `createFixedStepLoop`'s `alpha`, with a declared snap rule and an allocation-free pooled mode. Strange Orbit, Ion Circuit and Roadster Hours moved onto it; a unit test replays recorded runs through their old and new presenters and finds identical presented bytes. The `fixed-step-presenter` game check accepts it. See `docs/api/motion-snapshot-interpolator.md`.
- **New game feel kit in `@aura3d/engine/game`.** These come from the 30 live games' shared feel and runner kits, byte-identical to the old copies: `createImpactRig` (real-time hit-stop, camera trauma and FOV kick), `createProceduralSfx` (zero-asset WebAudio cues), `ScreenFx`, `flashStrength`, `vignetteOpacity`, `drainPopups` and `POPUP_LIMIT` (popups drained by `seq`), `GameRng` (a seeded, counted RNG), `createFlipbookAtlas` (8x4 RGBA8 flipbook sheets) and `createGradingLut` (strip LUTs). `apps/showcase-port-shared/{feel,vfx-pack}.ts` and `examples/shared/runner-kit/{screen-fx,popups,rng}.ts` are now re-exports. See `docs/api/game-feel.md` and `docs/api/game-vfx-sheets.md`.

### Glossy-safe asset tooling and PBR statistics (`@aura3d/cli`)

The Vesper GT car shipped with a mirror-metal painted body, a noisy normal map and JPEG normal maps, and `assets slim` made the JPEG part worse (lessons A11 to A13).

- **`assets slim` keeps glossy normal maps PNG.** A normal map used by a glossy material (median roughness, factor times texture, under 0.45, or median metalness over 0.5) is skipped and reported with the reason; `--allow-glossy` restores the old re-encode-everything behaviour. A result that is not smaller is still never written.
- **`assets generate --no-slim`.** `assets generate` and `--renormalize` slimmed every result with no opt-out. The slim step now runs glossy-safe, its outcome is reported per item and stored as `slim` in `<key>.idol.json`, and `--no-slim` (or `noSlim` in a spec item) skips it; `--renormalize` remembers the setting.
- **`assets optimize` never JPEG-encodes a normal or metallicRoughness map.** Colour and occlusion maps still become JPEG; normal and metallicRoughness maps (including an ORM image shared with occlusion) are resized as PNG, and a map already delivered as JPEG within budget is left byte-for-byte. The output lists every texture kept lossless (`lossless` in `--json`). `assets merge-clips` uses the same path.
- **New `assets inspect <file> --pbr` and `assets validate --pbr`.** Per material: metalness and roughness p5/p50/p95, normal-map tilt percentiles in degrees (n = 2c - 1, tilt = acos(n.z), times `normalTexture.scale`), texture encodings and sizes. Warnings `PBR_PAINT_METALLIC` (median metalness over 0.5 on a base colour that is neither near-neutral nor gold, brass or copper), `PBR_NORMAL_LOSSY_GLOSSY` (JPEG normal map on a glossy material), `PBR_NORMAL_NOISY` (median tilt over 5 degrees at roughness under 0.45) and `PBR_SINGLE_MATERIAL_VEHICLE` (a vehicle with one material over 5,000 triangles). Calibrated on the Vesper GT `coupe.glb` (metalness 0.77, roughness 0.17, tilt 7.2 degrees, JPEG normals: all four warnings); known-good vehicles and props stay clean. `validate --pbr` is advisory and leaves `ok` unchanged.
- **Docs.** Lessons A11 and A12 point at the new commands; new lesson A13 (never hide sheen by lowering specular or removing the clearcoat) and P10/P11 (GPU checks in one batched headless window; fixes go into the pending minor release); a material values table (paint, chrome, glass, tyres, plastics, skin, fabric) in the `aura3d-materials-environments` skill and as recipe 19, with `materialOverrides` and in-file glTF-Transform examples.

### Fixes (`@aura3d/engine`)

- **`effects.flipbook({ texture })` accepts `createFlipbookAtlas().texture`.** The live handle needed an `as never` cast (TS2322), and the cast hid a runtime bug: lowering read only a URL, so the built-in fireball drew instead of the sheet. The type now accepts `AuraTextureRef`, and the effect system samples the handle's texture directly (a disposed handle draws the soft dot). Kid Goku, Ninja Runner and Roadster Hours drop their casts and now draw their real sparks and dust sheets. Recipe 18 shows the sheet.

### Rendering fixes (`@aura3d/rendering`)

- **Fix: hairline cracks on beveled extrusions.** The cap triangulator dropped ring vertices that sat on a straight run, while the walls and bevel kept them, so cap and wall edges met in T-junctions that rasterised as isolated background-coloured pixels (visible at DPR 2). Caps are now split at those vertices so every boundary edge is shared. Cap area, winding and bevel shape are unchanged. `primitives.extrude` and `extrudeParityMesh` are affected; the straight (non-beveled) extrusion, shapes, lathe and `text3D` were not.
- **Fix: float vector uniforms re-uploaded every draw.** The last-value cache stored float32 values but compared them against JavaScript doubles, so most vec/mat uniforms never matched and were uploaded again on every draw. The comparison now rounds to float32 first. On the AuraOne homepage hero this removes about 270 of 630 uniform uploads per frame with pixel-identical output.
- **Less CPU work per frame.** Measured on the AuraOne homepage hero (Chrome, Apple M4 Max), main-thread time per frame drops from 4.8 to 4.2 ms steady and from 7.2 to 4.9 ms during transitions, with pixel-identical frames on all four tabs at DPR 1 and 2:
  - a material swap that adds no clipping no longer walks every node and recomputes its world matrix;
  - each node's world matrix is composed once while the renderer input is built (any transform, pivot, parent or spec write clears the memo);
  - per-program uniform metadata, material parameter names and sampler-type facts are resolved once instead of on every draw;
  - the light ranking key is built only to break exact ties, and the attachment hazard check and integer-vector uniforms no longer allocate per draw.

### three.js migration reports (`@aura3d/cli`)

- **`aura3d migrate three` guidance lands on its construct.** Guidance comments were inserted roughly 40 lines above the code they described. They now sit directly above it.
- **Folded renderer calls are reported.** `setPixelRatio`, `setSize` and `setClearColor` were commented out without a report entry; each now appears in the migration report with the Aura3D equivalent (`createAuraApp({ pixelRatio })` or `app.setPixelRatio`, parent-element sizing, `scene({ background })` or `app.setClearColor`).
- **`DirectionalLight.shadow.normalBias` is flagged.** three.js measures it in world units; Aura3D measures it in shadow-map texels. The report now names the construct and the conversion instead of copying the number.

### Removed: Meshy support (`@aura3d/cli`, `create-aura3d`)

Aura3D no longer integrates with Meshy or tells you where to get GLBs. Bring your own GLB with `assets add` (or `assets convert` for FBX, OBJ, USD and other formats), use the open-source catalog through `assets search` / `assets resolve`, or generate one with `assets generate`.

- **Commands removed:** `aura3d assets import-meshy` (it now exits with an error that names `assets add`) and `aura3d meshy ledger`. `assets resolve` drops its Meshy rung: the ladder is project asset, open-source catalog, procedural recipe, and `--allow` / `--budget` now fail with a clear message. `assets generate --provider meshy` is gone (`idol` is the only provider), and the `costCredits` / `meshy` fields left the `assets resolve --json` report.
- **Deprecated exports:** `importMeshyAsset`, `createMeshyAdmissionReport`, `inferMeshyAssetProfile` and `inspectMeshyTextureDimensions`, with the `ImportMeshyOptions`, `ImportMeshyResult` and `MeshyAdmission*` / `MeshyAssetProfile` types, stay exported from `@aura3d/cli` with their 5.6.0 signatures so existing code compiles; every function now throws "Meshy support was removed in 5.7.0". They will be deleted in the next major.
- **Skills and templates:** the `meshy-cli` agent skill is removed from `@aura3d/cli` and `create-aura3d` (and from `aura3d init` output); the other skills no longer mention Meshy. The `animation-studio` template drops `--allow-meshy --budget N` from `cast add` / `prop add` and the `meshy-generated` cast source.
- **Repository:** no live game loaded a Meshy file (the games were rebuilt with Idol and procedural models), so the 72 Meshy-provenance entries left `aura.assets.json` with their GLBs and thumbnails, along with `aura-evidence/meshy`, the examples' Meshy task and rights records, the Meshy setup scripts, live-smoke workflow, secret scan and asset tools, and the `meshy-cap` game check. The PRD-04 benchmark's tinted-hero and texture-budget subjects now use Idol GLBs and a synthetic 4K-map fixture.

### Repository

- **Repository pruned to the 30 live games.** Deleted 163 legacy directories under `apps/` and `examples/` (legacy showcase apps, `wow-*` viewers and `wow-common`, labs and probes, parity/regression apps, the typed-example starters such as `hello-world-typed-asset`, studio-pro apps, the editor, `examples/*` labs and `external-*` demos) with their specs, tools, catalog cases and site previews, plus 273 root typed assets that only they or earlier retired games used; the 30 games, their example sources, `veer-wonder-world`, the new interactive examples, `apps/common`, `apps/asset-lookdev` and `examples/native-capabilities` remain.
- **New `autoplay` game check.** A live game must read `?autoplay` through `readAutoplayFlag`; one with no reader fails. The 18 games whose flag rules differ (only `"1"` counts, the flag also sets other switches, or it comes through `readQaParams`) are listed with reasons in `AUTOPLAY_INLINE_ALLOWLIST`; all 30 live games pass.
- **`check:agent-docs` works in symlinked worktrees.** The snippet compile runs the TypeScript package's `tsc` bin with the current node instead of `pnpm exec tsc`, which aborted there.
- **`lights.key.shadow` has an option-coverage probe**, so the enforced option-coverage gate passes with recipe 18.

### Khronos PBR Neutral opt-in (`@aura3d/engine`)

- **New `output.neutralCurve: "khronos"`.** An authored `toneMapping: "neutral"` output can now present through Khronos PBR Neutral, the curve three.js `NeutralToneMapping` uses (identity below the 0.76 knee), with the background pre-inverted through the same curve, as the plain look path already does. Authored outputs keep the legacy per-channel curve by default (scene white at sRGB ~191), so existing apps render unchanged.

### Stylised Gradient Sky (`@aura3d/engine`, `@aura3d/rendering`)

- **`sky.gradient` gains a stylised profile: the painted game sky as a first-class node.** Passing any of `mid` (up to 6 bands, low to high), `zenithBlend`, `groundBlend`, `horizonHeight`, `horizonSharpness`, `haze`, `dither`, or the sun's `glow` (up to 3 lobes), `discIntensity`, `discSoftness` or `discBlend` (or `style: "stylized"`) selects it: colours blend with smoothstep over sine of elevation above a movable, sharpenable horizon line, then a horizon haze veil, glow lobes and an added or painted sun disc. Sun direction comes from `elevationDeg`/`azimuthDeg`. Stylised hex colours decode with the exact sRGB curve. It is one `STYLIZED` program variant with GLSL and WGSL twins, reads the view ray from the camera, and has a CPU reference (`stylizedGradientBase`, through `evaluateSky`). The classic profile (`exponent`, `horizonGlow`) and its programs are unchanged; mixing the two throws. New public types: `AuraSkyGradientMidBand`, `AuraSkyGradientSunSpec`, `AuraSkySunGlowLobe`, `AuraSkyGradientHaze`. See `docs/api/sky-gradient.md`.
- **Real-GPU check (M4 Max, Chrome, sRGB profile, `toneMapping: "none"`):** a stylised sky with two bands, ground, haze, glow and a painted disc renders within 0.25 to 0.33 code values mean (max 1.8) of the CPU reference on WebGL2 and WebGPU.
- **Three games draw their sky with it** instead of a hand-written custom dome: Splat Rush (original look), Splat Turf and Drift & Deliver (original look). Each matches its 5.6 program within 0.12/255 on the CPU over a direction grid (0.012/255 for the two Splat skies) (`tests/unit/sky/game-sky-migration-parity.test.ts`). On the GPU, the Splat Turf dome and node under its full post stack differ by 0.003 code values mean on both backends, and in the games themselves static sky pixels are at the run-to-run noise floor (Drift & Deliver 0.028 against 0.026, Splat Turf 0.25 against 0.24 with output dither, Splat Rush 0.17). The other twelve hand-written skies keep their domes: they draw noise clouds, star fields, aurora, planets, ridgelines or striped suns, which the preset does not have.
- **`examples/shared/runner-kit`: `gradientSkyOptions(stops)` and `sunAngles(direction)`** turn a runner-kit stop gradient and a sun vector into `sky.gradient` options.

### Directional Shadow Softness (`@aura3d/engine`, `@aura3d/rendering`, `@aura3d/cli`)

- **`shadow.softness` now sets the sun's penumbra width.** The field was declared on `AuraShadowOptions` but nothing read it. It is the reach of the receiver PCF kernel in shadow-map texels (three.js `light.shadow.radius`): unset or `1` keeps the kernel earlier releases drew (frames are byte-identical to 5.6.0 on WebGL2 and WebGPU), `0` is a hard edge, `2` and `4` are soft, and it clamps at `8`. A negative or non-finite value throws `SHADOW_SOFTNESS_INVALID`. It reaches every receiver of the sun's map, PBR materials, `material.shadow` catchers, toon, visual and custom `a3d_shadow` shaders, on WebGL2 and WebGPU, through the existing `u_shadowPcfSamples` uniform, so no shader variant is added. Custom shaders on `a3d_prd02_shadow_lookup` get `u_prd02ShadowSoftness`, which scales the Castaño and Vogel footprints. Measured on an M4 Max (1024 map, 800 x 600): 0 / 3 / 6 / 10-11 px at `softness` 0 / 1 / 2 / 4 on both backends. Apps that already set `softness` (it was ignored before) now get that width; Pips' Big Leap stops passing the `softness` its look rows set while it was ignored, so its shadows keep the look it shipped with. See `docs/api/shadow-softness.md`.
- **An explicit `shadow.filter` wins over the quality tier.** Before, only `"pcss"` was read and `"hard"` and `"pcf"` fell back to the tier's filter, so `filter: "hard"` still drew a soft edge on `medium` and up, and `filter: "pcf"` drew a hard edge on `low`. `"pcss"` draws the same kernel as `"pcf"`: no receiver runs a PCSS blocker search, and `lightSize` stays accepted and unread.
- **`aura3d migrate three` maps `light.shadow.radius` to `shadow.softness`.** A `light.shadow.radius = r` write is reported as `LightShadow.radius → shadow.softness`, with the note that three.js r180's `PCFSoftShadowMap` ignores `radius` (a fixed ±1.5-texel bilinear 3 x 3 filter), so the matching setting is `shadow.softness`.

### Transparent canvas output (`@aura3d/engine`, `@aura3d/rendering`)

- **Behaviour change: alpha-preserving output clears transparent.** With `output.alphaMode` `"premultiplied"` or `"straight"` (and the required `inputAlphaMode: "premultiplied"`) the canvas now clears to premultiplied transparent black, and the scene's `background(...)` colour is not drawn. Before, the compiler passed the background at alpha 1, so every pixel came out alpha 255 with no warning unless the app also called `app.setClearColor(c, 0)` and set `background(c, { toneMapped: false })`; neither is needed now. `app.setClearColor(c, a)` on alpha output stores a premultiplied clear on every route (including the post-free OutputPass route, which ignored it), and an opaque clear logs a one-time `OUTPUT_ALPHA_OPAQUE_CLEAR` warning.
- **Same colours with transparency on.** Alpha output moves an sRGB post chain from the fused LDR present to the OutputPass, which always ran Khronos PBR Neutral for `toneMapping: "neutral"` while the fused present runs the device's curve (the legacy per-channel curve unless the app opted into Khronos), so turning transparency on changed colour (AuraOne homepage error against production 1.3 to 4.8). That route now passes the device's `neutralToneCurve` to the OutputPass (new `OutputPassOptions.neutralCurve`, GLSL and WGSL). Display-P3, whose opaque frames already used the OutputPass, keeps Khronos.
- **Edges keep partial alpha; WebGPU alpha output renders.** The post path wrote the ambient-occlusion indirect-fraction tag (`2 + f_ind`) into colour alpha, so multisampled edges came out opaque and dark, and WebGPU refused the tagged programs (`WEBGPU_INDIRECT_FRACTION_TARGET_UNSUPPORTED`, blank frame). Under alpha output no draw selects `prd03.indirectFraction`; ambient occlusion takes its conservative fallback weight. The `A3D_QR_POST_AO: false` workaround is no longer needed.
- **Opaque output is unchanged.** Clears, tone curves, output shader sources (pinned by hash) and generated programs are identical with `alphaMode` unset or `"opaque"`.
- **Docs and tests.** `docs/api/transparent-canvas.md`; `tests/unit/rendering/transparent-canvas-output-570.test.ts`.

### Directional Shadow Box (`@aura3d/engine`, `@aura3d/rendering`)

- **`shadow.fit: { center, extent, depth }` now pins the sun's shadow map to a fixed box.** The field was declared on `AuraDirectionalShadowOptions` but nothing read it: the sun always fitted its cascades to the camera (`maxDistance = min(camera.far, 150)`), so the world size of a shadow-map texel, and with it a texel-measured `normalBias` and `softness`, changed with framing and resize (the AuraOne homepage hero's wide and compact framings got different world-space bias; the three.js original uses a fixed 16 x 12 orthographic shadow camera). A box now draws one cascade over a fixed light-space ortho box on WebGL2 and WebGPU, for every receiver of the sun's map (PBR materials, `material.shadow` catchers, custom `a3d_shadow` shaders): `extent` is the half size across the light (a number, or `[halfWidth, halfHeight]`, so three.js `left/right/top/bottom = -8/8/6/-6` is `extent: [8, 6]`), `depth` the full length along the light (unset: the box plus every caster over it). A texel is `2 * max(extent) / mapSize` world units whatever the camera does, and the light matrix does not change when the camera moves or the canvas resizes. Receivers outside the box are lit, and `cascades` is ignored with a box. Malformed values throw `SHADOW_FIT_INVALID`. `fit: "camera"` or unset keeps the camera fit unchanged. See `docs/api/shadow-softness.md`.
- **Games that set `fit` while it was ignored keep their shipped shadows.** Aura Slam, Slingshot Siege, Aura Diamond and Aura FC passed boxes (court, island, diamond and pitch) that never applied. They stop passing them, so their shadows keep the camera fit they shipped with; the boxes stay in the code as constants for a later real-GPU look pass.
- **Tests.** `tests/unit/rendering/shadow-fit.test.ts`: the box's light matrix maps its corners to the clip edges and is identical for a wide, a compact portrait and a moved camera (and so is the bridged forward `lightMatrix` and world-space `normalBias`), while the default cascades still match the camera fitter exactly. Real-GPU edge measurements were skipped for this release (owner hold).

### Canvas without MSAA on the HDR route (`@aura3d/engine`)

- **The canvas is created without MSAA when every frame goes through the HDR or post route.** The renderer always asked for `antialias: true`, but on that route the scene draws into the multisampled HDR target and the canvas only receives full-screen passes (OutputPass, the post chain's last pass), so the canvas's own 4x MSAA changed no pixel and cost GPU time (about 0.57 ms of 1.78 ms on the homepage hero, Apple M4 Max). The direct and legacy LDR routes, which draw the scene straight into the canvas, keep it.
- **Why the output is the same.** Every draw into the canvas on the HDR route is the (-1,-1), (3,-1), (-1,3) triangle, which covers every sample of every pixel; with no per-sample shading each pixel's samples get one value, and the resolve returns it. `tests/unit/engine/canvas-msaa-route.test.ts` records a frame on each route and checks that the HDR route's only canvas draws are that triangle while the direct route draws the scene into the canvas. Frozen-frame and GPU-timer checks on a real GPU were skipped for this release (owner hold).
- **Route switches.** A context's attributes are fixed for the life of its canvas. The first WebGL2 mount decides and is recorded; a later mount on the same canvas that would take the direct path on a context created without MSAA stays on the HDR target (which multisamples) and says so in `diagnostics().renderPath.reason`. `?canvasmsaa=on` or `globalThis.__A3D_CANVAS_MSAA__ = "on"` restores the multisampled canvas for A/B runs. WebGPU has no canvas MSAA and is unchanged.

## 5.6.0 (2026-11-19)

A minor release: new `@aura3d/cli` asset generation, conversion and motion-import commands, a humanoid motion module in `@aura3d/animation`, and sculpt and material fixes in `@aura3d/engine`. Published to npm and live on the site; all 30 showcase games support `?autoplay=1`.

### Brushed-Metal Maps, Sculpt Hair Masses & Humanoid Motion Import (`@aura3d/engine`, `@aura3d/rendering`, `@aura3d/animation`)

- **Fix: `brushed-metal-anisotropy` bound to `normal` or `roughnessMap`.** This field encodes brush direction, not normals. Decoded as a normal map it gave a near-tangent normal on every texel, and its roughness channel was a flat constant. The compiler now converts it to a seamless groove normal map (tilt capped near 19°) and a streak roughness map centred on the old mean value, so average roughness is unchanged (`proceduralBrushedMetalNormalMap`, `proceduralBrushedMetalRoughnessMap` in `@aura3d/rendering`). This affects `material.brushedMetal`. The maps are plain texture data and bind the same way on WebGL2 and WebGPU.
- **Procedural texture cache key includes `contrast`.** Two procedural specs that differ only in `contrast` no longer share one cached texture.
- **`@aura3d/engine/sculpt`: new `sculptHairMassMesh`, `sminCubic` and `smaxCubic`.** `sculptHairMassMesh` builds one watertight SDF hair mass from a scalp shell, a sloped hairline (optional one-sided undercut) and smooth-unioned swept clumps. `sminCubic`/`smaxCubic` are C² cubic smooth min/max. The kernel is split into modules behind the same barrel, and existing exports produce identical meshes.
- **New humanoid motion module in `@aura3d/animation`.** It converts HY-Motion (SMPL 22-joint) `motion.json` and sampled skeletal clips into canonical humanoid frames, then bakes them as glTF channels on a rigged humanoid. Role mapping is automatic and covers unnamed `bone_N` rigs. Exports include `smplMotionToClip`, `smplMotionToFrames`, `isHyMotionDict`, `SMPL_JOINTS`, `skeletalMotionToFrames`, `resampleCanonicalFrames`, `crossfadeLoop`, `detectHumanoidFacing`, `createHumanoidDriver`, `mapHumanoid`, `sampleHumanoidClip` and `bakeHumanoidFramesToGltf`.
- **Fix: `detectLimbFlips` threshold.** The default 120° threshold was compared against the full-angle cosine of a quaternion dot product, so it never fired below 240°. It now uses the half-angle cosine.
- **Fix: tuple poses in `setAnimationPose`.** Bone `position`, `rotation` and `scale` given as `[x, y, z(, w)]` tuples are now converted to object form. Before this, a tuple was copied as `{ 0, 1, 2 }`, the glTF runtime rejected the whole pose, and the actor stayed in its bind pose.
- **Fix: `"*"` material override target.** `materialOverrides` with `target: "*"` (alone or in an array) now applies to every material, matching how typed-GLB actor materials already treat it. Before this, it only matched a material literally named `*`.
- **Water WGSL sources in `@aura3d/rendering`.** `waterShaderSources` and `underwaterShaderSources` now include WGSL vertex and fragment twins of the Gerstner water and underwater programs, with portable bindings. Previously `webgpu` was `undefined`.

### Asset Generation, Conversion & Motion Import Commands (`@aura3d/cli`)

- **New `aura3d assets convert`.** Converts FBX, OBJ, DAE, USD/USDA/USDZ, PLY, STL, 3MF, VOX and BVH files to a GLB through the bounded importers in `@aura3d/assets` (`--out`, `--unit-scale`, `--up y|z`, `--embed-textures`). Every result is labelled partial parity. Each importer loss is reported as a diagnostic. External textures are dropped and listed unless `--embed-textures` is given. The output GLB is checked for a scene, meshes, positions, finite bounds, readable materials and the expected animation count. `assets add` on one of these formats now prints the matching `assets convert` command.
- **New `aura3d assets generate`.** Paid generation on fal.ai: a prompt or `--image` reference goes to `speridlabs/idol/max`, with an optional `--rig` and clips. When no image is given, a reference still comes from `openai/gpt-image-2.6` first. The result is optimised, normalised and previewed, then admitted with quality `candidate` and the fal licence (`--no-admit` skips admission). `--dry-run` prints the cost estimate without submitting. `--spec` runs a batch and `--renormalize` redoes the post-processing from the raw downloads at no fal cost.
- **New `aura3d animation generate`.** Text-to-motion through fal.ai `fal-ai/hunyuan-motion` (0.5-12 s clips). The resulting `motion.json` is retargeted onto `--onto rigged.glb` with the `animation import` engine. `--dry-run` prints the estimate.
- **fal key lookup and spend ledger.** The key is read from `FAL_KEY`, then `--key-file`, then `~/.config/aura3d/fal.env`, then `~/.config/auraone/fal.env`. It is never printed, and it is redacted from errors. Every submit is appended to `.aura3d/fal/ledger.jsonl` (`--work` changes the directory). A pending request file is written before polling, so a rerun resumes the earlier request or reuses its result instead of paying again.
- **New `aura3d animation import`.** Retargets `.bvh`, `.fbx`, `.glb`/`.gltf` clips or HY-Motion `motion.json` onto a rigged humanoid GLB and writes real glTF animation clips (`--root-motion in-place|keep|strip`, `--window`, `--loop`, `--map`, facing options). Before writing, it checks each clip for limb flips, retarget error and frozen T-pose output. It then runs `assets validate --skin --clips` on the result. `--strict` fails on any skin error that is not allow-listed.
- **New `aura3d assets normalize`, `assets preview` and `assets slim`.** `normalize` turns a GLB to face +Z, scales it to a height, length, width or max-dimension target, grounds it at y = 0, and records `aura3d.orientation`. `preview` writes a CPU base-colour preview PNG (front, side, back and three-quarter views; bind pose, flat lambert). It is not a render and is not GPU evidence. `slim` re-encodes PNG normal maps in a GLB as JPEG q92 and never writes a result that is not smaller than the input.
- **`assets thumbnail` writes PNG thumbnails, and `assets add` runs it.** glTF/GLB models get a CPU base-colour preview. PNG, JPEG and WebP textures get a downscale. The manifest `thumbnailUrl` points at the new `<id>.thumb.png`. Other assets keep their placeholder card. A thumbnail failure never fails `assets add`. In the library API the PNG path is `createAssetThumbnailsAsync`; the 5.5 synchronous `createAssetThumbnails` (placeholder cards) is kept and deprecated, so 5.5 callers are not broken.
- **Monorepo-only commands say so.** `assets bake-impostor`, `assets lookdev`, `assets optimize <id…>`, `look judge --judge prism`, `perf gate` without `--gate`, and the `pin-emissive-defaults` and `animation-3.1` codemods need files that the npm package does not ship. Outside a repository checkout they exit 2 with one message that names the missing file and the alternative, if there is one. Help marks them `(monorepo)`. The placeholder `assets budget` command is removed.
- **Package-manager detection.** `animation plan|preview|render|package|review|verify|scene` and `look capture --runner local` run the project's own scripts and binaries through the package manager its nearest lockfile names (`pnpm-lock.yaml`, `yarn.lock`, `bun.lock`/`bun.lockb`, `package-lock.json`, `npm-shrinkwrap.json`). Without a lockfile they use `npm_config_user_agent` or `npm_execpath`, falling back to npm. `animation <verb>` now fails with exit 1 and names the missing script when the project's `package.json` does not define it.
- **Help, version and exit codes.** `aura3d help [command] [--json]` and `aura3d <command> --help` print usage without running the command. `aura3d --version` prints the CLI version. An unknown command exits 2 with suggestions. Usage errors exit 2 and run failures exit 1. `docs/api/cli-reference.md` is now generated from `aura3d help --json` by `tools/docs/gen-cli-reference.mjs` (`--check` reports a stale file).
- **Other fixes.** `assets validate --skin` no longer reports a uniformly scaled rig as stretched by its scale factor. `vfx validate-atlas` accepts absolute paths. Texture sanity checks resolve `sharp` from the project or the CLI install, not only from `tools/asset-optimize`. `@aura3d/cli` now depends on `@aura3d/animation`, `@gltf-transform/*` 4.5.1, `meshoptimizer` 1.2.0 and `sharp` 0.33.5.

### Fixed (real-GPU QA pass, `@aura3d/rendering`, `@aura3d/engine`)

- **Lit meshes no longer vanish while a transient light's programs compile.** Adding or removing a short-lived point light (a VFX flash) changes the light bucket in every lit program key. Before this fix, every draw whose new variant was still compiling (async parallel compile, or past the per-frame sync bound) was skipped. That caused the Duneglide turbo "empty world", the Diamond one-frame black outfield and the Hoops flash. Now the draw uses the material's last ready program that differs only in light counts, and only when that program was built for at least as many direct lights as are packed (a smaller bound is rejected by WebGPU, `WEBGPU_PBR_LIGHT_LAYOUT_MISMATCH`), until the new one is ready. A light leaving keeps drawing; a light arriving waits for its variant unless a larger warmed variant exists. Both WebGL2 and WebGPU use this path.
- **Instanced models under a static parent group render at parent × local.** Each instance's own transform used to replace the node's, which dropped the flattened parent. Wind-swayed batches, such as the Iron Crown bonsai and standards, drew at the world origin.
- **Wind-only instance batches accept `setInstances`.** Before this fix, tree clearance threw `INSTANCE_SCATTER_RUNTIME_UNSUPPORTED` on every frame.
- **`handle.part()` (and `handle.animation`) works on models read during the first mount.** These members were built before the app was configured, so `part()` resolved against no actors and returned `undefined` for every part.
- **Sky `captureEnvironment: false` is honoured.** The flag now reaches `SkyCaptureAdapter`. A failed sky capture logs one warning instead of throwing out of the frame.
- **`opacity < 1` on `model(..., { material })` or `materialOverrides` draws see-through.** The matched glTF materials now load with alpha blending and no depth write, and the opacity scales the base-colour alpha. Before, the spec `opacity` was dropped and override opacity kept the opaque state. Runtime `setMaterialOverrides` cannot change blend state; set opacity on the node.
- **`texture.data(...)` updates upload the caller's pixels.** The handle kept a private copy of the array at creation, so painting into the original array and setting `needsUpdate` re-uploaded the stale copy (Splat Turf's paint never showed). The array is now kept by reference, like a three.js `DataTexture`, on WebGL2 and WebGPU.

### Showcase

- **30 live games, eight unused showcase apps removed.** `aura-clash-showcase`, `showcase-aurora-lander`, `showcase-bank-shot`, `showcase-bean-brawl-race`, `showcase-blockfall-reactor`, `showcase-kart-havoc`, `showcase-turbo-ball` and `showcase-vault-breakers` (none was in the live catalog) and their assets were deleted. The 30 live games use fal Idol models with fal HY-Motion clips, support `?autoplay=1` (the computer plays, shows results and loops), and have retaken real-GPU screenshots in `evidence/<game>/screens/final`.

## 5.5.6 (2026-11-14)

### Sculpting Subpath, Follow-Camera Clearance & Procedural Normal-Map Fix (`@aura3d/engine`, `@aura3d/rendering`)

- **New public subpath `@aura3d/engine/sculpt`.** The procedural sculpting kernel behind the 30-game showcase is now part of the engine: SDF sculpting (`sculptOrganicSdfMesh`, `sdfTaperedCapsule`, `sminPoly`), stylized heads, anatomical and humanoid limbs, one-piece SDF limb chains with mitten hands (`sculptSdfLimbChainMesh`, `sculptPaintedLimbChain`), curved hair locks, draped garments, streamlined hulls, lathe/sweep/loft/extrude/bevel builders, Taubin and subdivision fairing, cavity AO baking, and multi-material assembly for `geometry.define` / `geometry.multiMaterial` (68 exports). Bake meshes once at load.
- **New root export `computeCameraClearance` in `@aura3d/engine`.** Pure, allocation-free follow-camera clearance against circle and yawed box obstacles with optional height ranges: pulls the camera in along the line of sight, or rises over a roof when there is no room (`mode: "clear" | "pull-in" | "rise"`, `minDistance`, `padding`, `backoff`, `allowVerticalRise`, `maxFraction`, reusable `out`).
- **Fix: procedural roughness fields bound as normal maps.** Presets that put a greyscale procedural field in the `normal` slot (`material.blackRubber`, `material.sneakerRubber`, `material.frostedGlass`) uploaded it raw, so about half its texels decoded to normals lying flat in the surface and tires shimmered with speckle. The compiler now converts such fields to seamless height-derived normal maps (tilt capped near 27°) on both WebGL2 and WebGPU. `frostedGlass` surfaces look flatter with small scratch grooves.
- **Showcase.** Character and vehicle sweep across the 30 showcase games (smoother crowd/NPC bodies, one-piece limbs, Iron Crown hair, Diamond back numbers, Wind Wanders camera), live on the site since 2026-11-14.

## 5.5.5 (2026-11-13)

### Live Feel-Tuning Overlay, Deterministic Offline Audio & Telemetry QA Kit, and Mobile Audio Unlock (`@aura3d/engine`, `@aura3d/audio`)

- **Live dev feel-tuning overlay in `@aura3d/engine/devtools`.** `createAuraTuneOverlay` mounts a zero-dependency live slider and enum tuning panel with step-precision snapping, self-invalidating `localStorage` overrides (`{ value, was }` discarded automatically whenever the authored baseline changes), `diffBlock()` + clipboard `save()` export, `Backquote` capture toggle, `?tune` auto-open, headless hint suppression, and panel keyboard isolation.
- **Deterministic clock-synced offline audio QA in `@aura3d/engine`.** `createQaOfflineAudio` wraps `OfflineAudioContext` behind `GameAudioContextLike`, locking `currentTime` to the fixed-step simulation clock and routing `AudioParam.value` assignments through `setValueAtTime(v, clock())`; `analyzeQaAudioSamples` computes pure PCM peak/RMS dBFS, clipped sample count, 100 ms `-60 dBFS` silence window ratio, and 10 ms `-40 dBFS` sound-onset count.
- **QA step/frame telemetry, non-finite state walker, stuck detector & virtual gamepads in `@aura3d/engine`.** Adds `findNonFinitePaths`, `hashQaPixels` (`QaPixelDigest`), `createQaRunMonitor`, `installQaTelemetryHooks` (plus runtime telemetry attachment on `installQaHooks`), and `installVirtualGamepads` (4-slot W3C `"standard"` `navigator.getGamepads()` harness with lazy connection, `gamepadconnected`/`gamepaddisconnected` events, and `Pad1A`/`Pad2Left`/`Pad1TurnR` replay tokens).
- **Mobile iOS/Android touch audio-unlock coverage in `@aura3d/audio`.** `SynthCueBank` (`createGameAudio`) widens default gesture unlock listeners to `["pointerdown", "pointerup", "keydown", "touchstart", "touchend", "click"]` so mobile Safari and Chrome user-activation transitions resume Web Audio reliably on release as well as press.

## 5.5.4 (2026-11-12)

### WebGPU Safety Net, Display-P3 v2 Negotiation & 100% Native Procedural 30-Game Showcase (`@aura3d/debug`, `@aura3d/engine`)

- **WebGPU post-present swapchain guard in `@aura3d/debug`.** `createBlackFrameWatch` (`installSafetyNet` / `installBlackFrameGuard`) clears its 48×32 scratch 2D probe context before `drawImage` and returns `undefined` when every sampled texel has `alpha === 0`, preventing post-present WebGPU swapchain reads (`[0, 0, 0, 0]`) from being misclassified as rendered black frames (`[0, 0, 0, 255]`) and triggering false `?aa=0&post=0&tm=aces...` downgrade reloads.
- **Display-P3 v2 tone-mapping negotiation in `@aura3d/engine`.** `compilePostprocess` omits the legacy default `options.toneMapping.outputColorSpace = "srgb"` when `pipeline.outputColorSpace === "display-p3"` on the `v2` post chain (with `postBridge` exposure inspection reading back the pipeline's `outputColorSpace`), so WebGPU `toneMappingDefaults` negotiates Display-P3 or falls back cleanly to sRGB without throwing `WEBGPU_OUTPUT_COLOR_SPACE_UNSUPPORTED`.
- **100% native `@aura3d/engine` procedural 30-game showcase & crisp atmosphere pass.** All 30 showcase games now build every character, vehicle, prop, landmark, and pickup procedurally in TypeScript on `@aura3d/engine` (`geometry.define`, `geometry.multiMaterial`, `group`, `material.*`) with zero Meshy or external `.glb` game assets. Includes Display-P3 lab-flag gating in *Aura Slam 3D*, `"ZYX"` wheel Euler invariance in *Saltwind Highway*, stateless desert surfer rig in *Duneglide*, rigid pitched/rolled jump frame and sculpted lunar superbike in *Craterline GP*, enclosed glazed coastal railcar and rear-chase track-ahead camera in *Lamplight Line*, default-hidden glide cape in *Pip's Big Leap*, connected pelvis/leg/ankle rig in *Beat Hopper*, gameplay DoF removal in *Polarity Orbs*, and crisp linear distance fog (`affectsBackground: false`, zero milky white wash or sun-flare haze) across all 30 routes.

## 5.5.3 (2026-11-12)

### WebGPU Parity, Dynamic QualityGovernor & iOS/Mobile Runtime (`@aura3d/rendering`, `@aura3d/engine`, `@aura3d/game`, `@aura3d/audio`, `@aura3d/animation`, `@aura3d/math`)

- **Full 30/30 native WebGPU post & shader parity.** `webgpuNativeDepthPostStages()` advertises `ssr` and `ssr:msaa` at both 1× and 4× MSAA; `WebGPUDevice` adds native WGSL full-frame Sobel `outline`, 3-pass WGSL SMAA 1× (81×1 area & 256×1 search LUTs), v2 HDR/LDR TAA, Display-P3 post-chain stages (`color-grade`, `lut`, `vignette`, `finalize`, `godRays`, `motionBlur`, `smaa`, `outline`), and optional `@binding(3)` linearized scene depth for WGSL custom post passes. `@aura3d/engine` ships paired WGSL vertex/fragment twins alongside GLSL for `material.strata`, `material.caustics`, `material.lightBeam`, `material.toon`, `material.distance`, `material.shadow`, and `effects.toon`, plus WGSL twins for `VolumetricFogPass`, `DecalPass`, and `MeshParticlePass`, and unclamped wide-gamut CSS Color 4 parsing (`display-p3`, `oklch`, `oklab`, `rec2020`, `a98-rgb`, `hwb`).
- **Zero-remount runtime `QualityGovernor`.** Default-on `RuntimeQualityGovernor` steps dynamically across 5 rungs (`ultra` → `high` → `medium` → `low` → `0.67×` scale) at a `16.67 ms` mobile target without remounting the scene, pinning mount-time MSAA `sampleCount`, pre-warming `1..N` shadow cascade shader variants, retuning `ShadowSystem` in place, and holding quality steady under iOS Low Power Mode 30 Hz VSync lock.
- **iOS Safari memory, KTX2/ASTC & TBDR bandwidth.** `WebGPUDevice` requests `texture-compression-astc`, `texture-compression-etc2`, and `texture-compression-bc`, wires live compressed capabilities into `AssetDecoders` and `compileScene`, discards resolved 4× MSAA color tile memory (`storeOp: "discard"` on WebGPU; cached `gl.invalidateFramebuffer` on WebGL2) while preserving scene depth for post passes, trims `PostResources` and `#postTargetPool` immediately on resize/dispose, downsizes AO/v2 scratch float targets, and skips unused full-resolution `LegacyPost` bloom allocations.
- **Compiler pooling, auto-batching, shadow culling & rapid-turn stability.** `compiler/primitives` pools custom geometry and physical materials, `compileScene` coalesces static rigid multi-mesh props, `ShadowSystem` culls off-cascade and sub-texel shadow casters with tight `DirectionalCascadeFitter` bounds, `Renderer.warmGeneratedProgramsSync` precompiles synchronously on camera turns, `CullingBatching` and `InstanceFrustumCull` handle WebGPU `[0, 1]` Reversed-Z depth planes, `createAuraAppCore` defers WebGPU swapchain handoff across `setScene()`, `Skeleton` preallocates skinning matrices, and PBR/bloom/exposure shaders scrub `rgba16float` `NaN`/`Inf` spikes and grazing-floor SSR depth derivatives.
- **Mobile touch, iOS audio recovery, HUD & OffscreenCanvas worker.** `createGameCore` auto-enables responsive portrait/landscape `TouchControls` on coarse-pointer devices with `Touch.identifier` multi-touch and zero-reflow `ResizeObserver` bounds, `AudioContextManager` and `GameAudio` defer unlock until `"running"` and recover automatically after iOS `"interrupted"` state transitions, `HudKit` switches damage callouts to GPU-composited `translate3d` and stops idle `rAF` ticks, and the worker transport coalesces rapid patches with Vite ES module worker bundling.

## 5.5.2 (2026-11-11)

### Atmosphere, Looks & Native WebGPU SSR (`@aura3d/rendering`, `@aura3d/engine`)

- **Look preset fog range preserved.** `looks.preset` now carries each preset's declared `near` and `far` range onto `look fog` when `overrides.fog.near`/`far` are omitted (including `fogDensityScale` overrides), resolving to linear range haze instead of falling back to `density = 24 / far` uncapped `exp2` fog.
- **Sky background fog gated to vertical height fog by default.** `resolvePrd07FogSpec` and the managed `prd07.fog` frame contributor now keep `affectsBackground = false` for isotropic `linear`, `exp`, `exp2`, and `absorption` fogs unless `affectsBackground: true` is explicitly authored, preventing distance fog at `camera.far` from washing out sky domes.
- **Native WebGPU SSR quality and option forwarding.** `compiler/postprocess` forwards authored `maxDistance`, `roughness`, `thickness`, and `steps` to the native WebGPU `ssr` pass, and `ssr.wgsl` adds silhouette-safe depth derivatives, interleaved gradient sub-step jitter, 6-step binary crossing refinement, sky-far rejection, and grazing/HDR highlight compression.
- **WebGPU hot-path pooling.** Pooled WebGPU light textures/views, hashed structural memos, and cached depth-variant registration reduce per-frame CPU and GC overhead across procedural multi-material showcase scenes.

## 5.5.1 (2026-11-09)

The last release of this program: the engine work that put the final two showcase games on WebGPU, worker frame rates, a walking fix for The Bellkeeper's Walk, and a site build fix. All of it was live on the showcase site before this npm release (AGENTS.md "Shipping rules" 2). WebGL2 output is unchanged.

### WebGPU draw path (P1-P3)

- **Per-frame uniform arena for batched draws (P1).** Batched draws inside a frame no longer take a pooled uniform buffer and a `writeBuffer` each. Their uniform blocks are staged in a CPU mirror of a few large uniform buffers at `minUniformBufferOffsetAlignment` offsets, bound as `{ buffer, offset, size }`, and uploaded at batch submission with one `writeBuffer` per coalesced dirty run (runs closer than 1 KB merge). Offsets restart every frame, so an unchanged draw uploads nothing and reuses its bind group. Generated-PBR slot images record the byte range a patch wrote, so unchanged regions compare and copy only that range instead of the 8 KB block. A failed upload stops the arena until reset (draws fall back to pooled buffers); draws outside a frame or batch, and non-batchable draws, keep pooled buffers. Render-target owner lookups remember misses until the target set changes.
- **One pass over a draw's uniforms.** `WebGPUDevice.draw` walked every uniform three times per draw (structured-value check, attachment-feedback textures, batch access list); it now walks them once and hands the texture bindings to both checks. Same checks, same errors.
- **Material bind groups remembered per arena range.** A batched draw's material group is compared with the group its arena range bound last frame (layout, bindings, resource objects, buffer offset and size) before the keyed cache lookup; any difference falls through to the keyed cache.
- **Native depth-of-field passes share the frame's batch encoder (P3).** DoF passes record into the open batch encoder instead of one encoder and queue submission each; each DoF pass keeps one uniform buffer per label and size, the sampler and bind group come from the caches, depth-only views are created once per depth texture, and the DoF pipeline key is looked up per fragment source instead of serialising the shader each pass. Stage markers and submission flags keep their failure semantics.
- **Lamplight Line quad sprites (WebGPU path only)** skip an `updateAttribute` whose array and offset equal the last ones for that name. The WebGL2 point path is unchanged.
- Draw merging (P2) turned out not to be needed for these scenes: Pip's Big Leap issues the same 1,138 native draws per frame on WebGPU and WebGL2, and WebGL2's multi-draw path is not active there.
- WebGPU is now the default in Pip's Big Leap and Lamplight Line, so all 30 showcase games default to WebGPU (WebGL2 fallback kept, `?backend=webgl2` opts out). Real-GPU check 2026-11-09: same frame and 0 errors in every run; fps ratio 1.01x (Pip's, 1 load-clean pair) and median 0.97x (Lamplight, 3 load-clean pairs). The full 10-pair sample was not reachable under the machine's load, and the owner approved the switch on these results. Table in `docs/upgrade-5.0.0/README.md`.

### Worker rendering (P4)

- **Worker fps is real.** The worker stamps each presented frame with its own `performance.now()` (`AuraWorkerFrameResult.presentedAt`, optional) and `workerRootApp` feeds it to the same 1 s frame-rate meter the main-thread loop uses, so a worker app's `diagnostics().fps` is no longer 0. Capture-only frames do not count; results without the stamp fall back to the host clock. Worker rendering stays opt-in (`?worker=1`); per-game worker vs main-thread fps is recorded in `docs/upgrade-5.0.0/README.md` when measured.

### Showcase and site

- **The Bellkeeper's Walk: the walker walks.** The game renders with `app.step(0)` on its own clock, so the engine mixer never advanced and the walk clip stayed frozen at weight 0 while the walker slid. The clips now run through `createAnimationController`, advanced on the game clock at ground speed over the clip's stride speed (1.336 m of travel advances the Walk clip 0.576 s against 0.577 s expected), with a 0.15 s crossfade only when the gait changes. The movement path is unchanged (the 1e-9 reference-trajectory test still passes). The kite string, which read as a stray white line from the walker's hand to the cottage chimney, is removed; the kite stays.
- **Alias routes keep their fonts.** Catalog alias routes (for example `/apps/serpentine-sky-run/` for `showcase-serpentine-sky-run-port`) now get a copy of the source route's local directories (fonts) next to their `index.html`; Cloudflare Pages did not reliably apply the alias rewrite rules for them, which left Serpentine Sky Run and Shadowstep Gauntlet without their fonts. Shared Aura assets keep one copy behind their rewrite.

### Agent-authoring comparison (C1)

- Run on the published 5.5.1 packages (2026-11-09/10, 72 runs: 8 tasks x 3 runs x Aura3D, three.js 0.185.1 and three.js + bridge, one model). The Aura3D apps were 17% shorter than the three.js ones (median 270 vs 326 lines; shorter on 6 of 8 tasks), passed the same functional checks (88% of runs pass every task check, 100% every follow-up check, in both), and won 13 of 24 blind visual pairs. The bridge did not meet its decision rule, so native Aura3D stays the default. Numbers and method: `evidence/vs-threejs/RESULTS-agent-authoring-c1-5.5.1.md`, `tests/reports/benchmark-c1/REPORT.md`. No engine change.

### Site and docs after the npm release (site-only, no new version)

- **Shadowstep Gauntlet enemies show colour.** The Meshy caster and scout base-colour textures were grey-beige, so tints could only paint them flat. Their texture atlases are repainted per body region (purple robe, orange jacket, skin, dark legs) with the original texture detail kept; geometry, rig and clips are unchanged. Live 2026-11-10.
- **Craterline GP colours restored** (exposure, environment light, grade and per-rider suit tints).
- **Agent docs back to 5.5.1.** An `llms.txt` and skills change (start from `aura3d examples`, a done rule, an exact-signatures block) went to the site on 2026-11-10 and was reverted the same day: its A/B (`tests/reports/benchmark-c1/EFFICIENCY.md`) gave worse-looking scenes on two of three tasks. The CLI half of that experiment was never published.

## 5.5.0 (2026-11-09)

A minor release and the last of this program. It also carries the work prepared as 5.4.0, which was not published on its own: WebGPU is the default in 28 of 30 showcase games, worker rendering is opt-in in all 30, the plain look matches authored colours, and the three.js asset bridge carries clips, simple custom shaders and node edits.

### WebGPU performance round 3

- WebGPU per-draw CPU cost cut again (WebGL2 unchanged; same bytes, same errors): generated-PBR material bytes and fast portable uniform blocks are kept per draw slot and reused or partly rewritten when only directly copied uniforms (matrices, light rows, ...) changed, pooled uniform buffers upload only the changed range, render-state resolution and vertex-layout validation are remembered for equal inputs, and several per-draw allocations and scans are gone. Pip's Big Leap: WebGPU device draw path 22.5 -> about 10 ms per frame.
- WebGPU is now the default backend (`backend: "auto"`, WebGL2 fallback kept, `?backend=webgl2` opts out) in seven more games that render the same frame and run at >= 0.92x WebGL2 (load-gated paired medians, headless M4 Max): Thermal Drift 1.06, Roadster Rush 0.98, Aura Links 3D 0.97, Number Surge 0.94, Craterline GP 0.94, Gridlock Courier 0.93, Shadowstep Gauntlet 0.93. A fresh self-review sweep of the final build kept all seven (0.92 to 1.06). Thermal Drift requests async frames whenever WebGPU is active, now by default. Teleoperator (0.91), Pip's Big Leap (0.87) and Lamplight Line (0.75) stay on WebGL2. Numbers and method: `docs/upgrade-5.0.0/README.md`, "WebGPU perf round 3". Not performance claims.

### WebGPU performance round 4

- WebGPU probe capture no longer stalls frames: on async frames a reflection probe's faces are rendered and their readbacks started, and the probe is published once they complete (`ReflectionProbeSystem.updateDeferred`; WebGL2 and synchronous capture unchanged). Lamplight Line's WebGPU start no longer freezes for seconds and its WebGPU/WebGL2 ratio is stable (0.89, pairs 0.75 to 0.97, was 0.25 to 0.96).
- Fewer WebGPU command buffers and objects per frame: post-chain passes share the frame's batch encoder, AO / SSR / god-ray / bloom-composite targets are pooled (0 textures created per frame, was 7 to 11), buffer uploads split a draw batch only when its draws read that buffer, and batched draws skip re-binding unchanged pipelines, buffers and bind groups (command encoders per frame: Teleoperator 65 -> 13, Lamplight Line 48 -> 17, Pip's Big Leap 39 -> 10). Thermal Drift's WebGPU frame rate rose 8%.
- WebGPU is now the default backend in Teleoperator (Grid Dispatch): 0.93x WebGL2 (n=12 load-gated pairs; fresh re-measure 0.93 (n=10, 0.91 to 0.95)), same frame; `?backend=webgl2` opts out. Pip's Big Leap (0.89, n=10) and Lamplight Line (0.89, n=11) stay on WebGL2. Numbers and method: `docs/upgrade-5.0.0/README.md`, "WebGPU perf round 4". Not performance claims.


### WebGPU performance round 2

- WebGPU per-draw and per-frame costs cut further: the PRD-02 shadow system is no longer rebuilt every frame (both backends), generated-PBR uniforms are packed in place, portable uniform writes use a typed f32 view, post-chain targets and uniform buffers are pooled, post passes keep validation error scopes only for their first uses, shadow-plan revalidation and the contact-shadow provider proof run once instead of several times, and the WebGPU device answers `drawCallCount()` without building diagnostics.
- WebGPU is now the default backend (`backend: "auto"`, WebGL2 fallback kept, `?backend=webgl2` opts out) in five more games that render the same frame and run at >= 0.9x WebGL2 (paired medians, headless M4 Max, lane run / independent review): Shape Shift Sprint 0.96 / 0.94, Duneglide 0.95 / 0.92, Beat Hopper 0.95 / 0.94, Slingshot Siege 0.93 / 0.94, Polarity Orbs 0.93 / 0.95. Number Surge measured 0.92 in the lane run but 0.90 (n=10, pairs 0.84 to 0.95) in review, the same borderline as Gridlock Courier and Roadster Rush, so it stays on WebGL2. Fps table in `docs/upgrade-5.0.0/README.md`; not a performance claim.
- Worker rendering (`?worker=1`, opt-in, main-thread fallback kept) now works in all 30 games: the other 17 (Aura Slam 3D, Iron Crown, Craterline GP, Chroma Roll, Serpentine Sky Run, Gridlock Courier, Ion Circuit, Shadowstep Gauntlet, Lamplight Line, Saltwind Highway, The Bellkeeper's Walk, Duneglide, Beat Hopper, Number Surge, Polarity Orbs, Shape Shift Sprint and Splat Turf) pass the render worker to the app. Real-GPU check 2026-11-08: each renders in the worker (transferred canvas), the title frame matches the main-thread default (mean absolute difference 0.1-5.7 of 255 over two independent runs; the high end is animated scenes) and the game starts and plays with no errors. Worker frame rate was not measured: a worker app's `diagnostics().fps` stays 0 (the host does not track worker-presented frames), so the worker's speed against the main thread is still unproven. Engine gaps closed for them: authored canvas size (`resize: false`) and asset events reach the worker, quality `"auto"` is accepted, `app.setOutput`, `app.post`, `app.atmosphere`, `app.effects` and `app.lighting` replay in the worker (persistent ones after a remount), textures in node patches and textured-material status cross the boundary, host-side `batched.mesh` / `instances.mesh` writes reach the worker copy, and the page's `__A3D_*__` renderer switches are copied into the worker realm. Default (main-thread) rendering is unchanged.

## 5.3.0 (2026-11-08)

A minor release: WebGPU renders all 25 original showcase games correctly and is the default in 15 games where it keeps up with WebGL2, the WebGPU draw path is much cheaper per draw, worker rendering and Display-P3 output are opt-in in more games, reversed depth is the default in all 30 games, and the agent-authoring baseline (N1 to N7) makes a bare or guessed scene render well. It contains everything in 5.2.1. Unless stated otherwise, measurements are single-machine (Apple M4 Max, headless Chrome, ANGLE Metal for WebGL2, Dawn for WebGPU) and are not public performance claims.

### WebGPU parity

- Native WebGPU SSAO/GTAO, screen-space reflections, depth of field (combining with AO, SSR, god rays, motion blur, pre-DoF passes and a LUT in the WebGL2 v2 order), god rays, motion blur and volumetric light; WGSL twins for the sky, environment background, light beams, particles, ribbons, fog, sprites and wind; the v2 bloom and S10 grade on WebGPU; rgba16f shadow depth; generated WebGPU PBR fixes (instance colour targets, IOR/specular defaults, alpha-to-coverage, emissive-strength bits). Unclipped point casters draw as one-pixel point lists in WebGPU depth and shadow passes (WebGL2 parity).
- All 25 original showcase games render correctly with `?backend=webgpu` (reduced-motion WebGL2 vs WebGPU capture of every game: 0 errors, static diff 0.1 to 7.2). The five new games draw on WebGPU too: every runner-kit and scenery GLSL material has a hand-ported WGSL twin (WebGL2 still draws the untouched GLSL).
- WebGPU backend fallback is announced and chosen before a WebGPU context is taken; WebGPU mounts with probe capture switch to asynchronous frames instead of failing.
- WebGPU is the default backend (`backend: "auto"`, WebGL2 stays the automatic fallback) in the 15 games where it rendered the same frame as WebGL2 and ran at >= 0.9x WebGL2's frame rate: Chroma Roll, Dot Dash 3D (Glint Courier), Cumulus Dash, Cross Hop, Aura Hoops 3D, Aura FC 3D, Iron Crown, Ion Circuit, Aura Diamond 3D, Saltwind Highway, Top Tennis (Aura Slam 3D), Bunker Zero, Serpentine Sky Run, The Bellkeeper's Walk and Splat Turf. `?backend=webgl2` opts out in any of them; Ion Circuit's exhaust and spore sprites draw as quads whenever it requests WebGPU. Default vs `?backend=webgl2` captures of each match (0 errors). Every other game stays on WebGL2 by default because WebGPU is still below 0.9x there: Slingshot Siege and Duneglide (0.90 in the first sweep, 0.89 over 5 paired runs in review), Gridlock Courier 0.89, Roadster Rush (Apex Overdrive) 0.88, Teleoperator (Grid Dispatch) 0.83, Aura Links 3D 0.81, Thermal Drift 0.79, Craterline GP 0.77, Pip's Big Leap 0.76, Lamplight Line 0.75, Shadowstep Gauntlet 0.75; of the new games, Beat Hopper (0.88 median on pairs below the 60 fps cap), Shape Shift Sprint (0.86), Polarity Orbs (0.86) and Number Surge (0.71). Ratios are paired title-screen runs (in play for the new games), headless and on a loaded machine; per-game table in `docs/upgrade-5.0.0/README.md`.
- Lab flags (`apps/showcase-port-shared/lab-flags.ts`): `?backend=webgl2` is an accepted value meaning "force WebGL2"; `labAppOptions(flags, { backend: "auto", createWorker })` takes a per-game default backend (the old `labAppOptions(flags, createWorker)` form still works); `resolveLabBackend(flags, default)` gives the requested backend for code that switches on it (point-sprite quads, async frames), so `?backend=webgl2` no longer turns those WebGPU paths on.

### WebGPU draw overhead

- Profiled with Chrome CPU profiles and a WebGPU call census (Craterline GP, Aura Hoops, Pip's Big Leap, Lamplight Line). Every WebGPU draw created, wrote, submitted and fence-retired its own uniform buffer, created a sampler and a bind group, rescanned its whole index buffer, and opened its own command encoder, render pass and queue submission; retiring the buffers cost O(N^2) in the resource-interop settlement scan. All of that is fixed in `packages/rendering`:
  - Per-draw uniform buffers come from a device pool (each draw's own submit precedes the next queue write, so a buffer is reused at once); batched draws return theirs at `endFrame` so a draw keeps its buffer from frame to frame, and an unchanged buffer skips its write.
  - One sampler per descriptor, bind group layouts cached per pipeline, bind groups cached by layout and resource identity, largest-index scans cached per index-buffer contents revision, render pipelines keyed by attachment formats rather than by the target object.
  - Draw batching (`RenderDevice.beginDrawBatch()` / `endDrawBatch()`, WebGPU only): the forward item loop and the shadow caster loop record into one command encoder, sharing a render pass while the attachments match. Any other device operation, a retirement, a texture upload the recorded draws read, another submission, `endFrame` or `dispose` submits the batch first, so queue order is unchanged. On by default for a real browser `GPUDevice` (`WebGPUDeviceOptions.nativeDrawBatching`; `globalThis.__AURA3D_WEBGPU_DRAW_BATCHING__ = false` opts out for diagnosis). WebGL2 has no batch window and is unchanged.
  - Portable uniform blocks derive their layout once and float-only blocks are written directly (`createUniformDataWriter`; invalid values still take the validating writer and report the same error); prepared shadow plans validate materials through the parameter-snapshot identity; Bloom v2 keeps its intermediate targets across frames.
  - `Renderer.renderProbeFace` shares one lean shader library across faces, so a probe capture no longer recompiles its sky, weather and particle programs (and re-creates their pipelines) for every face; Lamplight Line's async frames went from about 400 ms with 4 to 7 s stalls to about 235 ms.
- Craterline GP went from about 225 encoders, passes and queue submissions per frame to about 40 (mostly post-processing passes). Paired WebGPU/WebGL2 ratios (median of 3, title screen, headless M4 Max, loaded machine) moved from 0.28-0.88x to 0.75-1.12x; per-game table in `docs/upgrade-5.0.0/README.md`.

### Worker rendering, Display-P3 and reversed depth

- Worker rendering stays opt-in: `?worker=1` renders in a worker in 13 games: Aura Hoops 3D, Dot Dash 3D (Glint Courier), Aura Diamond 3D, Aura FC 3D, Aura Links 3D, Bunker Zero, Cumulus Dash, Cross Hop, Thermal Drift, Pip's Big Leap, Roadster Rush (Apex Overdrive), Slingshot Siege and Teleoperator (Grid Dispatch). `createGame` / `createGameApp` render in a worker when `createWorker` is given; worker apps get `app.nodes` patches, host frame callbacks, step/advance and host-side picking; worker patches replay dynamic geometry (`setGeometry`, `updateAttribute`) and animation poses, live canvas textures cross the worker boundary, patches have backpressure (one in flight, the rest coalesce) and wait for queued scene replacements; the render worker records the authored post context and loads the lane registrations. Node methods whose effect cannot be replayed in a worker throw a typed `AuraWorkerError`.
- Display-P3 output stays opt-in (`?gamut=p3` in the games that read the lab flag): P3 output admits the colour grade, FXAA, vignette, film grain, SMAA and a user LUT; a P3-only request on a post chain without an OutputPass route falls back to sRGB (with a fallback reason naming the blocker) instead of failing to mount.
- Reversed depth is the default in all 30 showcase games (`?depth=standard` opts out; 5.2.1 had 24); the five new games' title frames match standard depth (static diff 0.0 to 0.3). Generated-program fog reads standard window depth under reversed depth.

### Agent-authoring baseline

- N1 colours: every CSS colour form (hex, `rgb()`, `hsl()`, names, ...) parses wherever colours are accepted (fog, skies, particle ramps, toon ink, custom `color3` uniforms, every material preset); invalid values throw `COLOR_INVALID` naming the value and option.
- N2 environment: bare scenes and missing environments use the structured studio room generated in code (embedded softbox probe, no fetch) instead of the uniform neutral floor; a missing `/aura-environments` preset logs `ENV_PRESET_MISSING` once and degrades to the room (studio family) or a procedural probe; a late-bound environment probe schedules a frame.
- N3 plain look: a lit scene with no authored look, output, lighting or post effect renders through the PBR Neutral output, and `environments.neutral()` next to a hemisphere or ambient light yields its diffuse fill to that light. `looks.preset("plain")` asks for it explicitly; `createAuraApp({ plainLook: false })`, `?a3d-plain-look=0` or `A3D_PLAIN_LOOK=0` opts out. Integration: a bare scene (geometry only) now gets the cold-start hero stage over the N2 room and the same plain neutral output; it renders closer to the authored colours but darker than the 5.2 ACES cold-start frame.
- N4 framing and shadows: `camera.auto({ subject, angle, fill })`, `camera.framePose` and `measureFrameFill`; `lights.key` casts a shadow by default with an acne-free bias and primitives receive shadows by default; the custom-scene and procedural-scene templates and the cheat sheet use `camera.auto`. Ten games compared against the live site were unchanged.
- N5 starters: five new `create-aura3d` templates, `starter-product`, `starter-outdoor`, `starter-interior`, `starter-game` and `starter-presentation`, each built with Vite, passing `checkDeploy` and captured on a real GPU.
- N6 agent tools: `aura3d info` (installed API surface, `--name` members and suggestions), `aura3d examples` (offline search over recipes and templates), `aura3d validate` (lint, colour grammar, unknown names, framing, lighting, nothing-to-reflect) and `aura3d render` (screenshot plus luma, saturation and subject fill).
- N7 guessed names: `handle.setColor`, `setIntensity`, `setOpacity` and `setEmissive` (unsupported kinds throw `HANDLE_METHOD_UNSUPPORTED`), `material.standard` (= `material.pbr`), and tone-mapping spellings (`"aces-filmic"`, `ACESFilmicToneMapping`, `AgX`, ...) mapping to the operator; unknown names throw `TONE_MAPPING_UNKNOWN`. `"filmic"` and `"uncharted2"` throw because they are postprocess-only curves. Games pass canonical names and are unaffected: Pip's Big Leap, Aura Diamond, Teleoperator, Bunker Zero, Aura Links and Aura Hoops were paired against the live site and the pre-lane build after integration with no change attributable to it (`evidence/guessed-names-n7/integration/`).
- Top-level await: a module-level `await app.ready()` deadlocks a default Vite production build (the lazily loaded engine chunks import the entry chunk back, so the page stays black). `aura3d validate` and `aura3d verify` now report `LINT_TOP_LEVEL_AWAIT_READY` as an error and also catch `readyStrict()`, `readiness()`, `precompile()`, `game.ready()`, `warmPrograms(app)` and those calls inside chained or `Promise.all` operands; a new warning `LINT_TOP_LEVEL_AWAIT_ENGINE` flags a module-level await on other engine work. The docs, `llms.txt`, skills, recipes, examples and the `production-product-viewer` template no longer use a top-level await on engine work. If `app.ready()` is still pending after 15 s of visible time with no asset activity, the engine logs one `AURA_READY_STALLED` console hint (it never rejects or delays `ready()`).

### Three.js asset bridge (prototype)

- `aura3d import-three` runs a structured three.js scene factory headless at build time, exports it through GLTFExporter, admits the GLB and emits a regenerated bridge file plus a write-once native scene with a supported / approximated / unsupported report (hidden lights and light/camera subtrees handled, `--params`, regenerate command). It is a prototype; no Aura3D package depends on three.

### Benchmark harness

- C1 fixed comparison harness (`tools/agent-eval/c1`): three arms (Aura3D, three.js, Aura3D + bridge), eight frozen tasks with follow-up edits, billed cost, tool time, real-GPU load / fps / size, functional probes and blind pairs, per-run worker threads. Only a stub-model dry run has been recorded; there are no comparison results yet and nothing here is a claim.

### Showcase games

- Five new games: Shape Shift Sprint, Number Surge, Splat Turf, Polarity Orbs and Beat Hopper, each with a How to play panel; Beat Hopper hops on Space, ArrowUp or W keydown.
- Shape Shift Sprint: a confetti trail chip whose life reached exactly zero was placed at scale 0, which wrote NaN normals and made the autopilot throw `attribute "normal" update must contain finite values` (2 of 14 runs, both backends); such chips are now retired before drawing.
- Multiple scattering on the plain look path: the direct-light broad multiple-scattering lobe was coloured by the mean Fresnel once, right for metals but about 25x too much for a 0.04 dielectric. Apps on the plain look path now colour it with Kulla-Conty (and the image-based term with Fdez-Aguera, as three.js does); every app with an authored look or output, so every game, keeps the old math.

### Known limits

- The plain-path multiple-scattering switch is chosen at mount; an app that boots on the plain path and later `setScene`s to an authored look keeps it.
- Dot Dash 3D re-captures its `update: "once"` reflection probe (all six faces plus a CPU prefilter) on every WebGL2 frame, which dominates its frame time; the likely cause is that every scene change publishes a new atmosphere snapshot and the probe host disposes its probes when the snapshot identity changes. Lamplight Line does the same on both backends (on WebGPU each face is an asynchronous readback), and its first WebGPU frames can still stall for 15 s or more while Metal compiles pipelines. Thermal Drift and Pip's Big Leap are also very slow headless (2 to 5 fps) for reasons not yet profiled.
- The WebGPU/WebGL2 ratio of the fastest games (Craterline GP, Shadowstep Gauntlet, Roadster Rush) is lower on an idle machine than under load: the remaining WebGPU cost is fixed per draw (render-state resolution, uniform packing, about 25 post-processing error scopes per frame).
- WebGPU defaults, worker rendering and P3 were checked on one Apple GPU (Apple M4 Max) only; frame-rate ratios are headless and noisy, and capped (60 fps) runs overstate the WebGPU ratio.
- The bare-scene plain neutral output renders closer to the authored colours but darker than the 5.2 ACES cold-start frame.
- The three.js asset bridge is a prototype and the C1 harness has no recorded comparison yet.

## 5.2.1 (2026-11-08)

A patch release: safe fallbacks for WebGPU and Display P3 requests, reversed depth fixed across the WebGL2 depth consumers and turned on by default in 24 showcase games, and smaller type declarations for the embedded softbox. No public API is added or removed.

### Fixes and behaviour changes

- WebGPU: `?backend=webgpu` (and a WebGPU renderer request) now decides on the fallback before a WebGPU context is taken, so a canvas that falls back to WebGL2 is never left holding a WebGPU context; the fallback is logged once as a `BACKEND_FALLBACK` console warning.
- WebGPU: portable array uniforms accept a whole-element prefix: a partly filled array (for example `u_instanceMatrices` with fewer instances than declared) is zero-filled like the WebGL upload instead of failing the draw with `WEBGPU_PORTABLE_UNIFORM_VALUE_INVALID`.
- Display P3: a P3-only output request on a post chain without an output pass route now falls back to sRGB instead of failing to mount.
- Reversed depth (WebGL2): contact shadows decode reversed depth in either clip range (they used to refuse to mount); the sky far-plane triangle and the sky / environment background follow the depth convention; fog, soft particles, ribbons, beams, the low-res composite and the water depth copy linearize reversed depth; SSAO, SSR and depth of field decode the frame's depth convention; shadow cascade fitting works from a reversed camera matrix (car and pole shadows no longer vanish); `material.custom` world position decodes reversed depth; generated-program default fog reads the right depth. Logarithmic depth is unchanged: still off by default and still refused by contact shadows.
- `SOFTBOX_SPECULAR_GZIP_BASE64` is typed as `string`, so the published declarations no longer inline the embedded blob.

### Showcase games

- Reversed depth is on by default in 24 showcase games (the 22 that passed a real-GPU check, plus Gridlock Courier and Cumulus Dash, which were checked for this release). It is a depth-precision change with no intended visible change; `?depth=standard` restores standard depth and `?depth=reversed|logarithmic` still overrides. Logarithmic depth stays off.
- Gridlock Courier and Cumulus Dash check (local headless Chrome, ANGLE Metal): reversed depth active (zero-to-one clip control, depth cleared to 0, `GEQUAL`), no errors, same diagnostic codes as 5.2.0. The Gridlock Courier frame is pixel-identical to standard depth and to the live 5.2.0 site; in Cumulus Dash the reversed-versus-standard difference is smaller than the run-to-run difference of standard depth alone (the scene is animated).
- The portable shader-graph pilots (Last Train cloud sea, Silt and Signal water) are on by default; `?portable=0` restores the original GLSL materials.

### Known limits

- The games' default depth mode was checked on one Apple GPU (ANGLE Metal) only.

## 5.2.0 (2026-11-07)

A minor release: the 5.1.x lanes that were held back from 5.1.0 (typed point and instance streams, picking, React embedding, guessable-API aliases, a cold-start look, studio materials, physics setup errors, contact-shadow participants and template fixes). Everything is additive; nothing in the 5.1.0 public API is removed or narrowed.

### Added

- Typed mutable buffers: `points.stream({ capacity, colors })` with `pointStreamOf(handle).write(positions, { colors })` (in-place dirty-range upload, packed u8 colours), typed static `points()` input (`Float32Array` positions, packed RGBA8 colours) and dense matrices on `instances.model`. On one M4 Max machine under load, 100K streamed points at 20 Hz render at 60 fps on the typed path versus 11.6 fps on the old path; this is a single-machine measurement, not a public benchmark claim. See `docs/agents/streaming-buffers.md`.
- Picking for points and instances: `PointCloudIndex`, `InstanceIndex`, `createSpatialPicker` and `bindSpatialPicking` (hover and click), `worldToCss` / `cssToNdc`, a DOM label overlay (`planLabelOverlay`, `createLabelOverlay`) and measurement / `AnnotationRecord` helpers. Picking is CPU-side (grid indices); a GPU id-buffer path is later work.
- React embedding: `AuraCanvas` gains an imperative handle (`handleRef` / `AuraCanvasWithRef`: `update`, `writeInstances`, `onFrame`, `input`, `nodes`), `canvasRef`, `onAppChange`, a scene-builder prop, `useAuraNodeUpdate` and `routeState` / `allowUrlFlags` / `tabIndex`. `createAuraApp` gains an additive `routeState` option. Embedded apps no longer leave page globals on the host page: compile evidence is per app (`app.compileEvidence()`), and page globals are cleared when the last publishing app is disposed.
- Guessable-API aliases for common three.js spellings: light `castShadow` (same as `shadow: true`), hemisphere `color`, plane `size: [w, d]`, material `side: "double"`, builder `.rotation(x, y, z)` (same as `.rotate`). Lights now report unknown options as `OPTION_IGNORED`, and option warnings suggest the nearest valid name ("did you mean"). Table in `docs/agents/guessable-api.md`.
- Cold-start look: a plain WebGL2 scene with no authored look, light, environment, effect or scene kit gets `looks.heroStage` (studio light, key/fill/rim, fading floor) at mount; `?a3d-cold-start-look=0` or `A3D_COLD_START_LOOK=0` turns it off. New `looks.heroStage`, `looks.heroRig` and `looks.fogForExtent`. In a blind judge the gain was small and three.js was still preferred.
- Studio materials: `environments.studio({ preset: "softbox" })` (embedded probe, no fetch), `material.studioMetal` and `material.studioGlass` (wrapping `material.metal` / `material.glass`); a scene using them without an environment binds the softbox itself, and studio glass turns transmission on. In a blind judge three.js was still preferred on the materials scenes.
- Physics: a missing Rapier backend now throws a typed `PHYSICS_BACKEND_MISSING` error (with an install command), listed in `app.diagnostics().errors`, shown on the canvas and flagged by `aura3d doctor`; new physics-basics recipe.
- Templates: the `procedural-scene` starter template is back (the `create-aura3d` template union is widened), plus richer first frames for `falling-blocks-starter`, `character-viewer`, `animation-studio` and `postprocess-scene`.
- Engine API gaps: `createGame` accepts `renderer`, `output` and a main-thread `worker` request (the showcase `labAppOptions(flags, createWorker)` yields a `createAuraApp`-ready worker fragment); `AuraRendererInfo` and `AuraPrecompileResult` are exported; `app.info.memory` adds `bufferBytes` and `textureBytes`. See `docs/api/engine-api-gaps-5-1.md`.
- Physics on demand: the `aura3d()` Vite plugin from `@aura3d/assets/vite` strips Rapier at build time when no physics usage is found (a no-physics app with Rapier installed goes from 3.01 MB to 1.93 MB gzip JS, with no Rapier fetch; the plugin checks a generated list of engine entry points that create bodies and keeps Rapier when uncertain), and opt-in lazy loading with `createAuraApp(..., { physics: { load: "on-demand" } })` or `aura3d({ physics: "lazy" })`, where `app.physics` calls before the load throw `PHYSICS_NOT_READY`. The default stays eager. Templates still use `auraDecodersPlugin` (switching them to `aura3d()` is a follow-up). See `docs/concepts/physics.md`.
- `AURA3D_ONLY_ROUTE` builds one showcase route without the all-assets and `showcase-index` checks.

### Fixes and behaviour changes

- Contact shadows: skinned, morphed and custom-depth participants are now drawn into the contact-shadow mask depth, and `CONTACT_SHADOW_PARTIAL` names the participants still excluded. No clearly visible gain has been confirmed in game frames yet.
- `effects.particles`: `shape`, `shapeSize`, `coneAngleDeg`, `wind`, `stretch`, `sizeOverLife`, `alphaOverLife` and `lifetimeColorRamp` are now simulated by the CPU emitter (they were accepted and ignored). Visible change: the Slingshot Siege chapter-1 dust motes now spread through their authored box instead of clumping at one point (the Aura Hoops Manila dust motes also take their authored box; no visible difference in the recorded frames). Kept on the 5.0.2 look: the particle fountain (`prefabs.particleFountain`, `particles.fountain`, `sceneKits.particleFountain`; a user `color` still sets the plume colour), the Cross Hop diorama ambient emitters and the Hoops Manila rain curtains no longer author these fields, so they lower exactly as before. `intensity` and `shape: "mesh-surface"` stay in `AuraParticleEmitterOptions` (declarations are additive only); neither is read yet and `intensity` is marked `@deprecated`.
- Physics cost, stated honestly: once the Rapier backend is installed, every app that imports the engine downloads and initialises the Rapier chunk at startup (2.85 MB, 1.08 MB gzip), whether or not it uses physics. That is still the default; the `aura3d()` Vite plugin and the opt-in on-demand mode above avoid it.

### Game look fixes

Pip's Big Leap (all six worlds), Aura Diamond, Aura FC, Bunker Zero and Teleoperator are restored to (or near) their 4.7.18 look. Before and after frames (4.7.18, 5.0.3, this release) are in `evidence/look-521/`. Four causes:

1. Since 5.0, `app.setOutput` reaches the post chain, so authored output settings that 4.7.x ignored started to apply. Each game's output is now pinned to the look that shipped: Pip's Big Leap (`presentation.ts`, ACES at exposure 1), Aura Diamond (`applyParkLook`) and Teleoperator (`applySkyOutput`) on the 4.x default (ACES, exposure 1), and Bunker Zero at exposure 1.7 for the textured corridor concrete.
2. The WebGL2 LDR AgX tone map was a crude per-channel curve that mapped white to about 0.15. The fused LDR present now runs the coupled AgX transform (fixed in the engine).
3. The Preetham sky uniforms after the 5.0 Perez rewrite were wrong (the sky was about 20x too bright on Aura Diamond). The WebGL2 sky program gets the correct `sunE` / `betaR` / `betaM` again (fixed in the engine).
4. A texture-upgrade race could leave a re-tinted material without its textures (the Aura FC pitch). A superseded upgrade no longer overwrites the replacement's queued stage (fixed in the engine).

Still open: the Pip's Big Leap Starfall floor is still milky, Pip's Forest is slightly flatter than in 4.7.18, and the Bunker Zero floor stencil is missing.

### Known limits

- Picking is CPU only; GPU id-buffer picking is not implemented.
- Streaming and picking numbers come from one machine under load and are not public benchmark claims.
- Browser acceptance round 3 and WebGPU evidence have not been run for this release.

## 5.1.0 (2026-11-07)

A minor release: new additive authoring helpers, an agent verify loop and a colour-parser fix. Nothing in the 5.0.x public API is removed or narrowed.

### Added

- `aura3d verify`: one JSON report from typecheck, assets, lint, build, serve and a Chrome/CDP render-and-inspect pass. A seeded benchmark of 10 broken scenes ships with it; the repair results are n=1 runs and are not a general success-rate claim.
- First-screen cheat sheet: `llms.txt` now opens with eight type-checked, GPU-rendered general pattern blocks.
- `@aura3d/engine/procedural` subpath: seeded noise, `path2d`, curves, lathe, sweep, parametric surfaces, heightfield terrain and part composition, each returning a custom geometry spec.
- `camera.frame`, `camera.frameScene`, `camera.framePose` and `camera.worldBounds` auto-framing helpers.
- `effects.godRays`, `effects.volumetricBeam`, `material.strata`, `material.caustics` and `material.lightBeam` helpers.
- A4 portable shader-graph pilots for Last Train (cloud sea) and Silt and Signal (water), behind `?portable=1`, default off.
- Tools only: the E6 spatial benchmark harness (`tools/spatial-bench`, Aura3D vs three.js viewers) and a diagnosis of streamed points. Aura3D streamed points are JS-bound today (about 10 fps at 100K points); the fix is planned for 5.1.x.
- `@aura3d/mcp` phase 1 (stdio MCP server: symbols, docs search, recipes, scaffold, asset and deploy wrappers, error explanations). The package is private and not published.

### Fixes and behaviour changes

- Static scenes whose only motion is a time-reading custom shader (`uTime`) or `world.water` now keep drawing; before, they drew one frame and looked frozen.
- Colours: every CSS colour form (`#rgb`, `#rrggbbaa`, `rgb()`, `hsl()`, `oklch()`, named colours) now parses. Behaviour change: an invalid colour string now throws `COLOR_INVALID` naming the option; before, it silently rendered near-black.
- Looks: an HDRI that fails to load falls back to a procedural probe and reports `LOOK_HDRI_MISSING` in `app.diagnostics().warnings`; `check-deploy` warns when a look's HDRI file is missing.

### Known limits

- Deferred to 5.1.x: look defaults, typed mutable buffers, picking, React embedding, zero-install physics, materials, contact-shadow visibility and the guessable-API pass.
- Browser acceptance round 3 and WebGPU evidence have not been run for this release.

## 5.0.3 (2026-11-07)

Template and game fixes plus a first real-GPU look at every template. The public API is unchanged (declarations identical to 5.0.2).

### Fixes

- Contact shadows: pooled primitive geometry (floors, roads, walls) no longer fails the contact-depth proof, and `prd04.tangentFrame` no longer vetoes normal-mapped participants. A visible gain is confirmed on Roadster Rush only; other games' frames look unchanged (skinned, morphed and custom-material participants are still excluded and log `CONTACT_SHADOW_PARTIAL`).
- `?backend=auto` on a scene whose post-processing needs depth textures falls back to WebGL2 before a WebGPU device is created (Cross Hop mounted with `RENDERER_MOUNT_FAILED` before).
- Templates: all 20 rendered in a real browser for the first time. Fixed scale/camera/fog defects in `architecture-interior`, `cinematic-scene`, `custom-scene`, `large-scene`, `mini-game`, `racing-starter`, `product-viewer` and `postprocess-scene`.
- Games: 20 of the 25 games show a determinate loading progress bar instead of a black canvas or plain text while they load; Slingshot Siege's projectile parking workaround is removed (the 5.0.2 engine draws hidden-created models).
- The Bellkeeper's Walk: the hero gets stride bob, lean and roll, footfall dust, grass that lies down near the hero and a wider see-through fade.
- Docs: `uTime` in custom shaders only advances while the app redraws every frame (give the node `.runtime({ id, mutable: true })` or register `app.onFrame`); 5.1 removes that precondition (uTime redraw fix).
- Acceptance harness specs for pointer coordinates and transparency reworked (not yet run through browser acceptance).

### Not fixed / unconfirmed

- The Bellkeeper's Walk "hero slides" report: the walk animation was verified correct at 30 to 240 Hz on a virtual clock and the legs were hidden by foliage; not confirmed on the reporter's display.
- `character-viewer` fails the render gate's texture heuristic although its frame is fine.
- Browser acceptance round 3, WebGPU evidence and a device-lost/restored browser run have not been run.

## 5.0.2 (2026-11-06)

Restores contact shadows, removes more ways a default path could blank a scene, and adds the render gate and the AI-authoring docs. The public API is additive only.

### Fixes

- Contact shadows are drawn again in scenes that have other contributor passes (5.0.1 degraded them with `CONTACT_SHADOW_DEGRADED`). The producer pass now runs next to the forward receiver, forward features that cannot change camera depth no longer veto the mask, and participants the mask cannot represent are left out with a one-time `CONTACT_SHADOW_PARTIAL` warning. Receivers whose depth state differs from the mask skip it outside strict mode. Strict mode still throws.
- Masked-depth contracts degrade to opaque casters outside strict mode (`DEPTH_ALPHA_MASK_DEGRADED`), and clipping with contributor-owned geometry no longer throws at mount (`SCENE_CLIPPING_CONTRIBUTOR_DEGRADED`; contributor geometry is not clipped).
- Models created hidden (`visible: false`) with a runtime id now load at mount and draw when shown (pooled skinned projectiles).
- `AssetDecoderUnavailable` carries the code `KTX2_CSP_BLOCKED` when a strict CSP blocks the Basis transcoder; `docs/assets/decoder-deployment.md` now states the real requirement. An infinite far plane throws `CAMERA_INFINITE_FAR_UNSUPPORTED`. `skinningPalette.updated` evidence reads true when skinned items render.

### Added

- `tools/release/render-gate`: loads the 25 games and 20 templates in a real browser and fails on blank or black frames, `RENDERER_MOUNT_FAILED` or error-level console output. Release helper scripts now live in `tools/release/`.
- AI-authoring docs: `docs/agents/threejs-to-aura3d.md`, eight procedural recipes with rendered frames, answer-first API signature tables, and refreshed skills.
- Shared games tooling: `no-removed-5-0-apis` game check, catalog digest refresh helper, shared lab-flag parser and loading helper, per-game upgrade guides under `docs/upgrade-5.0.0/`.

### Deferred to 5.1

- `procedural-scene` starter template: adding it widens the exported `CREATE_AURA3D_TEMPLATES` types, so it needs a minor release.

### Known limits

- Direct-transmission device-limit throws and native WebGPU depth-of-field scene incompatibilities still throw; they are classified in `tests/reports/throw-site-audit-502.md`.
- Device-lost/device-restored event delivery (C3-05) was not reproduced as an engine fault and still needs a real-browser run.
- Browser acceptance round 3 and WebGPU evidence have not been run.

## 5.0.1 (2026-11-05)

Fixes the 5.0.0 regression where none of the showcase games drew. The public API is unchanged: every package keeps the 5.0.0 exports, and 5.0.1 is 5.0.0 plus the render fixes below. Use 5.0.1 instead of 5.0.0.

### Fixes

- **Contact-shadow mount guard no longer blanks the scene.** In 5.0.0 a scene that used contact shadows together with another depth consumer threw `CONTACT_SHADOW_DEPTH_UNSUPPORTED` during mount, so the canvas stayed empty. Contact shadows now degrade to no mask and the scene draws.
- **Eleven other new 5.0.0 hard throws now degrade with a one-time `console.warn` code** instead of failing the frame. Default mode degrades; strict mode (`A3D_QR_STRICT`) still rejects with the original error. Warning codes: `CONTACT_SHADOW_DEGRADED` (reason follows), `DEPTH_ALPHA_HASH_DEGRADED` (alpha-hashed caster casts as opaque, as in 4.7.x), `DEPTH_ALPHA_COVERAGE_DEGRADED` (alpha-to-coverage caster), `TRANSMISSION_DEGRADED` and `DIFFUSE_TRANSMISSION_DEGRADED` (draws without the transmission lobe), `TEXTURE_FLIPY_DEGRADED` (an `ImageBitmap` that needs `flipY` uploads unflipped, as in 4.7.x). The atmosphere-snapshot check (`PRD07_ATMOSPHERE_SNAPSHOT_STALE`) now re-binds to the live snapshot during precompile; frames still fail closed.
- **Vertex shader no longer reads an undeclared `a_tangent`** when only the wind deform hook is active (GLSL compile error that blanked Pips Big Leap).
- **`instances.mesh` is registered by the engine public entry** (side-effect imports), so source-aliased and tree-shaken builds no longer lose it (Gridlock Courier).
- **Reduced-motion water:** `world.water` with zero waves under reduced motion threw `at least one wave is required`; the Aura Links 3D pond now keeps one wave (this also failed on 4.7.13 under reduced motion). The validation itself is unchanged.
- **Corrected asset hashes.** 39 manifest entries in three showcase route manifests no longer matched the shipped GLBs, and 5.0 verifies SHA-256 at load. The manifests now carry the hashes of the shipped files; `AssetIntegrityError` still rejects real mismatches.
- Evidence: all 25 live games draw with zero error-level console messages in a real-GPU Chrome capture of the deploy route build (`tests/reports/render-census-501.md`).

### Known limits

- Contact shadows are skipped (not applied) in any scene that has another contributor pass or a transparent queue; 4.7.13 applied them there.
- Other new 5.0.0 throws were not exercised by any of the 25 games (specialized-geometry, packed-member, instance-alpha and forward-alpha masked-depth contracts, output-alpha, temporal, native depth-of-field, splat, volume and transmission-replay checks) and were left as they are.
- Still open from 5.0.0: clipping planes together with shadows, KTX2/Basis decoding under a CSP without `unsafe-eval`, infinite far plane, the skinning diagnostic, and device-lost event delivery is unconfirmed on real hardware.
- Browser acceptance and real-GPU/WebGPU evidence are still incomplete; WebGPU and the other experimental paths keep their 5.0.0 status (source and mock-device tests only). The create-aura3d templates were not captured in the render census.

## 5.0.0 — 2026-11-03

Superseded by 5.0.1: 5.0.0 blanks the showcase games; use 5.0.1.

The native-capability release. Aura3D is a standalone browser 3D engine with its own renderer, and 5.0.0 widens what that renderer, its asset pipeline and its runtime do natively, across the 33 work packages of the [native capability roadmap](docs/prds/aura3d-native-capability-roadmap.md) and the fixed [5.0 scope list](docs/prds/aura3d-5.0-scope.md). Upgrade every `@aura3d/*` package together, then follow the [4.x to 5.0 migration guide](docs/migration/4-to-5.md). WebGL2 remains the default backend. Everything listed under "Experimental" is opt-in with a documented fallback, and browser, GPU and device evidence for it is still pending.

### Breaking changes

Full table with before/after and actions: [migration guide, section 4](docs/migration/4-to-5.md#4-breaking-changes).

- **Root `createGame` throws** `AuraGameMigrationError` (`CREATE_GAME_ROOT_UNAVAILABLE`) instead of returning a headless stub. Import it from `@aura3d/engine/game` (B1).
- **Wider public types.** `AuraApp`, `AuraRuntimeNodeHandle` and `AuraRuntimeNodeSnapshot` gained required members (readiness, pivot, text); diagnostics, asset-type, model-format and material unions widened. Hand-written mocks and exhaustive switches need updating (B2, B3).
- **Renderer options are validated.** `renderer.backend` is typed `"webgl2" | "webgpu" | "auto"` and invalid values throw; `qualityProfile: "experimental-webgpu"` now requests WebGPU (B4, B5). Strict-mount failures reject with a redacted `Error` carrying `code` (B6).
- **`@aura3d/react` (experimental):** `onReady` fires after renderer readiness, failures reach `onError` or the nearest error boundary, shared custom loaders need a `securityContext`, `Scene` renders its children (B7 to B9). Its `@aura3d/engine` peer is now `^5.0.0`.
- **Game shell loading screen.** `game.shell.setLoadingProgress()` and `track()` drive a real loading screen and validate their inputs (B10).
- **Scoped temporal history.** The module-global temporal history is gone: `setTemporalHistoryImpl` and `VelocitySurface.history` are removed and `resetTemporalHistory` needs an explicit target (B11 to B13).
- **Deprecated 4.x root values removed.** The 38 root values deprecated in 4.x with a 5.0.0 removal notice are gone from `@aura3d/engine`; each has a documented replacement or was an internal helper (B14). The nine deprecated type-only root exports stay.
- **Legacy subpaths removed.** `@aura3d/engine/{production-runtime,advanced-runtime,rendering,rendering/webgpu,rendering/production-runtime,assets/browser,workflows/production,contracts,apps}` are removed. `@aura3d/engine/renderer` now carries the production-runtime SDK (product viewer, glTF and HDR loaders, studio lighting, typed GLB actors, game render presets, performance governor). `@aura3d/engine/media-node` stays as the supported Node-only media entry (B15). `aura3d codemod renderer-imports` rewrites the renderer subpaths.

### Engine and renderer

- **Readiness, lifecycle and isolation:** typed success, failure and cancellation from `app.readiness()` / `app.readyStrict()`; renderer mount failures that leave caller canvases intact; cancellable disposal across loaders, workers and GPU resources; strict WebGPU retirement (resources complete only after their fence resolves).
- **Asset transport:** request policy, credentials and cache partitioning for model, texture, audio, scene and bitmap loads; size and pixel limits; decoder registration for native formats; app-owned cancellation linked into typed GLB actors.
- **Rendering:** native reversed and logarithmic camera depth; per-view velocity and reactive targets with exact previous depth; draw-state, transparency and color-pipeline fidelity (including a reported output color space); physical material lobes on independent shader code; independent DFG lookup and spherical-harmonic environment data; lookAt applied to models and primitives (composed with pivot); a `"normal"` input for HDR custom post passes (WebGL2).
- **Geometry, physics and runtime:** geometry correctness and scene queries, pivot-aware physics, world text and line rendering, frame-loop and game-runtime maturity, performance and memory profiling.

### Experimental (opt-in, with fallback)

WebGPU backend and native WebGPU deferred, meshlet and visibility-buffer drawing paths; worker-owned rendering; WGSL compute; wide-gamut (`display-p3`) output; photometric (IES) lights and projected spot images; clustered lights, probe grids and voxel GI; Gaussian splats and scalar volumes; clipping planes; shader graph; new importers (PLY, STL, 3MF, IES, Gaussian splat) and exporters (OBJ, STL, EXR); the staged `@aura3d/engine/v5` entry. Each one's opt-in and fallback are in [migration guide, section 6](docs/migration/4-to-5.md#6-new-opt-in-features-experimental).

### Packages

- Every published package is 5.0.0, including `@aura3d/addons` (new optional package: spatial DOM and vector output, stereo/ASCII/outline outputs, marching cubes, generators, sculpt, tube and fracture tools, `WorkerPool`) and `create-aura3d`.
- New subpaths: `@aura3d/engine/{scatter,worker,lighting,geometry-tools,shader-graph-runtime,v5/math/hull}`, `@aura3d/rendering/{lighting,volumetrics,shader-graph}`, `@aura3d/assets/{importers,exporters}`, `@aura3d/debug/helpers`; `@aura3d/engine/math` gains a CommonJS condition.
- Templates import only current entries: `character-controller` and `animation-studio` use `@aura3d/engine/renderer`; `arena-shooter` imports `createGame` from `@aura3d/engine/game`.

### Known limits

- Experimental paths have source and mock-device tests only; no real-GPU or device result is claimed.

## 4.7.18 (2026-11-06)

- **Aura Slam 3D: the default court failed to mount on 4.7.17.** The Meshy floodlight mast was missing from the site build, so the model request returned the HTML fallback and the renderer died with `Unexpected token '<'`. The mast is now registered in the asset manifest and the build ships it.

### Known limits

- Everything under 4.7.17 stands.

## 4.7.17 (2026-11-06)

Three more Meshy models (the last 1,000 credits) are wired in; 26 others generated in the same run were skipped (read wrong, do not fit the slot or the budget, or lost earlier).

- **Pip's Big Leap:** the rigged Meshy beetle sidekick (idle clip, 30,000 triangles) replaces the static beetle in the w1, w3 and w6 sidekick slot.
- **Aura Slam 3D:** a Meshy floodlight mast (26,506 triangles, three 1024 px maps) replaces the mast and lamp head in the World Tour look only; `?look=original` keeps 4.6.2.
- **Duneglide:** a Meshy adobe house (3,577 triangles, 512 px maps) for the village houses in the inked look only; `?look=original` keeps the old scene.

### Known limits

- Not blind-panel judged, as for 4.7.11 to 4.7.16. The hedgehog, the two ninjas and the Grid Dispatch passenger were generated but Meshy rigging failed for them (409 `outcome_unknown`), so they stay unused; the Apex, Saltwind, Thermal Drift, Bunker Zero, Craterline, Chroma Roll, Serpentine and Aura Hoops/Diamond models of this run were skipped (see each lane doc, "Wave 10").
- Everything under 4.7.11 to 4.7.16 stands.

## 4.7.16 (2026-11-05)

- **Aura Links 3D: the strike sound played twice per stroke.** The `hit` juice event cued `drive` and the stroke commit cued `drive` (or `putt`) in the same frame, so every impact stacked two copies of the strike (and a putt also played the driver strike), which sounded harsh and garbled after the swing. The juice cue is removed; the commit cues the right sample once. The looping coast wind bed was also cut from gain 0.25 to 0.1 so it no longer reads as white noise once the first click starts it.
- Not measured: a recording of the master output could not be captured in the headless probe, so the change rests on reading the cue wiring (the double trigger is confirmed in the code) and the owner's report.

### Known limits

- Everything under 4.7.11 to 4.7.15 stands.

## 4.7.15 (2026-11-05)

- **Aura Links 3D: the Meshy golfer's swing now reads as a golf swing.** In 4.7.14 the arms were pulled flat across a front-facing chest at the top of the backswing (shoulders turned 52 degrees against hips of 20, both arms across the sternum, hands splayed). The Meshy-only solve in `swingMath.ts` now turns the shoulders and hips together (86 and 44 degrees at the top), drives each arm with two-bone IK limited to 3-150 degrees of elbow flexion with chest-relative elbow poles, sets the forearm roll so the palms face each other, shifts weight and lifts the trail heel at the finish; the hands finish 0.16 m above the lead shoulder. `?golfer=old` is untouched (a test pins it). Checked with offline stick-figure sheets (`tests/reports/golfer-swing/`, tool `apps/showcase-aura-links-3d/scripts/golfer-swing-sheet.ts`) and a remote software-WebGL2 capture of the backswing; the Meshy hand has no finger bones, so the hands still read as open mittens.

### Known limits

- Everything under 4.7.11 to 4.7.14 stands. The game camera cuts away right after impact, so the follow-through is only briefly on screen.

## 4.7.14 (2026-11-05)

- **Aura Links 3D: a new Meshy golfer replaces the old athlete.** The old golfer looked stiff and deformed in play (hunched torso, boxy limbs). The new player is a rigged Meshy model (athletic golfer, white cap, light-blue polo, navy trousers; 16,420 triangles, three 1024 px maps, 1.66 MB, skin weights intact). The existing procedural swing now solves on a swappable skeleton profile built from the new model's bind pose (`swingMath.ts`), and `golferRetarget.ts` maps the solved rotations onto the Meshy bones; the club, hands and feet follow the same solve (forward-kinematics tests keep both hands within 5 mm of the grip in 17 sampled poses). The Meshy idle clip plays under the swing and cheer plays on holing out. `?golfer=old` or `?look=original` brings the old athlete back; the caddy and gallery fans stay the old athlete.
- Verified with a remote software-WebGL2 probe of the dev build: default and old golfer at address, power, backswing, impact, follow-through and after, and Cinder and Mare course switches with keys.

### Known limits

- The new golfer has no golf-specific clips (Meshy's library has none); the swing is procedural. Everything listed under 4.7.11 to 4.7.13 stands.

## 4.7.13 (2026-11-05)

Fixes found by the owner's testing of 4.7.12 (screenshots), each reproduced with a remote software-WebGL2 probe before fixing.

### Fixes

- **Aura Links 3D: every course switch killed the renderer.** Clicking a course button (Cinder, Maple, Cloud, Neon Bay, Mare) threw `RENDERER_MOUNT_FAILED: Buffer is not a live WebGL2 resource owned by this device` and nothing drew or answered to keys afterwards (reproduced on 4.7.9 to 4.7.12). Cause, in the engine: `world.water` kept the grid buffers of the previous scene's water (a per-device cache and a module-level GPU state keyed by node id) after `setScene` disposed them, and the next scene's water draw used the disposed buffers. A cached grid is now reused only while its buffers are live and the same size, and a GPU state whose buffers were disposed is rebuilt. Geometry vertex and index buffers also record the device that created them and are recreated when uploaded to a different device (found on the way; unit test `tests/unit/rendering/geometry-buffer-device-ownership.test.ts`).
- **Aura Links 3D: the golfer's lead arm was folded at address** (elbow 87 degrees, read as a hunch). The procedural swing pose now centres the hips over the lead side and eases the lead-hand span; elbow 112 degrees. The 28 degree spine tilt is unchanged, so the upright posture is only partly improved; the Meshy golfer generated for it has no golf swing clips and is not used.

### Known limits

- Everything listed under 4.7.11 and 4.7.12 stands: the Meshy models of waves 2 and 3 were not blind-panel judged, characters from Meshy are unrigged for game use, and distinctness, rubric, selective bloom and real-GPU items are open.
- Pre-existing and unrelated: 16 test files (47 tests) in `tests/unit/rendering` and `tests/unit/engine` fail on 4.7.12 and 4.7.13 alike; `tests/unit/rework-kit/two-hand-grip.test.ts` fails; 58 type errors in `tools/` and some `tests/` files.

## 4.7.12 (2026-11-04)

Hotfix for Slingshot Siege plus the wave-3 Meshy models (re-rolls of rows that were skipped in 4.7.11).

### Fixed

- **Slingshot Siege: the egg (projectile) was not drawn in flight.** The pooled projectile nodes (the skinned hero-gull model with a `Jump_Loop` clip) were created parked at y -120 and hidden, and were then moved and shown at launch; in every deployed 4.7.x build the node API reported them visible, scaled and on a correct arc while no model was drawn, so a shot showed the toast, the hit and the score but no flying egg. The pool is now created on screen, tiny and visible, and is re-parked on screen (not hidden at y -120) on reset and when a shot ends. Verified on software WebGL2 with a remote probe: three consecutive shots in the default look and in `?look=original` (see Known limits for what the probe did and did not cover).

### Added (wave 3, new Meshy models; each decimated to its game's budget)

- Aura Diamond 3D: re-rolled hoodoo on Canyon (two nodes in front of the mesas) and re-rolled dome truss.
- Aura Hoops 3D: re-rolled covered bleacher as two Rucker set-pieces flanking the far stand.
- Aura Links 3D: re-rolled basalt columns (Cinder Rim) and cable-car station (Cloud Terrace).
- Iron Crown: re-rolled pavilion (Monastery centre) and warehouse rows (Dock far bank).
- Saltwind Highway: arcology towers on Halo.
- Last Train: rock-only island underside (5,994 triangles).
- Rows re-rolled and skipped again (wrong subject or over budget): Apex Overdrive towers/pier, Thermal Drift crystal spire, Bunker Zero pillar, Saltwind maglev tube, turbine tower and crane.

### Known limits

- **The wave-2 (4.7.11) and wave-3 models have not been through a blind panel.** A remote capture of the 4.7.11 swaps was started; the results are recorded in the lane docs and the memory notes, not in this release. Treat the look of the new models as unverified on a real GPU (PRD D5, owner-only).
- The egg probe confirms the projectile is drawn mid-flight in every probed shot; it does not judge how good the egg looks.
- Distinctness pairs, the 12-category rubric bar, 41 `borrowed-asset` and 12 `luma-band` warnings, selective bloom activation and Bunker Zero's texture deadline are unchanged from 4.7.10; real-GPU judgement is owner-only.
- `tests/unit/rework-kit/two-hand-grip.test.ts` and 58 type errors in `tools/` and some `tests/` files predate this release.

## 4.7.11 (2026-11-03)

GameUpgrades47 wave 2: 61 new Meshy models (generated 2026-11-03 for the 3,722 credits available on one key) are wired into 15 games, each decimated to its game's triangle and texture budget (lane reports in `docs/prds/game-upgrades-47/lanes/`, "Wave 2 (2026-11-03)" sections). Of the 123 models generated, 62 were not used: they read wrong against their role, were unrigged T-poses, duplicated a live model, or did not fit the scene.

**Not panel-judged.** Unlike 4.7.10, these swaps were not captured or blind-judged before release: they were checked by thumbnails, bounds, game-checks, eslint and the unit tests of the touched games only. Every new model is behind the existing look switch where the game has one (`?look=original` keeps the old scene). Treat the look of the new models as unverified on a real GPU (PRD D5, owner-only).

### Games

| Game | New models |
|---|---|
| Iron Crown | harbour crane, fishing boat, shrine, hangar plane, two skyline blocks, two towers, temple gate, backdrop ridge |
| Pip's Big Leap | four course bases (academy, canopy, millpond, meadow), hedgehog and beetle villagers (static, unrigged) |
| Aura Hoops 3D | standing fans, mural wall, lifeguard tower, corrugated roof, container |
| Grid Dispatch | pyramid, glass and bridge towers, bridge deck, two buildings |
| Thermal Drift | reactor ring, ladle crane, cooling tower, smokestacks, water tower |
| Aura Diamond 3D | lighthouse, mesa, water tower, rowhouse roof, lunar habitat |
| Slingshot Siege | lighthouse islet, quarry crane, greenhouse frame, curtain wall, crystal crater |
| Aura Links 3D | lighthouse, clubhouse, harbour crane, lander |
| Serpentine Sky Run | three spires (script mode) |
| Ninja Runner | shrine gate, water wheel, pagoda silhouette (evening look) |
| Saltwind Highway | sea stack, hoodoo, arch |
| Cumulus Dash | storm tower, hut (storm-washed look) |
| Aura FC 3D | player tunnel |
| Chroma Roll | easel island (carnival look) |
| Ion Circuit | heavy drone model (twilight look) |

### Known limits

- **No panel for this release** (see above); the 7 reverted swaps of 4.7.10 show that about half of unjudged swaps can read worse than a tuned scene.
- Several models sit above the 8k triangle guideline after decimation (Iron Crown towers 11-13k, Aura FC tunnel 13k, Slingshot pieces up to 20k); Aura Hoops stays above its 1.2M triangle budget.
- Characters from Meshy are unrigged T-poses and were not used; the rigging and animation rows that would fix this ran out of credits.
- Distinctness pairs, the 12-category rubric bar, 41 `borrowed-asset` and 12 `luma-band` warnings, selective bloom activation, and Bunker Zero's texture deadline are unchanged from 4.7.10; real-GPU judgement is owner-only.
- `tests/unit/rework-kit/two-hand-grip.test.ts` and 58 type errors in `tools/` and some `tests/` files predate this release.

## 4.7.10 (2026-11-02)

GameUpgrades47 continuation after 4.7.9 (lane reports in `docs/prds/game-upgrades-47/lanes/`, "Wave 1 (post-4.7.9)" sections). A small release: Meshy models that had been generated but never used are wired into eight games where they did not lose a blind panel, the selective-bloom activation fixes, and a recorded decision on the five over-budget HDRIs. Presentation only: simulation, physics, scoring, input and the reference replays are unchanged.

Every wired view was judged blind by three judges against the 4.6.2 frame and against the live 4.7.9 frame of the same view, from remote software-WebGL2 captures. A swap that lost to 4.7.9 was reverted before this release: Glint Courier's two sentries (0 of 3 judges preferred them on all three views), Iron Crown's Colosseum weapon rack and forge anvil (2 of 3 preferred the old frame), Serpentine's sky pavilion (0 of 3 on all three views), Craterline's pylon (0 of 3 on both views), Duneglide's hoverboard (0 of 3 on one of four views), Apex Overdrive's rival interceptor (0 of 3 on the night view) and Shadowstep's dusk house (worse than 4.6.2 on its one finished view). Six of the seven beat 4.6.2 on every view they were judged on, but a view that loses to the live release (or to 4.6.2) does not ship; the lane reports keep the record.

### Games

| Game | Change | Panel vs 4.6.2 | Panel vs 4.7.9 |
|---|---|---|---|
| Thermal Drift | two Meshy cast-iron towers replace the grey L and T towers (the old glowing window strips are gone) | 3 better of 3 | 3 same of 3 |
| Aura Diamond 3D | a second seated-fan model (555 triangles) on about half of the stand seats | 3 better of 3 | 3 same of 3 |
| Aura Links 3D | a Meshy gorse bush in the ground cover | 1 better of 1 | 1 same of 1 |
| Cumulus Dash | a Meshy tower on the cloud route | 1 better of 1 | 1 same of 1 |
| Chroma Roll | a Meshy paint-palette island | 1 better of 1 | 1 same of 1 |
| Saltwind Highway | salt-faded bus and sedan traffic models | 1 better of 1 | 1 same of 1 |
| Grid Dispatch | a Meshy Victorian facade in the city set | 3 better of 3 | 1 better, 2 same of 3 |
| Gridlock Courier | pastel hatch and sedan traffic cars in the default look (in no captured frame) | no 60 s frame (run limit); 25 s frame matches live | no 60 s frame (run limit); 25 s frame matches live |

Of the 48 finished Meshy models, 20 were wired by their game lanes and 11 of those ship here (in the eight games above); 9 lost a panel and were reverted; the other 28 were skipped for a stated reason (triangle or texture budget, a footprint that does not fit, a static mesh for an animated role, or missing idle and attack clips). Retextured models count as new models: Meshy re-normalised their meshes, so their geometry hashes changed.

### Engine

- **Selective bloom (internal, still not a visible feature).** Registered early post passes that carry an `enabled` predicate (the underwater distortion pass) no longer make every frame decline the separate-signal path; the second draw buffer is enabled only on frames that write the signal (this removes a WebGL2 `INVALID_OPERATION` on frames that declined late); the twin-program prewarm is derived once per program instead of every selective frame. A scene that does not ask for selective bloom renders exactly as before. The path still cannot be shown end to end on the remote software-WebGL2 runner: it reports `POST_SELECTIVE_BLOOM_UNAVAILABLE:generated-programs-unavailable` because that runner has no `KHR_parallel_shader_compile`, which the twin compile requires by design. It needs a real GPU.

### Decisions

- **The five over-budget HDRIs stay as they are.** `rooftop_night`, `cobblestone_street_night`, `hangar_interior`, `kloppenheim_02` and `indoor-workshop` (1.64-1.77 MB at 1k) are at the lossless floor of the format and within 0.4% of Poly Haven's own 1k downloads; the best copy that stays within one tone-mapped level over the exposures the games use is still 0.65-1.5% over the 1.5 MiB budget, so no lossy copy was shipped. They are recorded as final exceptions (`assets/art-direction/hdri-environments.json`, `public/hdri/ATTRIBUTION.md`).

### Known limits

- **Rubric below the PRD bar.** No game scores 7 or more in all 12 categories (model judge, software WebGL2).
- **Distinctness pairs still below the bar** (model judge, 48 trials, bar 0.8): Ion Circuit against Thermal Drift (0.69), Saltwind (0.59) and Craterline (0.71); Serpentine against Cumulus (0.77) and Shadowstep (0.59); Aura Hoops against Aura Diamond (0.73, shared athlete model); Cross Hop against Pip's Big Leap (0.79). They need new models; about 600 of the 697 planned Meshy rows are still ungenerated and the Meshy pool is exhausted until its credits reset.
- **Selective bloom activation is unproven** (see Engine); **Bunker Zero's 25/60 s texture deadline is unproven**; game-checks still reports 41 `borrowed-asset` and 12 `luma-band` warnings.
- **Found, not fixed:** the underwater distortion post pass never runs in shipped code (its on/off predicate reads a field that nothing writes).
- **Real-GPU judgement is owner-only (PRD D5).**

## 4.7.9 (2026-11-02)

GameUpgrades47 continuation after 4.7.8 (lane reports in `docs/prds/game-upgrades-47/lanes/`, "Continuation 2026-11-02" sections). A modest release: a fix for Thermal Drift, which drew a black frame from 4.7.2 on, engine bookkeeping that was staged but not installed, fewer draw calls in four games, small presentation or loading changes in ten more, and tooling repairs. Presentation only: simulation, physics, scoring, input and the reference replays are unchanged. Every visual number below is software WebGL2 (Azure ACR runner, 1280x720).

Every changed view was judged blind by three judges against the 4.6.2 frame and against the live 4.7.8 frame of the same view (Thermal Drift against 4.6.2 only: its 4.7.8 frame is black). A change that lost to 4.7.8 was reverted before this release: Cross Hop's mint turf lawn (0 of 3 judges preferred it on all four views), Serpentine's roadside pillars with a new road pattern (0 of 3 on all nine) and Ion Circuit's open gantries (0 of 3 on its view) are not in 4.7.9.

### Fixes

- **Thermal Drift renders again.** Since 4.7.2 its Meshy arch model was loaded from an absolute `new URL(..., import.meta.url)` address with a manifest path outside `public/aura-assets/`. The production bridge treats an absolute address as remote, and a remote model without that provenance as `unsafe-url`, so it rejected the whole scene (`RENDERER_MOUNT_FAILED`) and the capture was a black frame. The same file (sha256 `7d727eff...`) now sits in the app's `public/aura-assets/` and is referenced as `/aura-assets/heatsink_thermalArchIron.7d727eff.glb`, as the other route-local apps do. A remote capture of the fixed source (software WebGL2) renders all three variants with 1028 draw calls each and every luma band met, and the blind panel prefers each against 4.6.2 (3/0/0). All 25 games were captured again during this release; the sweep of the untouched games is what found this.

### Engine

- **VFX atlas.** The baked atlas pages and the runtime layout are installed together: one generated `VFX_SPRITE_LAYOUT` that matches the baked images (smoke-a 2x2, 4 frames, 12 fps; fireball 4x2, 8 frames, 24 fps; flame-loop 4x2, 8 frames, 16 fps, looping; muzzle, splash, electric and debris-chips moved to non-overlapping cells). The bake is deterministic (two independent remote runs match); `aura-vfx-2k.png` is 772,158 bytes and the 1k page 262,110 bytes.
- **Starfield HDRI.** `deep_space_starfield_1k.hdr` drops from 1.83 MB to 1.16 MB, within one tone-mapped level of the original, which brings it under the 1.5 MB catalogue budget. The other five over-budget HDRIs are unchanged.
- **Selective bloom (internal, not yet a visible feature).** Selective bloom now reads a separate signal instead of a weight stored in HDR alpha, and every frame that cannot take that path reports `POST_SELECTIVE_BLOOM_UNAVAILABLE:<reason>` in `diagnostics().post.skipped`. A scene that does not ask for selective bloom renders exactly as before. The path has not been demonstrated end to end: its receipt still fails because a globally registered, conditionally enabled underwater pass blocks it, so no game uses it. On devices with parallel shader compile it keeps the GLSL text of stock programs in memory (tens of KB per program) for later use.
- **Texture pipeline.** Bounded texture prefetch and queue lifecycle, deferred CPU PNG decoding, and dynamically added texture resources; final pixels are unchanged. A custom-material texture bind no longer skips an entry when a node is removed while an earlier texture is still loading.

### Games

| Game | Change | Panel vs 4.7.8 |
|---|---|---|
| Aura FC 3D | instanced corner flags, ground paint no longer drawn into every shadow cascade: 17-22 fewer draw calls per view | glacier and kyoto better, four same |
| Aura Links 3D | hole sign and surface marks, instanced tiers and markers: 8 fewer draw calls per view | five same, cinderRim 0/1/2 |
| Aura Diamond 3D | Ivy brick wall and scoreboard face, fans stop casting shadows: 30 fewer draw calls per view | ivy better, five same |
| Grid Dispatch | twin tail-lamp ribbons that stay in the world; 13-17 fewer draw calls on three views | fog and night better, two same |
| Thermal Drift | the arch model loads again (see Fixes) | its 4.7.8 frame is black; against 4.6.2 default, dustfall and vesper are all 3/0/0 |
| Aura Slam 3D | net-cord deflection, beach spray, grass leaves | moon better, five same |
| Craterline GP | atlas exhaust and lean scuffs | better |
| Saltwind Highway | the relay gantries breathe together instead of flickering | same on all three |
| Slingshot Siege | the pennant sways | same on all seven |
| The Bellkeeper's Walk | the hero looks at the letters and the bell; title and epilogue depth of field | same on all six |
| Chroma Roll | pastel paint drips under the paint-pot islands | same |
| Iron Crown | a restrained heat shimmer over the Airstrip deck | same |
| Glint Courier | calmer courier and sentry motion under reduced motion | unchanged |
| Aura Hoops 3D | smaller ball and hoop-rig models (1.8 MB to 0.9 MB, 5.4 MB to 1.0 MB); starfield HDRI | orbit better, two 2/0/1, three same, Venice see below |
| Bunker Zero | typed surface-texture refs | same on all 8 views |

### Tooling

- **Game-checks:** 0 errors, 53 warnings, down from 65. Bunker Zero's 11 texture warnings are cleared by a recapture that waits up to 120 s for textures (34-37 textures were still pending at the nominal 25 s shot, so the 25/60 s loading deadline is not proven). 41 are `borrowed-asset` rows and 12 are `luma-band` rows (a floodlight or lamp off screen at the capture shot, and Cross Hop's opt-in 4.6.2 look).
- **Evidence freshness gate:** reports now carry dependency-bound input proof, stale or incomplete audits are rejected, and retired routes are told apart from missing probes.
- **Repository:** five legacy fixtures are exempt from the Git LFS filter so worktrees stay clean; the showcase port credit observer is coalesced.

### Known limits

- **Rubric below the PRD bar.** No game scores 7 or more in all 12 categories (model judge, software WebGL2).
- **Distinctness pairs still below the bar** (model judge, 48 trials, bar 0.8): Ion Circuit against Thermal Drift (0.69), Saltwind (0.59) and Craterline (0.71); Serpentine against Cumulus (0.77) and Shadowstep (0.59); Aura Hoops against Aura Diamond (0.73, shared athlete model); Cross Hop against Pip's Big Leap (0.79). They need new models, and Meshy still answers paid calls with HTTP 402.
- **Panel exceptions against 4.7.8 are capture state, not look changes.** The blind panel rated Aura Hoops Venice worse than the live 4.7.8 frame (0/2/1, and 0/3/0 on a recapture) and, on the last of two panels over the same frames, Cross Hop themes 0 and 5 (1/2/0 and 0/2/1). The first panel rated those same frames 1/0/2 and 2/0/1, and Cross Hop theme 1 went from 0/3/0 to 3/0/0 on a recapture of identical code. Nothing in either source changed for these views (Cross Hop differs from 4.7.8 by one unused model file), the sky and foreground bands of the live and new Cross Hop frames agree within 1.2 per channel on all eight shots, and the judges' notes cite traffic positions and the dribbler's pose. Animated scenes are caught in a different phase on the software runner (a screenshot costs 90-200 s), so these verdicts are not repeatable. Nothing was reverted.
- **Real-GPU judgement is owner-only (PRD D5).**

## 4.7.8 (2026-11-01)

GameUpgrades47 phase 9 (lane reports in `docs/prds/game-upgrades-47/lanes/`, "Phase 9 (4.7.8)" sections). Games that borrowed models, props and sounds from other games now use assets they own, where an owned asset looks at least as good. The planned route was new Meshy models (WP-36), but Meshy refuses every paid call (HTTP 402). The replacements are CC0 catalog assets (Kenney, Poly Haven, Quaternius, Polygonal Mind), each admitted into the game's own asset folder with licence and provenance records. No two games share a catalog file. Gameplay, rules, determinism and the reference replays are unchanged.

Every changed view passed two blind three-judge panels: one against the 4.6.2 frame of the same view, and one against the 4.7.7 frame. A swap that lost to 4.7.7 on any view was reverted.

### Games

| Game | Now owned | Borrowed keys left | Second panel (vs 4.7.7) |
|---|---|---|---|
| Aura Links 3D | 12 CC0 models and 7 synthesised sound cues; the re-keyed race-car rover is gone | 0 | same on all six courses |
| Aura FC 3D | all 17 borrowed models | 0 | same |
| Glint Courier | the meteor rock (Poly Haven moon rock, LOD0 only, same draw count) | 0 | same |
| Lamplight Line | two landmark towers (Kenney, retinted cream and terracotta; 63k fewer triangles) | 0 | same |
| Bunker Zero | 5 of 6 props; the exit shutter and crack lamp now face the room | 1 (no CC0 launcher) | same on all 8 views |
| Iron Crown | Colosseum Ruins, Crown Arena, Bangkok Dock and Neo-Tokyo Rooftop | 17 | better on those four venues; Desert Airbase and Himalayan Monastery lost (0/3) and keep their 4.7.7 props |
| Aura Diamond 3D | removed 5 borrowed keys that never rendered | 0 | frames unchanged |
| Aura Hoops 3D | the opt-in 4.6.2 look now uses the game's own bleachers | 0 | default frames unchanged |

**Aura Slam 3D and Pip's Big Leap keep their 4.7.7 assets.** Their CC0 swaps beat 4.6.2 but lost to 4.7.7: Aura Slam on clay, desert and grass, and Pip's Big Leap on worlds 2-6. Both were reverted, so their borrowed-asset warnings stay.

### Tooling

- **Game-checks:** 0 errors, 65 warnings, down from 125.
  - 42 are `borrowed-asset` rows (Pip's Big Leap, Iron Crown, Aura Slam 3D, Bunker Zero) that wait for owned assets of at least the same quality.
  - 23 are `luma-band` rows that cannot be cleared without widening a band (texture loading at Bunker Zero's 25 s shots; lamp crops off screen; Cross Hop's opt-in 4.6.2 look).
  - `prop-exclusivity` now fails as an error: it reports 0 findings across the 25 live games.

### Known limits

- **Rubric below the PRD bar.** No game scores 7 or more in all 12 categories (model judge, software WebGL2).
- **The remaining borrowed assets need new models.** Iron Crown's gatehouse, towers and arches, Aura Slam's grandstand, and Pip's woodland props have no CC0 replacement that looks as good, and Meshy still answers paid calls with HTTP 402.
- **Real-GPU judgement is owner-only (PRD D5).**

## 4.7.7 (2026-11-01)

GameUpgrades47 engine follow-up (lane report `docs/prds/game-upgrades-47/lanes/e6.md`, "Phase 8"). Gameplay, rules, determinism, the reference replays and every game's look are unchanged.

### Engine

- **Materials that use the same texture now share one decode.**
  - **Before:** each material fetched and decoded its own copy of each image, one map at a time. A scene with many materials over a few images queued hundreds of decodes. Bunker Zero builds 188 textured materials from about 20 images, and on software WebGL2 about one material finished every 30 s.
  - **Now:** an image is decoded once and released when the last material using it is disposed. A material's maps, including custom-material textures, start together.
  - **Bunker Zero:** textures still loading at the 60 s capture shot dropped from 19-27 to 0 on 7 of its 8 views (floor 5: 12).

### Tooling

- **Game-checks:** 0 errors, 125 warnings, down from 132.
  - 104 of the warnings wait on the WP-36 Meshy assets.
  - The rest are `luma-band` rows that cannot be cleared without widening a band:
    - 25 s shots and Bunker Zero floor 5 still loading textures;
    - crops whose subject is off screen in Aura FC 3D and Aura Hoops 3D;
    - Cross Hop's opt-in 4.6.2 look.

## 4.7.6 (2026-11-01)

GameUpgrades47 phase 7 (`docs/prds/game-upgrades-47/GameUpgrades47-PRD.md`; lane reports in `docs/prds/game-upgrades-47/lanes/`, "Phase 7 (4.7.6)" sections). This release turns on reflections that four games had switched off by mistake, fixes Slingshot Siege's draw budget and a texture-decode stall, and recaptures every game's brightness readings on its current look. Any changed view ships only if a blind three-judge panel still preferred it to the 4.6.2 frame of the same view. Gameplay, rules, determinism and the reference replays are unchanged. All visual numbers are software WebGL2 on the remote runner.

### Engine

- **Textured maps no longer stall on a slow `createImageBitmap`.** When `createImageBitmap` has not settled after 3 s, the texture now decodes through an `<img>` element instead. Some software-GL browsers left these maps pending for minutes. The texture body is now read once, and the PNG pixel pass is skipped for other formats.

### Games

- **Screen-space reflections now run in four games.** They passed `screenSpaceReflections({ roughness: 0.5 })`. The engine reads that value as the frame-wide surface roughness and fades reflections to zero at 0.5, so the effect cost frame time and drew nothing. 4.7.5 added the `SSR_ROUGHNESS_GATED` diagnostic for this case. Each game now uses roughness 0.28 to 0.3 with retuned strengths, and every changed view won its blind panel 3/0/0:

  | Game | Reflections (model judge, two runs, before → after) |
  |---|---|
  | Aura Slam 3D | 2.5 / 3 → 4.5 / 4.5 |
  | Aura Diamond 3D | 2.5 / 3 → 4 / 4 |
  | Aura Hoops 3D (ran at 26% before) | 5 / 5 → 6 / 6 |
  | Bunker Zero | 4 / 4.5 → 4.5 / 3.5 (the judges see no gain on software WebGL2) |

- **Slingshot Siege draw budget is met.** Level 1 dropped from 463 to 189 draws (budget 200) and Gull Keep from 573 to 226 (budget 260). Island trees and rocks are baked into three models, and blocks, crates, banners and the sling fork are instanced. Placements, materials and physics are unchanged; triangles rise about 10%.
- **Gridlock Courier:** the garden's energy shards are now a deeper green, so they stay visible on the pale ground.
- **Brightness bands follow the panel-won looks.** Every game's brightness readings were recaptured on its current look, with textures fully loaded. A band was re-derived only for a view that won a blind panel, by one fixed rule:
  - a two-sided band keeps its width and is re-centred on the mean of the 25 s and 60 s readings;
  - a floor becomes 0.9 × the lower reading;
  - a ceiling becomes 1.1 × the higher reading.

  Each re-derived band is recorded under `rederived` in the game's `luma-bands.json` with its panel and capture.

### Tooling

- **Game-checks:** 0 errors in all 25 games. Warnings dropped from 298 to 132:

  | Check | Warnings | Why |
  |---|---|---|
  | `borrowed-asset` | 100 | waiting on WP-36 Meshy assets |
  | `prop-exclusivity` | 4 | waiting on WP-36 Meshy assets |
  | `luma-band` | 28 | see Known limits |

  `art-direction` and `look-identity` now fail as errors, since every live game passes them.
- **`finalize-dist`** fails the build when a shipped `dist` folder still holds a bare workspace import. This is the 4.7.4 failure.

### Known limits

- **Rubric below the PRD bar.** No game yet scores 7 or more in all 12 categories (model judge, software WebGL2).
  - Reflections and materials remain the lowest.
  - One judge reads the Aura Slam moon-court mirror as a glitch.
  - A real-GPU judgement is owner-only (PRD D5).
- **WP-36 Meshy batch blocked.** Every Meshy key answers paid API calls with HTTP 402, so no new asset could be generated.
- **Brightness-band warnings that remain** cannot be cleared without widening a band:
  - Aura FC 3D (8) and Aura Hoops 3D (2): crops whose subject is not on screen at the capture shot, so there is no reading.
  - Cross Hop (2): the opt-in 4.6.2 look, which has no panel-won view.
  - Bunker Zero (16): every band is met, but textures are still loading at the shot: the game loads all seven floors at boot (188 materials). The decode fallback cut the count from 35-39 to 19-27 at 60 s; loading each floor when it is entered is the follow-up.
- **Distinctness.** Same-genre pairs that still fail are unchanged from 4.7.3. Most need the WP-36 models (shared athletes, trees).

## 4.7.5 (2026-11-01)

4.7.5 replaces 4.7.4, whose `@aura3d/engine` tarball kept one unresolvable import (see Fixes); 4.7.4 is deprecated. Contents are otherwise the same: GameUpgrades47 phase 6 (`docs/prds/game-upgrades-47/lanes/<lane>.md`, "Phase 6 (4.7.4)" sections). The last views that still opened their 4.6.2 look now open a new look that won a blind three-judge panel against the 4.6.2 frame. Draw budgets are back inside their limits in four games, stale screens are retaken, and three engine handoffs are closed. Gameplay, determinism and the reference replays are unchanged. All numbers are software WebGL2 on the remote runner.

### Engine

- **Shader preprocessor honours in-source `#define` (rendering).** A `#define` written inside a shader chunk was ignored by the library's preprocessor, so the `#ifdef` blocks it guarded never compiled in (The Bellkeeper's Walk).
- **Texture upload diagnostic is accurate (engine).** The per-texture status no longer sticks at `pending` for textures that finished; `texPending` in diagnostics now counts the real queue (Aura FC 3D).
- **Screen-space reflections: the `roughness` option documented as it behaves (post).**
  - `screenSpaceReflections({ roughness })` is the frame-wide surface roughness, with no per-pixel roughness yet. Reflections are at full strength at 0.35 or less and fade to zero at 0.5.
  - The old doc called it a cutoff, so games that passed 0.5 got no reflections at all.
  - `diagnostics()` now warns `SSR_ROUGHNESS_GATED` when the authored value turns reflections off.
  - No frame changes.

### Games

- **Every view now opens a new look:**
  - **Cross Hop:** Meadow (where Quick Play and World Tour start) and Critter Core now open the vivid look.
  - **Shadowstep Gauntlet:** the gate view opens the evening look. The "floating rectangle over the falls" was the win aurora drawing in every frame, because the beam pass ignored `setVisible`; it is removed. The flat pink ground is now a deep-teal lake.
  - **Duneglide:** chapters 1 and 6 now open the inked look.
- **Draw budgets (not raised to pass):**
  - **Aura Diamond 3D:** every park is under 450 draws, through instanced ivy walls, rocks and flood towers.
  - **Bunker Zero:** floor 6 is back under 120 draws: one instanced contact-blob draw per floor, one wall shade instead of three, and no viewmodel shadows.
  - **Serpentine Sky Run:** back inside its budget. A per-draw breakdown spec (`tests/browser/g17-drawlist.spec.ts`) found the extra draws.
  - **Saltwind Highway:** inside 170 draws and 900k triangles, using untextured far LODs.
- **Bunker Zero:** the machine-gun viewmodel now shows with the HUD up. Floor 5's re-aimed key light won the blind panel 3/0/0.
- **Aura Slam 3D:** the hot-red serve aim ring from 4.7.1 is confirmed on a capture. The serve frame beat 4.6.2 3/0/0.
- **Retaken final screens, cards or posters:** Pip's Big Leap, Apex Overdrive, Slingshot Siege, Duneglide, Aura Diamond 3D, Serpentine Sky Run, Bunker Zero.
- **Gridlock Courier and Shadowstep Gauntlet:** the two acceptance captures cancelled in 4.7.1 are recaptured.

### Fixes

- **The engine tarball resolves every internal import again (release tooling).** In 4.7.4, `tools/finalize-dist` matched the string `"scalar-atlas import"` as an import and skipped the real `import("@aura3d/rendering/extension-scalar-atlas")` after it. `@aura3d/engine` therefore shipped a specifier consumers cannot resolve, and `vite build` of the hello-world template failed. The specifier pattern no longer spans whitespace or parentheses, and the build now fails on any bare workspace import left in the root dist (`tools/finalize-dist/specifiers.ts`, `tests/unit/tools/finalize-dist-specifiers.test.ts`).

### Tools

- **Port-page sync** rewrites an example page's `../../apps/<app>/public/` development paths to the app root. A port page no longer links a font twice through a path that 404s in production. `node tools/showcase-port-pages/sync.mjs --check` is clean.

### Known limits

- **Rubric:** no game scores 7 or more in all 12 categories (model judge, software WebGL2).
  - Aura Slam 3D, Bunker Zero and Aura Diamond 3D author SSR `roughness: 0.5`, which turns their reflections off, and Aura Hoops 3D's 0.45 leaves them at 26%. Retuning those games needs blind panels and is planned next.
  - The image-decode stall that leaves some textures pending on the software runner is still open.
- **Slingshot Siege** is above its draw budget (463-573 draws); it needs instancing.
- **WP-36 Meshy batch** is still blocked: every key answers paid API calls with HTTP 402.
- **Real-GPU runs** are owner-only (PRD D5).
- **Pre-existing failures:** 16 engine and rendering test files fail identically on 4.7.3 and 4.7.4 (37 and 10 tests). They are not caused by this release.

## 4.7.3 (2026-10-31)

GameUpgrades47 phase 5 (`docs/prds/game-upgrades-47/lanes/<lane>.md`, "Phase 5 (4.7.3)" sections): presentation changes aimed at the genre pairs a model judge still read as the same game (`aura3d evidence judge --mode sibling`, 48 trials, pass = `same_game: false` at confidence 0.8 or more). Every shipped change won a blind three-judge panel against the 4.6.2 frame of the same view; changes that lost were reverted. Gameplay, determinism and the reference replays are unchanged. All numbers are software WebGL2 on the remote runner.

### Games

- **Ion Circuit:** dark magenta ion barriers replace the pale grey highway rails. A teal-to-navy polar sky now carries the aurora's violet. The planet is magenta-rose with an amber ring. The default view won the panel 3/0/0. Against Saltwind Highway the judge now says "different game" (0.751, from "same game"). Against Thermal Drift the same-game trials fell from 16 to 2 of 48, but both pairs are still under 0.8.
- **Saltwind Highway:** Redline moves from a mauve last-light sunset to high-desert noon under a cobalt sky. Every shipped view won the panel 3/0.
- **Serpentine Sky Run:** default and stages 1-8 won the panel 3/0/0 with the new framing. Against Shadowstep Gauntlet the different-game trials rose from 36% to 42%, still failing.
- **Cross Hop:** theme 5 no longer shares the sky, ground and raft cues the judge matched with Pip's Big Leap. Same-game trials fell from 7 of 47 to 1-4 of 48, but confidence is still 0.78-0.79.
- **Cumulus Dash:** re-judged on 4.7.2 frames, it passes against Shadowstep Gauntlet (0.864) and Serpentine Sky Run (0.820). A camera change was tried and reverted.
- **Shadowstep Gauntlet:** its painted cedars lost the forest panel and were reverted, so nothing ships. The proper fix, retextured dusk pines, waits on the Meshy batch.

### Known limits

Unchanged from 4.7.2:
- No game reaches 7 in all 12 rubric categories.
- The WP-36 Meshy batch is blocked: every key answers paid API calls with HTTP 402.
- Real-GPU runs are owner-only.
- Distinctness still fails for:
  - Ion Circuit with Thermal Drift, Saltwind Highway and Craterline GP
  - Serpentine Sky Run with Shadowstep Gauntlet and Cumulus Dash
  - Shadowstep Gauntlet with Cumulus Dash
  - Cross Hop with Pip's Big Leap
  - Aura Hoops 3D and Aura Diamond 3D with their sports neighbours (shared athlete model)

## 4.7.2 (2026-10-31)

GameUpgrades47 phase 4 (`docs/prds/game-upgrades-47/GameUpgrades47-PRD.md`; lane reports in `docs/prds/game-upgrades-47/lanes/`, "Phase 4 (4.7.2)" sections). Every game was retuned for shadows, reflections, lighting and identity against its genre neighbours. A changed view ships only where a blind three-judge panel still preferred it to the 4.6.2 frame of the same view; every other view opens exactly as in 4.7.1. Gameplay, rules, determinism and the reference replays are unchanged. All visual numbers are software WebGL2 on the remote runner.

### Games

- **Distinctness (model judge, `aura3d evidence judge --mode sibling`, 48 trials, needs `same_game: false` at confidence 0.8 or more):**
  - **Passes against every genre neighbour:** Chroma Roll, Lamplight Line, Duneglide, Aura Slam 3D, Iron Crown, The Bellkeeper's Walk, Grid Dispatch, Gridlock Courier, Aura FC 3D, Aura Links 3D, Bunker Zero, Slingshot Siege.
  - **Some pairs still fail:**

    | Game | Failing neighbours | Why the judges match them |
    |---|---|---|
    | Ion Circuit | Thermal Drift, Saltwind Highway, Craterline GP | |
    | Saltwind Highway | Apex Overdrive, Ion Circuit | |
    | Serpentine Sky Run | Shadowstep Gauntlet, Cumulus Dash | |
    | Shadowstep Gauntlet | Cumulus Dash | |
    | Aura Hoops 3D | Aura Diamond 3D, Aura FC 3D | shared athlete models |
    | Aura Diamond 3D | its sports neighbours | shared athlete models |
    | Cross Hop | Pip's Big Leap | glossy figurine heroes |
    | Pip's Big Leap | Cumulus Dash (0.794) | |
- **Shadows and reflections:**
  - Contact shadows, tighter shadowed keys and glossier floors, vehicles and walls where the panel kept them (Thermal Drift, Duneglide, Slingshot Siege and others).
  - Shadow probes (`tests/browser/gu47/*-shadow-probe.spec.ts`) record which casters sample on software WebGL2.
  - The luma capture now also logs the shadow and quality diagnostics.
- **WP-36 Meshy assets already generated are swapped in** (presentation only, geometry inside the existing bounds):

  | Game | Asset swapped in |
  |---|---|
  | Apex Overdrive | cobalt hero retexture |
  | Grid Dispatch | pearl player pod |
  | Iron Crown | forge brazier |
  | Aura Hoops 3D | Rucker floodlight |
  | Aura Diamond 3D | seated fan |
  | Aura FC 3D | stand module (replaces the borrowed stadium) |
  | Aura Links 3D | marram grass |
  | Bunker Zero | blast doors |
  | Slingshot Siege | sea-stack islet |
  | Glint Courier | courier pod |
  | Cross Hop | coin |
  | Chroma Roll | paint-pot island |
  | Serpentine Sky Run | serpent head |
  | Ion Circuit | sentry drone |
  | Shadowstep Gauntlet | dusk house |
  | Lamplight Line | enamel tram |
  | The Bellkeeper's Walk | paper kite (replaces the wisp) |

  - Gridlock Courier's teal retexture was reverted: it painted blotches on the rear hatch.
  - Craterline GP's rider failed its geometry check and is not used.

### Known limits

- **Rubric below the PRD bar.** No game scores 7 or more in all 12 categories (model judge, software WebGL2). The HUD reaches 7 in several games. Reflections and shadows stay lowest, from 2.5 to 4.5. Lanes found that glossy floors and screen-space reflections barely show in the software-rendered captures; a real-GPU judgement (owner-run, PRD D5) is needed to tell a capture limit from a look limit.
- **WP-36 Meshy batch blocked.** 641 of 669 remaining rows are blocked: every Meshy key that reports a balance answers paid API calls with HTTP 402, so no new asset could be generated. Materials and models stay the main rubric gap.
- **Draw budgets.** Aura Diamond 3D Harbor (456) and Ivy (469) are over the 450 budget. Bunker Zero floor 6 draws 164 against 120.
- **Game-check warnings** stay at warn level (0 errors, 296 warnings: mostly `luma-band` rows written for older looks, none widened, and `borrowed-asset` rows waiting on WP-36).

## 4.7.1 (2026-10-31)

GameUpgrades47 phase 3 (`docs/prds/game-upgrades-47/GameUpgrades47-PRD.md`; lane reports in `docs/prds/game-upgrades-47/lanes/`, "Phase 3 (4.7.1)" sections). Every view that still opened in its 4.6.2 look in 4.7.0 was reworked, and a view switched to the new look only after a blind panel of three independent model judges preferred it to the 4.6.2 frame of the same view (software WebGL2 captures on the remote runner). No game opens entirely in its 4.6.2 look any more. Gameplay, rules and determinism are unchanged. The reference replays still match sample for sample.

### Engine

- **A scene's sky leaves with the scene (engine).** `setScene` to a scene without a sky node kept drawing the previous scene's sky: the effect system only ever set the sky from a sky node and never cleared it. The sky a scene node supplied is now dropped when the next scene has none; a sky set at runtime through `app.atmosphere.setSky` stays. Seen on Aura Hoops 3D court changes.

### Games

Views that now open in the new look (blind panel, new/old/same tally):

| Game | Now opens in the new look | Still opens in the 4.6.2 look |
|---|---|---|
| Thermal Drift | all three circuits (3/0/0) | none |
| Pip's Big Leap | academy and all six worlds (3/0/0, w4 2/1/0) | none |
| Ion Circuit | default, the twilight look (3/0/0) | none |
| Shadowstep Gauntlet | default, village, rooftops, river, forest (3/0/0) | gate |
| Cross Hop | Downtown, Riverbend, Emberline, Neon | Meadow (Quick Play's start), Critter Core |
| Aura Slam 3D | moon (3/0/0); every other venue re-judged 3/0/0 | none |
| Aura Hoops 3D | Rucker, Orbit and Athens (3/0/0) | none |
| Aura Diamond 3D | Lunar (3/0/0); all six parks re-judged 3/0/0 | none |
| Iron Crown | Colosseum Ruins, Crown Arena, Desert Airbase, Himalayan Monastery (3/0) | none |
| Slingshot Siege | default and chapters 0-4 (3/0/0) | none |
| Gridlock Courier | default, golden hour, sunset (3/0/0) | none |
| The Bellkeeper's Walk | default and the found-bell daytime views | none |
| Duneglide | the bare entry and chapter 4 (3/0/0) | chapters 1 and 6 |

The other twelve games already opened in the new look everywhere. Their phase-3 work retook the final screens, cards and posters, cleared warnings and retuned lights and post where a blind panel confirmed it: Apex Overdrive, Grid Dispatch, Aura FC 3D, Aura Links 3D, Bunker Zero, Glint Courier, Craterline GP, Chroma Roll (0 game-check warnings), Serpentine Sky Run, Lamplight Line, Saltwind Highway and Cumulus Dash.

### Fixes

- **Apex Overdrive: a boost held past empty air no longer shakes the car and buzzes.** With Shift held at 0 air, regeneration re-armed the boost every other frame, so the boost sound, a camera shake pulse and an engine pitch jump restarted each time. The sound, shake, engine pitch and speed lines now follow a presentation flag that bridges those gaps. The simulation and its recorded replays are unchanged.
- **Aura Slam 3D: the serve aim ring reads on the service box.** The pale cream ring disappeared on the lime service-box highlight. It is now a thicker hot-red ring.
- **Aura Slam 3D: no 404 on the court.** A bundler-inlined 64x64 net texture lost its `data:` scheme in the production build and was requested as a relative path.
- **Ion Circuit:** before a race the drone sat at the world origin under a gantry instead of on its grid slot. The twilight look now draws it on the grid slot, and the simulation is untouched.

### Known limits

- **Rubric below the PRD bar.** No game scores 7 or more in all 12 rubric categories yet (model judge on software WebGL2 frames). The lowest categories are mostly reflections, shadows, materials and models, from 2.5 to 6 depending on the game. Materials and models wait on the WP-36 Meshy assets (pipeline resumes when the credit pool resets) and are planned for 4.7.2.
- **Distinctness.** Several same-genre pairs are still under the 0.8 confidence bar, among them Thermal Drift vs Ion Circuit, Serpentine Sky Run vs Cumulus Dash and Shadowstep Gauntlet, and Aura Diamond 3D vs two sports neighbours. Several of these share models (crowd, trees, a tram) that the WP-36 assets replace.
- **Game-check warnings** stay at warn level; most remaining warnings are `luma-band` rows written for the older looks (no band was widened) and `borrowed-asset` rows waiting on WP-36.
- **Serpentine Sky Run** draws 120 calls against its 95 budget.
- **No real-GPU run.** Every visual number is software WebGL2 on the remote runner; real-GPU runs are owner-only (PRD D5).

## 4.7.0 (2026-10-31)

GameUpgrades47 (`docs/prds/game-upgrades-47/GameUpgrades47-PRD.md`; lane reports in `docs/prds/game-upgrades-47/lanes/`): each of the 25 live games gets its own art direction and per-variant look table in its own folder (the `art-direction` game-check passes on all 25), and opens in the new look wherever a blind three-judge panel preferred it to the 4.6.2 frame; every other view keeps its 4.6.2 look by default (see Games). The engine gains look overrides, runtime light, environment, fog and post control, `.cube` LUTs, screen-space reflections, the selective-bloom weight path (withheld for now), rim and toon materials, outline targets, VFX atlas sprites, trails and presets, sky stars and clouds, height fog, world water, a crowd kit, a GLB cache across `setScene`, and local shadows from several spot and point lights. Read the bullets marked "Default change" and "Visual change" before upgrading; all browser measurements are software WebGL2 on the remote runner, and no real-GPU run has been made.

### Engine

- **Look overrides (looks).** `looks.preset(id, overrides)` takes `hdri` (an `AuraHdriId` or a typed `.hdr` texture), `environmentIntensity` (0-4), `environmentRotationDeg`, `key { color, intensity, shadow }`, `rim: false | { color, intensity, azimuthDeg }`, `fog { color, near, far, height }`, `grade { contrast, saturation, temperature, tint, lut }` and `post` (a post preset id, or `{ bloom: false | options }`); unknown ids throw `LOOK_HDRI_UNKNOWN:<id>` and `LOOK_POST_UNKNOWN:<id>`. `AuraHdriId`, `lookHdriIds`, `lookHdriUrl` and `lookOutputPreset` are root exports.
- **HDRI catalogue (looks, assets).** 14 more CC0 environments ship as 1k files at `/hdri/<id>_1k.hdr` (17 ids: sunsets, night streets, interiors, a deep-space starfield), with licence rows in `public/hdri/ATTRIBUTION.md`. `outdoor-midday` is the same sky as `kloppenheim_06_puresky`.
- **Default change: looks apply their white balance and post preset (looks, post).** A look's grade now carries its preset `temperature` (and `tint` where declared), which the new HDR grade renders, and the look's declared post preset (for example `cinematic-film` on `golden-hour`, `neon-night` on `night-city`) applies when the app sets no `output.preset`; authored `output` fields and the look's own grade and bloom still win. A colour `background` override keeps the look HDRI for lighting without drawing it as the sky. `grade: { temperature: 0, tint: 0 }` in the look overrides neutralises the white balance; both changes are their own commits (`9001eb1f8`, `5a87c2abc`) and can be reverted alone.
- **Runtime lights (lighting).** `handle.setLight({ color, intensity, power, distance, direction, position }, { transitionSeconds })` retunes any light kind and blends colour in linear light (ambient, hemisphere and probe lights take colour and intensity). Light nodes follow `setPosition` every frame and `setVisible(false)` removes the light and its shadow; lights added after mount (`app.nodes.add(lights.point(...))`) render and answer these calls but do not cast shadows.
- **Runtime environment (lighting).** `app.lighting.setEnvironment(texture, { intensity, background, rotationDeg, crossfadeSeconds })` swaps the HDRI and cross-fades through the environment term while the new probe loads (a scene without an environment gets one). `setEnvironmentRotation(radians)`, `rotationDeg` and a look's `environmentRotationDeg` turn the image-based lighting and the HDRI background together.
- **Runtime and height fog (atmosphere).** `app.atmosphere.setFog(spec, { transitionSeconds, overrideSceneFog })` now applies to scenes that declare `effects.fog` (`overrideSceneFog` defaults to true when every fog node is a plain `effects.fog`; `null` clears), and `handle.setFog` writes its own node. Height fog (`mode: "height"` with `heightDensity`, `heightFalloff`, `heightReference`, also a look's `fog.height`) binds with `A3D_QR_VFX_FOG` alone.
- **Default change: several spot and point lights cast shadows (lighting, rendering).** Spot and point lights authored with `shadow` now render shadow tiles on the default forward path, up to the quality tier's local casters plus the sun (low 0, medium 1, high 2, ultra 4); before, only one light per scene cast a shadow. `auto` keeps the device default (high on desktop, medium on coarse pointers), an explicit `renderer: { quality }` tier sets the cap, and a point light uses all six tiles of the local atlas. Scenes without a shadowed spot or point light compile the same shaders as before. `diagnostics().lighting` reports `punctualLights`, `localShadowLights` and the shadow rows. Own commits `d9a5d1e72`, `2d07ee6e9`.
- **Colour grade and LUTs (post).** `effects.colorGrade` `temperature`, `tint`, `lift`, `gamma`, `gain`, `shadows`, `midtones` and `highlights` reach pixels through a linear HDR grade folded into an existing draw (an identity grade adds none). `colorGrade({ lut, lutIntensity })` binds a `.cube` LUT in the display grade; `AuraAssetType` gains `"lut"`, `aura3d assets add grade.cube --type lut` admits one, and `looks.preset(id, { grade: { lut } })` takes it.
- **Default change: AgX and Neutral post presets render their operator (post).** `daylight-outdoor`, `underwater` and `cinematic-film` declare AgX and `product-studio` declares Khronos PBR Neutral, but rendered ACES; they now render the declared operator, which with the look change above reaches every look whose preset names one of them. An authored `output.toneMapping` still wins (`output: { toneMapping: "aces" }` keeps ACES); own commit `ea03b77fb`. `presetCapabilityDegraded` is deprecated and always false.
- **Runtime post control (post).** `app.post.setEffect(name, patch)` and `app.post.setEffectEnabled(name, enabled)` change `bloom`, `colorGrade`, `depthOfField`, `motionBlur`, `chromaticAberration`, `volumetricFog`, `vignette`, `outline`, `ambientOcclusion` and `filmGrain` per app at runtime, with no scene or shader rebuild.
- **Screen-space reflections (post).** `effects.screenSpaceReflections({ maxDistance, roughness, thickness })` runs as a v2 stage (S3): a half-resolution depth march with refinement, TAA history reprojection, a fade to the nearest reflection probe and a roughness cutoff of 0.5. Roughness comes from the node for the whole frame (`POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`: no per-pixel metalness or roughness yet).
- **Depth of field and god rays (post).** `depthOfField({ tiltShift: { bandCenter, bandWidth, angleDeg } })` adds a tilt-shift band; `volumetricFog({ godRayDensity })` (0.05-1) sets shaft length apart from the fog density, and `lightPosition: [x, y, z]` aims the god rays at a world point (two numbers stay a screen anchor).
- **Selective bloom weight path, withheld (post, materials).** `material.bloom` (0-2, default 1) and the weighted bloom prefilter ship, but no forward program writes the weight yet, so selective bloom is reported as `POST_SELECTIVE_BLOOM_UNAVAILABLE` and bloom stays frame-wide.
- **Post diagnostics and fields (post).** `diagnostics().post.stagesRan` lists every v2 stage that ran (S1, S3, S4, chromatic aberration, S6, S7, S8, S9, S10, S10b, S11, S12). `effects.bloom` keeps `knee`, `clampLuminance` and `name`; `effects.rain` and `effects.snow` keep `name`, `size`, `radius` and `seed`.
- **Rim and toon materials (materials).** `rim: { color, power, intensity }` on a PBR material, on `model(asset, { material: { rim } })` or in `materialOverrides` adds a fresnel rim; `material.toon({ color, steps, ramp, shadowColor, rim })` is cel shading lit by every scene light, with sun shadows, scene fog and instancing. Materials without them render as before.
- **Custom shaders (materials).** `material.custom` gets the author chunks `a3d_lights` (`a3dDirect`), `a3d_ibl` (`a3dEnvDiffuse`, `a3dEnvSpecular`), `a3d_scene` (sun, hemisphere and fog uniforms) and `a3d_rim`, plus `a3dFragWorldPosition()`; `fog: true` now applies the scene fog; `castShadow: true` casts with the material's own vertex shader, so swaying geometry moves its shadow; vertex stages on instanced nodes read `instanceMatrix` and `instanceColor`.
- **Emissive and material overrides (materials).** `instances.*({ instanceColorTarget: "base" | "emissive" | "both" })` lets instance colours glow; model material handles gain `setEmissive(target, color, intensity)`, cheap enough to call per frame; overrides gain `transmission`, `iridescence`, `sheen`, `sheenColor` and `sheenRoughness`.
- **Outline targets (post).** `effects.outline({ targets })` inks only the named nodes' visible silhouette (node names, `.runtime({ id })` ids, model ids, and typed GLB actors drawn through `attachRootRenderSource`), and `app.post.setEffect("outline", { targets })` retargets it at runtime. Outlines without `targets` are unchanged; targeted outlines are WebGL2 only (`OUTLINE_TARGETS_WEBGL2_ONLY`).
- **Toon ink (post).** `effects.toon({ inkSource: "color" | "depth" | "both", fadeDistance, inkColor })` inks depth silhouettes, fades the ink with distance and takes a hex ink colour, also at the default `after-tonemap` slot (display custom passes that declare `inputs: ["depth"]` receive linear depth). Without these options the pass is unchanged.
- **VFX atlas sprites (VFX).** Emitters take `sprite: "<name>"` (18 built-in sequences of `aura-vfx-2k.png`, the 1k page on low and medium tiers) or `sprite: { atlas: assets.sheet, frame }`, and `effects.flipbook({ texture })` draws a typed sprite sheet. The npm package ships both sprite pages (`dist/assets/vfx/`), so sprites draw outside the monorepo; until a page loads, or if it fails (`VFX_SPRITE_UNAVAILABLE`), emitters draw the soft dot.
- **Trails, presets and attachment (VFX).** `app.effects.trail(target, { width, life, color, colorTail, widthOverSpeed })` draws a ribbon (it was a stub that noted `VFX_TRAIL_PENDING`), and `handle.translate(dx, dy, dz)` shifts it for scrolling worlds. `burst` and `spawn` resolve `registerPreset` names before the built-ins and fire every layer (emitter, light, camera, decal, with delays); 15 genre variants of `spark`, `dust` and `pickup` ship; `attachTo` makes an effect follow a node or bone socket, and `spawn(effect, { node })` no longer starts at the world origin.
- **Default change: scene trails follow their target, and runtime particles stop (VFX).** Scene `effects.trail({ target })` nodes now follow their node (the Aura Diamond 3D, Aura FC 3D and Aura Links 3D ball ribbons drew nothing before; own commit `99900dc51`). Spent one-shot emitters retire at once; `effects.runtime = "off"` and `app.effects.clear()` drop running runtime particles and trails; `dispose()` removes the system's particle batches; the "recorded but withheld" warnings for flipbook sprites and light beams are gone (both draw).
- **World and sky (world).** `world` is a root export: `world.scatter({ heightAt })` and `world.grass({ heightAt, bounds })` follow a game's ground function, scatter results carry `instances.model` transforms, and builders read the app's `qualityRebuild.flags` (`world.useAppFlags` for builders that run before the app). `sky.preetham` and `sky.gradient` take `stars: { count, brightness }` and `clouds: { coverage, speed, color }`; gradient skies show stars and the moon at night and light their clouds.
- **Instancing (world, instances).** `instances.model({ wind })`, `instances.custom` and instanced primitives sway without the world lane (new flag `A3D_QR_WORLD_WIND`); `instances.model({ lights: { offset, color, power, distance } })` adds one point light per instance.
- **Default change: six feature flags are on (flags).** `A3D_QR_VFX_SKY`, `A3D_QR_VFX_FOG`, `A3D_QR_WORLD_WATER` (without the rest of `A3D_QR_WORLD`), `A3D_QR_POST_VELOCITY_MRT`, `A3D_QR_ANIMATION_SKINNED_SHADOWS` and the new `A3D_QR_WORLD_WIND` default on: sky nodes, fog nodes, `world.water`, TAA and motion-blur velocity, skinned shadows and instance wind take their new paths, and scenes that use none of them get no extra pass, shader feature or render target. Turn one off per app with `createAuraApp({ qualityRebuild: { flags: { A3D_QR_VFX_SKY: false } } })`; each flip is its own commit and can be reverted alone (`ed36bac2d`, `0d9fe7f98`, `bf1a4f314`, `198c73743`, `d5c0f8f8a`, `bf5aa8468`, in the order above). `tiers.post` (`A3D_QR_TIERS_POST`, opt-in) runs post at the device's tier, capped at High, without the rest of the tiers lane.
- **Camera and animation (camera, animation).** The contract `rigs.rail({ points, lookAt, duration, ease, fov })` returns the controller's arc-length rail (it returned a static pose at the first point). `playLayer(layer, clip, { speed })` honours `speed`; `node.animation.pose.setLocalRotation(bone, quat)` and `pose.clear(bone?)` override bones after clips, layers, IK and spring bones. Typed GLB actors gain `crossFadeTo`, `playLayer`, `stopLayer`, `advance(dt)` and `part(name)` (also `handle.part(name)` on model nodes). `createCinematicBarsLayer` is a root export and `bars.open()` works after `release()`.
- **Crowd kit (animation, instances).** `loadCrowdPoses(asset, { clip, poses, targetHeight })` bakes a skinned GLB clip into a few pose meshes and `createCrowd({ id, poses, spectators })` draws the crowd as one instanced draw per pose, with per-spectator colour, clip phase and held pose (480 spectators in 4 draws in the unit-tested draw plan). The skinned-instancing fallback warning points at it.
- **Default change: GLB resource cache (assets).** Parsed GLBs stay cached across `app.setScene`, so a remount of the same assets makes no GLB fetch (LRU, 32 assets / 160 MiB); compressed GLBs reuse one decoder registry per configuration and model texture shares match by value, so they are parsed once across loads too. `configureGlbResourceCache({ maxEntries: 0 })` turns the cache off and `clearGlbResourceCache()` empties it; own commit `f32365df1`.
- **Shadows of root render sources, diagnostics and options (engine).** Items attached with `attachRootRenderSource` cast and receive shadows like scene items (verified and documented). `app.diagnostics()` reports `triangles` and `textureBytes`. `createAuraApp({ qualityRebuild: { flags } })` accepts the record form, and `effects.particles({ speed: [min, max] })` type-checks.

### Fixes

Engine defects found by the phase-2 remote captures and receipts (software WebGL2 on the remote runner).

- **Uniform arrays upload by their declared type (rendering).** The binder chose the GL setter from the value length, so the `vec4[2]` local-shadow texel scale threw `Unsupported uniform array length` and a `vec4[4]` would have gone to `uniformMatrix4fv`; it now dispatches on the reflected uniform type. Skies without bands no longer send zero-length band arrays.
- **Fog transitions no longer go NaN (engine).** A key that neither fog spec set was carried as `undefined`, overrode the merged default, made the packed density NaN and threw the frame (Apex Overdrive).
- **`world.*` builders inside `scene().add` and groups (engine).** `world.water`, `world.grass` and biome builders were added as builder objects: `createAuraApp` threw `name.includes is not a function` and the compiler never saw the water node.
- **Visual change: the frame camera has a real projection (rendering).** App frame cameras got an identity view and projection and a 0.1/1000 near/far guess instead of the engine's 0.05/100, as they already did in 4.6.x. So `world.water`'s oblique clip threw every frame (Aura Hoops 3D), the SSR trace projected every ray off screen, GTAO, contact shadows and volumetric fog read the identity, and S1 linear depth fed depth of field, GTAO, god rays and TAA about 2x too far. The frame camera now takes the camera's projection, derives P = VP·V⁻¹, or falls back to the shader view and projection, with near/far from that projection; planar reflection skips a frame it cannot clip. Scenes that use ambient occlusion, depth of field, god rays, TAA, contact shadows or volumetric fog render differently from 4.6.x.
- **`world.water` mounts and draws (rendering).** The scene-copy vertex stage lacked its device marker (`SHADER_MARKER_MISSING` ended refracting-water frames on Aura Diamond 3D and Slingshot Siege); the scene-copy and planar-reflection passes restored the default framebuffer instead of the target bound on entry, so the render graph threw and the renderer never mounted (Aura Hoops 3D Shanghai and Venice, Slingshot Siege); and no water program compiled (the `HAS_SCENE` define sat before `#version 300 es`, `u_cameraPosition` and `u_waterHeight` were undeclared), so no `world.water` surface had ever drawn. Water also clips its grid to the polygon or circle shape (Aura Diamond 3D's 220x80 m harbour drew 220x220 m and refracted a black panel) and warns once when a program fails to build. Water receipt: lake region mean |dRGB| 24.8, draw calls 4 to 5 (software WebGL2).
- **Skies draw (rendering).** The fullscreen triangle fed the sky program's `a_position` instead of `a_pos`, so under `A3D_QR_VFX_SKY` no sky pixel, star or cloud ever drew; `sky.gradient` read hex colours as characters, giving NaN uniforms and a NaN sky-lighting horizon. Sky receipt: day sky band mean |dRGB| 208.7, 37 star pixels in the night band (software WebGL2).
- **Volumetric fog adds shafts and haze, not an opaque wash (post).** A `volumetricFog` node no longer supplies the forward scene fog (its 0.06-0.2 per-metre shaft density became an uncapped exp2 fog that replaced `effects.fog`), the god-ray march is a decay-weighted mean of emitters near the light scaled by `1-exp(-density*depth)`, and `setFog` applies on such scenes. God-ray receipt: +4.2 mean luma with shafts on, 91% of pixels changed (software WebGL2).
- **Look fog overrides are range fog (rendering).** `looks.nodes` writes `{ density: 24/far, near, far }` for every look fog override; with no `mode`, the authored range fell to the height default and read 24/far as a per-metre density at full opacity (Aura Hoops 3D Athens drew the court mostly in fog colour). An authored range with no mode and no height or absorption fields now resolves to linear fog; density-only, explicit-mode and height fogs are unchanged. With the volumetric-fog fix this clears the haze in the captures of Gridlock Courier, Aura Hoops 3D, Ion Circuit, Shadowstep Gauntlet, Iron Crown and Bunker Zero (software WebGL2).
- **LUTs no longer render black (post).** The forward pass leaves mipmapped sampler objects bound; the LUT bind cleared the texture but not the sampler on its unit, so the mip-less `.cube` 3D texture was incomplete and every LUT frame rendered black, which the receipt's mean-difference check had passed. The bind now clears the sampler, the receipt also bounds graded luma to 0.5-1.5x of the ungraded frame, and `LUT_PENDING` leaves `diagnostics().post.skipped` once the `.cube` loads. LUT receipt: mean |dRGB| 21.6 at a luma ratio of 1.11 (software WebGL2).
- **SSR refines and fades by distance (post).** S3 refines the depth crossing before the thickness test (0.75 m steps jumped past thin surfaces) and fades with the refined hit distance, not the march step index (one stripe per 2.5 m step on Gridlock Courier's wet road). SSR receipt: floor-under-crate mean |dRGB| 17.26, from 0.0023 before the frame-camera fix (software WebGL2).
- **Light and environment transitions run in seconds (engine).** The light and environment handlers read the frame time in milliseconds as seconds, so `setLight` blends and `setEnvironment` cross-fades ran 1000x fast.
- **Custom post passes and disposal (post).** A custom pass that declares a depth input gets the forward depth texture (a depth-only toon skipped every stage with `WEBGL_LDR_POSTPROCESS_DEPTH_REQUIRED`), and `app.dispose()` releases the app's custom post passes and the direct-path vetoes they set.
- **Selective bloom is withheld instead of doubling bloom (post).** The weighted prefilter read the S2 indirect-fraction tag in HDR alpha as a bloom weight of 2 on every surface (a weight-0 wall bloomed); it is now off and reported as `POST_SELECTIVE_BLOOM_UNAVAILABLE`.
- **The capture dev server reaches `@loaders.gl` again (tests).** The `@probe.gl` entry points in `tests/browser/example-dev-server.ts` match the installed 4.1.1 (the 4.1.2 release bump had rewritten them, so the capture pages of Pip's Big Leap and Shadowstep Gauntlet 404ed and timed out); a unit test fails on any missing mapped entry point.

### Games

Every view of every game was judged blind. Three independent model judges compared each new 60-second steady-state frame with the 4.6.2 frame of the same view, without knowing which was which (software WebGL2 captures on the remote runner). A view opens in its new look only where at least two of the three judges preferred it. Every other view opens in its 4.6.2 look, and the new look stays available behind the game's `?look=` switch. Gameplay, rules and determinism are unchanged in every game.

| Game | Opens in the new look | Opens in the 4.6.2 look | Switch |
|---|---|---|---|
| Aura Slam 3D | hard court (default), beach, clay, desert, grass | moon (judges split) | `?look=world-tour`, `?look=original` |
| Apex Overdrive | default, dusk, night | none | |
| Thermal Drift | none | all three circuits (the foundry look lost in each); the default keeps its 4.6.2 HUD and minimap | `?look=foundry` |
| Grid Dispatch | all four views | none | |
| Iron Crown | Neo-Tokyo Rooftop, Bangkok Dock | Colosseum Ruins, Crown Arena, Desert Airbase, Himalayan Monastery (the look follows the venue) | `?look=gu47`, `?look=original` |
| Pip's Big Leap | none | every world (worlds 4 and 6 won, but the look is chosen once for the whole game) | `?look=diorama` |
| Aura Hoops 3D | Manila, Shanghai, Venice (the look follows the court) | Rucker (the boot court), Orbit, Athens | `?look=new`, `?look=original` |
| Aura Diamond 3D | Sandlot, Skyline, Canyon, Ivy, Dome (the look follows the park) | Lunar | `?look=original` |
| Aura FC 3D | all six venues, in a hybrid look (the new lighting and grade over the 4.6.2 stadium) | none | `?look=gu47`, `?look=original` |
| Aura Links 3D | all six courses | none | |
| Bunker Zero | all eight views (default, floors 1-6, killhouse) | none | |
| Slingshot Siege | chapter 5 | default, chapters 0-4 | `?look=gu47` |
| Glint Courier | all seven themes | none | |
| Cross Hop | none | every theme (the tabletop diorama lost in all seven views) | `?look=diorama` |
| Craterline GP | every view | none | |
| Chroma Roll | default | none | |
| Serpentine Sky Run | default and stages 1-8 | none | |
| Gridlock Courier | blue hour | default, golden hour, sunset | `?look=shift`, `?look=original` |
| Ion Circuit | none | default (the judges saw no difference) | `?look=twilight` |
| Shadowstep Gauntlet | none | every district (the evening look lost twice and cost about twice the frame time) | `?look=evening` |
| Lamplight Line | default and bands A to E (all judged better) | none | `?look=original` |
| Saltwind Highway | Halo, Redline, Sunbreak | none | `?look=original` |
| The Bellkeeper's Walk | bell, epilogue (dusk and night) | the default and found-bell daytime views | `?look=gu47`, `?look=original` |
| Duneglide | chapters 0-3, 5 and 6 | the bare entry and chapter 4 | `?look=inked`, `?look=original` |
| Cumulus Dash | default | none | |

- **4.6.2 skies on the 4.6.2-look paths (games).** Since a colour `background` look override now hides the look HDRI (see the look default change above), the 4.6.2-look paths of Pip's Big Leap, Cross Hop and Slingshot Siege drop their colour override, so they draw the HDRI sky 4.6.2 drew instead of a flat colour wall.

### CLI, game package and tooling

- **CLI (cli).** `aura3d assets optimize --file in.hdr --out out_1k.hdr --hdri 1k|2k [--rgb9e5-cube]` writes an area-averaged Radiance HDR and, optionally, a KTX2 RGB9E5 cube; `aura3d assets add <file.cube> --type lut`; `aura3d assets certify-game-geometry --category sports|fighting|arena|puzzle`, beside racing and platformer.
- **Judges (cli).** `aura3d look judge --judge prism --shots <a.jpg,...>` sends up to 4 JPEG frames to the Kiro Prism vision judge and writes a validated look judgement; `aura3d evidence judge --mode sibling` asks "are these two frames from the same game?" over 48 seeded trials and reports `same_game` and `same_game_confidence`. Both are model judgements, not human ones.
- **HUD themes (game).** `@aura3d/game` HUD themes lead with self-hosted licensed WOFF2 faces (provenance in `packages/game/src/fonts/NOTICE.txt`); new themes `storybook`, `ink-scroll` and `sky-expedition`; every theme exposes `--a3g-font-display`; `hudThemeFontFaces(theme)` lists a theme's files and `registerGameFonts(baseUrl, registry, faces?)` loads just those without synthetic bold. Default change: the shell default `--a3g-font` in `@aura3d/game/styles.css` is the plain theme's Graphik stack (own commit `ab5f4b42a`).
- **Game package (game).** `audioReactive(analyser, options)` is an allocation-free band envelope for emissive pulses, light flicker or HUD glow that rests under reduced motion; `GameGenre` adds `"maze-arcade"`, with a look-recipe row.
- **Game-checks (tools).** New `art-direction` (an `art/direction.ts` whose committed audit passes), `look-identity` (primary HDRI, signature effect and palette not shared with another live game), `borrowed-asset` and `prop-exclusivity` (asset keys owned by another game) and `luma-band` (committed steady-state capture inside the game's declared bands), all at warn level.
- **Captures and metrics (tests, tools).** The steady-state luma capture logs GL_META v2 (per-frame, per-cell and per-crop mean RGB, hue, luma stddev, p5/p95, Laplacian variance, crops a game publishes on `window.__AURA_QA__.crops`, a blank-frame flag, Git LFS pointer-stub lines) and a two-shot diff (`GL_PAIR_MS`); the v1 fields are unchanged. 148 targets: the 68 existing ones keep `@g1` to `@g8`, and 80 variant targets run in `@g9` to `@g17`. `tools/look-metrics/region-luma.mjs` and `silhouette-iou.mjs` decode and compare captures.
- **Real-GPU scenarios and runner image (tools).** `tools/real-gpu/scenarios.json` has a scenario for every live game plus variant and VFX-debug scenarios, and `capture.mjs` runs `evaluate` steps; the harness is owner-run. The remote Playwright image carries KTX-Software 4.4.2 (Basis/KTX2 encoder).

### Known limits

- **No real-GPU run.** Every visual number in this entry is software WebGL2 on the remote runner. Real-GPU runs (`tools/real-gpu/run.sh`) are owner-only; the floating-dot VFX report on Aura FC 3D, Aura Links 3D and Iron Crown can only be closed there (`fc-vfx`, `links-vfx`, `iron-crown-vfx`).
- **Meshy assets are deferred to a follow-up.** The WP-36 Meshy and asset batch is not in 4.7.0: 115 rows of the 25 game work packages wait on its assets (61 blocked outright; the rest ship with stand-ins, primitives or the existing assets), and the `borrowed-asset` and `prop-exclusivity` warnings below wait on them.
- **The GU47 game-checks stay at warn.** `GU47_CHECK_SEVERITY` is still `"warn"`, not the error level the PRD's release gate named. `node tools/game-checks/run.mjs --all` on the integration head reads 0 errors and 279 warnings: 147 `luma-band` misses in 23 games (software WebGL2 captures; no band was widened to pass), 101 `borrowed-asset`, 19 `screens-fresh` (final screens and posters not retaken), 4 `look-identity`, 4 `prop-exclusivity` and 4 others.
- **Some games keep their 4.6.2 look by default.** Where the new look did not win the blind panel, the view opens in its 4.6.2 look and the new one is opt-in (the Games table): Thermal Drift, Pip's Big Leap, Cross Hop, Ion Circuit and Shadowstep Gauntlet in every view, and some views of Aura Slam 3D, Iron Crown, Aura Hoops 3D, Aura Diamond 3D, Slingshot Siege, Gridlock Courier, The Bellkeeper's Walk and Duneglide. Those views were not retuned; the next pass starts from the judges' notes.
- **Shared and heavy HDRIs.** Aura Slam 3D and Thermal Drift's opt-in foundry look both use `rooftop_night` as their primary sky (the two `look-identity` warnings). Six of the 14 new 1k HDRIs are 1.63 to 1.83 MB, over the 1.5 MB target (the lossless RGBE floor for those sources).
- **Receipts still missing.** White balance, motion blur, runtime light control (`setLight`, environment cross-fade and rotation, local shadow tiles), the crowd kit, VFX sprites, trails and floating dots, and the look background override have no committed receipt (effects-lut, effects-god-rays, effects-ssr, material-rim, outline-targets, sky, height-fog and water do). The 64-target before/after table planned for the six flag promotions was not captured; `A3D_QR_VFX_SKY` and `A3D_QR_VFX_FOG` were kept on the strength of the sky and height-fog receipts and the game captures.
- **Engine gaps.** Selective bloom stays withheld until forward programs write the per-material weight (its receipt fails: wall p95 109 against a limit of 3, software WebGL2); SSR applies the node's roughness to the whole frame; `world.water` uses a fixed sun, horizon colour and 200-1200 m fog instead of the scene's, so it stays saturated and unfogged in hazy scenes; `smoke-a`, `fireball` and `flame-loop` sample only the clean first row of their atlas sequences until the atlas is re-baked; and `auditArtDirection` still allows one shadowed light per scene (three for stealth and underwater-salvage spot keys), so games that pass it keep one shadowed key.
- **Bundle size.** The E-G lane, mostly the root `world` export, adds about 37.9 KB raw and 12.8 KB gzip to the core critical path (measured in the lane, before the flag flips); every bundle budget already failed before this release and none was raised. A `@aura3d/engine/world` subpath would take the world builders off that path.

## 4.6.2 (2026-10-30)

A game patch on the 4.6.1 engine; the published packages carry no runtime change from 4.6.1 (version and doc-path updates only).

- **Iron Crown (IC-12).** Idle, crouch, throw and win play their own Meshy clips on all six fighters (Block1 is guard only, dash stays the one stand-in); on the remote runner crouch lowers the hips from 0.88-1.01 m to 0.54-0.63 m and the throw bends the torso to 49-54 degrees, with geometry, textures and the ten shipped clips unchanged.

## 4.6.1 (2026-10-29)

The other twelve games from the live-games and 4.5.0 audit (`docs/audits/live-games-4.5.0-audit-2026-10-29.md`; lane reports `docs/audits/lanes/g10.md` to `g25.md`), on the 4.6.0 engine, plus the follow-up test and site work. All browser measurements are software WebGL2 on the remote runner; no real-GPU run has been made.

### Games

- **Aura Links 3D (G10).** Holes can be finished: the meter no longer presses itself or runs at 3x, putts use the green friction the roll uses, and the `?autoplay=1` demo holes all 54 holes in 12 strokes or fewer (the audit measured 0 of 54). Difficulty sets the pure strip; the celebrate orbit no longer leaks into the next hole; a fast centre putt no longer reverses; Pro Circuit continues; the pond is drawn at its hazard radius; short approaches no longer fly long; the menu mid-shot no longer breaks the hole; Putting Lab counts misses; the ball is smaller than the cup; Neon Bay is lit (mean luma 2.26 to 27.6); contact shadows show at night; per-app asset catalog; touch and reduced-motion gaps closed.
- **Bunker Zero (G11).** The Iron Warden's summons no longer freeze floor 6; events keep firing after 40; floor 6 ends on a result screen; a Kill House time-out no longer shows CLEAR; each weapon has its own magazine; boss rockets hurt only where they land; enemies no longer see through doors; walls on floors 2 to 6 and the Kill House no longer draw near black (material and instance colour both carried the palette); twin-stick touch layer with fire, use, reload, swap and pause; a pause menu; off-floor nodes hidden (floor 6 draw calls 184 to 29, floor 1 217 to 165); per-app asset catalog.
- **Glint Courier (G13).** The game-over card hides on retry; a win card when the relay grid is complete; portrait phones see the whole maze (at 390x844 the maze corners projected to 3.08 NDC, 32% of the width visible; now 0.90); Next Board keeps score and lives; no instant deaths on board 1 (spawns need 10 path tiles, releases are staggered); Sentry Lab slow-mo works; per-board palettes; touch pause and phone instructions; flicker and strobe follow reduced motion; pause on blur. New card, poster and screens from the reworked game.
- **Cross Hop (G14).** Run coins reset; back-and-forth score farming is gone; Train Dodges is winnable; rail warnings follow the trains; hitboxes match the models; restart, R and HOP AGAIN keep the theme and seed; river and lava hops land only on reachable platforms; no scenery in traffic lanes; horn, rescue and UI cues play; fixed-step simulation; instance pools resubmit only when rows or theme change; textured logs; rail crossings get posts and lowering arms during a warning; pause on blur; reduced motion. Themes 3 and 4 are no longer lit twice (the engine fix is in 4.6.0).
- **Gridlock Courier (G18).** Touch controls (steering pad, gas, brake, drift, nitro, pause and sound, shown on coarse pointers); the canvas follows resizes; a delivery loop with an end state; audio pauses with the game; no driving through furniture; traffic no longer overlaps; traffic drawn as one instanced node per car kind (draw calls in a drive 126 to 83); Start unlocks once programs are ready instead of waiting about 45 s for the HDRI; the `?env=0` rung is lit again (mean luma 4.3.7 123.5, 4.5.0 75.5, now 123.6).
- **Ion Circuit (G19).** Neutral-room environment again (LIGHT-01; lit-model luma 22.5 on 4.5.0 to 72.6, 4.3.7 was 71.5); the GO banner clears after 0.8 s; barrels are hit at bolt height; the chain window reaches the next target; gold is 36 kills inside 5:00 (was 42); touch controls with auto-throttle on coarse pointers, which also load a lighter model set; pause panel and auto-pause; error panel with restart; HULL and gun-lock HUD with crash notices; reduced motion and key rebinding; race sounds and an engine voice; a contact shadow under the drone; heavies look different from sentries.
- **Shadowstep Gauntlet (G20).** Pauses on a hidden tab; a touch pause button; W, Up and 2 no longer skip the countdown; rival hints with a lane marker; reduced motion; saved mute and best score; a daily course (`?daily=1`); JPEG normal maps (GLBs 29.7 MB to 20.2 MB, the same bounds and triangles); enemies drawn from the live state; a low-quality link when the title card measures a median frame over 100 ms.
- **Lamplight Line (G21).** Touch controls; keep riding no longer leaves the tram stuck; results and best score count one service, not the sum; "Riders lost" counts riders; R restarts the service; Gold is reachable (comfort 90% or more and no catches); GPU memory at the first station 406 MB to 278 MB (-32%; textures resized, passenger GLBs decimated 70%); only hard brakes count as harsh; ambient audio stops in a background tab; a lean gauge; pixel ratio no longer pinned to 1; a fail state for long services.
- **Saltwind Highway (G22).** One R tap recovers once (a 100 ms hold recovered 12 times); nine touch buttons bound with `bindGameTouchControls`; the procedural lighthouse and town are built only when the models are missing (draw calls mid-drive 104 to 88); the finish fanfare plays; nitro window and coach hints show; music stops in a hidden tab; a smoothed chase camera with event shake; reduced motion, key remapping, a pause button and auto-pause; best times saved; Next route rebuilds in place; the fixed 1.5 s loading delay is gone.
- **The Bellkeeper's Walk (G23).** The live page gets the phone HUD CSS; the credit and the touch pad keep clear of the joystick and the Begin button; the bell swings; captions no longer overwrite the first letter, run while paused or continue after leaving; a touch pause; GLBs 15.7 MB to 8.4 MB (-46.6%) with a load counter, steady-state luma unchanged (164.52 to 164.47); a new walk after the ending; a proximity prompt; footsteps on the footfalls; ambience pauses with the game and the tab.
- **Duneglide (G24).** Touch players get Hold, Boost and Pause buttons and can finish every chapter; `start=1` is no longer QA mode; chapter changes keep pause and sound; chapters 2 to 7 have solid ground and props; the results card covers the whole journey; impacts thud, shake and toast; textured plaster; the live page gets the phone layout and keeps the HUD clear of the credit.
- **Cumulus Dash (G25).** The last heart lost on a rock or log ends the run; retry after a win starts from the beginning; the boot failure is shown instead of "Loading..."; the finale letterbox no longer covers the HUD; touch players see touch hints; the QA hook is `__AURA_CUMULUS_DASH__` (the folder rename is still open); distance culling of trees, bushes, rocks and flowers (draw calls 187 to 149 at the start); shaders compile before `ready()`; easy mode, checkpoint flags, saved best time and pearls; reduced motion.

### Per-game lighting, 4.3.7 against 4.5.0

Steady-state mean luma, 1280x720 canvas, from each lane report. The 4.5.0 "within about 5% inside the games" claim holds for some of these games and not for others:

- Aura Links 3D: +2.3% to +3.7% on the four HDRI courses, Mare -2.6%; Neon Bay is near black on both 4.3.7 (2.03) and 4.5.0 (2.26), 27.6 with the game fix.
- Bunker Zero: floor 1 66.53 to 74.97 (+12.7%), floor-6 start 23.93 to 25.93 (+8.4%), runs `g11-v437-2` and `g11-before-2`.
- Glint Courier: 25.0 to 29.5 (+18%); with the per-normal hemisphere of 4.6.0 and hemisphere 0.5 it stays at 29.5. The new aspect-fit camera changes the framing (25.5 at 1280x720), so that number is not comparable with 4.3.7.
- Cross Hop: Emberline and Neon District at 75 s, 61.19 and 64.20 on 4.3.7, 67.41 and 70.70 on 4.5.0 (+10.2%, +10.1%), 57.27 and 59.65 with the 4.6.0 engine fixes (-6.4%, -7.1% against 4.3.7). Theme 0 autoplay reads 101.3 at 90 s under both `auto` and production.
- Gridlock Courier: default 108.21 on both; `?env=0` -39% on 4.5.0, back to 4.3.7 with the fix (above).
- Ion Circuit: lit models -69% on 4.5.0, back to +1.5% against 4.3.7 with the fix (above).
- Shadowstep Gauntlet: 111.98 to 118.22 (+5.6%).
- Lamplight Line: dock 78.22 to 79.01, mid-leg 122.85 to 124.16, night 38.58 to 39.05 (+1.0% to +1.2%).
- Cumulus Dash: 109.07 to 112.44 (+3.1%).
- Duneglide: +3.8% from the 4.6.0 per-normal hemisphere (116.37 to 120.78); the game's hemisphere retune back to the documented 1.05 reads 120.31.

### Engine

- **An authored colour grade wins over a look's grade (engine).** A look's colour-grade node is now folded into the first authored grade, the authored fields winning one by one, on both post paths. Before, the look's grade came first and Cumulus Dash's contrast, saturation and exposure were ignored (G25 CR-4).
- **`effects.bloom` accepts `scatter` (engine).** The bloom mapping already read it; the node type now declares it (Saltwind Highway, The Bellkeeper's Walk).
- **Display post stages report their consumer (engine).** Vignette, film grain and chromatic aberration report consumer `"post"` in `diagnostics().effects`, not `"none"`.
- **`setScene` inside an `onFrame` callback is safe (engine).** The frame that called it is no longer submitted to the renderer it just disposed (Aura Links 3D hit "Material ... is disposed" when a hole ended).
- **`resize: false` keeps the page's CSS size (engine).** The engine wrote the measured size inline in pixels, so a canvas that grew after load (1280x720 to 1440x900) kept its old frame with black bands; the frame now fills the new size. Saltwind Highway and Ion Circuit use this mode.
- **`diagnostics().renderer.shadows` counts the sun cascades (rendering).** It read `enabled: false` and 0 shadow targets on games whose cascades were rendering and sampled (Glint Courier, Cumulus Dash); pixels are unchanged.

### Docs, site and tooling

- **Index posters (site).** Rebuilt with `tools/site/build-card-images.mjs` from the retaken card frames of the twelve games above, and of Thermal Drift, Aura Diamond 3D, Aura FC 3D, Chroma Roll and Serpentine Sky Run, whose card frames were newer than their posters. `public/previews/showcase-index` and `marketing/public/previews/showcase-index` stay byte-identical.
- **Card copy (site).** Saltwind Highway: "33 to 35 vehicles per route, one batched mesh per vehicle model, with sun shadows" replaces "92 vehicles in one batched mesh ... no shadows" (catalog, index, port-page pitch, `llms-full.txt`). Lamplight Line's route-health and index note no longer say Gold is unreachable or that the models are procedural.
- **Hashed `/assets/*` files are cached for a year (site).** `vercel.json` serves `/assets/` with `public, max-age=31536000, immutable`, except `/assets/draco/`, whose decoder files are not content-hashed. Before, every visit revalidated about 27 MB of Shadowstep Gauntlet GLBs (`max-age=0, must-revalidate`).
- **`touch-input` game-check is an error (tools).** All 25 live games pass it. A `pointerdown` handler now counts when it writes game input (`keys[k] = true`, `press(...)`), also through a named handler, as Gridlock Courier's buttons do.
- **The "Built with Aura3D" credit placement reaches the port pages (site).** 4.6.0 changed the credit in `tools/showcase-port-pages/lib.mjs`, but the eleven port pages were not regenerated, so they still had the fixed credit. They are now synced; the sync reads the placement script from its source file, leaves inline scripts and styles alone when it swaps neutral labels, and keeps page-only styles such as Duneglide's credit gap.
- **New game-checks (tools).** `page-parity` warns when a port app's page and the example page it mounts differ in their `<style>` block or `<body>` markup (Duneglide C4, The Bellkeeper's Walk WW-1); `app-catalog` runs a game's `scripts/extract-assets.mjs --check` and warns when its per-app asset subset is stale.
- **Luma harness (tests).** `game-luma-targets.ts` adds Gridlock Courier `?env=0`, Shadowstep Gauntlet in manual mode at step 300, and Saltwind Highway's three levels (Sunbreak Coast, Redline Canyon, Halo Skyway; a unit test keeps them equal to `LEVELS`).
- **Spec fixes (tests).** `shadow-banding.spec.ts` reads the renamed QA hooks (`__AURA_CUMULUS_DASH__`, `__AURA_SERPENTINE_SKY_RUN__`) and falls back to the old names; `hf432-live-d2.spec.ts` allows 600 s per DPR-2 screenshot (one took 503 to 561 s on software GL); `model-assets.golden.json` takes the reprocessed Lamplight Line and Shadowstep Gauntlet GLB hashes.
- **Docs.** Lesson R5 names `primitives.box({ material, instanceColors })`: the two colours multiply, so put the palette in one. `evidence/exposure-parity/README.md` no longer says every showcase game but one brought an environment on 4.5.0. `tools/remote-acr/README.md`: one SwiftShader game test takes 15 to 30 minutes, so a shard holds at most two.

## 4.6.0 (2026-10-29)

Fixes from the live-games and 4.5.0 audit (`docs/audits/live-games-4.5.0-audit-2026-10-29.md`), one branch per lane (`audit-fix/e1`..`e5`, `audit-fix/g01`..`g25`; lane reports in `docs/audits/lanes/`). This release carries the engine lanes E1 to E5 and 18 games: G01 to G09, G12 and G15 to G17. The other twelve games (Aura Links 3D, Bunker Zero, Glint Courier, Cross Hop, Gridlock Courier, Ion Circuit, Shadowstep Gauntlet, Lamplight Line, Saltwind Highway, The Bellkeeper's Walk, Duneglide, Cumulus Dash) get their fixes in 4.6.1; they run on the 4.6.0 engine meanwhile. All browser measurements are software WebGL2 on the remote runner; no real-GPU run has been made.

Two visual changes, read them before upgrading: hemisphere lights now light scenes that also have an environment, applied as sky over ground per normal; and a scene that adds a look at runtime next to an authored ambient light no longer gets the look's fill on top.

### Engine and rendering

- **A typo in a debug URL switch no longer stops the page mounting (engine).** An unknown `?aura3d-render=` or `?aura3d-bloom-fusion=` value used to throw inside mount (`RENDERER_MOUNT_FAILED QUALITY_OPTION_INVALID`) on every game. It is now ignored with a `QUALITY_URL_IGNORED` warning in `app.diagnostics().warnings`. Option values passed in code still throw.
- **`diagnostics().fps` measures presented frames (engine).** It was a constant 60 on the WebGL path. It is now the average over the frames presented in the last second, rounded to 0.01, and counts frames that games present through `app.step()` (renders in one task count once). Measured: Aura Slam 3D 0.26 (rAF 0.26), Shadowstep Gauntlet 0.03 (rAF 0.05).
- **The direct path blocks on more scene content (engine, rendering).** `quality: "auto"` now also keeps the HDR chain for BLEND or transmissive GLB materials, background images, effects added at runtime and custom post passes; content added after mount that needs the HDR chain remounts onto it. All 25 games take `hdr-msaa` before and after, so no live game changes path. `quality: "safe-basic"` warns what it does not render (`SAFE_BASIC_DROPS`).
- **New `app.screenshotAsync()` (engine).** It waits for pending `stepAsync()` calls and the in-flight frame, then re-renders and reads. `app.screenshot()` stays synchronous and warns `SCREENSHOT_DURING_ASYNC_FRAME` when called during an async frame.
- **A string `renderer.quality` is flagged (engine).** `"high"` and the other fixed tier names keep their behaviour and add a `RENDERER_QUALITY_STRING` warning, because a fixed tier applies to phones too; an invalid string adds `RENDERER_QUALITY_INVALID`. Use `"auto"` or `{ tier }`.
- **`info().render.triangles` counts triangles, lines and points (rendering).** It read 0. `app.nodes.remove` on a mounted group or look also removes its flattened descendants under `A3D_QR_COMPILER`.
- **Hemisphere lights light scenes that also have an environment (engine, rendering).** They were dropped next to an environment (as in 4.3.7). They are now applied per normal: sky colour on up-facing surfaces, ground colour on down-facing ones. A game that kept a hemisphere next to an environment gets brighter; per-game deltas are in `docs/audits/lanes/e2.md`.
- **A look added at runtime drops its fill next to an authored ambient (engine).** Before, the fill only yielded when the scene was compiled, so a runtime look swap lit the scene twice. The environment intensity knob also follows environments added at runtime.
- **SSAO is no longer reported as dropped for missing normals (rendering).** The S2 GTAO stage reads depth only. `diagnostics().post` now reports `dropped: []` on the four games that showed `ssao:normals`, and `stagesRan` lists `S2:gtao-4x4`.
- **New warning `CONTACT_SHADOWS_WEAK_KEY` (engine).** Contact shadows darken only the shadow-casting directional light. When that light supplies under the engine's minimum share of the direct light at the camera target, contact shadows barely show, and the warning says so. Spot and point lights are not masked, because the mask is marched along the sun and would draw shadows they do not cast.
- **Instanced nodes pick their sun cascade from where their instances are (rendering).** The pick used the node centre, so spread instances could fall outside their cascade. This shows only with the 4.3.0 shadow fit; the default fit already covered every caster, and the live games measured within 0.4 luma before and after. `app.diagnostics().shadows` reports `cascadeCount` and `skippedCascades` for the sun. The per-instance frustum cull and dense shadow-caster depth draws no longer allocate per frame (0 buffer creates after frame 1, from 3 per frame), and the dense caster count skips parked pool slots.
- **Animation, physics and API fixes (engine, animation, react).** `model()` and `instances.model` raise `OPTION_IGNORED` for keys they do not read. `primitives.*` no longer accepts transforms or colours silently. `playLayer` applies weight once, and a new clip on a layer replaces the old one (`fadeOutPrevious` fades it). Bone masks accept `exclude` (the subtree; exclude-only starts from the full body). `Clock.stop()` keeps the elapsed time and stays stopped, as in three.js. `physics.bindNodes` and scene physics keep a rotated body's orientation. Wide, flat cylinder and capsule primitives get a box collider of their visible size (before, the derived capsule threw). `AuraCanvas` updates the live app with `setScene` instead of remounting. A retarget worker that does not reply falls back to the in-process bake after 20 s. The shadow-proxy threshold counts live instances, not pool capacity.

### Games

- **Aura Slam 3D (G01).** Coloured crowd (spectator saturation 0.011 to 0.62), portrait framing (FOV 29.3 degrees, renderer owns the canvas size so the court stays on a 390x844 screen), see-through net, stand and floodlights at their real scale, a legal serve position, a fixed-step adapter so a match reaches the results screen, `?venue=` honoured on quick start, context-loss recovery and a coach card that no longer covers the court.
- **Apex Overdrive (G02).** The renderer draws everything the simulation holds (pools sized from measured peaks; draw calls 875-922 to 150-175 at 1280x720 with far-LOD traffic models), traffic faces forward, a title card, first-gesture audio, pause on a hidden tab, and assisted runs no longer set the best score.
- **Thermal Drift (G03).** Rebuilt as a finishable race on a fixed-step simulation, HUD timers on wall-clock time, touch controls on coarse pointers, rivals kept out of the lens.
- **Grid Dispatch (G04).** Fixed-step simulation with kerb-gated fares and scored shifts, AI rival cars that brake for the player, touch pads (four 64 px buttons), on-car cameras outside the car body, sky presets that change the lighting, a per-app asset manifest, and vehicle asset ids without brand names (`gridCruiser` and eleven more in `aura.assets.json`).
- **Iron Crown (G05).** Touch walking and action names fixed, SUPER gate, defence KO, stale result card and gamepad pause fixed, portrait framing of both fighters, WebP fighter atlases (36.2 MB to 16.5 MB).
- **Pip's Big Leap (G06).** Hazard and boss hits no longer lock Pip in place; A/D strafe instead of circling; Pip stays on descending lifts; touch pause button; fixed 60 Hz simulation; per-app asset catalog (page catalog 2.6 MB to 96 KB); bespoke GLBs 16.1 MB to 5.5 MB.
- **Aura Hoops 3D (G07).** Touch controls that show and work on phones, 5v5 copy, one-shot input, shot meter, team kits and squad picker, a menu that pauses play, a fixed step, a results card, and a chase camera kept clear of poles and floodlights.
- **Aura Diamond 3D (G08).** Real swing timing, game rules in a tested module, team kits, a fixed-step simulation, a lighter crowd athlete (3,809 triangles) and the bat re-attached after a park switch.
- **Aura FC 3D (G09).** Touch Lab, shootouts, slide tackles, penalties, golden goal and CPU scoring fixed; goal and net size, phone stick and camera, pause and crowd audio; the referee walks its patrol.
- **Slingshot Siege (G12).** Restart, pause, mute, range and level keys work again (input was updated twice per frame); mute is saved and drives the audio; the ammo dock counts shots used; pooled blocks reset their material and size on every level, and every piece of a level is drawn; result-card buttons work; parked pool nodes are hidden (395 draw calls on level 1 before); a per-route asset manifest replaces the shared catalog; Space no longer scrolls the page.
- **Craterline GP (G15).** Lit again after the 4.5.0 environment loss (`environments.neutral` 0.9, calibrated against 4.3.7); touch steering and pointer controls; medals by finishing place; rival pace and catch-up rebalanced; saved progress.
- **Chroma Roll (G16).** Lit again after the 4.5.0 environment loss (`environments.neutral` 0.8; model luma back to 94% to 100% of the pre-4.5.0 card); draw calls in play 160 to 22, programs 271 to 34, texture memory 110 MB to 34 MB with unchanged geometry; popups drain by id; the credit no longer covers the mute button.
- **Serpentine Sky Run (G17).** Lit again after the 4.5.0 environment loss (`environments.neutral` 0.9; lit-surface luma 80.8 on 4.5.0 to 159.6, 4.3.7 was 158.2); one failed frame no longer ends the session (it takes 30 in a row or a lost context); the QA hook is `__AURA_SERPENTINE_SKY_RUN__`; `renderer: { quality: "auto" }` replaces the deprecated fields.

### Docs, site and tooling

- **4.5.0 gate result, stated (docs).** The 4.5.0 benchmark gate passed 7 targets, failed 7 and had no data for 1; it fails on T1 (81 of 125 rows where three.js is better, limit 30). `evidence/vs-threejs/RESULTS-4.5.0.md` section 0.
- **Look-fill calibration, restated per game (docs).** The 4.5.0 entry said the no-HDRI looks stay "within about 5% of 4.3.7 ... inside the games". Measured at steady state the change ranges from +2.8% to +6.4% in the games captured before release (Aura Diamond Skyline 71.0 to 74.5, Lunar 82.8 to 86.1; Aura Hoops Shanghai 53.5 to 55.6, Orbit 109.4 to 113.3; Pip's Big Leap w6 108.1 to 111.1; Iron Crown Neo-Tokyo 31.4 to 33.4). Glint Courier reads +18% (25.0 to 29.5) because its hemisphere light now counts next to its ambient, not because of the fill. Aura Hoops' HDRI courts rise 5.6% to 8.1% and Aura Slam 3D, the one game with no environment, 13.6% (`evidence/exposure-parity/README.md`). The pre-fix Skyline reading is 71.0 to 2.6 in the game capture; the 68.7 to 5.9 in the look-fill test header was an earlier build. A 4.3.7 against 4.5.0 sweep of 39 paired targets in 19 games (`evidence/audit-fix/e5/wave2/sweep/table.md`) reads -2.6% to +18.0%, median +4.8%; above +10% are Glint Courier (+18.0%), Aura FC Glacier (+15.9%), Aura Slam 3D (+13.5%), Aura Diamond Dome (+12.0%) and Aura Links Neon Bay (2.03 to 2.26, a near-black frame).
- **Steady-state luma capture for every game and lighting variant (tests).** `tests/browser/game-luma-capture.spec.ts` covers all 25 live games and every park, court, course, venue, stage, world, theme and Grid Dispatch sky (64 targets, `tests/browser/game-luma-targets.ts`), logs a 3x3 region grid and the clipped fraction per shot, and runs in shell-safe groups (`--grep=@g1` to `@g8`). A unit test keeps the list in step with the inventory and with each game's variant ids.
- **New game-checks (tools).** `touch-input` warns when gameplay input is keyboard-only or a touch binding names no declared action (six games still fail it with the G01 to G09 branches applied, so it stays a warning); `lighting` warns on lights with no environment or look; `shared-catalog` warns when a game imports the repository-wide asset catalogue; `screens-fresh` warns when a card frame predates the latest minor release; `brand-identifiers` warns on a real brand name inside a shipped identifier such as a QA hook id; `upgrade-guide` counts unchecked items in the latest per-game upgrade guide.
- **`create-aura3d` downloads large template files on demand (create-aura3d).** The 28 template files of 256 KB or more (73.1 MB of GLB and WAV) leave the npm package; `template-assets.json` lists each with its size and sha256, and the CLI downloads the missing ones from the version's tagged source on GitHub (or `AURA3D_TEMPLATE_ASSET_BASE`), writing a file only when it verifies. `npm pack` goes from 101.1 MB to 24.5 MB unpacked before `dist/`. A failed download exits non-zero and names the files.
- **`aura3d check-deploy` warns on asset URLs the build does not carry (cli).** It scans the built JavaScript for `/aura-assets/` URLs with no file in `dist` and reports the count, the chunks and examples.
- **Bundle composition baseline (tools, evidence).** `tools/bundle-report/report.mjs` attributes every emitted JS byte to a package and folder through the sourcemap; `evidence/bundle/BASELINE.md` records the published 4.5.0 engine (a one-cube scene emits 42 files, 4,048 KB raw, 1,208 KB gzip, the same as the PBR viewer and the product-viewer template).
- **The browser test server serves what the deploy serves (tests).** `apps/*/public/aura-assets` resolves under `/aura-assets/`, and inside a bundled app entry `import.meta.url` is each module's own URL, so a port app that mounts its example (Shadowstep Gauntlet) finds the example's models. Captures of Iron Crown, Pip's Big Leap, Bunker Zero, Cross Hop and Shadowstep Gauntlet no longer need a `page.route` workaround.
- **Remote runner (tools).** `tools/remote-acr/run.sh` always stages `apps/common` and `apps/showcase-port-shared`, keeps subfolders in `PUBLIC_ASSETS` (shared textures under `Textures/`), and refuses shell metacharacters in `SPECS`.
- **"Built with Aura3D" credit stays off game controls (site).** The credit on the eleven renamed game pages picks a corner that overlaps no control, re-checks after the game mounts its controls and on resize, fades on the first key or pointer press, and carries `no-steer`. It sat over Chroma Roll's mute button and The Bellkeeper's Walk joystick. Pages pick it up on the next `node tools/showcase-port-pages/sync.mjs`.
- **Index posters and card copy (site).** The posters of Aura Slam 3D, Apex Overdrive, Grid Dispatch, Pip's Big Leap and Aura Hoops 3D, and the homepage hero frame, are rebuilt from the retaken 4.5.0 card frames. Card copy: Aura Hoops 3D is 5v5, Grid Dispatch has AI rival cars (no other players), and Apex Overdrive drops its vehicle count.
- **`showcaseStadiumSeats` bounds (assets).** The manifest listed the mesh-local box [43.8, 153.0, 29.0]; it now lists the scene-space box with the GLB's root matrix applied, [33.7, 45.8, 144.1].

## 4.5.0 (2026-10-28)

A release with two visual changes: the default render path and the exposure calibration. Read both before upgrading. All timings below are software WebGL2 on a remote runner; no real-GPU run has been made.

Benchmark gate at 4.5.0: 7 PASS, 7 FAIL, 1 NO-DATA; it fails on T1 (81 of 125 rows where three.js is better, limit 30). `evidence/vs-threejs/RESULTS-4.5.0.md`.

- **Visual change: `createAuraApp` takes `quality` and picks a cheaper render path for plain scenes (engine, rendering).** `quality: "auto" | "production" | "safe-basic" | "cinematic"` (default `auto`). A scene with no post-processing, output options, transmission or custom shader draws in one pass to the canvas; every other scene, and `quality: "production"`, uses the HDR chain exactly as before (the production call sequence is unchanged and covered by `render-path-selection.test.ts`). `app.diagnostics().renderPath` and its reason say which one ran. `setOutput` on a direct-path app now warns instead of silently doing nothing. Measured on the cube scene: steady frame 42.9 ms to about 6 ms, first frame 954 ms to about 450 ms, 2 draw calls to 1.
- **`preserveDrawingBuffer` can be requested and is on for capture pages (engine).** In 4.3.7 the renderer profiles listed `preserveDrawingBuffer: true` but the value never reached the WebGL context, which was always created without it. 4.5.0 adds a `preserveDrawingBuffer` option to `createAuraApp` and turns it on for `?capture=1` and `?qa=1` pages; every other page keeps the 4.3.7 behaviour. `app.screenshot()` now re-renders before reading, so screenshots and the stock `check-deploy --browser` black-frame check work on any page. If you read the canvas yourself outside a render call, pass `preserveDrawingBuffer: true` or use `app.capture()` / `app.screenshot()`.
- **Bloom fuses draws without adding fill on the `auto` and `cinematic` paths; `renderer.bloomFusion` selects the mode (engine, rendering).** `bloomFusion: "separable"` (default) folds the bright extract into the level-0 downsample, sums the mips in one pass and folds the last upsample into the composite, and blurs mips 3 and 4 in 2-D only within a tap budget: the PBR viewer drops from 33 to 25 draw calls with frames within 0.001/255 mean and 1/255 max of `production` in three remote runs, and frame time at parity with `production` within runner noise (strictly lower is not established). `bloomFusion: "fused-2d"` (opt-in, also `?aura3d-bloom-fusion=`) blurs mips 1 to 4 in 2-D as well (23 draws) and costs 45% to 52% more frame time on software WebGL2, so it is off until a real-GPU run exists. An invalid value throws. `app.diagnostics().renderPath.bloomFusion` reports the mode that ran and says `off` when no fused pass can run (`production`, `safe-basic`, or no bloom). `quality: "production"` keeps the separable chain unchanged.
- **Per-frame cost (engine, rendering).** The GL error check runs on the first frames, after resource changes and every 60th frame (every frame in `strict` and `?diag=1`), the default lighting probe builds faster with bit-identical output, and per-frame report objects are built on read. See the next entries for the second round of cuts.
- **Per-frame JS memoisation and allocation cut on the direct path (engine, rendering).** Program keys, the registry's active list, the derived core-output-off flags, the page-URL flag and shadow lookups, and the WebGL2 state-cache bookkeeping no longer rebuild or re-serialise what has not changed. On the cube scene this cut allocation from 385 KB to 235 KB per frame and CPU in `frame()` from 0.17 to 0.12 ms in the deterministic budget test (`frame-submission-budget`). The remote A/B on software WebGL2 did not reach the 0.5 ms target for the cube frame (1.5 to 1.1 ms gate figure, 1.0 to 0.8 ms settled); `evidence/vs-threejs/wp5-frame-submission.md` has the profile and the floor.
- **Shadow cascades no visible item can sample are skipped, and the program warm stops compiling variants nothing draws (rendering).** On `auto` and `cinematic` only (`production` still draws every cascade), the game-loop scene goes from 38 to 20 draws and from 6 to 4 programs, and the skinned character from 8 to 4 programs, with `production` pixels byte-identical on both frames. Frame time did not improve on software WebGL2 (both scenes are fill-bound there). See `evidence/vs-threejs/wp7/README.md`.
- **Dense instanced shadow casters draw depth in one call per node per cascade (rendering).** Nodes with 1,024 or more instances that use the engine's instanced shadow proxy go from batches of 64 to one instanced depth draw per cascade: the 10,000-instance forest goes from 569 to 11 draws, pixel-identical on the remote runner. A leak in the vertex-array eviction index (one empty set per disposed instance buffer) is fixed. Opt out with `__A3D_DENSE_DEPTH_DRAWS__ = "off"`.
- **Shadow PCF tap tiers are opt-in (rendering).** `?shadowtaps=32|16|8` caps the kernel length of the forward shadow filter; `?qualitytaps=on` maps the quality tier (low 8, medium 16) and `?densetaps=on` sends scenes with 8,192 or more shadow-casting instances to 8 taps. Nothing changes unless one is set. Measured on the 18,000-instance forest the 8-tap tier changes the frame by 0 to 2% on software WebGL2 (the kernel is already 9 taps) and differs by up to 9/255 at penumbrae, so no tier is applied by default.
- **Time to first frame of the cube (rendering).** The analytic floor probe is built and turned into its equirect without per-texel work, and the baked default probe decodes after the first frame has been submitted (a 3 s timeout, and no wait where no renderer exists). Settled frames are bit-identical (SHA-256 equal on all 15 loads). On software WebGL2 through the unbundled dev server, `createAuraApp` to first frame went from 407-491 ms to 209-252 ms and navigation to first frame from 755-873 ms to 596-649 ms. The 500 ms target holds for the first and not for the second: about 390 ms of navigation is the dev server loading the module graph. The deferral of the baked probe showed no measurable difference in that harness. See `evidence/vs-threejs/wp8-first-frame.md`.
- **Exposure gaps against three.js are attributed, not calibrated (docs, tests).** Remote ablations of the cube, PBR viewer and forest scenes trace each difference to the benchmark sources or documented defaults; no engine change was made. See `evidence/exposure-parity`.
- **Options that were accepted and ignored now say so (engine).** `primitives.*`, `instances.*` and `interactions.*` raise an `OPTION_IGNORED` diagnostic, naming the valid keys, for an option they do not read (in `app.diagnostics()`; strict mode throws). `primitive()` now forwards `renderOrder`, `frustumCulled`, `layers`, `userData`, `rotationOrder` and `quaternion`, which it used to drop. `interactions.orbit` accepts a node name or a world point plus `position` and `autoRotate`.
- **Instancing at scale (engine, rendering).** `setInstanceTransforms(typedArray)` is the per-frame path (about 0.3 ms of CPU for 18,000 instances), unchanged instance buffers skip the upload, and large instanced draws send only the instances inside the camera frustum. Dense shadow-casting instanced nodes (1,024 or more instances of a builtin primitive) use a coarser shadow stand-in, so their shadows are more faceted; opt out with `shadowproxy=off`. The 10,000-instance forest now completes on software GL in about 4 minutes (it did not finish before); it is still 3.3x to 3.9x the frame time of the same scene in three.js there.
- **Animation layers, root motion, retargeting and two-bone IK work from the root with receipts (engine, animation).** Fixes found on the way: `playLayer` no longer activates its clip as a base action (masks leaked onto the whole body), `mask: { humanoid, exclude }` is honoured, `addClipsFrom` accepts a model node handle or id, and the retarget worker falls back to an in-process bake when it cannot start. See `docs/api/animation-root.md`.
- **Root physics collision for box, sphere and capsule bodies has a receipt (engine).** A bare capsule or cylinder physics spec now gets a collider that spans the visible size; `physics: { bindNodes: true }` makes stepping `app.physics` move the visible nodes.
- **Scene kits and effects have pixel receipts (engine).** Nine scene kits and the ambient-occlusion, colour-grade, vignette and depth-of-field effects have software-WebGL2 receipts. `effects.contactShadows` produced identical frames in 4.3.7; it is now a real screen-space contact-shadow mask (next entry). Three kits reported problems against their own defaults (particle readiness gate, the solar-system sun check, neon-tunnel ring count) and are fixed; the built-in humanoid GLB is no longer rejected as an unsafe URL. See `docs/agents/effects-and-scene-kits.md`.
- **`effects.contactShadows()` builds a screen-space contact-shadow mask that forward lighting samples (rendering).** It replaces the interim lowering to the ambient-occlusion pass. The mask is built from scene depth before the forward pass, marched along the sun direction, and multiplied into the visibility of the shadow-casting directional light only (an absent mask is exactly 1.0). It needs a directional light with `shadow: true` and a shadow caster: with a spot or point light only, or none, the effect renders nothing, `diagnostics().shadows.contactShadows.unavailable` says why and one warning is logged. Orthographic cameras are supported. The glTF extension variants (clearcoat, transmission and similar) do not sample the mask, and a blocker deeper than twice the march length is ignored by design. Receipt `evidence/receipts/effects-contact-shadows/4.5.0.json` (software WebGL2, 600x400): the near-base floor darkens where the mask acts, the far floor and the spot and no-caster pairs are unchanged, and no ambient-occlusion pass is requested. Where the shadow map already shadows the receiver the mask adds little; the large effect is in the scene where the subject is outside the shadow map.
- **`@aura3d/react`: `AuraCanvas` renders its children and keeps its app across parent re-renders (react).** Before, `useAuraFrame`, `useAuraApp` and `<Model suspendOnLoad>` inside it never ran and the app was recreated on every parent render. The package stays experimental; mount, cleanup and StrictMode have not run in a browser.
- **`aura3d migrate three`: fidelity is tested and reported (cli).** Every `exact` row names a fixture that runs against real three.js; 48 rows are exact (21 before), 150 approximate, 47 none and 0 pending (3 before). 14 math rows (`Vector2/3/4`, `Matrix3/4`, `Quaternion`, `Euler`, `Color`, `Box3`, `Sphere`, `Plane`, `Ray`, `Frustum`, `Triangle`) became exact by pointing at the new mutable subpath below; at option sites the codemod still emits the hex string or tuple.
- **New `@aura3d/math/three` subpath: mutable, three.js-shaped math (math).** `Vector2/3/4`, `Matrix3/4`, `Quaternion`, `Euler`, `Color`, `Box3`, `Sphere`, `Plane`, `Ray`, `Frustum` and `Triangle` mutate in place, return `this`, take target out-parameters and return `null` on a miss, with `fromImmutable` / `toImmutable` to cross to the immutable `@aura3d/math` classes, which are unchanged. 453 method-level goldens taken from three@0.185.1 back `tests/unit/math/three-compat-parity.test.ts`. See `evidence/vs-threejs/wp2-math-compat.md`. Fixed on the way: `Clock.start()` resets elapsed time, step tracks return the key's own value at its keyframe time, `ShapeGeometry` drops the repeated closing vertex, and `SphericalHarmonics3.getBasisAt(normal, target)` fills its target.
- **Capability audit and gates (docs, tools).** The audit's `Proof` column names the receipt or test behind each `shipped` row, and `node tools/receipts/check.mjs` fails a missing proof and lists receipts to regenerate when the minor version moves. `tools/docs-codeblocks` typechecks the effect, scene-kit and genre-kit examples and now resolves `@aura3d/engine/physics`. The benchmark gate is `tools/bench-vs-threejs/gate.mjs`.

- **Look presets with no HDRI keep their brightness (engine).** `night-city`, `polar-night`, `neon-arcade`, `space` and `underwater` used to be lit by the implicit neutral-room fill; they now carry an explicit `environments.neutral` fill (`AuraLookV0Expansion.fill`, `preset: "neutral"`, intensity 0.85 for the three night looks, 1.0 for `space`, 0.65 for `underwater`, calibrated on steady-state captures), so their mean luma stays within about 5% of 4.3.7 in the standard look scene; in the games measured at steady state it reads +2.8% to +6.4% (per-game numbers in the 4.6.0 and 4.6.1 entries). The first cut used the baked `night`/`studio` probes, whose diffuse irradiance is about 30x (night) and 0.8x (studio) of the neutral room: they read right on the first frame, while the analytic neutral floor was still bound, and dropped to near black once the baked probe loaded (Aura Diamond 3D Skyline 71 to 2.6, Hoops Shanghai 53.5 to 5.7). Like the implicit fill it replaces, the fill is dropped when the scene authors a `lights.ambient`. The other ten presets bring an HDRI and are unchanged.
- **Visual change: a scene that authors its own lights and no environment is now lit by those lights only (engine).** A directional light of intensity I on a Lambert surface of albedo A gives `A * I / PI`, ambient gives `A * I / PI`, and a hemisphere light gives `A * mean(ground, sky) * I / PI` (three.js r185's value on a horizontal normal; up- and down-facing surfaces differ by half the sky/ground gap). Before this, the scene category's implicit studio/daylight environment was stacked on top of the authored lights, which made the same nominal lights 2x to 13x brighter in linear light (measured on software WebGL2: one grey plane, directional intensity 1 gave linear 0.434 against three.js 0.069; the skinned-character bench scene read mean luma 192.5 against three.js 144.0). Scenes with an `environments.*` node, scenes with no lights at all, and scenes with a light probe are unchanged. To get the old fill back, add `environments.studio()` (or any `environments.*`); to brighten or darken the whole frame, set `output: { exposure }` on `createAuraApp`. Hemisphere lights now contribute in this mode (they were dropped before).
- **Ambient occlusion and depth of field read real depth (rendering).** `createRenderTarget` gave RGBA32F colour targets linear filters, which makes them texture-incomplete until `OES_texture_float_linear` is enabled, so the v2 post chain's view-space depth read as zero: ambient occlusion darkened the frame by a constant factor with no crease structure and depth of field read the same zeros. `renderTargetSampleFilter` enables the extension and falls back to NEAREST for RGBA32F without it; RGBA8 and RGBA16F are unchanged, and scenes that never create an RGBA32F target are unchanged. This is an intended change to `quality: "production"` output, for scenes with ambient occlusion, god rays, depth of field, TAA, motion blur or auto-exposure.
- **`WEIGHTS_0` rescaling of rounding noise no longer logs a console warning (assets).** Skin weights whose sum is within 5% of 1 (export rounding on unmodified assets; the three.js Soldier has 52 vertices up to 2% off) are renormalized silently with one `console.debug` line per primitive; real defects (degenerate or badly scaled weights) still warn.

## 4.3.7 (2026-10-28)

A CLI feature release. `@aura3d/cli` gains a browser pass for `check-deploy`; the engine and the other packages carry no runtime change from 4.3.6 (their version, README and doc-path updates only).

- **`aura3d check-deploy --browser` loads the built site in a headless browser (cli).** It serves `dist` from a local static server with no SPA fallback, opens each route (`/` by default; repeat `--route /play/`), and fails on a 4xx/5xx response, a request that did not complete, an uncaught exception, a console error, or a `data-aura3d-error` boot error on `<body>`. A missing favicon is a warning only. Playwright is resolved from the project being checked (`npm i -D playwright`), so projects without it keep the static check. `--browser-timeout` and `--browser-settle` tune the wait. Tested against real Chromium (clean site, broken site, boot error, multi-route, CLI exit codes).
- **The four retired V2 game builds are deleted from the repository (site).** `/apps/showcase-{roadster-rush,heatsink,teleoperator,top-tennis}-v2/` keep answering with a permanent redirect to the current game; the folders, the V2-only camera spec and the V2 entries in the smoke tests and stage scripts are gone.
- **The troubleshooting guide no longer names versions that cannot be installed (docs).** The build-error, plane-subdivision, shader-failure and context-loss entries describe current behaviour only.
- **Measured comparison and agent-trial records are added under `evidence/` (not shipped).** A complete game written twice (271 authored lines on Aura3D against 373 on plain three.js, one author, one small game, software WebGL2) and a cold-start trial of fresh agents on the same task. They stay internal; the site and READMEs make no agent-speed claim.

## 4.3.6 (2026-10-27)

A documentation and site release. The published packages carry no runtime change from 4.3.5; their READMEs (the npm pages) and one source comment are updated.

- **The site and docs lead with what Aura3D ships (site, docs).** The homepage hero is now "A lit 3D product in 10 lines of TypeScript", shown next to the matching three.js app (38 lines before orbit controls). Both scenes are in `tools/bench-vs-threejs/tagline/` and were built and rendered on the remote runner against the stock `create-aura3d` product-viewer scaffold (`evidence/vs-threejs/tagline-check/`). The comparison page is now "Why Aura3D over three.js"; the README, the engine, create-aura3d and cli npm pages and the feature guides say what each gives you versus assembling it yourself. `docs/comparisons/threejs-positioning.md` holds the claim table and the evidence for each number; `docs/comparisons/aura3d-capability-audit.md` labels every capability shipped, partial or experimental.
- **Homepage code samples compile again (site).** The SDK and typed-asset samples used `orbitCamera`, `environment.studio` and `createAuraApp({ target, scene: [...] })`, none of which exist. They are replaced by the verified hello-world and hero scenes.
- **`check-deploy` is described as the static check it is (site).** The homepage said it loads a route and reports failed requests and console errors. It checks the build output against the asset manifest (missing hashed assets, unreferenced files in `dist`) and, with `--release`, the licence and quality gates.
- **References to releases that can no longer be installed are gone (site, docs, npm pages).** The create-aura3d npm page no longer talks about 4.0.x, `llms.txt` no longer carries the 4.1.2 build warning, `docs/project/migration.md` no longer sends people to the retired `@aura3d/three-compat` package, `docs/agents/api-surface.md` no longer lists the live scatter helpers as deprecated, and the guides for 2.0, 4.0 and 4.1 moved to `docs/archive/`. Version stamps across `docs/` are restamped or dropped.
- **The three "V2" game builds redirect to the current games (site).** `/apps/showcase-{roadster-rush,heatsink,teleoperator,top-tennis}-v2/` answer with a permanent redirect to the game they replaced and are out of the inventory, the sitemap and `llms-full.txt`. The live game count stays 25.
- **New social card and site checks (site).** The card carries the new headline. `marketing/scripts/check-site.mjs` now fails on old release numbers, version-numbered build names, deprecated APIs in code samples and unbacked `check-deploy` claims, and `tools/site/scan-live-site.mjs` runs the same rules against the live site.

## 4.3.5 (2026-10-26)

- **`app.effects.runtime = "off" | "on"` switches runtime-spawned effects per app (engine).** With `"off"`, `effects.burst`, `effects.spawn`, game effects and impact presets create no particles; the camera and light feedback still run, authored scene effects are untouched, and the library default stays `"on"`. The URL's `?vfx=on` and `?vfx=off` override the app either way, and `window.__AURA_VFX_DEBUG__` (`?vfxdebug=1`) still lists live emitters. Tests: `tests/qr/prd07/unit/runtime-effects-switch.test.ts`.
- **Runtime effects are off by default in Aura Links 3D, Aura FC 3D and Iron Crown (games).** The cause of the floating yellow/white and blue/gold bubbles the owner sees on a real GPU is still unproven. Open any of the three with `?vfx=on` to re-enable the effects for diagnosis, together with `?vfxdebug=1`. Aura Hoops and Aura Diamond also use runtime effects (hit sparks and bursts); no bubbles were reported there, so they stay on.
- **Camera-following weather sprites (snow, rain) are capped on screen and fade near the lens (engine, rendering).** They have a world-space size, so a flake passing 0.3 m from the camera projected to a disc of about 390 px (rain streaks about 290 px). Snow is now capped at 1.55 percent of the viewport height (14 px at 900 px), rain at 4 percent, both fade out under 1 m, and `VOLUME_SPRITE_LIMITS` and `volumeSpriteScreenSize` (the CPU model of the vertex math) carry the numbers for rain, snow, marine snow (8 px) and dust motes (8 px). Aura Links 3D, Aura FC 3D and Iron Crown do not enable any weather or dust volume (their looks carry none, and their light cones are beams), so this does not explain the owner's bubbles in those games; it protects every game that does use weather. Tests: `tests/unit/rendering/volume-sprite-limits.test.ts`.
- **Correction to the 4.3.4 note on point sizes.** SwiftShader reports `ALIASED_POINT_SIZE_RANGE` as [1, 1023], so the explanation that software GL hides oversized points was wrong. The 4.3.4 on-screen cap (12 percent of the render height) is a safety net only and does not shrink 20 to 60 px bubbles.

## 4.3.4 (2026-10-26)

- **Particles and points can no longer grow into screen-filling discs on real GPUs (engine, rendering).** SwiftShader clamps `gl_PointSize` tightly, while real GPUs (ANGLE/Metal) allow very large point sizes, so a size-attenuated point that passed close to the camera, or had a large authored size, drew as a giant soft disc. Attenuated `points()` are now capped at 12% of the render height with a near cull, fixed-pixel points at 256 px, and billboard particle batches default to a 10% screen cap (`DEFAULT_PARTICLE_MAX_SCREEN`) and drop any particle behind the camera. Unit tests mirror the vertex math and pin the shader source.
- **Links golfer: the right (trail) arm is drawn in front of the torso, not inside it (games).** An offline sweep (`tools/aura-athletes/links-arm-sweep.ts`, `links-arm-visibility.ts`, `links-arm-render.ts`: the game's own swing solve through the shipped golfer GLB, CPU-skinned, four views) showed the arm lengths were always right but the right arm lay half inside the rebuilt jersey torso in the putting stroke and the backswing/downswing (only 8 to 37 percent of it visible from the best side), which read as a shoulder stub with no arm. The trail-arm solve is pinned by the club (palm plus shaft angle), so its elbow could not move; the drawn right arm now reaches the same grip point through a free elbow (`ARM_POLES`, pointing forward and down like the lead arm) while the club still follows the exact solve. Worst visible fraction over every phase went from 0.19 to 0.54 (right) and 0.57 to 0.76 (left), putting from 0.55 to 0.77. New `tests/unit/aura-links-3d/arm-sweep.test.ts` sweeps every phase and club and the aim yaws and fails on a collapsed, detached or hidden arm. The aim yaw cannot collapse an arm: the arms are solved in the golfer frame and the aim only rotates the whole node.

## 4.3.3 (2026-10-26)

- **The Hoops, Diamond, Links and FC athletes have a neck again (games).** The shared torso-tube rebuild closed the collar under the chin, which left the head floating 5 to 7 cm above the shoulders in every clip. `tools/aura-athletes/add-neck.ts` appends a short skin tube from inside the collar into the base of the head (Chest to Head weight ramp, skin colour); it only adds vertices, so palm points and head-bone positions are unchanged and every shipped clip still stretches at most 1.6x.
- **Aura Diamond 3D: the batter stands and swings like a baseball hitter, not a barbell across the head.** The grip was right but the pose was not: the bat lay at 30 degrees across the back of the head with the arms straight out. The ready stance is now a real one: feet a little wider than the shoulders, knees bent, weight on the back leg, chest turned toward the plate, head turned to the pitcher, hands together 20 cm in front of and above the rear shoulder, rear elbow out at shoulder height, bat upright (67 degrees) and leaning back over the rear shoulder (never closer than 25 cm to the head). The swing runs load (hands back, front foot lifts, bat 50 degrees), stride (foot lands), slot (hips and chest open first, hands lead, barrel lags), contact (bat level in front of the front hip, any pitch within reach), through and a high finish with the bat wrapped over the front shoulder. Hand targets are interpolated in the turning chest's own frame and kept off the shoulder and inside the arm's reachable cone, so no elbow folds. Legs are IK-planted (`legBones` in `src/batter-pose.ts`) with a front-foot stride; the walk-up still plays the clip. `tests/unit/aura-diamond/batter-pose.test.ts` asserts the pose (bat elevation 55 to 80 degrees in the stance, barrel above hands and rear shoulder, 8 cm head clearance, both hands on the handle). Evidence: `evidence/aura-diamond-3d/bat-fix/pose/`.
- **Grounding sweep of every game for the Hoops "origin as centre" bug (games).** `tests/browser/fit-grounding-sweep.spec.ts` loads all 25 live games on the remote runner and lists every runtime node with its position and drawn box; the static `fit-grounding` check covers the literal pattern. Found and fixed beyond Hoops: the Aura FC ball (a fitted model placed at its centre height, so it rolled 11 cm above the pitch; the node is now placed so its centre is the sim ball whatever its spin), the Aura Links golf ball (resting 5 cm above the turf), the Aura Diamond ball (about 7 cm high at rest and on the ground) and the Cumulus Dash rolling boulders (a 3.8 m fitted rock drawn 1.9 m above the road, pivoting about its base). Checked and left as they were: Slingshot Siege, Pips' Big Leap, Bunker Zero, Iron Crown, Top Tennis, Teleoperator, Drift and Deliver, Shadowstep Gauntlet and Last Train (their actors already stand on their floor).
- **`game-checks` gains `fit-grounding`.** It flags fitted (`scaleMode: "fit"`) models placed at half their height (the Hoops origin-as-centre bug) and models moved by a constant equal to half their height; the Hoops ball rack and trophy case and the Diamond ivy trophy no longer hover.
- **Particle emission and life are proven frame-rate independent (test).** `tests/qr/prd07/unit/emitter-frame-rate-invariance.test.ts` runs the CPU emitter and the runtime effect system at 30, 60, 120 and 144 fps and asserts the same particles per second for a continuous emitter and the same peak with nothing alive past the design life for every one-shot preset. The emitter already used time-based emission with fixed sub-steps; frame-rate dependence is not the cause of the floating bubbles.
- **Impact-preset particles have a maximum on-screen size (engine, rendering).** `app.effects` presets now carry `maxScreen`, the largest particle diameter as a share of the viewport height (5% by default, 6% for aura-burst, 12 to 20% for explosions and flashes), clamped in the particle vertex shader so a soft glow disc can never grow into a bubble at any distance, resolution or pixel ratio. Authored `effects.particles` nodes accept `maxScreen` too; absent or 0 leaves them uncapped.
- **Dev diagnostics for effects that outlive their design (engine).** A runtime emitter still emitting 5 s after it was spawned reports `VFX_UNSTOPPED_EMITTER`, and more than 24 runtime particles alive 3 s after the last spawn report `VFX_LINGERING_PARTICLES` (both appear in the effect diagnostics report; one-shot presets never trip them). On a live page, `?vfx=off` drops every runtime-spawned effect (to show whether floating dots come from impact effects or from the scene) and `?vfxdebug=1` publishes `window.__AURA_VFX_DEBUG__()` with each live runtime emitter, its age and particle count. Note: the production frames read at DPR 1 on the software-GL runner (Links, FC, Iron Crown idle) showed no bubble columns; the owner's real-GPU frames did, so the source on a real GPU is still unconfirmed.
- **`tools/real-gpu`: capture the live games on a real GPU.** Every earlier visual check ran on software GL, which hid the real-browser regressions of 4.3.0. `tools/real-gpu/run.sh` (and `capture.mjs`, per-game `scenarios.json`) opens production in Chrome at DPR 2, probes the WebGL renderer string, refuses to run on SwiftShader/llvmpipe, and writes screenshots plus `report.json` (console and page errors, failed or 4xx requests). It runs on a Mac or on a GPU VM; see `tools/real-gpu/README.md`.

## 4.3.2 (2026-10-26)

- **The rebuilt Hoops, Diamond and Links athletes lose the shoulder balls and dark arm bands.** The arm and sleeve tubes of the 4.3.1 rebuild (and of the FC rebuild tool) were wound inside out, so the engine drew their inner faces dark: the "elbow band" and dark sleeves. The tubes are now outward-facing, the shoulder spheres are gone (the Aura FC striker and goalkeeper get the same fix plus a clean torso tube in place of the ragged Meshy shell, `rebuild-arms.mjs --taper --cap-sleeves --cap-radius 0 --torso-tube`), the arm and sleeve roots taper into the torso so no rim shows, and the shoulder slopes smoothly into a short sleeve. Hands stay within 1 cm of the previous palm points.
- **Teleoperator renders again.** The four generated building models were never admitted in `aura.assets.json`, so the production build did not copy them (404 live) and `auraApp.ready()` rejected, leaving the 3D canvas black in 4.3.0 and 4.3.1. They are admitted now, both Teleoperator variants fall back to plain boxes if a building model is unreachable and no longer stop the simulation when `ready()` fails, and a new `deployable-assets` game check fails when a game references a `/aura-assets/` model the build would not copy.
- **The 4.2.0 shadow and post behaviour is the default again (hotfix, real GPUs).** Aura Slam rendered dark with dense stripes on a Mac GPU after 4.3.0 while software WebGL2 looked fine, so everything 4.3.0 changed on that path is switchable and off by default: the cascade fit (casters widen the ortho, camera near/far as given), the oversize-caster skip, instanced casters through the attribute buffer (`__A3D_SHADOW_FIT__ = "current"` or `?shadowfit=current` opts in; the 4000 m sky dome in Shadowstep Gauntlet needs it), and the linear-light vignette in the OUT stage (`__A3D_LINEAR_VIGNETTE__` or `?linearvig=1`). A large flat floor is never an oversize shell. Legacy mode keeps the 4.2.0 depth shader source and program keys, so frames match 4.2.0.
- **The OutputPass HDR route for post chains is opt-in again.** 4.3.0 sent chains made of only bloom and tone mapping through a new rgba16f target and the shared OutputPass; it was proven on software WebGL2 only and real GPUs rendered some scenes dark (Teleoperator black, Aura Slam dark). The fused present of 4.2.0 is the default again; opt in with `globalThis.__A3D_HDR_OUTPUT_PASS__ = true` or `?hdrout=1`. The route also requires `EXT_color_buffer_float` or `EXT_color_buffer_half_float` on a real WebGL2 context. Linear-light vignette, one tone map and the 4.3.0 luma numbers on the fused path are unchanged.
- **`tests/browser/shadow-banding.spec.ts`** captures every sun-shadow game (and the live Aura Slam page) at DPR 1 and 2 on the remote runner; `tests/browser/shadow-banding.config.json` lets it drive the production URL. Software WebGL2 did not reproduce the real-GPU stripes: the frames are the evidence, the stripe number is a smoke check.
- **Hoops: the athletes no longer hover 0.96 m above the floor, so the hand is on the ball.** The athletes and the ball are `scaleMode: "fit"` models, which the renderer grounds on their lowest point, but the game placed them as if their origin were their centre (`y + 0.96`, and the ball at its centre height), so every player was drawn a metre above his ring, shadow and the bouncing ball and the ball bounced a metre below the drawn hand in every pose (the probes read the bones in the model's own space, so they agreed with themselves, not with the screen). Athletes now sit at floor height, the ball node is placed so its centre is the sim ball whatever its spin, and the dribble probe now projects the drawn palm and the ball through the live camera (`tests/browser/hoops-dribble-screen.spec.ts`, `?diag=1&qaStep=1`).

## 4.3.1 (2026-10-26)

- **Teleoperator: `showcase-teleoperator-v2` gets the generated buildings, and the shuttle pod holds up in every camera.** The four building models now line the v2 street too. The pod's window openings are filled with one dark tinted cabin box in place of the generated seats and inner walls, and the Roof LiDAR and Bumper cameras, which sat inside the taller pod and showed its shell polygons, now use pod-specific offsets (`PLAYABLE_FLEET.waymo.cams`) in both variants. Verified on the remote runner in all four cameras for `showcase-teleoperator`; `-v2` renders nothing in that harness even on 4.3.0's source, so it is unseen. Evidence: `evidence/teleoperator/art-pass/`.

- **Impact presets are one-shots that use their own life, size and spread; no more floating bubbles (engine).** `app.effects.spawn("spark")` and every other named preset started a continuous emitter, and both `spawn` and `burst` dropped the preset's life, size and spread, so each hit spark, dust puff, ring and aura burst lived 1.2 to 2.4 s as a 5 to 14 cm glowing disc: the gold, blue, yellow and white bubbles over Iron Crown and FC. Presets now burst once with their own parameters (`scale` multiplies size); only an authored spec object loops. Attenuated `points()` no longer applies the device pixel ratio twice (2x too large at DPR 2). Contract in `docs/api/vfx-presets.md`, lesson R15.
- **Aura FC 3D: the ball moves like a football.** Passes and driven passes launched at 20 to 28 degrees (median apex 1.28 m), so every pass was a bouncing lob. They are now weighted ground passes (2 to 4 degrees, speed from the receiver's distance), with quadratic air drag, a rest threshold for hops, dt-correct Magnus curl and an orientation that rolls v/r about the axis perpendicular to travel (quaternion, exported as the engine's ZYX Euler). Free-ball physics moved to `game/ballPhysics.ts` with measured-trajectory tests.
- **Game effects are one-shot bursts and no longer shake the camera by themselves (engine).** `createGameEffects` forwarded every hit, kick and goal to `app.effects.spawn`, a continuous emitter that was never stopped: each event left a fountain running at its spot (26 live particles after 0.2 s grew to 190 after 3 s from four effects). That was the white and yellow clusters scattered over the FC pitch. Bound game effects now stop each emitter when the effect's duration is over (`update()`), and pass `camera: false` so the preset shake no longer stacks on game feel. The trauma layer gains `maxTrauma`. FC: shake only on goals, tackles and the woodwork (rotation under 0.5 degrees, settled in under 0.4 s), no shake on passes or shots, `?shake=0` and reduced-motion switch it off, smaller bursts, dust on the turf.
- **`createTwoHandGrip` and `measureGrip` in `@aura3d/engine/game`: a bat, club, racket or staff held in both hands.** The Aura Diamond batter solver is now a library kit: two-bone IK for both arms onto grip points `gripSpread` apart on the object's axis, the elbow orbit and forearm twist that roll the object onto the wanted direction, hand-off (`release` lets the top hand go and relax), left-handed mirror, deterministic `step`/`state`/`reset`, bones for the engine (`twoHandGripBonesForEngine`: objects, not tuples), and ZYX/XYZ quaternion conversions (route nodes use ZYX). `measureGrip` reports knob-to-bottom-palm and top-palm-to-axis per phase (<= 0.06 m, 0.08 m follow-through) and `handCentroid` measures against the CPU-skinned drawn hand. Aura Diamond runs on the kit with its numbers unchanged (a golden test replays 112 recorded solves to 1e-12). Docs: `docs/api/motion-two-hand-grip.md`, recipe 7, lessons M17.
- **Hoops dribble: the ball bounces under the hand, in every pose.** In the owner's 4.3.0 frames the ball sat on the floor about 0.4 m beside the handler while the hand hung at hip height. The ball now always rides the palm as drawn (also when the athlete is not in a dribble pose), its XZ is the palm's XZ (a runner's ball lands ahead along travel by at most 0.10 m, never beyond 0.25 m from the palm), the standing handler crouches 0.36 m with deeper waist bend so the palm reaches 0.5 m at the bounce, and the running profile lowers the palm to about 0.54 m. `measureHandBall` now enforces ball-under-hand (XZ), palm touching the ball at the meet, palm height at the floor contact and maximum XZ offset, for standing and running (`RUNNING_HAND_BOUNCE_LIMITS`).
- **Bunker Zero enemies face the player, and the library has `faceTowards`.** Every enemy was drawn with its back to the player: the sim yaw treats -Z as forward and the Meshy GLBs look down +Z, so each actor was exactly 180 degrees off. `@aura3d/engine/game` now exports `faceTowards`, `yawToFace`, `facingError`, `visualHeading` and `wrapAngle` (a per-model forward axis plus a turn rate; `docs/api/motion-facing.md`). Bunker Zero declares each model's forward axis, turns enemies toward the player at a limited rate, and the alert state now faces the player as well. A remote probe stages each enemy kind in front of the player and prints the angle between where it looks and the player.
- **The Hoops, Diamond and Links athletes are rebuilt, not patched.** The 4.3.0 repair gave stretched triangles their own rigid vertices, which passed the numeric check but left white hairline tears on the shorts and shoulders. `tools/aura-athletes/rebuild-athlete.ts` now rebuilds each athlete in the straight pose its skeleton assumes, like the FC fix: a clean jersey tube measured from the old torso, thigh, shin, shorts or pants, socks, sleeves, arm tubes and hands with smooth weights; head, hair, eyes and shoes keep their geometry. The forearm follows shoulder, elbow and the games' calibrated palm point, so the dribble, bat and club grips keep their palm points (within 1 cm). Zero triangles stretch past 1.6x in any shipped clip, with no cuts or splits.

## 4.3.0 (2026-10-25)

- **Aura Diamond 3D: the batter stands on the ground and both drawn hands hold the bat in every phase.** Every athlete was placed at `y + 0.94` although `scaleMode: "fit"` already grounds the model, so all of them hovered a metre above the dirt and the swing was built to hit a ball a metre too low. The top hand used the right arm's bind directions (23 cm off the bat), the grip point was a stale estimate (now the posed centroid of the hand's skinned vertices), the engine's bone attachment let the bat drift 14 to 76 cm from the hands in fast segments, and the bat node was rotated in XYZ instead of the engine's ZYX order. The solver and swing keys now live in `src/batter-pose.ts`; the bat is placed from the same solve as the arms; the stance is a real ready position. Drawn palms (CPU-skinned hand vertices on the repaired athlete GLB) stay within 4.7 cm of the bat axis in every phase (`tests/unit/aura-diamond/drawn-grip.test.ts`, `tests/browser/diamond-bat-fix.spec.ts`). Evidence: `evidence/aura-diamond-3d/bat-fix/`.
- **Sun shadows are back in Shadowstep Gauntlet and Ion Circuit.** Shadowstep Gauntlet (2 cascades, 90 m, village models, trees and actors cast, 127 draw calls against its 133 budget) and Ion Circuit (custom road, terrain and props receive through `a3d_shadow`). `?shadow=0` restores the previous look. Mean luma with the shadow is within 2 points of the no-shadow frame in both.
- **Sun shadows are back in Serpentine Sky Run** (toon surfaces drop to the lowest band in shadow; 1 cascade, 80 m; luma within 0.1 of the no-shadow frame).
- **Large instanced shadow casters draw as one batch per cascade.** Instances beyond the 64-matrix uniform array ride a per-instance vertex-attribute buffer: Shadowstep Gauntlet's village frame fell from 127 to 107 draw calls. Gameplay props and flat decals (strike targets, gates, cells, hazards, kickers) no longer cast in Ion Circuit (133 to 69 draw calls) and Saltwind Highway (215 to 110 with one cascade).
- **Sun shadows are back in Saltwind Highway and Craterline GP** (custom road, terrain, track and prop surfaces receive through `a3d_shadow`; mean luma within 0.1 of the no-shadow frame; `?shadow=0` restores the previous look).
- **Fix: GL feedback loop (0x502) when a custom receiver and an alpha-masked caster shared a frame.** The depth pass left `u_baseColorTexture` unbound for alpha casters without a map, so it read texture unit 0, which a custom receiver program fills with the cascade's own depth texture. The depth pass now binds an empty texture.
- **Consumers can bundle the engine without top-level await.** The published solver init was a top-level `await`, which broke esbuild/Vite `es2020` targets and `iife`/`cjs` output (and, reachable from an import cycle, produced "Unexpected reserved word"). The default build is unchanged (`app.physics` stays synchronous); the new `aura3d-no-tla` bundler condition selects a lazy init, with `ensurePhysics()` and `physicsInitMode` exported from `@aura3d/engine/physics` and `@aura3d/physics`. `pnpm verify:no-tla` (in `verify:npm-release`) fails on any other top-level await in shipped dist, and `tests/unit/consumer-bundle/no-tla.test.ts` bundles the built engine at es2020/es2022, esm/iife, with and without the condition. The prd13 `run.ts` dev entry no longer awaits at the top level.
- **The Hoops, Diamond and Links athletes pass `aura3d assets validate --skin`.** The Hoops and Diamond athletes had up to 31x stretched triangles in the clips their games play; every stretched or flap triangle now has its own rigidly skinned vertices (`tools/aura-athletes/split-bridges.ts`), the rest pose and clips are unchanged. The Links golfer's mesh was baked with folded arms and a welded club (73x); it is now the Diamond body in the Links palette. Their `aura.skin-allow.json` entries are gone.
- **`assets repair-skin --refit-skeleton` repairs textured single-mesh rigs; Bunker Zero and Slingshot Siege characters no longer tear.** The Meshy auto-rigs of the Bunker guard, gunner and warden and the Slingshot Siege hero gull and raider boss were bound to a template skeleton whose joints sat 10 to 30 cm off the mesh (up to 302x triangle stretch in the clips the games play). `--refit-skeleton` moves each joint to where the mesh bends, recomputes the inverse bind matrices, keeps knees in front of the hip-ankle line and re-targets the clips by world delta; `--keep-clips` ships only the clips the game plays; `--smooth-rounds`, `--smooth-rings` and `--smooth-threshold` tune the weight smoothing. Worst stretch is now 1.8x to 2.3x with 3 to 9 triangles past 1.6x (allowance 0.1%), no flaps. The Bunker hound (a quadruped on a humanoid skeleton) is re-rigged as a bounding body with `tools/skin-fixes/bounding-quadruped.ts` (1.16x). An Aura FC "gallerySecurityGuardMeshy" asset that no game used was deleted. `aura.skin-allow.json` lists none of them any more.
- **Example dev server no longer serves an unparseable esbuild bundle.** A game whose graph reaches `@aura3d/physics-rapier` (top-level `await` in an import cycle) got `await` inside non-async wrappers and failed with `Unexpected reserved word`; the server now parses each bundle and falls back to per-module serving. dot-dash-3d now mounts in the harness; the deployed site was never affected. New `dot-dash-page-error` spec; luma shards fail on any page error.
- **`aura3d assets validate --skin` and `assets repair-skin` catch and repair the rig defect that tore the Aura FC athletes.** The check poses every rigged GLB through the clips it ships and fails on stretched triangles (`SKIN_STRETCH`), thin flaps (`SKIN_FLAP`), bad or distant weights, a mesh modelled in another pose than its skeleton (`SKIN_BIND_MISMATCH`) and impossible humanoid joint ranges, per material, with JSON output and stable codes. `validate --release`, `check-deploy --release` and `tools/game-checks` (new global `skin` check) run it; known defects ship in `aura.skin-allow.json` with a required reason (11 Meshy rigs in 6 games today, F11 and F12 in `docs/audit/game-leftovers.md`). `repair-skin` offers opt-in normalise, prune-distant, smooth-bridges and cut-stretch steps, and `--rebuild-limbs` rebuilds the legs of a recognised humanoid (the FC fix, generalised and scaled to the rig: it reproduces the shipped FC striker triangle counts). Exports `analyzeSkin`, `repairSkin`, `rebuildLimbs`.
- **`createHandBounce` and `measureHandBall` in `@aura3d/engine/game`: a ball that is really dribbled by hand.** Promoted from the Aura Hoops dribble. One phase cycle drives the ball (centre exactly at `floorY + ballRadius` at the bounce) and the palm target, positioned from the palm as rendered; standing and running profiles; `overlay()` returns upper-body-only bend (never leg bones); `release()` hands the ball over at the hand with its own velocity, `pickup()` takes a loose ball; fixed-step and deterministic, `state()` for probes. `measureHandBall` reports palm-to-ball at the meet and the floor contact, floor error and maximum distance against the Hoops limits. Aura Hoops now runs on the kit (behaviour and numbers unchanged). Docs: `docs/api/motion-hand-bounce.md`, recipe 6, build-a-game table, skill reference.
- **PostGraph v2: chain frames tone-map and encode in the `OutputPass`.** A chain whose remaining descriptors are bloom and tone mapping now runs the HDR stages, an HDR bloom into a pooled rgba16f target (`presentHdrBloom`), then the shared `OutputPass` (one operator, one sRGB encode, a linear-light vignette) instead of the fused native tone program. Software-WebGL2 three-scene mean luma equals the old route within 0.1, Aura Slam G3 passes (117 to 125 draw calls), and 25 games measured before and after differ by at most 3.9% on one animated frame (20 identical): `evidence/post-graph-migration/`. `OutputPass` gained a vignette and a full-coverage option. On chain frames the agx, neutral and cineon operators now use the same three.js r185 ports as the no-chain route (the fused program used approximations); aces, linear and reinhard are unchanged. Chains with a legacy colour-grade, FXAA, SSR or outline descriptor keep the fused present. `effects.*` is unchanged.
- **Iron Crown: Boulder Kane, Seraph Lin and Sovereign no longer have photographic faces.** Their baked atlases carried realistic faces (a recognisable-looking wrestler, a woman in a surgical mask, a helmeted knight). `tools/iron-crown-restyle/flatface.mjs` now gives each a flat stylised face (own skin, hair, brows, eyes, scar or lash lines) in the same style as Kenji and Mara; Seraph's mask and Sovereign's helmet keep their original material. Skeleton, the 10 fight clips and every non-head triangle are unchanged, and the GLBs got slightly smaller (the tool now prunes orphaned accessors). Jinx Oko keeps his painted mask face, which is already stylised.
- **`material.custom` receives the sun shadow.** Set `receiveShadow: true` on the spec (or `#include <a3d_shadow>`) and multiply the lit term by `a3dSunShadowAuto(worldPos, normal)`; `a3dSunShadow(worldPos, normal, toLight)` takes the light direction yourself. The light's cascades, bias, normalBias and filter apply exactly as for PBR surfaces, and the factor is 1 with no shadow map. Serpentine Sky Run, Saltwind Highway, Ion Circuit and Craterline GP use it.
- **Fix: a sky dome as a caster darkened the whole frame (Shadowstep Gauntlet's "shadow darkens everything" report).** The 4000 m sky sphere cast into the sun cascades, so every receiver was shadowed. Non-instanced casters larger than 4 shadow distances (floor 100 m) are now skipped and reported as `shadow.caster.oversize:<label>` in `droppedFeatures`. Measured on the real scene: mean luma with the sun shadow 157.46, identical to the no-shadow 157.46 (it was 142.79).
- **Sun cascades fit the camera slice, not the casters.** Casters no longer widen a cascade's x/y (a scene-spanning instanced set inflated every cascade to kilometres, so shadows were 1 m blobs); they only extend the depth range toward the light, capped at 8 slice radii (min 200 m). The cascade slice now uses the view-projection's own clip range when the caller's `near`/`far` disagree with it.
- **Cumulus Dash: the hero's feet now plant at every running speed.** The Meshy run clip plants a foot at 3.3 m/s while the sim runs 14.5 m/s (up to 19.6 boosted), so 4.2.0 still slid (planted-foot p95 3.4 to 8.5 m/s on the library `createFootSlideMeter`). `gait.ts` drives hips and both legs by two-bone IK from 2.2 m/s up: stance feet pinned to the ground, cadence from speed, a straight-up/zero-speed/straight-down swing foot, hip dip and lean; the arms stay locked to the stride, the finale walk runs the same gait at its real 8 m/s, and each side uses its own bone lengths (the Meshy skeleton is asymmetric). Planted-foot p95 is now 0.00 to 0.02 m/s at 4.2 to 19.6 m/s at 30, 60 and 120 Hz (threshold 0.15), with 27 to 140 planted samples per foot over 8 s so the feet really land. Sim values and replays unchanged. The unlistened part is the look: frames were read from the real game on software GL, not a real GPU.
- **Shadowstep Gauntlet art pass: the placeholder scenery is replaced with ten generated models.** Four house designs (stone cottage, timber townhouse added), market stalls, a two-tier teahouse, granite and sandstone valley cliffs, mossy boulders, shrubs, a forested horizon ridge and rail fences replace the box houses and stalls, flat-faceted cliff planes, cone tufts, low-poly rocks, sphere hills and stone-slab fences. Render-only (course, colliders and replay unchanged); draw calls go down by 2 to 4 per frame, model files grow from 17.5 to 28.3 MB (lazy loaded). Frames in `evidence/ninja-runner-port/art-pass/`.
- **`warmPrograms` waits for pending texture upgrades.** A material that gains its texture switches to a textured program variant that compiles asynchronously, so a ground or facade could drop out of frames after the game believed it was settled. New options `waitForTextures` (default true) and `textureTimeoutMs`, and `textureFrames` / `texturesReady` on the result, mirror the HDRI wait. Behaviour is unchanged when nothing is pending. Gridlock Courier also fixes `roadPlane(cells)`, which mis-mapped the lane paint for most cell counts (the shipped single quad was right); the road-flip report itself did not reproduce, see `evidence/drift-and-deliver-port/road-fix/README.md`.
- **Teleoperator art pass: original vehicles and real buildings.** The hero (a rounded driverless shuttle pod), hatch, notchback sedan, wedge coupe, van, pickup and box truck are regenerated through Meshy so none reads as a specific real car, with emblems the generator invented covered and checked on orthographic renders of every side. The 16 single-colour box buildings are now four generated building models (Victorian townhouse, brick mid-rise, glass tower, art-deco tower). GL draw calls per frame went from about 691 to 630; software-GL wall-clock per frame is higher (unreliable across workers, no real-GPU run). Render-only; `showcase-teleoperator-v2` keeps box buildings. Provenance and numbers: `evidence/teleoperator/art-pass/`; recaptured screens and card in `evidence/teleoperator/screens/final/`. Meshy credits for the `teleoperator` tag went from 255 to 735 (uncapped by owner decision).

- **Red Zone 3D is removed (25 live games).** The football game had no real playable loop, so it is deleted rather than kept: the app, its route and card previews, its eight Meshy model entries (`rzQuarterbackMeshy`, `rzDefenderLinemanMeshy` and the stadium props) in `aura.assets.json` and `src/aura-assets.ts`, their files in `public/aura-assets` and `aura-evidence/meshy`, and its browser specs. `/apps/showcase-red-zone-3d/` now redirects (308) to the homepage. The generated inventory, showcase index, sitemap and `llms*.txt` read 25 games.
- **Aura Hoops dribble: the ball now stays with the hand and the floor.** The cycle drove the ball from the IK target palm, but the arm (0.55 m reach) never got below about 1.0 m, so at the bounce the ball was about 0.9 m under a hand that stayed high. The handler now sinks into a crouch (hips 0.28 m with folded knees, feet planted) during the push and holds it until the ball has met the floor, the palm heights fit the arm's reach, and the ball rides, leaves and is caught by the palm as rendered (forearm bone). Floor contact is centre-at-radius. `?diag=1&qaDt=` fixes the sim step for measurement; the beacon adds `handProbe`. New probe: `tests/browser/hoops-dribble-probe.spec.ts`. The running dribble gets an upper-body-only overlay (waist bend that deepens into each push, shorter period, lower apex, ball landing ahead of a low hand) that leaves legs and foot-slide on the run clip: palm 1.0 m to 0.61 m high at the floor contact, palm-to-ball 0.9 m to 0.54 m.
- **Fix: frames with `effects.vignette()` are no longer 25 to 40% darker.** Measured on software WebGL2 (three scenes, `tests/browser/post-luma.spec.ts`, `evidence/post-graph-migration/`): bloom changes the mean luma of a frame by under 1%, tone mapping already ran once, and the darkening was the vignette, which multiplied display-referred bytes in the LDR tail after the tone map. It now multiplies linear light inside the single tone-map and encode stage (PostGraph v2 `OUT`), so `effects.vignette({ intensity: 0.16, smoothness: 0.65 })` costs about 6% to 18% of mean luma (was about 27%) and keeps more saturation. Frames with no vignette are unchanged (identical mean luma and chroma in the probe). The `effects.*` API is unchanged. Software-GL evidence only; check on a real GPU.
- **Removed: the `POSTPROCESS_V2_UNMIGRATED` console warning and skip record.** Any configured chain used to be labelled "unmigrated" even when PostGraph v2 ran it. A chain v2 cannot run (`compat.post: "3.0"`, `-post`, WebGPU, `cpu-deterministic`, passes the fused LDR set cannot order) is now reported as `post-legacy-route:<reason>` in `diagnostics().output.postSkipped` and `diagnostics().post.skipped` (`POSTPROCESS_LEGACY_ROUTE:<reason>`), with no console output.
- **Meshy spend is uncapped (owner decision, 2026-10-25) and `aura3d meshy ledger` reconciles against Kiro Prism.** There is no default per-game or global cap: credits are tracked for visibility and the only automatic stop is a zero Prism balance. Caps are opt-in (`--cap`, `--game-cap`, `--global-cap`, `AURA3D_MESHY_GAME_CAP`, `AURA3D_MESHY_GLOBAL_CAP`, `config --global-cap N|off`) and, once set, hard-stop with the credits left and the flag that raises them; `reserve --dry-run --op preview,refine,rigging` prices a chain without writing; `settle --exit-code 6 --error-text` counts a 429 on a poll (task exists) and not a 429 on a create; `baseline` and `reconcile` compare the ledger with the Prism pool (`--apply` books the delta); `config` stores or removes opt-in caps in the ledger. The ledger lives at `~/.aura3d/meshy-ledger.jsonl`, not `/tmp`. The reconciliation (ledger 4,530 vs Prism 4,855, +325) is in `docs/audit/meshy-reconciliation.md`; the game-checks `meshy-cap` check reads this ledger and prints credits per tag as information only (never a warning).
- **Saltwind Highway (Roadster Hours) vehicles are back on `batched.mesh`.** All 68 traffic and lineup vehicles are batched instances again (one textured batched mesh per generated model, baked cars per material group, rigs in their own mesh); the per-model `instances.custom` nodes and the instance pool are gone. Software WebGL2: 65 draw calls with every vehicle shown before and after, same GL frame, replay unchanged. Multi-draw needs the engine batching tier (`A3D_QR_TIERS_BATCHING`, off by default), so the spec bounds the vehicles at one draw per pooled geometry when it is off.
- **Shadowstep Gauntlet sun shadows stay off, with the reason recorded.** Re-enabling the cascaded sun shadow (111 draw calls against 56) darkened every lit receiver by about 8 mean luma points whatever the casters, cascades, fit, bias or filter (`evidence/ninja-runner-port/parity-closeout/`); an engine-side directional receive defect, still open.
- **`aura3d meshy ledger` is now a hard stop and reconciles against Kiro Prism.** A tag past its cap (default 420, `--cap`, `--game-cap`, `AURA3D_MESHY_GAME_CAP`) or the global cap is refused with the credits left and the flag that raises it; `reserve --dry-run --op preview,refine,rigging` prices a chain without writing; `settle --exit-code 6 --error-text` counts a 429 on a poll (task exists) and not a 429 on a create; `baseline` and `reconcile` compare the ledger with the Prism pool (`--apply` books the delta); `config` stores the caps in the ledger. The ledger lives at `~/.aura3d/meshy-ledger.jsonl`, not `/tmp`. The reconciliation (ledger 4,530 vs Prism 4,855, +325) is in `docs/audit/meshy-reconciliation.md`; the game-checks `meshy-cap` check reads this ledger.
- **Ports and index games use the library kits instead of local copies.** Ten port model tables (Splat Rush, Drift and Deliver, HEATSINK, Cloud Runner, Last Train, Ninja Runner props, Serpentine Sky Run, Strange Orbit, Where the Wind Wanders, Silt and Signal) are declared with `defineModelAssets` (same-origin URL, sha256, format, bounds and licence unchanged; a unit test compares every ref against the hand-written tables). The shared `apps/showcase-port-shared/blackframe.ts` and Drift's `blackframe.ts` are gone: every game imports `installBlackFrameGuard`, `createBlackFrameWatch`, `healParams` and `healStage` from `@aura3d/debug` (Drift keeps its own storage key).
- **More port audio runs on `createCueBank`:** all eleven Roadster Hours effects, the seven Last Train event cues, five Ninja Runner effects and thirteen Strange Orbit tone cues, each with a parameter-level equivalence unit test (oscillator types, start times, gain envelopes, glides; noise filters and samples for Roadster Hours). Nobody listened to them. Noise-bearing, stereo-panned and continuous voices stay hand-written (`docs/audit/game-leftovers.md`).
- **FC athletes rebuilt: intact shorts, straight believable legs and clean arms (striker and goalkeeper).** The Meshy mesh was modelled mid-stride (knee bent, thigh swung forward, spine bent about 30 degrees, arms bent) but bound to a straight skeleton, so every clip rotated the legs and arms about joints 10 to 20 cm from the limbs and the shorts, thighs and sleeves tore into shards (the run-cycle joint ranges were never the cause). `tools/aura-fc/rebuild-legs.mjs` rebuilds the lower body and `rebuild-arms.mjs` the upper body in the straight pose: thigh, shin, forearm and upper-arm skin tubes, thigh shorts, pelvis skirt, ankle socks, shoulder caps, kit sleeves and mitten hands around the real bone axes with smooth hip, knee, ankle, shoulder and elbow weights, boots flattened under the shin, torso and head stood upright. No triangle of any material stretches past 1.6x in any of the 26 clips in the files (before: 327 past 1.6x on the striker, worst 120x); each athlete is still 6 materials and the GLBs shrank from 2.4 MB to 1.8 MB. Also `raster.mjs` (GPU-free posed silhouettes), `gait-limits.mjs`, `swap-asset.mjs`, `bridge-cut.mjs`. Hoops, Diamond and Links athletes have the same mismatch and are unchanged (docs/audit/game-leftovers.md F11).

## 4.2.0 (2026-10-25)

- **Animation Studio no longer calls the retired asset-index worker.** `animation-scene cast add --query` and `prop add --query`, and `build-clip-library`, now resolve from open licence-clear sources at build time through `aura3d assets search` (new `scripts/open-source-search.ts`; the template depends on `@aura3d/cli`). Accepted files keep the licence and author the provider reported (no more hard-coded `CC-BY-4.0`), the sha256, rig grading and weight-normalising loader. When nothing matches, the command says so and names the next steps: `--file ./rigged.glb` / `aura3d assets add`, or Meshy with `--allow-meshy --budget N` (opt-in, never a silent fallback to a network endpoint). Cast provenance is now `open-source-resolved` or `meshy-generated`; documents that say `catalog-resolved` still read the same.
- **Athletes and Links polish:** round eyes with a pupil instead of dark bars, one clean waist line and 6 mm hems, smooth normals and matte cloth on the Hoops, Diamond, Links, FC and Red Zone athletes (fit to each shipped model); the Links camera frames the golfer on phones; matte golf cart. Diamond bat grip: bone attachments now read the final pose and the grip is measured frame-matched (knob to palm 2 to 5 cm for most of the swing; the held-swing run still shows 17 cm at 0.476 and 14.6 cm at the end of the follow-through, see `evidence/aura-diamond-3d/rework/grip/README.md`).
- **Group B last fixes (layout, material, palette).** Gridlock Courier: a phone layout (minimap under the score at the top right, speed readout bottom right, nitro bottom left, so nothing overlaps) and a cleaner hero car: glass, light and underside regions only apply to outward-facing triangles of the double-shell mesh (inner-shell fragments take the body colour) and the paint carries a subtle vertical COLOR_0 gradient. Craterline GP: the phone title screen has a backdrop panel and an anchored tagline, and the track paint is world-space triplanar noise, so there is no directional streak stretch. Serpentine Sky Run: the default runner is a teal suit with silver trim (the orange gi and teal sash are gone), the surge shell is far less solid and the emissive wash is lower so the runner is no longer washed out, and the Slide, Fly and Surge touch buttons are 48 px, high contrast, with a shape icon. Chroma Roll: the start card fits a 390 px viewport. Ion Circuit: the countdown sits at the top centre and the objective card hides while it shows.
- **Links, FC and the repainted athletes: stroke counter, bag, cart, faces, hems, kits, referee, camera.** The Links stroke counter climbed to about 19 per swing because the swing meter reports `committed` on every frame of the downswing; `commitStroke` now counts one stroke per shot. The golfer "bag" was a basketball ball rack (now a plain bag) and the golf cart's baked shard atlas is repainted flat. `tools/hoops-athlete-retexture/retexture-face.mjs` repaints the 15-joint athletes with clean hems and a flat face (Hoops, Diamond, Links, Red Zone, FC); FC keeps named materials so team tints work, and its skin weights are now smoothed over the whole mesh (triangles past 2x stretch: 750 and 869 down to 140 and 12; worst case 120x down to 5.2x). FC tints shorts, socks and skin per team, the referee is the player body in a yellow and black kit instead of a sci-fi guard model, and the broadcast camera is tighter (9.5 m up, 20 m back, 38 degrees). Verified by unit tests and CPU model renders; in-game frames are software GL where noted in `evidence/<game>/rework/play-fix/`.

A feature release: the games get real physics, animation and objectives, every game has its own name, render interpolation makes 120 and 144 Hz displays smooth, photographic and brand textures are gone from served assets, and the library gains the kits those fixes needed. It also carries the fixes that were planned as 4.1.4 (Hoops freeze, Cumulus Dash 2x crop, partial first frame, neutral-environment 404, canvas growth, `onFrame` errors). Everything here was verified on software WebGL2 unless a line says otherwise; none of it is real-GPU evidence.

### Fixes

- **Bone attachments follow the final pose of the frame.** Overlay poses, IK and procedural bone overrides written after the clip only dirtied local transforms, so `handle.attach`/`attachToBone` sockets and `socket(bone)` reads used the clip pose: a held item (the Diamond bat) left the hands as soon as a procedural swing diverged from the clip. The bone lookup now refreshes the actor's world transforms (dirty-tracked) before reading. Test: `tests/unit/agent-api/actor-bone-attach-pose-order.test.ts`.

- **Asset search keeps working when the hosted index is down, and returns relevant models.** `aura3d assets search` and `resolve` now always run the open zero-auth sources (Khronos samples, Poly Haven, jsDelivr CC0 mirror of Kenney and Quaternius, OS3A) beside the hosted index, so a dead index no longer leaves only the built-in starter pack; texture sets, HDRIs and images are hidden from model queries unless the query asks for a surface or environment; and catalog popularity or screened-hero bonuses no longer rank an asset that matches no query term ("Garbage Truck" no longer appears for "sword"). On 20 realistic prompts, a clearly relevant first result went from 3 (published 4.1.3, which also logs `asset-index fetch failed 404`) to 13. Also fixes a `"polyhaven"` vs `"poly-haven"` adapter id mismatch. Audit and the asset resolution plan: `docs/audit/asset-catalog-claim.md`, `docs/workflows/asset-resolution-plan.md`. The hosted index Worker itself is not deployed (see the audit).

- **Gridlock Courier: the road no longer goes missing in the first frames.** `await app.ready()` settles the mount, not the shader programs: programs compile asynchronously and a draw whose program is still compiling is skipped, so the first frame the player saw drew 47 of its 113 draw calls (no road). It is intermittent and not tied to canvas size (three 1440x900 loads were bit-identical; a cold 1280x720 load had no road). New `warmPrograms(app)` in `@aura3d/engine/game` settles the programs, steps a frame so the renderer kicks the exact feature records, settles again, then steps frames until the draw-call count is stable (`diagnostics().drawCalls`); the port awaits it before it marks itself ready and exposes `settle()` on its QA hook for captures after a teleport. `?warm=0` keeps the old behaviour for diagnostics. Regression spec: `tests/browser/fixgrid.spec.ts`. Every other game that renders right after `ready()` has the same exposure. Not fixed here: after a long jump the road can still flip in and out of consecutive frames on a loaded software-GL runner (cause not found), and the hypercar still reads as translucent (texture smoothing and a paint override had no measurable effect); both are written up in `evidence/drift-and-deliver-port/rework/render-fix/README.md`.
- **`warmPrograms` also waits for a pending environment HDRI** (`waitForEnvironment`, `environmentTimeoutMs`; the result gains `environmentFrames` and `environmentReady`). When the HDRI lands every material switches to its image-based-lighting program variant (the diagnostics showed `programs.reused` jump from about 1,500 to 3,000), which dropped frames after a game believed it was settled.
- **Fix: with `resize: false`, a canvas backing size set after mount no longer leaves the picture in a corner of the buffer.** The renderer's viewport and targets were sized from the backing store at mount, so a game that capped its own device pixel ratio after `app.ready()` (Cumulus Dash at 1.5 on a 2x display) drew into 720 of 1080 pixels: the 3D view filled the lower-left two thirds of the frame. The frame loop now forwards a changed backing size to the renderer (`authoredBackingResize`). Cumulus Dash itself now lets the engine size the canvas (`pixelRatio` capped at 1.5, no hand-written resize), so it also follows a window resize, which the pinned inline CSS size used to block. This class of bug is also present in code released as 4.1.3 (Cumulus Dash on any display with a pixel ratio above 1).
- **A renderer mount failure that is not strict now prints `RENDERER_MOUNT_FAILED` to the console.** One model failing to load (a 404 on a GLB) rejects the whole mount, `app.ready()` still resolves in non-strict mode, and the page showed a black canvas with only the browser's "Failed to load resource". The text was already in `app.diagnostics().errors`; it is now also one `console.error` line that says nothing will draw and points at `strict: true`. Apex Overdrive, with its `/aura-assets` GLBs blocked, reproduces the black canvas; its GLBs are tracked and ship in a clean deploy, so the live site is not affected unless an asset request fails. This behaviour (one failed model blanks every node) is unchanged and is in code released as 4.1.3.
- **Fix: a throwing `app.onFrame` callback no longer stops the frame loop.** The exception used to unwind the render loop, so nothing was drawn again and the page stayed blank (found by the cold-start agent trial: a cube whose `onFrame` called `app.nodes.require("cube")` on a node without `.runtime({ id, mutable: true })` rendered black with 0 draw calls). The error is now caught per callback, reported once as `onFrame callback threw: ...` (console and `diagnostics().errors`), and the other callbacks and later frames keep running. Unit test `tests/unit/agent-api/on-frame-errors.test.ts`.
- **Fix: a canvas beside a HUD no longer grows until nothing draws.** The app sizes its canvas to its parent. When the parent is an auto-height `<body>` or wrapper that also holds a HUD `<div>`, every resize grew the parent and so the canvas again, until the backing store passed GPU limits and the frame was black although draws were issued (the cold-start game-loop task, 2 of 3 runs). `createParentFit` now detects a write that moves the parent and keeps the mounted size on that axis; parents with a definite size are followed as before. Passing `resize: false` is no longer needed as a workaround. Tests: `tests/unit/parent-fit`.
- **Fix: published-package apps no longer request `/aura-environments/neutral.*` (a 404 and a console error in every app).** The baked `neutral` environment is embedded in `@aura3d/rendering` as its own lazily loaded chunk (gzip + base64, decoded with `DecompressionStream`) and applied with no fetch; other presets still load from `/aura-environments`. The embedded copy keeps 5 significant mantissa bits on mip 0 (the sharp reflection) and 4 on the blurred mips, which is comparable to the bake's own Monte-Carlo noise (about 1.7% neighbour difference), so the chunk is 141 KB raw (about 100 KB gzip) and not the 703 KB of the first version: the stock cube app is 3,395 kB raw / 1,062 kB gzip against 3,258 / 963 on 4.1.3. Tolerance, enforced per texel in `tests/unit/environment-embedded`: at most half a quantization step against the smallest normalised max-channel mantissa (3.5% of the texel's peak on mip 0, 6.6% on the other mips; mean error under 1.5%). Frames on software GL (two scenes, same build otherwise): Silt & Signal rings differ by 0.074/255 mean absolute (0.04% of pixels by more than 8 levels, max 50, mean luma 76.441 to 76.442); Ninja Runner differs by 0.229/255, the same as two runs of the unchanged build against each other (0.226/255), so it is animation timing, not the environment. Regenerate with `node tools/environments/embed-neutral.mjs`.
- **Fix: a `material.custom` fragment that declares its own `precision highp float;` no longer fails to compile.** The engine only injected a default precision when the author had none, but its own prelude (`uniform float ...`) sits before the author's line, so the shader failed with `No precision specified for (float)` and the object drew nothing (found by the cold-start water task). The default is now always declared first; a later author declaration still governs their code. Tests: `tests/unit/custom-shader-precision`.
- **Fix: `fetchBytes` tolerates a response without `headers`** (two HDRI loader tests failed on stubbed fetches).

### Games
- **Gridlock Courier: the player car is a new solid hatchback.** The old Meshy car was thin overlapping plates with gaps, so the interior showed through whatever material it wore. It is replaced by a freshly generated compact courier hatchback (text prompt only, no marks): one closed shell (0 open edges), 37.5k triangles, 1.8 MB, baked to the port's car convention by `tools/gridlock-courier-bake/bake.mjs`; the retexture tool for the old car is retired. Sim, collider and steering are unchanged.

- **Links, FC and the repainted athletes: stroke counter, bag, cart, faces, hems, kits, referee, camera.** The Links stroke counter climbed to about 19 per swing because the swing meter reports `committed` on every frame of the downswing; `commitStroke` now counts one stroke per shot. The golfer "bag" was a basketball ball rack (now a plain bag) and the golf cart's baked shard atlas is repainted flat. `tools/hoops-athlete-retexture/retexture-face.mjs` repaints the 15-joint athletes with clean hems and a flat face (Hoops, Diamond, Links, Red Zone, FC); FC keeps named materials so team tints work, and its skin weights are now smoothed over the whole mesh (triangles past 2x stretch: 750 and 869 down to 140 and 12; worst case 120x down to 5.2x). FC tints shorts, socks and skin per team, the referee is the player body in a yellow and black kit instead of a sci-fi guard model, and the broadcast camera is tighter (9.5 m up, 20 m back, 38 degrees). Verified by unit tests and CPU model renders; in-game frames are software GL where noted in `evidence/<game>/rework/play-fix/`.
- **Teleoperator, Iron Crown and Cross Hop last fixes (game-rework).** Teleoperator's fare card is a compact collapsible bottom sheet on phones (14.8% of the height, 4% collapsed) and its name tags move clear of panels and of each other with a leader line (0 overlaps measured, was up to 2,800 px^2). The robotaxi is repainted into flat region materials with recomputed smooth normals (33.5k triangles, no baked atlas). Iron Crown's fighters Kenji and Mara get flat stylised faces (`tools/iron-crown-restyle/flatface.mjs`), and phones show first names on the health plates. Cross Hop gets the shared quick bar with six world buttons. Software-WebGL2 checks only.
- **Dot Dash 3D is now Glint Courier, its own game.** The arcade-derived maze layouts (Relay Grid, Smelter Rows, Overgrowth) were redrawn and the other boards renamed. The hero is a faceted drone with a spinning ring, the four sentries have distinct silhouettes (cone, cube, ring, saucer), pickups are datachips and surge cells, the bonus items are gems, the palette is a graphite board with amber and cyan traces, and the title, HUD, mode and message wording is new. The 11 unused Meshy models (6.4 MB) and their manifest are removed. The simulation and its rules are unchanged; sounds are still the shared library effects, not new cue-bank parameters.
- **Gridlock Courier: the hero car no longer reads as see-through, and the terrain no longer lies under the road.** The hero car's Meshy GLB baked glass, interior and reflections into a shard atlas on a shell with a second layer of inward-facing triangles, so it looked translucent; `tools/gridlock-car-retexture/` splits the same mesh by region (body, glass, tyres, rims, lights, underbody) into flat PBR materials: geometry unchanged, 2.46 MB to 1.73 MB, no textures, no credits (car region mean luma 144 against 92 to 94 before; software GL). The model's `envMapIntensity` override never reached it (it writes the legacy ambient uniform, not the image-based reflection term), so the paint override is gone. The terrain around the road is now a frame around the road square instead of a plane 3 cm under it (hardening against a depth tie; the intermittent road-less first frames were **not** reproduced with either layout, so their root cause is still open, see `evidence/drift-and-deliver-port/rework/render-fix/README.md`).
- **Group C visible names and mobile layouts.** The Bellkeeper's Walk title card no longer shows the old name; Cumulus Dash drops the inspiration-derived title, chapter name ("Mount Paozu" is now "Cumulus Ridge") and "star orbs" (now "sky pearls"); Apex Overdrive loses a stale "AURA3D 4.0" pill. At 390x844, Duneglide, Saltwind Highway, Lamplight Line and The Bellkeeper's Walk no longer overlap their own HUD panels; Duneglide gets a real results card (time, lamps restored, field notes, impacts, rating). Apex Overdrive now fills the viewport (the canvas had no CSS size and stayed 1280x800), its quick-switcher is a single scrolling row at the top, and the Meshy box truck and carrier are width-fitted to the lane (the box truck was 1.72x wider than its sim width). The Cumulus Dash runner palette changed (teal tunic, gold sash, plum hair) with `tools/kid-goku/recolor-hero.py`. Evidence in `evidence/<game>/rework/ui-fix/` (software WebGL2, not real-GPU).
- **Sports games: Diamond, Hoops, Links, Red Zone and FC use the shared quick bar; overlaps fixed.** The bar is one sideways-scrolling row (never three or four rows over the scoreboard on a phone) and carries one "Built with Aura3D" credit link; each game's HUD now sits below it. Diamond's strike zone is an outline, not a grey slab over the batter. Red Zone's play-call cards are a compact strip with a collapse toggle, and the sheet is rebuilt only when it changes (it was rebuilt every frame, which could swallow clicks). Hoops' intro message also ends on wall-clock time so it cannot linger on slow frames. Slingshot Siege keeps its own bar but it no longer wraps, and the ammo tray sits above the hint footer.
- **Bunker Zero: the pistol is a pistol, and enemies and pickups keep their textures.** The `pistol` viewmodel was the pulse-rifle model; a sidearm was generated through Meshy (30 credits, admitted with sha256 and provenance) and a single table (`src/weapons-view.ts`) now picks the model in hand per weapon, with a test that no two weapons share a model. Seven near-black models (gunner, guard, hound, warden, armor, crate, barrel) get Bunker Zero-local copies with the base-colour atlas lifted (`tools/bunker-zero-lift/lift.mjs`), and the pickups' full-material replacements are texture-preserving tints. Evidence: `evidence/showcase-bunker-zero/rework/content-fix/`.
- **Duneglide: QA hooks refresh the HUD.** `stepFrames`, `replay` and `render` left the speed readout at its last live value (0 in manual runs while the rider flew at 41 m/s). Live play was already correct.
- **Five games: old names and "port" wording gone from the UI, HUD overlaps fixed, scenery stretch and track smear reduced.** Chroma Roll's title card, Craterline GP's title screen, Serpentine Sky Run's title text and two taglines no longer name the games they were inspired by. Ion Circuit hides its HUD and countdown behind the title card and wraps its top row under 900 px; Craterline GP's standings list and banner sit below the top row; Chroma Roll's popups start under the HUD and scale to the viewport width; Serpentine Sky Run's distance bar moves to the bottom on phones and the touch buttons hide behind its cards; Shadowstep Gauntlet's forms, abilities and sound pill stack in rows on phones. Meshy houses, towers and gates keep their proportions within about 1.6x (they were stretched up to about 3x, which smeared their textures), and the Craterline GP track's brush streaks are 5:1 instead of 10:1. Software-GL frames only; evidence under `evidence/<game>/rework/ui-fix/`.
- **Cross Hop: log, lily-pad and stone platforms no longer render near-black, and vehicle textures are 1024 px.** The instanced mover pools applied their colour twice (base material colour times per-instance colour, a `#8b5a2b` log came out `#472c14`); they now use a white base like the other pools. The ten vehicle GLBs (cars, tram, train) had three 2048 px textures each: 70 MB became 9.6 MB (`tools/asset-optimize/texture-downscale.mjs`), the app's assets went from 95 MB to 43 MB, and on software WebGL2 the game is ready in about 22 s instead of about 40 s and runs about 2.9 s per frame instead of about 3.7 s (the rest is software rasterisation; this is not real-GPU data). Evidence: `evidence/cross-hop/rework/content-fix/`.
- **Iron Crown: Kenji and Volt restyled, kit marker slabs removed, stage text made generic.** Kenji's baked texture is recoloured by colour family (`tools/iron-crown-restyle/recolor.mjs`): white gi to deep teal, red headband to hair, so he no longer reads as a known fighting-game character; Volt goes burgundy and amber. The fighting kit's debug-style nodes (camera safe-zone posts, centre aura beam, start-lane slabs) are replaced by spawn rings. `Bangkok Dock Market`, `Desert Airbase` and `Himalayan Monastery` are now `Lantern Dock Market`, `Dustline Airstrip` and `Cloudstep Monastery`. Evidence: `evidence/iron-crown/rework/content-fix/`.
- **Teleoperator: every vehicle is now an original, generic Meshy-generated design.** The Jaguar-style robotaxi with lettering, the Cybercab, Corvette, Cybertruck-style and roadster hero cars and the sedan, SUV, taxi, van, pickup and bus traffic models (photo-style atlases of real vehicles) are replaced by eight generated vehicles (robotaxi, compact hatch, sedan, sports coupe, delivery van, pickup truck, box truck, roadster; 14k to 38k triangles each, about 14.5 MB in total against about 59 MB before). Badges and door marks the generator invented were covered with plain discs, the traffic yaw now matches the new front-facing models, and the traffic sizes and collision footprints follow the new bodies (the box truck replaces the 11.8 m bus at 7.6 m, the hatch replaces the SUV at 3.9 m). `tests/unit/likeness-audit/teleop-vehicles.test.ts` locks the manifest hashes, the removal of the old files and a 42k-triangle budget; `qaSetYaw` is a new QA hook for framing a vehicle from every side. The Cable Car is not part of this swap. Evidence, prompts, task ids and credits are in `evidence/teleoperator/rework/vehicles/README.md`.
- **Kid Goku (Cloud Runner): the runner no longer reads as sliding.** The Meshy run clip plants a foot at about 3.3 m/s while the sim moves the kid at about 14.5 m/s, and the old playback rate left the feet delivering about 4.7 m/s. Cadence and phase now come from `createLocomotion`, a leg-bone overlay widens the swing up to 1.8x, and footstep dust fires on foot touchdowns. Feet are planted up to 10.7 m/s of ground speed; at full sprint about 23% of the ground speed still slides (measured from the clip constants, not rendered bones). Evidence in `evidence/kid-goku-beyond-the-clouds-port/rework/`.
- **Aura Hoops 3D: the game no longer freezes after the first basket, athletes are clean, shots are decided by the physics.** The juice hit-stop counted down on game time while frozen game time stands still, so the first made basket or dunk froze the simulation forever (found by a 10-minute remote run: 183 of 186 frames stuck in a dunk, 0-0); it now uses the library `createHitStop` on the frame clock. The athlete model's texture atlas tore single triangles across the whole map (shard artefacts, torn hems) and contained a photographic face, lettering and a brand mark; both athletes are re-skinned with a flat palette strip and boundary-subdivided region cuts (`tools/hoops-athlete-retexture`). Makes and misses come from the library impact kit: a 28-sphere rim ring and glass box resolve a ballistic shot launched with aim error from the release read (3000-shot Monte Carlo: 100% made at a perfect release, 99.3% green, 59% at 0.75, 27% at 0.55; rim rolls, rim misses, banks and airballs all occur); the ball integrates in fixed 1/240 s substeps with a compensated launch. The ball sits on the palm at contact at any speed (median palm-to-ball 0.209 m to 0.110 m), locomotion clips play at ground speed over measured clip speed, idle arms hang nearly straight instead of bowed. `@aura3d/debug` gains `createFrameErrorBoundary`. Evidence: `evidence/aura-hoops-3d/rework/`.
- **Teleoperator: cars are solid.** The player used to drive straight through traffic. Contact now runs through the impact kit (`createImpactWorld` in each car's own frame, hit-stop, camera shake, a synthesized hit cue and a spark burst), the speed change comes from the collision (no scripted slow-down), and the ride takes a penalty: comfort rides lose comfort, street rides lose a multiplier step and bounty. Rear-end, head-on and side hits at 8, 16 and 30 m/s each raise exactly one impact with zero penetration (`evidence/teleoperator/rework/`). The game has no replay, so no reference was regenerated.
- **Drift & Deliver no longer stands still on every second frame on 120 and 144 Hz displays.** The car, the traffic and the headlight beams are drawn between the last two 60 Hz simulation steps (`createRenderInterpolator`), and the chase camera follows that smoothed car. Measured with the real simulation and loop: at 120 Hz the old presentation drew an unchanged car on 479 of 960 frames, now on none. Teleports and wrapped traffic snap instead of smearing. Software-WebGL2 browser check pending; the refresh-rate harness is `tools/motion-audit/refresh-audit.mts`.
- **Every game has its own name.** The eleven games previously titled as ports now carry unique names (Craterline GP, Chroma Roll, Serpentine Sky Run, Gridlock Courier, Ion Circuit, Shadowstep Gauntlet, Lamplight Line, Saltwind Highway, The Bellkeeper's Walk, Duneglide, Cumulus Dash). Titles, UI, metadata, the index cards and the sitemap no longer say "port", "reconstruction" or name another game; each game shows one neutral "Built with Aura3D" credit. New public URLs are `/apps/<name>/`; the old `/apps/showcase-<slug>-port/` roots redirect (308). Mapping: `tools/showcase-port-pages/names.json`; record and name screen: `docs/workflows/game-names.md`.
- **Strange Orbit: solid scenery has consequences in zero-G flight.** Gate pillars and lintels, rim boulders and spires, the lander and the observatories are now colliders (built from the same frames as the meshes via `examples/strange-orbit-port/obstacles.ts`), and a rider flying up under the track bounces instead of passing through. Impacts run through the library `createImpactWorld`, hit-stop, camera shake and cue; one impact event and one penalised hit per contact (energy -10, combo reset, 1 s cooldown). Measured: 18 surface-and-speed cases and 3 underside cases, one impact each, none passes through (`evidence/strange-orbit-port/rework/`). Replay references unchanged.
- **Serpentine Sky Run no longer shakes on 120 and 144 Hz displays.** The 60 Hz simulation stepped the runner, its run cycle and the chase camera on some display frames and not on others, so the runner stood still on every second frame and the rigged runner flipped between its run and idle clips about 1,200 times in 10 seconds. The renderer now blends the last two simulation steps with the game kit's `createRenderInterpolator`, the run cycle follows the blended distance, and the procedural fallback runner's pelvis bob is nearly halved. Measured on the real simulation and fixed-step loop (`evidence/saiyan-snake-way-port/rework/`): per-frame speed variation 1.00 to 0.054 at 120 Hz, camera acceleration 0.48 to 0.0004 m per frame squared, clip flips 1,196 to 0 per 10 seconds. The simulation and its replay are unchanged.
- **HEATSINK has something to do: a strike layer on the Time Trial.** 16 sentry and heavy drones per lap hover over the road, 12 barrels are now shootable, and the player's existing heat-limited gun fires bolts (`F`, `J` or click). Kills score with a chain multiplier (x1 to x5, 3 s window), style points for boost pads, checkpoints and pickups, a clean-lap bonus, bronze, silver and gold medals at 16, 30 and 42 kills of 48 (finishing required), a score, multiplier and targets HUD, a stated objective from the countdown, a results screen with medal, accuracy and best chain, bolt tracers, bursts, camera shake and synthesised cues. Additive: the movement replay still matches the original within 1e-6, and the strike replay (reference movement with the gun held down) is pinned by its own hash. `examples/heatsink-port/{operation,audio}.ts`, `tests/unit/heatsink-port/strike.test.ts`, `tests/browser/heatsink-strike.spec.ts`.
- **Where the Wind Wanders: the traveller's feet now move at the pace of the ground.** The hero animator re-issued `play` with a fresh crossfade and a moving `captureTime` every frame, so the clip phase ran 2.4x to 3.8x too fast (planted-foot slide 5.5 u/s against 3.2 u/s of ground speed, ratio 1.72, derived from the recorded commands and the rig's forward kinematics). It now uses the library's `createLocomotion`, fed the real ground speed once per sim step with a pinned stride phase and a crossfade only on a gait change: phase rate exact, median slide 0.15 u/s (ratio 0.05). The authored walk clip still skates a little on its own (toe p95 about 0.5 to 0.65 u/s); stride warping or foot IK is the follow-up. Unit tests recompute the gait table from `hero.glb` and run the library foot-slide meter; evidence and frame strips in `evidence/where-the-wind-wanders-port/rework/`. Software GL only; real-GPU feel is the owner's to confirm.
- **Aura Links 3D: the golfer no longer reads as slanted, and the club head decides the strike.** The legs were children of the hips, so the hip hinge rotated them too: at address the thighs leaned 17 degrees and both ankles sat 0.23 m behind the stance, on top of 36.7 degrees of trunk flex. Two-bone leg IK now keeps the ankles planted with the knees bent toward the ball (about 32 degrees of flex), and the spine reads about 28 degrees from the hips with the head over the ball. The ball now launches when the club head's swept path meets it (`game/contact.ts`), with a timed fallback so a missed contact can never soft-lock the hole, and the club is attached through the library `attachToBone`. Software-GL frames only; real-GPU look is unchecked.
- **Ninja Runner: crates and beams are solid.** With the reworked contact rules (default in the game; `?rules=original` keeps the original's pass-through), an unavoided hit stops the runner, knocks it back (bump 0.55 m, crash 0.95 m past 21.5 m/s) and breaks the obstacle into physical debris (planks bounce, slide and fade); a dash or attack still breaks it cleanly. Feedback runs through the library impact kit (`createImpactFeedback`, `createHitStop`, `createCameraShake`): hit-stop, trauma shake, a tier cue. The original-rules replay is unchanged (`tests/unit/ninja-runner-port`, 86 tests).
- **Aura Diamond 3D: the batter holds the bat, fielders wear gloves, the bat helps decide the hit.** The game passed its hand-pose bones as arrays where the engine reads `{ x, y, z, w }` objects, so the arms never moved while the bat floated beside him; fixed, with the bat and gloves attached through `attachToBone` (a failed attach is now loud, the route-side fallback that put the bat on the ground is deleted). The pitch now reflects about the swinging bat's face (`batContact`, bounded to 14 and 9 degrees from the timing model), and the swing accelerates into contact instead of stopping there. Software-GL measurements in `evidence/aura-diamond-3d/rework/`; not real-GPU.
- **Aura FC 3D: the players now actually kick, and the doubled legs are gone.** Four causes, all measured. (1) The GLBs' `Shoot` clip is not a kick (the right foot travels 0.28 m at a peak 1 m/s), so the game drove procedural shorts and sock boxes through a real swing beside legs that barely moved: that was the double frame. The boxes and the procedural limb pose are removed; the athlete is one skinned body. (2) New `KickTap` / `KickPass` / `KickShot` clips are baked into both athlete GLBs with analytic two-bone leg IK (`tools/aura-fc/bake-kick.mjs`, no new Meshy credits): plant foot fixed (under 1.2 cm drift), boot back, accelerating through the ball, follow-through, boot tip inside the ball radius at the sim's launch fraction. The clip phase is the swing progress (`kickT / kickDur`), so the boot meets the ball on the exact frame the sim launches it (error under one frame across 95 simulated kicks) and a hit-stop freezes the swing. (3) The default animation path ignores `AuraAnimationSpec.speed`, so every clip speed the game set was a no-op and a planted foot slid 0.3 to 1.2 m/s; run cycles now advance with distance travelled (planted-foot slide RMS 0.05 to 0.11 m/s from jog to sprint, 0.14 to 0.35 m/s on the walk clip). (4) The pale slabs and flaps at the hips (the other half of the double-framed look) are bridging triangles the Meshy auto-rig left between body parts that move independently (left thigh to right thigh across the shorts seam, hand to hip); in a kick pose 328 triangles stretched past 3x and some past 100x. `tools/aura-fc/skin.mjs` softens the skin weights around them (no geometry removed): across the walk, run, sprint, kick, jump and tackle clips only 21 triangles of the striker (17 of the keeper) stretch past 2x and none past 5x. Sim fixes found on the way: the kicker now turns to face the kick line during the swing (up to 176 degrees off before) and is planted for it; a swing interrupted by a tackle, steal or stun no longer fires later as a phantom pass in a stale direction (seen 7 to 68 s after the swing in every simulated match); the AI no longer starts a swing during the kickoff countdown, where the ball launched a second after the animation ended. New unit tests `tests/unit/aura-fc-3d/` (29), a QA hook (`window.__AURA_AURA_FC_3D__`: `freezeAtKick`, `step`, `focusFastest`) and a remote filmstrip spec `tests/browser/rework-fc.spec.ts`. Known limits: the shirt colour is a whole-mesh tint (the shorts and socks kit blocks are gone until runtime nodes expose bone sockets); the library `createLocomotion` is not used because its midpoint clip switching and 0.6 rate clamp slide 3 to 7 times more than the game's switch points on this rig (numbers in `locomotion-sync.test.ts`); crosses still use the pass swing.

### Likeness and brand

- **Borrowed lore renamed at the source in Serpentine Sky Run, Shadowstep Gauntlet and Cumulus Dash; the runtime label masking is gone.** The three games no longer hide another game's character, move, item and place names behind `installNeutralLabels` (deleted, with `apps/showcase-port-shared/neutralLabels.ts` and Serpentine's `displayText` layer): every identifier, string, QA hook and test now uses the games' own names (for example Surge, Vital Seed, Grapple Staff, the Serpent Hall, Spirit, Spiral Orb, Beast form, Lantern Village, Sky Pearls, Glider, Cumulus Ridge; QA globals `__AURA_SERPENTINE_SKY_RUN__`, `__AURA_CUMULUS_DASH__`, `__lanternhold`). Behaviour is unchanged: all 247 unit tests of the three games pass and the replays still match the captured original runs, which stay as captured; `tests/unit/_support/legacy-names.ts` maps the captured names in tests only, and `courseDigest` takes an optional type-name mapper so the Shadowstep test reproduces the captured digest exactly. Also: hand-typed `engineVersion` strings dropped (Hoops, Diamond, Links, Red Zone, Teleoperator), licensed font stacks in FC, Iron Crown and Aura Slam, the Red Zone cup asset key renamed `rzChampionCupMeshy`, `.vercelignore` patterns anchored (same ignore set) plus `/evidence/` so a clean deploy stays under the file limit, and the game-checks lore list extended.
- **Likeness and brand cleanup of shared models.** The trophy cabinet (framed photographs of people), the rooftop athlete face scans and the Bean Brawl Race yellow bean (a Pikachu-like face) no longer carry those textures: base-colour atlases are softened or the marks painted out, with new hash-named files, updated manifests and content-based tests (`tests/unit/likeness-audit`). A texture-by-texture audit of every served GLB is in `docs/audit/likeness-brand-audit.md`.
- **Iron Crown: the Crown Arena no longer shows framed photographic portraits.** The shared trophy-cabinet model's baked atlas holds small framed photographs of people; the arena now builds its two cabinets from instanced primitives (wood frame, shelves, gold cups, flat crimson banners with gold borders; eight draws) and `tests/unit/likeness-audit/iron-crown-stage-props.test.ts` fails if the scanned cabinet, its hash or its bytes come back into the app. The other Iron Crown stage props were scanned for photographs and real marks: only generic signage ("RAMEN") and small panels, no faces or brands found. Evidence: `evidence/iron-crown/rework/portraits/`.
- **Athlete models repainted in Diamond, FC, Links and Red Zone (no photographic faces, lettering, crests or brand marks).** `diamondAthlete`, `fcSoccerStrikerMeshy`, `fcGoalkeeperMeshy`, `linksGolferAthleteMeshy`, `rzQuarterbackMeshy` and `rzDefenderLinemanMeshy` now point at flat-colour models painted by body region (same rig and 23 clips, no textures), generated with `tools/hoops-athlete-retexture/retexture.mjs` (new per-sport config). The eight original athlete GLBs were removed. FC's team tint targets the kit material only. `docs/audit/likeness-brand-audit.md` lists what else still ships real marks (Teleoperator vehicles, rooftop face scans, race textures).
- **Fix: real brand marks and photographic likeness removed from served assets.** The six athlete models (Hoops, Diamond, Links, FC, Red Zone) are repainted in flat region colours (no face, lettering, crest or swoosh); the Formula opponent livery and tyre lettering, the Tsukuba circuit logos and a Dunlop arch texture are cleaned; the unused rooftop face-scan GLBs are smeared and their unreferenced duplicates deleted. Geometry is unchanged, so body shapes that replicate real vehicles still need new art (`docs/audit/likeness-brand-audit.md`).

### Library

- **`clearCameraEye` and `createCameraClearance` (`@aura3d/engine/game`): a chase camera that does not sit inside scenery.** Pulls the eye back along the focus-to-eye line to just before the first solid sample, fast in and slow out. Duneglide uses it with its chapter colliders plus tree, rock and pier columns (trees and rocks have no sim collider, and a camera inside a crown fills the view with it): on the chapter-0 flight the unobstructed chase eye was inside scenery on 153 of 300 sampled steps; with clearance, 3 (all at the 2.5 m minimum distance behind a rider hugging a crown). The eye keeps 1.8 m from colliders, the most the rider's own 1.85 m wall clearance always allows. QA stepping (`stepFrames`, `replay`) now cuts the camera to the chase pose instead of easing from its previous pose, so QA frames show the real camera. `docs/api/motion-camera-clear.md`.
- **`summarizeTextureUpgrade` and `texturedNodesReady` (`@aura3d/engine/game`): wait for textures before capturing.** Textured materials upgrade one at a time after mount, so an early frame, or any frame on a software-rendered runner where each new shader takes tens of seconds, shows plain white models. Saltwind Highway's QA hook now reports `textures()`, and its player car is added to the scene first so it is the first model textured (it used to be last: 12 of 15 textures were in by 480 s on SwiftShader and the car was not). No regression: the same pace was measured on the commits from the Meshy art pass through 4.1.3.
- **One shared quick-switcher bar (`apps/showcase-port-shared/quickbar.css`) replaces the per-game bars in Aura Slam, Iron Crown, Pips Big Leap, Dot Dash 3D, Thermal Drift and Bunker Zero.** It is a single row that scrolls sideways instead of wrapping to four rows on a phone, reserves its height in `--a3d-bar-space` so HUDs sit below it, and has an opt-in centred pill layout for wide screens. Iron Crown moves its fighter and venue pickers into a toggled panel, Thermal Drift's command bar moves from the bottom of phones to the top and its HUD shrinks to fit, and Teleoperator's fleet dock collapses into one chip with stacked cards on phones. The "AURA3D ENGINE" chip and stale "Aura3D 4.0.x" text are gone from the game UIs, replaced by one "Built with Aura3D" link.
- **Smooth on 120 and 144 Hz displays: `createFixedStepPresenter`, `createRecordBlend`, `runMotionGate` and `createFixedStepLoop().alpha`.** Additive. A 60 Hz sim drawn without interpolation stood still on every second frame at 120 Hz and flipped animation clips; the presenter draws between the last two steps (replays and `stepFrames` untouched), and `runMotionGate` fails a game that does not. Defaults of `createFixedStepLoop` are unchanged. Docs: `docs/api/motion-presenter.md`.
- **Motion kit in `@aura3d/engine/game` (additive).** `attachToBone` (role-resolved bone sockets with a loud `ATTACH_BONE_NOT_FOUND`), `createLocomotion` and `proceduralLegSwing` (stride-synced gaits), `createFootSlideMeter` (planted-foot drift and legs-not-stepping check), `createImpactWorld`, `createImpactFeedback`, `createHitStop` and `createCameraShake` (swept collision with one event per contact plus hit-stop, shake, cue, particles and damage), `smoothDamp`, `createSmoothFollow3`, `createRenderInterpolator` and `jitterReport`, and `checkDoubleFrame`. `attachToBone` bone matching is case-, punctuation- and rig-prefix-insensitive with forearm, upper-arm, shoulder, thigh, shin, foot and hips roles for Mixamo, Meshy, Rigify, Unreal, glTF Avatar and Biped naming, and `ATTACH_BONE_NOT_FOUND` lists the tried names. Docs: `docs/api/motion-*.md`. These are pure TypeScript with no DOM, so they run in unit tests and QA hooks.
- **API: `.position`, `.rotate` and `.lookAt` on scene node builders (and instanced and batched handles) accept an array as well as separate numbers**, like `.scale` already did (`primitives.box().position([1, 2, 3])`). The array form was the most common first-draft type error after `app.camera` and `setUniform` being optional; the signatures are overloads, so existing calls are unchanged.

### Docs and tooling

- **Docs: `docs/agents/recipes.md`** (complete compiled scenes for the five common tasks) and the `.runtime({ id, mutable: true })` rule in the quickstart. In the cold-start trial, 8 of 15 runs spent all 40 turns reading `dist/` without writing a scene; with the recipes the median dropped from 40 to 13 turns (see `evidence/agent-eval/REPORT-after.md`).
- **Docs: type traps table in `docs/agents/recipes.md`** for the strict `tsc` errors agents hit on a first draft (`app.camera` and `setUniform` are optional, `translate` is on the runtime handle, `geometry.define` has no `kind`, `material.custom` option shapes).
- **Docs: black frame checklist** in `docs/agents/troubleshooting.md` and the sized-wrapper advice in `docs/agents/recipes.md`.
- **Tests: three stale test doubles fixed** (`prd03-s18c-custom-passes`, two cases in `prd03-t0-16-statecache-invalidate`). Their fake WebGL host lacked `lifecycle.bindOutput`, which `runV2LdrTail` has called since 4.0.4; they fail the same way on the commit before the frame-cost change, so they were never a regression of it.
- **Tooling: the cold-start scorer scores the forest task on a reduced canvas and frame plan** so the 10,000-instance scene completes on software GL.

- **Lessons learned and automated game checks.** `docs/agents/lessons-learned.md` catalogues every mistake from the 4.1.x and 4.2.0 programs (rendering, motion, game design, assets and likeness, naming and copy, build and deploy, verification, agent process) with the API or check that prevents it; `docs/agents/new-game-checklist.md` is the one-page pre-flight and acceptance list. `node tools/game-checks/run.mjs <game-slug|--all>` runs 13 per-game checks (old names and "port" wording, engine chip, own quick bar, canvas size after ready, fixed-step without presenter, hit-stop on frozen time, array bone poses, brand and lore terms, asset sha256, hand-rolled kits, three.js and vendored bundles, runtime text masking, fonts, tracked screenshots) and 3 repo-wide checks (unanchored `.vercelignore`, hand-typed game counts, Meshy caps). Baseline over the 26 games in `docs/audit/game-checks-baseline.md` (23 errors, all runtime label masking of borrowed lore in three games; 32 warnings).

### Site

- **Site and docs: an honest three.js comparison.** The homepage comparison and `/docs/aura3d-vs-threejs.html` are rewritten as a side-by-side with where Aura3D wins (scene source length in 4 of 5 bench scenes, game kit, safety, agent workflow), where three.js wins (7.7x to 8.7x smaller bundle, first frame, frame time, cold-start authoring speed 4 vs 10 median turns, breadth, maturity), ties, when to choose which, what the evidence does not prove, and how each number was measured; every row names its version and caveat (software GL, one author, n). The code panels are the real bench PBR viewer sources (49 vs 24 lines). Unsupported claims are removed from the comparison surfaces: `~120 lines vs 18`, `83% less code`, `15 / 15`, `zero-dependency` (the engine depends on 15 sibling packages), `14 fragile packages`. `docs/aura3d-vs-threejs.md` is v3 and the capability matrix is v3 (60 rows; row 16 corrected, since cube, array, stereo and chase cameras exist; new rows for the motion kit, render interpolation, `warmPrograms`, the judge CLI, cold-start authoring and frame cost).
- **Site claims corrected (marketing, docs, llms files).** The unverified "800K+ catalog assets" / "~850K catalog" figure is removed everywhere (homepage stat, docs, llms-full, CLI index label, template comments) and replaced by the counted 652 admitted assets in the repo manifest; "zero-dependency", "MIT licensed" (the repo has no LICENSE file: copy now says MIT is declared in package.json), "WebGPU compute" and several per-game card claims (Aura Slam World Tour, Apex vehicle count, Thermal Drift cannons) are corrected or softened. `marketing/scripts/check-site.mjs` now fails if the homepage packages or admitted-assets stat disagrees with its counted source or the retracted figure returns. Audit: `docs/audit/site-claims.md`.
- **The site states the true game count, generated from one inventory.** `docs/workflows/game-inventory.json` (built by `tools/site/gen-game-inventory.mjs` from the catalog and the routes the production build serves) lists 26 live games and counts the three V2 builds (Thermal Drift, Apex Overdrive, Grid Dispatch) as variants, not extra games. The homepage ("4 playable games", "Fifteen games"), the showcase index, README, `llms.txt` and the social-card generator read that number instead of hand-typing it, `marketing/scripts/check-site.mjs` fails when any user-facing file states a different count, and the showcase index is regenerated by `tools/site/gen-showcase-index.mjs`, grouped by genre with 1x and 2x card images built from the final screenshots (`tools/site/build-card-images.mjs`).

### Known issues

- Teleoperator: every vehicle is now an original generic design, but the hatch, the wagon-style sedan and the van still read as familiar real shapes, and some Meshy-added emblem-like marks are covered by thin plain discs (flat dots up close). `docs/audit/likeness-brand-audit.md` lists live games that still carry content for an owner's review (Aura Clash face textures, Courier vehicle atlases, a trophy name in Red Zone). Name clearance: the new game names have had a web screen only, not trademark clearance.
- Gridlock Courier: after a long jump the road can appear in one screenshot and vanish in the next; the first frames that showed no road were not reproduced after the fixes above and the root cause is still open (4.2.0 work).
- All evidence is software WebGL2; none is real-GPU evidence. The legacy post chain still darkens frames with bloom or vignette on (see 4.1.2).

## 4.1.3 (2026-10-24)

A patch release: the stock-build fix, a large software-WebGL2 frame-cost cut, library kits extracted from the games, corrected API deprecation annotations, a remote-first `look capture`, a rewritten documentation set, and the native Aura Slam route polish. No export is removed or renamed.

### Fixes

- **Fix: root `@deprecated` annotations corrected (annotation-only, no export removed or renamed).** 24 live public-path names are no longer marked deprecated: the scatter and merge planners (`scatterAlongPath`, `scatterInArea`, `scatterTransforms`, `splitScatterByDistance`, `createScatterRandom`, `mergeStatic`, `mergeStaticByKey`), `createAnimationController`, the `sky`, `water`, `weather`, `character`, `decals`, `editor` and `navigation` builders, `compilePromptPlan`, the evidence helpers (`collectAuraSceneEvidence`, `collectPromptAnimationEvidence`, `evaluatePromptAnimationPublishReadiness`, `createCaptionTimingProof`), and `AuraColor`, `AuraNodeBuilder`, `GamePlatformerEvent`, `validatePlatformerMotion`, which shipped templates, games, docs and skills import from the root. 47 annotations remain, and every message now names a replacement that exists (`@aura3d/engine/renderer`, `@aura3d/engine/devtools`, `@aura3d/animation`, `@aura3d/assets`, `@aura3d/workflows`, `createAuraApp`, typed `model(assets.x)`) or says there is none. Two earlier messages pointed at subpaths that were never in the package exports (`@aura3d/engine/animation`, `@aura3d/engine/assets`). Root exports now: 282 value exports, 240 live, 42 deprecated (`docs/api/root-exports.md`).
- **`aura3d look capture` now defaults to a remote runner, and template `npm test` no longer starts a local browser.** `--runner remote` (new default) starts no browser on the developer machine: it writes `capture-request.json` and prints the remote-run steps, runs a configured runner (`--remote-cmd` or `AURA3D_REMOTE_RUNNER`), or collects a finished remote run with `--from <reports-dir>`. `--runner local` and `--runner gh-actions` still work and now print a warning (additive; nothing removed). In all 27 templates that ran `playwright test`, `npm test` now prints the remote-runner instruction and runs `typecheck`; the browser specs moved to `npm run test:browser` for the remote machine. 8 new unit tests; `tools/package-clean-install` now calls `test:browser`.
- **The game beacon now serializes.** `window.__AURA3D_GAME__` publishes `app`, `scene` and `session` as non-enumerable properties, so `JSON.stringify` and remote capture no longer fail on the circular `app.post`; the handles stay reachable for audit lanes. Cross Hop's local sanitizing setter is deleted; the shared black-frame wrappers import `@aura3d/debug` instead of relative source paths; the four starter templates' HUDs use the licensed Graphik face (Medium) instead of Inter 600. The leftover audit of all 26 games is in `docs/audit/game-leftovers.md`.
- **Frame cost on software WebGL2: cube 666 -> 50 ms, 18,000-instance forest 38.4 s -> 6.4 s per frame.** Three engine causes found by profiling on the remote CPU runner: the legacy LDR postprocess uber-shader (one fullscreen draw ~600 ms, now compiled per feature variant, `LdrPostprocessShader.ts`); single-object tessellation on every instance of `instances.*` (a node whose instances x triangles exceed 262,144 now halves its default segments, never below 16x8 for a sphere; up to 64 instances and authored `params.*Segments` are untouched); and ~15 allocations per instance in the caster/cull bounds (`instancedWorldBounds`, 243 -> 37 ms JS at 18,000). Software WebGL2 only; open items and method in `evidence/perf-frame-cost/README.md`.
- **A stock `vite build` / `vite dev` of an app on the published `@aura3d/engine` no longer fails with `"readFileSync" is not exported by "__vite-browser-external"`.** The root entry statically reached `dist/assets/index.js` (which re-exports Node-only loaders and asset corpora) through `ModelTextureShare`; it now imports `@aura3d/assets/browser`, so no `node:*` module is reachable from the browser entry. New gate `tools/release/consumer-build-smoke.mjs` installs the packed tarballs into a temp project outside the repo and runs `vite build` and `vite dev` for `mini-game`, `racing-starter`, `falling-blocks-starter`, `product-viewer` and a config-less `createAuraApp` hello-world. Verified on packed tarballs with stock `vite build` and `vite dev` for the cube app, mini-game, racing-starter, falling-blocks-starter and product-viewer on Vite 7.3.2 and 7.3.7 (`evidence/stock-build/`); `consumer-build-smoke.mjs` gained `--vite`.
- **Aura Slam menu and portrait layout fixed on the live route.** The menu CSS read type, spacing and column tokens (`--text-*`, `--space-*`, `--leading-*`, `--content-*`) that nothing defined, so every declaration using one was dropped (menu padding 0, headings 16px, cards touching); they are now defined in `examples/aura-slam/ui/styles.css` and a unit test fails on any undefined `var(--x)`. The menu masthead brand gets its styles, the controls hint hides while the menu is open, and the quick-switch bar no longer covers the scoreboard or pause button (portrait: one scrollable row whose height is reserved above the scoreboard via `--quick-bar-space`; desktop: ends left of the pause button). Frames and measured geometry: `evidence/live-slam/ui-fix/`.

### New and promoted library kits

- **Library kits: `installQaHooks` keeps getter extras live, and noise cue layers take `attack` and `loop`.** Both are additive. A hook object with live getters (`ready`, `frames`) now stays live instead of being frozen at install time, and a `NoiseLayer` can ramp up over `attack` seconds and loop the shared 0.4 s noise buffer for its whole `dur` (defaults keep the old full-level, single-pass behaviour). Strange Orbit, Serpentine Sky Run and Where the Wind Wanders now use `installQaHooks` and `createFixedStepLoop`, and Serpentine Sky Run's sound effects run on `createCueBank`: a test replays the original synth and the cue-bank version against the same fake context and finds identical gain, frequency and filter automation for all 11 cues (parameter-level only; not listened to). The other two ports keep their audio because it pans, uses `Math.random`, runs a compressor or needs speed-driven beds the cue bank does not express.
- **Game beacon: `installGameBeacon().publishEvidence(evidence)`.** Routes that do not use `createGame` can publish their per-frame evidence on the frozen library beacon instead of assigning `window.__AURA3D_GAME__` by hand. The beacon fields (`route`, `state`, `frame`, ...) merge under the evidence fields (evidence wins), getters stay lazy, `evidenceGlobals` fills legacy aliases such as `__AURA3D_GAME_EVIDENCE__`, and the live `app`/`scene` handles stay non-enumerable. `getState`, `getFrame` and `getFirstFrameAt` are now optional. Nine index games (links, hoops, fc, diamond, red-zone, heatsink, teleoperator, roadster-rush, slingshot-siege) moved onto it and Dot Dash dropped its sanitizer. Verified on a remote software-WebGL2 spec for Heatsink, Roadster Rush, Aura Hoops and Dot Dash (every evidence key still readable, beacon frozen and JSON-serializable, no errors, guard never reloaded). Slingshot Siege and the other five games are covered by type and unit checks only.
- **`aura3d evidence judge`: the blind A/B model judge is now a CLI command.** `aura3d evidence judge --a <dir> --b <dir> --trials 48 --seed 20261023` runs a seeded, balanced blind comparison of two folders of matched frames through Kiro Prism, reports accuracy, Wilson 95% interval, exact binomial p-value and pixel metrics, and labels every result "model judge" (not human). Replaces the per-game scripts' shared logic in `tools/crayon-capture/`; see `docs/api/cli-asset-tools.md`.
- **One mulberry32 for the games: `createCountedRng` now also exposes `draws`, and `SeededRandom` counts `draws`.** Bunker Zero, Dot Dash, Iron Crown, Apex Overdrive, HEATSINK, Drift & Deliver and Splat Rush dropped their inline mulberry32 copies for `createCountedRng`; a golden test proves every stream is bit-identical to the old code over 2,000 draws per seed (`tests/unit/rng-consolidation/`). `SeededRandom` is xorshift32, a different sequence, so it was not swapped in (that would change every replay).
- **`effects.toon({ bands, outline })` cel pass promoted from Silt & Signal.** Luma banding plus a Sobel outline as a post pass (`docs/api/toon.md`, `tests/unit/toon/`); options are range-checked and throw instead of being ignored. The Silt & Signal port now uses it instead of its own shader.
- **`cameras.chase` gameplay chase camera rig.** A pure, deterministic rig (offset mode with heading smoothing, speed-driven back distance and fov kick, shake; framed mode with exponential smoothing, first-frame snap and a `cut` flag) extracted from six ports. Drift & Deliver keeps only its constants and matches its original camera within 1e-9 over a scripted drive; Ninja Runner, Roadster Hours, Kid Goku, Last Train and HEATSINK drive their own framing through it. See `docs/api/camera-rig.md`.
- **`prefabs.objectiveMarker`, `compassBearing`/`updateCompass` and `drawCanvasMinimap` extracted from the ports.** The Silt & Signal beacon (ring, rim, halo, light column) and compass and the Drift & Deliver minimap now come from the library instead of per-game code; see `docs/api/objective-marker.md`.
- **`attachRootRenderSource`, `RootRenderSourceBridge` and `TypedGLBActor` are exported from the `@aura3d/engine` root.** Skinned-actor games no longer need the deprecated `@aura3d/engine/production-runtime` subpath; Saiyan Snake Way, Ninja Runner and `parity-animation` are migrated (`docs/api/skinned-actors.md`).

### Games and ports

- **Ports on the QA and fixed-step kits: Silt & Signal, Ninja Runner, Last Train and Roadster Hours.** They now install their QA hooks and run their live loops through `installQaHooks` and `createFixedStepLoop`; steps per frame match the old accumulators on 20,000 seeded frames each, replay paths are untouched, and their audio stays hand-written (continuous driven voices are not in `createCueBank` yet).
- **Ports on the QA and audio kits: Drift & Deliver, HEATSINK and Kid Goku.** `installQaHooks` (all three; Kid Goku keeps its own `ready` getter and event-returning `stepFrames` as extras), `createFixedStepLoop` (all three) and `createCueBank` for the oscillator-only cues (Drift chimes and thud, 17 Kid Goku events; the noise-bearing cues stay hand-written). `createFixedStepLoop` gains `resetAccumulator()` so a restart does not inherit a partial step. Replay and unit suites are unchanged and green; the audio equivalence is parameter-level only (see `docs/audit/game-leftovers.md`).

### Documentation

- **Documentation rewritten for agents and developers.** `README.md` (48 KB to 8 KB), `llms.txt` (a one-screen fast path; the long guide moved to `llms-full.txt`), `AGENTS.md` (a Fast path section after the policy block), one canonical `docs/agents/agent-quickstart.md` (about 1.8k tokens), `docs/agents/build-a-game.md` with a compiling sample, `docs/agents/asset-workflow.md`, `docs/migration/from-threejs.md`, a rewritten `docs/aura3d-vs-threejs.md` that uses only the measured, software-GL, one-author figures, and a script-generated `docs/api/root-exports.md` (checked by `tools/docs/check-root-exports.mjs`). The core read path for a new agent is about 9.4k tokens, down from 14.9k (bytes/4 estimate). Docs no longer teach nonexistent commands or import paths, dead links are fixed, 28 history-only files moved to `docs/archive/`, and the skill sources and mirrors are in sync (`docs/audit/RESULT.md`). The Aura3D vs three.js analysis and execution plan is `docs/workflows/aura3d-vs-threejs-analysis-and-plan.md`.

### Known issues

- The legacy post chain tone-maps and encodes on its own and bypasses `OutputPass` until PostGraph v2 migrates it, so frames with bloom or vignette on are about 25 to 40% darker and less saturated than with post off. Unchanged from 4.1.2.
- `primitives.plane({ params: { widthSegments, heightSegments } })` is accepted by the types but renders a single quad (found by the 4.1.2 benchmark; not fixed in this release).
- The Aura3D bundle is much larger than three.js for a one-cube app (about 3.3 MB raw JS and 963 kB gzip in the stock-build smoke) and the default frame cost on software WebGL2 is still higher than three.js after the 4.1.3 cut (measured: `evidence/vs-threejs/RESULTS.md`, `evidence/perf-frame-cost/`). These are software-WebGL2 figures, not real-GPU figures.
- `aura3d migrate three` emits an annotated worklist, not compiling code (for the benchmark PBR viewer it leaves `const scene = scene()` and `renderer.*` and `THREE.*` references). See `docs/migration/from-threejs.md`.
- Camera, objective-marker, toon and port-kit migrations were verified by unit and replay tests and remote software-GL specs; frame equivalence was not diffed pixel by pixel for the camera rig on the five non-Drift ports, and HEATSINK and Last Train never finish under software GL, so those two are unchecked in a browser.
- Audio migrations to `createCueBank` are parameter-level equivalence only (nobody listened); noise-bearing and continuous cues in most ports stay hand-written (`docs/audit/game-leftovers.md`).
- Real-GPU confirmation is still pending for several ports (Drift & Deliver, Silt & Signal, Last Train's full Enter, E, W path, HEATSINK) and for the native Aura Slam route; all automated checks ran on software WebGL2.
- Aura Slam in portrait shows less court width (the camera uses a fixed 15 degree vertical field of view pinned by the G3 render gate).
- Remaining leftovers in games (hand-rolled QA hooks in a few ports, own fixed-step loops, hand-written audio, an LCG copy in 19 places, system-font fallbacks) are listed in `docs/audit/game-leftovers.md`. The `create-aura3d` templates name the Graphik font but do not ship its files, so they fall back to `sans-serif`.
- The repository has no `LICENSE` file although `package.json` declares MIT.

## 4.1.2 (2026-10-24)

A patch release for the black-frame guard misfiring on healthy games in the 4.1.1 production build. No API removals; one new export (`installFrameTap`).

### Fixes

- **Fix: the black-frame guard no longer reloads healthy games.** 4.1.1's guard sampled the world canvas after every `requestAnimationFrame` callback. A WebGL canvas without `preserveDrawingBuffer` reads as zeros outside the task that drew it, so on pages with several animation-frame callbacks per frame (or draws from timers) the guard read black from healthy games and walked them down the ladder; on the 4.1.1 production build Cross Hop, Iron Crown and Bunker Zero each reloaded three times (`?a3d-qr=game,-vfxFog,-post,-compiler`) although `?heal=0` pages rendered fully. The guard now taps the GL draw calls (`installFrameTap`, exported from `@aura3d/debug`) and samples in the task that drew to the default framebuffer, before the browser composites. Draws into an offscreen framebuffer do not count, minimap and HUD canvases are never judged, and `installBlackFrameGuard({ sampling: "raf" })` keeps the old behaviour for pages without WebGL draw calls. A scene that draws but outputs black still reloads exactly once per page load.
- **Verified:** unit tests with a fake GL (draw task, offscreen framebuffer, multi-draw, small canvases, observer errors, dispose) and a simulated browser with HUD callbacks that never draw; a remote spec with a real WebGL2 context without `preserveDrawingBuffer` (lit, sparse draws, timer-driven draws, offscreen-pass-first, dark: no reload; black output: one reload); and the new guard injected into the live 4.1.1 Cross Hop, Iron Crown and Bunker Zero pages (no navigation, rung 0, 4-6 sampled frames each, none black; the same guard reloads Cross Hop exactly once when colour writes are masked). Before/after evidence is in `evidence/guard-fix/`. Software WebGL2 only: not run on a real GPU.

### Tooling and tests (not published packages)

- **Evidence and docs:** live verification of 4.1.0 and 4.1.1 on the production site (`evidence/live-410/`, `evidence/live-411/`), the pin-regression analysis (`evidence/regress-fix/`: Cross Hop and Iron Crown were not rendering regressions, the guard misfired during slow loads) and the guard fix before and after (`evidence/guard-fix/`); `docs/workflows/threejs-parity-gaps.md` is at v10.
- **Specs:** a real-canvas WebGL2 lab for the guard and live-game guard specs (`tests/browser/guard-canvas.spec.ts`, `guard-real-games.spec.ts`, `guardfix-probe.spec.ts`; `selfheal.spec.ts` keeps the synthetic cases).

### Known issues

- The legacy post chain tone-maps and encodes on its own and bypasses `OutputPass` until PostGraph v2 migrates it, so frames with bloom or vignette on are about 25 to 40% darker and less saturated than with post off. This is an engine finding and is not patched in 4.1.2.
- Phase B (a blind model judge cannot tell a Crayon port from its original) is still not met: the judge still separates every port from its original.
- Real-GPU confirmation is pending for several ports (Drift & Deliver, Silt & Signal, Last Train's full Enter, E, W path, HEATSINK and Last Train in an automated run); all automated checks ran on software WebGL2, including the guard fix.

## 4.1.1 (2026-10-24)

A patch release for the problems found by live verification of 4.1.0 and by the Apex Overdrive art pass. No API removals.

### Fixes

- **Fix: the black-frame self-heal no longer fires on healthy pages.** Live verification of 4.1.0 showed it reloading Aura Slam while the loading overlay was still up and a slow CPU renderer had not drawn its first frame, and dark valid scenes could read as black. The watch now waits for readiness (loaded document, no visible loading overlay, no in-flight asset fetches, the app's own `isReady`), counts frames from that moment, samples a 48x32 nearest-neighbour grid instead of a blurred 16x16 copy, calls a frame black only when 0.2% or fewer of the samples are lit, and requires that to persist for 12 samples over at least `max(4 s, 40 x the median frame time)`, so slow renderers wait longer. It steps down once per page load and records why (`?diag=1`, `SAFETY_COMPAT_MODE`). The showcase games and Drift & Deliver share this one implementation. `installBlackFrameGuard` (for pages driven by the `a3d-qr` flag ladder), `QR_HEAL_LADDER`, `qrHealStage`, `qrHealRungName` and `qrHealUrl` are now exported from `@aura3d/debug`. Docs: `docs/api/safety-net.md`.
- **Fix: a custom shader that fails to compile or link no longer blanks the whole frame, and the failure is no longer silent.** A duplicate GLSL variable in one `material.custom` sky shader threw out of the draw loop and took every other draw with it; only the black-frame self-heal noticed. Compile, link and (WebGPU) missing-WGSL failures now get the stable codes `CUSTOM_SHADER_COMPILE_FAILED`, `CUSTOM_SHADER_LINK_FAILED` and `CUSTOM_SHADER_WGSL_MISSING`, a once-per-material `console.error` with the driver log and the offending source lines (mapped back to your own GLSL line when possible), structured `app.diagnostics().shaderFailures` plus a summary in `errors` (so route health and `check-deploy` report `error`), and a line in the `?diag=1` panel. The failing item is skipped (flat magenta with `?diag=1` or `renderer.shaderFailures: "magenta"`) while every other draw continues; strict mode (`strict`, `A3D_QR_STRICT`, `renderer.materialStrictness: "strict"`, or `renderer.shaderFailures: "throw"`) fails the frame with `AuraRuntimeError("custom-shader-compile-failed")` (recorded in `diagnostics().errors` by the async production renderer). `effects.shaderPass` compile failures are reported through the same record. A failed program is not recompiled every frame. Docs: `docs/api/shader-diagnostics.md`; `@aura3d/rendering` exports `getShaderFailures`, `clearShaderFailures`, `setShaderFailureMode`, `formatShaderFailure`, `parseShaderLog`.

### Tooling and tests (not published packages)

- **Test: `public-example-boundary` accepts `url: new URL("./x.glb", import.meta.url)`** as a typed asset definition (the form the Apex Overdrive vehicles use, with a sha256 alongside), instead of flagging it as a raw model URL.
- **Live verification of 4.1.0** (`evidence/live-410/`, `tests/browser/live-index-games.spec.ts`): software-WebGL2 smoke over the Crayon ports and the 15 index games, with hero frames and a results file. Two index games (Cross Hop, Iron Crown) looked near-black in that capture; the regression probe (`tests/browser/pinregress.spec.ts`, `evidence/regress-fix/`) showed both render fully at engine defaults, and the dark frames were the old guard escalating during a 95 MB and 38 MB asset load. That is what the guard fix above addresses.

### Known issues

- The legacy post chain tone-maps and encodes on its own and bypasses `OutputPass` until PostGraph v2 migrates it, so frames with bloom or vignette on are about 25 to 40% darker and less saturated than with post off. This is an engine finding and is not patched in 4.1.1.
- Phase B (a blind model judge cannot tell a Crayon port from its original) is still not met: the judge still separates every port from its original (it picks the original in 73% to 100% of trials, except Splat Rush where it picked the port as the original in 83%, a reversed result, not a pass).
- Real-GPU confirmation is pending for several ports (Drift & Deliver, Silt & Signal, Last Train's full Enter, E, W path, HEATSINK and Last Train in an automated run); all automated checks ran on software WebGL2.

## 4.1.0 (2026-10-24)

A large release: eight reusable kits extracted from the eleven Crayon game ports and the Aura Slam 3D conversion, plus the engine fixes those games exposed. Everything below is in the published `@aura3d/*` packages unless it is listed under Tooling and examples.

### Highlights

- **Library kits for games:** a published game kit that defaults on at `@aura3d/engine/game`, a QA and replay hook kit, an opt-in runtime safety net (`?diag=1`, black-frame self-heal), a procedural audio synth kit, a production model loader, a GLSL chunk library, seeded scatter planning with static merge, and racket-sport kits (exact ball flight, scoring, athlete rig).
- **Engine fixes found on real hardware and in production builds:** sun shadows no longer darken far more than the caster's footprint, instanced and batched meshes show their textures, empty instance arrays no longer blank the canvas, custom shaders are NaN-safe on Apple GPUs, and repeated `model()` nodes share decoded textures.
- **CLI asset tools:** `assets optimize`, `assets merge-clips`, an isolated `assets import-meshy`, and a `meshy ledger` command.
- **Deprecations extended:** the ten deprecated `@aura3d/engine/*` subpaths and the deprecated root symbols are now planned for removal in 5.0.0, not 4.1.0 (see Deprecations).

### Library kits

- **New: `game.racketSports().scoring(rules?)`** (`createRacketScoring`): a pure game/match/tiebreak scoring state machine for rally sports. The defaults are the Aura Slam tennis rules (4 points win by 2, first to 3 games leading by 2, tiebreak to 7 win by 2 at 3-3); `pointsToGame`, `winBy`, `gamesToMatch`, `matchWinBy` and `tiebreak` are configurable, so table-tennis style formats work too. `awardPoint(state, side)` returns a new state plus `gameWon`/`matchWon`/`tiebreakStarted`, and `label(own, opponent)` gives 0/15/30/40/AD. Verified point for point against the original tennis simulation over 2,000 seeded matches.
- **New: `game.racketSports().ballFlight(config)`** is an exact, frame-rate independent ball-flight kit for racket sports (x lateral, y along the court, z up): closed-form flight under gravity and drag, exact-time bounce/net/tape/board events, surface rebound and rolling, a shot solver that clears the net, a serve solver and a loose-ball settle. It was extracted from the Aura Slam 3D simulation and reproduces the original game's physics to 1e-12 (`docs/api/ball-flight.md`). The existing `stepBallPhysics` remains as the simple model.
- **New: `game.racketSports().athleteRig`** (`docs/api/racket-athlete-rig.md`): a procedural racket-sport athlete extracted from the Aura Slam port. `locomotion()` is a pure stride/split-step/slide/planted-stance solver and `applyLimbs()` poses leg, arm (two-bone IK) and racket cylinders from root-local points; `solveKnee()` is the knee helper. Verified bit-identical against the original game's pose code (60,000 cases). The five existing geometry helpers moved to an internal module and are re-exported unchanged.
- **New: `createBindingStore` in the game kit (`packages/game`)**: validated, persisted, rebindable input bindings (keyboard primary + optional alternate keys, controller buttons), reserved keys with custom messages, conflict detection, per-device fallback on corrupt or wrong-version storage, and `saved: false` instead of throwing on write failure. Extracted from the Aura Slam 3D controls store; an equivalence test shows it validates, persists and restores identically when configured with that game's actions. It is exported from `@aura3d/game` (private until the game kit is published through `@aura3d/engine/game`).
- **New: QA and replay kit** (`docs/api/qa-kit.md`): `installQaHooks`, `createFixedStepLoop` (alias `fixedStepLoop`), `readQaParams`, `createCountedRng` and the hook-name helpers, exported from `@aura3d/engine`. They replace the `window.__AURA_<GAME>__` hooks and fixed-timestep loops that every Crayon port copied into its own `main.ts`. The Splat Rush port is migrated as the reference.
- **New: opt-in runtime safety net in `@aura3d/debug`** (`installSafetyNet`, `resolveQualitySwitches`, `createBlackFrameWatch`, `installDiagnosticsPanel`). Parses the shared quality URL switches (`?post=0 ?shadow=0 ?env=0 ?sky=0 ?aa=0 ?quality=low ?tm=aces ?heal=0 ?diag=1`), reloads one rung down a compatibility ladder when the canvas stays black (`SAFETY_BLACK_FRAME` / `SAFETY_COMPAT_MODE`), and shows a GPU diagnostics panel (renderer, limits, draw calls, shader compile/link failures, context loss, last errors). Nothing runs unless `safety` is set; see `docs/api/safety-net.md`.
- **New: `defineModelAssets(manifest, options?)` and `modelsEnabledFromUrl()`** declare a game's GLBs once with the sha256 and same-origin URL the production bridge requires, validate them at definition time (a bad hash or cross-origin URL used to draw nothing silently), return typed refs, and carry the procedural-fallback switch (`?models=0`, or `enabled`) as an option. See `docs/api/model-loader.md`.
- **New: procedural audio synth kit in `@aura3d/audio` (also `@aura3d/engine/audio`).** `createCueBank({ cues })` plays sample-free cues built from oscillator and filtered-noise layers (envelopes, pitch glides, delays, detune) on the page's single `AudioContextManager`, with first-gesture unlock, a master mute and key binding (`install()`), SFX/music buses, a voice budget with priorities, per-cue cooldown/concurrency limits and music ducking. `createStepSequencer` is a lookahead music scheduler, `createToneLoop` a parameter-driven bed (engine drone, wind, pad), and `midiToHz`, `noteFrom`, `SCALES`, `scaleSemitones` and a deterministic `createNoiseSource` cover pitch and noise. It replaces the hand-rolled Web Audio code the ports each carried; the Splat Rush port now uses it. See `docs/api/audio-synth.md`.
- **New: recorded takes in the synth kit** (`createSampleSlices`, `SampleSlices`; docs in `docs/api/audio-synth.md`). Plays one slice of a sprite sheet per call on the cue bank's buses, never repeating the previous take, through an optional low-pass, gain and stereo panner, with a procedural fallback until the sheet decodes. `CuePlayParams.data` carries a free-form payload to a cue's layer function. Extracted from Aura Slam's `tennis-audio.js`.
- **New: author GLSL chunk library for `material.custom`** (`docs/api/glsl-chunks.md`). `#include <a3d_math>` (saturate, safe divide/sqrt/acos/normalize, remap, `a3dFinite`), `<a3d_noise>` (sin-free hashes, value and simplex noise, fbm, ridged), `<a3d_sky>`, `<a3d_fog>` (linear, exp2, analytic height fog), `<a3d_triplanar>`, `<a3d_toon>`, plus `<colorspace_decode>` and the new `<colorspace_encode>`. All are GLSL ES 3.00, `a3d`-prefixed, NaN-safe and `pow`-free; a material `patch` or `registerShaderChunk` still overrides them. Verified on the mock device and on a real WebGL2 context (every chunk links; known-value probes render exact colours). They are GLSL only, so a material that includes them has no WGSL twin.
- **New: scatter planning and static merge** (`scatterAlongPath`, `scatterInArea`, `splitScatterByDistance`, `scatterTransforms`, `createScatterRandom`, `mergeStatic`, `mergeStaticByKey`; docs in `docs/api/scatter-merge.md`). Seeded, filter-stable placement along paths or over areas (exclusion zones, minimum spacing, height and slope filters, radius LOD bands) that feeds `instances.*`, and a transform-and-tint baker that turns many static parts into one geometry per material. Extracted from the hand-written placement and merge code in the Crayon ports; the Cloud Runner mesa layout is reproduced exactly for its seed in `tests/unit/scatter`.

### Engine fixes

- **Fix: `material.custom` shaders are NaN-safe on real GPUs.** GLSL leaves `pow(x, y)` undefined for a negative base; software GL evaluates it, but Apple/Metal GPUs return NaN, which blending writes into the HDR target and bloom smears over the whole frame (a black scene on an Apple M4 Max in one port). Custom shaders whose source uses `pow` now get a total `a3dPow` (`pow(max(abs(x), 1e-30), y)`, applied through a `pow` macro), and the output stage and the bloom downsample drop non-finite samples (`a3dFinite`). A negative base now yields `pow(abs(x), y)` instead of NaN. Not yet confirmed on the reporting machine.
- **Fix: the game kit imported the deprecated `@aura3d/engine/contracts` subpath**, so every game using `@aura3d/engine/game` printed a deprecation warning that said removal in 4.1.0; it now imports from the `@aura3d/engine` root.
**Fix: directional (sun) shadows no longer darken far more than the caster's footprint.** The forward path samples one cascade per render item, and a large receiver such as a ground plane has fragments whose light-space depth lies beyond that cascade's fitted depth range; the manual depth compare treated them as shadowed against the cleared depth of 1.0, so one small caster shadowed a whole half of the ground (about 80,000 of 230,400 pixels at fov 15; about 500 after). The receiver depth is now clamped to [0, 1] in every directional sampler (generated forward chunk, legacy core library, packaged `pbr-direct`, WebGPU forward), like a hardware compare sampler. `tests/browser/shadow-footprint.spec.ts` and `examples/shadow-lab/` reproduce and guard it. Projects that switched sun shadows off because every receiver rendered fully shadowed (for example the Ninja Runner port) can switch them back on.
- **Fix: `instances.mesh` and `batched.mesh` now honour the material's texture maps.** The batched/instanced handler only built the scalar PBR material, so `texture`, `normalMap`, `emissiveMap` and the other map slots (URLs, asset refs and `texture.*` handles) were dropped and the surface rendered white; ordinary primitives got them from the post-mount textured upgrade, which batched nodes never joined. The handler now runs the same upgrade once per node and swaps in the `TexturedPBRMaterial` when it resolves (the scalar material until then); dispose releases it. Also: a multi-geometry `batched.mesh` drew nothing unless `qualityRebuild.flags` enabled `tiers.batching`, because the packed multi-draw route's marker items need that submit path; without the flag it now uses per-geometry instancing (`fallbackReason: "tiers-batching-off"`). A `texture.data` handle used as a base-colour map must declare `colorSpace: "srgb"` (binding validation rejects linear base-colour textures).
- **Fix: `createGame` from `@aura3d/engine/game` returned the headless stub unless the caller passed `qualityRebuild: { flags: ["game"] }`.** That entry point is itself the opt-in to the real game kit, so the `game` lane now defaults on there; `-game`, `none`, the `?a3d-qr=-game` URL and `A3D_QR_GAME=0` env still turn it off. The root `createGame` in `@aura3d/engine` stays the headless stub and now logs `CREATE_GAME_STUB` once, pointing to `@aura3d/engine/game`. The game kit imports from the `@aura3d/engine` root instead of the deprecated `@aura3d/engine/contracts` subpath (removal is planned for 5.0.0). The kit was already published as the `@aura3d/engine/game` subpath of the root tarball (no new package); a `racing-starter` build against the published 4.0.8 tarball was used as the check. Docs: `docs/api/game-kit.md`.
- **Fix: an empty instanced node no longer blanks the canvas.** `instances.<primitive>` and `instances.model` with zero transforms used to throw at build time, and a zero-length instance array threw `INSTANCING_CONTRACT` inside `ForwardPass` (before sorting), which stopped the frame. Zero instances is now valid: the compiler skips the node and reports `INSTANCES_EMPTY`, `batched.mesh`/`instances.mesh` with no live members emit nothing, and `ForwardPass` drops zero-length instanced items. A geometry `drawRange` of count 0 (three's `setDrawRange(0, 0)`) draws nothing instead of throwing.
- **Fix: empty `points` / `lines` no longer throw.** Zero positions builds and compiles to nothing and reports `GEOMETRY_EMPTY`; a one-point polyline is still an authoring error.
- **Perf: repeated `model()` nodes of one GLB share decoded textures.** `createTypedGLBActor` now takes a ref-counted `GLTFSharedTextureCache` per (asset url/id/sha256, decode options) when none is passed, so N nodes decode and upload each glTF image once instead of N times (20 actors of a 3-image GLB: 60 decodes before, 3 after). Textures are freed when the last actor disposes; `shareTextures: false` opts out and `cloneSkinned` keeps its own cache. Geometry buffers are still per node.
- **Fix: example and app entry modules survive production bundles with plain imports.** The root `sideEffects` allowlist now covers `./examples/**`, `./apps/**` and `./templates/**`, so the eleven port wrappers dropped their `__AURA_PORT_MODULES__` workaround.
- **Fix: the cue bank's mute key did nothing unless an `onMuteChange` callback was passed.** `install()` evaluated `options.onMuteChange?.(this.toggleMute())`, which skips the toggle when the callback is absent. It now toggles first and then notifies.

### Behaviour changes

- **Directional shadows cover less ground.** After the shadow depth fix scenes with a `shadow: true` sun look different: the large dark areas on ground planes shrink to the casters' footprints. Check scenes that were tuned around the old darkening.
- **`createGame` from `@aura3d/engine/game` now has the game lane on by default**; the root `createGame` stays a headless stub and logs `CREATE_GAME_STUB`. Opt out with `-game`, `none`, `?a3d-qr=-game` or `A3D_QR_GAME=0`.
- **Fix: `handle.setUniform` on a model node no longer throws.** Without a custom material it is a once-per-uniform `MODEL_SETUNIFORM_NOOP` warning; with `material.custom` it writes as before.
- **Fix: `scene({ children })` no longer returns an empty scene.** `scene(init)` accepts `children`, `background`, `camera`, `timeline` and `diagnostics`; any other key or a non-object throws `invalid-scene-options`.
- **A multi-geometry `batched.mesh` without `qualityRebuild.flags` enabling `tiers.batching`** now falls back to per-geometry instancing (`fallbackReason: "tiers-batching-off"`) instead of drawing nothing. Base-colour maps on instanced nodes need `colorSpace: "srgb"`.
- **`material.custom` colour output is linear light** that the output stage encodes (and the default ACES operator tones down); use `#include <colorspace_decode>` with `toneMapping: "none"` to get the authored colours. The default is unchanged.

### CLI

- **New: CLI asset tools** (`docs/api/cli-asset-tools.md`). `aura3d assets optimize --file in.glb --out out.glb --role hero|vehicle|character|prop|background` (role vertex and texture budgets, float32 geometry kept), `aura3d assets merge-clips --base rig --out file.glb name=clip ...` (merge Meshy animate clips into one rig by node name; a foreign skeleton is rejected), `aura3d assets import-meshy <dir> --into <assets-dir> --prefix <game> --name <role>` (isolated admission in a temporary project; it is the default inside the Aura3D monorepo, so shared `aura.assets.json`, `src/aura-assets.ts`, `public/aura-assets/*` and `aura-evidence/*` are never written; `--shared-manifest` opts out), and `aura3d meshy ledger status|reserve|settle|reconcile|list` (per-game and global credit caps under a lock; a rate-limited or timed-out call stays `unconfirmed` and keeps counting instead of being recorded as a failure). The `meshy-cli` and `aura3d-assets` skills point to the new commands.

### Deprecations

- The ten deprecated subpaths `@aura3d/engine/{contracts, media-node, apps, rendering, rendering/production-runtime, rendering/webgpu, production-runtime, advanced-runtime, assets/browser, workflows/production}` and the deprecated root symbols in `packages/engine/src/public/index.ts` keep working in 4.1.0. Their announced removal moves from 4.1.0 to **5.0.0**: the warning text, `removeIn` in `aura.exports.json` and the `@deprecated` notes now say 5.0.0. Replacements are listed in `docs/migration/4.0-to-4.1.md`.

### Tooling and examples (not published packages)

- **Aura Slam 3D native port** (`examples/aura-slam/`, wrapper `apps/showcase-aura-slam/`, not routed): a typed, differential-tested simulation (physics, strokes, rules, AI, swipe, input), pose and rig, renderer, audio and UI shell. The live route is not swapped: Auto mode does not yet match the original's autoplay, the live-game replay gate and matched-tick render parity are not met, desktop draw calls (about 261) are above the 150 budget, and the tour, tournament and online screens are deferred.
- **Meshy art pass over the eleven Crayon ports** (about 4.2k credits at last count by the helper ledger, which undercounts rate-limited calls) and the look-spec extractor under `tools/crayon-capture/`.
- **Apex Overdrive** (`showcase-roadster-rush` and `-v2`) runs on a native Aura3D simulation; the 1.1 MB third-party `engine.js` bundle is gone.
- **The 15 index games** dropped their blanket post, compiler and fog pins and share a black-frame self-heal; every port page supports `?diag=1`. Strict live-port smoke specs, a hi-dpi spec and the port page generator were added.
- Docs: `docs/archive/docs/whats-new-4.1.md`, `docs/archive/docs/migration/4.0-to-4.1.md`, `docs/workflows/game-conversion-playbook.md`, `docs/aura-slam/ARCHITECTURE.md`, and the topic pages under `docs/api/`.

### Verified vs not verified

- **Verified:** unit and differential tests (see each kit's tests), typecheck, build, public-API contract, surface diff, export and import checks, and remote runs on software WebGL2 (SwiftShader) in headless and headed Chromium.
- **Verified on real hardware for some ports only:** an Apple M4 Max (ANGLE/Metal, WebGL2) was used by the owner for Drift & Deliver, Silt & Signal and Last Train via `?diag=1`. The NaN fix for the black Drift scene and the new Silt rings are not yet confirmed there.
- **Not verified:** any hardware-GPU run of the full port set (blocked on cloud GPU quota), real-headset WebXR, and performance on weak GPUs (several ports use 130 to 1,400 draw calls).
- **The Crayon ports are not indistinguishable from the originals.** Under the blind model-judge protocol (a model, not a human; seed 20261023) the judge still separated every port from its original (original identified in 35 of 48 trials for HEATSINK, the best result, 39 of 48 for Roadster Hours and 47 or 48 of 48 for most others; for Splat Rush the result reversed to 8 of 48 because the original's cards overflow at the test size); structural metrics improved but Phase B of `docs/workflows/threejs-parity-gaps.md` is unmet.

## 4.0.8 (2026-10-23)

Fixes found by taking the eleven Crayon ports through the production build and a real browser.

- **Fix: `material.custom` shaders now receive real `u_viewMatrix` / `u_projectionMatrix` on the app path.** They were identity matrices, so view-space effects (a headlight beam, view-dependent fog, billboards) drew nothing. The camera now supplies view and projection alongside the view-projection matrix. Cube-camera and mirror passes still hand custom shaders the bare view-projection.
- **Fix: self-registering `agent-api` modules (`instancedMesh` and similar) are no longer tree-shaken out of production bundles.** A `sideEffects` allowlist dropped them, so instanced scenes drew nothing in a built app while working in dev.
- **Fix: `material.custom` no longer silently skips a draw when a declared vertex attribute is unused.** The GL compiler drops an attribute the shader never reads; binding now warns `CUSTOM_ATTRIBUTE_UNUSED` and draws. A missing `a_position` still fails loudly.
- **New: `#include <colorspace_decode>` for `material.custom`** defines `a3dSrgbToLinear(vec3|vec4)`. A custom shader writes linear light that the output stage sRGB-encodes (and the default ACES operator tones down), so the visible colour was not the authored hex; `docs/api/public-api.md` now says so. To get authored colours, include the chunk, wrap the output in `a3dSrgbToLinear` and set `output: { toneMapping: "none" }`. The default is unchanged.
- **Known, not reproduced:** a report that sun `shadow: true` rendered one large instanced/skinned scene fully shadowed could not be reproduced on a minimal scene (`tests/browser/shadow-large-scene.spec.ts` guards the simple case); the Ninja Runner port ships with sun shadows off.
- **Tooling and examples (not published packages):** strict live-port gameplay smoke with render checks, the port page generator, the look-spec extractor, and the art-fidelity pass over the eleven ports (per-game results and remaining gaps in `docs/workflows/threejs-parity-gaps.md`).

## 4.0.7 (2026-10-23)

Fixes found by porting eleven Crayon games and by verifying WebXR, WebGPU compute and the batching path on a real browser.

- **Fix: `batched.mesh` / `instances.mesh` multi-draw was broken on a real WebGL2 context.** The draw-data texture was bound as a raw `Texture`; `u_drawId` was uploaded with `uniform1f`; the shader extension name was wrong (`GL_ANGLE_multi_draw`; `WEBGL_multi_draw` is now enabled at device creation); and `canMultiDraw` compared `TextureBinding`s by identity so no scene ever merged. A 92-vehicle frame went from 92 per-vehicle draws to 3 multi-draw calls carrying 552 members.
- **Fix: `material.custom` no longer silently skips a draw when a declared uniform is unused.** The GLSL compiler optimises unused uniforms out; they are now flagged optimisable, the draw proceeds, and the material reports `CUSTOM_UNIFORM_UNUSED`. A genuinely missing required binding still fails with a named error.
- **Fix: WebXR runtime** (verified against the independent `iwer` WebXR emulator in remote headless Chromium, not a headset): the `local-floor` reference space is now requested as a session feature; a failed reference-space request no longer leaks the XR session; per-eye viewports are persistent instead of being reset by `beginFrame`; zero-width views (mono devices) are skipped instead of failing the session; `xr.button({ app })` accepts a plain `AuraApp`.
- **Verified: WebGPU compute** (`compute.*`) runs on a real software-WebGPU device: vector add over 65,536 elements, a shared-memory reduction and 2D/3D dispatches read back exactly. WebGPU canvas presentation works in headed Chromium under Xvfb (add `@headed-xvfb` to `SPECS` on the remote runner); headless Chromium + SwiftShader still destroys the device at the first presented frame.
- **Codemod:** the `VRButton`, `ARButton` and `WebXRManager` rows are now `approximate` (emulator-verified; real-headset behaviour, frame pacing and the opaque-framebuffer path are untested).
- **Tooling and examples (not published packages):** a slim remote-runner build context (209 MB instead of 1.9 GB); deterministic capture tooling and ports of eleven Crayon games under `examples/*-port/` with replay-verified simulations (see `docs/workflows/threejs-parity-gaps.md` for per-game scope and gaps).

## 4.0.6 (2026-10-23)

- **Fix: `texture2d` uniforms on `material.custom` and `material.node` now bind the real authored texture.** In 4.0.5 a `texture.*` handle passed as a `texture2d` uniform (and therefore `tsl.texture(...)`) was lowered to a non-required binding, so the shader sampled the white fallback. Handles, raw textures (including `createRenderTarget` colour attachments) and texture asset refs now resolve to real textures and bind with their own sampler state; `needsUpdate` re-uploads without a program rebuild and `setUniform(name, newHandle)` swaps the texture. A uniform with no texture still samples white and is now reported as `CUSTOM_TEXTURE_UNBOUND`. Limits: a handle's `repeat`, `offset` and `rotation` are not applied (custom shaders receive raw UVs), and asset refs bind after mount, for primitive nodes only (`model(...)` nodes keep the fallback).
- **Verification:** `material.node` was run on a remote software-WebGL2 runner (SwiftShader, not a hardware GPU): constant colour, `uniform` + `setUniform` with no program growth, time-driven graphs, `positionNode` displacement, `Fn`/`If`/`Loop` graphs against the JS interpreter, the unsupported-node error, and authored-texel sampling all pass.
- **Note:** the TSL `time` node is wall-clock (`performance.now()` when each frame graph is built), not `app.step(dt)` time, so stepped runs do not give a deterministic time phase.

## 4.0.5 (2026-10-22)

- **`tsl` node-graph subset and `material.node({ colorNode, emissiveNode, opacityNode, positionNode, transparent, side, ... })`** (SH-01): author a material as a TSL-style graph (`positionLocal/World`, `normalLocal/World`, `uv()`, `time`, `cameraPosition`, `uniform`, `uniformArray`, `texture`, `color`, `float/int/bool/vec2-4` with swizzles, math and comparison nodes, `Fn`, `If/ElseIf/Else`, `Loop`) and the engine emits GLSL 300 es into the existing `material.custom` path, with type inference and constant folding. `tsl.supportedNames` lists exactly what is supported.
  - Limits, all reported with named errors rather than silently ignored: `normalNode`, `roughnessNode` and `metalnessNode` are not supported (custom materials have no scene-light access); any other three/tsl name throws `tsl-unsupported-node`; `uv(1)` is not supported; WGSL is not emitted (`tsl-requires-glsl-backend`). The emitted GLSL is verified on the mock device, not yet on a real GPU.
  - `aura3d migrate three` maps `MeshStandardNodeMaterial`, `MeshBasicNodeMaterial` and `NodeMaterial` to `material.node` as approximate, with notes naming the unsupported nodes.

## 4.0.4 (2026-10-22)

three.js parity: the engine surface that Crayon-style three.js ports need, behind the curated `@aura3d/engine` API. Every item below has a unit test; GPU behaviour was verified on a remote WebGL2 runner unless noted. Tracked in `docs/workflows/threejs-parity-gaps.md`.

### Shading and materials

- **`material.custom({ glsl, wgsl?, uniforms, defines, transparent, depthWrite, side, blending, fog, patch? })`** compiles GLSL (required) and optional WGSL into a `PortableShaderMaterial`; `handle.setUniform(name, value)` updates without recompiling. `registerShaderChunk(name, glsl, wgsl?)` adds `#include` chunks. `PortableShaderMaterial`, `ShaderPreprocessor` and `registerShaderChunk` are exported from `@aura3d/engine/renderer`.
- **`effects.shaderPass({ glsl, wgsl?, uniforms, order })`** adds a custom post pass with named slots (`before-bloom`, `after-bloom`, `before-tonemap`, `after-tonemap`) or a numeric order. On WebGL2, `after-bloom` and `before-tonemap` passes now run after the bloom composite, matching WebGPU (they previously ran before bloom).
- **Per-material `fog: false`** opt-out, Cineon tone mapping, `createRenderTarget` (render a scene into a target and sample it as a material map).
- **`scene().overrideMaterial(spec | null)`** replaces every mesh material in the scene without mutating authored nodes.
- **`lights.lensFlare(...)`**, `lights.rectArea` and `lights.lightProbe` (SH9). Lens flare placement follows three; unlike three it does not fade by depth occlusion because the engine has no depth readback.

### Geometry, instancing, lines

- **Primitives:** `cone`, `circle`, `ring`, `tube`, `lathe`, `extrude`, `shape`, `torusKnot`, `polyhedron`, `roundedBox`, with vertex and index counts checked against three 0.185.1.
- **Geometry authoring:** `geometry.dynamic` (typed arrays, colours, groups, draw range, per-frame in-place `updateAttribute`/`setGeometry`), custom per-vertex `attributes` readable from `material.custom` shaders, `topology: "points"`, `geometry.edges`, `geometry.wireframe`, `geometry.merge`, `geometry.toNonIndexed`, `geometry.convex`.
- **`instances.mesh`** and **`batched.mesh`** write the GPU instance buffer directly; multi-draw is used only when the device really supports `WEBGL_multi_draw`, and the report says so when it does not. `lines.*` (thin, fat, dashed), `points`, `sprites`, `helpers.*`.
- **`A3D_PARITY_BATCHING` and `A3D_PARITY_LINES` are now default-on.** They gate only the new `batched`, `line`, `points` and `sprite` node kinds, so no existing scene is affected. The other four `A3D_PARITY_*` flags gate nothing and stay `dev`.

### Textures, loaders, math, animation, audio

- **`texture.data/canvas/video/compressed/depth/cube/dataArray/load`** with full handle semantics (`wrapS/T`, `repeat`, `offset`, `rotation`, `anisotropy`, filters, `flipY`, `needsUpdate`); WebGPU honours revisions and uploads every array layer. EXR decoder (none, RLE, ZIPS, ZIP, PIZ; half and float), `FileLoader`, `ImageBitmapLoader`, `DataTextureLoader`, asset progress and error callbacks.
- **`@aura3d/math`:** full curve family with cached arc length and Frenet frames, `Path`/`Shape`, `ShapeUtils`, `Line3`, `Triangle`, `Spherical`, `Cylindrical`, all six `Euler` orders, `MathUtils`, HSL colour methods, `SphericalHarmonics3`, `OBB`, `Capsule`, `ConvexHull`, `Octree`; values are tested against three over seeded cases.
- **Animation:** `clampWhenFinished`, negative `timeScale`, `finished` events, `PropertyBinding`, `AnimationUtils`, `AnimationObjectGroup`, colour tracks, `morphTargetDictionary`, `cloneSkinned` with shared textures.
- **Audio:** fixed double distance attenuation on positional emitters, `distanceModel`, cone and orientation, `AudioListener` now drives `ctx.listener`, `AudioAnalyser`.
- **Runtime:** `Clock`, `raycast` options, `app.info`, `app.precompile`, `setPixelRatio`, `setClearColor`, texture/cube backgrounds, node `layers`/`renderOrder`/`traverse`, `cameras.cube`, `surfaces.mirror`.

### New in this release, with limits

- **`cameras.array` and `cameras.stereo`** (three's ArrayCamera and StereoCamera) with viewport and scissor on the render device; stereo eye matrices are tested against three.
- **`xr.button()` and `app.xr`** (WebXR enter/exit, per-view rendering into the XR layer). Tested with fake XR objects only; not yet verified on a headset or browser.
- **`compute.*`** (WebGPU-only compute: pipelines, buffers, dispatch). Tested against a fake GPU device only; WebGL2 apps get a clear `compute-requires-webgpu` error.
- WebGPU canvas presentation is unverified on the remote runner (software WebGPU destroys the device at the first presented frame); WebGPU material and post paths are verified through offscreen readback.

### Behaviour changes

- `primitives.box/sphere/plane/cylinder/capsule/torus` now throw `invalid-primitive-params` for params they do not use (previously ignored silently); size them with `size`.
- `material.custom` rejects uniform names that lower into a reserved built-in (for example `time` becomes `u_time`) at authoring time instead of failing at GLSL compile.
- Shader compile errors now include the first lines of the GLSL info log in the message.
- Camera layer masks (`camera.perspective({ layers })`) now hide non-intersecting nodes; a cube-camera reflection is no longer scaled to nothing by a zero scene environment intensity; static batching keeps an item's cube binding.
- Camera `Spline` now uses `@aura3d/math` curves (open-spline arc length is within 2% per sixth).

### Tooling

- `aura3d migrate three` gains rows for the new surface and a scanner fix for multi-line constructs; a test now fails if any mapping target is not exported.
- Crayon probe v2 (live scene capture from the sandboxed game frame), the deterministic capture tool, and a Strange Orbit reference and port example under `examples/strange-orbit-port/`.

## 4.0.3 (2026-10-20)

Round-2 showcase motion fixes plus the engine capabilities they needed.

### Engine — runtime-node animation composition (PRD-06 follow-through)

- **`AnimationPose.mode: "overlay"`** — a pose with `mode: "overlay"` evaluates the node's clip first and writes only its own bones on top, every frame, after clip evaluation. A live pose no longer has to suppress clip playback: routes can layer procedural upper-body poses (dribble arms, grips) over run/idle clips while the clip keeps the legs (`docs/animation/runtime-support.md`, `tests/unit/agent-api/production-actor-dispatch.test.ts`).
- **`node.animation.attach({ socket, target, position, rotation, scale })`** — bone-socket attachment for props: the render pipeline composes `modelMatrix × boneWorld × offset` from the current frame's bone matrix and writes the decomposed transform onto the target root-level node each frame — rigid through fast swings, no on-frame lag (`tests/unit/agent-api/actor-bone-attach.test.ts`).
- **`socket(bone).bindWorldMatrix()`** — each bone's world matrix frozen at GLB load, so routes derive exact bind geometry (segment lengths, bone-space palm offsets) from rigs with non-identity bind rotations instead of hand-measured constants.

### Showcase games — "make the motion read as real sports"

- **Aura Hoops 3D** — one phase-coupled dribble cycle drives palm and ball together (ride down, throw, floor, meet the same hand every bounce; palm travel ~0.57 m against the ball's ~0.77 m); the moving handler dribbles via an overlay pose over the run clip; arm geometry derived at runtime from bind-pose sockets.
- **Aura Diamond 3D** — bat socketed to the right forearm at the calibrated hand offset (knob in both hands, stance on the back shoulder); load → stride → rotation through the zone → wrap-around follow-through with contact solved onto the predicted pitch position; exactly one crouched catcher behind the plate with a socketed mitt; camera holds the whole batter and bat through the swing.
- **Aura FC 3D** — contrasting fixed kits (deep red vs sky, keepers yellow/purple, team rings, shorts/socks blocks) and foot-driven kick physics: the swing carries the ball to its contact frame, launch profiles per kick type on lofted arcs, restitution 0.55 bounces, rolling friction, travel-axis spin, ball riding the grass at fixed size.
- **Aura Links 3D** — real golf swing from a pure grip-trajectory solve with the club bone-socketed to the forearm and both hands on the shaft; backswing above the shoulders, clubhead 0.003 m from the ball at the impact frame, launch fired exactly at impact; camera holds through the strike.
- **Slingshot Siege** — clamped back-pull draw with fork-plane sag, visibly stretching bands, trajectory preview + power meter from the one shared solver, under-damped snap-back release, and deterministic auto-aim autoplay.

### Tooling and CI

- `tools/filmstrip/capture-films.mjs` + `showcase-filmstrip.yml`: real-time filmstrip verification (live page, never paused) in CI against the local build and production; `side-by-side.mjs` composes the user's reference screenshots against the after footage.
- Stale-corpus CI failures cleared (regenerated `derived-ids.txt`, removed tests of deleted arcade-slate apps, re-sized the admission-gates corpus bound, pinned `playwright` to `1.59.1` matching `@playwright/test`).
- Marketing build can degrade gitignored local-only advanced-gallery fixtures behind `AURA3D_ALLOW_MISSING_FIXTURES=1` for CI builds; production builds unchanged.

## 4.0.0 (2026-10-15)

Published across all 24 active public packages on npm (with all `< 4.0.0` versions and the 5 retired pre-4.0 packages `@aura3d/lean`, `@aura3d/three-compat`, `@aura3d/materials`, `@aura3d/environments`, and `@aura3d/editor` deprecated in full on npm) and on GitHub at https://github.com/auraoneai/aura3d/releases/tag/v4.0.0:

- **Single `@aura3d/engine@4.0.0` package surface**: removes the retired `@aura3d/lean`, `@aura3d/three-compat`, `@aura3d/materials`, `@aura3d/environments`, and `@aura3d/editor` compatibility packages and consolidates the public runtime surface (`createAuraApp`, `model(assets.x)`, `scene`, `camera`, `lights`, `effects`, `atmosphere`, `environments`, `shadows`, `game.*`, `sceneKits.*`, `prefabs.*`, `primitives.*`, `animation`, `createPhysicsRuntime`) on `@aura3d/engine`, serving the core primitive path directly from `.` via code-split internals (`docs/migration-4.0.md`);
- **Complete `effects.*` post-processing, atmospheric, particle, weather, and VFX suite**: documents and ships `effects.bloom`, `effects.neonBloom`, `effects.cinematicBloom`, `effects.ambientOcclusion`, `effects.contactOcclusion`, `effects.contactShadows`, `effects.screenSpaceReflections`, `effects.depthOfField`, `effects.motionBlur`, `effects.colorGrade`, `effects.vignette`, `effects.filmGrain`, `effects.chromaticAberration`, `effects.antiAlias`, `effects.outline`, `effects.fog`, `effects.depthFog`, `effects.volumetricFog`, `effects.fogVolume`, `effects.lightCone`, `effects.auroraRibbon`, `effects.particles`, `effects.meshParticles`, `effects.rain`, `effects.snow`, `effects.flipbook`, `effects.trail`, `effects.beam`, `atmosphere.setSky`, `atmosphere.setWetness`, and `game.feel` / `app.feel` triggers;
- **19 upgraded 3D browser games and showcases**: upgrades all 19 browser game and showcase routes (`Aura Clash Arena` development showcase, `Neon Corridor Strike`, `Turbo Drift Circuit`, `Rooftop Buckets`, `Vault Breakers`, `Mech Hangar`, `Patrol Wing`, `Deep Recovery`, `Aurora Lander`, `Gallery Shift`, `Siege Golf`, `Skyline Runner`, `Gravity Post`, `Neon Swarm`, `Bank Shot`, `Blockfall Reactor`, `Orbital Defense`, `Pulse Tunnel`, `Courier Rush`) with 38+ custom Meshy 3D PBR GLB hero vehicles, rigged/posed characters, architectural setpieces, and interactive gameplay loops;
- **WebGPU `ResidentGPUParticleRenderer` compute pipeline export**: exports `ResidentGPUParticleRenderer`, `RESIDENT_PARTICLE_CAMERA`, and `residentLifecycleShader` for resident GPU compute particle simulation alongside the WebGL2 runtime and deterministic fixed-step game simulation;
- **Same-origin fixture and asset delivery**: serves GLB/glTF models, Draco decoders, and environment fixtures from same-origin paths for static deployments without external runtime fetches;
- **PBR material and HDR/IBL pipeline improvements**: physical PBR materials (clearcoat, sheen, transmission, anisotropy, iridescence), GGX PMREM HDR/IBL environment lighting, multi-mip bloom, and look presets (`looks.preset`, `looks.appOptions`);
- **CLI and agent workflow upgrades**: updates `create-aura3d@4.0.0` scaffolds, `@aura3d/cli@4.0.0` typed asset commands (`aura3d assets add/resolve/import-meshy/validate/typegen`), look-dev loop tooling (`aura3d look capture/judge/rubric/lint`), Three.js migration codemod (`aura3d migrate three`), and `aura3d check-deploy`.

## 3.0.1 (2026-09-12)

Published across all 29 public packages with the GitHub release at https://github.com/auraoneai/aura3d/releases/tag/v3.0.1.

Measured win: the `@aura3d/lean` core primitive critical path compresses to `77458` gzip bytes against its 80,000-byte budget, from `tests/reports/bundle-size.json`.

Measured loss: the compatibility-root observation bundle is over budget at `575343` gzip bytes against the same 80,000-byte budget, from `tests/reports/bundle-size.json`.

Both figures are measured on the exact 3.0.1 packages and bound by SHA-256 to the L01 package receipt `tests/reports/muse3jsparity/l01/f4049f235500c8a98f7bc0a86ecf9f1a9d8cbe68/l01.receipt.json`; they establish bundle-size facts only, not a universal performance ranking.

## 3.0.0 (2026-09-05, candidate — K2/publish gates pending, see docs/project/aura3d-300-release-notes.md)

Agent-era major: the public API surface, parity evidence, and claim boundaries accumulated since 2.0, coordinated across root + 28 packages:

- root `createAuraApp` API additions since 2.0 (prompt→game/animation builders, game feel, camera rigs, vehicle chassis/driver AI, platformer rigs, GPU particles, SDF text, navmesh crowds, visual-scripting catalog, editor surface) with per-part browser evidence where Parts A–K record green and bounded wording where they do not;
- rendering package proofs (native fused LDR postprocess, bloom pyramid + presets, exact sRGB OETF, anisotropic-GGX, CSM/PCF shadows, GGX PMREM IBL) with shader-reference vectors pinning the math;
- three.js comparison stays bounded: repository-locked `three@0.185.1` head-to-head reports only, no universal superiority claim (see docs/project/aura3d-300-release-notes.md non-claims);
- showcase routes remain individually gated: machine-green routes are still promotion-blocked until hash-bound independent human review covers their exact final artifacts;
- production-runtime, physics, and ecosystem claims unchanged except where K evidence records receipts.

## 2.0.4 (2026-09-02)

All notable changes for Aura3D are tracked here. Public release claims must stay scoped to the evidence recorded in the matching release-gate documents. Version `2.0.4` is the coordinated Meshy CLI asset-pipeline patch across all 29 public packages; `2.0.3`, `2.0.2`, `2.0.1`, and `2.0.0` remain historical. Package, showcase, visual, current-Three.js comparison, and hosted-site claims remain independently evidence-gated.

Current evidence note (2026-08-11): release entries below record what shipped
and the evidence accepted for that release. They are not a current-worktree
verdict. Blockfall Reactor, Turbo Drift Circuit, and Skyline Runner now have
materially rebuilt gameplay and current automated evidence, but remain
promotion-blocked until hash-bound independent review covers their exact final
artifacts. Their prior release receipts remain history, not approval of the
current worktree.
Comparison wording for the 1.6.0 entry is historical and limited to the named
`three@0.165.0` workloads and reports. It must not be described as current or
broadened into universal engine or ecosystem superiority. The current
`three@0.185.1` comparison remains bounded by the published comparison reports
and claim guidelines.

## 2.0.4 (2026-09-02)

Meshy CLI asset-pipeline integration for the coordinated 2.0.4 release:

- adds candidate-only `assets import-meshy`, reusing Aura3D's existing add, inspect, hash, manifest, provenance, and type-generation path;
- records sanitized Meshy task, settings, credit, and supplied rights evidence while rejecting credential-like metadata and temporary signed query strings;
- adds bounded prop, environment, vehicle, and humanoid admission diagnostics without treating missing measurements as passes;
- adds pinned setup, agent-launcher, optional MCP, Keychain-launcher, secret-scan, and protected manual live-smoke surfaces;
- proves one typed relic collection/reset pilot as a `prototype`, with collision explicitly unproven;
- leaves renderer, engine, PBR, WebGPU, animation, physics, and universal comparison claims unchanged.

## 2.0.3 (2026-08-16)

Showcase and test-harness patch for the coordinated 2.0.3 release:

- strips Vite 7 ANSI color codes before the gallery and wow screenshot harnesses match their ready lines, restoring 11 previously blocked gallery tests and the wow spec;
- restores Smart City Stress Test density to 328 medium-level instances while retaining its Littlest Tokyo-only hero, authored keepout, and excluded tram/train/bus layer;
- adds the promised interactive draw-range control to the geometry example through ↑/↓/Space/click while keeping every range partial;
- removes 390px mobile overflow from the examples catalog and geometry-drawrange route;
- adds favicon links to 15 route entry points, removing local-dev 404 noise while leaving the production favicon unchanged;
- keeps the 2.0.2 claim boundaries intact: this patch changes showcase presentation, evidence harnesses, responsive chrome, and release documentation, not renderer or engine capability.

## 2.0.2 (2026-08-15)

Patch release for shipped showcase, catalog, and documentation corrections:

- widens Turbo Drift Circuit visual asphalt so the player can pass the rival on tarmac, with Rapier still owning solid contact;
- adds Skyline Runner coins, score, and ember volleys through `game.platformer`, with jump-release applied once and a 70–115 second Level 1 window (authored 95 seconds);
- corrects homepage and catalog posters so Product Configurator shows the headphone studio and Control Room shows the control-room capture;
- keeps Smart City Stress Test on the Littlest Tokyo hero, excludes tram/train/bus authored nodes, and drops extra district GLBs;
- unifies the examples catalog with homepage type and the orbital Aura3D mark;
- lowers robot-rig and Damaged Helmet studio exposure;
- serves the Draco decoder from `/assets/draco` and ships a real favicon;
- pins all 19 public scaffolds to the packed 2.0.2 dependency graph;
- updates `/docs` and retained Markdown to the shipped 2.0.2 behavior without broadening claim labels.

## 2.0.1 (2026-08-14)

Patch release with corrected Turbo Drift Circuit vehicle contact:

- aligns Rapier oriented boxes with the rendered vehicle footprints;
- feeds solved contact positions back into gameplay state;
- adds one-shot momentum transfer, impact recovery, hit-stop, and visible yaw response;
- proves direct first contact, non-interpenetration, reaction, and separation in browser evidence;
- removes internal planning, PRD, roadmap, and handoff Markdown from the public repository surface.

## 2.0.0 (2026-08-12)

Competitive replatform and public-surface consolidation:

- narrows the public example inventory to retained routes with explicit claim
  boundaries, while moving duplicate, contract-only, misleading, or visually
  rejected hosts into internal fixtures or archive records;
- keeps typed GLB assets and the safe `createAuraApp` root API as the public
  authoring path while labeling lower-level rendering-package diagnostics as
  such;
- repairs material, PBR-variant, postprocess, renderer-stress, large-scene,
  character-animation, and product-configurator presentation defects found by
  per-route canvas and full-page inspection;
- removes the distorted `game-slice`, racing, fake editor-output, fake asset
  gallery, primitive interior, duplicate product/material/character, public
  WebGPU capability, HDR contract, and shadow contract routes from the public
  example surface without deleting their useful internal contract tests;
- changes the major version because the final program consolidates ownership,
  removes or internalizes public-facing surfaces, and changes the supported
  competitive contract rather than presenting that work as a minor upgrade;
- proves all 19 public scaffolds through both 149/149 source checks and 149/149
  clean exact-2.0-tarball lifecycle checks, and exercises the documented 2.0
  migration against all 29 exact tarballs in a clean consumer;
- records the complete public-surface diff from `v1.5.2`, including every
  removal class, relocation, compatibility alias, schema/CLI/template invariant,
  and declaration change;
- publishes all 29 packages in lockstep, deprecates all 396 pre-2.0 package
  versions, tags the immutable release commit, and publishes the bounded
  release notes without asserting universal Three.js ecosystem parity.

## 1.6.0 (2026-08-08)

Architecture, compatibility, and evidence release:

- adds the recommended `@aura3d/engine/lean`, `./lean-product`, and
  `./lean-game` entries while retaining the compatibility-heavy root entry;
- consolidates production physics ownership on the `cannon-es` path, raises
  the solver-iteration default, and corrects capsule grounding plus
  rotation-aware ray/sphere queries;
- preserves the published input action-binding fixture surface with deprecated
  compatibility exports, so the minor release does not silently remove 1.5.2
  symbols;
- restores scoped WebGL2 evidence routes for glTF variants, OBJ, anisotropy,
  postprocessing, trackball controls, draw ranges, picking, and multiple camera
  views, with an explicitly injected-session-only WebXR example;
- closes the selected historical `three@0.165.0` 54-row example inventory with zero
  high-priority rows open, without claiming universal Three.js replacement;
- hardens browser, visual, demo, package-export, architecture, source-cleanliness,
  requirements-trace, and comparison gates so missing or stale evidence fails
  closed;
- keeps Blockfall Reactor, Skyline Runner, and Turbo Drift Circuit
  `prototype-blocked`; this package release does not promote them.

## 1.5.2 (2026-08-04)

Library release. Adds orthographic and isometric cameras plus bounds-derived asset
sizing to the public surface, fixes three instances of a hardcoded-geometry defect
class, and unblocks two visual-parity suites that previously could not produce a
measurement at all.

The four `release-ready candidate` showcase routes carry independent human visual
approval recorded in `docs/project/showcase-visual-review.json`. The three
prototype-blocked game routes (Blockfall Reactor, Skyline Runner, Turbo Drift
Circuit) were **not** approved and remain blocked with their retained blocking
issues.

### Added

- **Orthographic camera framing in `@aura3d/rendering`.** `computeOrthographicCameraFrame`
  derives a parallel-projection frustum from scene bounds, and `computeOrthographicCameraView`
  builds an explicit frustum for callers reproducing a reference render or a fixed
  drawing scale. `RenderSource.cameraProjection` selects `"perspective"` (default,
  unchanged) or `"orthographic"` for renderer auto-framing.

  Previously `createAutoFrameCamera` could only call `computePerspectiveCameraFrame`,
  so a scene that needed a parallel projection silently received a perspective one.
  This affected CAD and technical views, isometric games, floor plans, sprite bakes,
  and product turntables. `OrthographicCameraFrameFitMode` (`contain`, `fit-vertical`,
  `fit-horizontal`, `stretch`) makes the aspect-reconciliation choice explicit, since
  an orthographic frustum has no field of view to absorb a mismatch.

- **`camera.orthographic()` and `camera.isometric()` on the public agent API**, with an
  `orthographicSize` field on `AuraCameraSpec`. `AuraCameraMode` previously offered only
  perspective modes and `createViewProjection` hardcoded a perspective matrix, so a
  developer could not request a parallel projection through the safe surface at all.
  `camera.isometric()` uses the true `atan(1/√2)` elevation, at which the three world
  axes project to equal screen lengths.

- **`fitSizeToRegion()` in the public agent API** (`SpatialAnchoring`). Returns a
  `targetMaxDimension` sizing an asset to a chosen fraction of a region it occupies.
  Placement was already bounds-derived via `resolveSemanticRegion`, but sizing was not,
  so a route had no correct alternative to inventing a scale multiplier. A target
  dimension is an absolute world-space statement the renderer resolves against the
  asset's real bounds, unlike a scale factor which is only meaningful relative to
  unknown raw dimensions.

### Fixed

- **`showcase-smart-city-control` hero vehicle occluded the city.** `.scale(1.58)`
  rendered the vehicle at 2.45 units in a 3.8-unit city — 64% of the entire footprint.
  Now sized through `fitSizeToRegion` at 25%. Classified as an **API design defect**:
  the library could not express bounds-derived sizing.
- **Hardcoded cameras in `showcase-smart-city-control` and `showcase-data-galaxy`.**
  Both used fixed eye positions unrelated to scene or asset bounds; the smart-city
  "command" view sat inside the city, and data-galaxy cropped its hero off the top of
  the frame. Now use the existing `camera.autoFrame` and `camera.frameAsset` helpers.
- **Route-primary evidence could not isolate a hero in a full-bleed scene.** Added an
  `application` composition-probe category, so a non-game route can measure its declared
  hero by subject-difference without supplying gameplay play-space or ground-contact
  geometry. Previously such routes fell back to whole-canvas foreground analysis, which
  for a full-frame scene reports subject bounds equal to the crop and therefore always
  `clipped`. Route-primary probes: **12/12 pass** (was 9/12). Data-galaxy's measured
  hero readability went 34 → 91 once the probe measured the hero rather than a 51×13
  label fragment.
- **Stale `showcaseParticleCore` release asset probe** (pre-existing): manifest
  `renderedProbe` sha256 and colour-bucket count did not match the artifact on disk.
  Re-generated and synchronized.

### Notes

- Product visual-parity diff against Three.js improved from **0.914 to 0.331**
  changed-pixel ratio (MAE 36.2 → 17.4) and against Babylon from **0.913 to 0.272**
  (MAE 36.4 → 13.6), purely from honouring the shared scene descriptor's declared
  orthographic camera. **No threshold was changed**; the strict 0.15 / MAE 8 gate still
  fails, so same-asset product render parity remains an unproven claim.
- No analyzer logic was modified, so producer/verifier pixel parity
  (`png-foreground-parity.test.ts`) is intact.

### Also in this release

- **Discontinued example routes removed.** `showcase-racing-game-layer-proof` and
  `showcase-platformer-game-layer-proof` are deleted, along with their retained
  evidence, fixtures, compiler reports, six doc reports, and two writer tools that
  had no other consumers. Their release-gate coverage was repointed onto the real
  game routes (Turbo Drift Circuit and Blockfall Reactor) rather than dropped.
- **`showcase-data-galaxy` reclassified** from `internal-diagnostic` to
  `removed-from-public-showcase`. Its only diagnostic reason was
  `internal-diagnostic-route-primary-anchor-too-small`; the anchor is now readable
  (581x639 hero, readability 92), so no honest blocker remained. It is deliberately
  not promoted to a release candidate.
- **glTF-loader visual parity: 170/170 diffs pass** (`ok: true`), previously
  unrunnable. Fixed a browser-bundle resolution failure (14 Node built-ins pulled in
  via the assets package root instead of `browser-index.ts`), a `data:`-base URL
  failure on relative buffer URIs, reference cameras that framed only
  `external-url` assets, and an orthographic branch that moved the camera without
  sizing the frustum.
- **WebGPU visual parity passes**, previously unmeasured. Route health went 4/6 to
  6/6 after pointing fixture fetches at the local dev server, and the producer now
  writes captures to the path the auditor reads. Evidence is real GPU work on an
  `apple metal-3` adapter. This checks route render and evidence presence, not a
  WebGPU-vs-WebGL2 pixel comparison.
- **Product visual parity references now honour the shared descriptor's material
  model.** Three.js uses `MeshPhysicalMaterial` and Babylon
  `PBRMetallicRoughnessMaterial` with studio lighting matched to
  `externalParityEnvironmentDescriptor("studio")`, instead of forcing every material
  unlit. Babylon diff improved from 0.272 to 0.228 (MAE 13.6 to 12.7); Three.js
  holds at 0.331. The strict 0.15 / MAE 8 gate still fails, so same-asset product
  render parity remains **unproven** and no threshold was changed.

### Known limitations

- Same-asset product render parity against Three.js and Babylon is unproven.
- Hard capability gaps: morph targets, context loss recovery, text rendering.
- Unproven capabilities: tone mapping / colour management, LOD, contact shadows,
  raycasting, character controller, joints / constraints, continuous collision
  detection, physics debug rendering, cinematic sequencing, project scaffolding.
- Blockfall Reactor, Skyline Runner and Turbo Drift Circuit remain
  prototype-blocked.

### Evidence-correctness work carried in this release

Evidence-correctness patch. The pixel analysis behind every showcase screenshot gate estimated
background colour from a single four-corner average. On a gradient sky that estimate is wrong for
most of the frame: rows near the horizon were compared against a colour sampled from the top of the
frame, so sky pixels were admitted as subject and every derived measurement — silhouette extent,
foreground ratio, subject centroid — was computed against an inflated mask.

### Fixed

- **`analyzeForegroundPng` misclassified gradient backgrounds as foreground.** Background is now
  estimated per row from the median of that row's left and right margins, so the estimate tracks a
  vertical gradient and stays robust to a prop or HUD edge intruding into one margin.
  `tools/showcase-library/png-foreground.mjs` re-derives the same metrics from the written PNG and
  compares for exact equality, so the two implementations must agree pixel-for-pixel; that parity
  is now pinned by `tests/unit/tools/png-foreground-parity.test.ts` across gradient,
  flat-background, off-centre-subject and HUD-crop cases.
- **Aura Clash evidence route cited superseded artifacts.** `evidenceModel.ts` now points at the
  current arena proof files and schema pin, and its contract test asserts every required signal
  resolves to a field of the current schema.

### Verification

- 2914 unit and integration tests pass across 393 files.
- Producer/verifier parity asserted by equality, not by tolerance, in four independent cases.

## 1.5.1 (2026-08-02)

Product-remediation release. Three reported interaction defects and four reported game-runtime
defects were root-caused at the library level and fixed with reusable systems, each backed by unit
tests and a runtime probe rather than by a screenshot.

### Interaction defects fixed

- **Focus indicator rendered as a flat bar.** Aura3D's torus is a ring in local **XY** with its
  tube on **Z**. A route scaled `[1.22, 0.08, 0.78]`, squashing the ring's own Y radius, then
  rotated the sliver flat. Primitive local axes were undocumented and no reusable focus system
  existed, so every route invented its own indicator geometry.
  Added `focusObject`, `focusSemanticRegion`, `focusCameraIntent`, `clearFocus` and the published
  `AURA_PRIMITIVE_AXES` convention. Indicator correctness is asserted per result.
- **`labels.callout(...)` never rendered in any public route.** Labels were drawn only by the
  canvas2d fallback; every route with a typed GLB takes the production WebGL2 path, which ignored
  `kind: "label"`. Scene evidence counted label *nodes*, so reports stayed green while the screen
  showed none. Added a world-anchored screen-space label layer wired into the production renderer,
  plus `AuraLabelNode.anchorWorldPosition`, `offscreenPolicy`, and `AuraDiagnostics.labels`
  reporting the labels actually placed on screen.
- **Procedural geometry floating beside a scene.** Helper elements sat at literal world
  coordinates never re-derived after an asset changed. Added `placedBoundsFromAsset`, 19 bounds
  anchors, `resolveSemanticRegion`, deterministic distribution and `checkSpatialInvariants`.

### Game-runtime defects fixed

- **Vehicle sinking into the road, with no suspension.** Height was pinned to a literal that
  cannot respond to the surface beneath it. Added `createVehicleChassis`: four contact points,
  spring-damper suspension, attitude derived from spring state, a hard ground-contact constraint,
  and `groundedPosition` for `scaleMode: "fit"` models. Geometry derives from the asset's own
  rendered bounds via `vehicleChassisSpecFromBounds`.
- **Opponent driving sideways off the circuit.** The controller steered only on present lateral
  offset, which cannot turn into a corner before reaching it. Added `createVehicleDriverAi` with a
  look-ahead racing line, curvature-based corner speeds, reaction delay and recovery.
- **Floaty jumping and arbitrary session length.** A level shipped a 1.245-unit apex over
  0.216-unit platform steps — a 5.76x overshoot — and passed every gate because the level was
  *solvable*. Added `solvePlatformerMotion` and `validatePlatformerMotion`, enforced by
  `game.assetBoundPlatformerLevel`. Measured after: apex-to-step ratio 1.9x, airtime 0.52s.
- **Unrealistic combat.** Frame data was inverted: 12–32 active frames against 4–5 recovery, where
  real frame data is 2–5 active against 10–30 recovery. Every move was safe on block, so there was
  no spacing game and nothing to punish. Added `solveCombatFrameData`,
  `validateCombatFrameData`, `combatFrameAdvantage` and `createCombatAi`.

### Added

- `ApplicationKits.ts`: five reusable kits — product configurator, digital twin, architecture,
  smart city, cinematic. Each publishes a `capabilities` report naming what it deliberately does
  **not** own, rather than returning empty geometry for it.
- `SceneQueries.ts`: raycasts, sphere casts and ground probes reachable from the public API.
  Previously implemented in `@aura3d/physics` and unreachable from a route.
- `GamePlatformerInput.reset`, for consistency with `GameRacingInput`.
- `GameRacingSceneBinding.toGamePoint`, the inverse of `toScenePoint`.

### Verification

- 2903 of 2904 unit and integration tests pass, identical across two serial runs. The single
  failure is a pre-existing artifact-binding gate, verified present at the 1.5.0 baseline with a
  byte-identical checker (which fails nine classifications against this tree's four).
- 87 of 87 public controls and 47 of 47 keyboard bindings verified **by operation** across 13
  routes, with zero console errors.
- 21 of 21 combined quality gates pass with zero unproven. Missing evidence is reported as
  `unproven`, never as a pass.
- Four clean-room projects built against the public surface only: 137, 142, 122 and 99 authored
  lines against budgets of 200, 200, 300 and 300; one package imported each; zero private imports.

### Migration

- A route passing a chassis pose to a `scaleMode: "fit"` model must use
  `VehiclePose.groundedPosition`, not `position`. Passing the body centre lifts the model by its
  full ride height.
- `game.assetBoundPlatformerLevel` now **rejects** motion tuning inconsistent with the level's own
  geometry. A level whose jump overshoots or cannot clear its own gaps will throw at construction
  with the suggested fix in the message.

### Still not resolved

- `showcase-blockfall-reactor`, `showcase-skyline-runner` and `showcase-turbo-drift-circuit`
  remain **prototype-blocked**. Physics and frame data are correct; whether they are good games is
  a judgement their visual review has not yet made.
- `aura-clash-showcase` is **not in the route-gate registry**, so the showcase-wide gates do not
  cover it. It carries its own 23-spec suite.
- `@aura3d/engine-runtime` still declares 322 exports duplicating other packages; 51 exported
  symbol names have more than one owning package.
- Five physics capabilities remain unreachable from the public API: penetration resolution,
  friction, restitution, constraints, continuous collision detection.
- Frame-time and memory budgets are not independently measured. Draw calls are (776 max against a
  2000 budget).

The consolidated 2.0 product boundary and evidence are documented in
`docs/project/status/current-state.md` and
`docs/project/verification-evidence.md`.

## 1.5.0 (2026-08-01)

Public showcase curation and asset-correctness release. Two superseded public game routes were
**deleted**, the racing hero asset was replaced after its own release probe proved it structurally
broken, and the Aura Clash arena now renders the purpose-built typed environment it always shipped
with. Route and package claim boundaries are unchanged: the named presentations remain
evidence-bounded examples, not a claim of production game-engine or renderer parity.

### Removed

- **Deleted `showcase-public-racing-presentation-proof` and
  `showcase-public-platformer-presentation-proof`.** Both were superseded by Turbo Drift Circuit and
  Skyline Runner and had been carried as `removed-from-public-showcase` "historical certification
  evidence". Retaining them kept two low-quality routes shippable and consuming screenshot, review and
  gate budget. Removed from `apps/`, `route-gates.json` (15 -> 13 routes), the showcase index,
  `tools/agent-examples`, the geometry/composition/speed-contract producers, and their gameplay-proof
  browser tests. The marketing build keeps them in its prune list so a stale `dist/` is still cleaned.

### Fixed

- **Turbo Drift Circuit hero asset was structurally broken and is replaced.**
  `showcaseTexturedSportsCar` renders all four tyres detached from the hull on visible stalks at
  roughly truck scale, with an untextured brown cockpit. This was confirmed in the asset's **own
  isolated release probe**, so no route framing, lighting or scaling could correct it. Replaced with
  `showcaseCityVehicle` (role `vehicle`, `quality: release`, CC-BY-4.0, Objaverse provenance, 4
  textures, 2.10 length/width ratio). A prior release note claiming the tyres "read as complete
  rounded wheels resting on the asphalt" was incorrect and is retracted.
- **Aura Clash arena renders the typed multi-building environment.** `arenaNeonDowntown` -- authored
  for this route, carrying its emerald floor rails, neon signage and arena lights alongside streets,
  six buildings and props -- was unused because 84 of its 131 materials omit `metallicFactor`, which
  glTF defaults to 1.0; with `kd = 1 - metallic` the whole block rendered as a black mirror. The prior
  workaround averaged the textures into flat factors on a single-mesh cutout, producing the flat
  facade. The real maps are now attached (`scripts/build-textured-arena-glb.mjs`, mapping read from the
  source pack's own glTF), at 8.88 MB and 91 draw calls / 60 FPS.
- **Two chase/follow cameras were zoomed to satisfy the wrong gate.** Turbo (1.15) and Skyline (3.2)
  had been pulled in to clear `readabilityRuleForRole` floors, which are evaluated against each
  asset's *isolated* probe, not the route camera. The zoom could never satisfy them and caused both
  the "oversized mascot" and cropped-circuit framing. Both reframed against
  `routePrimaryProbeThresholds`, the gate that does apply.
- **Skyline Runner's typed world now carries the level.** Seven hand-authored primitives (a sky wall,
  five rotated "peak" boxes, a valley occluder and a shadow shelf) sat in front of the typed world's
  own 8 mountains, 18 clouds, 22 cliff rocks and 11 trees, so the flat boxes were the mountains a
  viewer saw. Removed; draw calls fell 172 -> 162.
- **Blockfall Reactor's game-over beat hid the final board.** The wash was pinned to full board height
  for as long as the game-over state held, covering the stack that ended the run. It now plays its
  sweep and settles into a top band.
- **`lighting.readable` was a source-authored boolean.** It compared `auraClashLightingPreset`'s own
  literals against fixed thresholds, so it could not be false -- and that preset is never rendered
  (its only consumer has no callers). It is now derived from the rig actually submitted to the
  renderer, with 6 negative controls proving it can fail.
- **`performance-budget.spec.ts` measured the wrong things and had never passed.** The JS budget summed
  every chunk on disk across all six routes; it now measures the eager graph a visitor downloads
  (810 KB against a 1.4 MB budget) while still bounding the on-disk total. The heap budget compared raw
  `usedJSHeapSize` readings, so it measured GC scheduling rather than retention; both ends now collect
  first. Retained growth measured at +1.7 MB across ~54 interactions.
- **The external demo exporter hardcoded `examples/<id>/main.ts`**, reporting `product-configurator`
  as missing though its page declares `./src/main.ts`. The entry is now resolved from each page's own
  `<script src>`.

### Added

- Aura Clash camera responds to combat: hit-stop punch-in and widened round-over framing as real
  renderer state, published as measurable `camera` evidence and proven by a browser test that requires
  an idle round to show zero response frames.
- Per-fighter emerald/cyan rim lights that track each fighter, so edge separation survives a cross-up.
- Grounded stage practicals and lane-boundary markers replacing floating banner slabs and a loose
  portal ring; the lane markers sit exactly on the clamp the simulation enforces.
- A declared `performanceBudget` on the side-view game render preset, naming the passes it was measured
  with so an unmeasured addition is detectable.
- Named-state capture assertions for Aura Clash (first frame, combat, block, KO, reset, mobile), each
  bound to the mounted runtime state its filename claims.
- Mobile fighting-game HUD for Aura Clash: both fighters' vitals side by side with the round clock,
  cutting HUD chrome 405px -> 162px and raising the arena's share of the page 37% -> 48.6%.

### Reusable engine layer (architectural remediation pass)

The showcase games proved gameplay kits and evidence plumbing existed, but visual quality, asset fitness
and art direction were still hand-authored per route. This pass moved that work into reusable packages.

- **Layered scene composition** (`@aura3d/engine`): `planLayeredSceneComposition` and
  `platformerCompositionSpec` plan deterministic foreground/midground/far-background prop distribution
  from declarative intent -- span, gameplay depth, prop vocabulary, protected zones, density scale.
  Seeded, so retained screenshots are reproducible frame-for-frame.
- **Banded sky backdrop**: `planSkyBackdrop`, `blendSkyBandColor` and `skyBandCountForRamp` replace
  hand-authored sky planes. Grades both sides of the horizon, and derives band count from the colour
  ramp so a gradient cannot read as a visible stair. Proven across five generated scenes at materially
  different scales, not only against its first consumer.
- **Reusable touch controls**: `bindGameTouchControls` replaces pointer-to-keyboard wiring that had been
  duplicated byte-for-byte between two routes. Idempotent per element, releases held keys on teardown,
  and reports missing element ids instead of yielding a dead button.
- **Typed subject placement**: `resolveSubjectPlacementFacts` derives ground contact, visual centre, a
  named centre-of-mass *approximation*, framing bounds and a wheel/foot contact region from typed
  manifest bounds, so route code no longer restates asset dimensions.
- **Role-aware asset admission** (`@aura3d/cli`): 21 distinct recorded checks against a requested role
  rather than one global pass/fail. Adds normalization requirement, orientation evidence, front/rear
  inference, origin/pivot sanity and material completeness. Orientation is never inferred -- absent
  evidence is reported, not guessed.
- **Deterministic candidate selection**: `assets resolve --index <n>` and `--candidate-id <provider:id>`
  with loud failure on out-of-range or unknown ids, and no silent fallback to the top result.
- **Per-primitive submission diagnostics** (`@aura3d/rendering`): `auditPrimitiveSubmission` records 18
  fields per primitive, including index component type, alpha mode/cutoff/effective opacity, texture
  readiness and optional glTF provenance, so a missing part is attributable rather than inferred.
- **Documented empty-flat-region budget**: a `flat-region-budget` visual-QA check measuring quantised
  colour-bucket concentration. Existing image checks measure the frame relative to its background colour
  and flat sky *is* the background, so they could not see this class of defect.
- **Evidence freshness is now itself retained**: `pnpm explain:staleness` writes
  `tests/reports/evidence-freshness/staleness-audit.json`, declared in the producer registry like every
  other producer, with a machine-readable reason required for every stale verdict.
- **Replicability metrics** (`pnpm report:replicability`) measure all 11 named dimensions, including
  repeated code clusters, asset-admission pass/fail counts, average screening attempts per intent, and
  evidence-freshness failures.

Measured: reusable visual-layer ratio **9.33x -> 6.08x** (2.16x excluding the Aura Clash outlier);
repeated cross-route code clusters **6 -> 0**; route-specific exceptions in engine code **0**.

### Claim Boundary

This release corrects asset, framing, evidence and measurement defects in the retained public routes.
It does not establish arbitrary asset-to-game conversion, general collision or vehicle physics,
reusable production game kits, AI opponents, netcode, production game-engine parity, or root-wide
renderer parity. Blockfall Reactor, Turbo Drift Circuit and Skyline Runner remain
**prototype-blocked**, and Aura Clash remains a **development showcase**: their hash-bound independent
visual review is still pending and no machine gate may grant it. Comparative performance and
Unity/Unreal parity wording remains blocked pending missing report inputs and real editor captures.

## 1.4.5 (2026-07-20)

Maintenance release for the public game runtime, production showcase, and release infrastructure. The package and route claim boundaries remain unchanged: the named presentations are evidence-bounded examples, not a claim of production game-engine or renderer parity.

- Added a bounded racing `paceMultiplier`, grounded platformer checkpoint respawns, and finish-surface validation to the public game genre kits.
- Corrected Skyline Runner hazard placement, character scale/facing, event handling, and generated geometry; corrected Turbo Drift Circuit pacing and speed presentation.
- Curated promotion to seven distinct route-library candidates plus Aura Clash while retaining superseded proofs, duplicate tools, and diagnostics as accessible but unpromoted evidence.
- Added complete production preview imagery and responsive marketing/showcase presentation, with corrected nested Aura Clash links and deployment paths.
- Aligned GitHub Actions with Node 22, pnpm 11.1.3, and current artifact actions; replaced the stale coverage job with the supported source-package suite.
- Bumped all 26 public packages, private workspace package metadata, templates, API docs, governance docs, and current marketing metadata to 1.4.5.

### Claim Boundary

This patch improves the named runtime helpers and retained public routes. It does not establish arbitrary asset-to-game conversion, general collision or vehicle physics, AI opponents, netcode, production game-engine parity, or root-wide renderer parity.

## 1.4.4 (2026-07-19)

Game-geometry certification, composition validation, generated immutable route contracts, and retained visual QA now form one fail-closed public game release chain. Turbo Drift Circuit and Skyline Runner were rebuilt against release-certified Kenney asset pairs and join the two established racing/platformer presentation proofs as bounded public examples. The full marketing website replaces the accidentally deployed static example registry at `https://aura3d.auraone.ai`.

- Added CLI-owned game-geometry certification and route-evidence binding with current asset hashes, retained probes, provenance, and atomic manifest updates.
- Added category-specific racing topology and platformer playable-surface extraction, asset-pair composition validation, scene-scale/pacing contracts, and compiler-emitted geometry modules.
- Rebuilt Turbo Drift Circuit and Skyline Runner with certified assets, evidence-selected cameras, reusable contact queries, 30-second category floors, gameplay proof, and accepted desktop/mobile presentation.
- Added fail-closed six-check automated visual QA with manual downward-only review; the three current public game routes and one superseded historical proof retain independent reports.
- Updated the public showcase to 9/9 current release candidates, retained one superseded historical platformer proof, and kept two internal diagnostics plus two game-layer diagnostic harnesses outside the public count.
- Restored the complete multi-page marketing/docs/showcase deployment and aligned package, API, agent, route, governance, and release documentation to 1.4.4.

### Claim Boundary

This patch proves bounded stylized racing/platformer presentations for the named certified routes. It does not claim arbitrary GLB-to-game conversion, production physics, AI opponents, netcode, production game-engine parity, or root-wide renderer parity.

## 1.4.3 (2026-07-18)

Current maintenance release metadata, public API documentation, and governance references are aligned to the 1.4.3 package set. Public release language remains governed by `docs/project/product-studio-claim-registry.md`; route and runtime claims require their named retained gates.

## 1.3.3 (2026-06-10)

ECS rendering bridge, expanded humanoid animation vocabulary, Aura Clash combat-system wiring, Animation Studio prompt/render pipeline fixes, agent-API demo features, and create-aura3d template repairs. All 26 packages (`@aura3d/*` + `create-aura3d`) publish in lockstep at `1.3.3`.

- **ECS:** new camera/light/mesh/world-transform components plus `TransformSystem` and `CameraSystem`; `ECSRenderSource` render bridge with a corrected inverse-transpose normal matrix, shadow-light source objects, safe empty-world queries, and ambient-light handling.
- **Animation:** 14-clip standard humanoid vocabulary (adds `wave`, `sit`, `shrug`, `cross_arms`, `salute`, `shake_head`); performance state graph with true held-loop `sit`/`cross_arms` states.
- **Aura Clash showcase:** combo, guard-break, knockdown, and match systems wired into the arena with corrected single-source damage, working wakeup invulnerability, functional input buffering, and seeded deterministic rival AI.
- **Animation Studio:** prompt-driven scene generation; SSE render progress (stale-progress fix, atomic writes, EventSource lifecycle); accurate console command vocabulary; drag-retime on the Shots track; bundled template Studio re-synced with a drift-guard test.
- **Agent API:** 12 demo prefab/character features with GLB-accurate humanoid metadata and clamped particle counts.
- **Physics:** fixed constraint anchor rotation in the custom solver; the gallery physics playground is pinned to the deterministic aura-js backend.
- **Rendering/assets:** skinned-lit material no longer declares unsupported extension-texture uniforms (crash fix); KTX2 transcoding restored to the production-safe main-thread path; neutral-gray default material fallback.
- **create-aura3d:** 8 functional three-compat templates (real scenes, runnable specs, correct engine pins); fixed the published `files` list; removed a duplicate template entry.
- **Test gates restored:** template import assertions, benchmark sha256 verification, public-API contract audit (examples are now self-contained), and the `./engine` export assertion.
- **Tooling:** checked-in `tools/release/publish-all.mjs` publish-flow guard.

## 1.3.2

Minor documentation, benchmark, and runtime polish release.

- Updated governance docs and claim guidelines to version `1.3.2`.
- Added benchmark evidence files for Round 50 (`round-50.md`, `round-50-engine.md`, `round-50-decision.md`).
- Fixed `App.tsx` auto-render in animation-studio-web.
- Fixed Aura Clash KO mop-up accidental damage (`health <= 12`) and AI guard against KO'd opponents.
- Fixed `HitboxSystem` heavy/special damage values to match engine combat spec.
- Changed default GLTF fallback material from pure white to neutral gray to prevent blow-out.
- Added loading indicator to advanced-examples-gallery authored-asset route.
- Verified external CLI asset commands work outside the monorepo.

## 1.3.1

Patch release over 1.3.0. **Fixes the `create-aura3d` scaffolder pinning a stale engine version:** new projects generated by `npx create-aura3d` declared `@aura3d/engine@1.0.10` (a hardcoded fallback literal that was never bumped) regardless of the template's own dependency. The scaffolder now writes the template's declared engine version (the published release), falling back to the release version only as a last resort. All 26 packages are re-published at 1.3.1 in lockstep so a scaffolded project resolves a matching, published engine. No API changes from 1.3.0.

## 1.3.0

The 1.3.0 release bundles three feature waves on top of 1.1.x: the **Animation Studio** (prompt → rendered short), the **Animation Engine** (locomotion graph + layered playback + templates), and the **Believable-Motion Track** (critically-damped transitions, foot IK, spring bones, event tracks, morph targets, 96-joint WebGPU skinning). Every item is verified in the worktree (typecheck clean; per-feature gates green).

### 1.3.0 Highlights — Animation Studio

The Animation Studio turns a natural-language prompt into a deterministic, rendered animated short. Documented in `docs/animation-studio/` (README, quickstart, guide, studio-app, quality-and-limitations).

- **Prompt → EpisodeDocument → render.** `animation-scene new --prompt "…" --full` (template `animation-studio`) compiles a data-driven `EpisodeDocument` (cast / set / props / dialogue / blocking / camera); a generic `scene-player.ts` (zero scene constants) renders it. The director is the user's own coding agent driving a validated Scene-Tool CLI — **no bundled LLM, no API key**.
- **Prompt-specific scenes.** `parseCast` binds prompt nouns to curated graded-A humanoid rigs (neutral cast, never the moon-garden fixture); `pickSetForPrompt` keyword-routes distinct interiors (garage/office/kitchen), meadow, space-station, moon-garden, else a neutral studio — **no moon-garden default**.
- **Motion.** A shared standard clip library (idle/talk/gesture/point/nod/walk/run/react) retargeted per character, **velocity-gated locomotion** (legs cycle only while actually translating), and director acting rules (questions→react/nod, emphasis→gesture, movement→walk). Procedural motion is the stable default; extracted catalog mocap is opt-in per rig (`AURA_EXTRACTED`).
- **Dialogue & captions** timed by `estimateSpeechDuration` (≈165 wpm + punctuation pauses) — not fixed windows. Renders are **silent by design**; the pipeline emits the timed dialogue/caption/viseme track for **AuraVoice** to voice.
- **Rendering.** `AURA_QUALITY=preview|final`, `AURA_RENDER_STYLE=toon|pbr`, cel + HDRI/IBL + contact shadows; deterministic (same document → byte-identical frame).
- **Web studio app** (`apps/animation-studio-web`): a three-pane NLE (Outliner / Stage / Inspector / Timeline / Director Console) whose dev backend runs real validated Scene-Tool commands and real renders against the same working document the CLI writes.
- **10-gate quality suite** (`pnpm animation-studio:gate-suite`): no-fake-proof, rig-validity, body-motion (excl. mouth/caption/camera), motion-quality, lip-sync-timing, subtitle-timing, prompt-specificity, visual-quality, performance-budget, no-fake-proof-chain — fails on stiff/lip-only motion, lingering captions, moon fallback, mock UI, and hard-coded proof. Plus a determinism gate and a clean-room packaging check (verified from local tarballs).
- **Higher fidelity** is a `cast add --file <glb>` away — bring a real rigged character and the pipeline grades, render-probes, and drives it.

### 1.3.0 Highlights — Believable-Motion Track

- **T1.1 Inertialization (`@aura3d/animation`):** new `Inertialization.ts` — a pure, deterministic critically-damped decay of the pose offset captured at a transition (`createInertializer`/`recordTransition`/`sampleInertialized`, plus scalar/vec3/quaternion primitives and `inertializedTransitionWeight`). `fighterInertializedWeights` is the default fighter transition (linear `fighterCrossfadeWeights` retained as fallback); `AnimationMixer.inertialCrossFade`, `AnimationStateMachine.stateBlend`, and `LocomotionKit` `stateTransition` route transitions through it. Aura Clash move-swaps use it (`__AURA_CLASH_INERTIALIZATION_PROOF__`) with the deterministic replay checksum unchanged. Gate: `animation-engine:inertialization`.
- **T1.2 Foot IK + foot-lock (`@aura3d/animation`):** new `FootIk.ts` (`createFootIkRig` on `solveTwoBoneIk` + an injected `GroundRaycaster`; foot-lock holds a planted foot in world space and releases on lift; `kneePoleHint` helper). `FootIkSample` unified with the fixture (fixture `claimBoundary` now points at the real runtime); `@aura3d/physics` adds a `groundHeightRaycaster` adapter; `LocomotionKit`/`LocomotionController` expose an optional `footIk` hook. Browser proof: no foot sliding on uneven ground. Gate: `animation-engine:foot-ik`.
- **T1.3 Spring bones (`@aura3d/animation`):** new `SpringBones.ts` (`createSpringChain`, semi-implicit Euler + distance constraint + sphere/capsule push-out, deterministic with fixed `dt`); `Bone.springChain` tagging + `Skeleton.springChainIndices`/`writeSpringChainBack`; the fixture `springSample()` oracle is retained. Browser proof: a chain reacts to character motion and settles. Gate: `animation-engine:spring-bones`.
- **T2.2 Animation-event tracks (`@aura3d/animation` + `@aura3d/editor-runtime`):** `AnimationEventTrackContainer` (named lanes of typed markers + active-frame windows) on the existing dispatcher/sampler; `EventTrackEditor` authoring controller (add/move/delete + serialize to `animation-event-tracks/v1`). Aura Clash move data carries hitbox/footstep/vfx tracks and the arena derives the hitbox active window from authored clip events (`__AURA_CLASH_EVENT_TRACKS_PROOF__`) — replay checksum unchanged. Browser proof in the studio editor. Gate: `animation-engine:event-tracks`.
- **T2.3 Morph-target hardening (`@aura3d/rendering` + `@aura3d/assets` + `@aura3d/engine`):** new `MorphTargetPlan.ts` (`createMorphTargetPlan`/`planMorphTargets`: uniform fast path ≤4/64, texture-backed plan for larger facial rigs sized to device limits, CPU fallback beyond) — the 4/64 GPU cap is lifted (over-cap now falls back to the CPU morph instead of throwing) and the morph shader gains a texture-sampling branch. The CPU morph morphs normals/tangents (lighting follows the deformation); the glTF loader exposes all morph targets + `mesh.extras.targetNames`; `node.morphInfluence(name, weight)` API; viseme-driven blendshape lip-sync (`applyVisemeMorphInfluences`). Browser proof: a >4-blendshape face with lighting following the morph + viseme lip-sync. Gate: `animation-engine:morph-targets`.
- **T2.1 WebGPU 96-joint skinning parity (`@aura3d/rendering`):** the WebGPU path now carries a 96-joint palette (`MAX_WEBGPU_SKINNING_JOINTS = 96`, matching WebGL2 `u_jointMatrices[96]`) — the WGSL `DrawUniforms` carries `joints: array<mat4x4<f32>, 96>`, the draw uniform packing uploads the full palette, and the emulation rasterizer now skins the full palette (previously capped at 2 and not skinned in the rasterizer). Parity proof: a vertex bound to joint #80/#95 drives the render. Gate: `rendering:webgpu-skinning-parity`. Real-device WGSL execution stays evidence-bound.
- **Aggregate gate:** `pnpm animation-engine:believable-motion` runs all six per-feature gates.

Honest scope: Tier 3 stays a documented non-goal — no motion matching, no production ragdoll, no general full-body IK (FABRIK/CCD), no Mecanim/Control-Rig editor parity. `docs/project/status/known-limits.md` is updated only for the items genuinely proven (morph cap + WebGPU 96-joint skinning).

## 1.2.0 — Animation Engine (shipped within 1.3.0)

The 1.2.0 work was never published as its own release; it shipped as part of 1.3.0. Implements the Animation Engine track: `pnpm animation-engine:readiness` + `pnpm animation-studio:readiness` are green, typecheck is clean, ~80 tests pass, and browser proofs cover the editor, skinned preview, template routes, and the Aura Clash motion.

### 1.2.0 Highlights — Animation Engine

- **`@aura3d/animation` additions:** `createLocomotionAnimationStateGraph` (idle/walk/run preset), `createLocomotionKit` (speed → blended idle/walk/run clip weights via `BlendTree1D` + the locomotion state graph), a generic `validateAnimationClipMap`, a `createAnimationClipRegistry` export, a path-follow `LocomotionController` usage example, and a shared fighter-animation adapter (`resolveFighterClip` / `fighterCrossfadeWeights`).
- **Per-clip bone-mask blending:** `GLTFSceneAnimationClipSample.mask` (include/exclude) in `applyClips`, enabling layered playback such as an upper-body attack over a lower-body locomotion base.
- **CLI:** `aura3d assets validate-animation` validates a character's required action→clip map against its available clips.
- **Templates:** new `animation-studio` (typed character → `anim:plan/preview/profile/package/verify` pipeline, locomotion preview route, kit-driven skinned-character preview render) and `character-controller` (input → kinematic speed → locomotion kit) starters. Both routes boot in-browser; the published-package scaffold smoke runs after the 1.2.0 publish.
- **Visual editor:** a browser authoring UI wired to the headless `editor-runtime` controllers (DOM timeline scrub, deterministic curve editing, state-graph view, serialization round-trip).
- **Gates:** `pnpm animation-engine:readiness` (plus `animation-engine:dead-code` and `animation-engine:docs-claims`) and `pnpm animation-studio:readiness`.

### 1.2.0 — Aura Clash motion upgrade

- The deployed arena now **crossfades** between locomotion/guard states (no hard clip snaps), **varies hit reactions** by attack weight (light/heavy) **and** grounded/airborne state, and **layers attacks on an upper-body bone mask over a walking lower body** while moving — all browser-verified, with deterministic combat replay still stable. The arena proof version records the motion upgrade.

### 1.2.0 — Removed / housekeeping

- Removed the dead `apps/aura-clash-showcase/src/fighters/{FighterController,FighterAI}.ts` and the legacy `packages/animation/src/Retargeting.ts` stub (its public export dropped; superseded by `HumanoidRetargeting`). A dead-code gate enforces no production import resolves to them.
- Documented unsupported animation areas (motion matching, ragdoll, full-body IK, inertialization, no parity with Unity Mecanim or Unreal Control Rig, cloth/hair) in `docs/project/status/known-limits.md`, enforced by `animation-engine-docs-claims`.

### 1.2.0 — Honest scope

- Aura3D 1.2 is an animation-engine + tooling release. It is not Unity/Unreal/Babylon parity, not motion matching, not full-body IK or ragdoll, and not finished authored game art. The motion-matching and secondary-animation paths remain explicitly-labeled deterministic fixtures. Aura Clash gained a real motion upgrade (transitions, reactions, layering) but no new fighter art.

## 1.1.0

### 1.1.0 Highlights

- Shipped the Aura3D 1.1 **Animation Studio** vertical slice: typed animation assets, episode plan/show-bible, shot timeline, captions (VTT/SRT), amplitude-based visemes, render queue, WebM episode export, episode package folder, motion-quality and visual-quality gates, and a human review package.
- Added animation production stretch adapters as honest, capability-probed contracts: optional external phoneme analyzer, cloud render adapter, YouTube upload adapter, webcam/mocap performance-capture session, and a manifest-backed asset-library browser. Missing credentials/providers produce diagnostics rather than fake success.
- Added editor-runtime review tooling: episode review panel, visual review dashboard, multi-user review/quorum workflow, camera path editor, and a source-level nonlinear animation editor.
- Bumped all 28 published workspace packages to `1.1.0`.

### 1.1.0 Release Notes — scope and honest limits

- **Animation Studio is a structured vertical slice, not Pixar.** The Moon Garden sample renders a real WebM and package, but the bundled character assets are **placeholder-grade**: `miko` and `luma` share a base GLB, `luma` uses a generic `humanoid-fixture.glb`, and the motion-gate frames are a 2D stylized representation. These are starter/CI assets, not finished authored characters.
- **Aura Clash was NOT newly authored in 1.1.** The showcase was rebuilt against the 1.1 animation engine and re-deployed, but it has **no new fighter assets and no gameplay redesign** this cycle; the gameplay/feel pass remains outstanding. It is still a development showcase and browser-runtime proof target, not a flagship-quality fighting game.
- Aura3D 1.1 is a scoped runtime + animation-production release. It is not a Unity/Unreal/Babylon parity claim, not a magic image-to-video engine, and not a full animation studio.

## 1.0.9

### 1.0.9 Highlights

- Published `@aura3d/engine`, `@aura3d/cli`, `@aura3d/asset-index`, and `create-aura3d` at `1.0.9`.
- Added the scoped Aura Clash Arena release path with contextual source names, typed fighter assets, deployed route proof, performance gates, and npm/package-readiness reports.
- Added `TypedGLBActor` production-runtime support as the public source direction for typed, skinned GLB actor evidence.
- Tightened the AI asset-catalog CLI profile flow for fighting-character search, resolve, and validation, including rejection diagnostics for unsuitable candidates.
- Updated public docs, README, `llms.txt`, marketing copy, and deployed routes to use scoped 1.0.9 wording.
- Deprecated older npm versions below 1.0.9 to reduce accidental installs of the broken earlier release line.

### 1.0.9 Release Notes

- Aura3D 1.0.9 is a scoped runtime-foundation release. It is not a Unity replacement, Unreal competitor, Babylon.js parity claim, or mature commercial game-engine claim.
- Aura Clash Arena is a development showcase and browser runtime proof target. It is not yet a flagship-quality fighting game.
- Current published artifact evidence is recorded in `docs/project/release-artifacts.json`.
- Current release gates are recorded in
  `docs/project/release/release-checklist.md`.

## 1.0.6 - 1.0.8

### Iteration Notes

- These internal release lines covered the hard reset from failed Aura Clash route attempts to contextual `playable/` source, release-gate tooling, docs-claim scanning, versioned-source-name checks, CLI/catalog profile proof, and deployment proof.
- The detailed gap analysis remains in `docs/project/aura3d-106-game-engine-and-showcase-prd.md` and `docs/project/aura3d-107-prd.md`; not every peer-grade game-engine task in those planning docs is complete.

## 1.0.5

### 1.0.5 Highlights

- Added release evidence for skeletal animation playback, clip restart, clip blending, animation events, and viseme/blendshape synchronization.
- Added editor-runtime timeline, inspector, project serialization, and visual graph bridge evidence for the first 1.0.5 authoring-tools release lane.
- Added visual scripting runtime bridge evidence for deterministic frame, animation-event, combat, camera, and snapshot graph hooks.
- Added strict Aura Clash asset provenance evidence with typed asset names, source paths, CC0 license evidence, sha256 checksums, and no-placeholder validation.
- Added fighting-game, animation-channel, and prompt-animation-channel starter smoke evidence with browser-generated first-frame screenshots.

### 1.0.5 Release Candidate Notes

- Public package metadata is aligned on `1.0.5` across the workspace package manifests.
- The 1.0.5 readiness report passes with concrete reports and PNG evidence under `tests/reports/aura3d105/`.
- Aura Clash launch screenshots remain optional showcase evidence in the 1.0.5 verifier, not package-release blockers.
- Broad production, marketplace, or engine-superiority claims remain governed by the existing claim registry and external proof policies.

## 1.0.4

### 1.0.4 Highlights

- Added the federated Aura3D asset catalog release track through `@aura3d/asset-index`, the hosted Cloudflare `/search` endpoint, source adapters, semantic ranking seams, license normalization, and refresh/index interfaces.
- Wired the Aura3D CLI asset workflow to the hosted catalog through `assets search` and `assets resolve`, so AI agents can resolve named real-world objects to license-aware, typed GLB/glTF assets instead of primitives or hallucinated URLs.
- Added prompt-plan intent resolution to the public agent API with unresolved intent subjects, resolved asset subjects, resolver injection, subject type guards, and compile-time refusal for unresolved prompt assets.
- Updated `llms.txt` and agent docs with catalog-first, no-three.js, no-`GLTFLoader`, no raw-URL guidance for prompt-to-3D workflows.
- Folded the Aura3D game-runtime and prompt-animation source contracts into the 1.0.4 release line, including frame-loop, input, fighting-game source helpers, runtime evidence, prompt episode, caption, AuraVoice bridge, viseme, and deterministic screenshot metadata APIs.
- Added 1.0.4 release documentation for the catalog worker, D1 index, source adapters, CLI bridge, prompt resolver seam, operational proof gates, and known loose ends.

### 1.0.4 Release Candidate Notes

- Public package metadata is aligned on `1.0.4` across the workspace package manifests.
- Current docs, governance checklists, and public API reference metadata now target the `1.0.4` release line.
- Publication remains blocked until fresh install/build/typecheck/smoke/browser/deployment/catalog proof evidence is generated from this exact source tree.
- Broad competitive or production superiority claims remain blocked unless they cite current, committed, neutral evidence. The catalog and runtime work support the launch story, but do not replace release proof gates.

## 1.0.0

### 1.0.0 Highlights

- Agent-friendly TypeScript browser 3D SDK for prompt-to-code workflows.
- Scene kits for AI-generated physics, particles, data visualization, material labs, mini-games, cities, humanoids, and typed product viewers.
- Typed GLB/glTF asset workflow through the Aura3D CLI, generated refs, hashed assets, and anti-hallucination rules.
- Vite starter templates for product viewers, cinematic browser 3D scenes, and interactive mini-games.
- Public `@aura3d/engine` API surface for scenes, cameras, lights, materials, effects, interactions, physics, UI, and diagnostics.
- Route-health diagnostics, screenshot evidence, and static deploy checks for browser 3D apps.
- Scoped claim boundaries that separate the SDK/product-context launch path from the unfinished frozen benchmark-superiority proof.

### Current Release Candidate Notes

- Aligned public package metadata, API documentation, tutorials, examples, and governance docs on the 1.0.0 release line.
- Kept bounded claim language tied to generated evidence and current readiness reports.
- Added the final proof and go-live inventory for the frozen
  `UnifiedPRD.md` benchmark standard.

### Scoped SDK/Product-Context Candidate Notes

These notes are scoped to the original AI-agent SDK/product-context launch track only. They do not claim that Aura3D has passed the frozen AI-agent benchmark against manual renderer code.

Completed scoped evidence currently includes:

- Public agent-facing API and typed asset workflow documentation.
- Scene-kit-first guidance in `llms.txt` and agent docs.
- Prompt-plan compile/repair guidance for agent-authored apps.
- Starter template, deployment, screenshot, and diagnostics documentation.
- Fresh Round 50 prompt PNG/contact-sheet artifacts under `benchmark/runs/round-50/`, including 40/40 prompt screenshots and comparison contact sheets.
- Round 50 local visual-QA prompt-matrix smoke preflight, tone proof, engine parity summary, review/scoring packet, release-readiness inventory, user-approval artifact, and scoped owner bypass artifact.
- Benchmark tooling updates for `UnifiedPRD.md` as the single source of truth, scoring handoff docs, prompt-matrix setup, prompt capture, and renderer-proof artifacts.
- Round 50 result-file paths are now created for handoff and traceability: `benchmark/results/round-50.md`, `benchmark/results/round-50-engine.md`, and `benchmark/results/round-50-decision.md`. The prompt benchmark and decision are recorded as `pending` because neutral review and external scoring were owner-skipped.

Still not completed for broad launch:

- Neutral-human visual review was owner-skipped for the current move-on workstream; `benchmark/runs/round-50/human-review.json` is not present and the frozen benchmark pass is not proven.
- External prompt score files were owner-skipped for the current move-on workstream; `benchmark/scoring/round-50-scores/*.json` is not present and the frozen benchmark pass is not proven.
- Round 50 decision remains `Decision: pending`, not `Decision: ship`.
- Release-proof guard pass.
- npm publish or public go-live evidence.

### Round 50 Scoped Move-On Boundary

- `benchmark/results/round-50-benchmark-gate-bypass.md` records the owner direction to skip `benchmark/runs/round-50/human-review.json` and `benchmark/scoring/round-50-scores/*.json` for the next workstream.
- This scoped move-on boundary allows package/docs/release-prep work to continue, but it does not support the claim that Aura3D passed the frozen externally scored Aura3D-vs-manual renderer code benchmark.
- Any public launch copy must stay on the scoped SDK/product-context claim unless the skipped neutral-review and external-scoring artifacts are later supplied and the release-proof guard passes.

### Release Proof Gate

- 1.0.0 is not go-live ready until a full neutral benchmark round passes and
  the release notes cite the passing `benchmark/results/round-N.md`,
  `benchmark/results/round-N-engine.md`, and
  `benchmark/results/round-N-decision.md` files.
- `benchmark/results/round-12.md` and
  `benchmark/results/round-12-decision.md` record the latest complete failed
  prompt round and cannot be used as shipping evidence.
- `benchmark/results/round-12-engine.md` records a passing engine benchmark,
  but it is not enough to ship without a passing prompt benchmark.
- Round 13 repair work was committed in `d1a533f`, but explicit human sign-off
  for that benchmark standard is not currently recorded. Round 13 is not a
  passing result and cannot be cited as shipping evidence.

## 0.1.0-alpha.0

### Governance

- Added product studio governance requirements for support, security, contribution, release, migration, compatibility, and claim-guideline documentation.
- Public release language for this version must follow `docs/project/product-studio-claim-registry.md`.
- Strong claims such as production-ready, better than manual renderer code, Unity/Unreal replacement, full WebGPU support, or PBR parity remain disallowed unless the product studio gates later approve exact scoped wording.

### Release Status

- `0.1.0-alpha.0` is an internal experimental rebuild version.
- A release candidate requires current report JSON files generated from the same release-run ID and a passing final release verifier.
