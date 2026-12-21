# createFixedStepPresenter, createRecordBlend and runMotionGate: smooth on 120 and 144 Hz displays

`import { createFixedStepPresenter, createRecordBlend, runMotionGate } from "@aura3d/engine/game"` and `createFixedStepLoop` from `@aura3d/engine`.

A 60 Hz fixed-step simulation shown on a 120 Hz display advances the drawn entity on every second frame (an unchanged frame, then a double jump), and an animation driven from it flips between clips. The fix is to draw between the last two simulation steps.

```ts
import { createFixedStepLoop } from "@aura3d/engine";
import { createFixedStepPresenter, createRecordBlend, runMotionGate } from "@aura3d/engine/game";

interface Pose { x: number; z: number; yaw: number }
const sim: Pose = { x: 0, z: 0, yaw: 0 };
const stepSim = (dt: number): void => { sim.z += 20 * dt; sim.yaw += 0.5 * dt; };

const presenter = createFixedStepPresenter<Pose>({
  snapshot: () => ({ ...sim }),
  blend: createRecordBlend<Pose>({ angleKeys: ["yaw"], snapDistance: 12, position: (p) => [p.x, p.z] })
});
const loop = createFixedStepLoop({
  step: (dt) => { stepSim(dt); presenter.afterStep(); },
  render: () => console.log(presenter.present(loop).z) // draw the blended pose, not `sim`
});
loop.start();

// in a unit test: the same presenter, driven at a simulated 120 Hz display
const report = runMotionGate({ displayHz: 120, step: stepSim, afterStep: () => presenter.afterStep(), drawn: (alpha) => [presenter.present({ alpha }).z] });
if (!report.passed) console.warn(report.failures.join(", "));
```

- `loop.alpha` on `createFixedStepLoop` is `accumulator / stepSeconds` clamped to 0..1.
- `presenter.afterStep()` after every step; `presenter.reset()` after a teleport, restart or scene change; `presenter.present(loop, live)` returns the blended state while `live` and the latest state otherwise (menus, manual QA runs), so replays and `stepFrames` are untouched: only the drawn pose changes.
- `createRecordBlend(options)` blends plain records: numbers interpolate, `angleKeys` take the shortest arc, arrays and typed arrays interpolate per element, other values (clip names, flags) take the latest. `snapDistance` with `position` shows the new state when a step moves further than that (wrapped traffic, teleports).
- Feed cameras from the displayed pose with frame-time smoothing (`createSmoothFollow3`), not from the raw step.
- `runMotionGate({ displayHz, step, afterStep, drawn, clip })` drives the real loop at a simulated display rate and returns `frames`, `stillFrames`, `stillFraction`, `cv`, `clipFlipsPer10s`, `passed` and `failures` (limits: `maxStillFraction`, `maxCv`, `maxClipFlipsPer10s`). Run it at 60, 120 and 144 Hz in a unit test (with `jitterSeconds` for uneven frames); a game that draws the latest step fails at 120 and 144 Hz because many of its frames repeat the previous one.
- Recycled pool slots (road segments, traffic): match the previous and current snapshots by entity id, not array index, or the drawn world tears whenever a slot is reused. Snap (`snapDistance`, or `presenter.reset()`) on restarts, respawns and recycled slots instead of blending.
- Rigid bodies driven by the engine physics controller are pulled at the last step's pose (`alpha = 1`), not interpolated, so a physics-heavy game shows the same still-frame stutter at 120 Hz. Measure it with `runMotionGate`.
