# WP04: first-load requests

The renderer factory uses its default shader library and temporal history directly, without
awaiting separate imports on every renderer creation. This does not change the return type
of `createRenderer` or the synchronous render methods. The non-forward drawing modes still
load their own implementations on demand.

The baked neutral environment's loader now waits behind the same first-frame gate as the
decode. The analytic floor is available synchronously. The first submitted frame (or the
existing timeout if no frame arrives) releases the gate; an application that uses the
neutral environment still upgrades to the baked probe. This does not by itself eliminate
the neutral download from the full startup window.

The default browser condition of the packed engine selects ESM entry files generated
together by Rollup after workspace imports have been rewritten into the root dist.
Browser subpaths share one copy of the renderer and scene modules. The prebundle
groups the public root's static dependencies by workspace, preserving package
side-effect declarations and letting Rollup split animation by reachability.
Other subpath-only modules are left to Rollup's entry and lazy chunk assignment.
Imports with explicit physics conditions (eager, on-demand,
or no top-level await) and non-browser imports still use the original per-module
layout. Declarations and subpath names are unchanged.

In the earlier 81-JS-output candidate (not the frozen 93-request archive), the cube's
static closure contained its entry and 80 shared chunks, not 80 eagerly invoked
dynamic imports. A workspace replay against that emitted layout reproduced the 81
static outputs and found 92 literal dynamic edges to 68 distinct targets (including
external peers). Some of the targets are also statically reachable: the split build
has to share their dependencies, even when the cube never takes the dynamic edge.
The prebundle coalesces shared plumbing into workspace chunks; actual dynamic-only
targets still resolve to lazy chunks. The packed graph inventory is
`dist/browser/graph.json`.

The packed-consumer worker URL check examines JavaScript expressions, not
documentation examples copied into the browser bundle. It still rejects
TypeScript targets and missing relative worker files.

### Static gzip regression in the first prebundle

The packed cube builds at `3c59f2567f75241dd64b53f50cf77a4d691adb81` and
`733da3eafc54a0d9078370cc9ac023aa98727eeb` measured 1,859,933 and 2,509,141
static gzip bytes respectively (+649,208 bytes). Static JavaScript grew from
6,277,760 to 8,492,225 bytes. The count includes only the transitive static
closure of the cube entry; dynamic edges are not followed.

The esbuild 0.25.11 replay metafiles are at
`/home/ubuntu/startup-weight/{old,new}/static.json`. The diagnostic replay of
the older archive differs by 12 gzip bytes from the gate, with identical
static JavaScript bytes. The newer replay also uses a source-map build of the
same prebundle to attribute the monolithic esbuild input back to its emitted
source modules (`new/graph-mapped.json`, `static-attribution.json` in the same
directory). The tables are estimated **uncompressed** contributions, not
additive gzip figures: compression is calculated on complete output chunks,
and the source-map replay leaves roughly 52 KB unattributed.

| Module newly contributing static bytes | Estimated bytes |
| --- | ---: |
| `engine/agent-api/nodes/prefabs/index.js` | 49,175 |
| `engine/agent-api/AnimationController.js` | 47,000 |
| `assets/CarConceptMaterialStability.js` | 41,479 |
| `scene/SceneSerializer.js` | 38,201 |
| `rendering/EnvironmentPlatform.js` | 36,250 |
| `engine/agent-api/GameGenreKits.js` | 34,337 |
| `rendering/effects/GPUParticleBackend.js` | 26,702 |
| `rendering/effects/ResidentGPUParticleRenderer.js` | 22,417 |
| `scripting/VisualNodeCatalog.js` | 21,598 |

| Package or subtree | Earlier bytes | First prebundle bytes | Delta |
| --- | ---: | ---: | ---: |
| engine | 1,651,566 | 2,560,964 | +909,398 |
| rendering (excluding separately attributed subtrees) | 1,312,051 | 1,555,132 | +243,081 |
| assets | 534,736 | 667,546 | +132,810 |
| editor-runtime | 0 | 131,321 | +131,321 |
| animation | 214,987 | 327,133 | +112,146 |
| rendering/effects | 0 | 94,646 | +94,646 |
| math | 43,205 | 134,205 | +91,000 |
| scripting | 0 | 80,316 | +80,316 |
| audio | 63,720 | 127,992 | +64,272 |
| scene | 60,850 | 105,291 | +44,441 |
| rendering/production-runtime | 18,688 | 62,514 | +43,826 |
| rendering/lighting | 46,557 | 78,930 | +32,373 |

