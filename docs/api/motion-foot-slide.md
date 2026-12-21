# createFootSlideMeter: measure "he is just sliding"

`import { createFootSlideMeter } from "@aura3d/engine/game"`

```ts
import { createFootSlideMeter } from "@aura3d/engine/game";

const meter = createFootSlideMeter({ threshold: 0.15 });
// each fixed step, for each foot you care about: time in seconds and the foot bone's world position
meter.feed(0, [0, 0.02, 0], { groundHeight: 0, bodySpeed: 2 });
meter.feed(1 / 60, [0.001, 0.02, 0], { groundHeight: 0, bodySpeed: 2 });
const report = meter.report(); // { p95PlantedSpeed, maxPlantedSpeed, liftRange, notStepping, passed, ... }
if (!report.passed) console.warn(`foot slides at ${report.p95PlantedSpeed.toFixed(2)} m/s`);
```

- A foot counts as planted when within `plantedHeight` (0.06 m) of the ground; its horizontal world speed should then be near 0. `passed` needs p95 planted speed at or under `threshold` (default 0.15 m/s).
- `notStepping` catches the worst case: the body moves (above `movingSpeed`, 0.5 m/s) but the foot never lifts more than `minLift` (0.03 m), so the legs are not moving at all. A sliding character fails this even though its foot "never leaves the ground".
- Use one meter per foot. Read foot world positions with `boneWorldPosition(actor, footBone)`. Put the report in `evidence/<game>/rework/`.
