/**
 * Flash safety at speed (WCAG 2.3.1). At 30 to 58 m/s the near facades, shopfronts and palms cross the sides of the frame so
 * fast that bright walls and dark windows alternate up to 8 times a second over half of a viewing window, a general
 * flash, and on brick streets a saturated-red one. One colour pass mixes the picture with streaks along the line each
 * pixel really travels, which averages wall and window: the contrast that flashes goes, the sharp picture stays readable
 * underneath. The road ahead, the horizon and the courier stay sharp, and a parked car has no streaks at all.
 *
 * It is the game's only motion pass: with a second one on top, most of the street was unreadable in a turn. What it leaves in
 * turns (crosswalks, lines, kerbs) is kept small by the wet paint and paving colours in wet.ts.
 *
 * This is the default for every player and tier, not an accessibility option. Presentation only.
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";

export const SPEED_STREAK_PASS = "courier-speed-streaks";

export const STREAKS = {
  /**
   * Speed (m/s) where the streaks start, and where they are full. Up to 83 km/h (23 m/s) a building still reads as a building.
   * They can come this late because the street itself is calm (look.ts FACADE_CALM and FACADE_EVEN, wet.ts, city.ts TRIM_CALM).
   */
  from: 2.5,
  full: 30,
  /** Between `at` and `until` (m/s) the streaks hold this share of their strength, so that buildings keep their colour and outline. */
  cruise: { share: 0.6, at: 9, until: 23 },
  /** Share of the picture the streaks replace. In the drive film (drive-flash.test.ts) 0.55 already passes; 0.7 leaves some margin. */
  mix: 0.7,
  /** Streak length as a share of the distance to the point the car drives towards. */
  length: 0.5,
  /** Distance from that point (in frame heights) where the streaks start, and where they are full. */
  inner: 0.18,
  outer: 0.42,
  /**
   * Most of the light red may hold where the streaks are, before tone mapping. Brick against glass is a saturated-red
   * flash (its own, stricter limit) from a red share of 0.8 on screen, however soft the edges are.
   */
  redShare: 0.62,
  /** The courier with its roof load, metres (the model is 2.15 x 2.04 x 4.28): half width, height, half length. */
  car: { halfWidth: 1.1, height: 2.1, halfLength: 2.2 },
  /** Share of the sharp zone that is fully sharp (the whole car is fitted into it, and nothing in it leaves a trail), and where the streaks are full again. */
  sharp: 0.9,
  rim: 1.12
} as const;

/**
 * Turns on an upright screen (flash safety). A phone sees about 31 degrees across, a third of a wide screen, so in a turn whole
 * buildings, the sky and, where a wall pushes the camera in, the courier itself cross the picture 4 or more times a second. No
 * streak along the road helps against that. While the view turns, light and dark come `share` of the way (in stops) to
 * `light`, hue kept, and let go `hold` seconds after. Wide screens get none of this.
 */
export const TURN_CALM = { share: 0.5, light: 0.18, floor: 0.01, from: 0.15, full: 0.5, attack: 0.08, hold: 1.2 } as const;
/** Factor on a scene luminance at a calm of `amount` (0 to `TURN_CALM.share`). The shaders below do the same. */
export const turnCalmGain = (light: number, amount: number): number => (TURN_CALM.light / Math.max(light, TURN_CALM.floor)) ** amount;

/** Follows how fast the view turns. One per camera. */
export class TurnCalm {
  private yaw = Number.NaN;
  private level = 0;
  /** Calm for the frame about to be drawn; `dt` in seconds since the last one. */
  step(eye: Vec3, look: Vec3, aspect: number, dt: number): number {
    const yaw = Math.atan2(look[0] - eye[0], look[2] - eye[2]), turned = Math.abs(Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)));
    this.yaw = yaw;
    if (aspect >= 1) return this.level = 0;
    if (!(dt > 0)) return this.level * TURN_CALM.share;
    // half a radian in one frame is a cut, not a turn
    const t = turned < 0.5 ? Math.min(1, Math.max(0, (turned / dt - TURN_CALM.from) / (TURN_CALM.full - TURN_CALM.from))) : 0, want = t * t * (3 - 2 * t);
    this.level += (want - this.level) * (1 - Math.exp(-dt / (want > this.level ? TURN_CALM.attack : TURN_CALM.hold)));
    if (this.level < 0.002) this.level = 0;
    return this.level * TURN_CALM.share;
  }
}

