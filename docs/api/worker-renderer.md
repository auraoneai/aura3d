# Worker renderer

`createAuraApp({ worker })` and `createGame({ worker })` draw the scene in a dedicated render worker. The game keeps
running on the page: logic, input, physics, picking, DOM labels, HUD and audio. Worker rendering is opt-in.

```ts
import { createAuraApp, primitives, scene } from "@aura3d/engine";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";

const app = createAuraApp("#app", {
  scene: scene().add(primitives.box({ name: "crate" }).runtime({ id: "crate" })),
  worker: { createWorker: createWorkerRendererWorker, fallback: "main-thread" }
});
app.onFrame((frame) => app.nodes.require("crate").setRotation(0, frame.time, 0));
await app.ready();
console.log(app.execution); // { requested: "worker", active: "worker" }, or "main-thread" with a fallbackReason
```

With `fallback: "main-thread"` an app that cannot use a worker runs on the page and says why in
`app.execution.fallbackReason`. Without it, creating the app throws an `AuraWorkerError`.

## When it helps

The worker takes scene compilation and draw submission off the page, so the page has time for heavy game logic or a busy
UI. It does not make drawing faster. In ten showcase games on an Apple silicon Mac (1280x720 page in a visible window,
medians of five alternating rounds, twenty for Cross Hop, counting frames that reached the screen) five games showed more
frames than on the page (1.04 to 1.19 times) and five showed 0.965 to 0.99 times as many. The slowest input responses (95th
percentile) were 3 to 5 ms faster in two games, 2 ms slower in two and about the same in the rest. A game loses frames when
drawing takes the worker's whole time, or when the GPU is the limit and the page has blurred panels (`backdrop-filter`) over
the canvas: the page then repaints more often than the canvas changes, and the GPU blurs the picture behind them each time.
Measure your own scene with and without the option.

A game that calls `app.step()` itself, as `createGameApp` does, does not wait for the worker: its steps add up until the
worker's next frame. `await app.stepAsync()` still draws exactly one frame and resolves when it is done.

## What runs where

The worker mounts the same app as the page would, from the same scene and options, so visual defaults, post-processing,
the quality governor and backend selection are the same. Changes you make on the page are sent once per frame.

| Runs on the page | Sent to the worker |
| --- | --- |
| `onFrame` callbacks, `step`, `advance`, `pause`, `resume` | `app.nodes`: transforms, visibility, materials, text, instances, `add`, `remove` |
| `app.physics` and bodies declared on nodes, also ones added with `app.nodes.add` | The poses the bodies give their nodes |
| `app.camera`, `app.time`, `app.feel`, `app.world` | The camera of each frame |
| `app.pick(x, y)`, `node.getWorldPosition()` | `app.setScene()`, replaced without a new canvas |
| DOM labels and the diagnostics overlay | `app.post`, `addPostPass`, `app.output`, `app.atmosphere`, `app.effects`, `app.lighting`, `app.quality` |
| Height and moisture functions, sampled into a grid for the worker | Uniforms of `material.custom` and effect materials, when their value changes |
| `cloneSkinned()` handles | Model `materials` and `animation` calls, live canvas textures, interactive grass and trail calls |

`app.precompile()`, `app.capture()` and `app.screenshotAsync()` run in the worker and resolve on the page.
`app.diagnostics()` reports the worker's backend, draw calls, warnings and errors, and `fps` counts frames the worker
presented.

## Values read from the worker

`handle.materials` and `handle.animation` send their calls to the worker. What you read back is the state the worker last
reported, so it is one or two frames old: `inspectMaterials()` is empty and `socket(name).valid` is `false` until the
first report. Promise-returning methods such as `selectMaterialVariant()` resolve with the worker's result.
A particle burst's handle counts as alive until you stop it.

## Not supported

These throw an `AuraWorkerError` with code `worker-unsupported`; the options fall back with `fallback: "main-thread"`:

- `formatRegistry` (it holds functions) and `xr` (the session belongs to the page);
- `frameMode: "sync"` and renderer modes other than `production`;
- `app.compute` and `app.lighting.attachIndirect` / `attachLightmap`, which need GPU objects the page owns;
- `app.screenshot()`; use `await app.screenshotAsync()`.

`app.exportScene()` rejects. A render source attached with `attachRootRenderSource` draws nothing in the worker unless `cloneSkinned()` made it;
`app.diagnostics().warnings` names each one with `WORKER_RENDER_SOURCE_UNSUPPORTED`.

## Bundling

`createWorkerRendererWorker()` uses `new Worker(new URL(...), { type: "module" })`, which Vite, webpack and Rollup
bundle as a separate file. The page downloads it only when a worker app starts. Vite needs `worker: { format: "es" }`
in its config, because the worker loads parts of the engine on demand.

## `createWorkerRenderer`

The lower-level `createWorkerRenderer` from `@aura3d/engine/worker` drives a worker without an app on the page: you send
scenes, frames and input yourself. A worker entry of your own that calls `installWorkerRenderer` draws ordinary nodes only:
interactive grass, ground trails, paint surfaces, tire trails, living trees, tornadoes, occluded rain and `cloneSkinned`
actors need the packaged worker from `createWorkerRendererWorker()`, and report `worker-unsupported` without it.

## Texture snapshots

Texture snapshots were captured on a real Apple GPU on WebGL2 and WebGPU
(`examples/formats-verify/`, worker cases).

`createWorkerRenderer` is exposed by `@aura3d/engine/worker`. Its initial
scene and later `setScene` calls can include eligible live, CPU-backed 2D
`rgba8`, `rgba16f`, `rgba32f`, and `r32f` texture handles. The host copies
their supplied pixels and mip levels synchronously into the scene request;
the worker recreates and owns its own handles. Allocated mip counts and sparse
mip overrides are retained. Shared references to the same handle within a
snapshot stay shared, and supported color-space, sampler, and UV settings are
preserved. Worker-local handle IDs may differ from host IDs and can change
when a new scene snapshot is submitted.

Changing the host texture does not update an existing worker snapshot. Call
`setScene` again to send the new pixels. Do not include those texture backing
buffers in `sceneTransfer`; the renderer owns the snapshot copy. A failed
replacement or recovery retains the previous scene when it can be restored,
and the worker releases its handles after renderer teardown.

One scene can contain at most 128 unique texture handles and 16 MiB of texture
pixels. In-flight snapshots are limited to 32 MiB per worker, and the request
queue is limited to 128 operations. A cancelled request keeps its reservation
and queue slot until the worker settles the original operation or terminates;
budget or queue exhaustion rejects before another snapshot is copied.

Canvas and video sources, GPU-owned handles, compressed or depth textures,
cube, array or 3D textures, storage textures, render attachments, shared
buffers, and distinct handles sharing one mutable backing are not accepted by
this snapshot path. Depending on the resource, use a typed texture asset or
create it inside the worker; the chosen resource path has its own format and
backend limits.
