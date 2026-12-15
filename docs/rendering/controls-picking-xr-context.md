# Controls, Picking, WebXR, And Context Recovery

Status: Aura3D 4.0 bounded interaction and lifecycle receipt.

The canonical proof combines public control/input packages, rendered diagnostic
routes, the root `createAuraApp` lifecycle API, and selected comparisons against
actual `three@0.185.1` / r185. It does not promote package controls into root
scene-builder APIs or injected WebXR into a physical-device claim.

## Controls and input

Rendered browser routes prove:

- Orbit controls apply six rotate samples, four pan samples, and one wheel
  sample to an A3D WebGL2 camera.
- Trackball controls apply rotate, pan, zoom, and roll to an A3D WebGL2 camera.
- Transform controls render translate, rotate, and scale gizmos with 6, 3, and
  7 handles. Pointer drags constrain X translation to 0.5, Z rotation to
  0.785398 radians, and X scale to 1.5; a raw 0.68 drag snaps to 0.5.
- First-person controls move a browser-side camera from keyboard state.
- Browser input records keyboard focus and blur, a touch-style pointer down/up,
  a 0.75 gamepad axis, a gamepad button transition, and pointer-lock request
  settlement.

The tested viewport is keyboard-focusable and has an `application` role, a
nonempty accessible label, and described-by instructions. This proves the
tested interaction semantics, not a complete WCAG audit.

The focused unit gate also compares the same orbit input and identical cube and
point rays against actual Three.js `OrbitControls` and `Raycaster` behavior.
That is behavioral comparison, not a pixel-identical control-widget claim.

## Picking and gizmos

The rendered picking route reports hits for transformed cubes and a point cloud
through public camera-ray and scene-picking APIs. A separate browser sweep moves
a real pointer across the route and requires a live cube hit. Package tests
cover nearest/priority picking, annotations and imported-hotspot metadata,
selection, misses, constraints, snapping, and local/world gizmo orientation.

Transform controls are a public `@aura3d/controls` package feature. They are not
claimed as a root `createAuraApp` scene-builder feature.

## WebXR boundary

The retained WebXR route starts injected `immersive-vr`, `immersive-ar`, and
`inline` sessions through `WebXRSessionController`. It samples two controllers,
trigger/squeeze interactions, three AR hit tests, reference spaces, and session
lifecycle. The evidence explicitly records `realDeviceClaimed: false`.

The WP16 XR surface on `@aura3d/engine` (`app.xr`, `xr.button`, `xr.inputRig`,
`xr.planes`, `xr.estimatedLight`, `xr.layers`, `xr.readDepthMeters`,
`xr.depthOcclusion`) and `@aura3d/input` (`WebXRSessionController`) covers:

- Physical stereo eye targets (`webgl-stereo`, `OVR_multiview2` `webgl-multiview`,
  and opt-in `webgpu` `XRGPUBinding`), asymmetric eye frusta, per-eye layer masks,
  explicit clip range (`setClipRange`), and authored camera restoration on exit.
- All five WebXR reference spaces (`viewer`, `local`, `local-floor`,
  `bounded-floor`, `unbounded`) without silent downgrades, plus reference-space
  `reset`, `visibilitychange`, denied capability reporting, and device-loss cleanup.
- Controller and 25-joint hand models (generic, profile GLB with button/axis
  responses, sphere/primitive/skinned hands), pinch hysteresis + hand pointers,
  haptics (`app.xr.pulse`), AR hit tests/anchors, concave `xr.planes` triangulation,
  calibrated CPU/GPU depth occlusion, `xr.estimatedLight` (SH9 + reflection probe),
  and quad/cylinder/equirect/cube composition layers with scene fallbacks.

Browser specs (`tests/browser/xr-stereo-presentation.spec.ts`,
`tests/browser/xr-gl-multiview.spec.ts`, `tests/browser/xr-depth-occlusion.spec.ts`,
`tests/browser/parity-xr-input-rig.spec.ts`) and unit suites
(`tests/unit/parity/xr*.test.ts`, `tests/unit/agent-api/native-xr-frame-loop.test.ts`,
`tests/unit/input/*xr*.test.ts`) verify real WebGL2 rendering and session state
using simulated or injected sessions (`realDeviceClaimed: false`).

No physical headset, optical controller/hand tracking, hardware haptic actuator,
browser XR compositor, or hardware AR passthrough run has been recorded.
Physical-device WebXR remains unproven (`xr` stays `experimental` until the
hardware checklist in `docs/controls/webxr-real-device-gap-checklist.md` passes).

### World-space XR text panels (`R187-754`, excluded from XR parity count)

`three/addons/webxr/Text2D.js` is excluded from XR runtime counting because
Aura3D already provides world-space canvas textures. Author a two-sided XR panel
with `texture.canvas` and `primitives.plane`:

```ts
import { material, primitives, texture } from "@aura3d/engine";

const label = texture.canvas({
  width: 512,
  height: 128,
  draw(ctx, width, height) {
    ctx.fillStyle = "#111827";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "600 44px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Ready", width / 2, height / 2);
  }
});

const panel = primitives.plane({
  width: 0.6,
  height: 0.15,
  material: material.unlit({ map: label, doubleSided: true })
});
```

## Context loss and scene restoration

The root-safe retained route uses `WEBGL_lose_context` to provoke a real WebGL2
loss. Its `app.onDeviceLost(...)` handler pauses the app before unsafe frame
work continues. On the public restoration signal it explicitly calls
`app.setScene(...)`, waits for `app.ready()`, resumes, and renders through a
newly mounted production runtime.

The browser receipt records one loss, one restoration, and one recovery; a
mounted replacement runtime; 518,400 lit pixels before and after; and the same
`a2fb8e3e` framebuffer hash after restoration. It also verifies that removing a
loss subscription prevents the listener from firing again.

This is app-driven recovery using public APIs. Aura3D does not claim that every
lower-level renderer consumer transparently recreates arbitrary external GPU
resources without an explicit remount.

## Reproduce the receipt

```bash
pnpm renderer:controls-picking-xr-context
```

The command verifies the online current Three.js baseline, builds the workspace,
runs 19 focused unit tests, runs eight browser tests, and writes a 12/12
aggregate report to
`tests/reports/controls-picking-xr-context/report.json`.

## Superiority (K1 · 2026-09-04)

- No win claimed: the library K1 matrix records an explicit GAP for
  **controls → N2/F1**. The unit + browser coverage above is correctness
  proof for what exists, not a superiority claim over three.js controls
  (`tests/reports/muse3jsparity/matrix-check.json` `gapAreas`).
