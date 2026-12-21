# @aura3d/controls

Camera, object and selection controls for Aura3D, with three.js-style class names and options so ported code keeps its shape: orbit, map, arcball, trackball, fly, first-person, pointer-lock and editor-fly cameras; drag and transform gizmos; box selection and interactive groups; scene picking, hover outlines, focus framing and annotation hotspots.

Published on npm as `@aura3d/controls` (depends on `@aura3d/input`, `@aura3d/math`, `@aura3d/scene`); app code imports the same module from `@aura3d/engine/controls`.

How apps usually reach controls:

- **Root app:** `camera.orbit({ ... })` plus `interactions.orbit()` in a `scene()` gives an orbit camera with no controls code; `camera.rigs`, `camera.followRig`, `camera.gameRig` and friends cover game cameras; `bindOrbitPointer` / `createOrbitRig` are root helpers for custom orbit rigs.
- **This package directly:** when you drive the low-level renderer, port three.js controls code, or build an editor or viewer that needs gizmos, selection boxes or picking.

## What it provides

| Area | Exports |
|---|---|
| Camera controls | `OrbitControls`, `MapControls`, `ArcballControls`, `TrackballControls`, `FlyControls`, `FirstPersonControls`, `PointerLockControls`, `EditorFlyControls`, `ThirdPersonFollowControls`, `CameraRig` |
| Base and adapters | `Controls` (`connect`, `disconnect`, `update(dt)`, `dispose`, `addEventListener`), `createSceneCameraControlAdapter`, the engine implementations `OrbitControlsEngine`, `FirstPersonControlsEngine`, `PointerLockControlsEngine`, `DEFAULT_ORBIT_MAX_POLAR` |
| Object manipulation | `DragControls` (pointer plane dragging), `TransformControls` (translate/rotate/scale gizmo with snapping, local/world space) |
| Selection | `SelectionManager`, `SelectionBox` (marquee with batch members), `SelectionHelper` (marquee DOM overlay), `InteractiveGroup` (pointer and XR-controller events bubbling through a scene hierarchy) |
| Picking and focus | `Picking` (exact scene hits including instances and deformed meshes, or authored pick spheres), `HoverOutline`, `frameSelection`, `frameTarget` |
| Hotspots | `InteractionControls` (hover/select/drag/inspect/camera modes), `createPickingAnnotationRoot`, `createPickingAnnotationObject`, `createImportedGlbHotspotAnnotations`, `createEntityPickingAnnotations`, `createDistrictPickingAnnotations`, `createRobotPickingAnnotations`, `annotationFromPickHit`, `pickAnnotation`, `pickScreenSpaceAnnotation` |
| Shared state | `ControlVector3`, `createDefaultControlState`, `clamp` |

## Example: orbit a camera on a canvas

```ts
import { OrbitControls } from "@aura3d/engine/controls";
import { MigrationPerspectiveCamera } from "@aura3d/engine/scene";

const canvas = document.querySelector("canvas")!;
const camera = new MigrationPerspectiveCamera(50, canvas.clientWidth / canvas.clientHeight, 0.1, 100);
camera.position.set(0, 2, 6);

const controls = new OrbitControls(camera, { element: canvas, enableDamping: true, minDistance: 2, maxDistance: 20 });
controls.cursorStyle = "grab";

function frame(): void {
  controls.update(1 / 60); // advances damping and auto-rotate
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
// On teardown:
// controls.dispose();
```

Any camera with `position` and optional `up`, `fov`/`aspect` (or orthographic bounds and `zoom`) and `lookAt` works. Controls can also be fed directly: `controls.applyInput(snapshot, dt)` takes an `InputSnapshot` from [`@aura3d/input`](../input/README.md), which is how headless tests drive them.

## Behavior to rely on

- Every control has the same disposal contract: `dispose()` detaches, drops listeners and residual damping, and is idempotent.
- Pointer capture and `touch-action` go through shared leases from `@aura3d/input`, so several controls on one canvas do not fight.
- Orbit damping is opt-in (`enableDamping`); `zoomToCursor` needs the camera's projection data and a `viewport()` rectangle in the same coordinates as the pointer.
- `Picking` in exact mode needs a scene query; approximate mode uses authored spheres. Do not claim triangle-level picking of an imported GLB without a test of that path.

The full option-by-control matrix and its test evidence is in [controls, interaction and picking](../../docs/controls/interaction-and-picking.md).

## Related

- [`@aura3d/input`](../input/README.md), [`@aura3d/scene`](../scene/README.md).
- [API surface map](../../docs/agents/api-surface.md).

Tests: `tests/unit/controls/`, `tests/browser/orbit-map-options-301.spec.ts`, `tests/browser/controls-hover-focus.spec.ts`.
