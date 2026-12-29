/**
 * Flash safety for the run (WCAG 2.3.1), presentation only: the shared motion smear (../shared/motion-comfort.ts) with a
 * mixing pass of its own. The street's own materials are calm already (textures.ts, art/idolScenery.ts); this takes care
 * of everything else that crosses the view at 25 m/s.
 *
 * What passes fast is drawn out along its path, as a camera shutter would, and keeps its colour; then the brightness step
 * that is left is limited. Two differences from the shared pass:
 * - The shadow clones stay sharp like the runner. They stand still on the screen while the ground races under them.
 * - Saturated red is calmed a little, because it counts as a flash of its own.
 * - The nearest puddle is not drawn out, so its edge stays crisp. Its brightness is limited like everything else.
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";
import { MotionComfort, OWN_PEAK, keepHue, narrowFrom, narrowStrength, orNarrow, unitFrom, type ComfortHost, type ComfortPose, type ComfortStrength, type ComfortSubject } from "../shared/motion-comfort";
import type { PuddleSpot } from "./streetFx";

/**
 * The fields are the shared pass's. `red` is the share of its colour a saturated red loses at full speed. The smear is short
 * and the brightness limit does most of the work, so posts, cobbles, puddles and loose tiles keep their shape; `beside` is
 * the share of the smear left next to the runner, so the ground under the runner and the clones stays readable.
 */
export const RUN_SMEAR: Omit<ComfortStrength, "centre"> & { readonly red: number } = {
  from: 0.15, full: 0.4, smear: { seconds: 0.025, longest: 0.03, spacing: 8, taps: 5, behind: 0.15 },
  limit: { knee: 0.01, bright: 0.024, dark: 0.034 }, gain: [0.3, 3], red: 0.3
};
export const BESIDE = { share: 0.35, near: 0.1, far: 0.3 } as const;
export const CLONES = 3;
/** Half extents of a clone, metres. */
const CLONE = { width: 0.5, height: 1.05, depth: 0.5 } as const;

const f = (v: number): string => v.toFixed(3);
const { from, full, smear, limit, gain, red } = RUN_SMEAR, slim = narrowStrength(RUN_SMEAR), TALL = f(CLONE.height / CLONE.width), DEEP = f(CLONE.depth);