export type Vec3 = readonly [number, number, number];
export interface StreakView {
  /** Seconds since the last frame; without it the turn calm stands still. */
  readonly dt?: number;
  readonly eye: Vec3;
  readonly look: Vec3;
  readonly fovDeg: number;
  readonly aspect: number;
  readonly car: { readonly x: number; readonly z: number; readonly heading: number; readonly speed: number };
}

/** 0..1 for a speed in m/s, forwards or backwards. */
export function streakAmount(speed: number): number {
  const v = Math.abs(speed), { share, at, until } = STREAKS.cruise;
  const ramp = (a: number, b: number): number => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  return v >= STREAKS.full ? 1 : share * ramp(STREAKS.from, at) + (1 - share) * ramp(until, STREAKS.full);
}

export interface StreakUniforms {
  /** Travel direction seen by the camera: right, up, forward; then the streak share. */
  readonly u_travel: [number, number, number, number];
  /** Centre and half axes of the sharp zone round the courier, tangent units. */
  readonly u_hero: [number, number, number, number];
  /** tan(fov / 2), the frame aspect, and the turn calm (`TurnCalm`, always 0 on a wide screen). */
  readonly u_lens: [number, number, number, number];
}

const across = new Float64Array(8), above = new Float64Array(8);

/** Distance in a rounded box, 1 on its edge: hugs a car closer than an ellipse, so the road beside it keeps its streaks. */
export const boxGap = (x: number, y: number): number => Math.sqrt(Math.hypot(x * x, y * y));

export const createStreakUniforms = (): StreakUniforms => ({ u_travel: [0, 0, 1, 0], u_hero: [0, -10, 1, 1], u_lens: [0.6, 16 / 9, 0, 0] });

