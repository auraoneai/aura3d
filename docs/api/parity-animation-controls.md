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
track.trim(1, 3);                  // keys from 1 s to 3 s; a range with no key keeps the last key before it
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

### Interpolation modes by name

Every place that takes an interpolation mode takes the string or the named constant; they are the
same value.

```ts
import { InterpolateDiscrete, InterpolateLinear, InterpolateSmooth, InterpolateBezier, InterpolationModes } from "@aura3d/animation";
import { NumberKeyframeTrack, interpolationModeFromCode, interpolationModeToCode } from "@aura3d/animation";

const held = NumberKeyframeTrack("lamp.on", [0, 1], [0, 1], InterpolateDiscrete);       // "step"
const line = NumberKeyframeTrack("door.angle", [0, 1], [0, 90], InterpolateLinear);     // "linear"
const curve = NumberKeyframeTrack("door.angle", [0, 1, 2], [0, 90, 0], InterpolateSmooth);
InterpolateBezier;                 // "bezier"
InterpolationModes.CubicSpline;    // "cubicspline", the glTF spline

interpolationModeFromCode(2301);   // "linear": reads the numeric constants three.js clip JSON stores
interpolationModeToCode("smooth"); // 2302
```

### A custom curve between keyframes

`track.withInterpolant(fn)` returns a track whose values between keyframes come from `fn` and not
from the keyframes' modes. `fn` receives the two keyframes around the sample time, the position
`t` between them (0 to 1), the sample time, the segment index and the whole track. At keyframes and
beyond the ends the keyframe value is returned unchanged.

```ts
import { NumberKeyframeTrack, averagedSlopeInterpolant, type TrackInterpolant } from "@aura3d/animation";

const easeIn: TrackInterpolant<number> = ({ from, to, t }) => from.value + (to.value - from.value) * t * t;
const door = NumberKeyframeTrack("door.angle", [0, 2], [0, 8]).withInterpolant(easeIn);
door.sample(0.5);                  // 0.5: t is 0.25, squared is 0.0625, times 8
door.interpolant === easeIn;       // true
door.withInterpolant(undefined);   // back to the keyframes' modes

// Ready-made: the cubic curve three.js draws for InterpolateSmooth, also on uneven keyframes.
const lift = NumberKeyframeTrack("lift.height", [0, 1, 3], [0, 2, 3]).withInterpolant(averagedSlopeInterpolant());
lift.sample(2);                    // 2.6875
// End shapes use the same names as track.sample(time, endings).
const flatEnds = lift.withInterpolant(averagedSlopeInterpolant({ start: "zero-slope", end: "zero-slope" }));
```

The built-in `"smooth"` mode and `averagedSlopeInterpolant()` give the same curve between evenly
spaced keyframes. On unevenly spaced keyframes `"smooth"` weights the slopes on the two sides of a
keyframe by their duration, and `averagedSlopeInterpolant()` weights them equally, which is the
three.js curve. With no ending given, both leave an end keyframe at the slope of the straight line
to its neighbour (three.js calls that default `ZeroCurvatureEnding`). `"zero-slope"` here is flat at
both ends; three.js r187 is flat at the start only and reaches the last keyframe at half the slope
of the last straight line.

`shift`, `scale`, `trim`, `optimize`, `clone`, `subclip`, `trimClip`, `merge` and `makeClipAdditive`
keep the interpolant; `setInterpolation` replaces it with the chosen mode. Both mixers (the
`AnimationMixer` and the pose mixer behind `AnimationController`) sample through it. A function has
no JSON form: `track.toJSON()` leaves it out, and `action.serialize()` / `mixer.serialize()` throw
for a clip that holds such a track instead of saving a state that would restore a different curve.
A compiled clip sent to the retarget worker is sampled there by its keyframe modes.

### Bezier keyframes with control points in time and value

Animation tools export Bezier curves whose control points have a time as well as a value. Give
them as `time, value` pairs per keyframe and component; the value at a time is found by solving the
curve for that time.

```ts
import { AnimationTrack, BezierKeyframeTrack } from "@aura3d/animation";

// Keys (0 s, 0) and (1 s, 8). Control points: (0.5 s, 0) leaving the first key, (0.5 s, 0) arriving at the second.
const eased = BezierKeyframeTrack("door.angle", [0, 1], [0, 8], {
  inTangents: [0, 0, 0.5, 0],      // the first pair is not used
  outTangents: [0.5, 0, 1, 8]      // the last pair is not used
});
eased.sample(0.5);                 // 1

// The same data on keyframes: control times are fractions of their segment.
const sameCurve = new AnimationTrack<number>({ target: "door.angle", valueType: "scalar", keyframes: [
  { time: 0, value: 0, interpolation: "bezier", outTangent: 0, outTangentTime: 0.5 },
  { time: 1, value: 8, inTangent: 0, inTangentTime: 0.5 }
] });
```

