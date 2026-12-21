# smoothDamp, createSmoothFollow3 and createRenderInterpolator: no jitter

`import { smoothDamp, createSmoothFollow3, createRenderInterpolator, lerpAngle, jitterReport, secondDifferenceRms } from "@aura3d/engine/game"`

- `smoothDamp(current, target, velocity, smoothTime, dt, maxSpeed?)` is a critically damped follow with no overshoot, frame-rate independent. `createSmoothFollow3(start, { smoothTime })` does it for a position (use for follow cameras and for a character's rendered position).
- `createRenderInterpolator(lerp)` blends the last two fixed simulation states with the frame's `alpha`, so render frames that fall between sim steps do not stutter. Push the state each fixed step; sample with `alpha` each render.
- Do not re-snap a character to the ground every step and do not add a vertical bob larger than the stride needs; both read as shaking.
- Measure: sample the rendered height or camera position over a steady-speed run and call `jitterReport(samples, threshold)`. It returns `rms` and `max` of the second difference and `passed` (`secondDifferenceRms(samples)` is the RMS on its own). Record before and after numbers.

```ts
import { createRenderInterpolator, createSmoothFollow3, jitterReport, lerpAngle, smoothDamp } from "@aura3d/engine/game";

// a damped value: feed the velocity back in on the next call
let height = 0;
let velocity = 0;
const next = smoothDamp(height, 10, velocity, 0.3, 1 / 60);
height = next.value;
velocity = next.velocity;

// a follow camera
const eye = createSmoothFollow3([0, 4, -8], { smoothTime: 0.25, maxSpeed: 40 });
const [x, y, z] = eye.step([2, 4, -6], 1 / 60);
eye.snap([0, 4, -8]); // after a respawn: jump there and zero the velocity

// blend two fixed steps for the render frame
const yaw = createRenderInterpolator<number>((a, b, t) => lerpAngle(a, b, t));
yaw.push(0);
yaw.push(0.2);
console.log(x, y, z, yaw.sample(0.25)); // 0.05: a quarter of the way between the two steps

const report = jitterReport([0, 0.1, 0.2, 0.31, 0.4, 0.5], 0.02);
if (!report.passed) console.warn(`jitter rms ${report.rms.toFixed(3)}, worst ${report.max.toFixed(3)}`);
```
