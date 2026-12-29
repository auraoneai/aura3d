/**
 * Splat Turf art pass: local program variants layered on the runner-kit specs (the kit stays untouched).
 * - `hazed` wraps a kit toon spec with a warm sunset light rig and distance haze towards the horizon colour.
 * - `sunsetSkyOptions` is the kit gradient plus a low sun disc and halo on the engine `sky.gradient` (the disc goes above 1 so
 *   bloom catches it).
 * - `glowSpec` is an unlit per-instance tone times a gain, for the carnival bulbs.
 * Presentation only: no sim state is read here.
 */
import type { AuraSkyGradientOptions } from "@aura3d/engine";
import {
  TOON_TONE_VERTEX, TOON_TONE_VERTEX_WGSL, gradientSkyOptions, hexToLinear, sunAngles, wgslStage, type CustomSpec,
  type Rgb, type SkyStop
} from "../../../../examples/shared/runner-kit/index";
import { WGSL_A3D_SHADOW } from "../../../../examples/shared/wgsl-author-lights";

export interface Haze {
  readonly color: Rgb;
  /** Haze starts at `near` metres from the camera and reaches `max` at `far`. */
  readonly near: number;
  readonly far: number;
  readonly max: number;
}

const KIT_OUT = "outColor = vec4(shoulder(base * lit) + emissive, alpha);";
const KIT_SKY = "vec3 sky = vec3(1.0);";
const KIT_GROUND = "vec3 ground = vec3(0.1845, 0.2462, 0.4020); // #7788aa";
const KIT_KEY = "vec3(0.65) * ramp(dot(N, L1))";

/** The same four lines in the kit's WGSL twin (runner-kit/shaders-wgsl.ts `toonFragmentWgsl`). */
const KIT_OUT_WGSL = "return vec4<f32>(shoulder(base * lit) + aura.u_emissive, aura.u_alpha);";
const KIT_SKY_WGSL = "let sky = vec3<f32>(1.0);";
const KIT_GROUND_WGSL = "let ground = vec3<f32>(0.1845, 0.2462, 0.4020);";
const KIT_KEY_WGSL = "vec3<f32>(0.65) * ramp(dot(N, L1))";

/** `hazed`'s rewrite of the kit toon WGSL twin, the GLSL rewrite line for line. */
function hazedWgsl(src: string): string {
  for (const needle of [KIT_OUT_WGSL, KIT_SKY_WGSL, KIT_GROUND_WGSL, KIT_KEY_WGSL]) {
    if (!src.includes(needle)) throw new Error(`splat-turf haze: kit toon WGSL changed (missing "${needle}")`);
  }
  const nl = src.indexOf("\n");
  const withSsr = nl >= 0 ? `${src.slice(0, nl + 1)}#include <a3d_ssr>\n${src.slice(nl + 1)}` : `#include <a3d_ssr>\n${src}`;
  return withSsr
    .replace(KIT_SKY_WGSL, "let sky = vec3<f32>(1.0, 0.94, 0.9);")
    .replace(KIT_GROUND_WGSL, "let ground = vec3<f32>(0.30, 0.16, 0.36);")
    .replace(KIT_KEY_WGSL, "vec3<f32>(0.70, 0.64, 0.58) * ramp(dot(N, L1))")
    .replace(KIT_OUT_WGSL, [
      "let col = shoulder(base * lit) + aura.u_emissive;",
      "  let hz = smoothstep(aura.u_hazeNear, aura.u_hazeFar, length(vWorld - aura.u_cameraPosition)) * aura.u_hazeMax;",
      "  a3dWriteSsrMaterial(N, vWorld, 0.72);",
      "  return vec4<f32>(mix(col, aura.u_hazeColor, hz), aura.u_alpha);"
    ].join("\n"));
}

/**
 * 6.0 uplift (field finding F5): the `hazed` kit toon program for the gesso deck, taking the shared sun-shadow include
 * (`a3d_shadow`; WGSL: examples/shared/wgsl-author-lights.ts) so the kart, rollers, cans and props cast onto the deck, and
 * laid in raised gesso tiles (`cells` across the segment's UV, seams `height` metres deep) bent into the shading normal
 * through the screen-space surface gradient. Apply to a `hazed(...)` spec.
 */
