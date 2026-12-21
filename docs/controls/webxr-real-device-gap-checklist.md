# WebXR real-device gap checklist

Aura3D's WebXR support is exercised with injected sessions in tests. This checklist names what must be proven on a physical headset before any real-device claim.

Two layers are involved:

- `WebXRSessionController` in `@aura3d/input` (`packages/input/src/WebXRSessionController.ts`) samples controller, hand, viewer pose, hit-test, anchor, plane, depth, light-estimate and haptic state from the session it is given. Every capability it cannot confirm is reported as `false` or empty in `WebXRCapabilityReport`; it never claims hardware XR on its own.
- The root `xr` namespace in `@aura3d/engine` (`xr.button`, `xr.createRuntime`, `xr.inputRig`, `xr.layers`, `xr.planes`, `xr.estimatedLight`, `xr.depthOcclusion`, ...) and `app.xr` wire sessions into a `createAuraApp` app. See [math, audio and XR parity](../api/parity-math-audio-xr.md).

Current evidence uses injected sessions (`A3DXRSystemLike` / `A3DXRSessionLike`), not `navigator.xr` on a device.

A real-device pass is not claimed until each item is closed with device-captured evidence:

- [ ] Physical headset and browser matrix named (device, OS, browser build, WebXR flags).
- [ ] `immersive-vr` session started from `navigator.xr`, not an injected system.
- [ ] Controller poses match optical ground truth within a stated tolerance (per-controller log).
- [ ] Hand-tracking joints converge against a pinned-hand fixture (per-joint error table).
- [ ] Viewer-pose matrices drive the XR camera for a full session without `tracked: false` gaps (gap log).
- [ ] Hit-test placements reproduce against a measured room anchor (offset table).
- [ ] Haptic `pulse()` acknowledged by device actuators (per-actuator receipt, not just API acceptance).
- [ ] Frame rate and thermal behavior recorded over a 10-minute session.
- [ ] XR layer composition validated against real `XRWebGLLayer` / `XRProjectionLayer` output.
- [ ] Loss path proven: disconnecting the device mid-session ends the controller without throwing and reports `active: false`.

Related: [controls, interaction and picking](interaction-and-picking.md), [`@aura3d/input`](../../packages/input/README.md).
