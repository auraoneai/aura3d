/**
 * WGSL twins of Polarity Orbs' game-local `material.custom` programs (`scenery.ts`), paired 1:1 with GLSL 300 es so
 * `backend: "auto"` renders identically on WebGPU and WebGL2.
 */
import { hexToLinear } from "../../../examples/shared/runner-kit/look-utils";
import { WGSL_CLIP, WGSL_POW, wgslStage } from "../../../examples/shared/runner-kit/shaders-wgsl";
import { WGSL_A3D_SHADOW } from "../../../examples/shared/wgsl-author-lights";
import { LOOK } from "./look";

/** `hexVec`: linear-RGB constant for an sRGB hex, matching the GLSL constants. */
const hexVec = (hex: string): string => {
  const [r, g, b] = hexToLinear(hex);
  return `vec3<f32>(${r.toFixed(5)}, ${g.toFixed(5)}, ${b.toFixed(5)})`;
};

/** `gradient(stops, name)`. */
const gradient = (stops: readonly { t: number; hex: string }[], name: string): string => {
  const s = [...stops].sort((a, b) => a.t - b.t);
  const out = [`var ${name} = ${hexVec(s[0]!.hex)};`];
  for (let i = 1; i < s.length; i++) {
    out.push(`${name} = mix(${name}, ${hexVec(s[i]!.hex)}, smoothstep(${s[i - 1]!.t.toFixed(4)}, ${s[i]!.t.toFixed(4)}, t));`);
  }
  return out.join("\n  ");
};

const SUN_DIR = "normalize(vec3<f32>(-0.42, 0.075, -1.0))";
const MOON_DIR = "normalize(vec3<f32>(0.52, 0.17, -1.0))";

/** `SKY_FN` (needs WGSL_POW). */
const SKY_FN = /* wgsl */ `
fn side(d: vec3<f32>) -> f32 { return clamp(0.5 + d.x * 1.1 + (aura.u_uMix - 0.5) * 0.9, 0.0, 1.0); }
fn skyColor(d: vec3<f32>) -> vec3<f32> {
  let t = clamp(0.5 - d.y * 0.5, 0.0, 1.0);
  ${gradient(LOOK.skyWarm, "warm")}
  ${gradient(LOOK.skyCool, "cool")}
  var c = mix(warm, cool, side(d));
  let S = ${SUN_DIR};
  let M = ${MOON_DIR};
  let sd = max(dot(d, S), 0.0);
  let md = max(dot(d, M), 0.0);
  c = c + ${hexVec("#ff7854")} * (a3dPow(sd, 6.0) * 0.52 + a3dPow(sd, 42.0) * 0.62) * (1.0 - 0.45 * aura.u_uMix);
  c = c + ${hexVec("#4ec4ff")} * (a3dPow(md, 8.0) * 0.42 + a3dPow(md, 64.0) * 0.54) * (0.55 + 0.45 * aura.u_uMix);
  let h = exp(-abs(d.y - 0.01) * 24.0);
  c = c + mix(${hexVec("#ff9882")}, ${hexVec("#9ee6ff")}, side(d)) * h * 0.2;
  return c;
}
`;

/** `FOG_FN` (needs SKY_FN): crisp deep-indigo distant horizon fog (`near = 155, far = max(uFogEnd, 360)`) with zero milky haze. */
const FOG_FN = /* wgsl */ `
fn fogAt(world: vec3<f32>) -> vec4<f32> {
  let toP = world - aura.u_cameraPosition;
  let dist = length(toP);
  let dir = toP / max(dist, 1e-3);
  let fogFar = max(aura.u_uFogEnd, 360.0);
  let span = max(dist - 155.0, 0.0);
  var f = 1.0 - exp(-a3dPow(span * aura.u_uFogDensity, 1.35));
  f = max(f, smoothstep(155.0, fogFar, dist));
  let low = smoothstep(-10.0, -28.0, world.y) * smoothstep(155.0, 290.0, dist);
  f = clamp(f + low * 0.16, 0.0, 1.0);
  let fogDir = normalize(vec3<f32>(dir.x, max(dir.y, 0.22), dir.z));
  let fogTint = mix(skyColor(fogDir) * 0.34, ${hexVec("#080c20")}, 0.78);
  return vec4<f32>(fogTint, f);
}
`;

/** `WRAP_FN`. */
const WRAP_FN = /* wgsl */ `
fn wrapped(p: vec3<f32>, anchor: f32) -> vec3<f32> {
  let x = anchor + aura.u_uScroll - aura.u_uFront;
  let w = x - aura.u_uTile * floor(x / aura.u_uTile) + aura.u_uFront;
  return p + vec3<f32>(0.0, 0.0, w - anchor);
}
`;

