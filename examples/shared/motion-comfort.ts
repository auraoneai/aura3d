/**
 * Flash safety for a moving camera (WCAG 2.3.1), presentation only.
 *
 * Bright sky between dark trees, sunlit grass and hard edges are safe while they stand still. When the camera runs or
 * turns, the same detail crosses each part of the screen 6 to 11 times a second at full contrast, which is a flashing
 * hazard. So what crosses the screen fast is smeared along its own path, as a camera shutter would: every pixel averages the
 * picture along its screen velocity, longer the faster it moves. The still and the slow view, the far view ahead and the
 * subjects (the hero) stay sharp. Only then is the brightness step that is left limited, by scaling the colour, so hue and
 * saturation stay.
 *
 * The speed comes from the camera pose the engine presented, so rigs, cuts, shakes and kicks all count. Four post passes:
 * three at 1/16 size make the local brightness, one full-size pass smears and limits. Always on, for every player and tier;
 * `status()` tells whether the engine recorded the draw, because a skipped pass protects nobody. It cannot see a draw the GPU
 * rejected.
 *
 * examples/ninja-runner-port/runFade.ts puts its own mixing pass in place of the last one: it relies on the three passes before
 * it, on `u_average` as the only saved buffer and on the order of the five uniforms.
 */
import { effects, type AuraCustomPostPass } from "@aura3d/engine";

/**
 * Screen speeds are in frame widths a second: no smear up to `from`, the full smear from `full` on. `keep` is about the share of
 * contrast left then in detail finer than the smear.
 */
export const COMFORT = { from: 0.2, full: 0.5, keep: 0.3, attackSeconds: 0.05, holdSeconds: 0.2 } as const;
/** The smear: seconds of motion it covers, its greatest length in frame widths, and its reads (one every `spacing` pixels). */
export const SMEAR = { seconds: 0.1, longest: 0.13, spacing: 6, taps: 16, behind: 0.15 } as const;
/**
 * Brightness steps against the surroundings, in the compressed units of the passes (0 black, 0.5 white): untouched up to `knee`,
 * never more than `bright` above or `dark` below. Dark things are lifted less than bright ones are lowered, or trees turn to fog.
 */
export const STEP_LIMIT = { knee: 0.05, bright: 0.11, dark: 0.16 } as const;

export interface ComfortStrength {
  /** Screen speeds, frame widths a second, where the smear starts and where it is complete. */
  readonly from: number;
  readonly full: number;
  readonly smear: { readonly seconds: number; readonly longest: number; readonly spacing: number; readonly taps: number; readonly behind: number };
  readonly limit: { readonly knee: number; readonly bright: number; readonly dark: number };
  /** Least and greatest factor the brightness limit may scale a pixel by. */
  readonly gain: readonly [number, number];
  /** Share of the smear length left beside the first subject, back to all of it 0.3 frame widths away. 1: the same everywhere. */
  readonly centre: number;
  /** What replaces these values in a portrait frame; `narrowStrength` tells what applies without it. */
  readonly narrow?: NarrowStrength;
}
/** Speeds and lengths in widths of a 16:9 frame as high as this one. */
export interface NarrowStrength extends Pick<ComfortStrength, "from" | "full" | "limit" | "gain"> {
  readonly smear: { readonly seconds: number; readonly longest: number; readonly taps: number };
}
/**
 * A portrait frame is about a quarter as wide as a 16:9 one of the same height. Measured in its own widths the same motion counted
 * as four times as fast, so the smear was nearly always on and trees and houses were streaks. So a narrow frame measures in
 * widths of a 16:9 frame of its height: fully up to the first of these aspects, not at all from the second on.
 */
