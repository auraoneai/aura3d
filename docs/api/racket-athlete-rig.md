# Racket-sport athlete rig (`game.racketSports().athleteRig`)

A procedural athlete for racket sports, extracted from the Aura Slam 3D port. It has two parts that you can use
independently; costume, colours, head/torso placement and the stroke-specific arm poses stay game code.

```ts
import { game } from "@aura3d/engine";

const { athleteRig } = game.racketSports();
type LimbHandles = Parameters<typeof athleteRig.applyLimbs>[0]; // runtime node handles named as listed below

export function poseAthlete(handles: LimbHandles, t: number, vx: number): void {
  // Pure locomotion solver: stride cycle, split step, slide and planted-stroke stance.
  const loco = athleteRig.locomotion(
    { side: "player", moveBlend: Math.min(1, Math.abs(vx)), stride: t * 9, vx, vy: 0, splitStep: 0, swingAge: 0, strokeConnected: false, swing: 0, stroke: "forehand" },
    { unitsX: 5.5, unitsY: 8 } // render units per court unit (defaults are the tennis court)
  );
  // loco.hipY, loco.legs[0|1].{hip,knee,foot,planted}, loco.move, loco.dx/dz, loco.wind/follow/settle, loco.slide, ...

  // Pose leg, arm and racket cylinders from root-local pose points (two-bone IK elbows, racket along a direction).
  athleteRig.applyLimbs(
    handles,
    { shoulderY: loco.hipY + 0.55, legs: loco.legs, right: [0.35, 1.1, -0.2], racketDirection: [0.6, 0.2, -0.8] },
    { position: [0, 0, 6], yaw: Math.PI, scale: [1, 1, 1] }
  );
}
```

- `locomotion` is deterministic and allocation-light; it never touches gameplay state.
- `solveKnee(hip, foot)` bends the knee toward the athlete's forward axis over a 0.48 thigh and degrades safely when
  the leg is overstretched.
- `applyLimbs` needs one runtime node handle per limb part: `leftUpperLeg`, `leftLowerLeg`, `leftKnee`, `leftShoe` (and the
  `right*` set), `leftUpperArm`, `leftLowerArm`, `leftHand` (and `right*`), `racketHandle`, `racketThroatLeft`,
  `racketThroatRight`, `racketHoop`, `racketStrings`. Missing pose limbs fall back to a neutral ready stance.
- Verified against the original Aura Slam adapter: the rig transforms, visibility and materials match exactly over 4,000
  pose and actor cases (`tests/unit/aura-slam/athleteRig.test.ts`); behaviour tests are in
  `tests/unit/game-kits/racket-athlete-rig.test.ts`.

The rest of `game.racketSports()`: `ballFlight` ([ball-flight.md](ball-flight.md)), `scoring(rules?)` (a pure point, game,
tiebreak and match state machine: `init`, `awardPoint`, `label`; defaults are 4 points win by 2, first to 3 games leading by 2,
tiebreak to 7 at 3-3), the simple `stepBallPhysics`, and the geometry helpers `solveArmElbow`, `orientCylinderBetween`,
`directionToEulerXYZ`, `localToWorld` and `localDirToWorld`. The same members are on the root `racketSports` namespace.
