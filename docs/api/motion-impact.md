# createImpactWorld and createImpactFeedback: hits that have consequences

`import { createImpactWorld, createImpactFeedback, createHitStop, createCameraShake } from "@aura3d/engine/game"`

Swept-sphere collision against static boxes (optionally yawed) and spheres. A fast body cannot tunnel through a wall or gate, and each new contact emits one `Impact`.

```ts
import { createCameraShake, createHitStop, createImpactFeedback, createImpactWorld, type ImpactBody } from "@aura3d/engine/game";

const world = createImpactWorld({
  colliders: [{ kind: "box", id: "gate", tag: "gate", center: [0, 1.5, 40], half: [3, 1.5, 0.2], restitution: 0.1 }],
  restitution: 0.2, friction: 0.1, eventMinSpeed: 0.5
});
const hitStop = createHitStop();
const shake = createCameraShake();
const feedback = createImpactFeedback({
  hitStop, shake,
  cue: (name, gain) => console.log("play", name, gain), cueName: "gate-hit",
  particles: (burst) => console.log("burst", burst.point, burst.count),
  damagePerSpeed: 2, onDamage: (amount) => console.log("damage", amount)
});
const body: ImpactBody = { position: [0, 1, 39], velocity: [0, 0, 60], radius: 0.4 };

export function frame(realDt: number): { x: number; y: number; roll: number } {
  hitStop.update(realDt);
  const dt = realDt * hitStop.timeScale(); // the sim runs at 2% speed while a freeze holds
  for (const impact of world.step(body, dt)) feedback.handle(impact);
  return shake.update(realDt); // add x, y and roll to the camera
}
```

- `body` is `{ position, velocity, radius }` and is mutated. Resolution: reflect the normal velocity with restitution, damp the tangent with friction, up to 4 slides per step.
- `Impact`: `colliderId`, `tag`, `point`, `normal` (out of the collider), `speed` (approach speed before the response), `impulse`. Contacts slower than `eventMinSpeed` resolve silently (resting contact). Sliding along a wall emits once.
- Feedback strength scales with `speed / fullSpeed` (default 12 m/s): hit-stop 30 to 80 ms, trauma shake (decays, deterministic), cue gain, particle count, optional damage. Pass only the pieces you use.
- Box corners are sharp expanded boxes (slightly conservative at corners). Add colliders that match the visible meshes; an invisible gap or invisible wall is a bug.
- Test: drive a body at 3, 12 and 60 m/s into a wall and gate and assert it stops, slides or bounces (never passes through) and fires one impact.
