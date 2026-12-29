/**
 * The gantries' steel: pillars and crossbeam with chamfered edges that catch light, on stepped plinths, with collars under
 * the beam and armour clamps along it. One mesh, one draw, as before. Pillars and beam keep their outer size; what is added
 * stands outside the road or above the beam's underside, so the space the craft can fly is unchanged.
 */
import type { AuraCustomGeometrySpec } from "@aura3d/engine";
import { bakeBevelledBoxes, type BevelledBox } from "../../../showcase-port-shared/bevelledBoxes";
import { archSlots } from "../../../../examples/heatsink-port/meshes";
import { basisMatrix, matrixToEulerZYX } from "../../../../examples/heatsink-port/orient";
import type { Track } from "../../../../examples/heatsink-port/track";

/** Distance between two clamps on the beam, metres. */
const CLAMP_PITCH = 11;

export function buildGantryFrames(track: Track): AuraCustomGeometrySpec {
  const boxes: BevelledBox[] = [];
  for (const s of archSlots(track)) {
    const fr = track.frame(s), span = fr.hw + 2.4, base = fr.y - 2;
    const rotation = matrixToEulerZYX(basisMatrix([fr.tx, 0, fr.tz], [0, 1, 0], [fr.rx, 0, fr.rz]));
    /** `size`: along the road, up, across it. */
    const add = (across: number, up: number, size: readonly [number, number, number], bevel: number): void => {
      boxes.push({ size, position: [fr.x + fr.rx * across, base + up, fr.z + fr.rz * across], rotation, bevel });
    };
    for (const side of [-1, 1]) {
      add(side * span, 6.2, [3.4, 12.4, 3], 0.4);
      add(side * (span + 0.7), 1.7, [5.6, 3.4, 4.2], 0.6);
      add(side * span, 11.2, [4.4, 1.1, 3.8], 0.3);
    }
    add(0, 13.2, [3.8, 2.6, 2 * (span + 1.6)], 0.45);
    const clamps = Math.max(2, Math.round((2 * span) / CLAMP_PITCH));
    for (let i = 0; i < clamps; i++) add(-span + ((i + 0.5) * 2 * span) / clamps, 13.4, [4.5, 3, 2.4], 0.4);
  }
  return bakeBevelledBoxes(boxes, { width: 0.4 });
}
