/**
 * The stonework that stays on the serpent's back beside the running hero (WCAG 2.3.1, presentation only).
 *
 * The full paving fades out near the camera, because 20 and more rows a second pass there. This layer takes its place: long
 * jade joints that run with the road and so stand still in the picture, faint staggered cross joints, a slightly different
 * tone for every course of stones, and on both kerbs a gilded ridge with faint scales. The joints differ from the stone in
 * colour more than in brightness: whatever streams past stays under a tenth of a flash step (paving-film.test.ts).
 *
 * `stoneLight` is the same maths for the tests.
 */
export const PAVING = {
  /** Width of a course and length of a stone (m), as in the full paving. */
  course: 0.8, stone: 1.6,
  /** Half width of a joint: full up to the first, gone at the second (m). */
  joint: [0.03, 0.085],
  /** Strength of the joints along and across the road, 0..1 of the joint tint. */
  along: 0.62, across: 0.28,
  /** Brightness of the joint tint against the stone (it keeps the stone's brightness and takes the jade's hue), and the spread of the tones of courses and of single stones. */
  tint: 0.97, courseTone: 0.05, stoneTone: 0.03,
  /** Kerb: length of a scale (m) and strength of its edge; strength of the gilding. */
  scale: 1.1, scaleEdge: 0.26, gild: 0.8
} as const;

const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));
const P = PAVING;

export const PAVING_GLSL = /* glsl */ `
float pvHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float pvLine(float away, float blur) { return 1.0 - smoothstep(${f(P.joint[0])}, ${f(P.joint[1])} + blur, away); }
vec3 calmStone(vec3 col, vec2 at, float height, vec2 px, float calm, float top, float rush, vec3 jade, vec3 gold) {
  const vec3 LIGHT = vec3(0.2126, 0.7152, 0.0722);
  vec3 jointTint = jade / max(dot(jade, LIGHT), 0.01) * ${f(P.tint)};
  float course = floor(at.x / ${f(P.course)});
  float u = fract(at.x / ${f(P.course)});
  float v = at.y / ${f(P.stone)} + 0.5 * mod(course, 2.0);
  float clear = (1.0 - smoothstep(0.25, 0.7, px.y)) * (1.0 - rush);
  float along = pvLine(min(u, 1.0 - u) * ${f(P.course)}, px.x);
  float across = pvLine(min(fract(v), 1.0 - fract(v)) * ${f(P.stone)}, px.y) * clear;
  float tone = 1.0 + ${f(P.courseTone)} * (pvHash(vec2(course, 3.0)) - 0.5) + ${f(P.stoneTone)} * (pvHash(vec2(course, mod(floor(v), 97.0))) - 0.5) * clear;
  vec3 stone = tone * mix(vec3(1.0), jointTint, max(along * ${f(P.along)}, across * ${f(P.across)}));
  col *= mix(vec3(1.0), stone, calm * top);

  float ax = abs(at.x);
  float upper = 1.0 - smoothstep(0.45, 1.25, -height);
  float ridge = smoothstep(4.2, 4.36, ax) * (1.0 - smoothstep(4.74, 4.9, ax)) * upper;
  col = mix(col, gold * (0.96 * dot(col, LIGHT) / max(dot(gold, LIGHT), 0.01)), ridge * ${f(P.gild)});
  float bow = (ax - 4.55) / 0.6;
  float w = fract(at.y / ${f(P.scale)} + 0.35 * bow * bow);
  float kerb = smoothstep(3.8, 3.95, ax) * (1.0 - smoothstep(5.1, 5.4, ax)) * upper;
  float edge = pvLine(min(w, 1.0 - w) * ${f(P.scale)}, px.y) * clear * ${f(P.scaleEdge)};
  float foot = pvLine(abs(ax - 4.0), px.x) * upper * ${f(P.along)};
  return col * mix(vec3(1.0), jointTint, max(kerb * edge, foot));
}`;

