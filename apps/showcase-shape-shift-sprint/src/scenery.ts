/**
 * Shape Shift Sprint scenery & paired GLSL 300 es + WGSL custom materials (presentation only): "Toybox Skyway".
 * The cream road is a glossy clearcoat sky bridge on candy pillars above a sea of cloud, with floating toy islands
 * drifting past in three parallax layers, a 6-world milestone sky dome with drifting clouds and sun shafts, an
 * iridescent thin-film Fresnel shield bubble, a hover hydro-glow cushion, and an 8x4 plasma morph flipbook burst.
 *
 * Everything here is a pure function of the simulation's `scroll` and `elapsed`; it never reads or advances the
 * gameplay RNG, never touches collision, scoring or timing, and keeps 100% WebGPU + WebGL2 dual-shader parity.
 */
import { geometry, material } from "@aura3d/engine";
import { hexToLinear, type CustomSpec, type MeshData, type Rgb } from "../../../examples/shared/runner-kit/index";
import type { FlipbookAtlasSpec } from "../../showcase-port-shared/vfx-pack";
import { sampleToyboxWorld } from "./look";
import { boxMesh, coneMesh, groundQuad, mergeMeshes, sphereMesh, ROAD_DIMS } from "./meshes";
import {
  hexPrismClusterRaw,
  sculptedParallaxTreeParts,
  sculptedParallaxTurretParts
} from "./art/proceduralModels";
import {
  CONTACT_FRAGMENT_WGSL,
  CONTACT_VERTEX_WGSL,
  CRYSTAL_PICKUP_FRAGMENT_WGSL,
  DICHROIC_GATE_FRAGMENT_WGSL,
  DRIFT_VERTEX_WGSL,
  HYDRO_FRAGMENT_WGSL,
  LIQUID_METAL_PULSE_WGSL,
  PLASMA_FRAGMENT_WGSL,
  RING_FRAGMENT_WGSL,
  SHIELD_FRAGMENT_WGSL,
  SHIELD_VERTEX_WGSL,
  SKY_FRAGMENT_WGSL,
  SKY_VERTEX_WGSL,
  toyFragmentWgsl,
  toyVertexWgsl
} from "./scenery-wgsl";

/* ------------------------------------------------------------------ palette */

export const SCENERY = {
  /** Fog colour = World 0's sky horizon so far surfaces melt into it. */
  fog: "#f8d8c0",
  /** Fog colour for surfaces far below the road (the cloud sea haze). */
  fogLow: "#dad1f0",
  fogStart: 98,
  fogDensity: 0.0020,
  grass: ["#7cc95a", "#5fb34e", "#9bd86a"],
  rockTop: "#d9a47a",
  rockMid: "#b9785a",
  rockBottom: "#7f5a6e",
  trunk: "#9a6a4a",
  crowns: ["#ff8fb1", "#7fd36b", "#ffb347", "#b48cf0"],
  toys: ["#e8453c", "#f7c531", "#2f6fe4"],
  pastels: ["#ffb3a7", "#ffe08a", "#9fc2ff", "#c7f0d8", "#e3c8ff"],
  cream: "#fff3e0",
  coral: "#ff8a7a",
  mint: "#8fe0c4",
  cloudTop: "#ffffff",
  cloudShade: "#c9c1e6"
} as const;

const L = (hex: string): Rgb => hexToLinear(hex);
const WORLD_0 = sampleToyboxWorld(0);

/* ------------------------------------------------------------------ shaders */

const SHOULDER = /* glsl */ `
vec3 shoulder(vec3 c) {
  const float k = 0.85;
  vec3 over = max(c - k, vec3(0.0));
  return min(c, vec3(k)) + (1.0 - k) * (1.0 - exp(-over / (1.0 - k)));
}`;

