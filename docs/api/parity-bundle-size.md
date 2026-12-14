# Bundle size of a small Aura3D app

What a one-cube app loads, which code that is, why it is reachable, what was cut, and what remains.
Measured on 2026-11-30 against the workspace sources (base commit `1d024f444`).

The app under test:

```ts
import { createAuraApp, primitives, scene } from "@aura3d/engine";

createAuraApp("#app", { scene: scene().add(primitives.box()) });
```

Aura3D is not at parity with three.js on bundle size. The same one-cube app in three.js 0.187.0 loads
128,714 gzip bytes. Aura3D loads 1,745,531 gzip bytes on the statically imported path after this work
(13.6 times as much), and a default build without the Vite plugin fetches 2,966,581 gzip bytes of
JavaScript on first load.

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

The eager build measured here evaluates `physics-rapier/src/rapierInit.ts`, which loads and initializes Rapier with
top-level `await`. It accounted for 36% of the gzip bytes the measured one-cube build fetched. The packed browser
root now defers Rapier until use. See [physics loading](../concepts/physics.md) for the supported preload paths.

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