export const PAVING_WGSL = /* wgsl */ `
fn pvHash(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(41.3, 289.1))) * 43758.5453); }
fn pvLine(away: f32, blur: f32) -> f32 { return 1.0 - smoothstep(${f(P.joint[0])}, ${f(P.joint[1])} + blur, away); }
fn calmStone(col0: vec3<f32>, at: vec2<f32>, height: f32, px: vec2<f32>, calm: f32, top: f32, rush: f32, jade: vec3<f32>, gold: vec3<f32>) -> vec3<f32> {
  var col = col0;
  let LIGHT = vec3<f32>(0.2126, 0.7152, 0.0722);
  let jointTint = jade / max(dot(jade, LIGHT), 0.01) * ${f(P.tint)};
  let course = floor(at.x / ${f(P.course)});
  let u = fract(at.x / ${f(P.course)});
  let v = at.y / ${f(P.stone)} + 0.5 * a3dModF(course, 2.0);
  let clear = (1.0 - smoothstep(0.25, 0.7, px.y)) * (1.0 - rush);
  let along = pvLine(min(u, 1.0 - u) * ${f(P.course)}, px.x);
  let across = pvLine(min(fract(v), 1.0 - fract(v)) * ${f(P.stone)}, px.y) * clear;
  let tone = 1.0 + ${f(P.courseTone)} * (pvHash(vec2<f32>(course, 3.0)) - 0.5) + ${f(P.stoneTone)} * (pvHash(vec2<f32>(course, a3dModF(floor(v), 97.0))) - 0.5) * clear;
  let stone = tone * mix(vec3<f32>(1.0), jointTint, vec3<f32>(max(along * ${f(P.along)}, across * ${f(P.across)})));
  col = col * mix(vec3<f32>(1.0), stone, vec3<f32>(calm * top));

  let ax = abs(at.x);
  let upper = 1.0 - smoothstep(0.45, 1.25, -height);
  let ridge = smoothstep(4.2, 4.36, ax) * (1.0 - smoothstep(4.74, 4.9, ax)) * upper;
  col = mix(col, gold * (0.96 * dot(col, LIGHT) / max(dot(gold, LIGHT), 0.01)), vec3<f32>(ridge * ${f(P.gild)}));
  let bow = (ax - 4.55) / 0.6;
  let w = fract(at.y / ${f(P.scale)} + 0.35 * bow * bow);
  let kerb = smoothstep(3.8, 3.95, ax) * (1.0 - smoothstep(5.1, 5.4, ax)) * upper;
  let edge = pvLine(min(w, 1.0 - w) * ${f(P.scale)}, px.y) * clear * ${f(P.scaleEdge)};
  let foot = pvLine(abs(ax - 4.0), px.x) * upper * ${f(P.along)};
  return col * mix(vec3<f32>(1.0), jointTint, vec3<f32>(max(kerb * edge, foot)));
}`;

type Rgb = readonly [number, number, number];
const step = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const fract = (x: number): number => x - Math.floor(x);
const hash = (x: number, y: number): number => fract(Math.sin(x * 41.3 + y * 289.1) * 43758.5453);
const line = (away: number, blur: number): number => 1 - step(P.joint[0], P.joint[1] + blur, away);

/** Colour of the stone at `x` across and `s` along the road (m), for a plain `col`; `px` is the size of a pixel there (m). */
export function stoneLight(col: Rgb, x: number, s: number, px: readonly [number, number], calm: number, rush: number, jade: Rgb, gold: Rgb): [number, number, number] {
  const top = 1 - step(3.7, 4.5, Math.abs(x)), tint = jade.map((v) => (v / Math.max(0.2126 * jade[0] + 0.7152 * jade[1] + 0.0722 * jade[2], 0.01)) * P.tint);
  const course = Math.floor(x / P.course), u = fract(x / P.course), v = s / P.stone + 0.5 * (((course % 2) + 2) % 2), clear = (1 - step(0.25, 0.7, px[1])) * (1 - rush);
  const along = line(Math.min(u, 1 - u) * P.course, px[0]), across = line(Math.min(fract(v), 1 - fract(v)) * P.stone, px[1]) * clear;
  const tone = 1 + P.courseTone * (hash(course, 3) - 0.5) + P.stoneTone * (hash(course, ((Math.floor(v) % 97) + 97) % 97) - 0.5) * clear, joint = Math.max(along * P.along, across * P.across);
  const ax = Math.abs(x), ridge = step(4.2, 4.36, ax) * (1 - step(4.74, 4.9, ax)) * P.gild, bow = (ax - 4.55) / 0.6, w = fract(s / P.scale + 0.35 * bow * bow);
  const kerb = step(3.8, 3.95, ax) * (1 - step(5.1, 5.4, ax)) * line(Math.min(w, 1 - w) * P.scale, px[1]) * clear * P.scaleEdge, last = Math.max(kerb, line(Math.abs(ax - 4.0), px[0]) * P.along);
  const out = col.map((c, i) => c * (1 + (tone * (1 + (tint[i]! - 1) * joint) - 1) * calm * top)), light = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!, l = light(out);
  return out.map((c, i) => (c + ((gold[i]! * 0.96 * l) / Math.max(light(gold), 0.01) - c) * ridge) * (1 + (tint[i]! - 1) * last)) as [number, number, number];
}