export function sunShadowedDeck(spec: CustomSpec, cells: readonly [number, number], height = 0.025): CustomSpec {
  const glsl = spec.glsl as { vertex: string; fragment: string };
  const keyGlsl = "vec3(0.70, 0.64, 0.58) * ramp(dot(N, L1))";
  const flipGlsl = "if (dot(N, cameraPosition - vWorld) < 0.0) N = -N;";
  const keyWgsl = "vec3<f32>(0.70, 0.64, 0.58) * ramp(dot(N, L1))";
  const flipWgsl = "if (dot(N, aura.u_cameraPosition - vWorld) < 0.0) { N = -N; }";
  if (!glsl.fragment.includes(keyGlsl) || !glsl.fragment.includes(flipGlsl)) throw new Error("splat-turf deck: hazed toon fragment changed");
  const reliefGlsl = [
    flipGlsl,
    "  vec2 rc = vUv * deckCells; vec2 rf = fract(rc); vec2 rw = fwidth(rc);",
    "  float rH = deckRelief * (1.0 - smoothstep(0.08, 0.3, max(rw.x, rw.y))) * smoothstep(0.0, 0.05, rf.x) * (1.0 - smoothstep(0.95, 1.0, rf.x)) * smoothstep(0.0, 0.05, rf.y) * (1.0 - smoothstep(0.95, 1.0, rf.y));",
    "  vec3 rdx = dFdx(vWorld), rdy = dFdy(vWorld); vec3 rr1 = cross(rdy, N), rr2 = cross(N, rdx); float rdet = dot(rdx, rr1);",
    "  N = normalize(abs(rdet) * N - sign(rdet) * (dFdx(rH) * rr1 + dFdy(rH) * rr2) + N * 1e-7);"
  ].join("\n");
  const fragment = `#include <a3d_shadow>\n${glsl.fragment}`
    .replace(flipGlsl, reliefGlsl)
    .replace(keyGlsl, `${keyGlsl} * mix(0.45, 1.0, a3dSunShadowAuto(vWorld, N))`);
  let wgsl = spec.wgsl;
  if (wgsl?.vertex && wgsl.fragment) {
    const src = wgsl.fragment;
    if (!src.includes(keyWgsl) || !src.includes(flipWgsl)) throw new Error("splat-turf deck: hazed toon WGSL changed");
    const nl = src.indexOf("\n");
    const reliefWgsl = [
      "var N = normalize(vNormal);",
      `  ${flipWgsl}`,
      "  let rc = vUv * aura.u_deckCells; let rf = fract(rc); let rw = fwidth(rc);",
      "  let rH = aura.u_deckRelief * (1.0 - smoothstep(0.08, 0.3, max(rw.x, rw.y))) * smoothstep(0.0, 0.05, rf.x) * (1.0 - smoothstep(0.95, 1.0, rf.x)) * smoothstep(0.0, 0.05, rf.y) * (1.0 - smoothstep(0.95, 1.0, rf.y));",
      "  let rdx = dpdx(vWorld); let rdy = dpdy(vWorld); let rr1 = cross(rdy, N); let rr2 = cross(N, rdx); let rdet = dot(rdx, rr1);",
      "  N = normalize(abs(rdet) * N - sign(rdet) * (dpdx(rH) * rr1 + dpdy(rH) * rr2) + N * 1e-7);"
    ].join("\n");
    const body = `${src.slice(0, nl + 1)}${WGSL_A3D_SHADOW}\n${src.slice(nl + 1)}`
      .replace(`var N = normalize(vNormal);\n  ${flipWgsl}`, reliefWgsl)
      .replace(keyWgsl, `${keyWgsl} * mix(0.45, 1.0, a3dSunShadowAuto(vWorld, N))`);
    if (!body.includes("aura.u_deckCells")) throw new Error("splat-turf deck: kit toon WGSL normal lines changed");
    wgsl = { vertex: wgsl.vertex, fragment: body };
  }
  return {
    ...spec,
    receiveShadow: true,
    glsl: { vertex: glsl.vertex, fragment },
    ...(wgsl ? { wgsl } : {}),
    uniforms: {
      ...spec.uniforms,
      deckCells: { type: "vec2", value: [...cells] },
      deckRelief: { type: "f32", value: height }
    }
  };
}

/** Warm sky light, plum bounce, peach key and haze; the road keeps reading white (key + hemi stay near 1). */
export function hazed(spec: CustomSpec, haze: Haze): CustomSpec {
  const glsl = spec.glsl as { vertex: string; fragment: string };
  const src = glsl.fragment;
  for (const needle of [KIT_OUT, KIT_SKY, KIT_GROUND, KIT_KEY]) {
    if (!src.includes(needle)) throw new Error(`splat-turf haze: kit toon fragment changed (missing "${needle}")`);
  }
  const fragment = `#include <a3d_ssr>\n${src}`
    .replace(KIT_SKY, "vec3 sky = vec3(1.0, 0.94, 0.9);")
    .replace(KIT_GROUND, "vec3 ground = vec3(0.30, 0.16, 0.36);")
    .replace(KIT_KEY, "vec3(0.70, 0.64, 0.58) * ramp(dot(N, L1))")
    .replace(KIT_OUT, [
      "vec3 col = shoulder(base * lit) + emissive;",
      "  float hz = smoothstep(hazeNear, hazeFar, length(vWorld - cameraPosition)) * hazeMax;",
      "  a3dWriteSsrMaterial(N, vWorld, 0.72);",
      "  outColor = vec4(mix(col, hazeColor, hz), alpha);"
    ].join("\n"));
  return {
    ...spec,
    glsl: { vertex: glsl.vertex, fragment },
    ...(spec.wgsl?.vertex && spec.wgsl.fragment ? { wgsl: { vertex: spec.wgsl.vertex, fragment: hazedWgsl(spec.wgsl.fragment) } } : {}),
    uniforms: {
      ...spec.uniforms,
      hazeColor: { type: "color3", value: [...haze.color] },
      hazeNear: { type: "f32", value: haze.near },
      hazeFar: { type: "f32", value: haze.far },
      hazeMax: { type: "f32", value: haze.max }
    }
  };
}

