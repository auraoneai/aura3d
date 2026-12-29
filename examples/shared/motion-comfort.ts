/**
 * Flash safety for a moving camera (WCAG 2.3.1), presentation only.
 *
 * Bright sky between dark trees, sunlit grass and hard edges are safe while they stand still. When the camera runs or
 * turns, the same detail crosses each part of the screen 6 to 11 times a second at full contrast, which is a flashing
 * hazard. So local contrast fades towards the average of its surroundings by how fast it crosses the screen: the far view
 * ahead stays sharp, near and sideways scenery softens, and the subject (the hero) keeps full contrast.
 *
 * The speed comes from the camera pose the engine presented, so rigs, cuts, shakes and kicks all count. Four post passes:
 * three at 1/16 size make the local average, one full-size pass mixes it in. Always on, for every player and tier; `status()` tells
 * whether the engine recorded the draw, because a skipped pass protects nobody. It cannot see a draw the GPU rejected.
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";

/** Screen speeds are in frame widths a second: no fade up to `from`, the full fade from `full` on, `keep` of the contrast left. */
export const COMFORT = { from: 0.2, full: 0.6, keep: 0.3, attackSeconds: 0.06, holdSeconds: 0.55 } as const;

const PASS = { average: "motion-comfort-average", blurX: "motion-comfort-blur-x", blurY: "motion-comfort-blur-y", mix: "motion-comfort" } as const;
/** Half width of the average, as a share of the frame width. */
const AVERAGE_REACH = 0.12;
/** A jump of the camera, not a movement: another world, a restart, a cut. */
const CUT_METRES = 4, CUT_RADIANS = 0.9;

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
  for (int i = -6; i <= 6; i++) sum += texture(u_color, v_uv + reach * (float(i) / 6.0)).rgb;
  outColor = vec4(sum / 13.0, 1.0);
}`;

/** `screenSpeed` below is the same formula. A frame without depth reads 0 and is treated as 8 m away. */
const MIX_GLSL = /* glsl */ `
uniform sampler2D u_average;
uniform vec3 u_move;
uniform vec2 u_turn;
uniform vec2 u_lens;
uniform vec4 u_subject;
uniform vec2 u_subjectReach;