export const NARROW = { full: 0.75, none: 1.5, wide: 16 / 9 } as const;
/** The smear is short there, so scenery keeps its shape, and reads less. The brightness limit does the work instead. */
export const NARROW_SMEAR: NarrowStrength = {
  from: 0.1, full: 0.25, smear: { seconds: 0.02, longest: 0.008, taps: 6 }, limit: { knee: 0.004, bright: 0.014, dark: 0.022 }, gain: [0.2, 4]
};
/** A game whose smear is this short already keeps its own speeds and limit: it gives up no smear that the limit has to make good. */
export function narrowStrength({ from, full, smear, limit, gain, narrow }: Omit<ComfortStrength, "centre">): NarrowStrength {
  if (narrow) return narrow;
  const { seconds, longest, taps } = NARROW_SMEAR.smear;
  return smear.seconds > seconds ? NARROW_SMEAR
    : { from, full, limit, gain, smear: { seconds: smear.seconds, longest: Math.min(smear.longest, longest), taps: Math.min(smear.taps, taps) } };
}
/** For runs and rides, where the way ahead stays sharp by itself. */
export const LONG_SMEAR: ComfortStrength = { from: COMFORT.from, full: COMFORT.full, smear: SMEAR, limit: STEP_LIMIT, gain: [0.4, 1.8], centre: 1 };
/**
 * For games where the player must read the ground while the camera turns: a little over half the smear, half of that again round
 * the hero, and half the reads. The brightness limit does more of the work, so it is tighter and may scale further.
 */
export const SHORT_SMEAR: ComfortStrength = {
  from: 0.25, full: 0.42, smear: { seconds: 0.06, longest: 0.07, spacing: 9, taps: 8, behind: 0.15 },
  limit: { knee: 0.012, bright: 0.03, dark: 0.045 }, gain: [0.3, 3], centre: 0.5
};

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

const f = (value: number): string => value.toFixed(3);
/** A value of the shaders and what it is in a narrow frame. `narrow` is exactly 0 from `NARROW.none` on, so 16:9 keeps the first. */
export const orNarrow = (wide: number, narrow: number): string => `mix(${f(wide)}, ${f(narrow)}, narrow)`;
/** 0 to 1 from the shape of the frame, width over height, as both shader languages write it. */
export const narrowFrom = (aspect: string): string => `1.0 - smoothstep(${f(NARROW.full)}, ${f(NARROW.none)}, ${aspect})`;
/** Half the width that speeds are measured in, as a tangent like `u_lens`. */
export const unitFrom = (lens: string): string => `mix(${lens}.x, ${lens}.y * ${f(NARROW.wide)}, narrow)`;

const PEAK = "max(mixed.r, max(mixed.g, mixed.b))";
/**
 * Both languages, before and after the brightness limit scales `mixed`. A saturated colour is dark for its strongest channel, so
 * lifting orange to the brightness of a pale road drove its red far past white and the paint glowed. In a portrait frame no channel
 * is lifted above the surroundings, or above what it was. The brightness still missing then comes from grey, so the colour gets
 * paler but keeps its hue. Without the grey the step would stay, and Splat flashes.
 */
export const OWN_PEAK = `peak = max(${PEAK}, around);`;
export const keepHue = (vector: string, scalar: string): string => `
  ${vector} held = mixed * min(1.0, peak / max(${PEAK}, 1e-4));
  ${scalar} grey = (dot(mixed, LUMA) - dot(held, LUMA)) / max(peak - dot(held, LUMA), 1e-4);
  mixed = mix(mixed, held + (peak - held) * grey, narrow);`;

const blurGlsl = (axis: "x" | "y"): string => /* glsl */ `
void main() {
  float narrow = ${narrowFrom("u_texelSize.y / u_texelSize.x")};
  vec2 reach = ${axis === "x" ? `vec2(${AVERAGE_REACH}, 0.0)` : `vec2(0.0, ${AVERAGE_REACH} * u_texelSize.y / max(u_texelSize.x, 1e-6))`} * mix(1.0, ${f(NARROW.wide)} * u_texelSize.x / u_texelSize.y, narrow);
  vec3 sum = vec3(0.0);
  for (int i = -6; i <= 6; i++) sum += texture(u_color, v_uv + reach * (float(i) / 6.0)).rgb;
  outColor = vec4(sum / 13.0, 1.0);
}`;

