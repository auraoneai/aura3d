# Step s06-animation: what changes for existing games and apps

Existing code keeps working without edits: every addition is a new method, property or option,
and every existing default is kept. One thing an existing app will see is described in the first
section. The other sections list what is now possible without a workaround.

## Saved mixer state has one more field

`AnimationMixer.serialize()` now stores the mixer clock as `state.time` once the mixer has
advanced (it is left out while the clock is 0). `restore()` in this version reads states with and
without the field. A state saved by this version cannot be restored by an older engine version,
which refuses fields it does not know. Nothing needs to change in app code; do not feed states
saved by a newer build to an older build. `AnimationAction.serialize()` gains a `state.blend`
block only for actions that use the new fades, blend mode, start delay or curve endings.

## Cross-fade between two actions on the root mixer

Before, a cross-fade on `AnimationAction` meant ramping two weights by hand with `fadeTo`, or using
the pose mixer from `@aura3d/animation/lanes`.

```ts
// before
walk.fadeTo(0, 0.4);
run.play().setWeight(0).fadeTo(1, 0.4);

// after
walk.crossFadeTo(run.reset().play(), 0.4);       // weights sum to 1 for the whole transition
walk.crossFadeTo(run.reset().play(), 0.4, true); // also blends the two playback rates
```

`fadeTo` still works and still changes `action.weight`. The new `fadeIn`, `fadeOut` and cross-fade
calls leave `action.weight` alone and scale `action.getEffectiveWeight()`. Code that reads
`action.weight` to decide whether an action is audible should read `getEffectiveWeight()` once it
starts using the new fades.

## One action per clip, and per part of a hierarchy

Before, `mixer.play(clip)` created a new action on every call and there was no way to bind an
action to a sub-tree.

```ts
// before
const action = mixer.play(clip);                 // a new action each call

// after
const action = mixer.clipAction(clip);           // the same action each call, starts stopped
const armOnly = mixer.clipAction(clip, armNode); // animates only that sub-tree
action.play();
```

## Animate a plain object directly

Before, a mixer reported values through `getValue` or a `setAnimationValue` callback and the app
wrote them to its objects.

```ts
// before
const mixer = new AnimationMixer({ setAnimationValue: (target, value) => apply(target, value) });

// after
const mixer = new AnimationMixer(undefined, { root: sceneNode });
```

With a `root`, a property returns to its own value when the last action driving it stops.

## Release animation state

`mixer.uncacheAction(clip, root)`, `mixer.uncacheClip(clip)` and `mixer.uncacheRoot(root)` drop
cached actions and property bindings when an animated object is removed. Before, the only release
was `mixer.dispose()`.

## Orbit controls that bind to the canvas themselves

Before, `OrbitControls` had to be fed an `InputSnapshot` from an `InputSystem` every frame.

```ts
// before
const input = new InputSystem(canvas);
const controls = new OrbitControls(cameraAdapter);
function frame(dt: number) { controls.applyInput(input.update(), dt); input.endFrame(); }

// after
const controls = new OrbitControls(cameraAdapter, { element: canvas });
function frame(dt: number) { controls.update(dt); }
```

The snapshot path is unchanged and still supported.

## New orbit options

`autoRotate`, `autoRotateSpeed`, `minAzimuthAngle`, `maxAzimuthAngle`, `mouseButtons`, `touches`,
`keys`, `listenToKeyEvents`, `panMode: "screen"`, `cursor`, `minTargetRadius`, `maxTargetRadius`,
and `change` / `start` / `end` events. Limits and speeds that were constructor-only
(`minDistance`, `maxDistance`, `minZoom`, `maxZoom`, polar limits, `rotateSpeed`, `zoomSpeed`,
`panSpeed`) can now be changed after construction.

Defaults that differ from three.js are kept so existing scenes do not move: the upper polar limit
is `0.37 * Math.PI` (three.js: `Math.PI`), the default pan plane is world XY (three.js: the screen
plane, here `panMode: "screen"`), and `MapControls` uses two fingers to dolly and pan (three.js:
dolly and rotate, here `touches.two = "dolly-rotate"`).