void main() {
  vec4 source = texture(u_color, v_uv);
  float raw = texture(u_depthLinear, v_uv).r;
  float z = raw > 0.0 ? clamp(raw, 0.2, 400.0) : 8.0;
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

// WebGPU twins. Their uv runs top-down. Bindings: uniforms (a header, then one vec4 per uniform), sampler, colour, depth, saved buffers.
// Every declared binding must be used: the engine derives the layout from the shader, so WebGPU drops an unused one, rejects the
// bind group and draws nothing, while `status()` still reports the pass as run. The average then stays black and the fade darkens.
const WGSL_INPUTS = /* wgsl */ `
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;`;

const AVERAGE_WGSL = /* wgsl */ `
struct Frame { header: vec4<f32>, };
@group(0) @binding(0) var<uniform> u_frame: Frame;${WGSL_INPUTS}
@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  var sum = vec3<f32>(0.0);
  for (var y = 0; y < 4; y = y + 1) {
    for (var x = 0; x < 4; x = x + 1) {
      let c = max(textureSampleLevel(u_color, u_sampler, uv + u_frame.header.xy * (vec2<f32>(f32(x), f32(y)) * 4.0 - vec2<f32>(6.0)), 0.0).rgb, vec3<f32>(0.0));
      sum = sum + c / (1.0 + max(c.r, max(c.g, c.b)));
    }
  }
  return vec4<f32>(sum / 16.0, 1.0);
}`;

const blurWgsl = (axis: "x" | "y"): string => /* wgsl */ `
struct Frame { header: vec4<f32>, };
@group(0) @binding(0) var<uniform> u_frame: Frame;${WGSL_INPUTS}
@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let reach = vec2<f32>(${axis === "x" ? "1.0, 0.0" : "0.0, 1.0"}) * ${AVERAGE_REACH} * vec2<f32>(1.0, u_frame.header.y / max(u_frame.header.x, 1e-6));
  var sum = vec3<f32>(0.0);
  for (var i = -6; i <= 6; i = i + 1) { sum = sum + textureSampleLevel(u_color, u_sampler, uv + reach * (f32(i) / 6.0), 0.0).rgb; }
  return vec4<f32>(sum / 13.0, 1.0);
}`;

const MIX_WGSL = /* wgsl */ `
struct Comfort { header: vec4<f32>, travel: vec4<f32>, turn: vec4<f32>, lens: vec4<f32>, subject: vec4<f32>, reach: vec4<f32>, };
@group(0) @binding(0) var<uniform> u_comfort: Comfort;${WGSL_INPUTS}
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;
@group(0) @binding(4) var u_average: texture_2d<f32>;
@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let source = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let size = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let raw = textureLoad(u_depthLinear, clamp(vec2<i32>(uv * vec2<f32>(size)), vec2<i32>(0), size - vec2<i32>(1)), 0).r;
  let z = select(8.0, clamp(raw, 0.2, 400.0), raw > 0.0);
  let up_uv = vec2<f32>(uv.x, 1.0 - uv.y);
  let turn = u_comfort.turn.xy;
  let lens = u_comfort.lens.xy;
  let s = (up_uv * 2.0 - vec2<f32>(1.0)) * lens;
  let v = (s * u_comfort.travel.z - u_comfort.travel.xy) / z - turn - s * dot(s, turn);
  let speed = length(v) / (2.0 * lens.x);
  let off = (up_uv - u_comfort.subject.xy) / max(u_comfort.subject.zw, vec2<f32>(1e-4));
  let subject = (1.0 - smoothstep(0.75, 1.0, length(off)))
    * (1.0 - smoothstep(0.7, 1.0, abs(z - u_comfort.reach.x) / max(u_comfort.reach.y, 1e-4)));
  let fade = smoothstep(${COMFORT.from.toFixed(2)}, ${COMFORT.full.toFixed(2)}, speed) * (1.0 - subject);
  let c = max(source.rgb, vec3<f32>(0.0));
  let near = c / (1.0 + max(c.r, max(c.g, c.b)));
  let mixed = mix(near, textureSampleLevel(u_average, u_sampler, uv, 0.0).rgb, fade * ${(1 - COMFORT.keep).toFixed(2)});
  let open = mixed / max(1.0 - max(mixed.r, max(mixed.g, mixed.b)), 0.004);
  return vec4<f32>(mix(source.rgb, open, step(0.001, fade)), source.a);
}`;

export interface ComfortUniforms {
  /** Camera velocity along its own right, up and forward axes, metres a second. */
  readonly move: [number, number, number];
  /** Turn rate to the right and up, radians a second. */
  readonly turn: [number, number];
  /** Tangent of half the horizontal and vertical field of view. */
  readonly lens: [number, number];
  /** Subject ellipse in uv (origin bottom left): centre and half axes. */
  readonly subject: [number, number, number, number];
  /** Subject depth and the depth range around it, metres. */
  readonly subjectReach: [number, number];
}

/** What stays sharp: a world point and the half extents around it, metres. */
export interface ComfortSubject { readonly x: number; readonly y: number; readonly z: number; readonly halfWidth: number; readonly halfHeight: number; readonly halfDepth: number }

export interface ComfortPose { readonly position: readonly number[]; readonly target: readonly number[]; readonly fov: number }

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
    effects.shaderPass({ ...small, name: PASS.average, saveAs: PASS.average, glsl: AVERAGE_GLSL, wgsl: AVERAGE_WGSL }),
    effects.shaderPass({ ...small, name: PASS.blurX, source: PASS.average, saveAs: PASS.blurX, glsl: blurGlsl("x"), wgsl: blurWgsl("x") }),
    effects.shaderPass({ ...small, name: PASS.blurY, source: PASS.blurX, saveAs: PASS.blurY, glsl: blurGlsl("y"), wgsl: blurWgsl("y") }),
    effects.shaderPass({
      name: PASS.mix, insertAt: "before-tonemap", inputs: ["color", "depth"], reads: { u_average: PASS.blurY }, glsl: MIX_GLSL, wgsl: MIX_WGSL,
      // The WGSL twin reads these by position.
      uniforms: { u_move: uniforms.move, u_turn: uniforms.turn, u_lens: uniforms.lens, u_subject: uniforms.subject, u_subjectReach: uniforms.subjectReach }
    })
  ];
}

/** `running`: submitted on the last frame (not proof of a correct picture). `skipped`: added, but the engine did not draw it. `absent`: this app has no post chain. */
export type ComfortStatus = "running" | "skipped" | "absent";

export interface ComfortHost {
  diagnostics?(): unknown;
  readonly camera?: { presented(): ComfortPose } | undefined;
  readonly post?: {
    addPostPass?(pass: AuraCustomPostPass): () => void;
    setPassUniform?(pass: string, key: string, value: number | readonly number[]): void;
  } | undefined;
}

/** `window.__AURA_MOTION_COMFORT__()` gives the status of the page's pass to GPU checks. */
const probe = globalThis as { __AURA_MOTION_COMFORT__?: () => ComfortStatus };

type Axis = [number, number, number];
const dot = (a: Axis, b: Axis): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Follows the presented camera and feeds the passes. The passes outlive `setScene`; call `dispose` with the app. */
export class MotionComfort {
  readonly uniforms: ComfortUniforms = { move: [0, 0, 0], turn: [0, 0], lens: [1, 1], subject: [0.5, 0.5, 0, 0], subjectReach: [4, 1] };
  private readonly releases: (() => void)[] = [];
  private readonly eye: Axis = [0, 0, 0];
  private readonly forward: Axis = [0, 0, -1];
  private readonly right: Axis = [1, 0, 0];
  private readonly up: Axis = [0, 1, 0];
  private readonly moved = new HeldMotion();
  private readonly turned = new HeldMotion();
  private seen = false;
  private readonly report = (): ComfortStatus => this.status();