/** `screenSpeed` below is the same formula. A frame without depth reads 0 and is treated as 8 m away. */
const mixGlsl = (two: boolean, { from, full, smear, limit, gain, centre }: ComfortStrength, slim: NarrowStrength): string => /* glsl */ `
uniform sampler2D u_average;
uniform vec3 u_move;
uniform vec2 u_turn;
uniform vec2 u_lens;
uniform vec4 u_subject;
uniform vec2 u_subjectReach;
${two ? "uniform vec4 u_second;\nuniform vec2 u_secondReach;" : ""}

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 pack(vec3 c) { c = max(c, vec3(0.0)); return c / (1.0 + max(c.r, max(c.g, c.b))); }
float depthAt(vec2 uv) {
  float raw = textureLod(u_depthLinear, uv, 0.0).r;
  return raw > 0.0 ? clamp(raw, 0.2, 400.0) : 8.0;
}
float inside(vec4 at, vec2 reach, vec2 uv, float z) {
  return (1.0 - smoothstep(0.75, 1.0, length((uv - at.xy) / max(at.zw, vec2(1e-4)))))
    * (1.0 - smoothstep(0.7, 1.0, abs(z - reach.x) / max(reach.y, 1e-4)));
}
float sharpAt(vec2 uv, float z) {
  return ${two ? "max(inside(u_subject, u_subjectReach, uv, z), inside(u_second, u_secondReach, uv, z))" : "inside(u_subject, u_subjectReach, uv, z)"};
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
  float seconds = min(${orNarrow(smear.seconds, slim.smear.seconds)} * fade, ${orNarrow(smear.longest, slim.smear.longest)} / speed);
${centre < 1 ? `  float beside = u_subject.z > 0.0 ? 1.0 - smoothstep(0.14, 0.3, length((v_uv - u_subject.xy) * vec2(1.0, u_lens.y / u_lens.x))) : 0.0;
  seconds *= 1.0 - ${f(1 - centre)} * beside;
` : ""}  vec2 path = v / (2.0 * u_lens) * seconds;
  float taps = clamp(ceil(length(path / u_texelSize) / ${f(smear.spacing)}), 3.0, ${orNarrow(smear.taps, slim.smear.taps)});
  float jitter = fract(52.9829189 * fract(dot(floor(v_uv / u_texelSize), vec2(0.06711056, 0.00583715))));
  vec3 sum = pack(source.rgb);
  float total = 1.0;
  for (int i = 0; i < ${smear.taps}; i++) {
    if (float(i) >= taps) break;
    vec2 tap = v_uv + path * ((float(i) + jitter) / taps - 0.5);
    if (tap.x < 0.0 || tap.y < 0.0 || tap.x > 1.0 || tap.y > 1.0) continue;
    float far = depthAt(tap);
    // What lies behind hardly smears over what is in front of it, and a sharp subject leaves no trail.
    float w = mix(1.0, ${f(smear.behind)}, smoothstep(1.3, 2.5, far / z)) * (1.0 - sharpAt(tap, far));
    sum += pack(textureLod(u_color, tap, 0.0).rgb) * w;
    total += w;
  }
  vec3 mixed = sum / total;
  float light = dot(mixed, LUMA);
  float around = dot(textureLod(u_average, v_uv, 0.0).rgb, LUMA);
  float most = light > around ? ${orNarrow(limit.bright, slim.limit.bright)} : ${orNarrow(limit.dark, slim.limit.dark)};
  float over = max(abs(light - around) - ${orNarrow(limit.knee, slim.limit.knee)}, 0.0);
  float room = most - ${orNarrow(limit.knee, slim.limit.knee)};
  float cut = over - room * (1.0 - exp(-over / room));
  float wanted = light - sign(light - around) * cut * fade;
  float ${OWN_PEAK}
  mixed *= clamp(wanted / max(light, 1e-4), ${orNarrow(gain[0], slim.gain[0])}, ${orNarrow(gain[1], slim.gain[1])});${keepHue("vec3", "float")}
  mixed *= min(1.0, 0.98 / max(max(mixed.r, max(mixed.g, mixed.b)), 1e-4));
  outColor = vec4(mixed / (1.0 - max(mixed.r, max(mixed.g, mixed.b))), source.a);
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
  let narrow = ${narrowFrom("u_frame.header.y / u_frame.header.x")};
  let reach = vec2<f32>(${axis === "x" ? "1.0, 0.0" : "0.0, 1.0"}) * ${AVERAGE_REACH} * vec2<f32>(1.0, u_frame.header.y / max(u_frame.header.x, 1e-6)) * mix(1.0, ${f(NARROW.wide)} * u_frame.header.x / u_frame.header.y, narrow);
  var sum = vec3<f32>(0.0);
  for (var i = -6; i <= 6; i = i + 1) { sum = sum + textureSampleLevel(u_color, u_sampler, uv + reach * (f32(i) / 6.0), 0.0).rgb; }
  return vec4<f32>(sum / 13.0, 1.0);
}`;