A `bezier` keyframe without control times keeps its earlier meaning: the control values are blended
at the plain fraction of the segment.

### Morph target influences on a mesh

A scene `Mesh` holds one weight per morph target. `updateMorphTargets` declares the targets;
`morphTargetInfluences` is the array the renderer reads, `morphTargetDictionary` maps names to
indices, and each mesh (and each clone) has its own weights.

```ts
import { AnimationClip, AnimationMixer, NumberKeyframeTrack } from "@aura3d/animation";
import { Mesh } from "@aura3d/scene";

const face = new Mesh({ name: "face", renderable: { geometry: "face-geometry", material: "skin" } });
face.updateMorphTargets(["smile", "blink"]);     // names in geometry order
face.morphTargetDictionary;                      // { smile: 0, blink: 1 }
face.setMorphTargetInfluence("smile", 0.8);
face.morphTargetInfluences;                      // [0.8, 0]
face.morphTargetInfluences![1] = 1;              // by index

// A clip drives one influence by name or index, or all of them with a "weights" track.
const mixer = new AnimationMixer(undefined, { root: face });
const blink = new AnimationClip({ name: "blink", tracks: [
  NumberKeyframeTrack("face.morphTargetInfluences[blink]", [0, 0.1, 0.2], [0, 1, 0])
] });
mixer.clipAction(blink).play();
mixer.update(0.05);                              // face.morphTargetInfluences[1] === 0.5
```

Geometry morph targets are offsets from the base shape. Targets authored as complete shapes are
converted once with `morphTargetsToRelative`; `morphTargetsToAbsolute` goes the other way.

```ts
import { morphTargetsToRelative } from "@aura3d/rendering";

const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
const wideShape = { name: "wide", positions: [0, 0, 0, 3, 0, 0, 0, 1, 0] };
const [wide] = morphTargetsToRelative({ positions }, [wideShape]);
wide!.positions;                                 // [0, 0, 0, 2, 0, 0, 0, 0, 0]
```

On a model loaded with `model(assets.x)` the same weights are set by name on the runtime node:
`node.morphInfluence("smile", 0.8)`, `node.setMorphTargets({ smile: 0.8 })`,
`node.morphTargetDictionary()`.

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

### Retarget a pose or a clip to another skeleton

`retargetPose` copies a pose between skeletons with different proportions: each matched bone takes
the source bone's orientation, so joint angles are kept, and the target keeps its own bone lengths.
`retargetClip` does the same for every sample of a clip and returns a new clip for the target.

```ts
import { AnimationClip, Skeleton, retargetClip, retargetPose, poseSkeletonFromClip } from "@aura3d/animation";

declare const soldier: Skeleton;                 // bones named "mixamorig:Hips", "mixamorig:LeftArm", ...
declare const robot: Skeleton;                   // bones named "Hips", "LeftArm", ...
declare const walk: AnimationClip;               // tracks "mixamorig:Hips.rotation", ...

const options = {
  getBoneName: (bone: { name: string }) => `mixamorig:${bone.name}`, // or names: { Hips: "mixamorig:Hips", ... }
  hip: "mixamorig:Hips",                         // the source bone whose position is copied
  scale: 0.01                                    // the soldier is in centimetres, the robot in metres
};

retargetPose(robot, soldier, options);           // the robot stands the way the soldier stands now
const robotWalk = retargetClip(robot, soldier, walk, options); // tracks "Hips.translation", "Hips.rotation", ...
poseSkeletonFromClip(robot, robotWalk, 0.4);     // put the robot in the clip's pose at 0.4 s
```

Other options: `hipInfluence` (per-axis factor on the hip position, `[1, 0, 1]` drops vertical
motion), `hipPosition` (an offset), `preserveBonePositions: false` (copy the source's bone offsets
too), `localOffsets` (an extra rotation per target bone, for rigs whose bones point along different
axes at rest), and for clips `fps`, `trim: [start, end]` and `useFirstFramePosition`. A target bone
without a match keeps its local transform and follows its parent.

`retargetClip` samples the clip. By default it takes as many samples as the clip's densest track
has keyframes, which puts them on the keyframes of an evenly keyed clip; the result is then exact
between samples too. With an explicit `fps` that does not land on the keyframes the result is exact
at its own samples and cuts the corner at each keyframe of the source.

### Clone a skinned hierarchy

