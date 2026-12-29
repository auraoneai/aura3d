/**
 * What the motion smear (examples/shared/motion-comfort.ts) must leave sharp. It takes everything for standing scenery that
 * rushes past, so it doubled the numbers on the near gates just before the choice and wiped out the breaking blocks, which
 * travel along with the ball.
 */
import type { ComfortSubject } from "../../../examples/shared/motion-comfort";
import { LOOK } from "./look";
import { DIMS } from "./meshes";
import { gateNumberScale } from "./scenery";
import { CONFIG, type NumberSurgeSim } from "./sim";

/** Seconds the blocks of a break stay sharp, and the half width that holds them. */
export const BREAK_SHARP = { seconds: 0.75, halfWidth: 4.6 } as const;
/** Height of a gate number's centre. */
const NUMBER_Y = 1.7;
type Area = { -readonly [K in keyof ComfortSubject]: number };
const area = (): Area => ({ x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 1 });

export function sharpAreas() {
  const ball = area(), numbers = area();
  return {
    subjects: [ball, numbers] as const,
    /** `laneX`: the ball as drawn; `back`: metres the drawn world lags the rules. */
    update(o: NumberSurgeSim["o"], laneX: number, back: number, sinceBreak: number): void {
      // Opens at once with the break and closes slowly, so nothing jumps between sharp and smeared.
      const open = Math.min(1, Math.max(0, (BREAK_SHARP.seconds - sinceBreak) / 0.35));
      ball.x = laneX * (1 - open * 0.5); ball.y = 0.7 + 0.5 * open; ball.z = -0.8 * open;
      ball.halfWidth = 1.4 + (BREAK_SHARP.halfWidth - 1.4) * open; ball.halfHeight = 1.3 + 0.9 * open; ball.halfDepth = 1.3 + 2.7 * open;

      let next = Infinity;
      for (const row of o.rows) if (row.active && !row.resolved && row.z < next) next = row.z;
      numbers.halfWidth = numbers.halfHeight = 0;
      if (next > CONFIG.ROW_SPACING * 2.5) return;
      const z = -(next + back), scale = gateNumberScale(z);
      numbers.y = NUMBER_Y; numbers.z = z;
      // The pass is fully sharp up to 0.75 of the outline: both plates, corner to corner.
      numbers.halfWidth = (CONFIG.GATE_LANES[1] + (DIMS.OP_LABEL_W / 2) * scale) / 0.62;
      numbers.halfHeight = ((DIMS.OP_LABEL_H / 2) * scale) / 0.4;
      // Glass writes no depth: the pass reads the road seen through the plates, up to 2.2 times as far away.
      numbers.halfDepth = 2.1 * Math.hypot(LOOK.camera.back - z, LOOK.camera.height - NUMBER_Y);
    }
  };
}
