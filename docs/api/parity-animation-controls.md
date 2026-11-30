# Animation mixer, actions and camera controls

This page covers the animation and camera-control capabilities added for parity with three.js r187.
Animation lives in `@aura3d/animation`, controls in `@aura3d/controls`. Every default described as
"unchanged" behaves exactly as it did before these additions.

All of this is CPU-side and does not depend on the rendering backend.

## Animation

### Play a clip on an object

Give the mixer a `root`. Track names are resolved against it (`"arm.rotation"`, `".opacity"`,
`"hand.position[y]"`) and the sampled values are written straight to the object.

```ts
import { AnimationClip, AnimationMixer, NumberKeyframeTrack } from "@aura3d/animation";

const door = { name: "door", angle: 0 };
const open = new AnimationClip({ name: "open", tracks: [NumberKeyframeTrack(".angle", [0, 1], [0, 90])] });

const mixer = new AnimationMixer(undefined, { root: door });
const action = mixer.clipAction(open); // created once, starts stopped
action.setLoop("once").play();
action.clampWhenFinished = true;

mixer.update(0.5); // door.angle === 45
mixer.update(1);   // door.angle === 90 and stays there
```

`mixer.clipAction(clip)` returns the same action every time for the same clip and root, so its
weight, loop mode and time persist. `mixer.existingAction(clip)` returns it without creating one.
A clip can also be named: `mixer.clipAction("open")` looks the name up in `root.animations`.

The root can be an `Object3D`, `Group` or `Mesh` from `@aura3d/scene` (the node types that expose
`position`, `quaternion` and `scale`), and clips loaded from glTF play on it as they are: `translation`, `rotation` and `weights` tracks drive the node's `position`, `quaternion` and
`morphTargetInfluences`, and node names that contain `:` or `/` (`mixamorig:Hips`) are found by
their full name. Tracks that match nothing under the root are listed in
`mixer.snapshot().applyErrors`.

A mixer without a `root` still works as before: it reports values through `mixer.getValue(target)`
and the `setAnimationValue` callback of its target.

### Animate one part of a hierarchy

Pass a second argument to bind an action to a sub-tree. Each root gets its own action.

```ts
const left = { name: "left", lift: 0 };
const right = { name: "right", lift: 0 };
const body = { name: "body", children: [left, right] };
const raise = new AnimationClip({ name: "raise", tracks: [NumberKeyframeTrack(".lift", [0, 1], [0, 10])] });

const mixer = new AnimationMixer(undefined, { root: body });
mixer.clipAction(raise, left).play();
mixer.update(0.5); // left.lift === 5, right.lift === 0
```

### Share one animation across several objects

```ts
import { AnimationObjectGroup } from "@aura3d/animation";

const group = new AnimationObjectGroup(left, right);
const mixer = new AnimationMixer(undefined, { root: group });
mixer.clipAction(raise).play();
mixer.update(0.5); // both lift values are 5
```

### Fade in, fade out, cross-fade

A fade scales the action's effective weight and leaves `action.weight` alone.

```ts
const walk = mixer.clipAction(walkClip).play();
const run = mixer.clipAction(runClip);

walk.fadeIn(0.3);              // 0 -> weight over 0.3 s
walk.fadeOut(0.3);             // weight -> 0, then the action is disabled
walk.stopFading();             // cancel a running fade

// Cross-fade: the two effective weights always sum to 1 and reach 0 and 1 at the duration.
walk.crossFadeTo(run.reset().play(), 0.4);

// With time warp the two playback rates are blended as well, so clips of different length
// stay in step during the transition.
run.crossFadeTo(walk.reset().play(), 0.4, true);
```

`run.crossFadeFrom(walk, 0.4)` is the same transition named from the incoming action. A faded-out
action has `enabled === false`; call `reset()` (or `fadeIn`) before reusing it.

### Weight and time scale

