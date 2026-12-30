/**
 * Beat Hopper stage & rhythm-runway programs (presentation only, game-local; paired 1:1 with `stage-shaders-wgsl.ts`).
 * Concert-stage volumetric night look:
 *   - `stageSkySpec`: volumetric night sky, banded sunset sun, stars, nebula ribbons + cyber-neon 3D strip LUT grade
 *   - `deckSpec`: wet dark-glass Acrylic runway with embedded 3-lane 132 BPM LED equalizer bars & z=0 judgement bar
 *   - `gapSpec`: interior-mapped parallax 4.2 m laser-abyss chasm inside each gap opening
 *   - `ringSpec`: feathered dual-crest harmonic shockwave rings
 *   - `flipbookBurstSpec`: 8x4 procedural sprite-sheet flipbook bursts (`createFlipbookAtlas("ripple" | "sparks")`)
 *   - `glowSpec`: smooth multi-segment volumetric concert laser cones & drifting stage motes
 *   - `stageLitSpec`, `floorSpec`, `ridgeSpec`, `heroSpec`: lit skyline towers, mirrored neon grid floor, ridges, hero
 */
import type { CustomSpec, Rgb } from "../../../examples/shared/runner-kit/index";
import { createGradingLut, type FlipbookAtlasSpec } from "../../showcase-port-shared/vfx-pack";
import {
  DECK_FRAGMENT_WGSL, FLIPBOOK_FRAGMENT_WGSL, FLOOR_FRAGMENT_WGSL, GAP_FRAGMENT_WGSL, GLOW_FRAGMENT_WGSL, GLOW_VERTEX_WGSL,
  HERO_FRAGMENT_WGSL, LIT_FRAGMENT_WGSL, LIT_VERTEX_WGSL, MARKING_FRAGMENT_WGSL, RIDGE_FRAGMENT_WGSL, RING_FRAGMENT_WGSL,
  SKY_FRAGMENT_WGSL, TONELESS_LIT_VERTEX_WGSL, WORLD_VERTEX_WGSL
} from "./stage-shaders-wgsl";

let cachedCyberLut: ReturnType<typeof createGradingLut> | null = null;
export function cyberNeonLut() {
  cachedCyberLut ??= createGradingLut("cyber-neon");
  return cachedCyberLut;
}

/** Shared haze: crisp clear sightline inside 118 m, subtle deep midnight-indigo falloff across 118..360 m (capped at 0.52). */
const HAZE = /* glsl */ `
vec3 haze(vec3 c, vec3 w) {
  vec3 d = w - cameraPosition;
  float dist = length(d);
  float span = max(dist - 118.0, 0.0);
  float f = 1.0 - exp(-pow(span * uFogDensity, 1.45));
  float up = clamp(normalize(d).y * 2.2, 0.0, 1.0);
  vec3 fogC = mix(uFogColor, uFogColor * 0.28, up);
  return mix(c, fogC, clamp(f, 0.0, 0.52));
}`;

const HASH = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}`;

const SRGB_TO_LIN = /* glsl */ `
vec3 srgbToLin(vec3 c) {
  return mix(c / 12.92, pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4)), step(vec3(0.04045), c));
}`;

/** HDR-preserving 16x16x16 horizontal strip LUT (`createGradingLut("cyber-neon")`). */
const CYBER_LUT_GLSL = /* glsl */ `
vec3 gradeCyber(vec3 c, float amount) {
  float peak = max(1.0, max(c.r, max(c.g, c.b)));
  vec3 normLin = clamp(c / peak, vec3(0.0), vec3(1.0));
  vec3 s = pow(normLin, vec3(1.0 / 2.2));
  float bSlice = s.b * 15.0;
  float b0 = floor(bSlice);
  float b1 = min(15.0, b0 + 1.0);
  float bf = bSlice - b0;
  float rx = s.r * 15.0 + 0.5;
  float gy = (s.g * 15.0 + 0.5) / 16.0;
  vec2 uv0 = vec2((b0 * 16.0 + rx) / 256.0, gy);
  vec2 uv1 = vec2((b1 * 16.0 + rx) / 256.0, gy);
  vec3 g0 = texture(gradeLut, uv0).rgb;
  vec3 g1 = texture(gradeLut, uv1).rgb;
  vec3 graded = pow(max(mix(g0, g1, bf), vec3(0.0)), vec3(2.2)) * peak;
  return mix(c, graded, amount);
}`;

const SKY_VERTEX = /* glsl */ `
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Sun centre direction (slightly above the horizon, dead ahead down the track). */
export const SUN_DIR: Rgb = (() => {
  const v = [0, 0.16, -1];
  const l = Math.hypot(v[0]!, v[1]!, v[2]!);
  return [v[0]! / l, v[1]! / l, v[2]! / l];
})();