  constructor(private readonly host: ComfortHost) {
    const post = host.post;
    if (post?.addPostPass) for (const pass of comfortPasses(this.uniforms)) this.releases.push(post.addPostPass(pass));
    probe.__AURA_MOTION_COMFORT__ = this.report;
  }

  /**
   * Once per drawn frame with the real frame time. Without a subject the whole view may soften. `travel` is for games that keep the
   * camera still and scroll the world past it: the velocity, in metres a second, the camera would have if the scenery stood still.
   */
  update(dt: number, aspect: number, subject: ComfortSubject | null, travel?: readonly [number, number, number]): void {
    const pose = this.host.camera?.presented();
    if (!pose || this.releases.length === 0) return;
    const { move, turn, lens } = this.uniforms, { eye, forward, right, up } = this;
    const [x, y, z] = pose.position as Axis;
    const fx = pose.target[0]! - x, fy = pose.target[1]! - y, fz = pose.target[2]! - z, length = Math.hypot(fx, fy, fz) || 1;
    lens[1] = Math.tan((Math.max(10, Math.min(120, pose.fov)) * Math.PI) / 360);
    lens[0] = lens[1] * Math.max(0.2, aspect);

    // Measured against the axes of the frame before.
    const toRight = Math.atan2((fx * right[0] + fy * right[1] + fz * right[2]) / length, (fx * forward[0] + fy * forward[1] + fz * forward[2]) / length);
    const toUp = Math.asin(Math.max(-1, Math.min(1, (fx * up[0] + fy * up[1] + fz * up[2]) / length)));
    const mx = x - eye[0], my = y - eye[1], mz = z - eye[2];
    const cut = !this.seen || Math.hypot(mx, my, mz) > CUT_METRES || Math.hypot(toRight, toUp) > CUT_RADIANS;
    this.seen = true;
    eye[0] = x; eye[1] = y; eye[2] = z;
    forward[0] = fx / length; forward[1] = fy / length; forward[2] = fz / length;
    const flat = Math.hypot(forward[0], forward[2]) || 1e-6;
    right[0] = -forward[2] / flat; right[1] = 0; right[2] = forward[0] / flat;
    up[0] = -forward[1] * right[2]; up[1] = flat; up[2] = forward[1] * right[0];
    if (cut) { this.moved.reset(move); this.turned.reset(turn); }
    else if (dt > 1e-4) {
      const step = Math.min(dt, 0.1), vx = mx / step + (travel?.[0] ?? 0), vy = my / step + (travel?.[1] ?? 0), vz = mz / step + (travel?.[2] ?? 0);
      this.moved.follow(move, step, vx * right[0] + vz * right[2], vx * up[0] + vy * up[1] + vz * up[2], vx * forward[0] + vy * forward[1] + vz * forward[2]);
      this.turned.follow(turn, step, toRight / step, toUp / step);
    }
    this.placeSubject(subject);

    const post = this.host.post;
    if (!post?.setPassUniform) return;
    post.setPassUniform(PASS.mix, "u_move", move);
    post.setPassUniform(PASS.mix, "u_turn", turn);
    post.setPassUniform(PASS.mix, "u_lens", lens);
    post.setPassUniform(PASS.mix, "u_subject", this.uniforms.subject);
    post.setPassUniform(PASS.mix, "u_subjectReach", this.uniforms.subjectReach);
  }

  /** Reads the engine's own record of the last frame. For evidence and checks, not for every frame. */
  status(): ComfortStatus {
    if (this.releases.length === 0) return "absent";
    const report = this.host.diagnostics?.() as { readonly post?: { readonly stagesRan?: readonly string[] } } | undefined;
    return report?.post?.stagesRan?.includes(`custom:prd03.custom.${PASS.mix}@before-tonemap`) ? "running" : "skipped";
  }

  private placeSubject(at: ComfortSubject | null): void {
    const { subject, subjectReach, lens } = this.uniforms;
    subject[2] = subject[3] = 0;
    if (!at) return;
    const to: Axis = [at.x - this.eye[0], at.y - this.eye[1], at.z - this.eye[2]], depth = dot(to, this.forward);
    if (depth < 0.3) return;
    subject[0] = 0.5 + dot(to, this.right) / depth / lens[0] / 2;
    subject[1] = 0.5 + dot(to, this.up) / depth / lens[1] / 2;
    subject[2] = at.halfWidth / depth / lens[0] / 2;
    subject[3] = at.halfHeight / depth / lens[1] / 2;
    subjectReach[0] = depth;
    subjectReach[1] = at.halfDepth;
  }

  dispose(): void {
    for (const release of this.releases.splice(0)) release();
    if (probe.__AURA_MOTION_COMFORT__ === this.report) delete probe.__AURA_MOTION_COMFORT__;
  }
}

/**
 * A smoothed motion vector. Its length rises fast and falls slowly, so contrast does not return between two quick turns;
 * it is kept apart from the direction, or a shake to and fro would average to nothing.
 */
class HeldMotion {
  private readonly heading: Axis = [0, 0, 0];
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
