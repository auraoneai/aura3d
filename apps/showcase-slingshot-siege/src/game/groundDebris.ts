/**
 * What an impact leaves on the island: clods where a shot digs into the ground, rubble and splinters where a block
 * breaks. The pieces lie there for a few seconds. Presentation only: this reads the sim and never changes it.
 */
import { linearRgb, type DebrisBurst } from "../../../showcase-port-shared/settlingDebris";
import { groundTopAt } from "./ground";
import { MATERIALS, type SiegeMaterialId } from "./materials";

export const GROUND_DEBRIS_NODE_ID = "siege-ground-debris";
/** Most pieces on the island at once: 12 triangles each, one draw. */
export const GROUND_DEBRIS_LIMIT = { full: 120, reduced: 56, low: 0 } as const;

/** Full on WebGPU desktops, about half on WebGL2 and touch devices, none on the low tier. */
export function groundDebrisLimit(low: boolean, fast: boolean): number {
  return low ? GROUND_DEBRIS_LIMIT.low : fast ? GROUND_DEBRIS_LIMIT.full : GROUND_DEBRIS_LIMIT.reduced;
}

const SOIL = linearRgb("#6a4a2c"), SAND = linearRgb("#cdb78c");
/** The turf ends and the beach begins right of the fort (GROUND_BOXES in ground.ts). */
const BEACH_X = 9.6;
const SPLINTER = [1, 0.16, 0.24] as const, SHARD = [1, 0.12, 0.7] as const;

/** Rubble of a broken block, in the block's own colour. */
export function breakDebris(material: SiegeMaterialId, at: readonly [number, number, number], direction: readonly [number, number, number]): DebrisBurst {
  const color = linearRgb(MATERIALS[material].debrisColor), base = { at, direction, color, speed: [1, 3.6] as const, spread: 0.9, seconds: 6 };
  if (material === "wood") return { ...base, count: 12, size: [0.16, 0.42], shape: SPLINTER };
  if (material === "glass" || material === "ice") return { ...base, count: 12, size: [0.08, 0.22], shape: SHARD };
  return { ...base, count: 12, size: [0.1, 0.26] };
}

const soilAt = (x: number): readonly [number, number, number] => (x > BEACH_X ? SAND : SOIL);

/** Earth thrown up by an explosion close to the ground, or null when it goes off higher up or over water. */
export function blastDebris([x, y, z]: readonly [number, number, number]): DebrisBurst | null {
  const ground = groundTopAt(x, z);
  if (ground === null || y > ground + 1.2) return null;
  return { at: [x, ground + 0.1, z], count: 28, speed: [2, 5.5], spread: 0.8, size: [0.08, 0.26], color: soilAt(x), seconds: 6 };
}

/** Slowest fall, in m/s, that digs anything up. */
const DIG_SPEED = 3;

/** Notices a shot hitting the ground from its motion: falling fast in one frame, stopped or bounced in the next. */
export class GroundHitWatch {
  private readonly falling = new Map<number, number>();

  /** The clods this frame's motion throws up, or null. */
  check(id: number, position: readonly number[], velocity: readonly number[], radius: number): DebrisBurst | null {
    const before = this.falling.get(id) ?? 0, now = velocity[1]!;
    this.falling.set(id, now);
    if (before > -DIG_SPEED || now < before * 0.5) return null;
    const x = position[0]!, z = position[2]!, ground = groundTopAt(x, z);
    if (ground === null || position[1]! - radius > ground + 0.35) return null;
    return {
      at: [x, ground + 0.08, z], direction: [velocity[0]! * 0.12, 1, velocity[2]! * 0.12], count: Math.min(24, Math.round(-before * 2.4)),
      speed: [1.4, 4.2], spread: 0.6, size: [0.07, 0.22], color: soilAt(x), seconds: 6
    };
  }

  clear(): void { this.falling.clear(); }
}
