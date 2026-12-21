# Controls, interaction and picking

How camera controls, object manipulation, selection and picking fit together in Aura3D, what each control supports, and the evidence behind it. Package reference: [`@aura3d/controls`](../../packages/controls/README.md) (imported as `@aura3d/engine/controls`) and [`@aura3d/input`](../../packages/input/README.md) (`@aura3d/engine/input`).

## Pick the layer

| You are building | Use |
|---|---|
| A `createAuraApp` scene that orbits, hovers, drags or clicks | Root scene nodes: `camera.orbit(...)` with `interactions.orbit()`, `interactions.pointer`, `interactions.hover`, `interactions.raycastHover`, `interactions.highlight`, `interactions.dragVector`, `interactions.clickImpulse`, `interactions.keyboard`; game cameras via `camera.rigs`, `camera.followRig`, `camera.gameRig`, `camera.shoulder`, `camera.collisionAwareOrbit`. Root `raycast` / `raycastFirst` query the scene. |
| Point-cloud or instance picking, measurements and labels in a root app | Root `createSpatialPicker`, `bindSpatialPicking`, `PointCloudIndex`, `InstanceIndex`, `measureDistance`, `createLabelOverlay`, `bindPointerInteractions` |
| A low-level renderer app, editor, viewer or three.js port | `@aura3d/controls` classes (below) fed by `@aura3d/input` |
| Editor gizmos with grid snapping | `InteractiveTransformGizmo` from `@aura3d/engine/editor-runtime` |

## Package surface

| Capability | Source (`packages/controls/src/`) |
|---|---|
| Orbit and map cameras | `OrbitControls.ts`, `MapControls.ts` (delegate to the engine implementation in `engine/OrbitControls.ts`) |
| Arcball (free rotation, no polar clamp, roll, cursor zoom, focus) | `ArcballControls.ts` |
| Trackball (rotate, pan, zoom, roll, keyboard) | `TrackballControls.ts` |
| Fly, first-person, pointer-lock, editor-fly and third-person follow | `FlyControls.ts`, `FirstPersonControls.ts`, `PointerLockControls.ts`, `engine/EditorFlyControls.ts`, `engine/ThirdPersonFollowControls.ts` |
| Drag and transform gizmo | `DragControls.ts`, `TransformControls.ts` |
| Selection | `SelectionManager.ts`, `SelectionBox.ts`, `SelectionHelper.ts`, `InteractiveGroup.ts` |
| Hover outline and focus framing | `HoverOutline.ts`, `FocusFrame.ts` |
| Unified interaction modes and hotspots | `InteractionControls.ts`, `PickingAnnotations.ts` |
| Scene picking | `Picking.ts` |
| Shared base, types and pointer leases | `Controls.ts`, `NativeControlTypes.ts`, `ControlState.ts`, `PointerLeases.ts`, `PointerCoordinates.ts` |

## What each control supports

| Control | Supports |
|---|---|
| `OrbitControls` | Rotate, pan, dolly with min/max distance and polar/azimuth limits; opt-in damping (`enableDamping`, `dampingFactor`); `zoomToCursor`; optional target bounds (`panBounds`); `autoRotate`; keyboard pan (`handleKeyDown`, `listenToKeyEvents`, `keys`); `saveState` / `reset`; configurable mouse buttons and touches; `cursorStyle`. |
| `MapControls` | Orbit behavior with ground-plane (XZ) truck and one-finger pan; always drives a camera. |
| `ArcballControls` | Free rotation, `pan`, `dolly`, `dollyToCursor`, `roll`, `focus`, `cursorZoom`, damping. |
| `TrackballControls` | Rotate, pan, zoom, `roll`, keyboard via `handleKey`, damping, `reset`. |
| `FlyControls` | `moveForward`, `strafe`, `lift`, `roll`, look; `movementSpeed`, `rollSpeed`; driven by `applyInput(snapshot)` or a bound element. |
| `FirstPersonControls` | Look and move with `lookSpeed` / `movementSpeed`, `lookAt`, `handleResize`. |
| `PointerLockControls` | `lock` / `unlock`, `getDirection`, `moveRight` and forward movement while locked. |
| `DragControls` | Pointer-driven plane dragging with a supplied hit test or picking query; deprecated explicit world-delta interface (`DRAG_CONTROLS_DEPRECATION`). |
| `TransformControls` | Translate / rotate / scale modes (`setMode`), local or world space (`setSpace`), snapping (`setSnap`), `pick`, `hover`, pointer drag lifecycle, `cancelDrag`. |

