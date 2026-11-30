# Step s06-animation: what changes for existing games and apps

Nothing changes for existing apps. Every addition is a new method, property or option, and every
existing default is kept. The sections below list what is now possible without a workaround.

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