const SKY_FRAGMENT = /* glsl */ `
in vec3 vWorld;
out vec4 outColor;
${HASH}
${CYBER_LUT_GLSL}
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  float y = dir.y;
  float az = atan(dir.x, -dir.z);
  vec3 zenith = vec3(0.0018, 0.0016, 0.0110);
  vec3 high = vec3(0.0065, 0.0045, 0.0360);
  vec3 mid = vec3(0.0220, 0.0110, 0.0880);
  vec3 low = vec3(0.0680, 0.0190, 0.1450);
  vec3 hor = vec3(0.1800, 0.0480, 0.2100);
  vec3 c = zenith;
  c = mix(high, c, smoothstep(0.18, 0.75, y));
  c = mix(mid, c, smoothstep(0.06, 0.30, y));
  c = mix(low, c, smoothstep(0.012, 0.10, y));
  c = mix(hor, c, smoothstep(-0.004, 0.030, y));
  if (y < -0.004) c = mix(hor, vec3(0.014, 0.006, 0.032), smoothstep(-0.004, -0.10, y));
  /* electric-cyan & ultraviolet nebula ribbons */
  float neb = sin(az * 2.3 + sin(az * 5.1 + 1.3) * 0.8 + y * 6.0) * 0.5 + 0.5;
  neb *= smoothstep(0.08, 0.3, y) * (1.0 - smoothstep(0.45, 0.85, y));
  neb *= 0.55 + 0.45 * sin(az * 9.0 - y * 14.0 + 0.7);
  c += vec3(0.034, 0.012, 0.115) * neb + vec3(0.0, 0.062, 0.095) * neb * neb;
  /* stars: one candidate per cell, twinkling on the presentation clock */
  vec2 g = vec2(az * 70.0, y * 70.0);
  vec2 id = floor(g);
  float h = hash12(id);
  if (h > 0.93 && y > 0.04) {
    vec2 f = fract(g) - 0.5 - (vec2(hash12(id + 7.1), hash12(id + 3.7)) - 0.5) * 0.6;
    float s = smoothstep(0.16, 0.0, length(f));
    float tw = 0.6 + 0.4 * sin(uClock * (1.5 + h * 4.0) + h * 60.0);
    c += vec3(0.82, 0.90, 1.15) * s * tw * smoothstep(0.04, 0.2, y) * (h - 0.93) * 15.0;
  }
  /* crisp synthwave sunset sun: solar-gold top -> tangerine mid -> coral-magenta lower rim */
  vec3 sd = uSunDir;
  float sx = atan(dir.x, -dir.z) - atan(sd.x, -sd.z);
  float sy = asin(clamp(y, -1.0, 1.0)) - asin(sd.y);
  vec2 sp = vec2(sx, sy);
  float R = 0.165;
  float r = length(sp);
  float disc = 1.0 - smoothstep(R - 0.003, R, r);
  float band = 1.0;
  if (sy < 0.075) {
    float k = clamp((0.075 - sy) / (R + 0.075), 0.0, 1.0);
    float stripe = fract(sy * 32.0 + uClock * 0.3);
    band = step(0.08 + k * 0.55, stripe);
  }
  vec3 top = vec3(1.42, 0.92, 0.22);
  vec3 midS = vec3(1.36, 0.44, 0.18);
  vec3 bottom = vec3(1.24, 0.12, 0.46);
  float sv = smoothstep(-R, R, sy);
  vec3 sun = mix(bottom, midS, smoothstep(0.0, 0.5, sv));
  sun = mix(sun, top, smoothstep(0.45, 1.0, sv)) * (1.0 + 0.16 * uPulse);
  float corona = exp(-max(r - R, 0.0) * 16.0) * 0.34 + exp(-max(r - R, 0.0) * 5.2) * 0.08;
  c += vec3(0.95, 0.38, 0.28) * corona * smoothstep(-0.04, 0.03, y + 0.02);
  c = mix(c, sun, disc * band);
  /* crisp cyan-violet horizon rim line */
  c += vec3(0.24, 0.62, 0.88) * exp(-abs(y) * 165.0) * 0.26;
  c = gradeCyber(c, 0.22);
  outColor = vec4(c, 1.0);
}`;