## Perspective camera zoom and view helpers

`PerspectiveCamera` from `@aura3d/scene` has a `zoom` option and property (default 1, so existing
cameras are unchanged), and `getEffectiveFOV()`, `getViewBounds(distance)` and
`getViewSize(distance)`. Before, a zoom had to be expressed by narrowing `fovYRadians`.

```ts
// before
camera.setFieldOfView(2 * Math.atan(Math.tan(fov / 2) / 2));

// after
camera.zoom = 2;
camera.updateCameraMatrices();
```

A serialized scene stores `zoom` only when it is not 1, so existing scene files are byte-identical.

## Portal and mirror cameras

`createCornerFramedCamera()` and `frameCorners(camera, bottomLeft, bottomRight, topLeft)` from
`@aura3d/scene` aim a camera through a world-space rectangle with an off-axis projection. Before,
the off-axis frustum had to be built by hand.

## Tracks that animate nothing are now reported

A mixer created with `{ root }` lists every track that matches no node or property under that
root in `mixer.snapshot().applyErrors`. Mixers without a `root` are unchanged.

## Edit tracks and clips without rebuilding them

`AnimationTrack` has `shift`, `scale`, `trim`, `optimize`, `setInterpolation`, `validate`, `clone`,
`times` and `values`; `AnimationClip` has `optimize`, `validate`, `trim`, `resetDuration`, `clone`,
`AnimationClip.findByName` and `AnimationClip.parse`. Each returns a new track or clip. Before, a
retimed track had to be rebuilt from its keyframes.

```ts
// before
const slower = new AnimationTrack({ target: track.target, valueType: track.valueType,
  keyframes: track.keyframes.map(key => ({ ...key, time: key.time * 2 })) });

// after
const slower = track.scale(2);
```

## Ready-made clips and clips from morph targets

`AnimationClipCreator` builds rotation, scale, pulse, shake, visibility and colour clips.
`AnimationClip.createFromMorphTargetSequence` and `createClipsFromMorphTargetSequences` build
flip-book clips from morph targets. `flattenJSON` turns a list of keyframe objects into the
`times` and `values` arrays the track builders take.

## Pointer-lock helpers

`PointerLockControls` has `getDirection()`, `moveRight(distance)`, `pointerSpeed`, `minPolarAngle`,
`maxPolarAngle`, `isLocked`, and `lock` / `unlock` / `change` events. `moveForward`, `locked` and
the `onLockChange` option are unchanged.

## Orbit around an up axis other than +Y

`new OrbitControls(camera, { up: { x: 0, y: 0, z: 1 } })` orbits a Z-up scene. The default is +Y.

## Skeleton helpers

`Skeleton` has `getBoneByName`, `getBoneIndex`, `calculateInverses()` (make the current pose the
bind pose), `pose()` (return to the bind pose), `computeBoneTexture()` and `clone()`. Before,
resetting a skeleton meant keeping a copy of every bone's rest transform.

## First-person and fly options

`FirstPersonControls` takes `autoForward`, `lookVertical`, `constrainVertical`, `verticalMin`,
`verticalMax`, `heightSpeed`, `heightCoef`, `heightMin` and `heightMax`. `FlyControls` takes
`rollSpeed`, `dragToLook` and `autoForward`. All default to the previous behaviour.

## Stereo pair as cameras

`createStereoCamera({ eyeSeparation, focus })` from `@aura3d/scene` returns `left` and `right` eye
cameras with an `update(mainCamera)` call, for apps that drive the renderer themselves. The
declarative `cameras.stereo(...)` node is unchanged. `PerspectiveCamera` has a `focus` distance
(default 10), stored in a serialized scene only when it is not 10.

## Array camera as cameras

`createArrayCamera([{ camera, viewport }])` from `@aura3d/scene` holds several cameras with the
fraction of the picture each fills, and `views(width, height)` gives the pixel views that
`renderer.render({ source, views })` takes. The declarative `cameras.array(...)` node is unchanged.

## Cube camera as an object

