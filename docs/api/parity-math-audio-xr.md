# Math, audio and XR additions

These APIs close gaps against three.js r187 in the `math`, `audio` and `XR` areas. Each section has an example that
compiles as written. Import paths:

| What | Import from |
|---|---|
| `MathUtils` additions and the interpolants | `@aura3d/engine/math` |
| Mutable math classes (`Box2`, `Matrix2`, `Line3`, `Spherical`, `Cylindrical`, `SphericalHarmonics3`, `FrustumArray`, `Plane`) | `@aura3d/math/three` |
| Audio | `@aura3d/engine/audio` |
| XR | `@aura3d/engine` (the `xr` namespace) |

How these were verified, so you know what to trust:

- **Math** is tested numerically against hand-computed values and identities.
- **Audio** is tested against a recording `AudioContext` that captures the node graph and parameter values.
  No sound was played or measured.
- **XR** is tested with a simulated session that feeds poses through the real runtime and node registry, and the
  default models are drawn on software WebGL2 (SwiftShader) from frame samples passed to the rig directly.
  It was not verified on a headset and nothing was rendered inside an XR session.

## Audio

### Filters on a sound

`createAudioFilter` builds a biquad filter of any of the eight Web Audio types (`lowpass`, `highpass`, `bandpass`,
`lowshelf`, `highshelf`, `peaking`, `notch`, `allpass`). `setFilters` places a chain between the voice and its gain,
in order, and re-routes a sound that is already playing.

```ts
import { AudioClip, AudioContextManager, AudioSource, createAudioFilter } from "@aura3d/engine/audio";

declare const buffer: AudioBuffer; // decoded audio

const context = AudioContextManager.shared().context;
const source = new AudioSource({ context, clip: new AudioClip({ buffer }) });

const lowpass = createAudioFilter(context, { type: "lowpass", frequency: 800, Q: 0.7 });
const notch = createAudioFilter(context, { type: "notch", frequency: 1000, Q: 8 });
source.setFilters([lowpass, notch]);
source.play();

lowpass.frequency.value = 400;   // tune a filter while it plays
source.getFilters();             // [lowpass, notch]
source.setFilters([]);           // direct again
```

The filter nodes are borrowed: the source connects and disconnects them and never disposes them.

### Autoplay, the end callback and other inputs

```ts
import { AudioClip, AudioContextManager, AudioSource } from "@aura3d/engine/audio";

declare const buffer: AudioBuffer;

const context = AudioContextManager.shared().context;
const source = new AudioSource({ context, autoplay: true, onEnded: () => console.log("finished") });
source.setClip(new AudioClip({ buffer })); // starts at once because autoplay is set

// Feed the same source from a media element instead. The element keeps its own transport.
const video = document.querySelector("video")!;
source.setMediaElementSource(video);
console.log(source.hasPlaybackControl); // false: call video.play() yourself
console.log(source.inputKind);          // "media-element"
```

`setMediaStreamSource(stream)` takes a microphone or other `MediaStream`, and `setNodeSource(node)` takes any audio
node such as an oscillator. `onEnded` fires at the natural end of a voice, not on `stop()` or `pause()`.

### Listener master volume and master filter

Sounds created with the `listener` option run through the listener's master input, so one call scales or filters
all of them.

```ts
import { AudioClip, AudioContextManager, AudioListener, AudioSource, createAudioFilter } from "@aura3d/engine/audio";

declare const buffer: AudioBuffer;

const context = AudioContextManager.shared().context;
const listener = new AudioListener({ context, masterVolume: 0.8 });
const music = new AudioSource({ context, clip: new AudioClip({ buffer }), listener, loop: true });
music.play();

listener.setMasterVolume(0.25);       // immediate
listener.setMasterVolume(0, 0.3);     // fade out over about 0.3 s
console.log(listener.getMasterVolume());

listener.setFilter(createAudioFilter(context, { type: "lowpass", frequency: 500 })); // underwater
listener.removeFilter();
```

The master volume applies to sources and emitters that were given this listener (or `listener.getInput()` as their
destination). The game sound engine (`createGameSoundEngine`) has its own master in its mixer.

### Positional audio parameters

```ts
import { AudioClip, AudioContextManager, PositionalEmitter } from "@aura3d/engine/audio";

declare const buffer: AudioBuffer;

const context = AudioContextManager.shared().context;
const emitter = new PositionalEmitter({ context, clip: new AudioClip({ buffer }), position: { x: 4, y: 1, z: 0 } });

emitter.setRefDistance(2);            // full volume within 2 units
emitter.setRolloffFactor(1.5);
emitter.setDistanceModel("linear");
emitter.setMaxDistance(40);           // silent at 40 units with the linear model and roll-off 1
emitter.setOrientation({ x: 0, y: 0, z: -1 });
emitter.setDirectionalCone(60, 120, 0.1); // inner angle, outer angle, outer gain
emitter.play();

const report = emitter.update({ x: 0, y: 1, z: 0 }); // listener position
console.log(report.attenuationGain, report.coneGain);
```