const VERTEX = (tone: boolean): string => /* glsl */ `
${tone ? "in vec3 tone;\nout vec3 vTone;" : ""}
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  ${tone ? "vTone = tone;" : ""}
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/**
 * Glossy Toybox Lacquer + Toon: soft two-band hemisphere ramp + crisp dual-lobe clearcoat specular highlight
 * tinted by the active Toybox World's `sunTint`, subtle surface micro-grain, warm Fresnel vinyl rim, and
 * height-aware cloud-sea distance fog.
 */
const FRAGMENT = (tone: boolean, stripes = false, shadow = false, relief = false, runwayGloss = false, gap = false): string => /* glsl */ `
#include <a3d_ssr>
${shadow ? "#include <a3d_shadow>" : ""}
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
${tone ? "in vec3 vTone;" : ""}
out vec4 outColor;
${SHOULDER}${gap ? GAP_GLSL : ""}
float ramp(float d) {
  float c = d * 0.5 + 0.5;
  float fw = fwidth(c) * 0.5;
  return mix(0.54, 1.0, smoothstep(0.64 - fw, 0.64 + fw, c));
}
void main() {
  vec3 N = normalize(vNormal);
  vec3 toCam = cameraPosition - vWorld;
  if (dot(N, toCam) < 0.0) N = -N;
  vec3 V = normalize(toCam);
${relief ? RELIEF_GLSL : ""}
  float uvGrain = 1.0 + (sin(vUv.x * 37.699) * cos(vUv.y * 25.132)) * 0.014 * clearcoat;
  vec3 base = baseColor${tone ? " * vTone" : ""} * uvGrain;
${stripes ? `  /* The curb stripes pass the camera up to 7 times a second, so they fade to their average close to it (WCAG 2.3.1). */
  float stripeNear = 1.0 - smoothstep(16.0, 44.0, length(toCam));
  base = mix(stripeA, stripeB, mix(step(0.5, fract(vWorld.z / stripePeriod)), 0.5, 0.92 * stripeNear));` : ""}
  vec3 skyC = vec3(0.88, 0.94, 1.0);
  vec3 groundC = vec3(0.38, 0.32, 0.48);
  vec3 hemi = mix(groundC, skyC, 0.5 * N.y + 0.5) * 0.32;
  vec3 L1 = normalize(vec3(5.0, 11.0, 7.5));
  vec3 L2 = normalize(vec3(-7.0, 6.0, -6.0));
  vec3 keyLight = vec3(0.56, 0.50, 0.42) * sunTint;
  float sunVis = ${shadow ? "mix(0.42, 1.0, a3dSunShadowAuto(vWorld, N))" : "1.0"};
  vec3 lit = hemi + keyLight * ramp(dot(N, L1)) * sunVis + vec3(0.11, 0.15, 0.27) * ramp(dot(N, L2));
  vec3 H = normalize(L1 + V);
  float ndh = max(dot(N, H), 0.0);
  float coatSpec = (pow(ndh, 68.0) * 0.26 + pow(ndh, 16.0) * 0.06) * clearcoat * sunVis;
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
${runwayGloss ? `  vec3 R = reflect(-V, N);
  vec3 skyRefl = mix(fogColor, vec3(0.68, 0.86, 1.0), smoothstep(0.0, 0.55, max(R.y, 0.0)));
  float laneSheen = exp(-pow(abs(vWorld.x) / 3.4, 2.0)) * (0.55 + 0.45 * sin(vWorld.z * 0.35));
  float glossFres = 0.08 + 0.92 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.4);
  float mirrorSpec = pow(max(dot(N, normalize(vec3(0.0, 0.45, -1.0) + V)), 0.0001), 96.0) * 0.48 * sunVis;
  vec3 runwaySpec = skyRefl * glossFres * 0.36 + sunTint * (mirrorSpec + coatSpec * 0.85) * (0.75 + 0.25 * laneSheen);
  vec3 c = shoulder(base * lit + runwaySpec + mix(vec3(1.0, 0.88, 0.76), sunTint, 0.45) * rim * rimStrength);` : `  vec3 c = shoulder(base * lit + sunTint * coatSpec + mix(vec3(1.0, 0.88, 0.76), sunTint, 0.45) * rim * rimStrength);`}
  c += emissive;
  float d = length(toCam);
  float f = 1.0 - exp(-max(d - fogStart, 0.0) * fogDensity);
  float low = clamp((-vWorld.y - 6.0) / 26.0, 0.0, 1.0);
  vec3 fc = mix(fogColor, fogLow, low);
  f = clamp(max(f, low * 0.08), 0.0, 1.0);
  a3dWriteSsrMaterial(N, vWorld, ${runwayGloss ? "0.06" : "mix(0.68, 0.14, clamp(clearcoat, 0.0, 1.0))"});
${gap ? "  if (runnerGap(vWorld) > 0.5) discard;\n" : ""}  outColor = vec4(mix(c, fc, f), alpha);
}`;

/**
 * 6.0 uplift: lacquered deck panels. `reliefCells` panels across x along the segment's UV, each a raised tile with a
 * bevelled seam `reliefHeight` metres deep, bent into the shading normal through the screen-space surface gradient so the
 * clearcoat highlight rakes every seam (works on the scrolling batches: the pattern rides the mesh UVs).
 */
const RELIEF_GLSL = /* glsl */ `
  vec2 rc = vUv * reliefCells;
  vec2 rf = fract(rc);
  vec2 rw = fwidth(rc);
  float rDetail = 1.0 - smoothstep(0.08, 0.3, max(rw.x, rw.y));
  float rH = reliefHeight * rDetail * smoothstep(0.0, 0.06, rf.x) * (1.0 - smoothstep(0.94, 1.0, rf.x)) * smoothstep(0.0, 0.06, rf.y) * (1.0 - smoothstep(0.94, 1.0, rf.y));
  vec3 rdx = dFdx(vWorld), rdy = dFdy(vWorld);
  vec3 rr1 = cross(rdy, N), rr2 = cross(N, rdx);
  float rdet = dot(rdx, rr1);
  N = normalize(abs(rdet) * N - sign(rdet) * (dFdx(rH) * rr1 + dFdy(rH) * rr2) + N * 1e-7);`;

export interface ToyToonOptions {
  /** 6.0 (field finding F5): receive the key light's sun shadow through the shared `a3d_shadow` include (both backends). */
  readonly receiveShadow?: boolean;
  /** 6.0: raised deck panels `[cellsAcrossU, cellsAlongV]` with seams `reliefHeight` metres deep (see RELIEF_GLSL). */
  readonly relief?: readonly [number, number];
  readonly reliefHeight?: number;
  /** Candy stripes along world z: [colour A, colour B, period]; replaces the base colour. */
  readonly stripes?: readonly [Rgb, Rgb, number];
  readonly emissive?: Rgb;
  readonly rim?: number;
  readonly clearcoat?: number;
  readonly tone?: boolean;
  /** Surfaces that must stay crisp at gameplay distance (walls, road) can push the fog start out. */
  readonly fogStart?: number;
  /** Glossy clearcoat reflective runway mode with sky Fresnel reflection & crisp mirror specular. */
  readonly runwayGloss?: boolean;
  /** Leaves the runner in view (`RUNNER_GAP`). */
  readonly runnerGap?: boolean;
}

/** The game's lit lacquer/toon surface program (road, walls, rims, tokens, particles and backdrop scenery). */
export function toyToonSpec(base: Rgb, options: ToyToonOptions = {}): CustomSpec {
  const tone = options.tone ?? false;
  return {
    ...(options.receiveShadow ? { receiveShadow: true } : {}),
    glsl: { vertex: VERTEX(tone), fragment: FRAGMENT(tone, options.stripes !== undefined, options.receiveShadow === true, options.relief !== undefined, options.runwayGloss === true, options.runnerGap === true) },
    wgsl: { vertex: toyVertexWgsl(tone), fragment: toyFragmentWgsl(tone, options.stripes !== undefined, options.receiveShadow === true, options.relief !== undefined, options.runwayGloss === true, options.runnerGap === true) },
    uniforms: {
      ...(options.runnerGap ? NO_RUNNER : {}),
      ...(options.relief ? {
        reliefCells: { type: "vec2" as const, value: [...options.relief] },
        reliefHeight: { type: "f32" as const, value: options.reliefHeight ?? 0.03 }
      } : {}),
      baseColor: { type: "color3", value: [...base] },
      emissive: { type: "color3", value: [...(options.emissive ?? [0, 0, 0])] },
      sunTint: { type: "color3", value: [...WORLD_0.sunTint] },
      alpha: { type: "f32", value: 1 },
      rimStrength: { type: "f32", value: options.rim ?? 0.22 },
      clearcoat: { type: "f32", value: options.clearcoat ?? 0.36 },
      fogColor: { type: "color3", value: [...WORLD_0.fog] },
      fogLow: { type: "color3", value: [...WORLD_0.fogLow] },
      fogStart: { type: "f32", value: options.fogStart ?? SCENERY.fogStart },
      fogDensity: { type: "f32", value: SCENERY.fogDensity },
      ...(options.stripes ? {
        stripeA: { type: "color3" as const, value: [...options.stripes[0]] },
        stripeB: { type: "color3" as const, value: [...options.stripes[1]] },
        stripePeriod: { type: "f32" as const, value: options.stripes[2] }
      } : {})
    },
    side: "double"
  };
}

/** View z over which a passed wall fades out (the runner is at 0, the camera at 9). */
export const WALL_FADE = { from: 0.1, gone: 1.7 } as const;

/**
 * A passed wall stands between the camera and the runner for a few frames, and its fade dissolved him into dots. So walls and rims
 * leave a gap wherever they would cover him or his shadow: `radius` metres (times his size) round the line from his middle down to
 * `foot`, fully open there and closed from `soft` times that on. The models reach 0.7 m; a wider gap shows more bright road at every
 * gate, which counts as flashing (WCAG 2.3.1). Both shader languages use these numbers.
 */
export const RUNNER_GAP = { radius: 0.78, soft: 1.15, foot: -0.3 } as const;
/** Openness of the gap, 0 to 1, at a point `p` seen from `eye`; `runner` is x, height of his middle, z and radius. `GAP_GLSL` on the CPU. */
export function runnerGap(p: readonly number[], eye: readonly number[], runner: readonly number[]): number {
  if (p[2]! <= runner[2]! || p[2]! >= eye[2]! - 0.1) return 0;
  const k = (runner[2]! - eye[2]!) / (p[2]! - eye[2]!), x = eye[0]! + (p[0]! - eye[0]!) * k, y = eye[1]! + (p[1]! - eye[1]!) * k;
  const d = Math.hypot(x - runner[0]!, y - Math.max(RUNNER_GAP.foot, Math.min(runner[1]!, y)));
  const t = Math.min(1, Math.max(0, (d - runner[3]!) / (runner[3]! * (RUNNER_GAP.soft - 1))));
  return 1 - t * t * (3 - 2 * t);
}
const GAP_GLSL = /* glsl */ `
float runnerGap(vec3 p) {
  if (p.z <= runner.z || p.z >= cameraPosition.z - 0.1) return 0.0;
  vec3 q = cameraPosition + (p - cameraPosition) * ((runner.z - cameraPosition.z) / (p.z - cameraPosition.z));
  float d = length(vec2(q.x - runner.x, q.y - clamp(q.y, ${RUNNER_GAP.foot.toFixed(2)}, runner.y)));
  return 1.0 - smoothstep(runner.w, runner.w * ${RUNNER_GAP.soft.toFixed(2)}, d);
}`;
/** Nobody there until the world places him. */
const NO_RUNNER = { runner: { type: "vec4" as const, value: [0, -100, 0, 0.01] } };

const DICHROIC_GATE_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
#include <a3d_shadow>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
${SHOULDER}${GAP_GLSL}
void main() {
  vec3 N = normalize(vNormal);
  vec3 toCam = cameraPosition - vWorld;
  if (dot(N, toCam) < 0.0) N = -N;
  vec3 V = normalize(toCam);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(max(1.0 - ndv, 0.0001), 2.6);

  float phase = (1.0 - ndv) * 6.4 + vWorld.x * 0.42 + vWorld.y * 0.55 + uTime * 0.65;
  vec3 dichroic = vec3(
    0.58 + 0.42 * cos(phase),
    0.58 + 0.42 * cos(phase + 2.094),
    0.62 + 0.38 * cos(phase + 4.188)
  );
  float caustic = 0.5 + 0.5 * sin(vWorld.x * 4.5 + sin(vWorld.y * 3.8 + uTime * 0.9) * 1.4);
  vec3 L1 = normalize(vec3(5.0, 11.0, 7.5));
  vec3 H = normalize(L1 + V);
  float sunVis = mix(0.55, 1.0, a3dSunShadowAuto(vWorld, N));
  float specSharp = pow(max(dot(N, H), 0.0001), 92.0) * 0.72 * sunVis;
  float specBroad = pow(max(dot(N, H), 0.0001), 18.0) * 0.16 * sunVis;

  vec3 frostCore = mix(baseColor * 0.88, vec3(0.84, 0.90, 0.98), 0.24 + 0.14 * caustic);
  vec3 iridSheen = dichroic * (0.24 + 0.76 * fres);
  vec3 c = shoulder(mix(frostCore, iridSheen, 0.30 + 0.42 * fres) + sunTint * (specSharp + specBroad) + dichroic * fres * 0.55);
  float edgeV = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.92, 1.0, vUv.y));
  c += mix(vec3(1.0), dichroic, 0.5) * (1.0 - edgeV) * 0.22;

  float d = length(toCam);
  // A wall crosses the pale road twice a second: close to the camera it lifts towards the road's brightness (WCAG 2.3.1).
  c = mix(c, min(c * 1.32, vec3(1.0)), 1.0 - smoothstep(24.0, 60.0, d));
  float f = clamp(1.0 - exp(-max(d - fogStart, 0.0) * fogDensity), 0.0, 1.0);
  vec3 fc = mix(fogColor, fogLow, clamp((-vWorld.y - 6.0) / 26.0, 0.0, 1.0));
  // A passed wall fades out in place, pixel by pixel: dropping or sweeping down the screen it flashed the near road.
  float wallGone = smoothstep(${WALL_FADE.from.toFixed(1)}, ${WALL_FADE.gone.toFixed(1)}, vWorld.z);
  if (max(wallGone, runnerGap(vWorld)) > fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
  a3dWriteSsrMaterial(N, vWorld, 0.08);
  outColor = vec4(mix(c, fc, f), 1.0);
}`;