const WORLD_VARYING = /* wgsl */ `
struct WorldVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
};`;

/** `SKY_VERTEX` and `CLOUD_VERTEX`. */
export const WORLD_VERTEX_WGSL = wgslStage([WGSL_CLIP, WORLD_VARYING], /* wgsl */ `
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> WorldVarying {
  var out: WorldVarying;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const SKY_FRAGMENT_WGSL = wgslStage([WGSL_POW, SKY_FN], /* wgsl */ `
fn hash3(p0: vec3<f32>) -> f32 { var p = fract(p0 * 0.3183099 + vec3<f32>(0.1)); p = p * 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
fn hash1(n: f32) -> f32 { return fract(sin(n) * 43758.5453); }
fn noise1(x: f32) -> f32 { let i = floor(x); var f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash1(i), hash1(i + 1.0), f); }
@fragment fn fs_main(@location(0) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let d = normalize(vWorld - aura.u_cameraPosition);
  var c = skyColor(d);
  let p = d * 220.0;
  let cell = floor(p);
  let h = hash3(cell);
  let star = step(0.9962, h) * smoothstep(0.42, 0.0, length(fract(p) - vec3<f32>(0.5))) * smoothstep(0.08, 0.48, d.y);
  c = c + vec3<f32>(star) * (0.65 + 0.65 * hash3(cell + vec3<f32>(7.0)));
  let a = atan2(d.x, -d.z);
  let wave = 0.25 + 0.055 * sin(a * 4.0 + aura.u_uDrift * 0.16) + 0.032 * sin(a * 11.0 - aura.u_uDrift * 0.11);
  let band = smoothstep(wave - 0.13, wave, d.y) * smoothstep(wave + 0.24, wave + 0.02, d.y);
  let rays = 0.55 + 0.45 * noise1(a * 38.0 + aura.u_uDrift * 0.22);
  let auroraCol = mix(${hexVec("#ff4d7e")}, ${hexVec("#38d8ff")}, smoothstep(-0.48, 0.48, d.x));
  c = c + auroraCol * band * rays * 0.3;
  let sd = dot(d, ${SUN_DIR});
  let md = dot(d, ${MOON_DIR});
  c = c + ${hexVec("#ffd890")} * smoothstep(0.9993, 0.9996, sd) * 2.4 + ${hexVec("#ff8858")} * a3dPow(max(sd, 0.0), 900.0) * 0.8;
  let moon = smoothstep(0.99965, 0.9998, md) * (1.0 - 0.85 * smoothstep(0.99972, 0.99986, dot(d, normalize(${MOON_DIR} + vec3<f32>(0.006, 0.004, 0.0)))));
  c = c + ${hexVec("#ddf0ff")} * moon * 1.9 + ${hexVec("#54bfff")} * a3dPow(max(md, 0.0), 1200.0) * 0.65;
  let bank = 0.032 + 0.028 * noise1(a * 9.0) + 0.016 * noise1(a * 27.0);
  let below = smoothstep(bank + 0.006, bank - 0.006, d.y) * smoothstep(-0.2, 0.0, d.y);
  let bankCol = mix(${hexVec("#6d2446")}, ${hexVec("#1b3f74")}, side(d)) * (0.66 + 0.42 * smoothstep(bank - 0.04, bank, d.y));
  c = mix(c, bankCol, below * 0.78);
  return vec4<f32>(c, 1.0);
}`);

const SCENERY_VARYING = /* wgsl */ `
struct SceneryVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vTone: vec3<f32>,
  @location(2) vGlow: f32,
  @location(3) vFog: vec4<f32>,
};`;

export const SCENERY_VERTEX_WGSL = wgslStage([WGSL_CLIP, WGSL_POW, SKY_FN, FOG_FN, WRAP_FN, SCENERY_VARYING], /* wgsl */ `
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>, @location(3) tone: vec3<f32>) -> SceneryVarying {
  var out: SceneryVarying;
  out.vTone = tone;
  out.vGlow = a_uv.x;
  let p = wrapped(a_position, a_uv.y);
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(p, 1.0)).xyz;
  out.vFog = fogAt(out.vWorld);
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(p, 1.0));
  return out;
}`);

export const SCENERY_FRAGMENT_WGSL = wgslStage([WGSL_POW, "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vTone: vec3<f32>, @location(2) vGlow: f32, @location(3) vFog: vec4<f32>) -> @location(0) vec4<f32> {
  var N = normalize(cross(dpdx(vWorld), dpdy(vWorld)));
  let V = normalize(aura.u_cameraPosition - vWorld);
  if (dot(N, V) < 0.0) { N = -N; }
  let L = normalize(vec3<f32>(-0.42, 0.72, 0.55));
  let H = normalize(L + V);
  let d = dot(N, L);
  let key = mix(0.32, 1.0, smoothstep(-0.14, 0.3, d));
  let hemi = mix(${hexVec("#352854")}, ${hexVec("#d2defc")}, 0.5 * N.y + 0.5) * 0.56;
  let keyCol = mix(${hexVec("#ffd2b4")}, ${hexVec("#d6ecff")}, aura.u_uMix) * 0.88;
  let lit = hemi + keyCol * key;
  let fres = a3dPow(1.0 - max(dot(N, V), 0.0), 2.8);
  let spec = a3dPow(max(dot(N, H), 0.0), 42.0) * 0.34 * (1.0 - vGlow);
  let rimCol = mix(${hexVec("#ff6474")}, ${hexVec("#4ec8ff")}, smoothstep(-14.0, 14.0, vWorld.x));
  var col = vTone * lit + rimCol * fres * 0.56 * (1.0 - vGlow) + vec3<f32>(spec);
  col = mix(col, vTone * (1.75 + 0.95 * fres), vGlow);
  a3dWriteSsrMaterial(N, vWorld, mix(0.42, 0.22, vGlow));
  return vec4<f32>(mix(col, vFog.rgb, vFog.a), 1.0);
}`);

