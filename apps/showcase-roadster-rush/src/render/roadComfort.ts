/**
 * Flash safety for the run (WCAG 2.3.1): ramps, truck sides, coins and brake bars rush past the lens several times a second at
 * full contrast. The shared motion pass (examples/shared/motion-comfort.ts) limits the brightness steps of what crosses the
 * screen fast. The whole car, its flames and everything far ahead stay sharp. This game keeps the camera still and scrolls the
 * world, so the scroll is passed in.
 */
import { MotionComfort, type ComfortHost, type ComfortStatus, type ComfortStrength } from "../../../../examples/shared/motion-comfort";
import type { Mat3 } from "../native/presentation";

/**
 * Mostly a brightness limit: the player judges gaps by the edges of the trucks beside him, so the smear covers less than one
 * frame of motion at 60 Hz and never more than 1.6% of the picture.
 */
export const TRAFFIC_COMFORT: ComfortStrength = {
  from: 0.3, full: 0.7, smear: { seconds: 0.012, longest: 0.016, spacing: 5, taps: 5, behind: 0.15 },
  limit: { knee: 0.02, bright: 0.05, dark: 0.08 }, gain: [0.4, 1.8], centre: 1
};
/**
 * Share of the road's speed the pass uses. It takes everything for standing scenery, but the big bright things are traffic,
 * which drives the same way at 11 to 21 m/s: at 28 m/s a truck comes closer at just over half the road's speed.
 */
export const TRAFFIC_SHARE = 0.55;
/** Above the fastest run (m/s); a longer step is a restart, not driving. */
const MOST_SPEED = 110, JUMP_METRES = 16;
/** What stays sharp, in the car's own metres (front -z): the body with its wing, and the flames behind the nozzles. */
export const CAR_BOX = { x: 1, y: [0, 1.32], z: [-2.5, 2.45] } as const;
export const FLAME_BOX = { x: 0.64, y: [0.26, 0.68], z: [2.1, 3.5] } as const;
/** The pass keeps a subject fully sharp up to 0.75 of its outline and 0.7 of its depth; the rest covers the camera's bank. */
const SHARP_OUTLINE = 0.68, SHARP_DEPTH = 0.66;

interface Box { readonly x: number; readonly y: readonly [number, number]; readonly z: readonly [number, number] }
type Vec3 = readonly [number, number, number];
interface Subject { x: number; y: number; z: number; halfWidth: number; halfHeight: number; halfDepth: number }
const subject = (): Subject => ({ x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 1 });

/**
 * Fits `out` round the eight corners of `box` as the lens sees them. The near end of the car is twice as large as its nose and
 * swings out sideways in a lane change, so no fixed ellipse holds it. `through`: the box glows and writes no depth, so the
 * depth of the road seen through it counts too.
 */
function fit(out: Subject, box: Box, root: Vec3, m: Mat3, eye: readonly number[], target: readonly number[], roadY: number, through: boolean): void {
  const fy0 = target[1]! - eye[1]!, fz0 = target[2]! - eye[2]!, length = Math.hypot(fy0, fz0) || 1, fy = fy0 / length, fz = fz0 / length;
  let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity, near = Infinity, far = -Infinity;
  for (let i = 0; i < 8; i++) {
    corner(i, box, root, m, eye, fy, fz);
    left = Math.min(left, seen[0]!); right = Math.max(right, seen[0]!); low = Math.min(low, seen[1]!); high = Math.max(high, seen[1]!);
    near = Math.min(near, seen[2]!);
    far = Math.max(far, seen[2]! * (through ? Math.min(4, Math.max(1, (eye[1]! - roadY) / Math.max(0.1, eye[1]! - seen[3]!))) : 1));
  }
  const cx = (left + right) / 2, cy = (low + high) / 2, hx = Math.max(0.01, (right - left) / 2), hy = Math.max(0.01, (high - low) / 2);
  let reach = 0;
  for (let i = 0; i < 8; i++) {
    corner(i, box, root, m, eye, fy, fz);
    reach = Math.max(reach, Math.hypot((seen[0]! - cx) / hx, (seen[1]! - cy) / hy));
  }
  const depth = (near + far) / 2;
  out.x = eye[0]! + cx * depth;
  out.y = eye[1]! + depth * (fy - cy * fz);
  out.z = eye[2]! + depth * (fz + cy * fy);
  out.halfWidth = (hx * reach * depth) / SHARP_OUTLINE;
  out.halfHeight = (hy * reach * depth) / SHARP_OUTLINE;
  out.halfDepth = Math.max(0.2, (far - near) / 2) / SHARP_DEPTH;
}

/** Corner `i` as the lens sees it: right and up as tangents, depth, and its height. */
const seen = [0, 0, 0, 0];
function corner(i: number, box: Box, root: Vec3, m: Mat3, eye: readonly number[], fy: number, fz: number): void {
  const x = i & 1 ? box.x : -box.x, y = box.y[i & 2 ? 1 : 0], z = box.z[i & 4 ? 1 : 0];
  const wy = root[1] + m[3] * x + m[4] * y + m[5] * z;
  const dx = root[0] + m[0] * x + m[1] * y + m[2] * z - eye[0]!, dy = wy - eye[1]!, dz = root[2] + m[6] * x + m[7] * y + m[8] * z - eye[2]!;
  const depth = Math.max(0.4, dy * fy + dz * fz);
  seen[0] = dx / depth; seen[1] = (dz * fy - dy * fz) / depth; seen[2] = depth; seen[3] = wy;
}

export class RoadComfort {
  private readonly pass: MotionComfort;
  private readonly travel: [number, number, number] = [0, 0, 0];
  private readonly subjects = [subject(), subject()] as const;
  private readonly last: [number, number, number] = [Number.NaN, 0, 0];

  constructor(private readonly host: ComfortHost) { this.pass = new MotionComfort(host, { subjects: 2, strength: TRAFFIC_COMFORT }); }

  get uniforms(): MotionComfort["uniforms"] { return this.pass.uniforms; }
  status(): ComfortStatus { return this.pass.status(); }

  /**
   * Once per drawn frame. `anchor`: the camera's place in the world without its shake, whose quick to and fro would switch the
   * pass on and off. `root` and `body`: the car as drawn; `roadY`: the drawn height of the road.
   */
  frame(dt: number, aspect: number, anchorX: number, anchorY: number, anchorZ: number, root: Vec3, body: Mat3, roadY: number): void {
    const { travel, last, subjects } = this;
    if (dt > 1e-4) {
      const dx = anchorX - last[0], dy = anchorY - last[1], dz = anchorZ - last[2];
      const jumped = !(Math.hypot(dx, dy, dz) < JUMP_METRES);
      travel[0] = jumped ? 0 : dx / dt;
      travel[1] = jumped ? 0 : dy / dt;
      travel[2] = jumped ? 0 : Math.max(-MOST_SPEED, Math.min(0, dz / dt)) * TRAFFIC_SHARE;
      last[0] = anchorX; last[1] = anchorY; last[2] = anchorZ;
    }
    const pose = this.host.camera?.presented();
    if (pose) {
      fit(subjects[0], CAR_BOX, root, body, pose.position, pose.target, roadY, false);
      fit(subjects[1], FLAME_BOX, root, body, pose.position, pose.target, roadY, true);
    }
    this.pass.update(dt, aspect, subjects, travel);
  }

  dispose(): void { this.pass.dispose(); }
}
