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
Browser subpaths share one copy of the engine's static module closure, including the
renderer and scene modules. Imports with explicit physics conditions (eager, on-demand,
or no top-level await) and non-browser imports still use the original per-module
layout. Declarations and subpath names are unchanged.

In the earlier 81-JS-output candidate (not the frozen 93-request archive), the cube's
static closure contained its entry and 80 shared chunks, not 80 eagerly invoked
dynamic imports. A workspace replay against that emitted layout reproduced the 81
static outputs and found 92 literal dynamic edges to 68 distinct targets (including
external peers). Some of the targets are also statically reachable: the split build
has to share their dependencies, even when the cube never takes the dynamic edge.
The prebundle coalesces this shared plumbing into the core chunk; actual dynamic-only
targets still resolve to lazy chunks. The packed graph inventory is
`dist/browser/graph.json`.

The packed-consumer worker URL check examines JavaScript expressions, not
documentation examples copied into the browser bundle. It still rejects
TypeScript targets and missing relative worker files.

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

### Integration patches (not applied by this stream)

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