/** Lit vertex with per-vertex tone and the batch-local position (stable under the scrolling node). */
const LIT_VERTEX = /* glsl */ `
in vec3 tone;
out vec3 vNormal;
out vec3 vWorld;
out vec3 vLocal;
out vec2 vUv;
out vec3 vTone;
void main() {
  vUv = uv;
  vTone = tone;
  vLocal = position;
  vec3 p = position;
  p.z += uScrollZ;
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

/**
 * Night toon/stage lighting: moon key + violet hemisphere, hot-magenta rim from the sun ahead, plus optional lit
 * windows (towers), neon roof trims, glowing grid on up-facing tops (islands) and LED meter segments (equalizer).
 */
const LIT_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
${HASH}
${HAZE}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  vec3 base = baseColor * mix(vec3(1.0), vTone, uToneBase);
  if (uTiles > 0.5) base *= mix(uTileA, uTileB, step(1.0, mod(floor((vWorld.z - uTileShift) * 0.5), 2.0)));
  vec3 L = normalize(vec3(-0.45, 0.8, 0.4));
  float d = dot(N, L) * 0.5 + 0.5;
  float fw = fwidth(d) * 0.5;
  float key = mix(0.45, 1.0, smoothstep(0.62 - fw, 0.62 + fw, d));
  vec3 hemi = mix(vec3(0.08, 0.09, 0.18), vec3(0.32, 0.38, 0.62), 0.5 * N.y + 0.5);
  vec3 lit = base * (hemi + vec3(0.58, 0.68, 0.98) * key * 0.58);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 2.8) * max(0.28, -N.z * 0.5 + 0.5);
  lit += uRim * rim * (0.78 + 0.55 * uPulse);
  vec3 glow = emissive + vTone * uToneEmissive * (1.08 + 0.62 * uPulse);
  float side = 1.0 - step(0.5, abs(N.y));
  float ssrRough = uTiles > 0.5 ? 0.16 : 0.68;
  if (uWindows > 0.5) {
    float hz = abs(N.x) > 0.5 ? vLocal.z : vLocal.x;
    vec2 g = vec2(hz * 0.85, vLocal.y * 0.62);
    vec2 id = floor(g);
    vec2 f = fract(g);
    float pane = step(0.2, f.x) * step(f.x, 0.75) * step(0.24, f.y) * step(f.y, 0.72);
    float h = hash12(id + floor(vTone.xy * 113.0) + vec2(N.x * 17.0, N.z * 29.0));
    float on = step(0.56, h) * (0.85 + 0.15 * sin(uClock * 3.0 + h * 40.0));
    vec3 warmGold = vec3(1.22, 0.82, 0.30);
    vec3 coolCyan = vec3(0.06, 0.92, 1.18);
    vec3 winBase = mix(warmGold, coolCyan, step(0.72, h));
    vec3 winC = mix(winBase, vTone * 1.35, step(0.88, h));
    glow += winC * pane * on * side * 0.96;
    lit *= 1.0 - pane * side * 0.35;
    ssrRough = mix(ssrRough, 0.10, pane * side);
  }
  if (uTrim > 0.5) {
    float t = smoothstep(0.970, 0.99, vUv.y) * step(abs(N.y), 0.92);
    glow += vTone * t * (1.25 + 0.7 * uPulse);
  }
  if (uTopGrid > 0.5) {
    float top = smoothstep(0.6, 0.9, N.y);
    vec2 g = vLocal.xz * 0.9;
    vec2 gw = fwidth(g);
    vec2 gl = abs(fract(g - 0.5) - 0.5) / max(gw, vec2(1e-4));
    float line = 1.0 - min(min(gl.x, gl.y), 1.0);
    glow += vTone * line * top * (0.68 + 0.55 * uPulse);
    float under = smoothstep(-0.2, -0.9, N.y);
    glow += vTone * 0.12 * under;
  }
  if (uMeter > 0.5) {
    float seg = fract(vWorld.y * 1.45);
    float on = smoothstep(0.15, 0.22, seg) * (1.0 - smoothstep(0.89, 0.96, seg));
    vec3 low = vec3(0.02, 0.68, 1.15);
    vec3 midC = vec3(1.15, 0.05, 0.52);
    vec3 hiC = vec3(1.25, 0.72, 0.10);
    float yy = vWorld.y;
    vec3 col = mix(low, midC, smoothstep(-2.0, 5.0, yy));
    col = mix(col, hiC, smoothstep(7.0, 11.0, yy));
    float bandSel = clamp((vWorld.x + 28.0) / 56.0, 0.0, 1.0);
    float fftEnergy = mix(mix(uFftBands.x, uFftBands.y, smoothstep(0.0, 0.45, bandSel)), mix(uFftBands.z, uFftBands.w, smoothstep(0.55, 1.0, bandSel)), smoothstep(0.35, 0.65, bandSel));
    float meterCeiling = -3.0 + fftEnergy * 13.5 + uPulse * 2.5;
    float activeMask = 1.0 - smoothstep(meterCeiling - 1.2, meterCeiling + 0.6, yy);
    float peakHold = exp(-pow((yy - (meterCeiling + 0.45)) * 1.35, 2.0));
    float faceLit = side * on * (0.28 + 0.72 * activeMask);
    glow += col * faceLit * (0.42 + 0.75 * uPulse + 0.55 * fftEnergy) * smoothstep(-7.0, -3.0, yy);
    glow += vec3(1.65, 1.18, 0.34) * side * peakHold * (0.7 + 0.6 * uFftBands.w);
    glow += col * step(0.5, N.y) * (0.8 + 0.6 * uPulse + 0.45 * fftEnergy);
    lit *= 1.0 - faceLit * 0.6;
  }
  vec3 c = lit + glow;
  a3dWriteSsrMaterial(N, vWorld, ssrRough);
  outColor = vec4(haze(c, vWorld), alpha);
}`;

/**
 * What a portrait frame keeps of the runway's light (WCAG 2.3.1). A phone shows the near runway over its whole width, and at every
 * lane change the bright lane strips, side rails and landing rings sweep across the same pixels. `glow`: lane strips near the
 * player, easing in over `from`..`to` (world z); `rails`: side rails; `effects`: landing rings and sparks. Full below the first
 * of the `aspect` pair (width over height), and nothing changes from the second on. Crates, bars, gaps and the hopper keep theirs.
 */
export const PORTRAIT = { glow: 0.35, from: -14, to: -7, rails: 0.25, effects: 0.4, aspect: [0.75, 1] } as const;
/** 1 on a phone held upright, 0 in any frame at least as wide as high. */
export function portraitShare(aspect: number): number {
  const t = Math.min(1, Math.max(0, (PORTRAIT.aspect[1] - aspect) / (PORTRAIT.aspect[1] - PORTRAIT.aspect[0])));
  return t * t * (3 - 2 * t);
}
const portraitGlow = (uniform: string): string =>
  `(1.0 - ${(1 - PORTRAIT.glow).toFixed(2)} * ${uniform} * smoothstep(${PORTRAIT.from.toFixed(1)}, ${PORTRAIT.to.toFixed(1)}, vWorld.z))`;

