/**
 * Flash safety for the chase camera (WCAG 2.3.1): the shared motion smear (examples/shared/motion-comfort.ts), fed for this
 * game. Sunlit leaves over dark ones, bark, grass and river stones cross each part of the screen 6 to 8 times a second when
 * the camera runs or turns; the smear draws them out along their own path and keeps their colour.
 *
 * Two things differ from handing the shared pass the app:
 * - It sees the steady camera. The shake and zoom kick of a blast cancelled the run for single frames, and the pass then
 *   switched the picture between sharp and soft. They count as speed of their own, which only adds.
 * - It lets go slowly, so it does not switch between two quick turns.
 */
import { MotionComfort, SHORT_SMEAR, type ComfortHost, type ComfortStrength, type ComfortSubject, type ComfortUniforms } from "../../../examples/shared/motion-comfort";
import type { PresentedState } from "./presentation";

/** Between the shared short and long smear: leaves are finer and pass closer here than in the games those were made for. */
export const CHASE_SMEAR: ComfortStrength = { ...SHORT_SMEAR, from: 0.15, full: 0.35, smear: { seconds: 0.08, longest: 0.1, spacing: 8, taps: 10, behind: 0.15 } };
export const RISE_SECONDS = 0.06, RELEASE_SECONDS = 0.5;
/** A camera jump of more metres than this in a frame is a cut: a restart, another place. */
const CUT_METRES = 4;
/** The shake is counted as if everything were this near, metres. */
const SHAKE_DEPTH = 4;

/** A motion vector that follows at once when it grows and shrinks slowly. At rest it keeps its last direction. */
class SlowRelease {
  private readonly heading: number[];
  private size = 0;

  constructor(readonly out: number[]) { this.heading = out.map((_, i) => (i === 0 ? 1 : 0)); }

  /** `extra` is speed without a direction of its own. */
  follow(now: readonly number[], dt: number, extra: number): void {
    let size = 0;
    for (const v of now) size += v * v;
    size = Math.sqrt(size);
    if (size > 1e-3) for (let i = 0; i < now.length; i++) this.heading[i] = now[i]! / size;
    this.size = Math.max(size, this.size * Math.exp(-dt / RELEASE_SECONDS));
    for (let i = 0; i < this.out.length; i++) this.out[i] = this.heading[i]! * (this.size + extra);
  }

  reset(): void { this.size = 0; this.out.fill(0); }
}

export class ChaseComfort {
  /** What the pass is drawn with. */
  readonly uniforms: ComfortUniforms;
  private readonly smear: MotionComfort;
  private readonly moved: SlowRelease;
  private readonly turned: SlowRelease;
  private readonly pose = { position: [0, 0, 0], target: [0, 0, 1], fov: 52 };
  private readonly subject = { x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 0 };
  private readonly offset: [number, number, number] = [0, 0, 0];
  private act: string | undefined;
  private cut = true;
  private lens = 0;
  private jolt = 0;
  private dt = 0;

  constructor(host: ComfortHost) {
    const post = host.post, move: [number, number, number] = [0, 0, 0], turn: [number, number] = [0, 0];
    this.moved = new SlowRelease(move);
    this.turned = new SlowRelease(turn);
    this.smear = new MotionComfort({
      camera: { presented: () => this.pose },
      diagnostics: () => host.diagnostics?.(),
      ...(post ? { post: {
        addPostPass: (pass) => post.addPostPass?.(pass) ?? (() => undefined),
        setPassUniform: (pass, key, value) => post.setPassUniform?.(pass, key, key === "u_move" ? this.release(move) : key === "u_turn" ? turn : value)
      } } : {})
    }, { strength: CHASE_SMEAR });
    this.uniforms = { ...this.smear.uniforms, move, turn };
  }

  /** `offset` and `fovDelta` are the impact shake, as `syncWorldHandles` adds them to the camera. */
  update(shown: PresentedState, offset: readonly [number, number, number], fovDelta: number, aspect: number, dt: number): void {
    const { camera } = shown, { pose, subject } = this, flying = shown.act === "flight";
    this.cut = this.act !== shown.act || Math.hypot(camera.posX - pose.position[0]!, camera.posY - pose.position[1]!, camera.posZ - pose.position[2]!) > CUT_METRES;
    this.act = shown.act;
    pose.position[0] = camera.posX; pose.position[1] = camera.posY; pose.position[2] = camera.posZ;
    pose.target[0] = camera.lookX; pose.target[1] = camera.lookY; pose.target[2] = camera.lookZ;
    pose.fov = Math.max(36, Math.min(82, camera.fov + fovDelta));

    const lens = Math.tan((pose.fov * Math.PI) / 360), shaken = Math.hypot(offset[0] - this.offset[0], offset[1] - this.offset[1], offset[2] - this.offset[2]);
    for (let i = 0; i < 3; i++) this.offset[i] = offset[i]!;
    if (dt > 0) {
      // Frame widths a second: the shake, and a zoom as it looks half way out from the middle.
      const zoom = this.lens > 0 ? Math.abs(Math.log(lens / this.lens)) / 4 : 0, now = (shaken / SHAKE_DEPTH / (2 * lens * aspect) + zoom) / dt;
      this.jolt += (now - this.jolt) * (1 - Math.exp(-dt / (now > this.jolt ? RISE_SECONDS : RELEASE_SECONDS)));
    }
    this.lens = lens;
    this.dt = dt;

    // The hero (with the eagle in flight) stays sharp.
    subject.x = flying ? shown.flightX : shown.playerX;
    subject.y = flying ? shown.flightY - 1.6 : shown.playerY + 0.95;
    subject.z = flying ? shown.flightZ : shown.playerZ;
    subject.halfWidth = flying ? 5 : 0.75; subject.halfHeight = flying ? 3 : 1.15; subject.halfDepth = flying ? 4 : 0.7;
    this.smear.update(dt, aspect, subject satisfies ComfortSubject);
  }

  dispose(): void { this.smear.dispose(); }

  /** Runs once a frame, when the shared pass hands over its motion. */
  private release(move: readonly number[]): readonly number[] {
    const { move: nowMove, turn: nowTurn, lens } = this.smear.uniforms;
    if (this.cut) {
      this.moved.reset(); this.turned.reset();
      this.jolt = 0;
    } else {
      this.moved.follow(nowMove, this.dt, 0);
      this.turned.follow(nowTurn, this.dt, this.jolt * 2 * lens[0]);
    }
    return move;
  }
}

/** Full-screen colour flashes: faint, and at most two a second whatever happens in a fight. */
export class ScreenFlashLimiter {
  static readonly GAP_SECONDS = 0.5;
  static readonly MAX_STRENGTH = 0.16;
  private last = -Infinity;

  constructor(private readonly draw: (color: string, strength: number) => void) {}

  flash(color: string, strength: number, seconds: number): boolean {
    if (seconds >= this.last && seconds - this.last < ScreenFlashLimiter.GAP_SECONDS) return false;
    this.last = seconds;
    this.draw(color, Math.min(ScreenFlashLimiter.MAX_STRENGTH, strength));
    return true;
  }
}
