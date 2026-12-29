/**
 * The shared motion smear (examples/shared/motion-comfort.ts) for a craft that flies at 80 to 115 m/s. The shared pass takes a
 * camera step of 4 m or more for a cut and starts again, and at that speed a slow device steps that far in every frame. So
 * it is shown the camera and the craft from a point that travels with the craft, and gets the craft's speed as `travel`.
 */
import { MotionComfort, type ComfortHost, type ComfortPose, type ComfortStatus } from "../../../../examples/shared/motion-comfort";

export interface CraftPlace { readonly x: number; readonly y: number; readonly z: number }
/** Faster than the craft ever flies: a respawn or a new race, not a movement. */
const TOP_SPEED = 180;

export class RaceComfort {
  private readonly inner: MotionComfort;
  private readonly craft = [0, 0, 0];
  private readonly travel: [number, number, number] = [0, 0, 0];
  private readonly pose = { position: [0, 0, 0], target: [0, 0, 0], fov: 60 };
  private readonly subject = { x: 0, y: 0, z: 0, halfWidth: 2.6, halfHeight: 1.3, halfDepth: 2.4 };
  private seen = false;

  constructor(host: ComfortHost) {
    const camera = host.camera;
    this.inner = new MotionComfort({
      ...(host.post ? { post: host.post } : {}),
      ...(host.diagnostics ? { diagnostics: () => host.diagnostics!() } : {}),
      ...(camera ? { camera: { presented: () => this.fromCraft(camera.presented()) } } : {})
    });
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
    this.inner.update(dt, aspect, this.subject, travel);
  }

  status(): ComfortStatus { return this.inner.status(); }
  dispose(): void { this.inner.dispose(); }

  private fromCraft(real: ComfortPose): ComfortPose {
    const { pose, craft } = this;
    for (let i = 0; i < 3; i++) { pose.position[i] = real.position[i]! - craft[i]!; pose.target[i] = real.target[i]! - craft[i]!; }
    pose.fov = real.fov;
    return pose;
  }
}