`createCubeCamera(renderer, { position, resolution })` from `@aura3d/rendering` renders the
surroundings into a cube texture on `update(items)` and exposes `texture`, `renderTargets` and
`environmentLighting`. Before, this needed `CubeCameraReflectionCapture` plus a hand-written
per-face render callback. The declarative `cameras.cube(...)` node is unchanged.

## glTF clips play on a scene node

A mixer with `{ root: sceneNode }` plays clips loaded from glTF without renaming their tracks:
`translation`, `rotation` and `weights` are applied to the node's position, rotation and morph
weights, and bone names such as `mixamorig:Hips` are matched by their full name.

## Second pass (s06b): `track.trim` with a range that holds no keyframe

`track.trim(start, end)` and `trimTrack` were added by the first pass of this step. For a range
that contains no keyframe they kept the next keyframe after the range; they now keep the last
keyframe before it, which is what three.js r187 keeps. A range that contains keyframes is
unchanged. `AnimationClip.trim()` calls it with the clip's own duration and is unchanged for a clip
whose tracks have a keyframe inside the duration.

```ts
const track = NumberKeyframeTrack("door.angle", [0, 1, 2, 3], [0, 10, 20, 30]);
track.trim(1.2, 1.8).times; // before: [2]   after: [1]
```

## Second pass (s06b): custom curves and Bezier control times on tracks

Nothing changes for existing clips. New: `track.withInterpolant(fn)` computes the value between
keyframes with your own function, `BezierKeyframeTrack` and the keyframe fields `outTangentTime` /
`inTangentTime` read Bezier curves whose control points have a time as well as a value, and the
interpolation modes have named constants (`InterpolateLinear` and the others).

```ts
// before: an ease between two keys needed extra baked keyframes
const baked = NumberKeyframeTrack("door.angle", [0, 0.5, 1, 1.5, 2], [0, 0.5, 2, 4.5, 8]);

// after
const eased = NumberKeyframeTrack("door.angle", [0, 2], [0, 8])
  .withInterpolant(({ from, to, t }) => from.value + (to.value - from.value) * t * t);
```

`action.serialize()` and `mixer.serialize()` throw for a clip that holds a track with a custom
interpolant, because a function cannot be saved. Clips without one serialize as before.

## Second pass (s06b): inverse kinematics with joint limits

Nothing changes for existing apps. New: `CcdIkSolver` in `@aura3d/animation` solves IK chains on a
`Skeleton` with hinge joints, Euler angle limits, a cap on the turn per pass and blending. The
`ccd` constraint on a typed GLB actor accepts the same limits by bone name; without the new fields
it behaves as before, including its cap of 8 passes.

```ts
// before: a ccd constraint could only cap the turn per pass
actorIk.add({ kind: "ccd", chain: ["hip", "knee", "foot"], target: [0, 0.1, 0.4], coneLimitDeg: { knee: 30 } });

// after: the knee is a hinge that only bends one way
actorIk.add({
  kind: "ccd", chain: ["hip", "knee", "foot"], target: [0, 0.1, 0.4],
  hinges: { knee: [1, 0, 0] }, rotationMin: { knee: [0, 0, 0] }, rotationMax: { knee: [2.4, 0, 0] }
});
```

## Second pass (s06b): retarget between any two skeletons, clone a skinned hierarchy

Nothing changes for existing apps. Before, retargeting needed a humanoid bone map
(`bakeRetargetedClips`) and worked on compiled clips. Now any two `Skeleton`s can be paired by bone
name, for a single pose or a whole clip, and a hierarchy with skeletons can be cloned so the copy
poses independently.

```ts
// before: humanoid rigs only, through the pose lane
const baked = bakeRetargetedClips({ skeleton: sourceBinding, clips }, targetBinding, { hipsScale: "leg-length" });

// after: any skeleton, by bone name
const robotWalk = retargetClip(robot, soldier, walk, {
  getBoneName: (bone) => `mixamorig:${bone.name}`, hip: "mixamorig:Hips", scale: 0.01
});
const twin = cloneSkinnedHierarchy(character);
```