| Call | Effect |
|---|---|
| `action.setWeight(w)` / `action.weight` | Nominal blend weight |
| `action.getEffectiveWeight()` | Weight after fades, 0 when `enabled` is false |
| `action.setEffectiveWeight(w)` | Set the weight, enable the action, cancel any fade |
| `action.setTimeScale(s)` / `action.timeScale` | Playback rate, negative plays backwards |
| `action.getEffectiveTimeScale()` | Rate right now: 0 when paused, interpolated during a warp |
| `action.setEffectiveTimeScale(s)` | Set the rate and cancel any warp |
| `action.setDuration(seconds)` | Choose the rate so one pass takes `seconds` |
| `action.warp(from, to, seconds)` | Ramp the rate |
| `action.halt(seconds)` | Decelerate to a standstill, then pause |
| `action.stopWarping()` | Cancel a warp or halt |
| `action.syncWith(other)` | Copy another action's playhead and rate |
| `action.startAt(mixer.time + 0.5)` | Hold the first frame until that mixer time |
| `action.enabled = false` | Mute the action without losing its playhead |
| `action.isRunning()` / `action.isScheduled()` | Is the playhead advancing / has `play()` been called |
| `action.getClip()` / `getMixer()` / `getRoot()` | What the action plays, its mixer, the object it writes to |

### Loop modes and events

```ts
action.setLoop("once");          // one pass, then finished
action.setLoop("repeat", 3);     // three passes
action.setLoop("pingpong");      // forwards, backwards, forwards...
action.clampWhenFinished = true; // keep the last frame applied after finishing

mixer.addEventListener("loop", event => console.log(event.action.clip.name, event.loopDelta));
mixer.addEventListener("finished", event => console.log(event.action.clip.name, event.direction));
```

### Additive actions and reference frames

An additive action is added on top of the blended result, scaled by its weight. Make the clip
relative to a reference frame first.

```ts
import { makeClipAdditive } from "@aura3d/animation";

mixer.clipAction(walkClip).play();
const lean = mixer.clipAction(makeClipAdditive(leanClip)); // offsets from the clip's first frame
lean.blendMode = "additive";
lean.setWeight(0.5).play();
```

An action created for a clip from `makeClipAdditive` is additive already, so the `blendMode` line
above is only needed for clips you built as offsets yourself.
`mixer.clipAction(clip, root, "additive")` sets the blend mode when the action is created.

### Flat starts and ends for smooth tracks

Tracks built with `"smooth"` interpolation normally leave and reach their end keys at the slope of
the adjoining segment. Set either flag to shape the ends per loop: flat (`true`) or zero curvature
(`false`) where the clip really starts or ends, continuous across a repeat seam, and flat at both
ends in ping-pong.

```ts
const track = NumberKeyframeTrack("door.angle", [0, 1, 2], [0, 60, 90], "smooth");
const clip = new AnimationClip({ name: "ease", tracks: [track] });
const action = mixer.clipAction(clip).setLoop("once");
action.zeroSlopeAtStart = true;
action.zeroSlopeAtEnd = true;
action.play();

// The same endings are available when sampling a track directly.
const eased = track.sample(0.1, { start: "zero-slope", end: "zero-curvature" });
```

Left unset, both flags leave sampling as it was.

### Edit tracks and clips

Tracks and clips are immutable: each edit returns a new one.

```ts
const track = NumberKeyframeTrack("door.angle", [0, 1, 2, 3], [0, 0, 0, 90]);

track.times;                       // [0, 1, 2, 3]
track.values;                      // [0, 0, 0, 90]
track.shift(0.5);                  // every key 0.5 s later
track.scale(2);                    // half speed; spline tangents are rescaled to keep the shape
track.trim(1, 3);                  // keys from 1 s to 3 s
track.optimize();                  // drops keys that do not change the curve: keys at 0, 2, 3
track.setInterpolation("step");    // "step", "linear", "smooth", "cubicspline" or "bezier"
track.getInterpolation();          // "linear"
track.validate();                  // can this track be sampled?
track.clone();

const clip = new AnimationClip({ name: "open", duration: 5, tracks: [track] });
clip.optimize();
clip.validate();
clip.resetDuration();              // duration becomes 3, the end of the last key
clip.trim();                       // keep only keys inside the duration
clip.clone();
AnimationClip.findByName([clip], "open");
AnimationClip.parse(clip.toJSON());
```

The same operations are exported as functions: `shiftTrack`, `scaleTrack`, `trimTrack`,
`optimizeTrack`, `setTrackInterpolation`, `validateTrack`, `cloneTrack`, `findClipByName`,
`optimizeClip`, `validateClip`, `resetClipDuration`, `trimClipTracks`, `cloneClip`.