/** Refractive iridescent dichroic architectural glass for morph cutout gate panels. */
export function dichroicGateSpec(base: Rgb, fogStart = 115): CustomSpec {
  return {
    receiveShadow: true,
    glsl: { vertex: VERTEX(false), fragment: DICHROIC_GATE_FRAGMENT },
    wgsl: { vertex: toyVertexWgsl(false), fragment: DICHROIC_GATE_FRAGMENT_WGSL },
    uniforms: {
      ...NO_RUNNER,
      baseColor: { type: "color3", value: [...base] },
      sunTint: { type: "color3", value: [...WORLD_0.sunTint] },
      fogColor: { type: "color3", value: [...WORLD_0.fog] },
      fogLow: { type: "color3", value: [...WORLD_0.fogLow] },
      fogStart: { type: "f32", value: fogStart },
      fogDensity: { type: "f32", value: SCENERY.fogDensity }
    },
    side: "double"
  };
}

const CRYSTAL_PICKUP_FRAGMENT = /* glsl */ `
#include <a3d_ssr>
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
in vec3 vTone;
out vec4 outColor;
${SHOULDER}
void main() {
  vec3 faceN = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  vec3 N = normalize(mix(normalize(vNormal), faceN, 0.65));
  vec3 toCam = cameraPosition - vWorld;
  if (dot(N, toCam) < 0.0) N = -N;
  vec3 V = normalize(toCam);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = pow(max(1.0 - ndv, 0.0001), 2.5);

  vec3 L1 = normalize(vec3(5.0, 11.0, 7.5));
  vec3 L2 = normalize(vec3(-6.0, 5.0, -4.0));
  float spec1 = pow(max(dot(N, normalize(L1 + V)), 0.0001), 84.0);
  float spec2 = pow(max(dot(N, normalize(L2 + V)), 0.0001), 36.0);

  float dispPhase = (1.0 - ndv) * 8.5 + uTime * 2.4 + dot(N, vec3(3.0, 5.0, 4.0));
  vec3 prism = vec3(0.5 + 0.5 * sin(dispPhase), 0.5 + 0.5 * sin(dispPhase + 2.094), 0.5 + 0.5 * sin(dispPhase + 4.188));
  vec3 core = vTone * (0.68 + 0.55 * max(dot(N, L1), 0.0) + 0.35 * ndv);
  vec3 c = shoulder(core + prism * fres * 0.85 + sunTint * vec3(1.45, 1.42, 1.38) * (spec1 * 1.15 + spec2 * 0.45) + vTone * fres * 0.55) + vec3(vUv, 0.0) * 0.0;

  float d = length(toCam);
  float f = clamp(1.0 - exp(-max(d - fogStart, 0.0) * fogDensity), 0.0, 1.0);
  vec3 fc = mix(fogColor, fogLow, clamp((-vWorld.y - 6.0) / 26.0, 0.0, 1.0));
  a3dWriteSsrMaterial(N, vWorld, 0.05);
  outColor = vec4(mix(c, fc, f), 0.96);
}`;

/** Faceted dispersive gemstone pickups (`tokens` batch). */
export function crystalPickupSpec(fogStart = 115): CustomSpec {
  return {
    glsl: { vertex: VERTEX(true), fragment: CRYSTAL_PICKUP_FRAGMENT },
    wgsl: { vertex: toyVertexWgsl(true), fragment: CRYSTAL_PICKUP_FRAGMENT_WGSL },
    uniforms: {
      sunTint: { type: "color3", value: [...WORLD_0.sunTint] },
      fogColor: { type: "color3", value: [...WORLD_0.fog] },
      fogLow: { type: "color3", value: [...WORLD_0.fogLow] },
      fogStart: { type: "f32", value: fogStart },
      fogDensity: { type: "f32", value: SCENERY.fogDensity }
    },
    side: "double"
  };
}

const LIQUID_METAL_PULSE_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float a = atan(p.y, p.x);
  float t = clamp(progress, 0.0, 1.0);
  float life = (1.0 - t) * (1.0 - t);

  float wobble = 0.032 * sin(a * 7.0 + uTime * 9.0) + 0.018 * cos(a * 11.0 - uTime * 13.0);
  float ringR = 0.16 + t * 0.78 + wobble;
  float mainRing = exp(-pow((r - ringR) * 14.0, 2.0));
  float innerRipple = exp(-pow((r - max(0.06, ringR - 0.16)) * 16.0, 2.0)) * 0.65;

  float chromePhase = (r - ringR) * 18.0 + a * 2.0 - uTime * 6.0;
  vec3 mercury = mix(vec3(0.78, 0.86, 0.96), vec3(1.45, 1.48, 1.55), 0.5 + 0.5 * sin(chromePhase * 2.2));
  vec3 irid = vec3(0.55 + 0.45 * cos(chromePhase), 0.55 + 0.45 * cos(chromePhase + 2.094), 0.55 + 0.45 * cos(chromePhase + 4.188));
  vec3 col = mix(mercury, mix(irid, tintColor * 1.4, 0.55), 0.45) * (1.15 + 0.55 * mainRing);

  float mask = 1.0 - smoothstep(0.86, 1.0, r);
  float alpha = clamp((mainRing * 1.1 + innerRipple) * life * mask, 0.0, 0.95) * 0.45;
  outColor = vec4(min(col, vec3(1.0)), alpha);
}`;

/** Expanding liquid-metal chrome shockwave pulse on shape morph & gate perfection. */
export function liquidMetalPulseSpec(tint: Rgb = [1, 1, 1]): CustomSpec {
  return {
    glsl: { vertex: CONTACT_VERTEX, fragment: LIQUID_METAL_PULSE_FRAGMENT },
    wgsl: { vertex: CONTACT_VERTEX_WGSL, fragment: LIQUID_METAL_PULSE_WGSL },
    uniforms: {
      tintColor: { type: "color3", value: [...tint] },
      progress: { type: "f32", value: 1 }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

const SKY_VERTEX = /* glsl */ `
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/**
 * Painted 6-World Toybox sky dome: zenith/mid/low/horizon uniforms smoothly blend across milestones,
 * with a warm sun glow low over the road's far left, two bands of soft FBM cloud drifting on uTime,
 * and a cloud-sea haze below the horizon.
 */