/** Wet dark-glass Acrylic runway with embedded 3-lane 132 BPM LED equalizer spectrum & z=0 judgement bar. */
const DECK_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
${HAZE}
${CYBER_LUT_GLSL}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  float scrollZ = vWorld.z - uTileShift;
  float tz = floor(scrollZ * 0.5);
  float parity = step(1.0, mod(tz, 2.0));
  vec3 tileBase = mix(uTileA, uTileB, parity);
  float topMask = smoothstep(0.5, 0.9, N.y);

  /* bevel seam between 2 m Acrylic glass tiles */
  float seamG = scrollZ * 0.5;
  float seamFw = max(fwidth(seamG), 1e-4);
  float seamDist = abs(fract(seamG) - 0.5) / seamFw;
  float seam = (1.0 - clamp(seamDist * 0.65, 0.0, 1.0)) * topMask;

  /* embedded 3-lane 132 BPM live FFT multi-hue equalizer bars + glowing peak-hold caps beneath dark obsidian glass */
  float laneCoord = vWorld.x / 2.0;
  float laneIdx = clamp(round(laneCoord), -1.0, 1.0);
  float laneLocalX = abs(vWorld.x - laneIdx * 2.0);
  float inLaneWell = (1.0 - smoothstep(0.72, 0.84, laneLocalX)) * step(abs(vWorld.x), 3.05) * topMask;
  float eqSeg = fract(scrollZ * 1.25);
  float eqCell = smoothstep(0.12, 0.20, eqSeg) * (1.0 - smoothstep(0.82, 0.90, eqSeg));
  /* Everything on the deck passes the player many times a second, so at full contrast it is a flashing hazard (WCAG 2.3.1).
     Towards the camera the bars, their width, the seams and the beat pulse settle to a steady, dimmer glow; the far
     runway keeps dancing. */
  float nearDeck = smoothstep(-36.0, -12.0, vWorld.z);
  float deckPulse = uPulse * (1.0 - 0.8 * nearDeck);
  eqCell = mix(eqCell, 0.70, nearDeck);
  float laneBand = laneIdx < -0.5 ? uFftBands.x : (laneIdx > 0.5 ? uFftBands.z : uFftBands.y);
  float eqWave = 0.5 + 0.5 * sin(scrollZ * 0.26 + uBeatPhase * 3.14159265 + laneIdx * 1.65);
  float eqAmp = mix(clamp(0.26 + 0.36 * eqWave + 0.56 * laneBand + 0.28 * uPulse, 0.0, 1.32), 0.86, nearDeck);
  float eqWidth = 1.0 - smoothstep(0.54 * eqAmp, 0.72 * eqAmp, laneLocalX);
  float peakCap = exp(-pow((laneLocalX - 0.64 * eqAmp) * 14.0, 2.0)) * inLaneWell * eqCell * mix(0.45 + 0.85 * uFftBands.w, 0.16, nearDeck);
  float edgeT = clamp(laneLocalX / 0.75, 0.0, 1.0);
  vec3 eqLeft = mix(vec3(0.02, 0.92, 1.24), vec3(0.42, 0.26, 1.18), edgeT);
  vec3 eqMid = mix(vec3(0.06, 0.98, 1.28), vec3(1.32, 0.78, 0.16), edgeT);
  vec3 eqRight = mix(vec3(1.24, 0.72, 0.16), vec3(1.18, 0.14, 0.48), edgeT);
  vec3 eqColor = mix(eqMid, eqLeft, clamp(-laneIdx, 0.0, 1.0));
  eqColor = mix(eqColor, eqRight, clamp(laneIdx, 0.0, 1.0));
  vec3 subGlassEq = eqColor * inLaneWell * eqCell * eqWidth * mix(0.38 + 0.62 * laneBand + 0.38 * uPulse, 0.28 + 0.05 * uPulse, nearDeck)
                  + vec3(1.65, 1.38, 0.68) * peakCap;
  /* near the camera the lane dashes (laneDashSpec fades them out) become one steady line of their average colour */
  float laneLine = (1.0 - smoothstep(0.05, 0.09, abs(abs(vWorld.x) - 1.0))) * topMask * nearDeck;

  /* z = 0 quarter-note beat-judgement threshold bar */
  float hitLine = exp(-pow(vWorld.z / 0.20, 2.0)) * topMask;
  float hitHalo = exp(-pow(vWorld.z / 0.85, 2.0)) * topMask;
  vec3 hitCol = mix(vec3(0.08, 1.08, 1.48), vec3(1.62, 1.02, 0.26), 0.35 + 0.65 * clamp(uPulse + uFftBands.x * 0.35, 0.0, 1.0));
  float railReflect = exp(-abs(abs(vWorld.x) - 3.15) * 3.2) * topMask;
  vec3 railCol = mix(vec3(0.06, 0.88, 1.20), vec3(1.20, 0.74, 0.18), step(0.0, vWorld.x));

  /* glossy obsidian Acrylic Fresnel + crisp mirrored surface reflections */
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.6);
  float centerSheen = exp(-pow(vWorld.x / 2.6, 2.0)) * smoothstep(6.0, -90.0, vWorld.z) * topMask;
  vec3 c = tileBase * (0.76 + 0.24 * N.y);
  c += vec3(0.08, 0.42, 0.72) * seam * (0.48 + 0.62 * deckPulse) * (1.0 - 0.75 * nearDeck);
  c += subGlassEq * ${portraitGlow("uPortrait")};
  c += vec3(0.110, 0.046, 0.392) * laneLine;
  c += railCol * railReflect * (0.30 + 0.38 * deckPulse);
  c += vec3(0.18, 0.44, 0.78) * centerSheen * 0.24;
  c += vec3(0.26, 0.66, 1.15) * fres * 0.44;
  c += hitCol * (hitLine * (0.72 + 0.22 * uPulse) + hitHalo * (0.20 + 0.32 * deckPulse));
  c += emissive + vLocal * 0.0 + vec3(vUv, 0.0) * 0.0 + vTone * 0.0;
  c = gradeCyber(c, 0.18);
  a3dWriteSsrMaterial(N, vWorld, mix(0.08, 0.24, seam));
  outColor = vec4(haze(c, vWorld), 1.0);
}`;

/** Interior-mapped parallax laser-abyss chasm (`gaps` batch). */
const GAP_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
${HAZE}
void main() {
  vec2 uv = clamp(vUv, vec2(0.001), vec2(0.999));
  float borderX = min(uv.x, 1.0 - uv.x);
  float borderZ = min(uv.y, 1.0 - uv.y);
  float border = min(borderX * 2.0, borderZ * 1.5);
  float rimFrame = 1.0 - smoothstep(0.055, 0.11, border);

  vec3 ray = normalize(vWorld - cameraPosition);
  vec2 halfSize = vec2(0.92, 0.68);
  vec2 localXZ = (uv - vec2(0.5)) * 2.0 * halfSize;
  vec2 dirXZ = vec2(ray.x, -ray.z);
  vec2 safeDir = mix(dirXZ, vec2(1e-4), lessThan(abs(dirXZ), vec2(1e-4)));
  vec2 tWall2 = (sign(safeDir) * halfSize - localXZ) / safeDir;
  float tWall = min(max(tWall2.x, 0.0), max(tWall2.y, 0.0));
  float depthY = 4.2;
  float tFloor = depthY / max(-ray.y, 0.08);
  float hitFloor = step(tFloor, tWall);
  float tHit = min(tFloor, tWall);
  float hitY = clamp(-ray.y * tHit, 0.0, depthY);
  vec2 hitXZ = localXZ + dirXZ * tHit;

  float laserCoord = hitY * 2.4 - uClock * 1.6;
  float laserBand = exp(-pow((fract(laserCoord) - 0.5) / 0.12, 2.0));
  vec3 wallCol = mix(vec3(0.04, 0.88, 1.22), vec3(0.45, 0.20, 1.12), clamp(hitY / depthY, 0.0, 1.0));
  float depthAtten = exp(-hitY * 0.42);
  vec3 wallGlow = (vec3(0.008, 0.010, 0.032) + wallCol * laserBand * (0.62 + 0.48 * uPulse)) * depthAtten;

  vec2 fg = hitXZ * 3.0;
  vec2 fgl = abs(fract(fg - vec2(0.5)) - vec2(0.5));
  float fline = 1.0 - smoothstep(0.03, 0.11, min(fgl.x, fgl.y));
  vec3 floorGlow = vec3(0.004, 0.006, 0.018) + vec3(0.04, 0.72, 1.05) * fline * (0.45 + 0.4 * uPulse);

  vec3 interior = mix(wallGlow, floorGlow, hitFloor);
  float lipShadow = smoothstep(0.08, 0.24, border);
  interior *= 0.45 + 0.55 * lipShadow;
  vec3 hazardRim = mix(vec3(0.04, 0.88, 1.20), vec3(1.28, 0.78, 0.18), 0.35 + 0.65 * uPulse) * (0.78 + 0.45 * uPulse);
  vec3 c = mix(interior, hazardRim, rimFrame) + (vNormal + vLocal + vTone) * 0.0;
  /* judged and behind the player: the lit rims dim before they sweep past the camera (WCAG 2.3.1) */
  c *= 1.0 - 0.8 * smoothstep(0.0, 1.6, vWorld.z);
  a3dWriteSsrMaterial(normalize(vNormal), vWorld, mix(0.45, 0.22, rimFrame));
  outColor = vec4(haze(c, vWorld), 1.0);
}`;