### Clips from morph targets

A list of morph targets becomes a flip-book clip: each target fades up to 1 as the previous one
fades out. Targets whose names end in a number are grouped into one clip per name.

```ts
import { AnimationClip } from "@aura3d/animation";

const face = { name: "face", morphTargetDictionary: { open: 0, half: 1, shut: 2 }, morphTargetInfluences: [0, 0, 0] };
const blink = AnimationClip.createFromMorphTargetSequence("blink", [{ name: "open" }, { name: "half" }, { name: "shut" }], 12);
new AnimationMixer(undefined, { root: face }).clipAction(blink).play();

// walk_001, walk_002, run_001, run_002 ... -> clips named "walk" and "run"
const clips = AnimationClip.createClipsFromMorphTargetSequences(
  [{ name: "walk_001" }, { name: "walk_002" }, { name: "run_001" }, { name: "run_002" }], 24);
```

### Ready-made clips

```ts
import { AnimationClipCreator } from "@aura3d/animation";

const spin = AnimationClipCreator.createRotationAnimation(4, "y");        // one turn in 4 s
const stretch = AnimationClipCreator.createScaleAxisAnimation(1, "y");    // 1 -> 2 along Y
const pulse = AnimationClipCreator.createPulsationAnimation(2, 0.25);     // scale 1 <-> 1.25
const shake = AnimationClipCreator.createShakeAnimation(1, [0.2, 0.1, 0]);
const blinkOff = AnimationClipCreator.createVisibilityAnimation(0.5);
const flash = AnimationClipCreator.createMaterialColorAnimation(2, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
```

Each clip animates the object it is played on, so pass that object as the root:
`mixer.clipAction(spin, propellerNode).play()`. An `Object3D`, `Group` or `Mesh` from
`@aura3d/scene` works as a root.

### Keyframes from plain data

```ts
import { flattenJSON, VectorKeyframeTrack } from "@aura3d/animation";

const keys = [{ time: 0, pos: [0, 0, 0] }, { time: 1, pos: [1, 2, 3] }];
const times: number[] = [];
const values: number[] = [];
flattenJSON(keys, times, values, "pos");
const moved = VectorKeyframeTrack("hand.position", times, values);
```

### Skeletons

```ts
import { Skeleton } from "@aura3d/animation";

const skeleton = new Skeleton([
  { name: "shoulder", parentIndex: -1, translation: [0, 1.4, 0] },
  { name: "elbow", parentIndex: 0, translation: [0, -0.3, 0] }
]);

skeleton.calculateInverses();                 // the current pose becomes the bind pose
const elbow = skeleton.getBoneByName("elbow");
const joint = skeleton.getBoneIndex("elbow"); // the joint number used by skin weights

if (elbow) elbow.rotation = [0.38, 0, 0, 0.92]; // animate...
skeleton.pose();                              // ...and return to the bind pose

const { data, size } = skeleton.computeBoneTexture(); // palette as RGBA float texels, size x size
const twin = skeleton.clone();                // an independent copy in the same pose
```

### Stop, jump and release

```ts
mixer.stopAllAction();        // stop every action; root-bound properties get their own value back
mixer.setTime(1.5);           // rewind everything and advance to 1.5 s
console.log(mixer.time);      // seconds advanced, scaled by mixer.timeScale

mixer.uncacheAction(raise, left); // forget one action
mixer.uncacheClip(raise);         // forget the clip's actions on every root
mixer.uncacheRoot(left);          // forget a root's actions and its property bindings
```

When an action stops or is forgotten, each property it drove returns to the value the object held
before the action started.

## Orbit controls

### Bind to a canvas

Pass `element` and the controls add their own pointer, wheel, touch and context-menu listeners.
Call `update(deltaSeconds)` once per frame when damping or auto-rotate is on.