`cloneSkinnedHierarchy` copies a hierarchy and gives every skinned node of the copy its own
skeleton, so the copy can be posed without moving the original. Scene nodes are cloned with their
own `clone()`; plain objects are copied. `parallelTraverse` visits a hierarchy and its copy together.

```ts
import { Skeleton, cloneSkinnedHierarchy, parallelTraverse } from "@aura3d/animation";

const skeleton = new Skeleton([{ name: "root", parentIndex: -1 }, { name: "head", parentIndex: 0, translation: [0, 1, 0] }]);
const character = { name: "character", children: [{ name: "body", skeleton }] };

const twin = cloneSkinnedHierarchy(character);
twin.children[0]!.skeleton.bones[1]!.translation = [0, 2, 0]; // the original's head stays at 1
parallelTraverse(character, twin, (original, copy) => console.log(original.name, "->", copy.name));
```

The same four functions are grouped as `SkeletonUtils.clone`, `.retarget`, `.retargetClip` and
`.parallelTraverse`. For characters loaded through `model(assets.x)`, `cloneSkinned` on
`@aura3d/engine` remains the way to make independent copies that share GPU resources.

### Inverse kinematics on a skeleton

`CcdIkSolver` turns the joints of a chain so that one bone (the effector) reaches a target. Each
pass visits the links from the one nearest the effector towards the root. Only `bone.rotation` of
the links is written, so bone lengths never change.

```ts
import { CcdIkSolver, Skeleton } from "@aura3d/animation";

const skeleton = new Skeleton([
  { name: "upperArm", parentIndex: -1 },
  { name: "forearm", parentIndex: 0, translation: [0, 1, 0] },
  { name: "hand", parentIndex: 1, translation: [0, 1, 0] },
  { name: "goal", parentIndex: -1, translation: [1.1, 0.8, 0.4] }
]);

const solver = new CcdIkSolver(skeleton, [{
  effector: "hand",
  target: "goal",                                  // a bone, or a point such as [1.1, 0.8, 0.4]
  links: [
    { bone: "forearm", hinge: [1, 0, 0] },         // an elbow: turns about its own X axis only
    { bone: "upperArm", rotationMin: [-1.5, -1.5, -1.5], rotationMax: [1.5, 1.5, 1.5] }
  ],
  iterations: 20,                                  // passes per update (default 1)
  maxAngle: 0.5,                                   // largest turn of one joint in one pass, radians
  tolerance: 0.001                                 // stop once the hand is this close
}]);

const [result] = solver.update();                  // call after the animation mixer, before skinning
result.reached;                                    // true when the hand is within the tolerance
result.distance;                                   // how far it still is
solver.chains[0]!.target = [0.2, 1.5, 0];          // move the target, then update again
solver.update(0.5);                                // half-way between the current pose and the solved pose
solver.describe();                                 // joints, effectors, targets and segments, for drawing the chain
```

Positions are in the skeleton's own space, the space `skeleton.boneWorldPositions()` reports. A
target outside the chain's reach leaves the chain stretched straight at it and `reached` false.
Limits are per link: `hinge` (the joint keeps its angle and takes this axis), `rotationMin` and
`rotationMax` (XYZ Euler angles in radians; a range may cross plus or minus PI) and `enabled: false`
(stop at this link). `minAngle`, `maxAngle` and `blendFactor` are per chain.

On a typed GLB actor the pose-space solver takes the same limits by bone name:
`{ kind: "ccd", chain: ["hip", "knee", "foot"], hinges: { knee: [1, 0, 0] }, rotationMin: { knee: [0, 0, 0] }, rotationMax: { knee: [2.4, 0, 0] }, iterations: 20, iterationCap: 20 }`.
Without `iterationCap` it runs at most 8 passes, as before.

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

Use `filmOffsetMode: "film"` when porting an r187 camera that uses `filmOffset`.
At the near plane, the lens shift is `near * filmOffset / getFilmWidth()` at every zoom level.
Native cameras default to `"frustum"`, which scales the shift with the visible width.
When a camera uses a view offset, the film width comes from the full image aspect.
Orthographic zoom keeps the center of the authored bounds fixed before cropping to a view offset.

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
re-rendering its reflections.

On the WebGPU back end pixels cannot be read back synchronously, so `update` throws there. Use
`updateAsync`, which does the same work on both back ends:

```ts
import { createCubeCamera } from "@aura3d/rendering";

const liveProbe = createCubeCamera(stereoRenderer, { position: [0, 1, 0], resolution: 256 });
const captured = await liveProbe.updateAsync(stereoItems);
captured.changedFaceCount;          // 6 on the first capture
liveProbe.environmentLighting;      // ready to pass to render()
```