The first prebundle assigned the entire syntactic static closure of the
public root barrel to one manual chunk before consumer tree shaking. Rollup
had to retain synchronous exports for every public entry, including the root's
non-cube exports. Once these implementations shared a chunk, static references
from that chunk to shared helpers and other chunks could also be retained by
esbuild. The weight is therefore not just subpath-only code: the root itself
statically exports game, editor, prefab, and animation APIs that the stock cube
does not import.

### Root-only core follow-up

Keeping the declared side effects and assigning exactly the transitive static
imports of the root entry to one chunk reduces the cube to the document, the
consumer entry, and one shared JavaScript chunk. It does not reproduce the
smaller payload of automatic splitting: the esbuild replay measured 2,508,966
static gzip bytes. The mixed workspace layout previously measured 1,959,153
bytes at eight static requests. Root reachability is broader than cube use,
and retaining a synchronous public export in the core can retain more of
its implementation than a consumer build over finer modules would.

The source-map replay's estimated contributions and root-static paths are
in `/home/ubuntu/startup-weight/core/static-attribution.json`. These are
examples of implementations the cube does not ask to use:

| Implementation | Estimated static bytes | Static edge and owner |
| --- | ---: | --- |
| `GLTFLoader` | 100,420 | Assets: `browser-index.ts` re-exports `./GLTFLoader`. |
| `GLTFAnimationRuntime` | 77,412 | Assets: `browser-index.ts` re-exports `./GLTFAnimationRuntime`. |
| `GLTFRenderResources` | 58,190 | Assets: `browser-index.ts` re-exports `./GLTFRenderResources`. |
| `EXRLoader` | 42,027 | Assets: `browser-index.ts` re-exports `./EXRLoader`. |
| Prefab builders | 49,175 | Engine agent API: `index.ts` re-exports `./nodes/prefabs/index.js`. |
| `AnimationController` | 47,000 | Engine agent API: `index.ts` re-exports `./AnimationController.js`. |
| `SceneSerializer` | 38,201 | Scene: `index.ts` re-exports `./SceneSerializer.js`. |
| `GameGenreKits` | 34,337 | Engine agent API: `index.surface.ts` re-exports `./GameGenreKits.js`. |

One synchronous path to the assets barrel is the engine's
`agent-api/compiler/primitives.ts` import of
`evaluateDistancePrioritizedMipResidency` and `fetchBytes` from
`@aura3d/assets/browser`. The EXR decode call itself is already dynamic.
Narrow these runtime imports before moving the loader implementations; any
other static route to the same barrels must be accounted for too.

The engine entry also imports `../lanes/index.js` for side effects. In particular,
`lanes/prd03.ts` imports and registers `createPrd03PostSurface` from
`../agent-api/postBridge.js`; `lanes/prd07.ts` imports and registers effects
from `../agent-api/vfx/effects-api`, which imports
`../../production-runtime/effects/ProductionEffectSystem` (37,113 estimated
static bytes). These registrations are evaluated at startup, so removing the
imports would change behavior. The integration work is to separate small
registrations and synchronous surface contracts from the optional heavy
implementations, not to drop their declared side effects.

### Minimum chunk size sweep

Rollup 4.60.3 and esbuild 0.25.11 replayed the stock cube with declared side
effects intact. The 15-request replay (1,827,464 gzip bytes) had **assets and
animation** ungrouped, but still used manual groups for other root workspaces.
Both the requested completely automatic split and that mixed layout were
swept. Requests include the document and exclude runtime imports.

| `experimentalMinChunkSize` | No manual chunks: requests / static gzip bytes | Mixed replay: requests / static gzip bytes |
| ---: | --- | --- |
| 0 | 62 / 1,841,458 | 15 / 1,827,464 |
| 20,000 | 53 / 2,142,312 | 3 / 2,509,076 |
| 50,000 | 43 / 2,192,902 | Browser build failed |
| 100,000 | Browser build failed | Browser build failed |
| 200,000 | Browser build failed | Browser build failed |

Failed builds pulled a chunk containing Node built-ins (including
`node:child_process` and `node:fs/promises`) into the browser build graph.
There are no stock request or gzip measurements for those configurations.
The replay logs and successful metafiles are under
`/home/ubuntu/startup-weight/{sweep-*,mixed-*}`.

No variant met both limits. The package restores the layout from
`4d3413e62b6ea77d9a63b30c10ed88a2ec1208fb` (8 static requests and
1,959,153 gzip bytes in that exact packed build), not the heavier one-core
layout. The gzip target and browser startup acceptance remain open.

