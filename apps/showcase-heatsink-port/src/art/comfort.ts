/**
 * The shared motion smear (examples/shared/motion-comfort.ts) for a craft that flies at 80 to 115 m/s. The shared pass takes a
 * camera step of 4 m or more for a cut and starts again, and at that speed a slow device steps that far in every frame. So
 * it is shown the camera and the craft from a point that travels with the craft, and gets the craft's speed as `travel`.
 *
 * Two things stay sharp: the whole craft, and its engine flames. The flames are additive and write no depth, so the pass sees
 * the road behind them there: their small area is kept sharp whatever its depth.
 */
import { MotionComfort, type ComfortHost, type ComfortPose, type ComfortStatus, type ComfortSubject } from "../../../../examples/shared/motion-comfort";

export interface CraftPlace { readonly x: number; readonly y: number; readonly z: number }
/** The world's own camera for the frame about to be drawn (`WorldRuntime.cameraPose`). */
export interface RaceCamera { readonly eye: readonly number[]; readonly look: readonly number[]; readonly fovDeg: number }
/** Half sizes in metres. The hull is 4.8 x 1.1 x 4.8 m, its rear is a third nearer to the camera than its centre, and the edge of an
 * area fades from 75% on: so both reach well past what they hold (rock-flash.test.ts projects the hull into them). */
export const CRAFT_AREA = { up: 0.1, halfWidth: 6.0, halfHeight: 2.6, halfDepth: 4.4 } as const;
export const FLAME_AREA = { back: 2.4, up: 0.5, halfWidth: 1.5, halfHeight: 0.95, halfDepth: 90 } as const;
/** Faster than the craft ever flies: a respawn or a new race, not a movement. */
const TOP_SPEED = 180;

export class RaceComfort {
  private readonly inner: MotionComfort;
  private readonly craft = [0, 0, 0];
  private readonly travel: [number, number, number] = [0, 0, 0];
  private readonly pose = { position: [0, 0, 0], target: [0, 0, 0], fov: 60 };
  private readonly hull = { x: 0, y: CRAFT_AREA.up, z: 0, halfWidth: CRAFT_AREA.halfWidth, halfHeight: CRAFT_AREA.halfHeight, halfDepth: CRAFT_AREA.halfDepth };
  private readonly flames = { x: 0, y: 0, z: 0, halfWidth: FLAME_AREA.halfWidth, halfHeight: FLAME_AREA.halfHeight, halfDepth: FLAME_AREA.halfDepth };
  private readonly sharp: readonly ComfortSubject[] = [this.hull, this.flames];
  private seen = false;

  /** `camera` must be the pose of this frame. The app's `presented()` is still the last frame's here: at 80 m/s the sharp area then
   *  lay 1.3 m or more ahead of the craft, which came out smeared. */
  constructor(host: ComfortHost, private readonly camera: () => RaceCamera) {
    this.inner = new MotionComfort({
      ...(host.post ? { post: host.post } : {}),
      ...(host.diagnostics ? { diagnostics: () => host.diagnostics!() } : {}),
      camera: { presented: () => this.fromCraft() }
    }, { subjects: 2 });
  }

  /** Once per drawn frame, after the world has moved the camera. `dt` 0 (paused) keeps the last speed. */
  update(dt: number, aspect: number, craft: CraftPlace): void {
    const { travel, craft: at } = this;
    if (dt > 1e-4) {
      const x = (craft.x - at[0]!) / dt, y = (craft.y - at[1]!) / dt, z = (craft.z - at[2]!) / dt, still = !this.seen || Math.hypot(x, y, z) > TOP_SPEED;
      travel[0] = still ? 0 : x; travel[1] = still ? 0 : y; travel[2] = still ? 0 : z;
    }
    at[0] = craft.x; at[1] = craft.y; at[2] = craft.z;
    this.seen = true;
    // The flames sit at the back of the hull: towards the camera, level.
    const { eye } = this.camera(), bx = eye[0]! - craft.x, bz = eye[2]! - craft.z, back = FLAME_AREA.back / (Math.hypot(bx, bz) || 1);
    this.flames.x = bx * back; this.flames.y = FLAME_AREA.up; this.flames.z = bz * back;
    this.inner.update(dt, aspect, this.sharp, travel);
  }

  status(): ComfortStatus { return this.inner.status(); }
  dispose(): void { this.inner.dispose(); }

  private fromCraft(): ComfortPose {
    const { pose, craft } = this, real = this.camera();
    for (let i = 0; i < 3; i++) { pose.position[i] = real.eye[i]! - craft[i]!; pose.target[i] = real.look[i]! - craft[i]!; }
    pose.fov = real.fovDeg;
    return pose;
  }
}