### Shared audio context

```ts
import { AudioContextManager, type AudioContextLike } from "@aura3d/engine/audio";

declare const existingContext: AudioContext; // created by another library on the page

AudioContextManager.setContext(existingContext as unknown as AudioContextLike);
const context = AudioContextManager.getContext(); // the same context

// Browsers keep a context suspended until a user gesture.
const stopListening = AudioContextManager.shared().unlockOnGesture();
stopListening(); // only needed if the page is torn down before any gesture
```

`setContext` does not close or suspend the previous context: whoever created it still owns it.

## Math

### MathUtils additions

```ts
import { DEG2RAD, MathUtils, RAD2DEG, getNormalizationScale } from "@aura3d/engine/math";

const quarterTurn = 90 * DEG2RAD;                 // Math.PI / 2
console.log(quarterTurn * RAD2DEG);               // 90

// Normalized integer vertex data: bytes for colours, shorts for normals.
getNormalizationScale(new Uint8Array(1));         // 255
MathUtils.normalize(0.5, new Uint8Array(1));      // 128
MathUtils.denormalize(-128, new Int8Array(1));    // -1 (the most negative value clamps)
```

`setQuaternionFromProperEuler(q, a, b, c, order)` sets a quaternion from intrinsic proper Euler angles in one of the
orders `XYX`, `XZX`, `YXY`, `YZY`, `ZXZ`, `ZYZ`:

```ts
import { setQuaternionFromProperEuler } from "@aura3d/engine/math";
import { Quaternion } from "@aura3d/math/three";

const q = new Quaternion();
setQuaternionFromProperEuler(q, Math.PI / 2, Math.PI / 4, 0, "ZXZ");
```

`clamp`, `lerp`, `inverseLerp`, `smoothstep`, `normalize` and `denormalize` are reached as `MathUtils.clamp(...)` and
so on, as in three.js. The top-level `clamp`, `lerp`, `inverseLerp` and `smoothstep` of `@aura3d/engine/math` are
older helpers with a different argument order.

### Box2 and Matrix2

```ts
import { Box2, Matrix2, Vector2 } from "@aura3d/math/three";

const box = new Box2().setFromPoints([new Vector2(0, 0), new Vector2(4, 2)]);
box.containsPoint(new Vector2(1, 1));              // true
box.getCenter(new Vector2());                      // (2, 1)
box.distanceToPoint(new Vector2(7, 6));            // 5
box.expandByScalar(0.5).translate(new Vector2(10, 0));

const rotation = new Matrix2().makeRotation(Math.PI / 2); // counterclockwise, radians
rotation.applyToVector2(new Vector2(1, 0));        // (0, 1)
new Matrix2(1, 2, 3, 4).invert();                  // [[-2, 1], [1.5, -0.5]]
```

### Mutable Line3, Spherical and Cylindrical

```ts
import { Cylindrical, Line3, Plane, Spherical, Vector3 } from "@aura3d/math/three";

const line = new Line3(new Vector3(0, 0, 0), new Vector3(0, 5, 0));
line.start.y = -1;                                          // endpoints are live vectors
const ground = new Plane(new Vector3(0, 1, 0), -2);
const hit = ground.intersectLine(line, new Vector3());      // (0, 2, 0)

const a = new Line3(new Vector3(0, 0, 0), new Vector3(2, 0, 0));
const b = new Line3(new Vector3(1, 1, -1), new Vector3(1, 1, 1));
const onA = new Vector3(), onB = new Vector3();
const distanceSquared = a.distanceSqToLine3(b, onA, onB);   // 1, with onA (1, 0, 0) and onB (1, 1, 0)

// Orbit a camera: phi is measured from +Y, theta around +Y from +Z towards +X, both in radians.
const orbit = new Spherical().setFromVector3(new Vector3(0, 2, 5));
orbit.theta += 0.1;
orbit.makeSafe();
const eye = new Vector3().setFromSpherical(orbit);

const onCylinder = new Cylindrical().setFromCartesianCoords(3, 5, 4); // radius 5, theta atan2(3, 4), y 5
console.log(hit, distanceSquared, eye, onCylinder);
```

Each class has `fromImmutable(...)` and `toImmutable()` to cross to the immutable class of the same name in
`@aura3d/engine/math`.

### SphericalHarmonics3