```ts
import { OrbitControls, createSceneCameraControlAdapter } from "@aura3d/controls";
import { PerspectiveCamera } from "@aura3d/scene";

const camera = new PerspectiveCamera({ aspect: canvas.width / canvas.height });
camera.transform.setPosition(0, 2, 8);

const controls = new OrbitControls(createSceneCameraControlAdapter(camera), {
  element: canvas,
  enableDamping: true,
  dampingFactor: 0.08
});

controls.addEventListener("change", () => draw()); // also "start" and "end"

function frame(deltaSeconds: number): void {
  controls.update(deltaSeconds);
  draw();
}
```

`controls.connect(element)` and `controls.disconnect()` attach and detach later;
`controls.dispose()` removes everything. Without an element the controls are driven with
`controls.applyInput(snapshot, deltaSeconds)` as before.

### Options

Every option can be passed to the constructor and changed later as a property.

```ts
controls.autoRotate = true;
controls.autoRotateSpeed = 2;            // one orbit every 30 s; negative reverses

controls.minAzimuthAngle = -Math.PI / 4; // horizontal limits
controls.maxAzimuthAngle = Math.PI / 4;
controls.minPolarAngle = Math.PI / 6;    // vertical limits, measured from straight above
controls.maxPolarAngle = Math.PI / 2;

controls.minDistance = 2;                // perspective cameras
controls.maxDistance = 40;
controls.minZoom = 0.5;                  // orthographic cameras
controls.maxZoom = 8;

controls.enableDamping = true;
controls.dampingFactor = 0.08;

controls.panMode = "screen";             // "world-xy" (default), "ground" or "screen"
controls.zoomToCursor = true;

controls.enableRotate = true;
controls.enableZoom = true;
controls.enablePan = true;
controls.enabled = true;

controls.rotateSpeed = 0.005;            // radians per pixel
controls.zoomSpeed = 1;
controls.panSpeed = 0.002;

controls.cursorStyle = "grab";           // grab / grabbing cursor over the element; default "auto"
```

For a scene whose up axis is not +Y, pass `up` when creating the controls. The polar angle is
then measured from that axis and the camera turns around it.

```ts
const zUpControls = new OrbitControls(createSceneCameraControlAdapter(camera), { element: canvas, up: { x: 0, y: 0, z: 1 } });
```

The constructor option names for the polar limits are `minPolar` and `maxPolar`. The default
upper polar limit stays at `0.37 * Math.PI`; pass `maxPolar: Math.PI` to orbit below the target.

### Mouse buttons and touches

```ts
controls.mouseButtons.left = "pan";      // "rotate", "dolly", "pan" or null
controls.mouseButtons.middle = "dolly";
controls.mouseButtons.right = "rotate";

controls.touches.one = "pan";            // "rotate", "pan" or null
controls.touches.two = "dolly-rotate";   // "dolly-pan", "dolly-rotate" or null
```

A button mapped to `"rotate"` pans while Shift, Ctrl or Meta is held.

### Keys

```ts
controls.listenToKeyEvents(window);      // arrow keys pan; with Shift, Ctrl or Meta they rotate
controls.keyPanSpeed = 20;               // pixels per key press
controls.keyRotateSpeed = 10;
Object.assign(controls.keys, { left: "KeyA", up: "KeyW", right: "KeyD", bottom: "KeyS" });
controls.stopListenToKeyEvents();

controls.handleKeyDown("ArrowLeft");     // apply one key press yourself
```

Do not call `listenToKeyEvents` in an app whose own input service maps the same keys.

### Target, cursor, save and reset

```ts
controls.target.y = 1.2;                 // the point the camera orbits
controls.update();

controls.cursor.x = 0;                   // keep the target within a sphere around the cursor
controls.maxTargetRadius = 10;

controls.saveState();
controls.reset();                        // back to the saved view
controls.target0;                        // the saved target; also position0 and zoom0
```

### Map controls

`MapControls` is the same class with map defaults: the left button pans on the ground plane, the
right button rotates, the middle button and the wheel dolly, one finger pans.

```ts
import { MapControls } from "@aura3d/controls";

const map = new MapControls(createSceneCameraControlAdapter(camera), { element: canvas });
```

## Cameras

### Zoom and view helpers on the perspective camera

`zoom` magnifies the picture without changing the field of view you set. The helpers report what
the current projection really shows, including zoom, lens shift and a view offset.

