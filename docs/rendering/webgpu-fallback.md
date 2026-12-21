# WebGPU Availability And Fallback Behavior

> **Status: WebGL2 and WebGPU both ship.** WebGL2 is the default backend; WebGPU is used when an app asks for it with `renderer.backend`. WebGPU output carries no general visual-parity claim with WebGL2: a route may claim WebGPU rendering only after its own real-GPU check.

## Choosing a backend

`createAuraApp(target, { renderer: { backend } })` accepts `"webgl2"`, `"webgpu"` or `"auto"`
(`packages/engine/src/agent-api/app/rendererOptions.ts`, `resolveBackendOptions`).

| `backend` | What runs | `allowFallback` default |
| --- | --- | --- |
| omitted or `"webgl2"` | WebGL2 only. | not used |
| `"auto"` | WebGPU first, WebGL2 on the same canvas if WebGPU cannot be used. | `true` |
| `"webgpu"` | WebGPU only; fails the mount when WebGPU cannot be used. | `false` |

`renderer.qualityProfile: "experimental-webgpu"` without a `backend` requests `"webgpu"`.
`renderer.requiredFeatures` lists WebGPU adapter features the device must have; it is rejected with
`"webgl2"`. A borrowed WebGL context (`renderer.context`) requires `"webgl2"`.

## When WebGPU is used and when it falls back

Selection happens on an initialized renderer, not an advertised adapter
(`selectProductionRenderer` in `packages/engine/src/agent-api/compiler/renderer.ts`):

1. Before any WebGPU device or canvas context exists, the engine checks whether the scene needs something the
   WebGPU backend does not provide (for example a post effect without a WGSL path). If so, `"auto"` (or
   `"webgpu"` with `allowFallback: true`) mounts WebGL2 directly; strict `"webgpu"` throws a `RenderDeviceError`
   naming the missing features.
2. Otherwise the engine creates a WebGPU renderer with the required features and checks that the device reports
   `native-render-pipeline` and `canvas-surface`. Missing capabilities fail with `WEBGPU_RENDERING_UNAVAILABLE`.
3. If WebGPU initialization fails and fallback is allowed, the engine creates a WebGL2 renderer on the same canvas.
   If that also fails, the mount fails with `WEBGPU_FALLBACK_UNAVAILABLE`.
4. Canvas or device ownership conflicts (`WEBGPU_CANVAS_IN_USE`, `WEBGPU_DEVICE_IN_USE`,
   `WEBGPU_OWNERSHIP_CLEANUP_FAILED`) never fall back; they are thrown as-is.

Each fallback logs one line, `[aura3d] BACKEND_FALLBACK: requested <backend>, using webgl2 (<code>: <features>)`.
A WebGPU device lost after mount is recreated as WebGPU with fallback off; recovery never switches the app to
WebGL2.

## Checking which backend ran

`app.diagnostics().backend` is the active backend. `app.diagnostics().renderer.backendSelection` reports
`requested`, `active`, `fallbackReason`, `missingFeatures` and `deviceLost`.

Real-GPU evidence for named WebGPU routes is listed in [webgpu-hardware-matrix.md](webgpu-hardware-matrix.md).