`bakeRetargetedClips` and `cloneSkinned` are unchanged.

## Second pass (s06b): morph target influences on scene meshes; unlit morph shader on WebGPU

Nothing changes for existing apps on WebGL2. A scene `Mesh` gains `morphTargetInfluences`,
`morphTargetDictionary`, `updateMorphTargets`, `setMorphTargetInfluence` and
`getMorphTargetInfluence`, and an animation mixer can drive the weights by target name.

```ts
// before: weights were an unnamed array on the renderable
mesh.renderable.morphWeights[1] = 0.8;

// after
mesh.updateMorphTargets(["smile", "blink"]);
mesh.setMorphTargetInfluence("blink", 0.8);
mixer.clipAction(blinkClip).play(); // track "face.morphTargetInfluences[blink]"
```

One visible change on WebGPU: a draw that uses `MorphUnlitMaterial` (the low-level unlit morph
material of `@aura3d/rendering`) drew nothing, because its WGSL shader did not compile. It now
draws. Scenes built with `createAuraApp` and `material.*` did not use that shader.

## Second pass (s06b): cube camera on WebGPU

Nothing changes on WebGL2. On the WebGPU back end `cubeCamera.update(items)` throws, because that
back end cannot read pixels back synchronously. `updateAsync` does the same capture on both back
ends.

```ts
// before: WebGL2 only
probe.update(items);

// after: both back ends
await probe.updateAsync(items);
```

The stereo pair and the array camera need no change: they render the same picture on both back
ends.

## Second pass (s06b): every control shares one base class; fly and first-person controls bind to an element

Existing code keeps working: every method, option and default of the six controls is unchanged.
What is new:

- `FlyControls`, `FirstPersonControls`, `PointerLockControls`, `ArcballControls`,
  `TransformControls` and `DragControls` now extend `Controls`, so they all have `object`,
  `domElement`, `enabled`, `connect(element)`, `disconnect()`, `dispose()` and
  `addEventListener(type, listener)`.
- `FlyControls` and `FirstPersonControls` take an `element` option. With it they read the keyboard
  and the pointer themselves and `update(deltaSeconds)` applies them. Without it nothing is
  attached and `applyInput(snapshot, deltaSeconds)` drives them as before.

```ts
// before: build an input snapshot yourself every frame
const input = new InputSystem(canvas);
fly.applyInput(input.update(), deltaSeconds);
input.endFrame();

// after
const fly = new FlyControls(cameraAdapter, { element: canvas, movementSpeed: 6 });
fly.update(deltaSeconds);
```

- `TransformControls` dispatches `change`, `objectChange`, `dragging-changed`, `mouseDown` and
  `mouseUp`, has a `dragging` property, and with the `rayFromPointer` option and `connect(element)`
  handles the pointer itself.
- `DragControls` can be connected after construction with `connect(element)`.

Things an existing app may notice:

- `PointerLockControls` listeners now receive `{ type, target }` (they received `{ type }`), like
  every other control.
- `TransformControls.object` is `null` while nothing is attached, as before. A subclass that
  declared its own `connect`, `disconnect`, `update`, `domElement` or `dispatchEvent` member on one
  of the six controls now overrides the base class member of that name.
- `ArcballControls` dispatches `change` when `rotate`, `pan`, `dolly`, `roll`, a pointer drag or a
  damped `update` moves the camera. It dispatched nothing before.

## Second pass (s06b): a transform gizmo drag keeps the object under the pointer

An app that drives `TransformControls` with `pointerDown`, `pointerMove`, `pointerUp` in translate
mode will see a change. Before, a drag made of several `pointerMove` calls moved the object less
than the pointer travelled: each move was measured from the gizmo's origin, which had already
moved with the object. A drag from 0.6 to 4.6 along X in four moves left the object at 1.6. It now
ends at 4.0, the pointer's travel. A drag made of a single `pointerMove` gives the same result as
before, and rotate and scale drags are unchanged.

No code change is needed. An app that compensated for the lag (for example by re-reading the
object position and calling `place` after each move) can remove that.