/** The speed is the shared formula. A frame without depth reads 0 and is treated as 8 m away. */
const MIX_GLSL = /* glsl */ `
uniform sampler2D u_average;
uniform vec3 u_move;
uniform vec2 u_turn;
uniform vec2 u_lens;
uniform vec4 u_subject;
uniform vec2 u_subjectReach;
uniform vec4 u_clone0;
uniform vec4 u_clone1;
uniform vec4 u_clone2;
uniform vec3 u_puddle;
uniform vec3 u_puddleAlong;
uniform vec3 u_puddleAcross;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 pack(vec3 c) { c = max(c, vec3(0.0)); return c / (1.0 + max(c.r, max(c.g, c.b))); }
float depthAt(vec2 uv) {
  float raw = textureLod(u_depthLinear, uv, 0.0).r;
  return raw > 0.0 ? clamp(raw, 0.2, 400.0) : 8.0;
}
float inside(vec2 centre, vec2 extent, vec2 reach, vec2 uv, float z) {
  return (1.0 - smoothstep(0.75, 1.0, length((uv - centre) / max(extent, vec2(1e-4)))))
    * (1.0 - smoothstep(0.7, 1.0, abs(z - reach.x) / max(reach.y, 1e-4)));
}
float cloneAt(vec4 clone, vec2 uv, float z) {
  return inside(clone.xy, vec2(clone.z, clone.z * ${TALL} * u_lens.x / u_lens.y), vec2(clone.w, ${DEEP}), uv, z);
}
float sharpAt(vec2 uv, float z) {
  float clones = max(cloneAt(u_clone0, uv, z), max(cloneAt(u_clone1, uv, z), cloneAt(u_clone2, uv, z)));
  return max(inside(u_subject.xy, u_subject.zw, u_subjectReach, uv, z), clones);
}
/** 1 on the nearest puddle: the point seen, in the puddle's own axes, and no higher above it than a splash of water. */
float puddleOn(vec2 uv, float z) {
  if (u_puddle.z <= 0.0) return 0.0;
  vec3 d = vec3((uv * 2.0 - 1.0) * u_lens * z, z) - u_puddle;
  float above = abs(dot(d, normalize(cross(u_puddleAlong, u_puddleAcross))));
  return (1.0 - smoothstep(0.9, 1.0, length(vec2(dot(d, u_puddleAlong), dot(d, u_puddleAcross))))) * (1.0 - smoothstep(0.15, 0.3, above));
}

void main() {
  vec4 source = textureLod(u_color, v_uv, 0.0);
  outColor = source;
  float z = depthAt(v_uv);
  vec2 s = (v_uv * 2.0 - 1.0) * u_lens;
  vec2 v = (s * u_move.z - u_move.xy) / z - u_turn - s * dot(s, u_turn);
  float narrow = ${narrowFrom("u_lens.x / u_lens.y")};
  float speed = length(v) / (2.0 * ${unitFrom("u_lens")});
  float fade = smoothstep(${orNarrow(from, slim.from)}, ${orNarrow(full, slim.full)}, speed) * (1.0 - sharpAt(v_uv, z));
  if (fade <= 0.001) return;
  float beside = u_subject.z > 0.0 ? 1.0 - smoothstep(${f(BESIDE.near)}, ${f(BESIDE.far)}, length((v_uv - u_subject.xy) * vec2(1.0, u_lens.y / u_lens.x))) : 0.0;
  vec2 path = v / (2.0 * u_lens) * min(${orNarrow(smear.seconds, slim.smear.seconds)} * fade, ${orNarrow(smear.longest, slim.smear.longest)} / speed) * (1.0 - ${f(1 - BESIDE.share)} * beside) * (1.0 - puddleOn(v_uv, z));
  float taps = clamp(ceil(length(path / u_texelSize) / ${f(smear.spacing)}), 3.0, ${orNarrow(smear.taps, Math.min(smear.taps, slim.smear.taps))});
  float jitter = fract(52.9829189 * fract(dot(floor(v_uv / u_texelSize), vec2(0.06711056, 0.00583715))));
  vec3 sum = pack(source.rgb);
  float total = 1.0;
  for (int i = 0; i < ${smear.taps}; i++) {
    if (float(i) >= taps) break;
    vec2 tap = v_uv + path * ((float(i) + jitter) / taps - 0.5);
    if (tap.x < 0.0 || tap.y < 0.0 || tap.x > 1.0 || tap.y > 1.0) continue;
    float far = depthAt(tap);
    float w = mix(1.0, ${f(smear.behind)}, smoothstep(1.3, 2.5, far / z)) * (1.0 - max(sharpAt(tap, far), puddleOn(tap, far)));
    sum += pack(textureLod(u_color, tap, 0.0).rgb) * w;
    total += w;
  }
  vec3 mixed = sum / total;
  float light = dot(mixed, LUMA);
  float around = dot(textureLod(u_average, v_uv, 0.0).rgb, LUMA);
  float room = (light > around ? ${orNarrow(limit.bright, slim.limit.bright)} : ${orNarrow(limit.dark, slim.limit.dark)}) - ${orNarrow(limit.knee, slim.limit.knee)};
  float over = max(abs(light - around) - ${orNarrow(limit.knee, slim.limit.knee)}, 0.0);
  float wanted = light - sign(light - around) * (over - room * (1.0 - exp(-over / room))) * fade;
  float ${OWN_PEAK}
  mixed *= clamp(wanted / max(light, 1e-4), ${orNarrow(gain[0], slim.gain[0])}, ${orNarrow(gain[1], slim.gain[1])});${keepHue("vec3", "float")}
  float red = smoothstep(0.45, 0.7, mixed.r / max(mixed.r + mixed.g + mixed.b, 1e-4));
  mixed = mix(mixed, vec3(dot(mixed, LUMA)), red * fade * ${f(red)});
  mixed *= min(1.0, 0.98 / max(max(mixed.r, max(mixed.g, mixed.b)), 1e-4));
  outColor = vec4(mixed / (1.0 - max(mixed.r, max(mixed.g, mixed.b))), source.a);
}`;