const FLOOR_VERTEX = /* glsl */ `
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Neon grid floor far below the track: deep obsidian base with ultraviolet minor & electric-cyan major grid lines. */
const FLOOR_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vWorld;
out vec4 outColor;
${HAZE}
void main() {
  vec2 g = vec2(vWorld.x, vWorld.z - uScroll) / 5.0;
  vec2 fw = fwidth(g);
  vec2 gl = abs(fract(g - 0.5) - 0.5) / max(fw * 1.2, vec2(1e-4));
  float line = 1.0 - min(min(gl.x, gl.y), 1.0);
  line *= clamp(1.4 - max(fw.x, fw.y) * 2.2, 0.0, 1.0);
  vec2 g2 = vec2(vWorld.x, vWorld.z - uScroll) / 25.0;
  vec2 fw2 = fwidth(g2);
  vec2 gl2 = abs(fract(g2 - 0.5) - 0.5) / max(fw2 * 1.6, vec2(1e-4));
  float major = 1.0 - min(min(gl2.x, gl2.y), 1.0);
  vec3 base = vec3(0.006, 0.005, 0.020);
  float nearTrack = exp(-abs(vWorld.x) * 0.055);
  vec3 lineC = mix(vec3(0.28, 0.14, 0.78), vec3(0.02, 0.78, 1.12), nearTrack * 0.80);
  vec3 majorC = vec3(0.04, 0.84, 1.16);
  vec3 c = base + lineC * line * (0.36 + 0.36 * uPulse) + majorC * major * 0.52;
  float refl = exp(-pow(vWorld.x / 20.0, 2.0)) * smoothstep(-36.0, -240.0, vWorld.z);
  c += vec3(0.92, 0.56, 0.18) * refl * (0.14 + 0.08 * uPulse);
  a3dWriteSsrMaterial(vec3(0.0, 1.0, 0.0), vWorld, mix(0.18, 0.34, clamp(line + major, 0.0, 1.0)));
  outColor = vec4(haze(c, vWorld), 1.0);
}`;

