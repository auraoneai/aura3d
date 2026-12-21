# Profiling and diagnostics

Where to look when a scene is slow, black, wrong-looking or leaking, and which surface to use for each question. The published `@aura3d/engine` package has no debug subpath; diagnostics live in three places:

| Surface | Import | Use it for |
|---|---|---|
| App diagnostics | `app.diagnostics()` on a `createAuraApp` app | Live health of one app: backend, fps, draw calls, render path, warnings, errors, assets, post, lighting, materials, visual defaults. |
| Dev panels and evidence | `@aura3d/engine/devtools` | On-page overlays, a tuning panel, route health, screenshots, scene and asset evidence, look diagnosis. Dev-only; never imported by the root. |
| Debug package | `@aura3d/debug` ([README](../../packages/debug/README.md)) | Opt-in safety net for shipped games, CPU/GPU profiling and Chrome traces, render-state, shader, material and frame inspection, leak tracking, helper geometry. |

## App diagnostics

```ts
import { createAuraApp, lights, primitives, scene } from "@aura3d/engine";
import { assertAuraRouteReady, createAuraDiagnosticsOverlay, createAuraPerformancePanelSnapshot, createAuraRouteHealth } from "@aura3d/engine/devtools";

const app = createAuraApp("#app", { scene: scene().add(primitives.box({})).add(lights.studio()) });
const overlay = createAuraDiagnosticsOverlay(app);

async function check(): Promise<void> {
  await app.readiness({ stage: "first-frame" });
  const d = app.diagnostics();
  console.log(d.backend, d.fps, d.drawCalls, d.renderPath, d.warnings, d.errors);
  console.log(createAuraPerformancePanelSnapshot(d));
  assertAuraRouteReady(createAuraRouteHealth(app));
  overlay.dispose();
}
void check();
```

- `createAuraApp(target, { diagnostics: { overlay: true } })` shows the same overlay without extra code; `assetPanel` and `performancePanel` add panels.
- `diagnostics().fps` averages frames presented in the last second; on software GL it reads very low and is not a performance measurement.
- `diagnostics().renderPath` says whether the scene drew on the direct path or the HDR target, and why. `visualDefaults` shows which default effects are on, opted out or stepped down by the quality governor ([quality governor](../api/quality-governor.md)).
- Warnings and errors carry stable codes (for example `POST_DUPLICATE_STAGE`, `SCREENSHOT_DURING_ASYNC_FRAME`); see [error codes](../agents/error-codes.md).
- `?aura3d-defaults=off` (or `-ao,-ssr,-ch,-bloom,-grade`) turns default effects off for a same-build A/B comparison.

## Dev panels and evidence (`@aura3d/engine/devtools`)

| Need | Exports |
|---|---|
| Overlays | `createAuraDiagnosticsOverlay`, `createAuraPerformancePanelSnapshot`, `createAuraAssetPanelRows` |
| Live tuning | `createAuraTuneOverlay` (sliders and choice buttons from a schema; persisted overrides; copyable diff) |
| Route health and screenshots | `createAuraRouteHealth`, `assertAuraRouteReady`, `captureAuraAppScreenshot`, `assertAuraScreenshotNotBlank` |
| Scene, game and asset evidence | `collectAuraSceneEvidence`, `collectGameRuntimeEvidence`, `collectAssetEvidence`, `collectGameAssetEvidence`, `createAssetEvidenceReport`, `validatePrimaryGameAsset`, `createRenderDiagnostics`, `createRendererDiagnosticReport` |
| Look checks | `createLookReport`, `diagnoseLook`, `repairLook`, `observeLookFrames`, `withColdStartLook` |
| Animation evidence | `createAnimationRouteProof`, `createAnimationMotionQualityReport`, `createCaptionTimingProof`, `createDialogueTimingReport` |

```ts
import { createAuraTuneOverlay } from "@aura3d/engine/devtools";

const tune = createAuraTuneOverlay({
  id: "drift-kart",
  schema: {
    gravity: { value: -24, min: -40, max: -5, step: 0.5 },
    camera: { value: "chase", options: ["chase", "orbit", "hood"] }
  }
});
const gravity: number = tune.values.gravity; // live value; press ` or open with ?tune
console.log(gravity, tune.diffBlock());
```

These are repair signals and test evidence. They do not prove renderer, material, animation or gameplay quality on their own; public claims need captures ([claims and boundaries](../agents/claims-and-boundaries.md)).

## Debug package (`@aura3d/debug`)

| Need | Exports |
|---|---|
| Real-device safety net | `installSafetyNet`, `resolveQualitySwitches`, `createFrameErrorBoundary`, `installBlackFrameGuard`, `installDiagnosticsPanel`, `probeGpu` ([safety net](../api/safety-net.md)) |
| CPU and GPU timing | `Profiler`, `GPUProfiler`, `ChromeTraceExporter` (open the JSON in Chrome's performance panel or Perfetto) |
| Renderer inspection | `DrawCallTracker`, `RenderStateInspector`, `FrameInspector`, `ShaderDiagnostics`, `MaterialDiagnostics`, `ShaderGraphInspector` ([shader diagnostics](../api/shader-diagnostics.md)) |
| Subsystems | `PhysicsDebugAdapter`, `AnimationInspector`, `ECSInspector` |
| Leaks and reports | `ResourceTracker`, `ReportExporter` |

In a scene, root `helpers.*` (`helpers.axes`, `helpers.grid`, `helpers.skeleton`, `helpers.cameraFrustum`, `helpers.collider`, ...) and `physics.debug(...)` draw debug geometry.

## Commands

```sh
pnpm exec vitest run tests/unit/debug --reporter=dot
pnpm test:performance
```

Run GPU-dependent checks on a real GPU, remotely (`tools/remote-acr/run.sh`), not on the local machine. For frame cost and bundle size work, see the `aura3d-performance` skill (`packages/aura3d-cli/skills/aura3d-performance/SKILL.md`).

## Limits

- GPU timing depends on browser and device support (WebGL timer-query or WebGPU `timestamp-query`) and may be unavailable or noisy.
- Counters are not visual acceptance: a frame with draw calls can still be black on one driver, which is what the safety net is for.
- Leak reports cover the tracked resources on the exercised path, not every app.
- Debug overlays and the tuning panel are developer tools, not production UI.
