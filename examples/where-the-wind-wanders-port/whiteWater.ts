/**
 * White water on the meadow stream, drawn by the stream's own surface (shaders.ts, shaders-wgsl.ts): below each group of
 * stones (waterTrail.ts) and by the mill door the water breaks into a long white tongue that thins out into a calm pool. No extra draw or pass.
 *
 * The walk carries the camera past it at 3.3 m/s, so what is bright is long: tongues of several metres and streaks of about
 * two, moving slowly. The fine lace only shades them. Small, hard white patches would flash there (WCAG 2.3.1).
 */
/** Groups of stones, in metres down the stream; the two by the mill are the widest in view. */
export const RIFFLES = [8.6, 13.2, 20, 26.6, 36, 43, 52, 61] as const;
/** Where a white tongue starts: at the stones, and on the open reach past the mill door, which the camera looks along. */
export const TONGUES = [3.2, ...RIFFLES] as const;
export const WHITE_WATER = {
  /** Metres from the stones where a tongue is full, starts to thin, and is gone. */
  full: 0.4, thins: 1.8, gone: 5.2,
  /** Streaks: cells across the stream, cells a metre along it, metres a second. */
  across: 4.5, along: 0.5, flow: 0.66,
  /** Least cover inside a tongue, and how much the lace takes away. */
  least: 0.5, lace: 0.22,
  /** Greatest cover, and its colour. */
  cover: 0.9, color: [0.84, 0.92, 0.92]
} as const;

const n = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const W = WHITE_WATER, step = (lo: number, hi: number): string => `smoothstep(${n(lo)}, ${n(hi)}, `;
const tongues = (type: string): string => TONGUES.map((run) => `tongue = max(tongue, ${step(-0.8, W.full)}vUv.y - ${n(run)}) * (1.0 - ${step(W.thins, W.gone)}vUv.y - ${n(run)})));`).join("\n  ").replace(/^/, `${type} tongue = 0.0;\n  `);
const color = W.color.map(n).join(", ");

/** Statements after the bank foam; they use `vUv`, `t`, `voro`, `across` and `col`. `whiteWater` is 0 in the original look. The white
 * is lit by the daylight, so it dims with the evening instead of glowing. */
export const WHITE_WATER_GLSL = /* glsl */ `
  ${tongues("float")}
  float streak = smoothstep(0.28, 0.72, vnoise(vec2(vUv.x * ${n(W.across)}, (vUv.y - t * ${n(W.flow)}) * ${n(W.along)})));
  float white = tongue * mix(${n(W.least)}, 1.0, streak) * (1.0 - ${n(W.lace)} * (1.0 - voro)) * (1.0 - smoothstep(0.82, 1.0, across));
  col = mix(col, vec3(${color}) * (skyCol * 0.6 + sunCol * sunGain * 0.55), white * ${n(W.cover)} * whiteWater);`;
export const WHITE_WATER_WGSL = /* wgsl */ `
  ${tongues("var")}
  let streak = smoothstep(0.28, 0.72, vnoise(vec2<f32>(vUv.x * ${n(W.across)}, (vUv.y - t * ${n(W.flow)}) * ${n(W.along)})));
  let white = tongue * mix(${n(W.least)}, 1.0, streak) * (1.0 - ${n(W.lace)} * (1.0 - voro)) * (1.0 - smoothstep(0.82, 1.0, across));
  col = mix(col, vec3<f32>(${color}) * (aura.u_skyCol * 0.6 + aura.u_sunCol * aura.u_sunGain * 0.55), white * ${n(W.cover)} * aura.u_whiteWater);`;
