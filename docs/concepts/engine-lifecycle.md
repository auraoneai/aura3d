# Engine lifecycle

How a `createAuraApp` app is created, becomes ready, runs frames, reports health and is torn down. Everything here is on the root `@aura3d/engine` package; the `AuraApp` type is in `packages/engine/src/agent-api/nodes/types/runtime.ts`.

## Create

```ts
import { createAuraApp, camera, lights, primitives, scene } from "@aura3d/engine";

const app = createAuraApp("#app", {
  diagnostics: { overlay: true },
  scene: scene({ background: "#0b0f14" })
    .add(primitives.box({ size: [1, 1, 1] }).runtime({ id: "crate" }))
    .add(lights.studio())
    .camera(camera.orbit({ distance: 4 }))
});

const offFrame = app.onFrame(({ time }) => {
  app.nodes.require("crate").setRotation(0, time, 0);
});

async function report(): Promise<void> {
  const outcome = await app.readiness({ stage: "first-frame" });
  if (outcome.state !== "ready") {
    console.error(outcome.state, app.diagnostics().errors);
    return;
  }
  const d = app.diagnostics();
  console.log(outcome.backend, d.fps, d.drawCalls, d.renderPath);
}
void report();

// Route teardown:
export async function teardown(): Promise<void> {
  offFrame();
  await app.disposeAsync();
}
```

`createAuraApp(target, options)` takes a canvas, a selector or a container element and returns immediately. It owns canvas setup, resizing, renderer selection (WebGPU or WebGL2), the frame loop, diagnostics, screenshots, input created through `app.input(...)`, and cleanup. Create one app per canvas and keep the handle for the route's lifetime; never create apps inside a frame callback, input handler or game loop. `createGameApp` and `createGame` (from `@aura3d/engine/game`) wrap the same app for games.

Commonly used options: `scene` (required), `autoStart` (default on), `resize`, `pixelRatio`, `quality`, `renderer`, `effects` (opt out of default visual effects), `lighting`, `output`, `camera`, `loop` (`fixedDt`, `maxSubSteps`, `maxFrameDt`, `overload`, `interpolation`), `physics`, `assets`, `loading`, `animation`, `diagnostics`, `routeState`, `strict`, `frameMode` (`"sync"` or `"async"`), `worker`, `xr`. See [app API](../api/app-api.md) for each.

## Become ready

The renderer mounts asynchronously. Three ways to wait, from loosest to strictest:

| Call | Resolves when | On failure |
|---|---|---|
| `await app.ready()` | the mount settled | still resolves; read `app.diagnostics().errors` |
| `await app.readiness({ stage })` | `stage: "renderer"` (default) or `"first-frame"` reached | resolves with `{ state: "failed", code, message }`, `"cancelled"`, `"disposed"` or `"superseded"` |
| `await app.readyStrict({ stage })` | the stage is ready | rejects |

`"first-frame"` waits for a complete frame with no draws pending on shader compilation; the page-level `data-aura3d-ready` marker uses the same rule. Never `await app.ready()` at module top level: in a production Vite build that can deadlock the entry chunk and leave the page black (`aura3d validate` reports `LINT_TOP_LEVEL_AWAIT_READY`). Await it inside a function, as above.

Later failures are observable too: `app.onDeviceLost` / `app.onDeviceRestored` / `app.deviceLost()`, `app.onRenderTermination` with `app.renderTermination()`, and `app.onShaderError`.

## Run frames

- **Automatic loop** (default): the app renders on `requestAnimationFrame`. `app.onFrame(cb)` runs before each render with `{ dt, fixedDt, time, frame, alpha, paused, source, substep, substeps }` and returns an unsubscribe function (`app.offFrame(cb)` also works). `app.pause()` / `app.resume()` stop and restart it.
- **Manual stepping** for tests, replays and captures: create with `autoStart: false`, wait for `app.ready()`, then `app.step(dt)` runs callbacks, physics and one rendered frame. `app.advance(dt)` runs the same simulation without presenting; `app.step(0)` presents the current state. With `frameMode: "async"` use `await app.stepAsync(dt)` and `await app.screenshotAsync()`.
- **Live changes**: mutate nodes tagged `.runtime({ id })` through `app.nodes.require(id)` (`setPosition`, `setRotation`, `setScale`, `setVisible`, material and text setters); add or remove nodes with `app.nodes.add` / `app.nodes.remove`; swap the whole scene with `app.setScene(builder)`.