```ts
import { SphericalHarmonics3, Vector3 } from "@aura3d/math/three";

const probe = new SphericalHarmonics3();
probe.coefficients[0]!.set(1, 1, 1);                           // constant white light
probe.getAt(new Vector3(0, 1, 0), new Vector3());              // radiance, about (0.282, 0.282, 0.282)
probe.getIrradianceAt(new Vector3(0, 1, 0), new Vector3());    // about (0.886, 0.886, 0.886)

const night = new SphericalHarmonics3();
probe.lerp(night, 0.25).scale(2);                              // blend, then brighten
const flat = probe.toArray();                                  // 27 numbers: r, g, b per coefficient
console.log(flat.length);
```

### FrustumArray

Answers "is this visible to at least one of several cameras", for example the two eyes of a headset.

```ts
import { FrustumArray, Matrix4, Sphere, Vector3 } from "@aura3d/math/three";

const projection = new Matrix4().makePerspective(-0.1, 0.1, 0.1, -0.1, 0.1, 100);
const leftEye = { projectionMatrix: projection, viewMatrix: new Matrix4().makeTranslation(0.032, 0, 0) };
const rightEye = { projectionMatrix: projection, viewMatrix: new Matrix4().makeTranslation(-0.032, 0, 0) };

const frustums = new FrustumArray().setFromArrayCamera({ cameras: [leftEye, rightEye] });
const visible = frustums.intersectsSphere(new Sphere(new Vector3(0, 0, -3), 0.5)); // true
console.log(visible, frustums.length);
```

A view is given as `viewProjectionMatrix`, or as `projectionMatrix` with `matrixWorldInverse` (or `viewMatrix`, the
name Aura3D scene cameras use). Matrices may be `Matrix4` objects or plain 16-number arrays. Pass
`coordinateSystem: WebGPUCoordinateSystem` when the projections use a zero-to-one depth range. The class is a
stand-alone test: the renderer does its own culling and does not call it.

### Plane JSON

```ts
import { Plane, Vector3 } from "@aura3d/math/three";

const text = JSON.stringify(new Plane(new Vector3(0, 1, 0), -2)); // {"normal":[0,1,0],"constant":-2}
const restored = new Plane().fromJSON(JSON.parse(text));
console.log(restored.constant);
```

### Interpolants

An interpolant holds sorted key positions (usually times) and, per key, `sampleSize` numbers. `evaluate(t)` returns a
reused buffer: copy it when a value must outlive the next call. Before the first key and after the last key the end
values are held.

```ts
import {
  BezierInterpolant, CubicInterpolant, DiscreteInterpolant, LinearInterpolant, QuaternionLinearInterpolant
} from "@aura3d/engine/math";

const times = [0, 1, 3, 4];

const linear = new LinearInterpolant(times, [0, 10, 4, 8], 1);
linear.evaluate(2)[0];                       // 7

const steps = new DiscreteInterpolant(times, [0, 10, 4, 8], 1);
steps.evaluate(2.9)[0];                      // 10: each key holds until the next

const smooth = new CubicInterpolant(times, [0, 10, 4, 8], 1);
smooth.evaluate(1.5)[0];                     // 10: a smooth curve through every key
smooth.settings = { endingStart: "zero-slope", endingEnd: "zero-slope" }; // ease out of and into the ends
smooth.invalidate();                         // call after changing settings or data in place

const half = Math.SQRT1_2;
const turn = new QuaternionLinearInterpolant([0, 2], [0, 0, 0, 1, 0, half, 0, half]);
turn.evaluate(1);                            // 45 degrees about +Y, unit length

// Bezier handles are absolute (time, value) pairs, per key and then per component.
const ease = new BezierInterpolant([0, 1], [0, 10], 1, undefined, {
  outTangents: [0.4, 0, 1.4, 10],
  inTangents: [-0.4, 0, 0.6, 10]
});
ease.evaluate(0.5)[0];                       // 5
```

Subclass `Interpolant` and implement `interpolate` for a custom curve:

```ts
import { Interpolant, type InterpolantBuffer } from "@aura3d/engine/math";

class SmoothStepInterpolant extends Interpolant {
  protected interpolate(i1: number, t0: number, t: number, t1: number): InterpolantBuffer {
    const s = (t - t0) / (t1 - t0);
    const weight = s * s * (3 - 2 * s);
    const size = this.valueSize, a = (i1 - 1) * size, b = i1 * size;
    for (let i = 0; i < size; i += 1) {
      this.resultBuffer[i] = this.sampleValues[a + i]! + (this.sampleValues[b + i]! - this.sampleValues[a + i]!) * weight;
    }
    return this.resultBuffer;
  }
}

console.log(new SmoothStepInterpolant([0, 1], [0, 10], 1).evaluate(0.25)[0]); // 1.5625
```

These classes are stand-alone. `AnimationTrack` samples with its own built-in interpolation and does not call them.

### Differences from three.js r187

