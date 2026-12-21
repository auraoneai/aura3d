# @aura3d/debug

Developer diagnostics for Aura3D: an opt-in runtime safety net (black-frame self-heal, frame error boundary, quality URL switches, diagnostics panel), CPU and GPU profiling with Chrome trace export, draw-call, render-state, shader, material and shader-graph inspection, frame inspection, physics, animation and ECS snapshot adapters, resource leak tracking, debug overlays and debug helper geometry.

Published on npm as `@aura3d/debug` (depends on `@aura3d/animation`, `@aura3d/physics`, `@aura3d/rendering`) with two entry points:

| Import | What it is |
|---|---|
| `@aura3d/debug` | Everything below. |
| `@aura3d/debug/helpers` | Only the renderer-independent helper geometry builders (`buildAxesHelper`, `buildGridHelper`, ...), for a smaller import. |

The published `@aura3d/engine` package has no debug subpath. Where to look first:

- **`app.diagnostics()`** on a `createAuraApp` app: backend, fps, draw calls, render size, render path, warnings, errors, assets, post, lighting, materials, visual defaults and more. `createAuraApp(target, { diagnostics: { overlay: true } })` shows an on-page overlay.
- **`@aura3d/engine/devtools`**: app-level evidence and dev panels (`createAuraDiagnosticsOverlay`, `createAuraPerformancePanelSnapshot`, `createAuraTuneOverlay`, `createAuraRouteHealth`, `collectAuraSceneEvidence`, look diagnosis). See [profiling and diagnostics](../../docs/debug/profiling-and-diagnostics.md).
- **Root `helpers.*`** (`helpers.axes`, `helpers.grid`, `helpers.skeleton`, `helpers.cameraFrustum`, ...) draw debug helpers inside a `scene()`.
- **This package** for safety nets in shipped games, profiling, and inspecting the low-level renderer.

## What it provides

| Area | Exports |
|---|---|
| Safety net | `installSafetyNet` (`switches`, `sample(framesDrawn)`, `report`, `dispose`), `resolveQualitySwitches`, `installBlackFrameGuard`, `createBlackFrameWatch`, `isBlackFrame`, `installFrameTap`, `createFrameErrorBoundary`, heal ladder helpers (`DEFAULT_HEAL_LADDER`, `healStage`, `healParams`, `healRungName`, `QR_HEAL_LADDER`, `qrHealStage`, `qrHealUrl`, ...) |
| Device panel | `installDiagnosticsPanel`, `probeGpu`, `formatGpuProbe`, `formatEngineSection` |
| Profiling | `Profiler` (`begin`/`end` markers, `snapshot`), `GPUProfiler` (WebGL timer queries and WebGPU timestamp queries), `ChromeTraceExporter` (`create`, `toJson`) |
| Render inspection | `DrawCallTracker`, `RenderStateInspector`, `RenderStateLeakError`, `FrameInspector` (passes and GPU intervals of a submitted frame), `ShaderDiagnostics`, `MaterialDiagnostics`, `ShaderGraphInspector` |
| Subsystem snapshots | `PhysicsDebugAdapter` (including live Rapier debug geometry), `AnimationInspector`, `ECSInspector` |
| Resources and reports | `ResourceTracker`, `ResourceLeakError`, `ReportExporter` |
| Overlays | `DebugOverlay`, `DebugLineCanvasRenderer` |
| Helper geometry | `buildAxesHelper`, `buildGridHelper`, `buildBoundsHelper`, `buildCameraFrustumHelper`, `buildDirectionalLightHelper`, `buildSkeletonHelper`, `buildAnimationPathHelper`, `buildAudioOrientationHelper`, `buildProbeHelper`, `buildProbeGridHelper`, `buildOctreeHelper`, `buildColliderHelper`, `buildAreaLightHelper`, `buildTextureHelper`, `buildVertexNormalHelper`, `buildTangentHelper`, `DynamicSceneHelper` |

## Example

```ts
import { ChromeTraceExporter, Profiler, ResourceTracker, installSafetyNet } from "@aura3d/debug";
import { createAuraApp, lights, primitives, scene } from "@aura3d/engine";

const canvas = document.querySelector("canvas")!;
const app = createAuraApp(canvas, { scene: scene().add(primitives.box({})).add(lights.studio()) });

const net = installSafetyNet({ safety: true, canvas, app });
console.log(net.switches.quality);

const profiler = new Profiler();
profiler.begin("update");
app.step(1 / 60);
profiler.end("update");
const trace = ChromeTraceExporter.create(profiler.snapshot(), undefined, { profileName: "one frame" });
console.log(ChromeTraceExporter.toJson(trace).length);

const resources = new ResourceTracker();
resources.track("tex-1", "texture");
resources.dispose("tex-1");
resources.assertNoLeaks();
```

The safety net never runs unless `safety` is `true` or a settings object; with `false` the handle is inert but URL switches (`?post=0`, `?shadow=0`, `?quality=low`, `?heal=0`, `?diag=1`, ...) are still parsed. Details: [safety net](../../docs/api/safety-net.md).

## Related

- [Profiling and diagnostics](../../docs/debug/profiling-and-diagnostics.md), [shader diagnostics](../../docs/api/shader-diagnostics.md).
- [`@aura3d/ecs`](../ecs/README.md) (inspected by `ECSInspector`).

Tests: `tests/unit/debug/`, `tests/browser/debug-browser.spec.ts`.
