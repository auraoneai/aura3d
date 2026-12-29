/**
 * Flash safety for the chase camera (WCAG 2.3.1).
 *
 * Sunlit leaves over dark ones, bark, grass and river stones are safe while they stand still. When the camera runs or
 * turns, the same detail crosses each part of the screen 6 to 8 times a second at full contrast, which is a flashing
 * hazard. So detail fades towards the average of its surroundings by how fast it moves across the screen: far scenery
 * ahead stays sharp, near and sideways scenery softens, and the hero, who hardly moves on screen, is left alone.
 *
 * Four post passes: three at 1/16 size make the local average, one mixes it in. Always on, for every player.
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";
import type { PresentedState } from "./presentation";

/** Screen speed in frame widths a second: no fade up to `from`, the full fade from `full` on. */
export const COMFORT = { from: 0.12, full: 0.5, keep: 0.3, attackSeconds: 0.06, holdSeconds: 0.55 } as const;

const AVERAGE = "ramayan-comfort-average", BLUR_X = "ramayan-comfort-blur-x", BLUR_Y = "ramayan-comfort-blur-y";
const MIX = "ramayan-comfort";
/** Half width of the average, as a share of the frame width. */
const AVERAGE_REACH = 0.06;

// Bright pixels are compressed before averaging, so the sun or a spark does not light up its whole neighbourhood.
const AVERAGE_GLSL = /* glsl */ `
void main() {
  vec3 sum = vec3(0.0);
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 4; x++) {
      vec3 c = max(texture(u_color, v_uv + u_texelSize * (vec2(float(x), float(y)) * 4.0 - 6.0)).rgb, vec3(0.0));
      sum += c / (1.0 + max(c.r, max(c.g, c.b)));
    }
  }
  outColor = vec4(sum / 16.0, 1.0);
}`;

const blurGlsl = (axis: "x" | "y"): string => /* glsl */ `
void main() {
  vec2 reach = ${axis === "x" ? `vec2(${AVERAGE_REACH}, 0.0)` : `vec2(0.0, ${AVERAGE_REACH} * u_texelSize.y / max(u_texelSize.x, 1e-6))`};
  vec3 sum = vec3(0.0);
  for (int i = -4; i <= 4; i++) sum += texture(u_color, v_uv + reach * (float(i) / 4.0)).rgb;
  outColor = vec4(sum / 9.0, 1.0);
}`;

/** `screenSpeed` below is the same formula. */
const MIX_GLSL = /* glsl */ `
uniform sampler2D u_average;
uniform vec3 u_move;
uniform vec2 u_turn;
uniform vec2 u_lens;
uniform vec4 u_subject;
uniform vec2 u_subjectReach;

void main() {
  vec4 source = texture(u_color, v_uv);
  float z = clamp(texture(u_depthLinear, v_uv).r, 0.2, 400.0);
  vec2 s = (v_uv * 2.0 - 1.0) * u_lens;
  vec2 v = (s * u_move.z - u_move.xy) / z - u_turn - s * dot(s, u_turn);
  float speed = length(v) / (2.0 * u_lens.x);
  float fade = smoothstep(${COMFORT.from.toFixed(2)}, ${COMFORT.full.toFixed(2)}, speed);
  vec2 off = (v_uv - u_subject.xy) / max(u_subject.zw, vec2(1e-4));
  float subject = (1.0 - smoothstep(0.75, 1.0, length(off)))
    * (1.0 - smoothstep(0.7, 1.0, abs(z - u_subjectReach.x) / max(u_subjectReach.y, 1e-4)));
  fade *= 1.0 - subject;
  vec3 c = max(source.rgb, vec3(0.0));
  vec3 near = c / (1.0 + max(c.r, max(c.g, c.b)));
  vec3 mixed = mix(near, texture(u_average, v_uv).rgb, fade * ${(1 - COMFORT.keep).toFixed(2)});
  vec3 open = mixed / max(1.0 - max(mixed.r, max(mixed.g, mixed.b)), 0.004);
  outColor = vec4(mix(source.rgb, open, step(0.001, fade)), source.a);
}`;