| Topic | three.js r187 | Aura3D |
|---|---|---|
| Member names of `Interpolant` | `interpolate_`, `intervalChanged_`, `copySampleValue_`, `getSettings_`, `DefaultSettings_` | `interpolate`, `intervalChanged`, `copySampleValue`, `getSettings`, `defaultSettings` |
| Cubic ending names | numeric constants `ZeroCurvatureEnding`, `ZeroSlopeEnding`, `WrapAroundEnding` | strings `"zero-curvature"`, `"zero-slope"`, `"wrap-around"` |
| `"zero-slope"` at the last key | the slope there is half the last segment's slope | the slope there is zero, the same as at the first key |
| Bezier handle whose time lies outside its segment | the curve folds back in time | the handle time is clamped into the segment, so each time has one value |
| `MathUtils.normalize` / `denormalize` on a `Float64Array` | throws | returns the value unchanged, as for `Float32Array` |
| Changing cubic settings or sample data in place | takes effect when the interval changes | call `invalidate()` |

## XR

### Controller and hand nodes

`xr.inputRig` creates, for each input slot, a grip node, a target-ray node and 25 hand-joint nodes in the app's node
registry and moves them to the poses of every XR frame. They are ordinary runtime nodes, so models and held objects
can be parented to them. A slot's nodes are hidden while its source is absent or untracked.

```ts
import { createAuraApp, primitives, scene, xr } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
const rig = xr.inputRig({ nodes: app.nodes, runtime: app.xr, controllerModels: true, pointers: true, handModels: true });

// Hold a sword in the second controller: parent it to that slot's grip node.
app.nodes.add?.(primitives.box({ name: "sword", scale: [0.03, 0.03, 0.8] }).runtime({ id: "sword" }), { parent: rig.slot(1).grip.id });

rig.slot(1).on("connected", ({ handedness }) => console.log("controller connected:", handedness));
rig.slot(1).on("selectstart", ({ controller }) => console.log("trigger value", controller?.primaryValue));
rig.slot(0).on("pinchstart", () => console.log("pinched"));

app.onFrame(() => {
  const left = rig.byHandedness("left");
  if (left?.targetRayTracked) console.log("pointing from", left.targetRay.getWorldPosition());
  if (left?.handTracked) console.log("index tip at", left.joint("index-finger-tip").getWorldPosition());
});

await app.xr?.enter("immersive-vr", { optionalFeatures: ["hand-tracking"] });
```

- `slot.grip` follows the grip pose (where the controller is held); `slot.targetRay` follows the pointing pose, with
  the ray along its local -Z axis; `slot.joint(name)` follows one hand joint and `slot.jointRadius(name)` gives its
  size in metres. `xr.handJointNames` lists the 25 joint names.
- Slot events: `connected`, `disconnected`, `select`, `selectstart`, `selectend`, `squeeze`, `squeezestart`,
  `squeezeend`, `pinchstart`, `pinchend`.
- `controllerModels: true` shows a generic controller built from primitives under each grip node. It is not the
  model of the user's device: the official controller-profile assets are not part of Aura3D.
- `pointers: true` shows a thin ray under each target-ray node; `handModels: true` shows a sphere on every joint.
- `rig.dispose()` removes the rig's nodes, and any node you parented under them.

Positions are in metres in the session's reference space, which the scene treats as world space.

Two rules for using the rig's nodes:

- Read `slot.grip`, `slot.targetRay`, `slot.hand` and `slot.joint(name)` from the slot each time you use them. Do
  not store the handle in a variable that outlives the frame. To parent something, pass the node's id
  (`{ parent: slot.grip.id }`); ids never change.
- The reason is a defect in `app.nodes` that affects any code, not only XR: while an app's scene has nothing
  drawable in it, every `app.nodes.add` and `app.nodes.remove` replaces the scene and creates new handles for all
  nodes. A handle from before still accepts `setPosition` and `setVisible` without an error and changes nothing on
  screen. `app.nodes.get(id)` always returns the current handle. The rig looks its nodes up by id for this
  reason, and adds them again if `app.setScene` drops them.

### Matching an event to its controller, and pose velocities

```ts
import { createAuraApp, scene } from "@aura3d/engine";

const runtime = createAuraApp(document.querySelector("canvas")!, { scene: scene() }).xr!;
runtime.on("squeezeend", ({ inputSource }) => {
  const id = inputSource ? runtime.inputSourceId?.(inputSource) : undefined;
  const controller = runtime.lastSample?.controllers.find((sampled) => sampled.id === id);
  // Metres per second; present only when the device reports velocities. Use it to throw a held object.
  const throwVelocity = controller?.gripLinearVelocity ?? [0, 0, 0];
  console.log("released with velocity", throwVelocity);
});
```
