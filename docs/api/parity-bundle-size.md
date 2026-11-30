# Bundle size of a small Aura3D app

What a one-cube app loads, which code that is, why it is reachable, what was cut, and what remains.
Measured on 2026-11-30 against the workspace sources. The first pass (base commit `1d024f444`) is the
body of this document. The second pass (base commit `7dc8865aa`) is the section
[Second pass: the model actor module loads with the first model](#second-pass-the-model-actor-module-loads-with-the-first-model)
at the end. Numbers in the two passes are not comparable with each other, because other parity work
landed between the two base commits and grew the entry.

The app under test:

```ts
import { createAuraApp, primitives, scene } from "@aura3d/engine";

createAuraApp("#app", { scene: scene().add(primitives.box()) });
```

Aura3D is not at parity with three.js on bundle size. The same one-cube app in three.js 0.187.0 loads
128,714 gzip bytes. After the first pass Aura3D loaded 1,745,531 gzip bytes on the statically imported
path (13.6 times as much), and a default build without the Vite plugin fetched 2,966,581 gzip bytes of
JavaScript on first load. After the second pass, on its own base, the figures are 1,784,518 gzip bytes
(13.9 times) and 2,828,636 gzip bytes. On the delivery branch at `6169c7495`, which contains both passes
and the other parity work merged up to 18:54 UTC, the statically imported path is 1,843,621 gzip bytes:
14.3 times three.js.

## How to measure

```bash
# One number per target (about 2 minutes). Rewrites BUNDLE_SIZES.md.
pnpm exec tsx --tsconfig tsconfig.base.json tools/bundle-size/index.ts

# What is in the one-cube bundle and why (about 1 second).
pnpm exec tsx --tsconfig tsconfig.base.json tools/bundle-size/attribution.ts --top 40

# The same report for any entry file.
pnpm exec tsx --tsconfig tsconfig.base.json tools/bundle-size/attribution.ts --entry packages/game/src/index.ts
```

`attribution.ts` uses the same esbuild settings and alias table as the size tool. For every module on the
critical path it prints the minified bytes and the shortest static import chain from the entry. It also
exports the function for tests:

```ts
import { attributeBundle, ONE_CUBE_CONSUMER } from "../../../tools/bundle-size/attribution.ts";

const report = await attributeBundle({ stdin: ONE_CUBE_CONSUMER });
console.log(report.criticalGzipBytes, report.modules[0]?.path, report.modules[0]?.chain);
```

`tests/unit/consumer-bundle/one-cube-critical-path.test.ts` uses it to assert that builder namespaces the
app never names are absent from the one-cube bundle.

## Before and after

esbuild, minified, ESM with splitting, statically imported chunks only (the repository tool's method).

| Target | JS bytes before | JS bytes after | Gzip before | Gzip after |
|---|---|---|---|---|
| `@aura3d/engine` core critical path | 6,777,268 | 6,777,268 | 2,026,364 | 2,026,364 |
| one-cube consumer | 6,018,368 | 5,901,951 | 1,778,289 | 1,745,531 |
| `@aura3d/engine/game` slice | 5,710,894 | 5,608,708 | 1,680,082 | 1,652,657 |
| product-viewer starter | 6,020,067 | 5,908,276 | 1,779,157 | 1,747,924 |
| cinematic-scene starter | 6,047,791 | 6,021,753 | 1,785,863 | 1,777,828 |
| mini-game starter | 6,343,080 | 6,240,931 | 1,888,145 | 1,860,506 |

The core target bundles the whole entry with every export kept, so tree shaking cannot change it.

Vite 7.3.2 production build of the one-cube app against the workspace sources, loaded in headless Chrome
on software WebGL2 (SwiftShader). JavaScript fetched until three seconds after `app.ready()`:

| Build | Files | JS bytes | Gzip bytes |
|---|---|---|---|
| before | 7 | 9,147,255 | 3,000,403 |
| after | 7 | 9,025,460 | 2,966,581 |
| after, Rapier loaded on first use (existing option, see below) | 6 | 6,170,591 | 1,888,260 |

The cube renders in all three builds and the three screenshots are byte-identical. This is a software
renderer result. It is not evidence for a real GPU.

## What changed

Each `agent-api` builder namespace (`prefabs`, `city`, `instances`, `charts`, `neon`, `product`, `solar`,
`material`, `texture`, `camera`, `effects`, and 12 more) is created by a top-level
`lazyNamespace(() => ({ ... }))` call. A bundler treats an unannotated call as a side effect, so every
namespace, and everything its initialiser references, stayed in every app. `lazyNamespace` only allocates
a `Proxy`, so the 23 declarations are now marked `/* @__PURE__ */`. A namespace an app never names is
dropped. The annotation survives `pnpm build` (it is present in `dist/engine/agent-api/nodes/*.js`).

For the one-cube app 18 modules left the bundle, the largest being `nodes/prefabs/index.ts` (49,023 B),
`nodes/city.ts` (11,836 B), `nodes/instances.ts` (8,954 B) and `nodes/prefabs/cityBlock.ts` (8,625 B).
None of the 18 has a top-level statement with a side effect other than the namespace declaration itself,
so nothing that registered at load is lost. No module became lazy and no load order changed.

## Why one cube pulls in 6.0 MB

Bytes per package on the one-cube critical path before the change (6,018,293 B minified):

| Package | Minified bytes | Share |
|---|---|---|
| `rendering` | 3,409,189 | 56.6% |
| `engine` | 1,663,900 | 27.6% |
| `assets` | 445,656 | 7.4% |
| `animation` | 182,748 | 3.0% |
| `audio` | 61,938 | 1.0% |
| `physics` and `physics-rapier` (wrappers, without the Rapier solver) | 89,115 | 1.5% |
| `scene`, `math`, `input`, `product-studio`, dependencies | 119,741 | 2.0% |

Largest modules, with the reason each is reachable:

| Module | Minified bytes | Reachable because |
|---|---|---|
| `rendering/src/Renderer.ts` | 197,451 | `createAuraApp` mounts it |
| `rendering/src/ShaderLibrary.ts` | 183,246 | static import of `TexturedPBRMaterial.ts` |
| `rendering/src/ForwardPass.ts` | 143,320 | static import of `Renderer.ts` |
| `rendering/src/webgpu/GeneratedPbrProgram.ts` | 124,872 | `program/ProgramGenerator.ts` imports the WGSL generator statically, also on WebGL2 |
| `rendering/src/program/ShaderGraphCompiler.ts` | 119,785 | `compiler/customMaterial.ts`, `nodes/shaderGraph.ts`, `compute/ComputeContext.ts` |
| `rendering/src/WebGL2Device.ts` | 106,362 | the selected backend |
| `rendering/src/webgl2/LegacyPost.ts` | 104,905 | static import of `WebGL2Device.ts` and `renderer/PostprocessExecution.ts` |
| `assets/src/GLTFLoader.ts` | 97,113 | used by the typed GLB actor, which is loaded with `import()`; kept on the static path by barrels and lanes (see below) |
| `assets/src/GLTFAnimationRuntime.ts` | 77,199 | same |
| `rendering/src/webgl2/MultiDraw.ts` | 50,821 | static import of `WebGL2Device.ts` |
| `assets/src/GLTFRenderResources.ts` | 50,362 | typed GLB actor |
| `engine/src/agent-api/compiler/compileScene.ts` | 49,651 | `lanes/prd15.ts` provides it as the scene compiler |
| `rendering/src/compute/ComputeContext.ts` | 48,171 | `nodes/compute.ts`, which `createAuraApp` calls for `app.compute` |
| `animation/src/pose/PoseMixer.ts` | 45,875 | `GLTFAnimationRuntime.ts` |

What explains the total:

1. The app's own call reaches almost everything. The page loads 13.79 MB of unminified JavaScript
   (the Rapier solver included). Following references statement by statement, 11.96 MB of it is reachable
   from the single `createAuraApp(...)` call. Module-load side effects (lane registration and the like)
   keep a further 1.80 MB alive (1.62 MB after the change). Lane registration is therefore not the main
   cause: with `lanes/index.ts` emptied the one-cube bundle drops by 281,008 B minified (95,944 gzip).
   That was a size experiment only; the resulting bundle was not run. `createAuraAppCore.ts` on its own bundles to 5,569,374 B and
   `Renderer.ts` on its own to 2,779,681 B.
2. Little of it runs. Chrome's precise coverage of the one-cube page (measured after the change), three
   seconds after `app.ready()`: 3,194,122 of 10,813,605 unminified bytes of Aura3D source executed (29.5%). 185 modules
   (2,397,986 bytes) executed less than 5% of their code.
3. `scene()` is not cheap. Importing only `scene` bundles to 3,092,142 B, 2.4 MB of it from
   `@aura3d/rendering`. Importing only `primitives` bundles to 6,023 B. `nodes/scene.ts` reaches the
   `@aura3d/rendering` index through its own import of `validateClippingGroup` and through
   `nodes/clipping.ts`, and reaches `@aura3d/assets` through `nodes/overrideMaterial.ts`,
   `compiler/customMaterial.ts` and `nodes/texture.ts`. Pointing the one `validateClippingGroup` import
   at its leaf module was tried: it saves 58,685 B for a scene-only import and nothing for the one-cube
   app, so no single import is the cause.
4. The repository tool undercounts first load. Its critical path follows static imports only. The default
   build also fetches at startup, through `import()`: the Rapier solver (2,855,116 B, 1,078,386 gzip),
   the embedded default environment (230,838 B, 172,783 gzip), `post/v2Entry` (133,579 B, 39,103 gzip)
   and `TemporalHistory` (70,043 B, 19,840 gzip).

## Causes that remain

Cost of each subsystem to the one-cube critical path after the change (5,901,876 B, 1,745,531 gzip).
Each byte figure is the drop when that subsystem's files are excluded from the bundle. The figures
overlap and must not be added together. "Executed" is the share of the subsystem's unminified source that
Chrome ran while the cube rendered. It counts module-level code such as shader source constants, so a
share above zero does not mean the feature drew anything.

| Subsystem | Minified bytes | Gzip bytes | Executed |
|---|---|---|---|
| Typed GLB actor, glTF loader, glTF animation runtime, `@aura3d/animation` | 564,250 | 174,389 | 5.7% |
| Post-processing (`LegacyPost`, reference passes, `PostprocessExecution`, `post/`) | 292,212 | 78,140 | 26.7% |
| `rendering/src/webgpu` and `post/WebGPU*` while WebGL2 is selected | 279,376 | 79,701 | 19.4% |
| of which the WGSL program generators | 217,266 | 52,592 | 31.5% |
| Shader graph, TSL, compute, custom materials | 273,568 | 76,998 | 18.9% |
| Shadows, probes, advanced lighting | 176,595 | 51,604 | 29.8% |
| VFX, atmosphere, effect system | 147,018 | 48,532 | 38.8% |
| World (terrain, water, vegetation) | 142,711 | 45,744 | 47.9% |
| Worker runtime (`agent-api/app/worker*`) | 105,678 | 43,383 | 3.1% |
| Physics wrappers (Rapier itself is a separate chunk) | 88,591 | 25,584 | 6.5% |
| Gaussian splat and EXR loaders | 80,761 | 32,022 | 2.3% |
| Audio | 61,622 | 20,119 | 3.4% |

The rows under 7% executed are the candidates for loading on first use: the GLB actor stack, the worker
runtime, the physics wrappers, the splat and EXR loaders, and audio.

### The GLB actor stack (not fixed)

`compileScene.ts`, `compiler/renderer.ts` and `createAuraAppCore.ts` already load
`production-runtime/TypedGLBActor.ts` with `import()`. Vite reports "dynamic import will not move module
into another chunk" for it, and for 21 other modules, because other code imports it statically:

- `lanes/prd06.ts` calls `collectTypedGLBActorRenderItems`, `beginPrd06ShaderWarmup`,
  `filterPrd06ShaderWarmupItems` and `disposePrd06ShaderWarmup`.
- `agent-api/app/actorAnimationHandle.ts` calls `addPrd06ActorConstraint`, `clearPrd06ActorConstraints`,
  `addPrd06ActorSpringBones` and `clearPrd06ActorSpringBones`.
- `lanes/prd04.ts` re-exports `setTypedGLBActorQrTransmissionMode` and `typedGLBActorQrTransmissionMode`.

A chunk-assignment model built from the statement graph agrees with the real Vite entry chunk on 943 of
958 modules (the other 15 are vendored decoder asset references the model does not cover). It predicts
that removing the first two groups of references moves 47 modules, 902,622 bytes before minification
(9.2% of the entry chunk), into the chunk that loads with the first model. This is a prediction. It was
not built.

It was not done for two reasons. First, `TypedGLBActor.ts` registers the `part` member of model node
handles when the module is evaluated. If the module loaded later, a model handle created before then
might have no `part` member, where today `handle.part(name)` is callable and returns `undefined` until
the model loads. This was read from `app/runtimeNodes.ts` and not tested. The registration has to move
to an eagerly loaded module first, with a test. Second, another parity branch was editing `TypedGLBActor.ts` at the same time.

### esbuild keeps barrel-reachable lazy code on the static path

With `splitting: true`, esbuild places a module in a chunk the entry imports statically whenever a file
the entry reaches statically has an import record to it, even if only lazily loaded code uses it. Rollup
places the same module in the lazy chunk. A small reproduction outside the repository shows the difference with esbuild 0.28.0 and
Rollup 4.60.3, and shows that esbuild moves the module to the lazy chunk only when the entry no longer
reaches the barrel file at all.

In this repository the barrels are `@aura3d/assets/browser`, `@aura3d/assets/gltf-runtime`,
`@aura3d/animation` and `@aura3d/animation/lanes`. 104 modules (612,525 minified bytes) are on the
one-cube static path although no statically needed statement uses them, and these barrels hold the
largest of them. The worker loading model-format parsers on first use reports the same effect: more bytes
under esbuild, none under Vite.

Fixing it needs the engine's statically loaded files to import from a narrower module than
`@aura3d/assets/browser`. Inside the workspace that means a new alias and package subpath, which is a
package entry-point change. It was not made. Removing the loader re-exports from the browser barrel would
also work and is a breaking change.

### The Rapier solver

The default build evaluates `physics-rapier/src/rapierInit.ts`, which loads and initialises Rapier with a
top-level `await import()`. That keeps `app.physics` usable synchronously right after `createAuraApp`, so
it stays eager. It is 36% of the gzip bytes a default one-cube build fetches.

`docs/concepts/physics.md` documents the existing Vite plugin for this. `physics: "auto"`, its default,
strips Rapier from a build whose app never mentions physics, and `physics: "lazy"` fetches it on first
use. The plugin itself was not exercised in this work:

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { aura3d } from "@aura3d/assets/vite";

export default defineConfig({ plugins: [aura3d({ physics: "lazy" })] });
```

See `docs/concepts/physics.md` for what changes in `app.physics` under `"lazy"`. Other bundlers can select
the same behaviour with the `aura3d-physics-on-demand` package condition. The "Rapier loaded on first use"
row above was measured by resolving the adapter's initialiser to `rapierInit.ondemand.ts` in a source
build, which is what that condition does in the published package.

## Budgets

The budgets in `tools/bundle-size/index.ts` are unchanged. Lowering the three starter budgets to the new
measurements plus the previous headroom was tried and passed on this branch (1,765,000, 1,796,000 and
1,883,000). It was reverted because the worker on a parity branch that is not merged yet reports that
its change adds 27,566 gzip bytes to the core target under esbuild, for the barrel reason above. That
figure was not measured here and the starter targets were not measured with that branch. If the starters
grow by a similar amount, the lowered product-viewer budget (17,076 bytes of headroom) would fail, and a
budget may not be raised again. Lower them after the parity branches are merged and measured together.

## Second pass: the model actor module loads with the first model

Commit `200f34845`, measured against its parent `7dc8865aa`.

### What changed

`production-runtime/TypedGLBActor.ts` creates the actor behind every `model()` node. It imports the glTF
loader, the glTF animation runtime and `@aura3d/animation`. The scene compiler already loaded it with
`import()`, but five other files imported it, or `actor/TypedGLBActorAnimation.ts`, statically, so a
bundler kept it in the entry. They were `lanes/prd04.ts`, `lanes/prd06.ts`,
`agent-api/app/actorAnimationHandle.ts`, `agent-api/publishedUnion.ts` and
`agent-api/characters/clone.ts`. The first pass listed three of them. `publishedUnion.ts` and `clone.ts`
were found by building: with only the first three cut the module still did not move.

What those files call synchronously now lives in two modules that import no loader code:

- `production-runtime/actor/TypedGLBActorSeams.ts` (921 bytes minified): the registration of the `part`
  member of model handles, the transmission-mode setter and getter, the drain that `app.dispose()` awaits
  for actor teardown, and a lookup through which `lanes/prd06.ts` collects the raw render items of an
  actor that has loaded.
- `production-runtime/actor/TypedGLBActorAnimationSeams.ts` (4,737 bytes minified): the shader warm-up
  seam and the functions behind `node.animation.ik` and `node.animation.springBones`, moved out of
  `TypedGLBActorAnimation.ts` without a logic change.

`TypedGLBActor.ts` and `TypedGLBActorAnimation.ts` re-export every name they used to declare, so an import
from either file resolves as before. `cloneSkinned` was already asynchronous and now imports the actor
module at the point where it creates the first clone. No entry point was added and no `package.json` was
edited.

### What an app can observe, before and after

The first pass read that `handle.part` is registered when `TypedGLBActor.ts` is evaluated, and did not
test it. It is true, and it is the reason a plain lazy import would have changed behaviour: with the
registration left in the lazy module, three of the seven tests in
`tests/unit/engine/glb-actor-eager-seams.test.ts` fail (the member is missing from a model handle until
the first model has loaded). The registration therefore stays eager, in `lanes/prd04.ts`, ahead of
`handle.materials`, which is the position it had.

Checked on the base and on the change, with identical results:

| Observation | Result on both |
|---|---|
| Own members of a model handle from `part` onwards, read in the same task as `createAuraApp` | `part`, `materials`, `animation` |
| `handle.part(name)` before the model has loaded | callable, returns `undefined` |
| `handle.animation.ik.add` and `springBones.add` before the model has loaded | functions |
| Order of `nodeHandleExtensionsAll()` | `setLight`, `part`, `materials`, `animation`, `setFog`, `setInstanceTransforms` |
| `appExtensionsAll()` and `diagnosticsSectionsAll()` ids, in order | equal (10 and 19 entries) |
| Key paths of `app.diagnostics()` to depth two | equal (226 paths) |
| Value exports of 12 engine modules, including the four package entries | 3,444 names, none removed, none added |

Two things differ and no test in the repository observes them. `typedGLBActorExtensions()` no longer
lists `prd05.typed-glb-actor-lod` until the actor module has been evaluated; that registry is not exported
from any package entry and it is only read while an actor is being created, by which time the module has
loaded. And `collectLoadedTypedGLBActorRenderItems` throws `TYPED_GLB_ACTOR_MODULE_NOT_LOADED` for a
hand-built actor object in a program that never imported the actor module; an actor returned by
`createTypedGLBActor` cannot reach that branch.

### First frame of a scene that uses a model

`tests/browser/parity-bundle-lazy-model.spec.ts` mounts two scenes on software WebGL2 (SwiftShader): an
unskinned GLB (`tests/fixtures/gltf-multipart/body-and-four-wheels.glb`) and a skinned, animated one
(the Khronos Fox, clip `Survey`). For each it records the handle observations above, the frame on the
canvas when `app.ready()` resolves, the frames of the next three steps taken without yielding, and the
last frame. With `PARITY_BUNDLE_REFERENCE_DIR` set it requires the whole record to equal the record of
another build.

The reference was recorded twice on `7dc8865aa` before any source was edited, and the two recordings were
identical. On the change the records are byte-identical to that reference, and so are the saved PNG files.

| Scene | Frame at `ready()` | Model pixels in it | Steps 1 to 3 | Last frame |
|---|---|---|---|---|
| unskinned, base and change | `a4105bc4` | 635 | `a4105bc4` three times | `f40d83ba` |
| skinned, base and change | `b2c01123` | 2,273 | `76a6fce9`, `29955548`, `a9f457db` | `1684cc70` |

The model is in the frame that `ready()` resolves on in both scenes, on both builds, so `ready()` still
resolves only when the scene can draw. "Model pixels" is the number of pixels that differ from the same
frame drawn with the model hidden. The unskinned scene's last frame differs from its frame at `ready()`
because the lighting environment arrives a few frames later; that is the same on the base.

The same two scenes were also built with Vite and loaded from the production build, where the actor
module really is a separate file. The page's record equals the base build's record, and the four PNG files
are byte-identical. This is a software renderer result. It is not evidence for a real GPU, a phone or
WebGPU.

### Before and after

esbuild, minified, statically imported chunks (repository tool), gzip bytes in the last three columns:

| Target | JS before | JS after | Gzip before | Gzip after | Change |
|---|---|---|---|---|---|
| `@aura3d/engine` core critical path | 6,926,112 | 6,871,062 | 2,074,524 | 2,055,666 | -18,858 |
| one-cube consumer | 6,079,377 | 6,024,542 | 1,801,923 | 1,784,518 | -17,405 |
| `@aura3d/engine/game` slice | 5,783,395 | 5,725,217 | 1,709,368 | 1,690,462 | -18,906 |
| product-viewer starter | 6,087,942 | 6,033,113 | 1,806,423 | 1,789,049 | -17,374 |
| cinematic-scene starter | 6,201,432 | 6,146,591 | 1,836,232 | 1,818,845 | -17,387 |
| mini-game starter | 6,420,600 | 6,364,730 | 1,918,874 | 1,899,926 | -18,948 |

Five modules left the one-cube critical path under esbuild (59,690 minified bytes) and the two seam
modules joined it (5,658 bytes): `TypedGLBActor.ts`, `actor/TypedGLBActorAnimation.ts`,
`actor/TypedGLBActorLod.ts`, `LodSelector.ts` and `actor/ModelTextureShare.ts`. That is 1.0% of the
one-cube gzip size. The glTF loader and the animation package stay on the static path under esbuild, for
the reason in the next section.

Vite 7.3.2 production build of the one-cube app, loaded in headless Chrome on software WebGL2:

| Build | Files fetched | JS bytes | Gzip bytes | Entry chunk | Entry chunk gzip |
|---|---|---|---|---|---|
| before | 7 | 9,094,167 | 2,985,159 | 5,802,243 | 1,673,751 |
| after | 7 | 8,582,797 | 2,828,636 | 5,290,873 | 1,517,234 |

Under Vite 67 modules left the entry chunk (982,830 bytes before minification): 35 of `@aura3d/assets`
(the glTF loader, render resources, the KTX2 and decoder registry code), 24 of `@aura3d/animation`, 6 of
the engine, and one each of `ktx-parse` and `@aura3d/rendering`. The entry chunk is 9.4% smaller in gzip
bytes, and first load of the one-cube app is 5.2% smaller. The cube renders and its screenshot is
byte-identical to the base build's.

### esbuild and Vite disagree, and why

The saving is 17,405 gzip bytes under the repository tool and 156,517 under Vite. The difference is the
glTF loader, the glTF animation runtime and `@aura3d/animation`: Vite moves them, esbuild does not.

No statement that a one-cube app needs references them. In an unminified esbuild build, the only
statements that use `createGLTFSceneAnimationRuntime` and `loadProductionGLTFRenderPipeline` are in
`TypedGLBActor.ts`, which is now lazy. What esbuild keeps is other loader code that is itself only kept
alive by the barrel: `OBJLoader.ts`, `loaders/Model3MFLoader.ts`, `loaders/MeshFormatLoaders.ts`,
`FormatRegistry.ts` and `product-studio/src/ProductAssetLoader.ts` each construct a `GLTFLoader`, and each
is on the static path because `@aura3d/assets/browser` re-exports it by name.

Two experiments confirmed that this cannot be fixed inside the rules of this pass. Rewriting the
`@aura3d/assets/browser` and `@aura3d/assets/gltf-runtime` barrels as `export *` only, which a small
reproduction showed is enough for esbuild in a two-file case, moved nothing in the real graph. Adding ten
cuts of the import edges from those loaders into the glTF files moved nothing either. Both were size
experiments on generated bundles that were not run. The statically loaded engine files would have to stop
importing `@aura3d/assets/browser`, which needs a narrower package subpath, and this pass may not add one.

The first pass's figure of 564,250 minified bytes for this subsystem is therefore reachable today only by
an app built with Rollup or Vite.

### What a model scene pays

An app that mounts a model now fetches the actor code in separate files at the first model. Vite
production build, same two scenes as the browser spec:

| Scene | Files before | Files after | JS bytes before | JS bytes after | Gzip before | Gzip after |
|---|---|---|---|---|---|---|
| unskinned model | 9 | 17 | 9,126,787 | 9,127,843 | 2,998,463 | 3,002,831 |
| skinned, animated model | 12 | 20 | 9,152,326 | 9,153,373 | 3,008,020 | 3,012,380 |

Eight more requests and about 4,400 more gzip bytes in total, because the same code is compressed in
smaller pieces. The requests start when the scene compiler reaches the first model, which is where the
`import()` already was.

### What remains

Cost of each remaining subsystem to the one-cube critical path at `200f34845` (6,025,495 minified bytes,
1,786,119 gzip, esbuild). Each figure is the drop when the subsystem's files are marked external. The
figures overlap, the file groups are this pass's own and differ slightly from the first pass's table, and
these bundles were built for their size only and were not run.

| Subsystem | Minified bytes | Gzip bytes | Modules |
|---|---|---|---|
| glTF loader, glTF animation runtime, `@aura3d/animation` (esbuild only; already lazy under Vite) | 489,865 | 149,554 | 56 |
| Post-processing | 294,096 | 78,268 | 29 |
| `rendering/src/webgpu` and `post/WebGPU*` while WebGL2 is selected | 279,838 | 80,738 | 30 |
| Shader graph, TSL, compute, custom materials | 250,204 | 68,999 | 20 |
| Physics wrappers (Rapier itself is a separate chunk) | 116,215 | 34,588 | 21 |
| Gaussian splat and EXR loaders, splat renderer | 113,208 | 39,197 | 8 |
| Worker runtime (`agent-api/app/worker*`) | 105,289 | 42,364 | 12 |
| Audio | 62,600 | 20,377 | 17 |
| XR runtime | 22,489 | 7,118 | 3 |

None of these was cut in this pass. For each, the reason and what a cut would need:

- **Worker runtime.** `createAuraAppCore.ts` calls `createWorkerRootApp` and
  `workerCanvasTransferAttempted` synchronously inside `createAuraApp`, and `camera/extension.ts` calls
  two more helpers. `createAuraApp({ worker })` returns the app synchronously, so the worker app cannot
  be created after an `import()` without changing that. Only the small canvas helpers could be split out,
  and they are not where the bytes are.
- **Audio.** `lanes/prd09.ts` hands `createGameSoundEngine` to a contract slot at load, and the slot's
  consumers call it synchronously. `contracts/gameSound.ts` also imports the silent default engine from
  the same package.
- **Physics wrappers.** Left alone with Rapier, as the task requires: `app.physics` is synchronous.
- **XR runtime.** `createAuraXRRuntime` is called synchronously while the app object is built.
- **EXR decoder.** The one candidate that looks safe: `texture.load` is already asynchronous and
  `nodes/texture.ts` constructs `EXRLoader` only for `.exr` URLs. It was not started because there was not
  enough time left to record a base reference frame for an EXR-textured scene first, and the barrel effect
  above means the repository tool would show no change for it.
- **Post-processing, WebGPU while WebGL2 is selected, shader graph.** Each executes between 19% and 27% of
  its code for one cube (first pass), so they are not unused code, and each is imported by `Renderer.ts`
  or `WebGL2Device.ts` directly. Splitting them means changing the renderer's own structure while other
  parity branches are editing those files.

## Budgets after the second pass

Not lowered, and none was raised.

On this pass's own branch the change brings three enforced targets back under their budgets: core
(2,055,666 against 2,056,000), product-viewer (1,789,049 against 1,796,000) and mini-game (1,899,926
against 1,910,000). Cinematic-scene stays 14,845 bytes over. All four were already over on the base
`7dc8865aa`, before this pass changed anything.

The delivery branch at `6169c7495` contains this change and the parity work merged since, and there every
large target is over budget again:

| Enforced target | Budget | Base `7dc8865aa` | This branch `200f34845` | Delivery `6169c7495` | On delivery |
|---|---|---|---|---|---|
| `core-agent-api` | 2,056,000 | 2,074,524 | 2,055,666 | 2,126,917 | over by 70,917 |
| `presets-effects` | 45,000 | 41,888 | 41,888 | 51,508 | over by 6,508 |
| `input-package` | 17,408 | 17,321 | 17,321 | 17,452 | over by 44 |
| `template-product-viewer` | 1,796,000 | 1,806,423 | 1,789,049 | 1,846,588 | over by 50,588 |
| `template-cinematic-scene` | 1,804,000 | 1,836,232 | 1,818,845 | 1,876,364 | over by 72,364 |
| `template-mini-game` | 1,910,000 | 1,918,874 | 1,899,926 | 1,959,105 | over by 49,105 |

A budget lowered to this branch's measurement would be a number the delivery branch already exceeds by
50,000 to 72,000 bytes, and it could not be raised afterwards. The budgets were written for a measurement
of 2026-11-03; between this pass's base and the delivery head the one-cube critical path grew by 189,037
minified bytes (97,651 in `engine`, 72,618 in `rendering`, 10,803 in `scene`). The size tool fails on the
delivery branch on six targets. That needs an owner decision: either the parity additions are made
lazy or tree-shakeable, or the budgets are re-baselined, which this pass may not do.