```ts
import { PerspectiveCamera } from "@aura3d/scene";

const lens = new PerspectiveCamera({ fovYRadians: Math.PI / 2, aspect: 2, zoom: 2 });

lens.getEffectiveFOV();               // 2 * atan(0.5): the field of view after zoom
const [width, height] = lens.getViewSize(5);   // size of the visible rectangle 5 units ahead
const { min, max } = lens.getViewBounds(5);    // its corners, in the camera's own space

lens.zoom = 1;                        // change it later, then refresh the matrices
lens.updateCameraMatrices();
```

Film gauge, focal length, lens shift and view offsets are unchanged: `getFilmWidth()`,
`getFilmHeight()`, `getFocalLength()`, `setFocalLength(mm)`, `setViewOffset(...)`,
`clearViewOffset()`. The orthographic camera already had `zoom`.

### Several cameras in one picture

`createArrayCamera` takes cameras and the fraction of the picture each one fills (origin
bottom-left) and turns them into pixel views for the renderer: split screen, picture-in-picture,
a grid of viewpoints. Each camera gets the aspect of its own rectangle.

```ts
import { createArrayCamera, PerspectiveCamera } from "@aura3d/scene";

const overview = new PerspectiveCamera();
const closeUp = new PerspectiveCamera();
overview.transform.setPosition(0, 6, 12);
closeUp.transform.setPosition(0, 1, 3);

const split = createArrayCamera([
  { id: "overview", camera: overview, viewport: { x: 0, y: 0, width: 1, height: 1 } },
  { id: "close-up", camera: closeUp, viewport: { x: 0.7, y: 0.7, width: 0.3, height: 0.3 } } // inset, top right
]);

stereoRenderer.render({ source: stereoItems, views: split.views(960, 540) });
```

`split.cameras` is a plain list: add, remove or replace entries and call `views(...)` again.
Later views are drawn over earlier ones where they overlap. In a declarative scene,
`cameras.array({ cameras: [...] })` from `@aura3d/engine` does the same for scene cameras.

### Cube camera

`createCubeCamera` puts six cameras at one point, looking along the six axes with a 90 degree
lens, and renders the scene into the faces of a cube texture. Use it as live surroundings for a
reflective object.

```ts
import { createCubeCamera } from "@aura3d/rendering";

declare const mirrorBall: RenderItem;

const probe = createCubeCamera(stereoRenderer, { position: [0, 1, 0], resolution: 256, near: 0.1, far: 100 });

probe.update(stereoItems);          // six renders; leave the reflecting object out of the list
stereoRenderer.render({
  renderItems: [mirrorBall, ...stereoItems],
  environmentLighting: probe.environmentLighting,
  cameraPolicy: "auto-frame"
});

probe.position = [2, 1, 0];         // move it, then update again
probe.update(stereoItems);
probe.texture;                      // the cube texture, six faces in the order +X -X +Y -Y +Z -Z
probe.renderTargets;                // the six face targets
probe.dispose();
```

`update` returns how many faces changed since the last capture, so a static scene can skip
re-rendering its reflections. In a declarative scene, `cameras.cube({ name, resolution })` from
`@aura3d/engine` with `envMap: { cubeCamera: name }` on a material does the same.

### Stereo pair

`createStereoCamera` gives a left and a right eye camera that follow one main camera. Objects at
the focus distance land on the same spot in both pictures; nearer and farther objects shift in
opposite directions.

```ts
import { createStereoCamera } from "@aura3d/scene";
import { Renderer, type RenderItem } from "@aura3d/rendering";

declare const stereoRenderer: Renderer;
declare const stereoItems: readonly RenderItem[];

const stereo = createStereoCamera({ eyeSeparation: 0.064, focus: 10 });
stereo.update(camera);           // call again whenever the main camera moves

// One frame, each eye in its own half of a 960 x 540 canvas.
stereoRenderer.render({
  source: stereoItems,
  views: [
    { id: "left", camera: stereo.left, viewport: { x: 0, y: 0, width: 480, height: 540 } },
    { id: "right", camera: stereo.right, viewport: { x: 480, y: 0, width: 480, height: 540 } }
  ]
});
```

`stereo.eyeSeparation`, `stereo.focus` and `stereo.aspect` can be changed between updates. Leave
`focus` out to use the main camera's own `camera.focus` (default 10). Set the main camera's
aspect to the aspect of one eye's viewport, or keep the full canvas aspect and pass
`aspect: 0.5` for a side-by-side layout.