### Earlier split-point inventory

Paths below are emitted module names, relative to the old `dist/`; targets are
shown as written by the importer. Repeated identical edges are listed once.

```text
assets/AssetDecoderRegistry.js: meshoptimizer/decoder
assets/BuiltinFormatRegistry.js: ./builtin-formats/legacy.js, ./builtin-formats/mesh.js, ./builtin-formats/scientific.js, ./builtin-formats/obj.js, ./builtin-formats/fbx.js, ./builtin-formats/usd.js, ./builtin-formats/collada.js, ./builtin-formats/model3mf.js, ./builtin-formats/vox.js, ./builtin-formats/md2.js, ./builtin-formats/svg.js
assets/KTX2RawTexture.js: ./loaders/ZstdDecoder.js, ./workers/zstd.worker.js
assets/loaders/ColladaLoader.js: ../LoadContext.js
assets/loaders/ScientificFormatLoaders.js: ../GLTFLoader.js, ../LoadContext.js
engine/agent-api/NavigationCrowds.js: ../../navigation-recast/index.js
engine/agent-api/app/createAuraAppCore.js: ../../production-runtime/actor/TypedGLBActorSeams.js
engine/agent-api/app/workerAtmosphere.js: ../vfx/atmosphere-api.js, ../vfx/effects-api.js
engine/agent-api/app/workerRuntime.js: ../compiler/renderer.js, ../compiler/observations.js, ../nodes/groups.js, ./rendererOptions.js, ../../contracts/flags.js, ./actorAnimationHandle.js, ../../production-runtime/actor/extensions.js, ../compiler/color.js, ../lazy/renderingLazy.js, ./runtimeNodes.js, ../../contracts/runtimeNodes.js, ../nodes/game/instanceTransforms.js, ../assetEvents.js, ../postBridge.js, ../../lanes/prd02.js, ../../lanes/prd01/outputSurface.js, ../nodes/batched.js
engine/agent-api/characters/clone.js: ../../production-runtime/TypedGLBActor.js
engine/agent-api/compiler/bitmapAsset.js: ../PngTexturePixels.js
engine/agent-api/compiler/compileScene.js: ../../../rendering/webgpu.js, ../lazy/assetsBrowserLazy.js, ../lazy/renderingLazy.js, ../lazy/assetsImportersLazy.js, ../../../rendering/volumetrics.js, ../../production-runtime/TypedGLBActor.js, ../AssetDecoders.js
engine/agent-api/compiler/primitives.js: ../lazy/assetsBrowserLazy.js
engine/agent-api/compiler/renderer.js: ../../production-runtime/TypedGLBActor.js, ../AssetDecoders.js, ../../../rendering/volumetrics.js
engine/agent-api/compiler/textureResidency.js: ../../../assets/gltf-runtime.js
engine/agent-api/compiler/textures.js: ../PngTexturePixels.js, ../../../rendering/extension-scalar-atlas.js
engine/agent-api/engineSurface.js: ../../product-studio/index.js, ./lazy/renderingLazy.js
engine/agent-api/nodes/character.js: ../lazy/assetsBrowserLazy.js
engine/agent-api/nodes/loadNativeTexture.js: ../lazy/assetsImportersLazy.js
engine/agent-api/nodes/physics.js: ../../../physics/world.js
engine/agent-api/physics/PhysicsWorldProvider.js: ../../../physics/world.js
engine/instances-model/CrowdKit.js: ../production-runtime/TypedGLBActor.js
engine/lanes/prd06.js: ../agent-api/lazy/renderingLazy.js
engine/production-runtime/TypedGLBActor.js: ../agent-api/lazy/builtinFormatsLazy.js
engine/production-runtime/actor/TypedGLBActorAnimationSeams.js: ../../../animation/lanes/index.js
navigation-recast/index.js: recast-navigation, recast-navigation/generators
physics-rapier/rapierInit.js: @dimforge/rapier3d-compat
physics-rapier/runtime.js: @dimforge/rapier3d-compat
rendering/ForwardPass.js: ./lanes/prd01.js, ./program/ProgramCache.js, ./WebGL2Device.js
rendering/RenderBackend.js: ./WebGPUDevice.js
rendering/environment/EnvironmentCache.js: ./neutralEmbeddedLoader.js, ./softboxEmbeddedLoader.js
rendering/environment/neutralEmbeddedLoader.js: ./neutralEmbedded.js
rendering/environment/softboxEmbeddedLoader.js: ./softboxEmbedded.js
rendering/post/v2Stages.js: ./smaa/textures.js
rendering/renderer/PostprocessExecution.js: ../post/v2Entry.js
rendering/renderer/RendererFactory.js: ../webgpu/DeferredPipeline.js, ../webgpu/MeshletPipeline.js, ../webgpu/VisibilityBufferPipeline.js, ./NativeDeferredAdmission.js, ../webgpu/DeferredProbe.js
```

