# Step s13-math-audio-xr: what changes for existing games and apps

Nothing changes for existing apps unless they opt in. Every addition is a new function, method, property or
option, existing defaults are kept, and no existing name was removed or renamed. The sections below list what
is now possible without a workaround, three behaviours an existing app could notice, and one existing defect
in `app.nodes` that this work uncovered and did not fix.

How this was verified, so you know how far to rely on it: math is tested numerically. Audio is tested against
a recording `AudioContext`; no sound was played or measured. XR is tested with a simulated session and drawn on
software WebGL2 from frame samples; it was not verified on a headset and nothing was rendered inside an XR
session.

## Things an existing app could notice

### Five audio classes have new members

A class of your own that extends one of these and already declares a member with one of the new names will
clash with it. The new names are:

- `AudioSource`: `autoplay`, `onEnded`, `hasPlaybackControl`, `inputKind`, `volume`, `getFilters`, `setFilters`,
  `getFilter`, `setFilter`, `setClip`, `setMediaElementSource`, `setMediaStreamSource`, `setNodeSource`.
- `AudioListener`: `getInput`, `getMasterVolume`, `setMasterVolume`, `getFilter`, `setFilter`, `removeFilter`,
  `timeDelta`, `dispose`.
- `PositionalEmitter`: `orientation`, `getRefDistance`, `setRefDistance`, `getRolloffFactor`, `setRolloffFactor`,
  `getMaxDistance`, `setMaxDistance`, `getDistanceModel`, `setDistanceModel`, `setDirectionalCone`,
  `getDirectionalCone`, `setFilters`, `getFilters`.
- `AudioContextManager`: `setContext`, `unlockOnGesture`, and the static `getContext` and `setContext`.
- `SceneAudioBridge`: `bindEmitter`, `unbindEmitter`.

### Controller samples may carry four more fields

`WebXRControllerSample` (what `app.xr.lastSample.controllers` holds) gains `gripLinearVelocity`,
`gripAngularVelocity`, `targetRayLinearVelocity` and `targetRayAngularVelocity`. Each is present only when the
device reports that velocity. Code that compares a whole sample with a fixed object, or lists its keys, will see
the extra fields on such devices.

### `DEG2RAD` and `RAD2DEG` are now exported from `@aura3d/engine/math`

If a file imports everything from the math entry and also declares its own `DEG2RAD`, `RAD2DEG`,
`setQuaternionFromProperEuler` or `getNormalizationScale`, rename one of them.

## An existing defect in `app.nodes` you may already be hitting (not fixed here)

While an app's scene has nothing drawable in it, every `app.nodes.add` and `app.nodes.remove` replaces the whole
scene, and the registry creates new handles for all nodes. A handle you kept from before still accepts
`setPosition`, `setVisible` and `setScale` without an error, reads back what you wrote, and changes nothing on
screen. No warning is recorded. Headless apps (no canvas) always behave this way. Once the scene has one
drawable node, `add` works in place and kept handles stay valid.

This is the same on `main`; it is recorded in
`tests/unit/agent-api/runtime-node-handle-after-scene-replacing-add.test.ts`. If your app adds nodes one by one
at start-up and keeps the handles, look them up by id at the point of use:

```ts
// before: silently does nothing if a later add replaced the scene
const marker = app.nodes.add(group("marker", []).runtime({ id: "marker" }));
app.nodes.add(primitives.box({ scale: 0.2 }).runtime({ id: "marker-box" }), { parent: "marker" });
marker.setPosition(1, 0, 0);

// after: always the current handle
app.nodes.add(group("marker", []).runtime({ id: "marker" }));
app.nodes.add(primitives.box({ scale: 0.2 }).runtime({ id: "marker-box" }), { parent: "marker" });
app.nodes.get("marker")?.setPosition(1, 0, 0);
```

Adding a whole subtree in one `add` call also avoids most of it: one call registers every node that has a
runtime id.

## Now possible without a workaround

### Filters on a sound

Before, a filter needed a hand-built node graph between the source and the output.

```ts
// before
const filter = context.createBiquadFilter();
filter.type = "lowpass";
filter.frequency.value = 800;
filter.connect(context.destination);
const source = new AudioSource({ context, clip, destination: filter });

// after
const source = new AudioSource({ context, clip });
source.setFilters([createAudioFilter(context, { type: "lowpass", frequency: 800 })]);
source.setFilters([]); // remove them again, also while playing
```

### One master volume and one master filter

Before, each `AudioSource` had its own volume and there was no shared control outside the game sound engine.

```ts
// after
const listener = new AudioListener({ context });
const music = new AudioSource({ context, clip, listener });
const voice = new PositionalEmitter({ context, clip: voiceClip, listener });
listener.setMasterVolume(0.3);                                                        // both get quieter
listener.setFilter(createAudioFilter(context, { type: "lowpass", frequency: 500 })); // both get muffled
```