/** Far mountain ridges: deep midnight-indigo silhouettes with crisp wireframe facets and glowing crests. */
const RIDGE_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
${HAZE}
void main() {
  float v = vUv.y;
  vec3 body = mix(vec3(0.008, 0.006, 0.026), vec3(0.024, 0.018, 0.068), v);
  float ridge = smoothstep(0.93, 1.0, v);
  vec2 g = vec2(vUv.x * 160.0, v * 7.0);
  vec2 fw = fwidth(g);
  vec2 gl = abs(fract(g - 0.5) - 0.5) / max(fw, vec2(1e-4));
  float wire = (1.0 - min(min(gl.x, gl.y), 1.0)) * 0.24 * v;
  vec3 c = body + vTone * (ridge * 1.15 + wire);
  a3dWriteSsrMaterial(normalize(vNormal), vWorld, 0.9);
  outColor = vec4(haze(c, vWorld), 1.0);
}`;

/** Additive glow: volumetric searchlight beams (smooth Fresnel + axial haze falloff) and drifting motes. */
const GLOW_VERTEX = /* glsl */ `
in vec3 tone;
out vec3 vTone;
out vec2 vUv;
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vTone = tone;
  vUv = uv;
  vec3 p = position;
  p.y += sin(uClock * 0.9 + tone.g * 37.0 + position.x * 0.3) * uWobble;
  p.x += cos(uClock * 0.7 + tone.b * 23.0) * uWobble * 0.6;
  p.z += uScrollZ;
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(p, 1.0);
}`;

const GLOW_FRAGMENT = /* glsl */ `
in vec3 vTone;
in vec2 vUv;
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = abs(dot(normalize(vNormal), V));
  float dust = 0.80 + 0.20 * sin(vUv.y * 22.0 - uClock * 3.8 + vWorld.x * 0.24);
  float beamSoft = pow(max(ndv, 0.0001), 2.1) * smoothstep(0.0, 0.05, vUv.y);
  float laserCore = pow(max(ndv, 0.0001), 8.5) * (0.45 + 0.95 * uFftBands.w) * smoothstep(0.0, 0.04, vUv.y);
  float beamEdge = beamSoft + laserCore * 0.85;
  float beamAlong = pow(max(1.0 - vUv.y, 0.0001), 1.65) * dust;
  float edge = uBeam > 0.5 ? beamEdge : 1.0;
  float along = uBeam > 0.5 ? beamAlong : 1.0;
  float dist = length(vWorld - cameraPosition);
  float fade = uBeam > 0.5 ? 1.0 : (1.0 - smoothstep(28.0, 145.0, dist));
  float laserBeat = uBeam > 0.5 ? (1.05 + 0.95 * uPulse + 0.72 * uFftBands.x + 0.48 * uFftBands.z) : (0.85 + 0.50 * uPulse + 0.28 * uFftBands.y);
  vec3 c = baseColor * vTone * edge * along * fade * laserBeat;
  outColor = vec4(c, 1.0);
}`;

const RING_FRAGMENT = /* glsl */ `
in vec3 vTone;
in vec2 vUv;
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
void main() {
  float r = vUv.y;
  float outerWave = exp(-pow((r - 0.78) / 0.10, 2.0));
  float midWave   = exp(-pow((r - 0.50) / 0.09, 2.0)) * 0.85;
  float innerWave = exp(-pow((r - 0.24) / 0.10, 2.0)) * 0.62;
  float spokes = 0.82 + 0.32 * pow(max(abs(cos(vUv.x * 37.69911 + uClock * 11.0)), 0.0001), 4.0) * (0.5 + uFftBands.w);
  float profile = (outerWave * 1.25 + midWave + innerWave) * smoothstep(0.0, 0.06, r) * (1.0 - smoothstep(0.92, 1.0, r));
  vec3 hotRim = mix(vTone, vec3(1.55, 1.48, 1.35), outerWave * 0.48);
  vec3 c = baseColor * hotRim * profile * spokes * (1.05 + 0.45 * uFftBands.x) + (vWorld + vNormal) * 0.0;
  outColor = vec4(c, 1.0);
}`;

/** Flat runway marking (dashes, crate rims) whose colour and opacity ease down as it nears the camera, so it never strobes. */
const MARKING_FRAGMENT = /* glsl */ `
in vec3 vTone;
in vec2 vUv;
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
void main() {
  float passed = smoothstep(uFade.x, uFade.y, vWorld.z);
  outColor = vec4(baseColor * vTone * mix(1.0, uFade.z, passed) + vec3(vUv, 0.0) * 0.0 + vNormal * 0.0, alpha * mix(1.0, uFade.w, passed));
}`;

const FLIPBOOK_FRAGMENT = /* glsl */ `
in vec3 vTone;
in vec2 vUv;
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
${SRGB_TO_LIN}
void main() {
  float peak = max(vTone.r, max(vTone.g, vTone.b));
  float ageNorm = clamp(1.0 - peak, 0.0, 0.999);
  float fi = clamp(floor(ageNorm * 31.0), 0.0, 31.0);
  float col = mod(fi, 8.0);
  float row = floor(fi / 8.0);
  vec2 cellUv = (vec2(col, row) + clamp(vUv, vec2(0.02), vec2(0.98))) / vec2(8.0, 4.0);
  vec4 tex = texture(sheet, cellUv);
  vec3 tint = vTone / max(peak, 1e-4);
  float env = smoothstep(0.0, 0.07, peak);
  vec3 rgb = srgbToLin(tex.rgb) * tint * tex.a * env * uGain + (vWorld + vNormal) * 0.0;
  outColor = vec4(rgb, 1.0);
}`;

/** The hopper shader (kept in allProgramSpecs for GLSL/WGSL parity & accent trim). */
const HERO_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = normalize(vec3(-0.45, 0.8, 0.4));
  float d = dot(N, L) * 0.5 + 0.5;
  float fw = fwidth(d) * 0.5;
  float key = mix(0.55, 1.0, smoothstep(0.6 - fw, 0.6 + fw, d));
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.5);
  vec3 c = baseColor * key * 0.72 + emissive + vec3(0.88, 0.96, 1.05) * fres * 0.58;
  c += vec3(1.05, 0.26, 0.62) * pow(max(-N.z, 0.0), 3.0) * fres * 0.52;
  a3dWriteSsrMaterial(N, vWorld, 0.22);
  outColor = vec4(c, alpha);
}`;