const SKY_FRAGMENT = /* glsl */ `
in vec3 vWorld;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return s;
}
void main() {
  vec3 dir = normalize(vWorld - cameraPosition);
  float y = dir.y + 0.34;
  vec3 horizon = fogColor;
  vec3 c = mix(horizon, lowColor, smoothstep(0.0, 0.10, y));
  c = mix(c, midColor, smoothstep(0.08, 0.28, y));
  c = mix(c, zenithColor, smoothstep(0.22, 0.62, y));
  vec3 sun = normalize(vec3(-0.55, -0.10, -0.83));
  float s = max(dot(dir, sun), 0.0);
  c += sunTint * vec3(1.0, 0.66, 0.40) * (pow(s, 6.0) * 0.24 + pow(s, 48.0) * 0.38) + sunTint * pow(s, 900.0) * 1.6;
  float az = atan(dir.x, -dir.z);
  float t = uTime * 0.004;
  vec2 q = vec2(az * 3.2 + t, y * 13.0);
  float band = smoothstep(0.015, 0.09, y) * (1.0 - smoothstep(0.20, 0.42, y));
  float cl = smoothstep(0.50, 0.78, fbm(q) * 0.85 + fbm(q * 2.7 + 3.1) * 0.3) * band;
  float hi = (1.0 - smoothstep(0.55, 0.9, y)) * smoothstep(0.24, 0.44, y);
  float cl2 = smoothstep(0.58, 0.8, fbm(vec2(az * 2.0 - t * 1.6, y * 5.0) + 11.0)) * hi * 0.7;
  vec3 cloudLit = mix(vec3(0.93, 0.89, 0.97), sunTint, smoothstep(0.0, 0.3, y));
  c = mix(c, cloudLit + vec3(1.0, 0.7, 0.45) * pow(s, 4.0) * 0.35, cl * 0.92);
  c = mix(c, vec3(0.97, 0.97, 1.0), cl2);
  c = mix(c, fogLow, smoothstep(-0.04, -0.26, y) * 0.45);
  outColor = vec4(c, 1.0);
}`;

export function toySkySpec(): CustomSpec {
  return {
    glsl: { vertex: SKY_VERTEX, fragment: SKY_FRAGMENT },
    wgsl: { vertex: SKY_VERTEX_WGSL, fragment: SKY_FRAGMENT_WGSL },
    uniforms: {
      zenithColor: { type: "color3", value: [...WORLD_0.zenith] },
      midColor: { type: "color3", value: [...WORLD_0.mid] },
      lowColor: { type: "color3", value: [...WORLD_0.low] },
      fogColor: { type: "color3", value: [...WORLD_0.fog] },
      fogLow: { type: "color3", value: [...WORLD_0.fogLow] },
      sunTint: { type: "color3", value: [...WORLD_0.sunTint] }
    },
    side: "double",
    depthWrite: false
  };
}

const CONTACT_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

/** Soft ambient-occlusion band: dark at uv.y 0 (the object's foot), fading to nothing at uv.y 1 and at the ends. */
const CONTACT_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float ends = smoothstep(0.0, 0.04, vUv.x) * smoothstep(1.0, 0.96, vUv.x);
  float a = alpha * pow(1.0 - clamp(vUv.y, 0.0, 1.0), 2.2) * ends;
  outColor = vec4(baseColor, a);
}`;

/** Soft glowing ring over a unit quad's uv (the wildcard halo under the player). */
const RING_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float band = smoothstep(0.62, 0.78, d) * (1.0 - smoothstep(0.86, 1.0, d));
  float inner = (1.0 - smoothstep(0.0, 0.8, d)) * 0.25;
  outColor = vec4(baseColor, alpha * (band + inner));
}`;