This applies to sources and emitters that were given the listener. Sounds played through
`createGameSoundEngine` keep using that engine's own master and are not affected.

### Change a positional sound's fall-off while it plays

Before, reference distance, roll-off, maximum distance and the distance model were fixed when the emitter was
created.

```ts
// after
emitter.setDistanceModel("linear");
emitter.setRefDistance(2);
emitter.setMaxDistance(40);
emitter.setDirectionalCone(60, 120, 0.1);
```

### A positional sound that follows a scene node

```ts
// after
const bridge = new SceneAudioBridge(scene);
bridge.bindEmitter(radioNode, emitter, { localOrientation: { x: 0, y: 0, z: -1 } });
bridge.update(); // once per frame
```

### Start when ready, and know when a sound ends

```ts
// after
const source = new AudioSource({ context, autoplay: true, onEnded: () => playNext() });
source.setClip(clip); // starts at once
```

### Play a video's or a microphone's audio through the same volume and filters

```ts
// after
source.setMediaElementSource(document.querySelector("video")!);
source.setMediaStreamSource(await navigator.mediaDevices.getUserMedia({ audio: true }));
```

### Share an audio context that other code created

```ts
// after
AudioContextManager.setContext(existingContext as unknown as AudioContextLike);
AudioContextManager.shared().unlockOnGesture(); // resume on the first tap or key press
```

### Math classes that three.js code expects

`Box2`, `Matrix2`, `FrustumArray`, and mutable `Line3`, `Spherical`, `Cylindrical` and `SphericalHarmonics3` are in
`@aura3d/math/three`, next to the existing mutable `Vector3`, `Plane` and the rest. `Plane` gains `toJSON` and
`fromJSON`.

```ts
// before: the immutable Line3 needed a cast to reach Plane.intersectLine
import { Line3 } from "@aura3d/engine/math";
plane.intersectLine(line as unknown as Parameters<typeof plane.intersectLine>[0], target);

// after
import { Line3, Vector3 } from "@aura3d/math/three";
plane.intersectLine(new Line3(new Vector3(0, 0, 0), new Vector3(0, 5, 0)), target);
```

The immutable classes of the same names in `@aura3d/engine/math` are unchanged.

### Keyframe interpolation as stand-alone classes

`LinearInterpolant`, `DiscreteInterpolant`, `CubicInterpolant`, `QuaternionLinearInterpolant`, `BezierInterpolant`
and the `Interpolant` base are in `@aura3d/engine/math`. `AnimationTrack` does not use them: animation playback is
unchanged.

```ts
// after
const path = new CubicInterpolant([0, 1, 3, 4], [0, 10, 4, 8], 1);
const height = path.evaluate(1.5)[0];
```

### `MathUtils` additions

`DEG2RAD`, `RAD2DEG`, `setQuaternionFromProperEuler`, `getNormalizationScale`, `MathUtils.normalize` and
`MathUtils.denormalize`.

### Scene nodes that follow XR controllers and hands

Before, controller and hand poses arrived as samples and the app supplied and moved its own visuals through
`xr.createSceneHelpers`.

```ts
// before
xr.attachSceneHelpers(app.xr!, {
  createController: () => app.nodes.add!(primitives.box({ scale: 0.05 }).runtime({ id: "controller" }))
});

// after
const rig = xr.inputRig({ nodes: app.nodes, runtime: app.xr, controllerModels: true, pointers: true, handModels: true });
app.nodes.add?.(model(assets.sword).runtime({ id: "sword" }), { parent: rig.slot(1).grip.id });
rig.slot(1).on("selectstart", () => swing());
```

`xr.createSceneHelpers` and `xr.attachSceneHelpers` are unchanged and still work. Two cautions about them, found
while building the rig and not fixed:

- They pass rotations to `setRotation` computed for a different rotation order than runtime nodes use, so a
  visual that is a runtime node is oriented correctly only for a rotation about one axis. Measured with a runtime
  group as the visual: 0 degrees of error for a turn about X, Y or Z alone, and 15 to 23 degrees of error for
  four combined rotations (for example 0.7 rad about X then 0.4 rad about Y is off by 17 degrees). Positions are
  correct. `xr.inputRig` does not have this problem.
- A visual created with `app.nodes.add` inside `createController` is subject to the `app.nodes` defect above.

The controller model of `xr.inputRig` is a generic shape, the same for every device. Models of the user's actual
controller and a skinned hand mesh are not provided: they need the official WebXR asset packages.

### Match an XR select or squeeze event to its controller, and read its velocity

```ts
// after
app.xr!.on("squeezeend", ({ inputSource }) => {
  const id = inputSource ? app.xr!.inputSourceId?.(inputSource) : undefined;
  const controller = app.xr!.lastSample?.controllers.find((sampled) => sampled.id === id);
  throwHeldObject(controller?.gripLinearVelocity ?? [0, 0, 0]);
});
```
