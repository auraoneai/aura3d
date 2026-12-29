/**
 * Flash safety (WCAG 2.3.1): at speed the lane dashes, ramp chevrons, parked roofs and white trucks crossed the lower half
 * of the screen 5 to 18 times a second at full contrast. This display-space pass draws the ground as a long exposure sees
 * it: every pixel below the road's vanishing point averages the next `RUSH_METRES` of road along the travel direction, and
 * a soft shoulder keeps bright paint near the asphalt's own brightness. Far road, sky and the roadster stay sharp.
 *
 * It runs on every tier and under reduced motion, because it is what keeps the default picture safe. One fullscreen draw,
 * `RUSH_TAPS` colour reads per ground pixel, and an early exit below `RUSH_FROM` m/s.
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";

export const GROUND_RUSH_PASS_NAME = "saltwind-ground-rush";
export const RUSH_METRES = 5;
export const RUSH_TAPS = 12;
/** Speed (m/s) where the effect starts and where it is complete. */
export const RUSH_FROM = 14;
export const RUSH_FULL = 30;
/** Half size (m) of the sharp window around the roadster. */
const CAR_HALF_WIDTH = 1.5;
const CAR_HALF_HEIGHT = 1.1;

/** What the pass needs to know about a frame, in screen fractions with y up; reused every frame. */
export interface GroundRushFrame {
  strength: number;
  /** Vanishing point of the road direction. */
  readonly vanish: [number, number];
  /** Distance (m) of a ground point times its drop below the vanishing line. */
  ground: number;
  /** Roadster window: centre x, y and half width, half height. */
  readonly car: [number, number, number, number];
}

export const createGroundRushFrame = (): GroundRushFrame => ({ strength: 0, vanish: [0.5, 0.58], ground: 2.2, car: [0.5, 0.42, 0.08, 0.1] });