// WebGPU twin. Its uv runs top-down. Bindings: uniforms (a header, then one vec4 per uniform), sampler, colour, depth, average.
// Every declared binding must be used, or WebGPU rejects the draw while the pass still counts as run.
const MIX_WGSL = /* wgsl */ `
struct RunFade { header: vec4<f32>, travel: vec4<f32>, turn: vec4<f32>, lens: vec4<f32>, subject: vec4<f32>, reach: vec4<f32>, clone0: vec4<f32>, clone1: vec4<f32>, clone2: vec4<f32>, puddle: vec4<f32>, along: vec4<f32>, across: vec4<f32>, };
@group(0) @binding(0) var<uniform> u_fade: RunFade;
@group(0) @binding(1) var u_sampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@group(0) @binding(3) var u_depthLinear: texture_2d<f32>;
@group(0) @binding(4) var u_average: texture_2d<f32>;

const LUMA = vec3<f32>(0.2126, 0.7152, 0.0722);
fn packed(color: vec3<f32>) -> vec3<f32> { let c = max(color, vec3<f32>(0.0)); return c / (1.0 + max(c.r, max(c.g, c.b))); }
// "at" runs bottom-up like the uniforms; the textures run top-down.
fn down(at: vec2<f32>) -> vec2<f32> { return vec2<f32>(at.x, 1.0 - at.y); }
fn depthAt(at: vec2<f32>) -> f32 {
  let size = vec2<i32>(textureDimensions(u_depthLinear, 0));
  let raw = textureLoad(u_depthLinear, clamp(vec2<i32>(down(at) * vec2<f32>(size)), vec2<i32>(0), size - vec2<i32>(1)), 0).r;
  return select(8.0, clamp(raw, 0.2, 400.0), raw > 0.0);
}
fn inside(centre: vec2<f32>, extent: vec2<f32>, reach: vec2<f32>, at: vec2<f32>, z: f32) -> f32 {
  return (1.0 - smoothstep(0.75, 1.0, length((at - centre) / max(extent, vec2<f32>(1e-4)))))
    * (1.0 - smoothstep(0.7, 1.0, abs(z - reach.x) / max(reach.y, 1e-4)));
}
fn cloneAt(clone: vec4<f32>, at: vec2<f32>, z: f32) -> f32 {
  return inside(clone.xy, vec2<f32>(clone.z, clone.z * ${TALL} * u_fade.lens.x / u_fade.lens.y), vec2<f32>(clone.w, ${DEEP}), at, z);
}
fn sharpAt(at: vec2<f32>, z: f32) -> f32 {
  let clones = max(cloneAt(u_fade.clone0, at, z), max(cloneAt(u_fade.clone1, at, z), cloneAt(u_fade.clone2, at, z)));
  return max(inside(u_fade.subject.xy, u_fade.subject.zw, u_fade.reach.xy, at, z), clones);
}
fn puddleOn(at: vec2<f32>, z: f32) -> f32 {
  if (u_fade.puddle.z <= 0.0) { return 0.0; }
  let d = vec3<f32>((at * 2.0 - vec2<f32>(1.0)) * u_fade.lens.xy * z, z) - u_fade.puddle.xyz;
  let above = abs(dot(d, normalize(cross(u_fade.along.xyz, u_fade.across.xyz))));
  return (1.0 - smoothstep(0.9, 1.0, length(vec2<f32>(dot(d, u_fade.along.xyz), dot(d, u_fade.across.xyz))))) * (1.0 - smoothstep(0.15, 0.3, above));
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let source = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let here = down(uv);
  let z = depthAt(here);
  let turn = u_fade.turn.xy;
  let lens = u_fade.lens.xy;
  let s = (here * 2.0 - vec2<f32>(1.0)) * lens;
  let v = (s * u_fade.travel.z - u_fade.travel.xy) / z - turn - s * dot(s, turn);
  let narrow = ${narrowFrom("lens.x / lens.y")};
  let speed = length(v) / (2.0 * ${unitFrom("lens")});
  let fade = smoothstep(${orNarrow(from, slim.from)}, ${orNarrow(full, slim.full)}, speed) * (1.0 - sharpAt(here, z));
  if (fade <= 0.001) { return source; }
  let beside = select(0.0, 1.0 - smoothstep(${f(BESIDE.near)}, ${f(BESIDE.far)}, length((here - u_fade.subject.xy) * vec2<f32>(1.0, lens.y / lens.x))), u_fade.subject.z > 0.0);
  let path = v / (2.0 * lens) * min(${orNarrow(smear.seconds, slim.smear.seconds)} * fade, ${orNarrow(smear.longest, slim.smear.longest)} / speed) * (1.0 - ${f(1 - BESIDE.share)} * beside) * (1.0 - puddleOn(here, z));
  let texel = u_fade.header.xy;
  let taps = clamp(ceil(length(path / texel) / ${f(smear.spacing)}), 3.0, ${orNarrow(smear.taps, Math.min(smear.taps, slim.smear.taps))});
  let jitter = fract(52.9829189 * fract(dot(floor(here / texel), vec2<f32>(0.06711056, 0.00583715))));
  var sum = packed(source.rgb);
  var total = 1.0;
  for (var i = 0; i < ${smear.taps}; i = i + 1) {
    if (f32(i) >= taps) { break; }
    let tap = here + path * ((f32(i) + jitter) / taps - 0.5);
    if (tap.x < 0.0 || tap.y < 0.0 || tap.x > 1.0 || tap.y > 1.0) { continue; }
    let far = depthAt(tap);
    let w = mix(1.0, ${f(smear.behind)}, smoothstep(1.3, 2.5, far / z)) * (1.0 - max(sharpAt(tap, far), puddleOn(tap, far)));
    sum = sum + packed(textureSampleLevel(u_color, u_sampler, down(tap), 0.0).rgb) * w;
    total = total + w;
  }
  var mixed = sum / total;
  let light = dot(mixed, LUMA);
  let around = dot(textureSampleLevel(u_average, u_sampler, uv, 0.0).rgb, LUMA);
  let room = select(${orNarrow(limit.dark, slim.limit.dark)}, ${orNarrow(limit.bright, slim.limit.bright)}, light > around) - ${orNarrow(limit.knee, slim.limit.knee)};
  let over = max(abs(light - around) - ${orNarrow(limit.knee, slim.limit.knee)}, 0.0);
  let wanted = light - sign(light - around) * (over - room * (1.0 - exp(-over / room))) * fade;
  let ${OWN_PEAK}
  mixed = mixed * clamp(wanted / max(light, 1e-4), ${orNarrow(gain[0], slim.gain[0])}, ${orNarrow(gain[1], slim.gain[1])});${keepHue("let", "let")}
  let red = smoothstep(0.45, 0.7, mixed.r / max(mixed.r + mixed.g + mixed.b, 1e-4));
  mixed = mix(mixed, vec3<f32>(dot(mixed, LUMA)), red * fade * ${f(red)});
  mixed = mixed * min(1.0, 0.98 / max(max(mixed.r, max(mixed.g, mixed.b)), 1e-4));
  return vec4<f32>(mixed / (1.0 - max(mixed.r, max(mixed.g, mixed.b))), source.a);
}`;