```ts
import { createAuraApp, lights, primitives, scene } from "@aura3d/engine";

const canvas = document.querySelector("canvas")!;
const app = createAuraApp(canvas, {
  autoStart: false,
  scene: scene().add(primitives.box({}).runtime({ id: "crate" })).add(lights.studio())
});

async function capture(): Promise<string> {
  await app.ready();                       // renderer mounted; step() now draws
  for (let i = 0; i < 30; i += 1) app.advance(1 / 60); // simulate without presenting
  app.step(0);                             // present the current state
  const shot = app.screenshot();
  app.dispose();
  return shot.dataUrl;
}
void capture();
```

`createFrameLoop` and `createFixedStepLoop` (root exports) are standalone loops for code that needs fixed-step timing outside an app; [`@aura3d/core`](../../packages/core/README.md) has a lower-level engine with a phased scheduler.

## Observe

- `app.diagnostics()` returns a snapshot: `backend`, `fps` (average over frames presented in the last second), `drawCalls`, `renderSize`, `renderPath`, `visualDefaults`, `assets`, `warnings`, `errors`, and sections for post, lighting, materials, animation, camera, world and more.
  Reading only `backend`, `fps`, `drawCalls`, `renderSize` and `errors` costs about 0.1 ms, so a HUD can poll them every frame. The other sections are computed when first read (about 3 ms for all of them in a large game) and describe the moment of the call.
- `app.screenshot()` re-renders and returns a PNG data URL; `app.evidence()` collects runtime evidence for QA.
- `diagnostics: { overlay: true }` shows an on-page overlay. Dev panels and route-health helpers are in `@aura3d/engine/devtools`; see [profiling and diagnostics](../debug/profiling-and-diagnostics.md).

## Tear down

`app.dispose()` stops the loop, releases renderer resources, input and listeners, and is safe to call twice. `await app.disposeAsync()` also waits for pending submissions and native texture deletion; prefer it when a new app will reuse the same canvas. Unsubscribe your own frame callbacks and timers first. With `routeState` on (the default), the page globals that route-health tooling reads are removed when the last publishing app is disposed.

## Boundary

The lifecycle boundary is the root `@aura3d/engine` package: `createAuraApp` owns the canvas, renderer selection, loop, input and teardown. `@aura3d/engine/game` (`createGameApp`, `createGame`) and `@aura3d/react` wrap that same app rather than adding a second lifecycle. [`@aura3d/core`](../../packages/core/README.md) is a separate, lower-level engine for code that does not use `createAuraApp`; do not mix its scheduler with an app's own loop on the same canvas.

## Current Limits

- One app per canvas. Creating a second app on a target that already has one is not a supported way to swap scenes; use `app.setScene(builder)` or dispose the first app (`await app.disposeAsync()`) before creating the next.
- `app.ready()` resolving does not mean the mount succeeded; check `app.readiness(...)` or `app.readyStrict(...)` when a failure must stop the route.
- Teardown releases what the app created. Frame callbacks, timers and third-party listeners you registered yourself must be removed by you.
- Backend selection (WebGPU or WebGL2) depends on the browser and device. A claim about startup, disposal or backend behaviour needs evidence from the environment it is made for (see [claims and boundaries](../agents/claims-and-boundaries.md)).

## Related

- [Scene graph versus ECS](scene-vs-ecs.md)
- [API surface map](../agents/api-surface.md)
- [`@aura3d/react`](../../packages/react/README.md): the same lifecycle inside a React component.