### Compiler import boundaries

The primitive compiler imports the fetch and texture residency leaves directly.
The existing finalize step rewrites these sibling source paths to emitted assets
files; the public assets barrel remains unchanged.
The light compiler uses the same route for the four punctual and area light
classes, without importing the scene barrel or changing class identity.

The browser packer leaves assets and animation to Rollup's automatic
splitting, and groups the remaining root-reachable modules into rendering
and core chunks. A stock esbuild 0.25.11 replay of this layout measured
5 static requests including the document and 1,829,285 gzip bytes, compared
with 8 and 1,959,116 on the same emitted sources with workspace grouping.
Static measurements do not establish the browser request count.

### Startup call-site fixes

The post surface no longer requests the v2 graph on creation. WebGL2 mounts
that need post wait for the graph before handing off to synchronous rendering;
direct opaque mounts do not request it. Registering a custom pass starts the
load as well, and its existing readiness promise waits for it.
Explicit zero-contribution neutral environments retain the analytic floor
without starting a baked neutral upgrade.

The original proposed patches are reproduced below for reference.

Keep the admitted-frame retry, the explicit custom-pass readiness path, and the
alpha-preserving renderer's readiness await. Remove only the unconditional mount
warmup for post v2:

```diff
diff --git a/packages/engine/src/agent-api/postBridge.ts b/packages/engine/src/agent-api/postBridge.ts
--- a/packages/engine/src/agent-api/postBridge.ts
+++ b/packages/engine/src/agent-api/postBridge.ts
@@ -775,9 +775,5 @@ export function createPrd03PostSurface(app: AuraApp, ctx: { readonly flags: QrFlags; readonly options: unknown }): AuraPostSurface {
   // Phase-1 behaviour (exposure product, operator, tier AA) without reaching
   // back into `createAuraApp` scope.
   recordAuthoredPostContext(ctx, app);
-  // Start the deferred v2 stage load at mount, not on the first frame, so the
-  // first frames after `app.ready()` run the real v2 chain (S1–S12 and C-13
-  // custom passes). A failed load is retried by the frame path.
-  if (ctx.flags.on("A3D_QR_POST")) postV2ModulesReady().catch(() => undefined);
   return new Prd03PostSurface(ctx.flags, app.canvas ?? undefined, app);
 }
```

Skip baked neutral acquisition for explicit zero-contribution environments, while
retaining upgrades for neutral environments that light the scene or supply a background:

```diff
diff --git a/packages/engine/src/agent-api/compiler/environment.ts b/packages/engine/src/agent-api/compiler/environment.ts
--- a/packages/engine/src/agent-api/compiler/environment.ts
+++ b/packages/engine/src/agent-api/compiler/environment.ts
@@ -958,6 +958,11 @@ export function bindPrd02EnvironmentProbe(
   // mode is echoed so the capture report can label it (toggle-delta reads it).
   const pmremMode: "cpu" | "auto" = readLightingKillSwitches().pmrem === "cpu" ? "cpu" : "auto";
   if (request === "neutral") {
+    if (resolution.kind === "explicit" && resolution.intensity === 0 &&
+        resolution.diffuseIntensity === 0 && resolution.specularIntensity === 0 &&
+        resolution.background === false) {
+      return { probe: cache.neutral(tier), pending: null, resolution, pmremMode };
+    }
     // T0-25: `cache.neutral` is now the analytic constant floor (no main-thread
     // GGX prefilter); the baked `neutral` preset upgrades it through
     // `cache.acquire` so specular detail lands without the ~33M-iter pass. A
```

Run `pnpm pack:check --r187-esbuild --candidate-plan <path> --retain-r187-cube` against exact
candidate archives. The static request count includes the document and all statically
reachable outputs; it is a lower bound, not a measurement of runtime imports. The six
additional WP04 profile entries report the static bytes and requests and list their asset
inputs. Session requests and time to first useful frame require browser evidence.

The remote cube probe counts successful responses and requires at most eight, exactly
`[212,94,27]` at the canvas center, and no optional or unexpected requests or browser errors.
Neither a successful bundle nor a red-dominant pixel alone establishes a pass.