const MIX_PASS = "motion-comfort";

/** This game's mixing pass in the place of the shared one, under the same name, so the shared class feeds it. */
function runMixPass(shared: AuraCustomPostPass): AuraCustomPostPass {
  return effects.shaderPass({
    name: MIX_PASS, insertAt: "before-tonemap", inputs: ["color", "depth"], glsl: MIX_GLSL, wgsl: MIX_WGSL,
    ...(shared.reads ? { reads: shared.reads } : {}),
    // The WGSL twin reads these by position: the shared five, the clones, then the puddle.
    uniforms: { ...shared.uniforms, u_clone0: [0, 0, 0, 0], u_clone1: [0, 0, 0, 0], u_clone2: [0, 0, 0, 0], u_puddle: [0, 0, 0], u_puddleAlong: [0, 0, 0], u_puddleAcross: [0, 0, 0] }
  });
}

type Point = { readonly x: number; readonly y: number; readonly z: number };
type Slot = [number, number, number, number];
type Axis = [number, number, number];
/** The ragged rim of a puddle reaches this far past its half axes. */
const RIM = 1.3;

export class RunFade {
  private readonly fade: MotionComfort;
  /** Screen place of each clone: centre in uv (origin bottom left), half width in uv, depth. A half width of 0 is no clone. */
  readonly clones: readonly Slot[] = Array.from({ length: CLONES }, (): Slot => [0, 0, 0, 0]);