export interface ComfortUniforms {
  /** Camera velocity along its own right, up and forward axes, metres a second. */
  readonly move: [number, number, number];
  /** Turn rate to the right and up, radians a second. */
  readonly turn: [number, number];
  /** Tangent of half the horizontal and vertical field of view. */
  readonly lens: [number, number];
  /** Hero ellipse in uv (origin bottom left): centre and half axes. */
  readonly subject: [number, number, number, number];
  /** Hero depth and the depth range around it, metres. */
  readonly subjectReach: [number, number];
}

/** Speed across the screen, in frame widths a second, of a still point `depth` metres ahead at `u`, `v` (uv). */
export function screenSpeed({ move, turn, lens }: ComfortUniforms, u: number, v: number, depth: number): number {
  const x = (u * 2 - 1) * lens[0], y = (v * 2 - 1) * lens[1], bend = x * turn[0] + y * turn[1];
  return Math.hypot((x * move[2] - move[0]) / depth - turn[0] - x * bend, (y * move[2] - move[1]) / depth - turn[1] - y * bend) / (2 * lens[0]);
}

/** Share of the contrast that is left at a screen speed. */
export function contrastKept(speed: number): number {
  const t = Math.min(1, Math.max(0, (speed - COMFORT.from) / (COMFORT.full - COMFORT.from)));
  return 1 - (1 - COMFORT.keep) * t * t * (3 - 2 * t);
}

export function comfortPasses(uniforms: ComfortUniforms): readonly AuraCustomPostPass[] {
  const small = { insertAt: "before-tonemap", swap: false, scale: 1 / 16 } as const;
  return [
    effects.shaderPass({ ...small, name: AVERAGE, saveAs: AVERAGE, glsl: AVERAGE_GLSL }),
    effects.shaderPass({ ...small, name: BLUR_X, source: AVERAGE, saveAs: BLUR_X, glsl: blurGlsl("x") }),
    effects.shaderPass({ ...small, name: BLUR_Y, source: BLUR_X, saveAs: BLUR_Y, glsl: blurGlsl("y") }),
    effects.shaderPass({
      name: MIX, insertAt: "before-tonemap", inputs: ["color", "depth"], reads: { u_average: BLUR_Y }, glsl: MIX_GLSL,
      uniforms: { u_move: uniforms.move, u_turn: uniforms.turn, u_lens: uniforms.lens, u_subject: uniforms.subject, u_subjectReach: uniforms.subjectReach }
    })
  ];
}

interface ComfortHost {
  readonly post?: {
    addPostPass(pass: AuraCustomPostPass): () => void;
    setPassUniform?(pass: string, key: string, value: number | readonly number[]): void;
  } | undefined;
}

/** A jump of the camera, not a movement: another act, a restart. */
const CUT_METRES = 4, CUT_RADIANS = 0.9;

/** Follows the drawn camera and feeds the passes. The passes outlive `setScene`. */
export class MotionComfort {
  readonly uniforms: ComfortUniforms = { move: [0, 0, 0], turn: [0, 0], lens: [1, 1], subject: [0.5, 0.5, 0, 0], subjectReach: [4, 1] };
  private readonly releases: (() => void)[] = [];
  private readonly eye: [number, number, number] = [0, 0, 0];
  private yaw = 0;
  private pitch = 0;
  private act: string | undefined;
  private readonly moved = new HeldMotion();
  private readonly turned = new HeldMotion();

  constructor(private readonly host: ComfortHost) {
    if (host.post) for (const pass of comfortPasses(this.uniforms)) this.releases.push(host.post.addPostPass(pass));
  }

