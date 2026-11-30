// Orient an actor toward a target without guessing which way its model faces.
// Model forward axes are not standardised (many generated GLBs face +Z, hand-built rigs often face -Z), so every
// model states its forward axis once and this helper derives the node yaw from it.

/**
 * The local axis that points out of a model's face, stated once per model so yaw helpers do not have to guess.
 * Generated GLBs usually face `"+z"`; hand-built rigs often face `"-z"`.
 */
export type ForwardAxis = "+z" | "-z" | "+x" | "-x";

/** A point on the ground plane (world X and Z, metres). Height is ignored: the facing helpers only turn about +Y. */
export interface FacingTarget {
  readonly x: number;
  readonly z: number;
}

/** Options for {@link faceTowards}: the model's forward axis and an optional turn-rate limit. */
export interface FaceTowardsOptions {
  /** Which local axis of the model points out of its face. Default "+z" (the glTF convention). */
  readonly forwardAxis?: ForwardAxis;
  /** Maximum turn in radians per second. Omit or pass Infinity to snap. */
  readonly turnRate?: number;
  /** Seconds since the last call. Required when turnRate is finite. */
  readonly dt?: number;
}

const AXIS_ANGLE: Record<ForwardAxis, number> = { "+z": 0, "+x": Math.PI / 2, "-z": Math.PI, "-x": -Math.PI / 2 };

/**
 * Wrap an angle into (-PI, PI].
 * @example
 * ```ts
 * import { wrapAngle } from "@aura3d/engine/game";
 *
 * let yaw = 3;
 * yaw = wrapAngle(yaw + 0.5); // 3.5 rad wraps to about -2.78
 * ```
 */
export function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  let r = a % twoPi;
  if (r > Math.PI) r -= twoPi;
  else if (r <= -Math.PI) r += twoPi;
  return r;
}

/**
 * The node Y rotation (radians, engine convention: rotation `t` about +Y maps +Z to (sin t, cos t)) that makes a model whose
 * forward is `forwardAxis` look along the world direction (dx, dz). Returns 0 for a zero direction.
 * @example
 * ```ts
 * import { yawToFace } from "@aura3d/engine/game";
 *
 * const player = { x: 0, z: 0 };
 * const enemy = { x: 4, z: 0 };
 * // A model authored facing -Z needs a different yaw than one facing +Z.
 * const yaw = yawToFace(enemy.x - player.x, enemy.z - player.z, "-z"); // -Math.PI / 2
 * ```
 */
export function yawToFace(dx: number, dz: number, forwardAxis: ForwardAxis = "+z"): number {
  if (dx === 0 && dz === 0) return 0;
  return wrapAngle(Math.atan2(dx, dz) - AXIS_ANGLE[forwardAxis]);
}

/**
 * The world heading (atan2(dx, dz), 0 = +Z) a node with yaw `yaw` actually faces, given its model's forward axis.
 * @example
 * ```ts
 * import { visualHeading } from "@aura3d/engine/game";
 *
 * const nodeYaw = 0;
 * const heading = visualHeading(nodeYaw, "+x"); // Math.PI / 2: the model looks along world +X
 * const forward = [Math.sin(heading), 0, Math.cos(heading)];
 * ```
 */
export function visualHeading(yaw: number, forwardAxis: ForwardAxis = "+z"): number {
  return wrapAngle(yaw + AXIS_ANGLE[forwardAxis]);
}

/**
 * Absolute angle in radians between where a node with `yaw` looks and the direction (dx, dz). 0 means facing it exactly.
 * @example
 * ```ts
 * import { facingError } from "@aura3d/engine/game";
 *
 * const guard = { x: 0, z: 0, yaw: 0 };
 * const intruder = { x: 3, z: 3 };
 * const error = facingError(guard.yaw, intruder.x - guard.x, intruder.z - guard.z); // Math.PI / 4
 * const canSee = error < Math.PI / 3;
 * ```
 */
export function facingError(yaw: number, dx: number, dz: number, forwardAxis: ForwardAxis = "+z"): number {
  if (dx === 0 && dz === 0) return 0;
  return Math.abs(wrapAngle(Math.atan2(dx, dz) - visualHeading(yaw, forwardAxis)));
}

/**
 * Turn `current` yaw toward the yaw that faces `target` from `from`. Returns the new yaw. With a finite `turnRate` the turn is
 * limited to `turnRate * dt` per call and takes the short way round.
 * Throws when `turnRate` is finite and `dt` is missing or negative. Returns the yaw wrapped into (-PI, PI].
 * @example
 * ```ts
 * import { faceTowards } from "@aura3d/engine/game";
 *
 * const enemy = { x: 0, z: 0, yaw: 0 };
 * const player = { x: 5, z: 2 };
 * function update(dt: number): void {
 *   // Turn at most 180 degrees per second toward the player.
 *   enemy.yaw = faceTowards(enemy.yaw, enemy, player, { turnRate: Math.PI, dt });
 * }
 * update(1 / 60);
 * ```
 */
export function faceTowards(current: number, from: FacingTarget, target: FacingTarget, options: FaceTowardsOptions = {}): number {
  const wanted = yawToFace(target.x - from.x, target.z - from.z, options.forwardAxis ?? "+z");
  const rate = options.turnRate;
  if (rate === undefined || !Number.isFinite(rate)) return wanted;
  const dt = options.dt;
  if (dt === undefined || !(dt >= 0)) throw new Error("faceTowards: a finite turnRate needs dt >= 0");
  const delta = wrapAngle(wanted - current);
  const step = Math.min(Math.abs(delta), rate * dt);
  return wrapAngle(current + Math.sign(delta) * step);
}