export function ringSpec(base: Rgb, alpha: number): CustomSpec {
  return {
    glsl: { vertex: CONTACT_VERTEX, fragment: RING_FRAGMENT },
    wgsl: { vertex: CONTACT_VERTEX_WGSL, fragment: RING_FRAGMENT_WGSL },
    uniforms: { baseColor: { type: "color3", value: [...base] }, alpha: { type: "f32", value: alpha } },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

export function contactSpec(alpha = 0.32): CustomSpec {
  return {
    glsl: { vertex: CONTACT_VERTEX, fragment: CONTACT_FRAGMENT },
    wgsl: { vertex: CONTACT_VERTEX_WGSL, fragment: CONTACT_FRAGMENT_WGSL },
    uniforms: { baseColor: { type: "color3", value: [0.09, 0.06, 0.16] }, alpha: { type: "f32", value: alpha } },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

const SHIELD_VERTEX = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const SHIELD_FRAGMENT = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 3.4);
  float phase = (1.0 - ndv) * 7.5 + uTime * 1.8 + N.y * 2.2;
  vec3 film = vec3(
    0.5 + 0.5 * sin(phase),
    0.5 + 0.5 * sin(phase + 2.094),
    0.5 + 0.5 * sin(phase + 4.188)
  );
  vec3 L = normalize(vec3(5.0, 11.0, 7.5));
  vec3 H = normalize(L + V);
  float glint = pow(max(dot(N, H), 0.0), 56.0);
  vec3 col = mix(baseColor, film, 0.42 * fresnel) + vec3(1.0, 0.98, 0.94) * glint * 0.9;
  float outAlpha = clamp(alpha * (0.04 + 1.45 * fresnel) + glint * 0.55, 0.0, 0.9);
  outColor = vec4(col, outAlpha);
}`;

/** Thin-film iridescent Fresnel soap/glass shield bubble keeping the inner form colour crisp. */
export function bubbleShieldSpec(base: Rgb, alpha = 0.52): CustomSpec {
  return {
    glsl: { vertex: SHIELD_VERTEX, fragment: SHIELD_FRAGMENT },
    wgsl: { vertex: SHIELD_VERTEX_WGSL, fragment: SHIELD_FRAGMENT_WGSL },
    uniforms: {
      baseColor: { type: "color3", value: [...base] },
      alpha: { type: "f32", value: alpha }
    },
    transparent: true,
    depthWrite: false,
    side: "front"
  };
}

const HYDRO_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float d = length(p);
  float pulse = 0.5 + 0.5 * sin(uTime * 7.0 - d * 6.5);
  float outerRing = smoothstep(0.58, 0.76, d) * (1.0 - smoothstep(0.84, 1.0, d));
  float innerCore = pow(clamp(1.0 - d, 0.0, 1.0), 2.1) * (0.34 + 0.16 * pulse);
  float wake = clamp(p.y * 0.5 + 0.5, 0.0, 1.0) * (1.0 - smoothstep(0.0, 0.95, d)) * 0.22;
  vec3 col = mix(baseColor, accentColor, outerRing * 0.65 + pulse * 0.2);
  float a = clamp(alpha * (outerRing * 0.95 + innerCore + wake), 0.0, 0.92);
  outColor = vec4(col, a);
}`;

/** Hover-cushion hydro-glow ring beneath cube/cone forms (and speed streaks). */
export function hydroGlowSpec(base: Rgb, accent: Rgb, alpha = 0.62): CustomSpec {
  return {
    glsl: { vertex: CONTACT_VERTEX, fragment: HYDRO_FRAGMENT },
    wgsl: { vertex: CONTACT_VERTEX_WGSL, fragment: HYDRO_FRAGMENT_WGSL },
    uniforms: {
      baseColor: { type: "color3", value: [...base] },
      accentColor: { type: "color3", value: [...accent] },
      alpha: { type: "f32", value: alpha }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

const PLASMA_FRAGMENT = /* glsl */ `
in vec2 vUv;
out vec4 outColor;
vec3 srgbToLin3(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec4 samplePlasmaCell(float idx, vec2 uv) {
  float col = mod(idx, 8.0);
  float row = floor(idx / 8.0);
  vec2 cellUv = (vec2(col, row) + clamp(uv, 0.02, 0.98)) / vec2(8.0, 4.0);
  return texture(plasmaAtlas, cellUv);
}
void main() {
  float p = clamp(progress, 0.0, 0.999);
  float f = p * 31.0;
  float f0 = floor(f);
  float f1 = min(31.0, f0 + 1.0);
  vec4 s0 = samplePlasmaCell(f0, vUv);
  vec4 s1 = samplePlasmaCell(f1, vUv);
  vec4 texel = mix(s0, s1, fract(f));
  float fade = 1.0 - smoothstep(0.76, 1.0, p);
  vec3 col = srgbToLin3(texel.rgb) * tintColor * gain;
  outColor = vec4(col, texel.a * fade);
}`;

/** Paired GLSL + WGSL 8x4 sprite-sheet flipbook burst shader sampling `createFlipbookAtlas("plasma")`. */
export function morphPlasmaSpec(atlas: FlipbookAtlasSpec, tint: Rgb = [1, 1, 1]): CustomSpec {
  return {
    glsl: { vertex: CONTACT_VERTEX, fragment: PLASMA_FRAGMENT },
    wgsl: { vertex: CONTACT_VERTEX_WGSL, fragment: PLASMA_FRAGMENT_WGSL },
    uniforms: {
      plasmaAtlas: { type: "texture2d", value: atlas.texture },
      tintColor: { type: "color3", value: [...tint] },
      progress: { type: "f32", value: 0 },
      gain: { type: "f32", value: 1.1 }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

/* ------------------------------------------------------------------ toned meshes */

/** A mesh plus one linear RGB tone per vertex (multiplied with the program's base colour). */
export interface ToneMesh {
  readonly mesh: MeshData;
  readonly tones: number[];
}

interface Xform { tx?: number; ty?: number; tz?: number; sx?: number; sy?: number; sz?: number; ry?: number; rz?: number }

function xform(m: MeshData, t: Xform): MeshData {
  const { tx = 0, ty = 0, tz = 0, sx = 1, sy = 1, sz = 1, ry = 0, rz = 0 } = t;
  const cy = Math.cos(ry), sy_ = Math.sin(ry), cz = Math.cos(rz), sz_ = Math.sin(rz);
  const out: MeshData = { positions: [], normals: [], uvs: [...m.uvs], indices: [...m.indices] };
  for (let i = 0; i < m.positions.length; i += 3) {
    let x = (m.positions[i] as number) * sx, y = (m.positions[i + 1] as number) * sy, z = (m.positions[i + 2] as number) * sz;
    let nx = (m.normals[i] as number) / sx, ny = (m.normals[i + 1] as number) / sy, nz = (m.normals[i + 2] as number) / sz;
    // roll about z, then yaw about y
    [x, y] = [x * cz - y * sz_, x * sz_ + y * cz];
    [nx, ny] = [nx * cz - ny * sz_, nx * sz_ + ny * cz];
    [x, z] = [x * cy + z * sy_, -x * sy_ + z * cy];
    [nx, nz] = [nx * cy + nz * sy_, -nx * sy_ + nz * cy];
    const n = Math.hypot(nx, ny, nz) || 1;
    out.positions.push(x + tx, y + ty, z + tz);
    out.normals.push(nx / n, ny / n, nz / n);
  }
  return out;
}

function toned(m: MeshData, hex: string | ((x: number, y: number, z: number) => Rgb)): ToneMesh {
  const tones: number[] = [];
  const fixed = typeof hex === "string" ? L(hex) : null;
  for (let i = 0; i < m.positions.length; i += 3) {
    const c = fixed ?? (hex as (x: number, y: number, z: number) => Rgb)(m.positions[i] as number, m.positions[i + 1] as number, m.positions[i + 2] as number);
    tones.push(c[0], c[1], c[2]);
  }
  return { mesh: m, tones };
}

function mergeToned(parts: readonly ToneMesh[]): ToneMesh {
  return { mesh: mergeMeshes(parts.map((p) => p.mesh)), tones: parts.flatMap((p) => p.tones) };
}

/** Open-ended frustum (radius r0 at y0, r1 at y1) with optional caps; smooth side normals. */
function frustumMesh(r0: number, r1: number, y0: number, y1: number, radial: number, caps = true): MeshData {
  const m: MeshData = { positions: [], normals: [], uvs: [], indices: [] };
  const h = y1 - y0, slope = (r0 - r1) / h, nl = Math.hypot(1, slope);
  for (let k = 0; k <= radial; k++) {
    const a = (k / radial) * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
    m.positions.push(r0 * s, y0, r0 * c, r1 * s, y1, r1 * c);
    m.normals.push(s / nl, slope / nl, c / nl, s / nl, slope / nl, c / nl);
    m.uvs.push(k / radial, 0, k / radial, 1);
  }
  for (let k = 0; k < radial; k++) {
    const a = k * 2;
    m.indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  if (caps) {
    for (const [r, y, ny] of [[r1, y1, 1], [r0, y0, -1]] as const) {
      if (r <= 0) continue;
      const centre = m.positions.length / 3;
      m.positions.push(0, y, 0); m.normals.push(0, ny, 0); m.uvs.push(0.5, 0.5);
      for (let k = 0; k <= radial; k++) {
        const a = (k / radial) * Math.PI * 2;
        m.positions.push(r * Math.sin(a), y, r * Math.cos(a)); m.normals.push(0, ny, 0); m.uvs.push(0.5 + 0.5 * Math.sin(a), 0.5 + 0.5 * Math.cos(a));
      }
      for (let k = 0; k < radial; k++) {
        if (ny > 0) m.indices.push(centre, centre + k + 1, centre + k + 2);
        else m.indices.push(centre, centre + k + 2, centre + k + 1);
      }
    }
  }
  return m;
}

/** Torus in the XY plane (ring axis along z): a shape-sorter arch when half of it sits below a grass cap. */
function torusMesh(R: number, r: number, radial: number, tubular: number): MeshData {
  const m: MeshData = { positions: [], normals: [], uvs: [], indices: [] };
  for (let j = 0; j <= radial; j++) {
    const v = (j / radial) * Math.PI * 2;
    for (let i = 0; i <= tubular; i++) {
      const u = (i / tubular) * Math.PI * 2;
      const cx = Math.cos(u) * R, cy = Math.sin(u) * R;
      const nx = Math.cos(u) * Math.cos(v), ny = Math.sin(u) * Math.cos(v), nz = Math.sin(v);
      m.positions.push(cx + nx * r, cy + ny * r, nz * r);
      m.normals.push(nx, ny, nz);
      m.uvs.push(i / tubular, j / radial);
    }
  }
  const row = tubular + 1;
  for (let j = 0; j < radial; j++) {
    for (let i = 0; i < tubular; i++) {
      const a = j * row + i, b = (j + 1) * row + i;
      m.indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return m;
}

/** Deterministic hash for the build-time jitter (no RNG stream involved). */
const jitter = (i: number, salt: number): number => {
  const s = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Rock underside of a floating island: a jagged inverted cone. Rings of vertices with hashed radial jitter, flat
 * per-face normals (faceted low-poly rock), tone banded from sandy top through terracotta to a mauve tip.
 */
function rockMesh(radius: number, depth: number, seed: number): ToneMesh {
  const radial = 11, rings = 4;
  const ringPts: [number, number, number][][] = [];
  for (let j = 0; j <= rings; j++) {
    const f = j / rings;
    const y = -depth * Math.pow(f, 0.9);
    const r = radius * (1 - f) * (1 - f * 0.15) + (j === rings ? 0 : 0.0);
    const pts: [number, number, number][] = [];
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2 + jitter(k + j * 7, seed) * 0.25;
      const rr = j === rings ? 0 : r * (0.82 + jitter(k * 3 + j, seed + 1) * 0.3);
      pts.push([Math.sin(a) * rr, y + (j === 0 ? 0 : (jitter(k + j * 13, seed + 2) - 0.5) * depth * 0.12), Math.cos(a) * rr]);
    }
    ringPts.push(pts);
  }
  const m: MeshData = { positions: [], normals: [], uvs: [], indices: [] };
  const tri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]): void => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const n = Math.hypot(nx, ny, nz) || 1; nx /= n; ny /= n; nz /= n;
    const base = m.positions.length / 3;
    for (const p of [a, b, c]) { m.positions.push(...p); m.normals.push(nx, ny, nz); m.uvs.push(0, 0); }
    m.indices.push(base, base + 1, base + 2);
  };
  for (let j = 0; j < rings; j++) {
    const A = ringPts[j] as [number, number, number][], B = ringPts[j + 1] as [number, number, number][];
    for (let k = 0; k < radial; k++) {
      const k1 = (k + 1) % radial;
      tri(A[k]!, A[k1]!, B[k]!);
      if (j < rings - 1) tri(A[k1]!, B[k1]!, B[k]!);
    }
  }
  const top = L(SCENERY.rockTop), midC = L(SCENERY.rockMid), bot = L(SCENERY.rockBottom);
  return toned(m, (_x, y) => {
    const f = Math.min(1, Math.max(0, -y / depth));
    const a = f < 0.35 ? f / 0.35 : 1, b = f < 0.35 ? 0 : (f - 0.35) / 0.65;
    const c1: Rgb = [top[0] + (midC[0] - top[0]) * a, top[1] + (midC[1] - top[1]) * a, top[2] + (midC[2] - top[2]) * a];
    return [c1[0] + (bot[0] - c1[0]) * b, c1[1] + (bot[1] - c1[1]) * b, c1[2] + (bot[2] - c1[2]) * b];
  });
}

/** Grass cap: a slightly domed disc with a soft rounded lip, plus a thin earth band under it. */
function grassCap(radius: number, seed: number): ToneMesh {
  const grass = SCENERY.grass[seed % SCENERY.grass.length] as string;
  const lip = frustumMesh(radius * 1.02, radius * 0.97, -0.35, 0.18, 18, false);
  const dome = xform(sphereMesh(1, 18, 5), { sx: radius * 0.97, sy: 0.32, sz: radius * 0.97, ty: 0.12 });
  const earth = frustumMesh(radius * 0.98, radius * 1.02, -0.7, -0.33, 18, false);
  return mergeToned([toned(dome, grass), toned(lip, grass), toned(earth, SCENERY.rockTop)]);
}

function sculptedTree(x: number, z: number, h: number, crown: string, scale = 1, conifer = false, seed = 11): ToneMesh {
  const parts = sculptedParallaxTreeParts(x, z, h, scale, conifer, seed);
  return mergeToned([toned(parts.trunk as MeshData, SCENERY.trunk), toned(parts.crown as MeshData, crown)]);
}

function turret(x: number, z: number, h: number, wall: string, roof: string): ToneMesh {
  const parts = sculptedParallaxTurretParts(x, z, h);
  const door = xform(boxMesh(0.36, 0.6, 0.1), { tx: x, ty: 0.3, tz: z + 0.72 });
  return mergeToned([
    toned(parts.wall as MeshData, wall),
    toned(parts.band as MeshData, SCENERY.cream),
    toned(parts.roof as MeshData, roof),
    toned(parts.finial as MeshData, "#f6cf7a"),
    toned(door, "#6a4a5a")
  ]);
}

export type IslandVariant = "monument" | "grove" | "arch" | "turret" | "islet";

/** One floating island as a single toned mesh (unit-ish scale: cap radius 3). */
export function islandMesh(variant: IslandVariant, seed: number): ToneMesh {
  const R = variant === "islet" ? 1.8 : 3;
  const parts: ToneMesh[] = [rockMesh(R * 1.02, R * 1.5, seed), grassCap(R, seed)];
  const toy = (i: number): string => SCENERY.toys[(i + seed) % 3] as string;
  const pastel = (i: number): string => SCENERY.pastels[(i + seed) % SCENERY.pastels.length] as string;
  const crown = (i: number): string => SCENERY.crowns[(i + seed) % SCENERY.crowns.length] as string;
  if (variant === "monument") {
    parts.push(toned(xform(boxMesh(1.7, 1.7, 1.7), { ty: 0.95, ry: 0.5 }), toy(1)));
    parts.push(toned(sphereMesh(0.9, 14, 10, 0, 2.7, 0), toy(0)));
    parts.push(toned(xform(coneMesh(0.75, 1.4, 4, 0), { tx: 1.7, ty: 0.75, tz: 0.8, ry: 0.3 }), toy(2)));
    parts.push(toned(xform(hexPrismClusterRaw(0.55, seed + 7) as MeshData, { tx: 0.95, ty: 0.12, tz: -1.55 }), pastel(1)));
    parts.push(sculptedTree(-1.8, 0.6, 1.45, crown(0), 1, true, seed + 3));
    parts.push(sculptedTree(-1.0, -1.7, 1.15, crown(1), 0.85, false, seed + 9));
  } else if (variant === "grove") {
    parts.push(sculptedTree(0, 0, 1.85, crown(0), 1.2, true, seed + 5));
    parts.push(sculptedTree(1.6, 0.9, 1.35, crown(1), 1, false, seed + 11));
    parts.push(sculptedTree(-1.5, 1.0, 1.15, crown(2), 0.88, true, seed + 17));
    parts.push(sculptedTree(-0.6, -1.7, 1.4, crown(3), 0.95, false, seed + 23));
    parts.push(toned(xform(hexPrismClusterRaw(0.5, seed + 13) as MeshData, { tx: 1.4, ty: 0.14, tz: -1.2 }), toy(0)));
    parts.push(toned(xform(boxMesh(0.7, 0.7, 0.7), { tx: 2.0, ty: 0.45, tz: -0.2, ry: 0.7 }), toy(1)));
  } else if (variant === "arch") {
    parts.push(toned(xform(torusMesh(1.6, 0.42, 8, 24), { ty: 0.3 }), pastel(0)));
    parts.push(toned(xform(boxMesh(1.0, 1.0, 1.0), { tx: 1.9, ty: 0.6, tz: 1.0, ry: 0.4 }), toy(1)));
    parts.push(toned(xform(hexPrismClusterRaw(0.62, seed + 19) as MeshData, { tx: -2.0, ty: 0.16, tz: 0.9 }), toy(0)));
    parts.push(toned(xform(coneMesh(0.6, 1.2, 4, 0), { tx: -1.2, ty: 0.7, tz: -1.6 }), toy(2)));
    parts.push(sculptedTree(1.2, -1.6, 1.25, crown(2), 0.92, true, seed + 29));
  } else if (variant === "turret") {
    parts.push(turret(0, -0.3, 2.6, SCENERY.cream, toy(2)));
    parts.push(turret(1.6, 1.0, 1.5, pastel(1), toy(0)));
    parts.push(sculptedTree(-1.7, 0.9, 1.35, crown(1), 1, false, seed + 31));
    parts.push(toned(xform(boxMesh(0.8, 0.8, 0.8), { tx: -1.2, ty: 0.5, tz: -1.6, ry: 0.3 }), toy(1)));
  } else {
    parts.push(sculptedTree(0.2, 0.1, 1.15, crown(0), 0.92, true, seed + 37));
    parts.push(toned(xform(hexPrismClusterRaw(0.45, seed + 41) as MeshData, { tx: -0.8, ty: 0.12, tz: 0.5 }), toy(seed)));
  }
  return mergeToned(parts);
}

/** A pastel puff cloud: five squashed spheres, flat-bottomed. */
export function puffMesh(seed: number, widthSegments = 12, heightSegments = 8): ToneMesh {
  const parts: MeshData[] = [];
  const n = 5;
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 1.5 + (jitter(i, seed) - 0.5) * 0.8;
    const r = 1.2 + jitter(i, seed + 3) * 1.1 - Math.abs(i - (n - 1) / 2) * 0.25;
    parts.push(sphereMesh(r, widthSegments, heightSegments, x, r * 0.35, (jitter(i, seed + 5) - 0.5) * 1.2));
  }
  const m = mergeMeshes(parts);
  for (let i = 1; i < m.positions.length; i += 3) m.positions[i] = Math.max(-0.1, m.positions[i] as number);
  const top = L(SCENERY.cloudTop), shade = L(SCENERY.cloudShade);
  return toned(m, (_x, y) => {
    const f = Math.min(1, Math.max(0, y / 1.4));
    return [shade[0] + (top[0] - shade[0]) * f, shade[1] + (top[1] - shade[1]) * f, shade[2] + (top[2] - shade[2]) * f];
  });
}

/** A tile of the cloud sea: many low puffs over `w` x `d`, tops lit, undersides lavender. */
export function cloudSeaTile(w: number, d: number, seed: number): ToneMesh {
  const parts: ToneMesh[] = [];
  const count = 46;
  for (let i = 0; i < count; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    // keep the strip under the road thinner so the pillars read, fill the flanks
    const x = side * (3 + Math.pow(jitter(i, seed), 0.8) * (w / 2 - 3));
    const z = (jitter(i, seed + 9) - 0.5) * d;
    const s = 2.2 + jitter(i, seed + 4) * 2.6;
    const p = puffMesh(seed * 31 + i, 10, 7);
    parts.push({ mesh: xform(p.mesh, { tx: x, tz: z, sx: s, sy: s * 0.55, sz: s, ry: jitter(i, seed + 7) * 6.28 }), tones: p.tones });
  }
  return mergeToned(parts);
}

/** Candy pillar holding the sky bridge: cream column with coral bands, flared capital and a cloud-wrapped foot. */
export function pillarMesh(): ToneMesh {
  const parts: ToneMesh[] = [];
  parts.push(toned(frustumMesh(1.0, 0.75, -26, -1.2, 18, false), SCENERY.cream));
  for (let i = 0; i < 6; i++) parts.push(toned(frustumMesh(0.98 - i * 0.01 + 0.06, 0.95 - i * 0.01 + 0.06, -3.2 - i * 3.6, -2.6 - i * 3.6, 18, false), i % 2 === 0 ? SCENERY.coral : SCENERY.mint));
  parts.push(toned(frustumMesh(0.78, 1.5, -1.6, -0.75, 18, true), SCENERY.cream));
  return mergeToned(parts);
}

/**
 * Road skirt: the bridge deck's side fascia (below the road surface) and a raised curb each side, as one long static
 * strip from `zNear` to `zFar`. Candy stripes come from the stripe program (world z), and the node only shifts by the
 * road scroll modulo the stripe period, so the stripes travel with the road without per-segment geometry.
 */
export const SKIRT_DIMS = { depth: 0.75, curbWidth: 0.32, curbHeight: 0.16, zNear: 24, zFar: -232, period: 4 } as const;

export function skirtMesh(): MeshData {
  const w = ROAD_DIMS.width, { depth, curbWidth, curbHeight, zNear, zFar } = SKIRT_DIMS;
  const len = zNear - zFar, cz = (zNear + zFar) / 2;
  const curbX = w / 2 + curbWidth / 2;
  return mergeMeshes([
    boxMesh(w + curbWidth * 2, depth, len, 0, -depth / 2 - 0.02, cz),
    boxMesh(curbWidth, curbHeight, len, -curbX, curbHeight / 2 - 0.02, cz),
    boxMesh(curbWidth, curbHeight, len, curbX, curbHeight / 2 - 0.02, cz)
  ]);
}

/** Contact band in front of each wall cell foot (uv.y 0 at the wall). */
export function wallContactMesh(width: number, depth: number): MeshData {
  const q = groundQuad(width, depth, 0, depth / 2);
  return q;
}

/* ------------------------------------------------------------------ layout */

export interface ScenePiece {
  readonly id: string;
  readonly variant: IslandVariant | "puff";
  readonly layer: 0 | 1 | 2;
  readonly x: number;
  readonly y: number;
  readonly z0: number;
  readonly scale: number;
  readonly yaw: number;
}

/** Parallax factor per layer (fraction of the road scroll), loop span and near / far bounds. */
export const LAYERS = [
  { k: 0.55, span: 190, near: 24 },
  { k: 0.3, span: 230, near: 30 },
  { k: 0.12, span: 300, near: 40 }
] as const;

const VARIANTS: readonly IslandVariant[] = ["monument", "grove", "arch", "turret", "islet", "grove", "monument", "turret", "arch", "islet"];

export const PIECES: readonly ScenePiece[] = (() => {
  const out: ScenePiece[] = [];
  const counts = [12, 9, 7];
  for (let layer = 0 as 0 | 1 | 2; layer < 3; layer = (layer + 1) as 0 | 1 | 2) {
    const n = counts[layer] as number, span = LAYERS[layer].span;
    for (let i = 0; i < n; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const variant = VARIANTS[(i * 3 + layer * 2) % VARIANTS.length] as IslandVariant;
      const near = layer === 0;
      const x = side * (near ? 13 + jitter(i, 21) * 9 : layer === 1 ? 30 + jitter(i, 22) * 16 : 60 + jitter(i, 23) * 40);
      const y = near ? -2.5 + jitter(i, 24) * 5 : layer === 1 ? -4 + jitter(i, 25) * 10 : -2 + jitter(i, 26) * 18;
      const scale = (near ? 1.0 + jitter(i, 27) * 0.5 : layer === 1 ? 1.8 + jitter(i, 28) * 0.9 : 3.2 + jitter(i, 29) * 2.2) * (variant === "islet" ? 1.1 : 1);
      out.push({ id: `isle-${layer}-${i}`, variant, layer, x, y, z0: (i / n) * span + jitter(i, 30 + layer) * (span / n) * 0.6, scale, yaw: jitter(i, 31) * Math.PI * 2 });
    }
  }
  // Drifting puff clouds at and above road height, near and mid layer.
  for (let i = 0; i < 10; i++) {
    const layer = (i < 6 ? 0 : 1) as 0 | 1;
    const side = i % 2 === 0 ? 1 : -1;
    out.push({
      id: `puff-${i}`, variant: "puff", layer,
      x: side * (layer === 0 ? 15 + jitter(i, 41) * 12 : 28 + jitter(i, 42) * 20),
      y: layer === 0 ? 7 + jitter(i, 43) * 8 : 11 + jitter(i, 44) * 12,
      z0: (i / 10) * LAYERS[layer].span + jitter(i, 45) * 12,
      scale: layer === 0 ? 0.6 + jitter(i, 46) * 0.5 : 1.1 + jitter(i, 47) * 0.8,
      yaw: jitter(i, 48) * 0.6 - 0.3
    });
  }
  return out;
})();

/** Drift speed of the backdrop at parallax 1 (units per second, about the road's mean speed). */
export const DRIFT_SPEED = 20;

/** World z of a piece at clock `t` (the drift program's formula on the CPU, for tests and tooling). */
export function pieceZ(p: ScenePiece, t: number): number {
  const { k, span, near } = LAYERS[p.layer];
  const far = near - span;
  return ((((p.z0 + t * DRIFT_SPEED * k) % span) + span) % span) + far;
}

/* ------------------------------------------------------------------ landmark backdrop dressing */

export interface BackdropPiece {
  readonly id: string;
  readonly kind: "toyCastleIsland" | "toyBlockTower";
  readonly layer: 0 | 1;
  readonly x: number;
  readonly y: number;
  readonly z0: number;
  /** `targetMaxDimension` of the model. */
  readonly size: number;
  readonly yaw: number;
  /** Idle yaw spin (rad/s) and bob amplitude; both off under reduced motion. */
  readonly spin: number;
  readonly bob: number;
}

export const BACKDROP_PIECES: readonly BackdropPiece[] = [
  { id: "backdrop-castle-0", kind: "toyCastleIsland", layer: 0, x: -25, y: -1.2, z0: 34, size: 9.5, yaw: 0.6, spin: 0.05, bob: 0.4 },
  { id: "backdrop-castle-1", kind: "toyCastleIsland", layer: 0, x: 26, y: -0.6, z0: 99, size: 10, yaw: -0.9, spin: -0.04, bob: 0.4 },
  { id: "backdrop-castle-2", kind: "toyCastleIsland", layer: 0, x: -27, y: -0.2, z0: 162, size: 10.5, yaw: 2.2, spin: 0.05, bob: 0.4 },
  { id: "backdrop-tower-0", kind: "toyBlockTower", layer: 1, x: 40, y: -8, z0: 22, size: 26, yaw: 0.4, spin: 0, bob: 0 },
  { id: "backdrop-tower-1", kind: "toyBlockTower", layer: 1, x: -44, y: -7, z0: 104, size: 28, yaw: -0.5, spin: 0, bob: 0 },
  { id: "backdrop-tower-2", kind: "toyBlockTower", layer: 1, x: 47, y: -9, z0: 181, size: 24, yaw: 1.1, spin: 0, bob: 0 }
];

/** Pose of a landmark piece at clock `t`: same wrap and far-end grow-in as the GPU drift program, CPU side. */
export function backdropPose(p: BackdropPiece, t: number, reduced: boolean) {
  const { k, span, near } = LAYERS[p.layer];
  const far = near - span;
  const z = ((((p.z0 + t * DRIFT_SPEED * k) % span) + span) % span) + far;
  const g = Math.min(1, Math.max(0, (z - far) / 24));
  const idle = reduced ? 0 : t;
  return {
    x: p.x, y: p.y + Math.sin(idle * 0.7 + p.z0) * p.bob, z,
    yaw: p.yaw + idle * p.spin,
    // Parked at a tiny positive scale (never hidden) while it grows in at the far end.
    scale: Math.max(0.001, g * g * (3 - 2 * g))
  };
}

/**
 * What a portrait frame changes in the scenery (flash safety, WCAG 2.3.1); other frames stay as they are. There the islands stand
 * right beside the walls. With every change of lane they swept dark across the pale sky, and the bright walls followed them.
 * `paler`: how far the islands are lifted towards white; they keep their hue. `wall`: factor on the colour of the walls, about 0.91
 * of their brightness on screen. Darker walls (0.75) would be calmer still, but the red and blue outlines then stood out too little.
 * The brown rock under the islands hung down beside the walls and still flashed: there it keeps `depth` of its length and is
 * lifted by `rockPaler` instead.
 */
export const PORTRAIT_CALM = { paler: 0.4, rockPaler: 0.7, depth: 0.4, wall: 0.85 } as const;
/**
 * Other frames lift only the browns, rock and trunks, by `paler`: tones whose strongest channel is a red below this (linear). Dark
 * brown against the pale sky flashed at the side of the picture with every change of lane. Toys, crowns, grass and clouds keep theirs.
 */
export const BROWN_BELOW = 0.75;

/**
 * Drift vertex program: every piece of a layer lives in one static mesh (no runtime node, so nothing is snapshotted or
 * uploaded per frame). Per-vertex `drift` = (z0, speed, span, far) and `anchor` = (x, y, bob phase, bob amplitude).
 */
const DRIFT_VERTEX = /* glsl */ `
in vec3 tone;
in vec4 drift;
in vec4 anchor;
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
out vec3 vTone;
void main() {
  vUv = uv;
  float portrait = abs(projectionMatrix[0][0]) > abs(projectionMatrix[1][1]) ? 1.0 : 0.0;
  vec3 local = position - vec3(anchor.xy, 0.0);
  float under = step(local.y, 0.0);
  // red is the strongest channel of rock, not of grass or cloud
  float reddest = step(tone.g, tone.r) * step(tone.b, tone.r);
  float rock = under * reddest;
  float brown = reddest * (1.0 - step(${BROWN_BELOW.toFixed(2)}, tone.r));
  // PORTRAIT_CALM: first the colour itself up to a full channel, then the rest from white. Browns everywhere, the rest only where the frame is higher than wide.
  float light = max(dot(tone, vec3(0.2126, 0.7152, 0.0722)), 0.0001);
  float wanted = mix(light, 1.0, mix(${PORTRAIT_CALM.paler.toFixed(1)}, ${PORTRAIT_CALM.rockPaler.toFixed(1)}, rock * portrait));
  vec3 strong = tone * min(wanted / light, max(1.0, 1.0 / max(max(tone.r, max(tone.g, tone.b)), 0.0001)));
  float strongLight = dot(strong, vec3(0.2126, 0.7152, 0.0722));
  float white = clamp((wanted - strongLight) / max(1.0 - strongLight, 0.001), 0.0, 1.0);
  vTone = mix(tone, mix(strong, vec3(1.0), white), max(portrait, brown));
  local.y *= mix(1.0, ${PORTRAIT_CALM.depth.toFixed(1)}, under * portrait);
  float z = mod(drift.x + uTime * drift.y, drift.z) + drift.w;
  float grow = smoothstep(drift.w, drift.w + 24.0, z);
  vec3 p = vec3(anchor.xy, 0.0) + local * max(grow, 0.001);
  p.z += z;
  p.y += sin(uTime * 0.7 + anchor.z) * anchor.w;
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

export function driftSpec(rim: number): CustomSpec {
  const base = toyToonSpec([1, 1, 1], { tone: true, rim, clearcoat: 0.24 });
  return { ...base, glsl: { vertex: DRIFT_VERTEX, fragment: base.glsl!.fragment }, wgsl: { vertex: DRIFT_VERTEX_WGSL, fragment: base.wgsl!.fragment } } as CustomSpec;
}

/** One parallax layer's pieces merged into a single static mesh with the drift attributes. */
export function layerGeometry(layer: 0 | 1 | 2) {
  const { k, span, near } = LAYERS[layer];
  const far = near - span;
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [], tones: number[] = [], drift: number[] = [], anchor: number[] = [];
  for (const piece of PIECES) {
    if (piece.layer !== layer) continue;
    const t = piece.variant === "puff" ? puffMesh(piece.z0 | 0) : islandMesh(piece.variant, Math.round(piece.z0) % 7);
    const m = xform(t.mesh, { sx: piece.scale, sy: piece.scale, sz: piece.scale, ry: piece.yaw, tx: piece.x, ty: piece.y });
    const base = positions.length / 3;
    positions.push(...m.positions); normals.push(...m.normals); uvs.push(...m.uvs); tones.push(...t.tones);
    for (const i of m.indices) indices.push(base + i);
    const amp = piece.variant === "puff" ? 0.35 : 0.3 * piece.scale;
    for (let v = 0; v < m.positions.length / 3; v++) {
      drift.push(piece.z0, DRIFT_SPEED * k, span, far);
      anchor.push(piece.x, piece.y, piece.z0, amp);
    }
  }
  return geometry.dynamic({
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices),
    bounds: { min: [-1e4, -1e3, -1e4], max: [1e4, 1e3, 1e4] },
    attributes: {
      tone: { itemSize: 3, data: Float32Array.from(tones) },
      drift: { itemSize: 4, data: Float32Array.from(drift) },
      anchor: { itemSize: 4, data: Float32Array.from(anchor) }
    }
  });
}

/** All three parallax island/cloud layers merged into a single GPU-drifted draw call. */
export function mergedParallaxLayersGeometry() {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [], tones: number[] = [], drift: number[] = [], anchor: number[] = [];
  for (const piece of PIECES) {
    const { k, span, near } = LAYERS[piece.layer];
    const far = near - span;
    const t = piece.variant === "puff" ? puffMesh(piece.z0 | 0) : islandMesh(piece.variant, Math.round(piece.z0) % 7);
    const m = xform(t.mesh, { sx: piece.scale, sy: piece.scale, sz: piece.scale, ry: piece.yaw, tx: piece.x, ty: piece.y });
    const base = positions.length / 3;
    positions.push(...m.positions); normals.push(...m.normals); uvs.push(...m.uvs); tones.push(...t.tones);
    for (const i of m.indices) indices.push(base + i);
    const amp = piece.variant === "puff" ? 0.35 : 0.3 * piece.scale;
    for (let v = 0; v < m.positions.length / 3; v++) {
      drift.push(piece.z0, DRIFT_SPEED * k, span, far);
      anchor.push(piece.x, piece.y, piece.z0, amp);
    }
  }
  return geometry.dynamic({
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices),
    bounds: { min: [-1e4, -1e3, -1e4], max: [1e4, 1e3, 1e4] },
    attributes: {
      tone: { itemSize: 3, data: Float32Array.from(tones) },
      drift: { itemSize: 4, data: Float32Array.from(drift) },
      anchor: { itemSize: 4, data: Float32Array.from(anchor) }
    }
  });
}

/** All `SEA_TILE.count` cloud-sea tiles pre-merged into a single static draw call (`castShadow: false`). */
export function mergedCloudSeaGeometry() {
  const parts: ToneMesh[] = [];
  const baseTile = cloudSeaTile(SEA_TILE.w, SEA_TILE.d, 3);
  for (let i = 0; i < SEA_TILE.count; i++) {
    const t = i === 0 ? baseTile : cloudSeaTile(SEA_TILE.w, SEA_TILE.d, 3 + i);
    const tz = SEA_TILE.d * 0.6 - (i + 0.5) * SEA_TILE.d;
    parts.push({ mesh: xform(t.mesh, { ty: SEA_TILE.y, tz }), tones: t.tones });
  }
  return tonedGeometry(mergeToned(parts));
}

export const PILLAR_SPACING = 52;
export const PILLAR_COUNT = 9;
/**
 * Every third pair of pillars is shown, evenly spaced. They pass right beside the walls and flickered (WCAG 2.3.1); the outlines
 * on the walls need that margin.
 */
export const PILLAR_STEP = 3;
export const SEA_TILE = { w: 360, d: 120, count: 3, y: -21 } as const;

/** Every scenery program (for the GLSL compile and WGSL twin tests). */
export function sceneryProgramSpecs(): readonly { readonly name: string; readonly spec: CustomSpec }[] {
  return [
    { name: "toy-sky", spec: toySkySpec() },
    { name: "toy-toon", spec: toyToonSpec([1, 1, 1]) },
    { name: "toy-toon-tone", spec: toyToonSpec([1, 1, 1], { tone: true }) },
    { name: "toy-runway-gloss", spec: toyToonSpec([1, 1, 1], { tone: true, receiveShadow: true, relief: [3, 2], runwayGloss: true }) },
    { name: "toy-toon-stripes", spec: toyToonSpec([1, 1, 1], { stripes: [[1, 0, 0], [1, 1, 1], 4] }) },
    { name: "dichroic-gate", spec: dichroicGateSpec([0.85, 0.85, 0.9]) },
    { name: "crystal-pickup", spec: crystalPickupSpec() },
    { name: "liquid-metal-pulse", spec: liquidMetalPulseSpec() },
    { name: "contact", spec: contactSpec() },
    { name: "drift", spec: driftSpec(0.2) }
  ];
}

/** `geometry.dynamic` spec from a toned mesh (static after mount; the node transform moves it). */
export function tonedGeometry(t: ToneMesh) {
  return geometry.dynamic({
    positions: Float32Array.from(t.mesh.positions), normals: Float32Array.from(t.mesh.normals),
    uvs: Float32Array.from(t.mesh.uvs), indices: Uint32Array.from(t.mesh.indices),
    attributes: { tone: { itemSize: 3, data: Float32Array.from(t.tones) } }
  });
}

export const toyMaterial = (base: Rgb, options?: ToyToonOptions) => material.custom(toyToonSpec(base, options));
