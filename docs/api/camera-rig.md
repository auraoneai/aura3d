# Cameras: framing, scene cameras, live rigs and the chase rig

Aura3D has three camera layers. Pick the lowest one that does the job.

| Layer | What it is | Names |
|---|---|---|
| Framing | Compute a camera from what the scene holds, so nothing is hand-placed | `camera.auto`, `camera.frame`, `camera.frameScene`, `camera.frameAsset`, `camera.framePose`, `camera.worldBounds` |
| Scene camera specs | A plain spec passed to `scene().camera(...)` | `camera.perspective`, `camera.orbit`, `camera.orthographic`, `camera.isometric`, `camera.follow`, `camera.path`, `camera.flythrough`, `camera.dolly`, game rigs (`camera.gameRig`, `camera.followRig`, `camera.shoulder`, `camera.collisionAwareOrbit`), `camera.shake`, `camera.punchIn`, scene presets (`camera.product`, `camera.charts`, `camera.city`, `camera.materials`, `camera.physics`, `camera.solar`, `camera.humanoid`, `camera.miniGolf`, `camera.neon`) |
| Live controller | `app.camera` on a mounted app: switch rigs with a blend, add shake/punch/FOV layers, play sequences, cut | `app.camera.use(rig)`, `camera.rigs.*` factories, `app.camera.setPose`, `app.camera.shake`, `app.camera.play`, `app.camera.cut()`, `app.camera.evidence()` |

`cameras` (plural) holds specialised cameras: `cameras.cube`, `cameras.array`, `cameras.stereo`, and the pure `cameras.chase` rig described below. Exact parameters for the framing calls are in [api-signatures.md](../agents/api-signatures.md#camera).

## Framing

```ts
import { camera, createAuraApp, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

createAuraApp("#app", {
  scene: scene()
    .add(model(assets.robot, { targetHeight: 1.8 }))
    .camera(camera.auto({ fill: 0.6 }))
});
```

`camera.auto({ fill, subject, angle })` frames whatever the scene holds when it mounts. Ground planes and nodes named ground, floor or wall are left out; `subject: "name"` frames one named node or group. A scene that sets no camera is framed the same way. `camera.frame(subject | subjects | bounds, options)` returns an orbit spec placed so the subject fills `fill` (default 0.6) of the limiting axis; `camera.frameAsset(assets.x, { targetHeight })` frames a typed asset from its manifest bounds. Framing places the camera; it does not ground the model, so do not claim wheel, foot or road contact from it.

## Live controller (`app.camera`)

```ts
import { camera, createAuraApp, scene, primitives } from "@aura3d/engine";

const app = createAuraApp("#app", {
  scene: scene().add(primitives.box({ name: "car" }).runtime({ id: "car" }))
});
app.camera?.use(camera.rigs.chase({ target: "car" }), { blend: 0.6, ease: "inOutCubic" });
app.camera?.shake.add(0.4);
```

`camera.rigs` holds rig factories for the live controller: `chase`, `flight`, `follow2d`, `fighting`, `shoulder`, `orbit`, `topDown`, `altitude`, `rail`, `static`, `fromSpec`. `app.camera.use(rig, { blend, ease })` blends to a rig; `setPose(pose, { cut })`, `setFov`, `setRoll` override directly; `shake` (trauma), `punch` and `fovKick` are built-in layers and `addLayer` adds your own; `play(sequence)` runs a shot sequence; `cut()` resets temporal history so TAA and motion blur do not smear across a cut; `evidence()` returns the presented pose, rig id and layer energies.

`computeCameraClearance` keeps a follow camera out of obstacles; `createOrbitRig` with `bindOrbitPointer` is a pointer-driven orbit outside the scene spec.

## `cameras.chase`: a pure gameplay chase rig

`cameras.chase(options)` returns a deterministic rig (no DOM, clock or randomness). Each frame you pass the followed target and apply the returned pose with `app.camera.setPose`. It is a runtime controller, not a scene node.

```ts
import { cameras } from "@aura3d/engine";

const chase = cameras.chase({
  offset: { back: 5.9, backPerSpeed: 0.048, up: 2.5, lead: 5, lookUp: 1.25, minAboveGround: 1.9 },
  lag: { heading: 2.7, headingMinFollow: 0.34, eye: 8, look: 10, fov: 4 },
  fovKick: { base: 56, perSpeed: 0.28, maxSpeedKick: 12, boost: 7 },
  shake: { perShake: 0.9, speedStart: 22, speedRange: 40, speedAmp: 0.075, mode: "accumulate" }
});

const pose = chase.step({ position: [x, y, z], heading, speed, boosting, shake, groundAt }, dt);
app.camera?.setPose({ position: pose.eye, target: pose.look, fov: pose.fov }, { cut: pose.cut });
```

Two modes:

- **Offset mode** (`position`, `heading`, `speed`): the eye sits `back` behind the smoothed heading, the look point leads by `lead`, `fovKick` opens the field of view with speed and boost, and `shake` adds a two-sine wobble. With `groundAt(x, z)` the eye never drops below `groundAt + minAboveGround`.
- **Framed mode** (`wantEye`, `wantLook`, optional `fovTarget`): you compute the framing on a road frame, rail or menu orbit; the rig only smooths, snaps on the first frame and reports `cut`.

A lag value is a per-second exponential rate: `current += (target - current) * (1 - exp(-rate * dt))`. An absent or `Infinity` rate follows exactly. `target.lag` overrides per step. The first `step`, `target.cut` and `reset()` snap the pose and set `pose.cut`. `shake.mode: "accumulate"` adds the wobble into the smoothed eye; `"overlay"` adds it to the output only. `target.shakeOffset` is added to the output eye and never stored (damage shake, bob).

## Related

- [app-api.md](app-api.md): the app handle that owns `app.camera`.
- [motion-camera-clear.md](motion-camera-clear.md): camera clearance for follow cameras.
- `@aura3d/engine/controls` ([controls README](../../packages/controls/README.md)): three.js-style `OrbitControls`, `FlyControls`, `TransformControls` for code that drives the low-level scene graph.