/** Close to the camera a surface fades towards `color`: fully at `full` metres, not at all from `none` metres on. */
export interface NearFade {
  readonly color: Rgb;
  readonly full: number;
  readonly none: number;
  readonly max: number;
}

/**
 * Adds a `NearFade` to a `hazed` program. For small, contrasting things in a row beside the road: they cross the same
 * screen area many times a second, which is a flashing hazard at full contrast (WCAG 2.3.1).
 */
export function fadedNear(spec: CustomSpec, fade: NearFade): CustomSpec {
  const glsl = spec.glsl as { vertex: string; fragment: string }, wgsl = spec.wgsl;
  const out = "mix(col, hazeColor, hz)", outWgsl = "mix(col, aura.u_hazeColor, hz)";
  if (!glsl.fragment.includes(out) || !wgsl?.vertex || !wgsl.fragment?.includes(outWgsl)) throw new Error("splat-turf near fade: hazed toon program changed");
  return {
    ...spec,
    glsl: {
      vertex: glsl.vertex,
      fragment: glsl.fragment.replace(out, "mix(mix(col, nearColor, nearMax * (1.0 - smoothstep(nearFull, nearNone, length(vWorld - cameraPosition)))), hazeColor, hz)")
    },
    wgsl: {
      vertex: wgsl.vertex,
      fragment: wgsl.fragment.replace(outWgsl, "mix(mix(col, aura.u_nearColor, aura.u_nearMax * (1.0 - smoothstep(aura.u_nearFull, aura.u_nearNone, length(vWorld - aura.u_cameraPosition)))), aura.u_hazeColor, hz)")
    },
    uniforms: {
      ...spec.uniforms,
      nearColor: { type: "color3", value: [...fade.color] },
      nearFull: { type: "f32", value: fade.full },
      nearNone: { type: "f32", value: fade.none },
      nearMax: { type: "f32", value: fade.max }
    }
  };
}

/**
 * The kit gradient plus a low sun: crisp disc (HDR, blooms) and a wide warm halo along the horizon, on the engine's
 * `sky.gradient` (5.7.0 stylised profile). Same colours as the 5.6 custom dome within 1/255
 * (tests/unit/sky/game-sky-migration-parity.test.ts): the disc is `smoothstep(0.9990, 0.9994, cos)` added at 3x the
 * sun colour, the halo `pow(cos, 64) * 0.6 + pow(cos, 8) * 0.25`.
 */
export function sunsetSkyOptions(stops: readonly SkyStop[], sunDir: readonly [number, number, number], sunHex: string): AuraSkyGradientOptions {
  const len = Math.hypot(sunDir[0], sunDir[1], sunDir[2]);
  // The 5.6 program baked the unit direction at 4 decimals; keep that exact direction.
  const d = sunDir.map((v) => Number((v / len).toFixed(4))) as unknown as readonly [number, number, number];
  const outer = Math.acos(0.999);
  return {
    ...gradientSkyOptions(stops),
    name: "sky",
    sun: {
      ...sunAngles(d),
      color: sunHex,
      discSize: 2 * outer,
      discSoftness: 1 - Math.acos(0.9994) / outer,
      discIntensity: 3,
      discBlend: "add",
      glow: [{ exponent: 64, intensity: 0.6 }, { exponent: 8, intensity: 0.25 }]
    }
  };
}

const GLOW_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float core = 0.75 + 0.25 * abs(dot(N, V));
  a3dWriteSsrMaterial(N, vWorld, 0.22);
  outColor = vec4(vTone * baseColor * core, 1.0);
}`;

const GLOW_FRAGMENT_WGSL = wgslStage(["#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(@location(0) vNormal: vec3<f32>, @location(1) vWorld: vec3<f32>, @location(2) vUv: vec2<f32>, @location(3) vTone: vec3<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let core = 0.75 + 0.25 * abs(dot(N, V));
  a3dWriteSsrMaterial(N, vWorld, 0.22);
  return vec4<f32>(vTone * aura.u_baseColor * core, 1.0);
}`);

/** Unlit carnival bulb: tone x gain (gain above 1 lifts the bulbs over the bloom threshold). */
export const glowSpec = (gain: number): CustomSpec => ({
  glsl: { vertex: TOON_TONE_VERTEX, fragment: GLOW_FRAGMENT },
  wgsl: { vertex: TOON_TONE_VERTEX_WGSL, fragment: GLOW_FRAGMENT_WGSL },
  uniforms: { baseColor: { type: "color3", value: [gain, gain, gain] } },
  side: "double"
});