const color3 = (value: Rgb) => ({ type: "color3" as const, value: [...value] });
const f32 = (value: number) => ({ type: "f32" as const, value });
const vec4 = (value: readonly [number, number, number, number]) => ({ type: "vec4" as const, value: [...value] });

export interface Haze { readonly color: Rgb; readonly density: number }

const hazeUniforms = (h: Haze) => ({ uFogColor: color3(h.color), uFogDensity: f32(h.density) });

export const stageSkySpec = (): CustomSpec => ({
  glsl: { vertex: SKY_VERTEX, fragment: SKY_FRAGMENT },
  wgsl: { vertex: WORLD_VERTEX_WGSL, fragment: SKY_FRAGMENT_WGSL },
  uniforms: {
    uClock: f32(0),
    uPulse: f32(0),
    uSunDir: color3(SUN_DIR),
    gradeLut: { type: "texture2d", value: cyberNeonLut().texture }
  },
  side: "double",
  depthWrite: false,
  castShadow: false
});

export interface LitOptions {
  readonly base: Rgb;
  readonly haze: Haze;
  readonly rim?: Rgb;
  readonly emissive?: Rgb;
  /** 1: multiply the base by the per-vertex tone; 0: tone is an accent colour only. */
  readonly toneBase?: number;
  /** Multiplier adding `vTone * toneEmissive` directly into emissive glow (for multi-color LED obstacle/prop parts). */
  readonly toneEmissive?: number;
  readonly windows?: boolean;
  readonly trim?: boolean;
  readonly topGrid?: boolean;
  readonly meter?: boolean;
  /** Alternating 2 m road tiles (colours A, B) driven by `uTileShift`. */
  readonly tiles?: readonly [Rgb, Rgb];
  /** Plain meshes without the per-vertex `tone` attribute (tone reads as white). */
  readonly toneless?: boolean;
}

const TONELESS_LIT_VERTEX = LIT_VERTEX.replace("in vec3 tone;", "").replace("vTone = tone;", "vTone = vec3(1.0);");

export const stageLitSpec = (o: LitOptions): CustomSpec => ({
  glsl: { vertex: o.toneless ? TONELESS_LIT_VERTEX : LIT_VERTEX, fragment: LIT_FRAGMENT },
  wgsl: { vertex: o.toneless ? TONELESS_LIT_VERTEX_WGSL : LIT_VERTEX_WGSL, fragment: LIT_FRAGMENT_WGSL },
  uniforms: {
    baseColor: color3(o.base),
    emissive: color3(o.emissive ?? [0, 0, 0]),
    alpha: f32(1),
    uRim: color3(o.rim ?? [0.06, 0.42, 0.58]),
    uToneBase: f32(o.toneBase ?? 0),
    uToneEmissive: f32(o.toneEmissive ?? 0),
    uWindows: f32(o.windows ? 1 : 0),
    uTrim: f32(o.trim ? 1 : 0),
    uTopGrid: f32(o.topGrid ? 1 : 0),
    uMeter: f32(o.meter ? 1 : 0),
    uClock: f32(0),
    uPulse: f32(0),
    uFftBands: vec4([0.35, 0.35, 0.35, 0.35]),
    uScrollZ: f32(0),
    uTiles: f32(o.tiles ? 1 : 0),
    uTileA: color3(o.tiles?.[0] ?? [1, 1, 1]),
    uTileB: color3(o.tiles?.[1] ?? [1, 1, 1]),
    uTileShift: f32(0),
    ...hazeUniforms(o.haze)
  },
  side: "double",
  castShadow: false
});

export const deckRunwaySpec = (o: { readonly haze: Haze; readonly tiles: readonly [Rgb, Rgb] }): CustomSpec => ({
  glsl: { vertex: TONELESS_LIT_VERTEX, fragment: DECK_FRAGMENT },
  wgsl: { vertex: TONELESS_LIT_VERTEX_WGSL, fragment: DECK_FRAGMENT_WGSL.replace("c + subGlassEq;", `c + subGlassEq * ${portraitGlow("aura.u_uPortrait")};`) },
  uniforms: {
    uPortrait: f32(0),
    emissive: color3([0, 0, 0]),
    uTileA: color3(o.tiles[0]),
    uTileB: color3(o.tiles[1]),
    uTileShift: f32(0),
    uBeatPhase: f32(0),
    uPulse: f32(0),
    uFftBands: vec4([0.35, 0.35, 0.35, 0.35]),
    uScrollZ: f32(0),
    gradeLut: { type: "texture2d", value: cyberNeonLut().texture },
    ...hazeUniforms(o.haze)
  },
  side: "double",
  castShadow: false
});