  /** `offset` and `fovDelta` are the impact shake, as `syncWorldHandles` adds them to the camera. */
  update(shown: PresentedState, offset: readonly [number, number, number], fovDelta: number, aspect: number, dt: number): void {
    const { camera } = shown, { move, turn, lens, subject, subjectReach } = this.uniforms;
    const x = camera.posX + offset[0], y = camera.posY + offset[1], z = camera.posZ + offset[2];
    const dx = camera.lookX - x, dy = camera.lookY - y, dz = camera.lookZ - z, flat = Math.hypot(dx, dz) || 1e-6;
    const yaw = Math.atan2(dx, dz), pitch = Math.atan2(dy, flat);
    const sinYaw = dx / flat, cosYaw = dz / flat, sinPitch = Math.sin(pitch), cosPitch = Math.cos(pitch);
    lens[1] = Math.tan((Math.max(36, Math.min(82, camera.fov + fovDelta)) * Math.PI) / 360);
    lens[0] = lens[1] * aspect;

    const mx = x - this.eye[0], my = y - this.eye[1], mz = z - this.eye[2];
    // Facing +Z, the right of the screen is -X, so a growing yaw turns left.
    const right = Math.atan2(Math.sin(this.yaw - yaw), Math.cos(this.yaw - yaw)), up = pitch - this.pitch;
    const cut = this.act !== shown.act || Math.hypot(mx, my, mz) > CUT_METRES || Math.abs(right) > CUT_RADIANS;
    this.eye[0] = x; this.eye[1] = y; this.eye[2] = z;
    this.yaw = yaw;
    this.pitch = pitch;
    this.act = shown.act;
    if (cut) { this.moved.reset(move); this.turned.reset(turn); }
    else if (dt > 0) {
      const ahead = mx * sinYaw + mz * cosYaw;
      this.moved.follow(move, dt, (mz * sinYaw - mx * cosYaw) / dt, (my * cosPitch - ahead * sinPitch) / dt, (ahead * cosPitch + my * sinPitch) / dt);
      this.turned.follow(turn, dt, (right * cosPitch) / dt, up / dt);
    }

    // The hero (with the eagle in flight) keeps full contrast.
    const flying = shown.act === "flight";
    const hx = (flying ? shown.flightX : shown.playerX) - x, hy = (flying ? shown.flightY - 1.6 : shown.playerY + 0.95) - y, hz = (flying ? shown.flightZ : shown.playerZ) - z;
    const along = hx * sinYaw + hz * cosYaw, depth = Math.max(0.3, along * cosPitch + hy * sinPitch);
    const width = flying ? 5 : 0.95, height = flying ? 3 : 1.25;
    subject[0] = 0.5 + (hz * sinYaw - hx * cosYaw) / depth / lens[0] / 2;
    subject[1] = 0.5 + (hy * cosPitch - along * sinPitch) / depth / lens[1] / 2;
    subject[2] = width / depth / lens[0] / 2;
    subject[3] = height / depth / lens[1] / 2;
    subjectReach[0] = depth;
    subjectReach[1] = flying ? 4 : 1;

    const set = this.host.post?.setPassUniform;
    if (!set || this.releases.length === 0) return;
    set.call(this.host.post, MIX, "u_move", move);
    set.call(this.host.post, MIX, "u_turn", turn);
    set.call(this.host.post, MIX, "u_lens", lens);
    set.call(this.host.post, MIX, "u_subject", subject);
    set.call(this.host.post, MIX, "u_subjectReach", subjectReach);
  }

  dispose(): void {
    for (const release of this.releases.splice(0)) release();
  }
}

/**
 * A smoothed motion vector. Its length rises fast and falls slowly, so contrast does not return between two quick turns;
 * it is kept apart from the direction, or a shake to and fro would average to nothing.
 */
class HeldMotion {
  private readonly heading: [number, number, number] = [0, 0, 0];
  private speed = 0;

  follow(out: number[], dt: number, x: number, y: number, z = 0): void {
    const { heading } = this, now = Math.hypot(x, y, z), aim = 1 - Math.exp(-dt / COMFORT.attackSeconds);
    this.speed += (now - this.speed) * (now > this.speed ? aim : 1 - Math.exp(-dt / COMFORT.holdSeconds));
    // At rest the last direction stands while the speed runs out.
    if (now > 1e-3) {
      heading[0] += (x - heading[0]) * aim;
      heading[1] += (y - heading[1]) * aim;
      heading[2] += (z - heading[2]) * aim;
    }
    const scale = this.speed / (Math.hypot(heading[0], heading[1], heading[2]) || 1);
    for (let i = 0; i < out.length; i++) out[i] = heading[i]! * scale;
  }

  reset(out: number[]): void {
    this.heading.fill(0);
    this.speed = 0;
    out.fill(0);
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
