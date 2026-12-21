# @aura3d/react

React bindings for Aura3D. `AuraCanvas` mounts a `createAuraApp` app on a canvas inside a React tree; declarative `Scene`, `Model`, `Camera`, `Lights` and `Effect` children describe the scene, or you pass a scene built with the engine API. Hooks give components the app, a shared frame loop, node updates and Suspense-based asset preloading. The package renders on the server without a DOM and hydrates on the client.

Published on npm as `@aura3d/react` (single `.` export, ES module with declarations). Peer dependencies: `@aura3d/engine` (same minor) and `react` 18 or 19. It wraps the root `@aura3d/engine` API; everything you can build with `scene()` works here (see the [API surface map](../../docs/agents/api-surface.md)).

## What it provides

| Area | Exports |
|---|---|
| Canvas | `AuraCanvas` (props: `scene`, `children`, `onReady`, `onError`, `onAppChange`, `handleRef`, `canvasRef`, `diagnostics`, `pixelRatio`, `autoStart`, `resize`, `routeState`, `allowUrlFlags`, `tabIndex`, `className`, `style`, `onPointerDown`/`Move`/`Up`, `onHover`), `AuraCanvasWithRef` (`forwardRef` form), `AuraCanvasHandle`, `AuraCanvasReadinessError` |
| Declarative scene | `Scene` (`background`, `camera`, `timeline`, `diagnostics`), `Model` (`asset` plus `model()` options, `suspendOnLoad`, `fallback`, `loader`, `securityContext`), `Camera` (`mode`: orbit, dolly, follow, perspective), `Lights` (studio preset, ambient, directional, point), `Effect` (`type`: fog, bloom, rain) |
| Hooks | `useAuraApp`, `useAuraFrame(callback, priority?)`, `useAuraNodeUpdate(id, patch)`, `useAuraAsset(resource)` |
| Asset preloading | `createAuraAssetResource`, `resourceForDescriptors`, `AuraAssetPreloadError`, `AuraAssetDescriptor`, `AuraAssetResource` |
| Scene helpers | `buildSceneFromChildren`, `productViewerScene(asset, material?)`, `cameraControlsRecipe`, `environmentPresetRecipe`, `transformGizmoRecipe`, `eventInteractionNodes(target)` |
| Low-level | `AuraAppContext`, `createFrameScheduler`, `createAuraCanvasHandle`, `applyAuraNodePatch`, `applySceneChange`, `sceneMountKey`, `sceneChildrenKey` |
| Migration aid | `R3F_TO_AURA_MIGRATION_TABLE`, `R3F_MIGRATION_NOT_PARITY` (a mapping of covered React Three Fiber concepts, not a parity claim) |

## Declarative example

```tsx
import { AuraCanvas, Camera, Effect, Lights, Model, Scene, useAuraFrame } from "@aura3d/react";
import { assets } from "./aura-assets";

function Spinner() {
  useAuraFrame(({ time }) => {
    void time; // per-frame work; no React render
  });
  return null;
}

export function RobotViewer() {
  return (
    <AuraCanvas style={{ width: "100%", height: 480 }} onError={(error) => console.error(error)}>
      <Scene background="#0b0f14">
        <Model asset={assets.robot} targetHeight={1.8} />
        <Lights preset="studio" />
        <Camera mode="orbit" distance={4} />
        <Effect type="bloom" intensity={0.6} />
      </Scene>
      <Spinner />
    </AuraCanvas>
  );
}
```

`assets` is the generated `src/aura-assets.ts` (`aura3d assets add`); `Model` only accepts typed `AuraAssetRef<"model">` values, never raw URLs. `Model`, `Camera`, `Lights` and `Effect` may be siblings of `Scene`, nested in it or grouped in fragments; the first `Scene` supplies scene options. The adapter reads these elements directly, so components that *return* scene elements are not inspected (they can still use hooks or render UI).

## Engine-built scene with an imperative handle

For anything the declarative children cannot express (primitives, materials, interactions, game nodes), pass a builder as `scene` and drive nodes through the handle. Live updates through the handle never re-render React and never call `setScene`.

```tsx
import { useRef } from "react";
import { lights, primitives, scene } from "@aura3d/engine";
import { AuraCanvas, type AuraCanvasHandle } from "@aura3d/react";

const builtScene = scene()
  .add(lights.ambient({ intensity: 1 }))
  .add(primitives.box({}).runtime({ id: "cube" }));

export function CubePreview() {
  const handle = useRef<AuraCanvasHandle | null>(null);
  const angle = useRef(0);
  function turn() {
    if (!handle.current) return;
    angle.current += Math.PI / 4;
    handle.current.update("cube", { rotation: [0, angle.current, 0] });
  }
  return <>
    <AuraCanvas scene={builtScene} handleRef={handle} />
    <button type="button" onClick={turn}>Rotate cube</button>
  </>;
}
```