export const gapChasmSpec = (haze: Haze): CustomSpec => ({
  glsl: { vertex: TONELESS_LIT_VERTEX, fragment: GAP_FRAGMENT },
  wgsl: { vertex: TONELESS_LIT_VERTEX_WGSL, fragment: GAP_FRAGMENT_WGSL },
  uniforms: {
    uClock: f32(0),
    uPulse: f32(0),
    uFftBands: vec4([0.35, 0.35, 0.35, 0.35]),
    uScrollZ: f32(0),
    ...hazeUniforms(haze)
  },
  side: "double",
  castShadow: false
});

export const floorSpec = (haze: Haze): CustomSpec => ({
  glsl: { vertex: FLOOR_VERTEX, fragment: FLOOR_FRAGMENT },
  wgsl: { vertex: WORLD_VERTEX_WGSL, fragment: FLOOR_FRAGMENT_WGSL },
  uniforms: { uScroll: f32(0), uPulse: f32(0), ...hazeUniforms(haze) },
  side: "double",
  castShadow: false
});

export const ridgeSpec = (haze: Haze): CustomSpec => ({
  glsl: { vertex: LIT_VERTEX, fragment: RIDGE_FRAGMENT },
  wgsl: { vertex: LIT_VERTEX_WGSL, fragment: RIDGE_FRAGMENT_WGSL },
  uniforms: { ...hazeUniforms(haze), uScrollZ: f32(0) },
  side: "double",
  castShadow: false
});

export const glowSpec = (o: { readonly beam: boolean; readonly wobble: number; readonly gain: Rgb }): CustomSpec => ({
  glsl: { vertex: GLOW_VERTEX, fragment: GLOW_FRAGMENT },
  wgsl: { vertex: GLOW_VERTEX_WGSL, fragment: GLOW_FRAGMENT_WGSL },
  uniforms: {
    baseColor: color3(o.gain),
    uBeam: f32(o.beam ? 1 : 0),
    uWobble: f32(o.wobble),
    uClock: f32(0),
    uPulse: f32(0),
    uFftBands: vec4([0.35, 0.35, 0.35, 0.35]),
    uScrollZ: f32(0)
  },
  blending: "additive",
  transparent: true,
  castShadow: false,
  depthWrite: false,
  side: "double"
});

export const ringShockwaveSpec = (gain: Rgb = [1.4, 1.4, 1.4]): CustomSpec => ({
  glsl: { vertex: GLOW_VERTEX, fragment: RING_FRAGMENT },
  wgsl: { vertex: GLOW_VERTEX_WGSL, fragment: RING_FRAGMENT_WGSL },
  uniforms: { baseColor: color3(gain), uWobble: f32(0), uClock: f32(0), uFftBands: vec4([0.45, 0.45, 0.45, 0.45]), uScrollZ: f32(0) },
  blending: "additive",
  transparent: true,
  castShadow: false,
  depthWrite: false,
  side: "double"
});

/** `fade`: world z where the marking starts and ends easing, then the colour and opacity it keeps past that. */
const markingSpec = (alpha: number, fade: readonly [number, number, number, number]): CustomSpec => ({
  glsl: { vertex: GLOW_VERTEX, fragment: MARKING_FRAGMENT },
  wgsl: { vertex: GLOW_VERTEX_WGSL, fragment: MARKING_FRAGMENT_WGSL },
  uniforms: { baseColor: color3([1, 1, 1]), alpha: f32(alpha), uFade: vec4(fade), uWobble: f32(0), uClock: f32(0), uScrollZ: f32(0) },
  transparent: true,
  castShadow: false,
  depthWrite: false,
  side: "double"
});

/** Lane dashes pass 4 to 6 times a second: they hand over to the deck's steady lane line across the deck's near zone. */
export const laneDashSpec = (): CustomSpec => markingSpec(0.94, [-36, -12, 1, 0]);

/** Crate top rims: full neon up to the judgement line, dim once passed. */
export const jumpRimSpec = (): CustomSpec => markingSpec(0.94, [0.2, 1.6, 0.18, 1]);

export const flipbookBurstSpec = (atlas: FlipbookAtlasSpec, gain = 1.6): CustomSpec => ({
  glsl: { vertex: GLOW_VERTEX, fragment: FLIPBOOK_FRAGMENT },
  wgsl: { vertex: GLOW_VERTEX_WGSL, fragment: FLIPBOOK_FRAGMENT_WGSL },
  uniforms: {
    sheet: { type: "texture2d", value: atlas.texture },
    uGain: f32(gain),
    uWobble: f32(0),
    uClock: f32(0),
    uScrollZ: f32(0)
  },
  blending: "additive",
  transparent: true,
  castShadow: false,
  depthWrite: false,
  side: "double"
});

export const heroSpec = (base: Rgb): CustomSpec => ({
  glsl: { vertex: TONELESS_LIT_VERTEX, fragment: HERO_FRAGMENT },
  wgsl: { vertex: TONELESS_LIT_VERTEX_WGSL, fragment: HERO_FRAGMENT_WGSL },
  uniforms: { baseColor: color3(base), emissive: color3([0, 0, 0]), alpha: f32(1), uScrollZ: f32(0) },
  side: "double"
});