const mixWgsl = (two: boolean, { from, full, smear, limit, gain, centre }: ComfortStrength, slim: NarrowStrength): string => /* wgsl */ `
struct Comfort { header: vec4<f32>, travel: vec4<f32>, turn: vec4<f32>, lens: vec4<f32>, subject: vec4<f32>, reach: vec4<f32>,${two ? " second: vec4<f32>, secondReach: vec4<f32>," : ""} };
@group(0) @binding(0) var<uniform> u_comfort: Comfort;${WGSL_INPUTS}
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
fn inside(area: vec4<f32>, reach: vec2<f32>, at: vec2<f32>, z: f32) -> f32 {
  return (1.0 - smoothstep(0.75, 1.0, length((at - area.xy) / max(area.zw, vec2<f32>(1e-4)))))
    * (1.0 - smoothstep(0.7, 1.0, abs(z - reach.x) / max(reach.y, 1e-4)));
}
fn sharpAt(at: vec2<f32>, z: f32) -> f32 {
  return ${two ? "max(inside(u_comfort.subject, u_comfort.reach.xy, at, z), inside(u_comfort.second, u_comfort.secondReach.xy, at, z))" : "inside(u_comfort.subject, u_comfort.reach.xy, at, z)"};
}

@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  let source = textureSampleLevel(u_color, u_sampler, uv, 0.0);
  let here = down(uv);
  let z = depthAt(here);
  let turn = u_comfort.turn.xy;
  let lens = u_comfort.lens.xy;
  let s = (here * 2.0 - vec2<f32>(1.0)) * lens;
  let v = (s * u_comfort.travel.z - u_comfort.travel.xy) / z - turn - s * dot(s, turn);
  let narrow = ${narrowFrom("lens.x / lens.y")};
  let speed = length(v) / (2.0 * ${unitFrom("lens")});
  let fade = smoothstep(${orNarrow(from, slim.from)}, ${orNarrow(full, slim.full)}, speed) * (1.0 - sharpAt(here, z));
  if (fade <= 0.001) { return source; }
  let length_seconds = min(${orNarrow(smear.seconds, slim.smear.seconds)} * fade, ${orNarrow(smear.longest, slim.smear.longest)} / speed);
${centre < 1 ? `  let beside = select(0.0, 1.0 - smoothstep(0.14, 0.3, length((here - u_comfort.subject.xy) * vec2<f32>(1.0, lens.y / lens.x))), u_comfort.subject.z > 0.0);
  let seconds = length_seconds * (1.0 - ${f(1 - centre)} * beside);