In a declarative scene, `cameras.cube({ name, resolution })` from
`@aura3d/engine` with `envMap: { cubeCamera: name }` on a material does the same.
WebGPU captures faces during asynchronous frames. With `frameMode` unset, the app
adopts asynchronous frames when it encounters the cube camera. For a manually
stepped app, use `await app.stepAsync(dt)` to wait for capture and presentation.
A binding is published when all six face reads succeed.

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

// Match Three.js r187's field-of-view estimate while keeping foreground objects visible.
frameCorners(portalCamera, [-1, 0, 0], [1, 0, 0], [-1, 2, 0], { estimateViewFrustum: true });

// Place the near plane on the rectangle to clip foreground objects.
frameCorners(portalCamera, [-1, 0, 0], [1, 0, 0], [-1, 2, 0], { clipToRectangle: true });
```

Call it again whenever the viewer or the rectangle moves. The corners must wind
counter-clockwise as seen from the camera. The legacy boolean `true` also clips to the rectangle.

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

Both can be driven with `applyInput(snapshot, deltaSeconds)`, as before. All of these options
default to the behaviour the controls had before.

### Bind fly and first-person controls to a canvas

Pass `element` (or call `connect(element)`) and the control reads the keyboard and the pointer
itself. Call `update(deltaSeconds)` once per frame; it returns `true` and dispatches `change` when
the camera moved or turned.

```ts
import { FirstPersonControls, FlyControls, createSceneCameraControlAdapter } from "@aura3d/controls";

const pilot = new FlyControls(createSceneCameraControlAdapter(camera), { element: canvas, movementSpeed: 6 });
pilot.addEventListener("change", () => draw());

function tick(): void {
  pilot.update(1 / 60);     // W A S D move, Q E descend and climb, R F roll, Shift goes faster
  requestAnimationFrame(tick);
}
tick();

pilot.enabled = false;      // ignore input, drop held keys
pilot.disconnect();         // remove the listeners; connect(canvas) attaches them again
pilot.dispose();

const walker = new FirstPersonControls(createSceneCameraControlAdapter(camera), { element: canvas, moveSpeed: 2 });
walker.update(1 / 60);      // W A S D walk, a left-button drag looks around
```

`FlyControls` looks while the middle or right button is held (every pointer movement with
`dragToLook: false`); `FirstPersonControls` looks while the left button is held. Keys are read from
the window of the element, so the canvas does not need focus. The listeners exist only between
`connect` and `disconnect`.

## One base class for every control

`OrbitControls`, `MapControls`, `TrackballControls`, `FlyControls`, `FirstPersonControls`,
`PointerLockControls`, `ArcballControls`, `TransformControls` and `DragControls` all extend
`Controls`: `object` is what the control changes, `domElement` is the element it listens on (or
`null`), `enabled` switches input off without removing listeners, `connect(element)` and
`disconnect()` attach and remove the listeners, `dispose()` releases everything, and
`addEventListener(type, listener)` returns a function that removes the listener.

```ts
import { ArcballControls, DragControls, OrbitControls, TransformControls, type TransformControlRay } from "@aura3d/controls";
import { Scene } from "@aura3d/scene";

declare const sceneGraph: Scene;
declare const crate: { position: { x: number; y: number; z: number } };
declare function rayThroughPixel(x: number, y: number): TransformControlRay;

const arcball = new ArcballControls(createSceneCameraControlAdapter(camera));
arcball.connect(canvas);
arcball.addEventListener("change", () => draw());

// A gizmo that handles the pointer itself and pauses the camera control while it drags.
const gizmo = new TransformControls({ rayFromPointer: event => rayThroughPixel(event.clientX, event.clientY) });
gizmo.attach(crate as never);
gizmo.connect(canvas);
gizmo.addEventListener("dragging-changed", () => { controls.enabled = !gizmo.dragging; });
gizmo.addEventListener("objectChange", () => draw());

const drag = new DragControls({ camera, root: sceneGraph.root });
drag.connect(canvas);
drag.addEventListener("dragend", () => draw());
```

Events: `change`, `start`, `end` on orbit, map, trackball and arcball controls; `change`, `lock`,
`unlock` on fly, first-person and pointer-lock controls; `change`, `objectChange`,
`dragging-changed`, `mouseDown`, `mouseUp` on `TransformControls`; `dragstart`, `drag`, `dragend`,
`dragcancel`, `hoverenter`, `hoverleave` on `DragControls` (its `subscribe(listener)` still
delivers the full event with the object and the hit point).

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