  /** The nearest puddle in camera space (right, up, ahead; ahead 0 is none) and its two axes over their squared lengths. */
  readonly puddle: readonly [Axis, Axis, Axis] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];

  constructor(private readonly host: ComfortHost) {
    const post = host.post;
    this.fade = new MotionComfort({
      ...(host.camera ? { camera: host.camera } : {}),
      ...(host.diagnostics ? { diagnostics: () => host.diagnostics!() } : {}),
      ...(post ? { post: {
        ...(post.addPostPass ? { addPostPass: (pass: AuraCustomPostPass) => post.addPostPass!(pass.name === MIX_PASS ? runMixPass(pass) : pass) } : {}),
        ...(post.setPassUniform ? { setPassUniform: (pass: string, key: string, value: number | readonly number[]) => post.setPassUniform!(pass, key, value) } : {})
      } } : {})
    });
  }

  get uniforms(): MotionComfort["uniforms"] { return this.fade.uniforms; }

  /** Once per drawn frame, after the camera is set. `clones` holds a point at each clone's middle, or null. */
  update(dt: number, aspect: number, runner: ComfortSubject, clones: readonly (Point | null)[], puddle: PuddleSpot | null = null): void {
    this.fade.update(dt, aspect, runner);
    const pose = this.host.camera?.presented(), post = this.host.post;
    if (!pose || !post?.setPassUniform) return;
    for (let k = 0; k < CLONES; k++) {
      place(this.clones[k]!, pose, this.fade.uniforms.lens, clones[k] ?? null);
      post.setPassUniform(MIX_PASS, `u_clone${k}`, this.clones[k]!);
    }
    lay(this.puddle, pose, puddle);
    post.setPassUniform(MIX_PASS, "u_puddle", this.puddle[0]);
    post.setPassUniform(MIX_PASS, "u_puddleAlong", this.puddle[1]);
    post.setPassUniform(MIX_PASS, "u_puddleAcross", this.puddle[2]);
  }

  dispose(): void { this.fade.dispose(); }
}

/** A world direction in camera space: right, up, ahead. */
function toCamera(out: number[], { position, target }: ComfortPose, x: number, y: number, z: number): void {
  let fx = target[0]! - position[0]!, fy = target[1]! - position[1]!, fz = target[2]! - position[2]!;
  const length = Math.hypot(fx, fy, fz) || 1;
  fx /= length; fy /= length; fz /= length;
  const flat = Math.hypot(fx, fz) || 1e-6, rx = -fz / flat, rz = fx / flat;
  out[0] = x * rx + z * rz;
  out[1] = x * -fy * rz + y * flat + z * fy * rx;
  out[2] = x * fx + y * fy + z * fz;
}

function lay([middle, along, across]: readonly [Axis, Axis, Axis], pose: ComfortPose, at: PuddleSpot | null): void {
  middle[2] = 0;
  if (!at) return;
  const [px, py, pz] = pose.position, a = 1 / (at.along * RIM), b = 1 / (at.across * RIM);
  toCamera(middle, pose, at.x - px!, at.y - py!, at.z - pz!);
  toCamera(along, pose, at.dx * a, 0, at.dz * a);
  toCamera(across, pose, -at.dz * b, 0, at.dx * b);
}

const seen: Axis = [0, 0, 0];
function place(out: Slot, pose: ComfortPose, lens: readonly [number, number], at: Point | null): void {
  out[2] = 0;
  if (!at) return;
  toCamera(seen, pose, at.x - pose.position[0]!, at.y - pose.position[1]!, at.z - pose.position[2]!);
  const depth = seen[2];
  if (depth < 0.5) return;
  out[0] = 0.5 + seen[0] / depth / lens[0] / 2;
  out[1] = 0.5 + seen[1] / depth / lens[1] / 2;
  out[2] = CLONE.width / depth / lens[0] / 2;
  out[3] = depth;
}