` : "  let seconds = length_seconds;\n"}  let path = v / (2.0 * lens) * seconds;
  let texel = u_comfort.header.xy;
  let taps = clamp(ceil(length(path / texel) / ${f(smear.spacing)}), 3.0, ${orNarrow(smear.taps, slim.smear.taps)});
  let jitter = fract(52.9829189 * fract(dot(floor(here / texel), vec2<f32>(0.06711056, 0.00583715))));
  var sum = packed(source.rgb);
  var total = 1.0;
  for (var i = 0; i < ${smear.taps}; i = i + 1) {
    if (f32(i) >= taps) { break; }
    let tap = here + path * ((f32(i) + jitter) / taps - 0.5);
    if (tap.x < 0.0 || tap.y < 0.0 || tap.x > 1.0 || tap.y > 1.0) { continue; }
    let far = depthAt(tap);
    let w = mix(1.0, ${f(smear.behind)}, smoothstep(1.3, 2.5, far / z)) * (1.0 - sharpAt(tap, far));
    sum = sum + packed(textureSampleLevel(u_color, u_sampler, down(tap), 0.0).rgb) * w;
    total = total + w;
  }
  var mixed = sum / total;
  let light = dot(mixed, LUMA);
  let around = dot(textureSampleLevel(u_average, u_sampler, uv, 0.0).rgb, LUMA);
  let most = select(${orNarrow(limit.dark, slim.limit.dark)}, ${orNarrow(limit.bright, slim.limit.bright)}, light > around);
  let over = max(abs(light - around) - ${orNarrow(limit.knee, slim.limit.knee)}, 0.0);
  let room = most - ${orNarrow(limit.knee, slim.limit.knee)};
  let cut = over - room * (1.0 - exp(-over / room));
  let wanted = light - sign(light - around) * cut * fade;
  let ${OWN_PEAK}
  mixed = mixed * clamp(wanted / max(light, 1e-4), ${orNarrow(gain[0], slim.gain[0])}, ${orNarrow(gain[1], slim.gain[1])});${keepHue("let", "let")}
  mixed = mixed * min(1.0, 0.98 / max(max(mixed.r, max(mixed.g, mixed.b)), 1e-4));
  return vec4<f32>(mixed / (1.0 - max(mixed.r, max(mixed.g, mixed.b))), source.a);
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
  /** The same two for a second subject, only with `{ subjects: 2 }`. */
  readonly second?: [number, number, number, number];
  readonly secondReach?: [number, number];
}

/** What stays sharp: a world point and the half extents around it, metres. */
export interface ComfortSubject { readonly x: number; readonly y: number; readonly z: number; readonly halfWidth: number; readonly halfHeight: number; readonly halfDepth: number }

export interface ComfortPose { readonly position: readonly number[]; readonly target: readonly number[]; readonly fov: number }

/** 1 in a portrait frame, 0 from `NARROW.none` on, as the shaders have it. */
export function narrowShare(lens: readonly [number, number]): number {
  const t = Math.min(1, Math.max(0, (lens[0] / lens[1] - NARROW.full) / (NARROW.none - NARROW.full)));
  return 1 - t * t * (3 - 2 * t);
}
/** The width that speeds are measured in, as a tangent: the frame's own, or that of a 16:9 frame as high as a narrow one. */
export function speedWidth(lens: readonly [number, number]): number {
  const narrow = narrowShare(lens);
  return 2 * (lens[0] * (1 - narrow) + lens[1] * NARROW.wide * narrow);
}

/** Speed across the screen, in frame widths a second (`speedWidth`), of a still point `depth` metres ahead at `u`, `v` (uv). */
export function screenSpeed({ move, turn, lens }: ComfortUniforms, u: number, v: number, depth: number): number {
  const x = (u * 2 - 1) * lens[0], y = (v * 2 - 1) * lens[1], bend = x * turn[0] + y * turn[1];
  return Math.hypot((x * move[2] - move[0]) / depth - turn[0] - x * bend, (y * move[2] - move[1]) / depth - turn[1] - y * bend) / speedWidth(lens);
}

/** About the share of contrast left, at a screen speed, in detail finer than the smear. Wider shapes keep more, up to `STEP_LIMIT`. */
export function contrastKept(speed: number, { from, full }: ComfortStrength = LONG_SMEAR): number {
  const t = Math.min(1, Math.max(0, (speed - from) / (full - from)));
  return 1 - (1 - COMFORT.keep) * t * t * (3 - 2 * t);
}

export function comfortPasses(uniforms: ComfortUniforms, strength: ComfortStrength = LONG_SMEAR): readonly AuraCustomPostPass[] {
  const two = uniforms.second !== undefined && uniforms.secondReach !== undefined, slim = narrowStrength(strength);
  const small = { insertAt: "before-tonemap", swap: false, scale: 1 / 16 } as const;
  return [
    effects.shaderPass({ ...small, name: PASS.average, saveAs: PASS.average, glsl: AVERAGE_GLSL, wgsl: AVERAGE_WGSL }),
    effects.shaderPass({ ...small, name: PASS.blurX, source: PASS.average, saveAs: PASS.blurX, glsl: blurGlsl("x"), wgsl: blurWgsl("x") }),
    effects.shaderPass({ ...small, name: PASS.blurY, source: PASS.blurX, saveAs: PASS.blurY, glsl: blurGlsl("y"), wgsl: blurWgsl("y") }),
    effects.shaderPass({
      name: PASS.mix, insertAt: "before-tonemap", inputs: ["color", "depth"], reads: { u_average: PASS.blurY }, glsl: mixGlsl(two, strength, slim), wgsl: mixWgsl(two, strength, slim),
      // The WGSL twin reads these by position.
      uniforms: { u_move: uniforms.move, u_turn: uniforms.turn, u_lens: uniforms.lens, u_subject: uniforms.subject, u_subjectReach: uniforms.subjectReach,
        ...(two ? { u_second: uniforms.second!, u_secondReach: uniforms.secondReach! } : {}) }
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
  readonly uniforms: ComfortUniforms;
  private readonly releases: (() => void)[] = [];
  private readonly eye: Axis = [0, 0, 0];
  private readonly forward: Axis = [0, 0, -1];
  private readonly right: Axis = [1, 0, 0];
  private readonly up: Axis = [0, 1, 0];
  private readonly moved = new HeldMotion();
  private readonly turned = new HeldMotion();
  private seen = false;
  private readonly report = (): ComfortStatus => this.status();

  /** `subjects: 2` keeps two things sharp; pass both to `update`. `strength` is `LONG_SMEAR` unless the game asks for `SHORT_SMEAR`. */
  constructor(private readonly host: ComfortHost, options: { readonly subjects?: 1 | 2; readonly strength?: ComfortStrength } = {}) {
    this.uniforms = {
      move: [0, 0, 0], turn: [0, 0], lens: [1, 1], subject: [0.5, 0.5, 0, 0], subjectReach: [4, 1],
      ...(options.subjects === 2 ? { second: [0.5, 0.5, 0, 0] as [number, number, number, number], secondReach: [4, 1] as [number, number] } : {})
    };
    const post = host.post;
    if (post?.addPostPass) for (const pass of comfortPasses(this.uniforms, options.strength)) this.releases.push(post.addPostPass(pass));
    probe.__AURA_MOTION_COMFORT__ = this.report;
  }

  /**
   * Once per drawn frame with the real frame time. Without a subject the whole view may smear. `travel` is for games that keep the
   * camera still and scroll the world past it: the velocity, in metres a second, the camera would have if the scenery stood still.
   */
  update(dt: number, aspect: number, subject: ComfortSubject | readonly ComfortSubject[] | null, travel?: readonly [number, number, number]): void {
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
    const { second, secondReach } = this.uniforms, many = subject && "length" in subject ? subject : null;
    this.placeSubject(many ? many[0] ?? null : subject as ComfortSubject | null, this.uniforms.subject, this.uniforms.subjectReach);
    if (second && secondReach) this.placeSubject(many?.[1] ?? null, second, secondReach);

    const post = this.host.post;
    if (!post?.setPassUniform) return;
    post.setPassUniform(PASS.mix, "u_move", move);
    post.setPassUniform(PASS.mix, "u_turn", turn);
    post.setPassUniform(PASS.mix, "u_lens", lens);
    post.setPassUniform(PASS.mix, "u_subject", this.uniforms.subject);
    post.setPassUniform(PASS.mix, "u_subjectReach", this.uniforms.subjectReach);
    if (!second || !secondReach) return;
    post.setPassUniform(PASS.mix, "u_second", second);
    post.setPassUniform(PASS.mix, "u_secondReach", secondReach);
  }

  /** Reads the engine's own record of the last frame. For evidence and checks, not for every frame. */
  status(): ComfortStatus {
    if (this.releases.length === 0) return "absent";
    const report = this.host.diagnostics?.() as { readonly post?: { readonly stagesRan?: readonly string[] } } | undefined;
    return report?.post?.stagesRan?.includes(`custom:prd03.custom.${PASS.mix}@before-tonemap`) ? "running" : "skipped";
  }

  private placeSubject(at: ComfortSubject | null, subject: ComfortUniforms["subject"], subjectReach: ComfortUniforms["subjectReach"]): void {
    const { lens } = this.uniforms;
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