The handle (`app`, `canvas`, `nodes`, `update(id, patch)`, `writeInstances(id, matrices, count, rgba?)`, `onFrame`, `input`, `pause`, `resume`, `screenshot`, `disposed`) is published once the renderer is ready, stays the same object across scene changes, and is cleared to `null` on unmount. A patch can set `position`, `rotation`, `scale`, `visible`, `material`, `text`, `morphTargets` and `instances`. From a child component, `useAuraNodeUpdate(id, patch)` applies a memoised patch whenever it changes. Keep bulk or per-frame data out of declarative props: they are serialised every render, any change calls `setScene`, and development builds warn when one holds more than 4096 elements.

## Lifetime and readiness

- `AuraCanvas` creates the app in an effect. `onReady(app)` fires once per created app after the **renderer** readiness outcome succeeds; that is not "first frame drawn" or "all models loaded". `useAuraApp()` returns `undefined` until then and while a changed scene's renderer is mounting.
- Scene changes are applied to the live app with `setScene`. Changing `diagnostics`, `pixelRatio`, `autoStart` or `resize` recreates the app. Callback props always come from the latest committed render.
- Failures (renderer creation, readiness, scene update) go to `onError`; without it they are thrown during render for an error boundary. `AuraCanvasReadinessError` carries `state` (`failed`, `cancelled`, `disposed`, `superseded`) and `code`. To retry, remount with a new React `key`. A normal unmount is silent.
- Cleanup disposes the app and removes its pointer listeners, including between React StrictMode's development double mount. When React reuses a canvas element, the next app waits for the previous app's asynchronous teardown; other canvases mount independently.
- Canvas pointer props are DOM events, not picking. Pair them with `eventInteractionNodes(target)` (or `interactions.*` nodes) for node picking.
- `useAuraFrame` subscribers share one frame subscription per app, ordered by `priority`.

## Embedding in a host page

`AuraCanvas` never owns routing, global state or the page:

- `routeState` is off: `document.body.dataset.aura3d*`, `window.__AURA3D_ROUTE_READY__` and `globalThis.__AURA3D_LIVE_APPS__` are not written unless you pass `routeState`.
- `allowUrlFlags` is off: `?a3d-qr=` quality flags in the host URL are ignored.
- The canvas has `tabIndex={-1}`; `handle.input({ actions })` listens on the canvas, not `window`, so keys typed elsewhere never reach Aura input.
- Pointer listeners live on the canvas and are removed on dispose; each canvas is an independent app, resized through a `ResizeObserver` on its parent.

## Server rendering and hydration

The module imports and `AuraCanvas` renders on the server without a DOM or renderer; apps are created only on the client. During server rendering and the first hydration render a `Model` with `suspendOnLoad` renders its `fallback` without starting a preload; the preload starts after hydration. Server markup is not evidence of a rendered 3D frame.

## Asset preloading with Suspense

`<Model suspendOnLoad={descriptors} fallback={...} />` suspends until the descriptors preload. Descriptors are `{ id, url, hash? | sha256? }` (SHA-256 as 64 hex digits, optionally prefixed `sha256-`) and are copied at creation.

- The default loader fetches with `credentials: "omit"`, verifies any digest with Web Crypto and only warms the HTTP cache. The engine loads the model independently; a preload failure does not block the engine's request, and the preload does not prove the engine used the same bytes.
- `createAuraAssetResource(descriptors, loader?)` makes an independent resource; `resourceForDescriptors(descriptors, loader?, securityContext?)` shares one per equal descriptors, loader function and security-context identity (a custom loader requires an explicit `securityContext`). Replace the context, loader or resource whenever credentials, headers or tenant change; never put secrets in the context object.
- `resource.read()` suspends, returns evidence (`ok`, loaded ids, per-id failures) or throws `AuraAssetPreloadError`; `retry()`, `preload({ signal })`, `retain()` and `dispose()` manage ownership. A custom loader receives an `AbortSignal` and owns its own request policy and digest checks.
- The shared cache keeps at most 128 entries (least recently used); eviction cancels only unowned pending work.
- `useAuraAsset(resource)` reads a resource and retains it until the component unmounts.

## Related

- [API surface map](../../docs/agents/api-surface.md), [engine lifecycle](../../docs/concepts/engine-lifecycle.md).

Tests: `tests/unit/react/`, `tests/browser/native-react-lifecycle.spec.ts`.