All controls share the `Controls` base: `connect(element)`, `disconnect()`, `update(dt)`, `dispose()` and `addEventListener` (`change`, `start`, `end`). They can also be driven headlessly with `applyInput(snapshot, dt)` from an `InputSnapshot`, which is how the unit tests exercise them.

### Disposal contract

Verified in `tests/unit/controls/control-disposal.test.ts`:

- `dispose()` disables the control, detaches cameras and objects, drains residual damping velocity and drops every listener and handler; it is idempotent and mutators are no-ops afterwards (`SelectionManager` stays re-mountable but still drops listeners).
- Pointer capture and `touch-action` go through shared leases in `@aura3d/input`, so several controls can share a canvas and release cleanly.
- A repeated mount/dispose test proves no listener accumulation and silence after dispose.

### Orbit and map details

- Cursor zoom (`zoomToCursor: true`) needs a live `viewport()` rectangle in the same coordinate space as `InputSnapshot.pointer` (normally CSS pixels) and camera projection data (`fov` + `aspect`, or orthographic bounds with `zoom` and `updateProjectionMatrix()`). The pointer ray intersects the plane through the orbit target facing the camera; it does not raycast scene geometry. Without projection data zoom stays centered.
- Damping is opt-in; `dampingFactor` is the fraction consumed at 60 Hz. Pass seconds to `applyInput(snapshot, dt)` once per frame, or call `update(dt)` on frames without input. Rotation and pan decay; wheel and pinch zoom apply immediately.
- Bounds clamp the target, including cursor zoom and map truck. Orbit pans in world XY by default; Map pans on the XZ ground plane. One touch rotates Orbit and pans Map; two touches pan and pinch both.

## Picking, hover and focus

- `Picking` has an exact mode that uses a scene query (triangle, instance and deformed-mesh hits) and an approximate mode with authored pick spheres. In approximate mode it handles `Mesh`, `SkinnedMesh` (bind-pose sphere), `InstancedMesh` (per-instance spheres, hits report `instanceId`), sprites, points and line segments. Tests: `tests/unit/controls/skinned-instanced-picking.test.ts`, `tests/unit/controls/picking-contract.test.ts`.
- `HoverOutline` decides hover, selected and hover-selected tones; the renderer draws the pixels. `frameSelection` / `frameTarget` compute the orbit target and distance that frame a pick set. Browser proof (`tests/browser/controls-hover-focus.spec.ts`, evidence `tests/reports/controls-hover-focus/controls-hover-focus.json`): the hover outline changed 1,801 pixels, selection re-toned 2,094 pixels, and the framed cube landed centered at the analytic distance.
- `PickingAnnotations` covers route-authored hotspots (screen-space or metadata-backed), including hotspots on imported GLBs (`createImportedGlbHotspotAnnotations`).
- Editor gizmo snapping uses `InteractiveTransformGizmo` (`@aura3d/engine/editor-runtime`). Browser proof (`tests/browser/editor-gizmo-snap.spec.ts`, evidence `tests/reports/editor-gizmo-snap/editor-gizmo-snap.json`): a translate drag committed 0.5 on a 0.5 grid and a rotate drag snapped to the 15-degree grid, with 5,568 rendered gizmo pixels.

## Interaction model

Camera controls own camera intent, not scene mutation. `SelectionManager` tracks selected objects or annotations. `InteractionControls` gives one adapter for hover, select, drag, inspect and camera modes. `SelectionBox` and `SelectionHelper` add marquee selection; `InteractiveGroup` bubbles pointer and XR-controller events through a scene hierarchy.

## Verification

- `tests/unit/controls/` (disposal, per-control parity, orbit/map options, picking, selection, gestures)
- `tests/unit/input/native-orbit-controls.test.ts`
- `tests/unit/rendering/native-interactive-cubes.test.ts`, `tests/unit/rendering/native-interactive-points.test.ts`
- `tests/browser/orbit-map-options-301.spec.ts`, `tests/browser/controls-hover-focus.spec.ts`, `tests/browser/editor-gizmo-snap.spec.ts`, `tests/browser/threejs-parity-transform-controls.spec.ts`, `tests/browser/input-browser.spec.ts`

Run unit tests with `pnpm exec vitest run tests/unit/controls`; run the browser specs remotely (`tools/remote-acr/run.sh` with `SPECS=...`).

## Limits

- Do not claim triangle-level picking of an imported GLB unless a test covers that exact path.
- XR controller sampling and AR hit tests are covered with injected sessions only; see the [WebXR real-device checklist](webxr-real-device-gap-checklist.md).
- [Controls, picking, XR and context restoration](../rendering/controls-picking-xr-context.md) records the rendered-route, input-modality, injected-XR and context-restoration evidence.