const GLOW_VARYING = /* wgsl */ `
struct GlowVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vTone: vec3<f32>,
  @location(2) vGlow: f32,
};`;

export const GLOW_VERTEX_WGSL = wgslStage([WGSL_CLIP, WRAP_FN, GLOW_VARYING], /* wgsl */ `
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>, @location(3) tone: vec3<f32>) -> GlowVarying {
  var out: GlowVarying;
  out.vTone = tone;
  out.vGlow = a_uv.x;
  let p = wrapped(a_position, a_uv.y);
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(p, 1.0)).xyz;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(p, 1.0));
  return out;
}`);

export const GLOW_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vTone: vec3<f32>, @location(2) vGlow: f32) -> @location(0) vec4<f32> {
  let dist = length(vWorld - aura.u_cameraPosition);
  let fade = 1.0 - smoothstep(60.0, 195.0, dist);
  return vec4<f32>(vTone * vGlow * fade * aura.u_uGlow, 1.0);
}`);

export const CLOUD_FRAGMENT_WGSL = wgslStage([WGSL_POW, SKY_FN, "#include <a3d_ssr>"], /* wgsl */ `
fn h2(p0: vec2<f32>) -> f32 { var p = fract(p0 * vec2<f32>(123.34, 456.21)); p = p + dot(p, p + vec2<f32>(45.32)); return fract(p.x * p.y); }
fn n2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2<f32>(1.0, 0.0)), f.x), mix(h2(i + vec2<f32>(0.0, 1.0)), h2(i + vec2<f32>(1.0, 1.0)), f.x), f.y);
}
fn fbm(p0: vec2<f32>) -> f32 {
  var s = 0.0;
  var a = 0.5;
  var p = p0;
  for (var i = 0; i < 4; i = i + 1) { s = s + a * n2(p); p = p * 2.03 + vec2<f32>(17.1, 3.7); a = a * 0.5; }
  return s;
}
@fragment fn fs_main(@location(0) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  let q = vec2<f32>(vWorld.x, vWorld.z - aura.u_uScroll) * 0.022;
  let n = fbm(q + vec2<f32>(aura.u_uDrift * 0.01, 0.0));
  let n2v = n2(q * 2.7 + vec2<f32>(5.0)) * 0.6 + n2(q * 5.9 + vec2<f32>(9.0)) * 0.4;
  let cloud = smoothstep(0.36, 0.72, n * 0.8 + n2v * 0.3);
  let toP = vWorld - aura.u_cameraPosition;
  let dist = length(toP);
  let dir = toP / max(dist, 1e-3);
  let deep = mix(${hexVec("#090a1c")}, ${hexVec("#060c20")}, side(dir));
  let top = mix(${hexVec("#642644")}, ${hexVec("#1e4d7e")}, side(dir));
  let ridge = smoothstep(0.55, 0.95, n2v);
  var c = mix(deep, top * (0.64 + 0.36 * ridge), cloud);
  let sunGlint = a3dPow(max(dot(normalize(vec3<f32>(dir.x, 0.0, dir.z)), normalize(vec3<f32>(-0.42, 0.0, -1.0))), 0.0), 12.0);
  let moonGlint = a3dPow(max(dot(normalize(vec3<f32>(dir.x, 0.0, dir.z)), normalize(vec3<f32>(0.52, 0.0, -1.0))), 0.0), 14.0);
  c = c + (${hexVec("#ff8858")} * sunGlint * (1.0 - 0.4 * aura.u_uMix) + ${hexVec("#5ec4ff")} * moonGlint * (0.6 + 0.4 * aura.u_uMix)) * cloud * 0.34;
  let f = smoothstep(155.0, 380.0, dist);
  let fogDir = normalize(vec3<f32>(dir.x, 0.18, dir.z));
  let fogTint = mix(skyColor(fogDir) * 0.36, ${hexVec("#080c20")}, 0.76);
  a3dWriteSsrMaterial(vec3<f32>(0.0, 1.0, 0.0), vWorld, 0.94);
  return vec4<f32>(mix(c, fogTint, f), 1.0);
}`);

const DECK_VARYING = /* wgsl */ `
struct DeckVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vTone: vec3<f32>,
  @location(3) vLocal: vec3<f32>,
  @location(4) vFog: vec4<f32>,
  @location(5) vRefl: vec3<f32>,
};`;

export const DECK_VERTEX_WGSL = wgslStage([WGSL_CLIP, WGSL_POW, SKY_FN, FOG_FN, DECK_VARYING], /* wgsl */ `
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(3) tone: vec3<f32>) -> DeckVarying {
  var out: DeckVarying;
  out.vTone = tone;
  out.vLocal = a_position;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.vFog = fogAt(out.vWorld);
  let V = normalize(aura.u_cameraPosition - out.vWorld);
  let R = reflect(-V, vec3<f32>(0.0, 1.0, 0.0));
  out.vRefl = skyColor(normalize(vec3<f32>(R.x, max(R.y, 0.02), R.z)));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const DECK_FRAGMENT_WGSL = wgslStage([WGSL_POW, WGSL_A3D_SHADOW, "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vTone: vec3<f32>,
  @location(3) vLocal: vec3<f32>,
  @location(4) vFog: vec4<f32>,
  @location(5) vRefl: vec3<f32>
) -> @location(0) vec4<f32> {
  var N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  if (dot(N, V) < 0.0) { N = -N; }
  let up = step(0.5, N.y);
  let away = length(aura.u_cameraPosition - vWorld);
  let calm = mix(0.3, 1.0, smoothstep(12.0, 34.0, away));
  let across = smoothstep(16.0, 36.0, away);
  let chevron = smoothstep(0.3, 0.7, abs(fract(vLocal.z * 0.0625 + abs(vWorld.x) * 0.09) - 0.5) * 2.0);
  let slateFloor = ${hexVec("#0d1020")};
  var base = mix(slateFloor, vTone, 0.72) * mix(0.68, 1.0, up) * mix(0.72, 1.3, chevron);
  let zc = vLocal.z * 0.25 + 0.25;
  let seamZ = abs(fract(zc) - 0.5) * 2.0;
  let fwz = fwidth(zc) * 2.0 + 1e-4;
  let acrossLine = smoothstep(0.965 - fwz, 0.965 + fwz, seamZ);
  let xl = abs(abs(vWorld.x) - 1.15);
  let fwx = fwidth(vWorld.x) + 1e-4;
  let laneLine = 1.0 - smoothstep(0.022, 0.022 + fwx * 1.5, xl);
  let seam = max(acrossLine * calm, laneLine * 0.85) * up;
  base = base * (1.0 - 0.34 * seam);
  let slateH = 0.03 * calm * up * (1.0 - smoothstep(0.86, 1.0, seamZ)) * smoothstep(0.0, 0.1, xl) * (1.0 - smoothstep(0.15, 0.5, fwz));
  let bdx = dpdx(vWorld);
  let bdy = dpdy(vWorld);
  let br1 = cross(bdy, N);
  let br2 = cross(N, bdx);
  let bdet = dot(bdx, br1);
  N = normalize(abs(bdet) * N - sign(bdet) * (dpdx(slateH) * br1 + dpdy(slateH) * br2) + N * 1e-7);
  let sun = a3dSunShadowAuto(vWorld, N);

  /* 6.4.2 Iridescent bismuth-crystal hopper terraces + bioluminescent pulsing energy veins & magnetic dipole isolines */
  let ndotv = clamp(dot(N, V), 0.0, 1.0);
  let fres = 0.04 + 0.96 * a3dPow(1.0 - ndotv, 4.2);
  let bisCell = abs(fract(vec2<f32>(vWorld.x * 0.72, vLocal.z * 0.36)) - vec2<f32>(0.5)) * 2.0;
  let bisStep = max(bisCell.x, bisCell.y * across) * 5.0;
  let bisTerrace = floor(bisStep) / 5.0;
  let bisEdge = 1.0 - smoothstep(0.06, 0.16, abs(fract(bisStep) - 0.5));
  let bismuthIrid = vec3<f32>(0.5) + vec3<f32>(0.5) * cos(6.28318 * (vec3<f32>(bisTerrace * 0.78 + (1.0 - ndotv) * 1.45) + vec3<f32>(0.0, 0.33, 0.67)));
  let bismuthSheen = bismuthIrid * (0.07 + 0.24 * fres + 0.14 * bisEdge) * up * (1.0 - seam * 0.65);

  let dipolePhase = vWorld.x * 2.15 + sin(vLocal.z * 0.2 - aura.u_uDrift * 1.3) * 0.85;
  let field = dipolePhase + cos(vLocal.z * 0.12 + vWorld.x * 0.9 - aura.u_uDrift * 0.9) * 0.65;
  let isoCell = abs(fract(field * 1.35) - 0.5) * 2.0;
  let isoFw = fwidth(field * 1.35) * 1.8 + 1e-4;
  let isoLine = (1.0 - smoothstep(0.06, 0.06 + isoFw, isoCell)) * up * 0.7;
  let isRight = step(0.0, vWorld.x);
  let dominance = mix(1.0 - aura.u_uMix, aura.u_uMix, isRight);
  let poleGlow = mix(${hexVec("#ff5468")}, ${hexVec("#38bdf8")}, isRight);
  let conduitGlow = poleGlow * (isoLine * (0.14 + 0.34 * dominance) + laneLine * up * (0.12 + 0.24 * dominance));

  let veinWarp = sin(vLocal.z * 0.2 - aura.u_uDrift * 1.1) * 0.42 + cos(vLocal.z * 0.3 + vWorld.x * 1.7 - aura.u_uDrift * 0.7) * 0.18;
  let veinMain = 1.0 - smoothstep(0.015, 0.11, abs(fract((vWorld.x * 0.88 + veinWarp) * 1.15) - 0.5));
  let veinFork = 1.0 - smoothstep(0.012, 0.085, abs(fract((vWorld.x * 1.45 - veinWarp * 1.3 + vLocal.z * 0.03) * 1.1) - 0.5));
  let veinPulse = 0.48 + 0.3 * sin(vLocal.z * 0.2 + aura.u_uDrift * 1.5 - abs(vWorld.x) * 1.6);
  let bioHue = mix(vec3<f32>(1.0, 0.34, 0.42), vec3<f32>(0.14, 0.94, 1.0), isRight);
  let bioVeins = bioHue * (veinMain * 0.36 + veinFork * 0.22) * veinPulse * (0.45 + 0.75 * dominance) * up * 0.7;

  let L = normalize(vec3<f32>(-0.35, 0.82, 0.45));
  let H = normalize(L + V);
  let lit = 0.62 + 0.44 * max(dot(N, L), 0.0) * mix(0.3, 1.0, sun);
  let spec = a3dPow(max(dot(N, H), 0.0), 84.0) * 0.72 * up * sun;
  var col = base * lit + bismuthSheen + conduitGlow + bioVeins + vRefl * (0.09 + 0.54 * fres) * up + vec3<f32>(0.94, 0.97, 1.0) * spec;
  a3dWriteSsrMaterial(N, vWorld, mix(0.52, mix(0.16, 0.48, seam), up));
  return vec4<f32>(mix(col, vFog.rgb, vFog.a), 1.0);
}`);

/* ------------------------------------------------------------------ Plasma-Core Dielectric Glass Orbs (WGSL) */

const ORB_VARYING = /* wgsl */ `
struct OrbVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vTone: vec3<f32>,
};`;

export const plasmaOrbVertexWgsl = (withTone: boolean): string =>
  wgslStage([WGSL_CLIP, ORB_VARYING], /* wgsl */ `
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>${withTone ? ",\n  @location(3) tone: vec3<f32>" : ""}
) -> OrbVarying {
  var out: OrbVarying;
  out.vLocal = a_position;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.vTone = ${withTone ? "tone" : "vec3<f32>(1.0, 1.0, 1.0)"};
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const PLASMA_ORB_FRAGMENT_WGSL = wgslStage([WGSL_POW, "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vTone: vec3<f32>
) -> @location(0) vec4<f32> {
  var N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  if (dot(N, V) < 0.0) { N = -N; }
  let ndotv = clamp(dot(N, V), 0.0, 1.0);

  /* Crisp split-hemisphere gyroscope axis: never mixes red+blue into muddy lavender */
  let axisDot = N.y * cos(aura.u_uFlipAngle) + N.x * sin(aura.u_uFlipAngle);
  let splitMask = smoothstep(-0.04, 0.04, axisDot);
  let northCol = vTone * aura.u_baseColor;
  let southCol = mix(northCol, aura.u_poleSouthColor, aura.u_uSplitPole);
  let poleCol = mix(southCol, northCol, splitMask);

  /* 6.4.2 Dispersive glowing crystal/gemstone internal refraction + swirling dipole plasma core */
  let t = aura.u_time;
  let dirL = normalize(vLocal + vec3<f32>(1e-5, 1e-5, 1e-5));
  let facetSeed = normalize(floor(dirL * 4.5 + vec3<f32>(0.5)) / 4.5);
  let facetN = normalize(mix(N, normalize(N + (facetSeed - dirL) * 0.55), 0.42));
  let refR = refract(-V, facetN, 0.62);
  let refG = refract(-V, facetN, 0.67);
  let refB = refract(-V, facetN, 0.73);
  let cR = 0.5 + 0.5 * sin(dot(refR, vec3<f32>(9.4, 7.2, 8.6)) + t * 3.6);
  let cG = 0.5 + 0.5 * sin(dot(refG, vec3<f32>(9.8, 7.6, 8.2)) + t * 3.9 + 0.7);
  let cB = 0.5 + 0.5 * sin(dot(refB, vec3<f32>(10.3, 6.9, 9.1)) + t * 4.2 + 1.4);
  let prismRaw = vec3<f32>(a3dPow(cR, 2.2), a3dPow(cG, 2.2), a3dPow(cB, 2.2));

  let swirlA = sin(vLocal.x * 9.5 + vLocal.z * 7.5 + t * 3.8) * cos(vLocal.y * 8.5 - t * 2.9);
  let swirlB = sin((vLocal.x - vLocal.z) * 13.5 - t * 5.1);
  let plasma = clamp(0.5 + 0.34 * swirlA + 0.24 * swirlB, 0.0, 1.0);
  let coreDepth = a3dPow(ndotv, 1.35);
  let deepGlass = poleCol * 0.28;
  let hotCore = mix(poleCol * 1.36, vec3<f32>(1.0, 0.96, 0.90), plasma * coreDepth * 0.22);
  var col = mix(deepGlass, hotCore, 0.36 + 0.64 * coreDepth * (0.48 + 0.52 * plasma));

  let isWarm = step(poleCol.b, poleCol.r);
  let warmGem = vec3<f32>(1.15, 0.42, 0.20) * prismRaw.r + vec3<f32>(1.0, 0.86, 0.32) * prismRaw.g * 0.62 + vec3<f32>(1.0, 0.24, 0.44) * prismRaw.b * 0.48;
  let coolGem = vec3<f32>(0.20, 0.88, 1.15) * prismRaw.b + vec3<f32>(0.54, 1.0, 0.96) * prismRaw.g * 0.65 + vec3<f32>(0.30, 0.58, 1.15) * prismRaw.r * 0.45;
  col = col + mix(coolGem, warmGem, isWarm) * (0.28 + 0.44 * (1.0 - ndotv * 0.45));

  /* Precision brushed-titanium equatorial groove highlight on split-pole hero orb */
  let eqBand = (1.0 - smoothstep(0.024, 0.068, abs(axisDot))) * aura.u_uSplitPole;
  col = mix(col, vec3<f32>(0.84, 0.90, 0.98), eqBand * 0.72);

  /* Dual crystal-facet diamond glints + studio softbox clearcoat & polarity-locked iridescence */
  let L1 = normalize(vec3<f32>(-0.35, 0.84, 0.44));
  let H1 = normalize(L1 + V);
  let L2 = normalize(vec3<f32>(0.52, 0.48, 0.68));
  let H2 = normalize(L2 + V);
  let specSharp = a3dPow(max(dot(N, H1), 0.0), 148.0) * 1.15;
  let specFacet = a3dPow(max(dot(facetN, H1), 0.0), 210.0) * 1.45;
  let specCoat = a3dPow(max(dot(N, H1), 0.0), 28.0) * 0.18;
  let specFill = a3dPow(max(dot(facetN, H2), 0.0), 96.0) * 0.44;
  let fres = 0.04 + 0.96 * a3dPow(1.0 - ndotv, 3.4);

  let iridTint = mix(${hexVec("#66f2ff")}, ${hexVec("#ffbe48")}, isWarm);
  col = col + mix(poleCol, iridTint, 0.56 * aura.u_uIridescence) * (fres * 0.62);
  col = col + vec3<f32>(1.0, 0.98, 0.95) * (specSharp + specFacet + specCoat) + iridTint * specFill;

  /* Chroma-preserving max-channel shoulder so crimson & cyan never bleach to white */
  let peak = max(col.r, max(col.g, col.b));
  let k = 0.88;
  let over = max(peak - k, 0.0);
  let targetPeak = min(peak, k) + (1.0 - k) * (1.0 - exp(-over / (1.0 - k)));
  let rolled = col * (targetPeak / max(peak, 1e-4));
  let eqMetal = eqBand * 0.85;
  a3dWriteSsrMaterialPbr(N, vWorld, mix(0.09, 0.24, eqBand), eqMetal, mix(vec3<f32>(0.04), vec3<f32>(0.84, 0.90, 0.98), eqMetal));
  return vec4<f32>(rolled, 1.0);
}`);

/* ------------------------------------------------------------------ Feathered Flux Rings & Curved Dipole Arcs (WGSL) */

const UV_WORLD_VARYING = /* wgsl */ `
struct UvWorldVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};`;

export const UV_WORLD_VERTEX_WGSL = wgslStage([WGSL_CLIP, UV_WORLD_VARYING], /* wgsl */ `
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> UvWorldVarying {
  var out: UvWorldVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const FLUX_RING_FRAGMENT_WGSL = wgslStage([WGSL_POW], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let r = clamp(vUv.y, 0.0, 1.0);
  let feather = smoothstep(0.0, 0.24, r) * (1.0 - smoothstep(0.68, 1.0, r));
  let waves = 0.52 + 0.48 * cos((r * aura.u_uRingCount - aura.u_time * 0.8) * 6.2831853);
  let ticks = smoothstep(0.76, 0.97, cos((vUv.x * 8.0 + aura.u_uSpin) * 6.2831853));
  let crest = smoothstep(0.42, 0.78, r) * (1.0 - smoothstep(0.78, 0.98, r));
  let fres = a3dPow(1.0 - abs(dot(N, V)), 1.8);
  let energy = clamp(feather * (0.45 + 0.55 * waves) + crest * 0.55 + feather * ticks * 0.35, 0.0, 1.4);
  let col = mix(aura.u_baseColor, aura.u_edgeColor, clamp(r * 0.75 + crest * 0.5, 0.0, 1.0)) * (1.25 + fres * 0.85);
  let alpha = clamp(aura.u_uAlpha * energy, 0.0, 0.96);
  return vec4<f32>(col, alpha);
}`);

export const FLUX_ARC_FRAGMENT_WGSL = wgslStage([WGSL_POW], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let x = clamp(vUv.x, 0.0, 1.0);
  let y = vUv.y * 2.0 - 1.0;
  let ends = sin(x * 3.14159265);
  let t = aura.u_time;
  let jitter = (sin(x * 23.0 - t * 8.0) * 0.22 + sin(x * 59.0 + t * 11.0) * 0.11 + sin(x * 113.0 - t * 13.0) * 0.05) * ends;
  let mainDist = abs(y - jitter);
  let coreBolt = exp(-mainDist * 16.0);
  let outerGlow = exp(-mainDist * 4.4);
  let forkSide = select(-1.0, 1.0, sin(floor(t * 2.0) * 7.13) >= 0.0);
  let forkT = clamp((x - 0.24) / 0.58, 0.0, 1.0);
  let forkMask = smoothstep(0.22, 0.30, x) * (1.0 - smoothstep(0.76, 0.90, x));
  let forkPath = jitter + forkSide * (0.48 * forkT + sin(x * 67.0 + t * 11.0) * 0.09);
  let forkBolt = exp(-abs(y - forkPath) * 20.0) * forkMask * 0.85;
  let fork2T = clamp((x - 0.46) / 0.44, 0.0, 1.0);
  let fork2Mask = smoothstep(0.46, 0.54, x) * (1.0 - smoothstep(0.84, 0.96, x));
  let fork2Path = jitter - forkSide * (0.42 * fork2T + sin(x * 83.0 - t * 12.0) * 0.07);
  let fork2Bolt = exp(-abs(y - fork2Path) * 22.0) * fork2Mask * 0.72;
  let crackle = 0.72 + 0.28 * sin(t * 9.0 + x * 31.0);
  let energy = clamp((coreBolt * 1.45 + forkBolt + fork2Bolt + outerGlow * 0.52) * crackle, 0.0, 2.0);
  let hotCore = clamp(coreBolt + forkBolt * 0.75 + fork2Bolt * 0.65, 0.0, 1.0);
  let col = mix(aura.u_coreColor, aura.u_edgeColor, clamp(hotCore * 0.78 + 0.22, 0.0, 1.0)) * (1.25 + hotCore * 1.15)
    + vec3<f32>(0.95, 0.98, 1.0) * a3dPow(hotCore, 2.6) * 0.95;
  let alpha = clamp(aura.u_uAlpha * energy * ends, 0.0, 0.98);
  return vec4<f32>(col, alpha);
}`);

/* ------------------------------------------------------------------ 6.4.2 Crisp Reactive Hex Force-Field Shield (WGSL) */

const HEX_SHIELD_VARYING = /* wgsl */ `
struct HexShieldVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
};`;

export const HEX_SHIELD_VERTEX_WGSL = wgslStage([WGSL_CLIP, HEX_SHIELD_VARYING], /* wgsl */ `
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>
) -> HexShieldVarying {
  var out: HexShieldVarying;
  out.vLocal = a_position;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const HEX_SHIELD_FRAGMENT_WGSL = wgslStage([WGSL_POW], /* wgsl */ `
fn hexCellDist(uv: vec2<f32>) -> vec2<f32> {
  let r = vec2<f32>(1.0, 1.7320508);
  let h = r * 0.5;
  let a = uv - r * floor(uv / r) - h;
  let b = (uv - h) - r * floor((uv - h) / r) - h;
  let gv = select(b, a, dot(a, a) < dot(b, b));
  let q = abs(gv);
  let edgeDist = 0.5 - max(dot(q, normalize(r)), q.x);
  let idHash = fract(sin(dot(floor(uv - gv), vec2<f32>(127.1, 311.7))) * 43758.5453);
  return vec2<f32>(edgeDist, idHash);
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let ndotv = abs(dot(N, V));
  let fres = a3dPow(1.0 - ndotv, 2.35);
  let d = normalize(vLocal + vec3<f32>(1e-5, 1e-5, 1e-5));
  let phi = atan2(d.z, d.x);
  let theta = asin(clamp(d.y, -1.0, 1.0));
  let hexUv = vec2<f32>(phi * 2.86, theta * 4.55);
  let hx = hexCellDist(hexUv);
  let hexLine = 1.0 - smoothstep(0.035, 0.095, hx.x);
  let hexGlow = 1.0 - smoothstep(0.0, 0.24, hx.x);
  let sweep = 0.5 + 0.5 * sin(d.y * 8.0 - aura.u_time * 5.2 + hx.y * 6.28318);
  let impactWave = aura.u_uImpactPulse * (0.45 + 0.55 * sin(d.y * 14.0 - aura.u_time * 7.0));
  let cellFlash = smoothstep(0.68, 0.98, sweep) * (0.35 + 0.65 * aura.u_uImpactPulse);
  let energy = hexLine * (0.85 + 0.65 * sweep + impactWave) + fres * (0.95 + 0.55 * aura.u_uImpactPulse) + hexGlow * cellFlash * 0.45;
  let col = mix(aura.u_coreColor, aura.u_edgeColor, clamp(fres * 0.72 + hexLine * 0.48 + impactWave * 0.35, 0.0, 1.0)) * (1.2 + energy * 0.65);
  let alpha = clamp(aura.u_uOpacity * (0.16 + energy * 0.88), 0.0, 0.94);
  return vec4<f32>(col, alpha);
}`);

/* ------------------------------------------------------------------ Plasma Flipbook Burst + Cyber-Neon LUT (WGSL) */

const BURST_VARYING = /* wgsl */ `
struct BurstVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vTone: vec3<f32>,
};`;

export const PLASMA_BURST_VERTEX_WGSL = wgslStage([WGSL_CLIP, BURST_VARYING], /* wgsl */ `
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) tone: vec3<f32>
) -> BurstVarying {
  var out: BurstVarying;
  out.vUv = a_uv;
  out.vTone = tone;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const PLASMA_BURST_FRAGMENT_WGSL = wgslStage([], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vUv: vec2<f32>,
  @location(1) vTone: vec3<f32>
) -> @location(0) vec4<f32> {
  let texel = textureSample(u_plasmaMapTexture, u_plasmaMapSampler, vUv);
  let raw = clamp(texel.rgb * vTone * 1.2, vec3<f32>(0.0), vec3<f32>(1.0));
  let bSlice = floor(raw.b * 15.0);
  let lutUv = vec2<f32>((bSlice * 16.0 + raw.r * 15.0 + 0.5) / 256.0, (raw.g * 15.0 + 0.5) / 16.0);
  let graded = textureSample(u_lutMapTexture, u_lutMapSampler, lutUv).rgb;
  let col = mix(raw, graded, 0.65) * 1.65;
  return vec4<f32>(col * texel.a, texel.a);
}`);
