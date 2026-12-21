# App API (`createAuraApp`)

`createAuraApp(target, options)` mounts a scene on a canvas element or CSS selector and returns the app handle. The app owns the renderer, resize, the frame loop, input, physics, and disposal. Every route, template and game in this repo starts here (games through `createGameApp`, or `createGame` from `@aura3d/engine/game`, which mounts an app for you). Parameter and option types: [api-signatures.md](../agents/api-signatures.md#createauraapp). Lifecycle order: [engine-lifecycle.md](../concepts/engine-lifecycle.md).

```ts
import { camera, createAuraApp, lights, material, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

const app = createAuraApp("#app", {
  diagnostics: true,
  scene: scene()
    .add(model(assets.robot, { material: material.pbr({ roughness: 0.4 }) }).runtime({ id: "robot" }))
    .add(lights.studio())
    .camera(camera.orbit({ distance: 4 }))
});

const off = app.onFrame(({ time }) => {
  app.nodes.require("robot").setRotation(0, time * 0.5, 0);
});
void app.ready().then(() => console.log(app.diagnostics().renderer?.qualityProfile.id));
```

## Options

The required key is `scene` (a `scene()` builder or a snapshot). The common optional keys:

| Option | What it does |
|---|---|
| `renderer` | Backend and quality: `backend: "auto" \| "webgl2" \| "webgpu"`, `mode`, `qualityProfile`, `renderScale`, `runtimeQualityPolicy` (`"p95"`, `"p95-120"`, `"legacy"`, `"off"`), `targetFrameRate`, `bloomFusion`, `shaderFailures`, and more ([quality-governor.md](quality-governor.md)) |
| `quality` | `"auto"`, `"production"`, `"safe-basic"` or `"cinematic"` |
| `effects` | `false` turns off the default post stages; an object opts out per stage (`{ ambientOcclusion: false }`, `{ screenSpaceReflections: false }`, `{ contactHardeningShadows: false }`, `{ bloom: false }`, `{ grade: false }`) |
| `pixelRatio`, `resize`, `autoStart`, `preserveDrawingBuffer` | Canvas sizing and start behaviour |
| `frameMode` | `"sync"` (default) or `"async"`; async apps use `stepAsync` and `screenshotAsync` |
| `loop` | Frame loop options (fixed step, max substeps) |
| `physics` | Collision layers and physics world settings for `app.physics` |
| `camera`, `lighting`, `output`, `animation`, `assets`, `formatRegistry` | Defaults for the matching app extensions |
| `loading`, `onAssetProgress`, `onAssetError` | Loading manager callbacks ([parity-loading.md](parity-loading.md)) |
| `diagnostics` | `true` or options (`{ overlay: true }`) |
| `strict` | Turn mount failures and invalid options into thrown errors instead of diagnostics |
| `accessibility` | `reducedMotion`, `reducedFlash`, `highContrast` |
| `worker` | Render in a worker; see `@aura3d/engine/worker` ([worker-renderer.md](worker-renderer.md)) |
| `xr` | WebXR backend selection |

## The app handle

| Group | Members |
|---|---|
| Readiness | `ready()` resolves when the mount finished (also on failure, which is reported in `diagnostics().errors`); `readiness({ stage })` returns the explicit outcome; `readyStrict()` rejects on failure, cancellation or disposal. `stage: "first-frame"` settles only after a frame with no draws waiting on shader compilation. |
| Frame loop | `onFrame(cb)` returns an unsubscribe; `offFrame(cb)`; `pause()`, `resume()`; `step(dt)` renders one frame; `advance(dt)` runs callbacks and physics without rendering; `stepAsync(dt)` for async frames; `onRender(cb)` |
| Scene | `nodes` (runtime node registry: `get`, `require`, `has`, `ids`, `all`), `scene` (current snapshot), `setScene(builder)` for route-level swaps, `exportScene()` |
| Extensions | `camera` (live camera controller, [camera-rig.md](camera-rig.md)), `physics` (bodies registered by node name: `app.physics.bodies.require("crate")`), `input(options)`, `atmosphere`, `effects`, `post`, `lighting`, `output`, `quality`, `time`, `feel`, `world`, `loading`, `xr`, `compute` (WebGPU only) |
| Rendering controls | `setPerformanceQuality`, `setQualityTier`, `setPixelRatio`, `setClearColor`, `setOutput`, `addPostPass`, `setPassUniform`, `cutCamera`, `precompile` |
| Output and evidence | `diagnostics()`, `evidence()`, `screenshot()`, `screenshotAsync()`, `capture({ type })`, `inspectFrame`, `lookSignature()` |
| Failures | `onDeviceLost`, `onDeviceRestored`, `deviceLost()`, `onRendererError`, `onShaderError`, `onRenderTermination`, `renderTermination()` |
| Teardown | `dispose()` releases listeners, frame callbacks, inputs and GPU resources; `disposeAsync()` also waits for pending submissions |

Members marked optional in the type (`camera?`, `screenshotAsync?`, ...) are present once their provider registered; use optional chaining (`app.camera?.setPose(...)`).

Runtime nodes: give a node an id with `.runtime({ id })` (or `.runtime(game.runtimeNode("id"))`) and read it back with `app.nodes.require(id)`. Handles expose `setPosition`, `setRotation`, `setScale`, `setTransform`, `translate`, `setVisible` and node-specific methods; `model(...)` handles add `part(name)`, material overrides and animation.

## Renderer selection

```ts
import { createAuraApp, lights, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

const app = createAuraApp("#app", {
  renderer: { backend: "auto", qualityProfile: "production" },
  scene: scene().add(model(assets.robot)).add(lights.studio())
});
console.log(app.diagnostics().renderer?.warnings);
```

Quality profiles (`renderer.qualityProfile`): `safe-basic` (conservative features; an explicit `mode: "safe-basic"` selects the compatibility WebGL2 renderer), `production` (the default for renderable scenes), `cinematic` (high-DPI and post), and `experimental-webgpu` (diagnostics-only unless adapter, render and screenshot evidence all pass). `renderer.qualityProfiles()` and `renderer.qualityProfile(id)` on the root `renderer` namespace return the same metadata without mounting.

Selecting a profile is not proof of a feature. A canvas without WebGL2 errors instead of painting a fake frame. Docs and examples must name the path they prove (root `createAuraApp`, `@aura3d/rendering` internals, CLI pipeline, template scaffold, prototype, roadmap); see [claims-and-boundaries.md](../agents/claims-and-boundaries.md).

`app.diagnostics().renderPath` reports `{ path: "direct" | "hdr-msaa", quality, reason, bloomFusion }`. `?aura3d-render=auto|production|safe-basic|cinematic` overrides `quality` for one page load. `renderer.bloomFusion` is `"separable"` (default) or `"fused-2d"` (`?aura3d-bloom-fusion=` overrides it); fusion runs only under `auto` or `cinematic` on the HDR path with `effects.bloom`. On the PBR viewer bench at 640x360 on software WebGL2, `fused-2d` drew fewer calls but ran slower (`evidence/vs-threejs/bloom-fusion-cost.json`), so it stays opt-in. An invalid option in code throws `QUALITY_OPTION_INVALID`; an invalid URL value warns once with `QUALITY_URL_IGNORED`.

## Asset boundary

Scene code imports generated typed assets and loads them with `model(assets.x)`. Do not use string model ids, invented GLB URLs, `GLTFLoader`, `three` or renderer internals in public examples. Generated diagnostics snapshots are for tests and bug reports, not an alternate authoring language. For GLBs a game ships itself, see [model-loader.md](model-loader.md).

## Related

- `defineStage` and `defineModelViewer` (root): host-clocked mounts for multi-canvas pages, where the host calls `frame(dt)` itself.
- [root-exports.md](root-exports.md), [api-surface.md](../agents/api-surface.md), [stability-policy.md](stability-policy.md).
