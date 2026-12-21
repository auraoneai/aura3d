# @aura3d/scene

The retained scene graph under Aura3D's low-level renderer: transform hierarchy, nodes, meshes (plain, skinned, instanced), cameras (perspective, orthographic, array, stereo), lights with shadows, layers, bounds, queries, environment and background settings, and versioned scene serialization.

Published on npm as `@aura3d/scene` (depends on `@aura3d/core` and `@aura3d/math`) with two entry points, mirrored by `@aura3d/engine`:

| Import | What it is |
|---|---|
| `@aura3d/scene` / `@aura3d/engine/scene` | Scene graph classes and helpers. |
| `@aura3d/scene/math` / `@aura3d/engine/scene/math` | Tuple-based math used by the graph: `Vec3`, `Quat`, `Mat4`, `PlaneTuple` and functions such as `vec3`, `quatFromEuler`, `composeMat4`, `invertMat4`, `lookAtMat4`, `perspectiveMat4`, `orthographicMat4`, `extractFrustumPlanes`, `slerpQuat`. |

**Which scene API do I want?** Most apps author scenes with the declarative builder from the root package: `scene()`, `model(assets.x)`, `primitives.*`, `lights.*`, `camera.*`, mounted by `createAuraApp` (see [API surface map](../../docs/agents/api-surface.md)). This package is the imperative graph that the low-level `Renderer` from `@aura3d/engine/renderer` draws, and that three.js ports and custom renderers use directly. `@aura3d/engine/renderer` re-exports `Scene`, `SceneNode`, `Group`, `Mesh` and the camera and light classes for that path.

## What it provides

| Area | Exports |
|---|---|
| Graph and nodes | `Scene` (`root`, `createNode`, `createGroup`, `createMesh`, `createSkinnedMesh`, `createInstancedMesh`, `createPerspectiveCamera`, `createOrthographicCamera`, `createLight`, `getNodeById`, `findByName`, `query`, `traverse`, `removeNode`, `update`), `SceneNode`, `TransformNode`, `Object3D`, `Group`, `Mesh`, `SkinnedMesh`, `InstancedMesh`, `Layers` |
| Hierarchy operations | `reparent`, `batchReparent`, `removeAllChildren`, `assertCanParent`, `isAncestor`, `iterateAncestors`, `iterateNodes`, `queryScene` |
| Cameras | `Camera`, `PerspectiveCamera`, `OrthographicCamera`, `ArrayCamera`, `StereoCamera`, `createArrayCamera`, `createStereoCamera`, `CameraUtils`, `frameCorners`, `createCornerFramedCamera`, `applyCameraViewOffset` |
| Lights and shadows | `Light`, `DirectionalLight`, `PointLight`, `SpotLight`, `RectAreaLight`, `HemisphereLight`, `LightShadow`, `DirectionalLightShadow`, `PointLightShadow`, `SpotLightShadow` |
| Renderables and instancing | `Renderable`, `collectRenderables`, `expandInstances`, `permuteInstances`, `reduceVertices`, `InstanceStreams`, `SkinGeometry`, `MAX_RENDERABLE_SKINNING_JOINTS` |
| Spatial helpers | `Bounds3`, `octreeFromScene`, `convexHullFromScene` (build `@aura3d/math` structures from scene geometry) |
| Environment | `scene.setEnvironment`, `scene.setBackground`, `environmentLookupMatrix`, `validateEnvironmentRotation` |
| Serialization | `serializeScene`, `deserializeScene`, `deserializeSceneAsync`, `SerializedScene`, `SceneSerializationAdapter` (versioned; adapter-based extensions), scene metadata types |
| three.js-shaped classes | `MigrationObject3D`, `MigrationGroup`, `MigrationPerspectiveCamera`, `MigrationOrthographicCamera`, `MigrationArrayCamera`, `MigrationStereoCamera`, `MigrationLayers` (degree-based camera constructors and `position.set(...)`-style vectors for ported code) |
| Errors | `ReparentNotificationError`, `RemovalNotificationError`, `DisposalNotificationError` |

## Example

```ts
import { Scene } from "@aura3d/engine/scene";

const scene = new Scene();
const arm = scene.createGroup({ name: "arm" });
const hand = scene.createMesh({ name: "hand" });
scene.root.addChild(arm);
arm.addChild(hand);
arm.transform.setPosition(1, 0, 0);
hand.transform.setPosition(0, 2, 0);
console.log(hand.getWorldPosition()); // [1, 2, 0]

const camera = scene.createPerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 16 / 9, near: 0.1, far: 100 });
scene.root.addChild(camera);
camera.lookAt([0, 0, 0]);

scene.setEnvironment({ rotation: Math.PI / 2, intensity: 0.8 });
scene.setBackground({ rotation: [0.1, 0, 0], blur: 0.25 });
console.log(scene.findByName("hand").length);
```

`setEnvironment` rotates image-based lighting and `setBackground` rotates and blurs the visible sky independently. A number is yaw in radians; a finite `[pitch, yaw, roll]` tuple tilts the probe. Blur runs from 0 to 1 across the specular mip chain. `environmentLookupMatrix(rotation)` returns the inverse rotation (column-major) for sampling a rotated probe in a custom pass.

## Transform and reparenting behavior

- World matrices are not live. `updateWorldTransform()`, `Scene.update()` and the renderer recompute them; `getWorldPosition()` is current without an update.
- A node with a singular transform (zero scale) still updates and can be reparented. Reading `transform.inverseWorldMatrix` throws while the world matrix has no inverse; cameras need it for their view matrix.
- `addChild(child, { preserveWorldTransform: true })` validates and stages the new transform before changing the hierarchy; a preflight error leaves everything unchanged. Plain `addChild(child)` keeps the local transform.
- Dirty listeners run after a hierarchy change commits. If they throw, the change stays committed and a `ReparentNotificationError` (or `RemovalNotificationError`, `DisposalNotificationError`) with `committed: true` carries the listener errors. Structural changes to the affected scenes are rejected while notifications are delivered.
- `batchReparent` applies entries in order and is fail-fast without rollback.
- `dispose({ recursive: false })` detaches surviving children. Disposing a node does not unregister it from its `Scene`; use `scene.removeNode(node)` for registry cleanup.

## Related

- [`@aura3d/math`](../math/README.md) (math types), [`@aura3d/ecs`](../ecs/README.md) (entity/component alternative), [`@aura3d/controls`](../controls/README.md) (camera controls over these cameras).
- [Scene graph versus ECS](../../docs/concepts/scene-vs-ecs.md).

Tests: `tests/unit/scene/`, `tests/integration/scene-ecs-contracts.test.ts`, `tests/browser/scene-browser.spec.ts`.