type V3 = readonly [number, number, number];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function rushStrength(speed: number): number {
  const t = clamp((speed - RUSH_FROM) / (RUSH_FULL - RUSH_FROM), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Projects the travel direction and the roadster through the chase pose into `out`; strength is 0 when the road runs behind the view. */
export function groundRushFrame(
  out: GroundRushFrame,
  pose: { readonly eye: V3; readonly look: V3; readonly up: V3; readonly fov: number; readonly aspect: number },
  travel: V3, car: V3, eyeHeight: number, speed: number
): GroundRushFrame {
  out.strength = 0;
  const { eye, look, up } = pose;
  let fx = look[0] - eye[0], fy = look[1] - eye[1], fz = look[2] - eye[2];
  const fl = Math.hypot(fx, fy, fz);
  if (!(fl > 1e-4) || !(pose.aspect > 0)) return out;
  fx /= fl; fy /= fl; fz /= fl;
  let rx = fy * up[2] - fz * up[1], ry = fz * up[0] - fx * up[2], rz = fx * up[1] - fy * up[0];
  const rl = Math.hypot(rx, ry, rz);
  if (!(rl > 1e-4)) return out;
  rx /= rl; ry /= rl; rz /= rl;
  const f: V3 = [fx, fy, fz], r: V3 = [rx, ry, rz], u: V3 = [ry * fz - rz * fy, rz * fx - rx * fz, rx * fy - ry * fx];
  const half = 2 * Math.tan((pose.fov * Math.PI) / 360);
  const depth = dot(travel, f);
  const toCar: V3 = [car[0] - eye[0], car[1] - eye[1], car[2] - eye[2]];
  const carDepth = dot(toCar, f);
  if (depth < 0.25 || carDepth < 1) return out;
  out.vanish[0] = 0.5 + dot(travel, r) / depth / half / pose.aspect;
  out.vanish[1] = 0.5 + dot(travel, u) / depth / half;
  // in the air the streaks keep the length they have on the road, so a landing does not change the picture
  out.ground = clamp(eyeHeight, 1.5, 3.2) / half;
  const metre = 1 / (carDepth * half);
  out.car[0] = 0.5 + dot(toCar, r) * metre / pose.aspect;
  out.car[1] = 0.5 + dot(toCar, u) * metre;
  out.car[2] = (CAR_HALF_WIDTH * metre) / pose.aspect;
  out.car[3] = CAR_HALF_HEIGHT * metre;
  out.strength = rushStrength(speed);
  return out;
}

export const GROUND_RUSH_GLSL = /* glsl */ `
uniform float u_rush;
uniform vec2 u_vanish;
uniform float u_ground;
uniform vec4 u_car;
vec3 rushLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
vec3 rushDisplay(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-6)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
float rushCar(vec2 uv) {
  vec2 p = (uv - u_car.xy) / u_car.zw;
  p *= p;
  return sqrt(sqrt(dot(p, p)));
}
void main() {
  vec4 c = texture(u_color, v_uv);
  outColor = c;
  if (u_rush <= 0.001) return;
  float below = u_vanish.y - v_uv.y;
  float ground = smoothstep(0.0, 0.05, below);
  float side = smoothstep(0.3, 0.6, length(vec2((v_uv.x - u_vanish.x) * 1.6, below))) * (1.0 - ground);
  float amount = max(ground, side) * smoothstep(0.72, 0.9, rushCar(v_uv)) * u_rush;
  if (amount <= 0.002) return;
  float metres = u_ground / max(below, 0.001);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < ${RUSH_TAPS}; i++) {
    float f = (float(i) + 0.5) / ${RUSH_TAPS}.0;
    float k = mix(1.0 - 0.2 * f, metres / (metres + ${RUSH_METRES}.0 * f), ground);
    vec2 tap = clamp(u_vanish + (v_uv - u_vanish) * k, vec2(0.001), vec2(0.999));
    float w = smoothstep(1.0, 1.3, rushCar(tap)) + 0.0001;
    sum += rushLinear(texture(u_color, tap).rgb) * w;
    total += w;
  }
  vec3 average = sum / total;
  float luma = dot(average, vec3(0.2126, 0.7152, 0.0722));
  float shoulder = luma > 0.1 ? (0.1 + 0.15 * (1.0 - exp(-(luma - 0.1) / 0.15))) / luma : 1.0;
  average *= mix(1.0, shoulder, ground);
  // where nearly every read lands on the roadster there is no road to average: keep the pixel, or the car leaves a halo
  amount *= smoothstep(0.02, 0.3, total / ${RUSH_TAPS}.0);
  outColor = vec4(rushDisplay(mix(rushLinear(c.rgb), average, amount)), c.a);
}
`;

/** WebGPU twin; its uv runs top-down, so the y of the vanishing point and of the roadster window is flipped on read. */
export const GROUND_RUSH_WGSL = /* wgsl */ `
struct GroundRushUniforms {
  header: vec4<f32>,
  rush: vec4<f32>,
  vanish: vec4<f32>,
  ground: vec4<f32>,
  car: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u_road: GroundRushUniforms;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;

fn rushLinear(c: vec3<f32>) -> vec3<f32> {
  return mix(c / 12.92, pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4)), step(vec3<f32>(0.04045), c));
}
fn rushDisplay(c: vec3<f32>) -> vec3<f32> {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3<f32>(1e-6)), vec3<f32>(1.0 / 2.4)) - vec3<f32>(0.055), step(vec3<f32>(0.0031308), c));
}
fn rushCar(uv: vec2<f32>) -> f32 {
  var p = (uv - vec2<f32>(u_road.car.x, 1.0 - u_road.car.y)) / u_road.car.zw;
  p = p * p;
  return sqrt(sqrt(dot(p, p)));
}
@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let c = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let rush = u_road.rush.x;
  if (rush <= 0.001) { return c; }
  let vanish = vec2<f32>(u_road.vanish.x, 1.0 - u_road.vanish.y);
  let below = uv.y - vanish.y;
  let ground = smoothstep(0.0, 0.05, below);
  let side = smoothstep(0.3, 0.6, length(vec2<f32>((uv.x - vanish.x) * 1.6, below))) * (1.0 - ground);
  let amount = max(ground, side) * smoothstep(0.72, 0.9, rushCar(uv)) * rush;
  if (amount <= 0.002) { return c; }
  let metres = u_road.ground.x / max(below, 0.001);
  var sum = vec3<f32>(0.0);
  var total = 0.0;
  for (var i = 0; i < ${RUSH_TAPS}; i = i + 1) {
    let f = (f32(i) + 0.5) / ${RUSH_TAPS}.0;
    let k = mix(1.0 - 0.2 * f, metres / (metres + ${RUSH_METRES}.0 * f), ground);
    let tap = clamp(vanish + (uv - vanish) * k, vec2<f32>(0.001), vec2<f32>(0.999));
    let w = smoothstep(1.0, 1.3, rushCar(tap)) + 0.0001;
    sum = sum + rushLinear(textureSampleLevel(u_color, u_sampler, tap, 0.0).rgb) * w;
    total = total + w;
  }
  var average = sum / total;
  let luma = dot(average, vec3<f32>(0.2126, 0.7152, 0.0722));
  let shoulder = select(1.0, (0.1 + 0.15 * (1.0 - exp(-(luma - 0.1) / 0.15))) / max(luma, 0.0001), luma > 0.1);
  average = average * mix(1.0, shoulder, ground);
  let road = smoothstep(0.02, 0.3, total / ${RUSH_TAPS}.0);
  return vec4<f32>(rushDisplay(mix(rushLinear(c.rgb), average, amount * road)), c.a);
}
`;

export function groundRushPass(): AuraCustomPostPass {
  const rest = createGroundRushFrame();
  return effects.shaderPass({
    name: GROUND_RUSH_PASS_NAME,
    glsl: GROUND_RUSH_GLSL,
    wgsl: GROUND_RUSH_WGSL,
    order: "after-tonemap",
    inputs: ["color"],
    uniforms: { u_rush: 0, u_vanish: [...rest.vanish], u_ground: rest.ground, u_car: [...rest.car] }
  });
}
