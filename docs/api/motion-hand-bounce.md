# createHandBounce: a ball that is really dribbled

`import { createHandBounce, measureHandBall, clampPalmReach, handBounceOverlayAngles } from "@aura3d/engine/game"`

One cycle per bounce. Phase 0 is the palm meeting the ball at the top; palm and ball ride down together, the ball leaves the palm, hits the floor with its centre exactly at `floorY + ballRadius`, rises and is caught by the palm again. The ball is positioned from the palm **as rendered**, so it can never bounce under a hand that could not follow its target (the Aura Hoops defect: the ball bounced about 0.9 m below a hand the arm could not lower).

```ts
import { createHandBounce } from "@aura3d/engine/game";

const bounce = createHandBounce({ hand: "right", ballRadius: 0.13, floorY: 0 }); // pass boneNames from the skeleton when you have it
const holder = { x: 0, z: 0, vx: 0, vz: 0 };

// fixed sim step, once per frame, while the handler holds the ball
export function dribbleStep(
  shoulderY: number,                              // live world Y of the dribbling shoulder
  renderedPalm: [number, number, number] | undefined, // the palm as drawn (forearm bone + palm offset); undefined until the rig is live
  deadBall: boolean,                              // check or inbound: phase held at the meet, ball in the palm
  ball: { setPosition(x: number, y: number, z: number): unknown }
): void {
  const f = bounce.step(1 / 60, { speed: Math.hypot(holder.vx, holder.vz), shoulderY, palm: renderedPalm, holder, hold: deadBall });
  ball.setPosition(...f.ball); // f.phase, f.effort, f.contact, f.floorContact (play the bounce cue here)

  const o = bounce.overlay(); // upper body only: o.mode "overlay" (runner) or "pose" (stationary)
  console.log(o.mode, o.bones); // o.bones: Spine, Chest and Head pitch (radians, forward positive); o.arm: the arm bone names
}
```

- **Profiles.** Defaults are the Hoops numbers: standing 0.46 s with the palm between 1.02 m and 0.50 m, running 0.30 s with a lower apex (palm 0.88 m to 0.54 m, ball about 0.8 m). Override with `standing`, `running`, `armReach` (0.55 m), `ballGap` (0.09 m), `runSpeed` (0.45 m/s), `maxOffset` (0.25 m), `leadGain`/`leadMax` (0.02 s, 0.10 m) and `phases`.
- **Ball under the hand.** The ball's XZ is the palm's XZ at all times. A runner's ball may land ahead of the hand only along the direction of travel (`speed * leadGain`, at most `leadMax`, only while the ball is in the air); a stationary handler gets no lead. The offset never exceeds `maxOffset`. Always pass `palm` (the rendered hand), whatever pose the athlete is in: without it the ball cannot follow a hand.
- **Body.** `effort` (0..1) is how hard the body works into the push: a stationary handler crouches (sink the hips and fold the knees yourself), a runner bends at the waist. `overlay()` returns only spine, chest and head pitch (and the dribbling arm's bone names): leg, hip and foot bones are never named, so the locomotion clip keeps owning the stride and foot slide does not change. Apply it with `setAnimationPose({ bones, mode: "overlay" })` on the actor (or replace the pose for a standing handler).
- **Arm reach.** The arm can only reach `armReach` below the shoulder. The cycle keeps palm targets inside it; run your arm solver on `palm` targets passed through `clampPalmReach(shoulder, target, reach)`.
- **Fresh palm.** The rig's bone matrices lag one frame behind the pose you set. Call `step` early in the frame (it advances the cycle), update the rig, then call `place({ palm, holder })` with the palm read after the update: the ball is re-placed for the same phase exactly under the hand that is drawn (this removes the lag when the handler turns or changes pose).
- **Hand-offs.** `release()` returns `{ position, velocity }` at the hand (finite difference of the last two steps) for a pass, shot or drop, and stops the cycle: start the flight from that position and velocity and the ball leaves without a pop. `pickup(ballPosition)` resumes the cycle at the catch so the palm receives a loose ball where it is.
- **Determinism.** `step` takes a positive fixed `dt` (it throws otherwise) and reads no clock. `state()` snapshots phase, effort, palm and ball for QA hooks.

## Prove it: `measureHandBall`

```ts
import { createHandBounce, measureHandBall, type HandBounceSample } from "@aura3d/engine/game";

const dribble = createHandBounce();
const samples: HandBounceSample[] = [];
for (let i = 0; i < 120; i += 1) {
  const frame = dribble.step(1 / 120, { shoulderY: 1.05, holder: { x: 0, z: 0, vx: 0, vz: 0 } });
  samples.push({ phase: frame.phase, palm: [0, frame.palmY, 0], ball: frame.ball }); // in a game: the rendered palm
}
const report = measureHandBall(samples);
// report.ok, report.failures, report.meetMax, report.floorContactXZMax, report.floorContactPalmHeightMax, report.floorError, report.maxXZ, report.maxDistance
if (!report.ok) console.warn(report.failures.join("; "));
```

Hard criteria (`DEFAULT_HAND_BOUNCE_LIMITS` for a stationary handler, `RUNNING_HAND_BOUNCE_LIMITS` for samples with `moving: true`), measured per frame:

| | standing | running |
| --- | --- | --- |
| palm to ball centre at the meet and catch (ball surface touches the palm: radius + 0.05 m) | 0.18 m | 0.18 m |
| horizontal palm to ball at the floor contact (ball bounces under the hand) | 0.12 m | 0.20 m (ahead along travel only) |
| palm height at the floor contact (hand follows the ball down) | 0.50 m | 0.60 m |
| horizontal palm to ball while dribbling | 0.25 m | 0.25 m |
| ball centre at the bounce | floor + radius (0.02 m) | same |

Run it over the human handler and the AI handlers, standing and running, with a fixed sim step so software-GL frame rates do not exaggerate a one-frame lag (Hoops uses `?diag=1&qaDt=0.0167`, `&qaServe=away` to watch the AI). Pass `floorWindow` (default 0.02 m) to widen what counts as a floor contact when sampling at render rate.

Where it fits: any ball held in a hand that bounces (basketball, handball, a ball-carrying runner). Not a fit: a ball at the feet (soccer dribbling is foot contact: see `createImpactWorld`), a racket or bat swing (`attachToBone`), or a thrown/shot ball (use `release()` and your flight code).

Source of truth for the numbers and lessons: Aura Hoops, `docs/agents/lessons-learned.md` M14, `evidence/aura-hoops-3d/dribble-fix/`.