/** Writes one frame's values into `out` (no allocation). */
export function writeStreakUniforms(view: StreakView, out: StreakUniforms): StreakUniforms {
  const { eye, look, car } = view;
  let fx = look[0] - eye[0], fy = look[1] - eye[1], fz = look[2] - eye[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;
  // camera right = forward x up, camera up = right x forward
  let rx = -fz, rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl; rz /= rl;
  const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
  const way = car.speed < 0 ? -1 : 1;
  const dx = Math.sin(car.heading) * way, dz = Math.cos(car.heading) * way;
  out.u_travel[0] = dx * rx + dz * rz;
  out.u_travel[1] = dx * ux + dz * uz;
  out.u_travel[2] = dx * fx + dz * fz;
  out.u_travel[3] = STREAKS.mix * streakAmount(car.speed);
  // The rear bumper is nearest to the chase camera, so it is larger on screen than its metres suggest, and in a drift the
  // car shows its side: the zone is fitted round the eight projected corners instead of a fixed size.
  const sin = Math.sin(car.heading), cos = Math.cos(car.heading), size = STREAKS.car;
  let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
  for (let k = 0; k < 8; k++) {
    const a = k & 1 ? size.halfWidth : -size.halfWidth, b = k & 4 ? size.halfLength : -size.halfLength;
    const x = car.x + a * cos + b * sin - eye[0], y = (k & 2 ? size.height : 0) - eye[1], z = car.z - a * sin + b * cos - eye[2];
    // a corner beside or behind the lens (a camera squeezed at a wall): treated as very close, so the zone only grows
    const depth = Math.max(0.3, x * fx + y * fy + z * fz);
    across[k] = (x * rx + z * rz) / depth;
    above[k] = (x * ux + y * uy + z * uz) / depth;
    left = Math.min(left, across[k]!); right = Math.max(right, across[k]!);
    low = Math.min(low, above[k]!); high = Math.max(high, above[k]!);
  }
  const u = (left + right) / 2, v = (low + high) / 2, w = (right - left) / 2, h = (high - low) / 2;
  let reach = 0;
  for (let k = 0; k < 8; k++) reach = Math.max(reach, boxGap((across[k]! - u) / w, (above[k]! - v) / h));
  out.u_hero[0] = u;
  out.u_hero[1] = v;
  out.u_hero[2] = (w * reach) / STREAKS.sharp;
  out.u_hero[3] = (h * reach) / STREAKS.sharp;
  out.u_lens[0] = Math.tan((view.fovDeg * Math.PI) / 360);
  out.u_lens[1] = view.aspect > 0 ? view.aspect : 16 / 9;
  return out;
}

/** Weight of luminance in the red cap: keeps the brightness and takes the share down to exactly `redShare`. */
const RED_K = (3 * STREAKS.redShare - 1).toFixed(4);

const glsl = (taps: number): string => /* glsl */ `
uniform vec4 u_travel;
uniform vec4 u_hero;
uniform vec4 u_lens;
float heroGap(vec2 p) { vec2 d = (p - u_hero.xy) / u_hero.zw; return sqrt(length(d * d)); }
vec3 calmed(vec3 c, float calm) { return c * pow(${TURN_CALM.light} / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), ${TURN_CALM.floor}), calm); }
void main() {
  vec4 c = texture(u_color, v_uv);
  vec2 lens = vec2(u_lens.x * u_lens.y, u_lens.x);
  vec2 p = (v_uv * 2.0 - 1.0) * lens;
  // where this point of the picture moves when the car drives on: away from the vanishing point, or sideways in a side view
  vec2 along = p * u_travel.z - u_travel.xy;
  float amount = u_travel.w * smoothstep(${STREAKS.inner}, ${STREAKS.outer}, length(along) / (2.0 * u_lens.x)) * smoothstep(${STREAKS.sharp}, ${STREAKS.rim}, heroGap(p));
  float calm = u_lens.z;
  if (amount <= 0.002) { outColor = calm > 0.0 ? vec4(calmed(c.rgb, calm), c.a) : c; return; }
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec4 sum = vec4(0.0);
  for (int i = 0; i < ${taps}; i++) {
    vec2 q = p + along * (((float(i) + grain) / ${taps}.0 - 0.5) * ${STREAKS.length});
    float w = 0.02 + smoothstep(${STREAKS.sharp}, 1.02, heroGap(q));
    sum += vec4(min(texture(u_color, clamp(q / lens * 0.5 + 0.5, 0.0, 1.0)).rgb, vec3(2.0)), 1.0) * w;
  }
  vec3 rgb = mix(c.rgb, sum.rgb / sum.a, amount);
  float light = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  float excess = max(0.0, rgb.r - ${STREAKS.redShare} * (rgb.r + rgb.g + rgb.b));
  rgb = mix(rgb, vec3(light), excess / (excess + ${RED_K} * light + 1e-5) * min(1.0, amount * 3.0));
  outColor = vec4(calm > 0.0 ? calmed(rgb, calm) : rgb, c.a);
}`;

/** Uniforms arrive packed after the engine's own first vector, in the order the pass declares them. */
const wgsl = (taps: number): string => /* wgsl */ `
@group(0) @binding(0) var<uniform> streak: array<vec4<f32>, 4>;
@group(0) @binding(1) var streakSampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
fn heroGap(p: vec2<f32>) -> f32 { let d = (p - streak[2].xy) / streak[2].zw; return sqrt(length(d * d)); }
fn calmed(c: vec3<f32>, calm: f32) -> vec3<f32> { return c * pow(${TURN_CALM.light} / max(dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)), ${TURN_CALM.floor}), calm); }
@fragment fn fs_main(@builtin(position) at: vec4<f32>, @location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let c = textureSampleLevel(u_color, streakSampler, uv, 0.0);
  let travel = streak[1];
  let tanHalf = streak[3].x;
  let lens = vec2<f32>(tanHalf * streak[3].y, tanHalf);
  let p = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0) * lens;
  let along = p * travel.z - travel.xy;
  let amount = travel.w * smoothstep(${STREAKS.inner}, ${STREAKS.outer}, length(along) / (2.0 * tanHalf)) * smoothstep(${STREAKS.sharp}, ${STREAKS.rim}, heroGap(p));
  let calm = streak[3].z;
  if (amount <= 0.002) {
    if (calm > 0.0) { return vec4<f32>(calmed(c.rgb, calm), c.a); }
    return c;
  }
  let grain = fract(52.9829189 * fract(dot(at.xy, vec2<f32>(0.06711056, 0.00583715))));
  var sum = vec4<f32>(0.0);
  for (var i = 0; i < ${taps}; i = i + 1) {
    let q = p + along * (((f32(i) + grain) / ${taps}.0 - 0.5) * ${STREAKS.length});
    let w = 0.02 + smoothstep(${STREAKS.sharp}, 1.02, heroGap(q));
    let n = q / lens;
    let s = textureSampleLevel(u_color, streakSampler, clamp(vec2<f32>(n.x * 0.5 + 0.5, 0.5 - n.y * 0.5), vec2<f32>(0.0), vec2<f32>(1.0)), 0.0).rgb;
    sum = sum + vec4<f32>(min(s, vec3<f32>(2.0)), 1.0) * w;
  }
  var rgb = mix(c.rgb, sum.rgb / sum.a, amount);
  let light = dot(rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
  let excess = max(0.0, rgb.r - ${STREAKS.redShare} * (rgb.r + rgb.g + rgb.b));
  rgb = mix(rgb, vec3<f32>(light), excess / (excess + ${RED_K} * light + 1e-5) * min(1.0, amount * 3.0));
  if (calm > 0.0) { rgb = calmed(rgb, calm); }
  return vec4<f32>(rgb, c.a);
}`;

/** 12 samples on a desktop, 8 on phones and Low (the same safety, slightly coarser streaks). */
export const streakTaps = (light: boolean): number => (light ? 8 : 12);

export function speedStreakPass(light: boolean): AuraCustomPostPass {
  const taps = streakTaps(light);
  return effects.shaderPass({
    name: SPEED_STREAK_PASS,
    glsl: glsl(taps),
    wgsl: wgsl(taps),
    insertAt: "before-tonemap",
    inputs: ["color"],
    uniforms: { ...createStreakUniforms() }
  });
}

type SetPassUniform = (pass: string, key: string, value: number | readonly number[]) => void;
interface StreakHost {
  addPostPass?(pass: AuraCustomPostPass): () => void;
  setPassUniform?: SetPassUniform;
  readonly post?: { addPostPass?(pass: AuraCustomPostPass): () => void; setPassUniform?: SetPassUniform } | undefined;
}

export interface SpeedStreaks {
  readonly active: boolean;
  update(view: StreakView): void;
  dispose(): void;
}

export function installSpeedStreaks(app: StreakHost, light: boolean): SpeedStreaks {
  const add = app.addPostPass ? app.addPostPass.bind(app) : app.post?.addPostPass?.bind(app.post);
  // app.post first: on the app createAuraApp returns, app.setPassUniform exists but its values never reached the pass (measured)
  const set: SetPassUniform | undefined = app.post?.setPassUniform?.bind(app.post) ?? app.setPassUniform?.bind(app);
  let remove = add?.(speedStreakPass(light));
  const values = createStreakUniforms(), turn = new TurnCalm();
  let still = false;
  return {
    get active() { return remove !== undefined; },
    update(view) {
      if (!remove || !set) return;
      writeStreakUniforms(view, values);
      values.u_lens[2] = turn.step(view.eye, view.look, view.aspect, view.dt ?? 0);
      // parked: one last write clears the streaks, then nothing until the car moves
      const parked = values.u_travel[3] === 0 && values.u_lens[2] === 0;
      if (parked && still) return;
      still = parked;
      set(SPEED_STREAK_PASS, "u_travel", values.u_travel);
      set(SPEED_STREAK_PASS, "u_hero", values.u_hero);
      set(SPEED_STREAK_PASS, "u_lens", values.u_lens);
    },
    dispose() {
      remove?.();
      remove = undefined;
    }
  };
}