In a declarative scene, `cameras.stereo({ eyeSeparation, focus, layout })` from `@aura3d/engine`
does the same for the scene camera.

### Frame a rectangle (portals, mirrors, screens)

`frameCorners` aims a camera so its picture is exactly a world-space rectangle seen from the
camera's position. The camera turns to face the rectangle and gets an off-axis projection.

```ts
import { createCornerFramedCamera, frameCorners } from "@aura3d/scene";

const portalCamera = createCornerFramedCamera({ near: 0.05, far: 100 });
portalCamera.transform.setPosition(0.7, 1.6, 3);

// Bottom-left, bottom-right and top-left corners of the portal, in world space.
frameCorners(portalCamera, [-1, 0, 0], [1, 0, 0], [-1, 2, 0]);

// Pass true to put the near plane on the rectangle, so nothing in front of the portal is drawn.
frameCorners(portalCamera, [-1, 0, 0], [1, 0, 0], [-1, 2, 0], true);
```

Call it again whenever the viewer or the rectangle moves. The corners must wind
counter-clockwise as seen from the camera.

## Pointer-lock controls

```ts
import { PointerLockControls } from "@aura3d/controls";

const walk = new PointerLockControls(createSceneCameraControlAdapter(camera), { element: canvas });
canvas.addEventListener("click", () => walk.lock());   // must be called from a user gesture

walk.addEventListener("lock", () => console.log("locked"));
walk.addEventListener("unlock", () => console.log("released"));
walk.addEventListener("change", () => draw());          // the view direction changed

walk.pointerSpeed = 0.5;              // half as sensitive
walk.minPolarAngle = Math.PI / 4;     // limit how far the view tilts up...
walk.maxPolarAngle = Math.PI * 0.75;  // ...and down

walk.moveForward(0.1);                // walk along the view direction, on the ground plane
walk.moveRight(0.1);                  // side-step
const aim = walk.getDirection();      // unit view vector
if (walk.isLocked) walk.unlock();
```

Each frame, feed input with `walk.applyInput(snapshot, deltaSeconds)` as before: mouse movement
turns the view and W, A, S, D walk.

## First-person and fly controls

```ts
import { FirstPersonControls, FlyControls } from "@aura3d/controls";

const stroll = new FirstPersonControls(createSceneCameraControlAdapter(camera), {
  moveSpeed: 2,
  autoForward: false,       // true: walk ahead without holding a key
  lookVertical: true,       // false: turn left and right only
  constrainVertical: true,  // keep the tilt between verticalMin and verticalMax
  verticalMin: Math.PI / 3,
  verticalMax: Math.PI * 2 / 3,
  heightSpeed: true,        // move faster the higher the camera is
  heightCoef: 0.5,
  heightMin: 0,
  heightMax: 20
});
stroll.autoForward = true;  // every option is also a property

const fly = new FlyControls(createSceneCameraControlAdapter(camera), {
  movementSpeed: 4,
  rollSpeed: 0.5,           // radians per second on R (roll left) and F (roll right)
  dragToLook: false,        // turn on every pointer movement, not only while a button is held
  autoForward: true
});
```

Both are driven with `applyInput(snapshot, deltaSeconds)`. All of these options default to the
behaviour the controls had before.

## Writing a control

`Controls` is the base class: the controlled `object`, the `domElement`, an `enabled` switch,
`connect` / `disconnect` / `dispose` and typed events.

```ts
import { Controls, type ControlsElementLike } from "@aura3d/controls";

class SpinControls extends Controls<{ rotationY: number }, "change"> {
  private readonly onMove = (event: { movementX: number }): void => {
    if (!this.enabled || !this.object) return;
    this.object.rotationY += event.movementX * 0.01;
    this.dispatchEvent("change");
  };
  protected onConnect(element: ControlsElementLike): void {
    element.addEventListener("pointermove", this.onMove);
  }
  protected onDisconnect(element: ControlsElementLike): void {
    element.removeEventListener("pointermove", this.onMove);
  }
}

const spin = new SpinControls({ rotationY: 0 });
spin.connect(canvas);
```
