/**
 * Splat world on the public `@aura3d/engine` surface: custom toon & liquid-lacquer shaders (`material.custom`),
 * `geometry.dynamic` batches (`meshes.ts`), `texture.canvas` procedural paint maps, and per-frame runtime-node updates
 * driven from `SplatRushSim`.
 *
 * Draw calls and uploads (C9, C10): every pooled entity kind is one merged `geometry.dynamic` batch (deck, rails, lane
 * marks, gates, gate curtains, gate symbols, splatters, particles, clouds, streaks) instead of one node per entity. Road
 * entities (segments, gates, splatters) live in a scrolling frame: a road entity's z minus `sim.scroll` never changes, so
 * its vertices are written once when it appears and the batch node is moved by the scroll each frame. Clouds do the same
 * with `sim.cloudDrift`. Only particles and streaks are rewritten per frame, and only the dirty vertex range uploads.
 */
import { camera, effects, geometry, material, scene, sky, texture, type AuraApp, type AuraSkyGradientOptions } from "@aura3d/engine";
import { CORRIDOR_BOUNDS, gradientSkyOptions, type SkyStop } from "../shared/runner-kit";
import { blobMesh, coneMesh, curbRailMesh, cylinderMesh, mergeMeshes, sphereMesh, trackChevronMesh, transformMesh, type MeshData } from "./meshes";
import { BAR_Y, GATE_SCALE, gantryCurtainMesh, gantryGateMeshes, gantryShadowMesh, gantrySide, type GantrySide } from "./gateGantry";
import { buildCarnivalInkHazardMesh, buildPaintRollerCollarMesh } from "./art/proceduralModels";
import { HERO_RUNNER_BODY_ID, HERO_RUNNER_ID, IdolPool, heroRunnerBodyNode, heroRunnerNode, idolInstancedNode, runnerPlant, runnerWorld } from "./idol";
import { runnerPose } from "./runnerRig";
import { loadIdolHumanoid, type HumanoidDriver } from "@aura3d/engine/animation";
import { SPLAT_IDOL_ASSETS } from "../../apps/showcase-splat-rush-port/src/idol-assets";
import { PaintTrail, paintTrailMesh } from "./paintTrail";
import { createRoadPaint } from "../shared/road-fx";
import { detectSplashTier } from "../shared/liquid-splash";
import { SYMBOL_FOR_COLOR, symbolMesh, type SymbolKind } from "./symbols";
import { COLORS, CONFIG, POOL, curve, type Gate, type Segment, type SplatRushSim, type Splatter } from "./sim";
import { gateSquash, gateMatched, type Shown } from "./presentation";
import { BACKDROP_KEY_ID, BACKDROP_KEY_SCALE, PAINT_POT_PIECES, PIECES, addBackdrop, backdropPose, updateBackdrop } from "./backdrop";
import { addPickups, hidePickups, pickupNodeIds, updatePickups } from "./pickups";
import {
  CARNIVAL_CLOUD_FRAGMENT, CARNIVAL_CURTAIN_FRAGMENT, CARNIVAL_DROPLETS_FRAGMENT, CARNIVAL_DROPLETS_VERTEX,
  CARNIVAL_GATE_VERTEX, CARNIVAL_INK_FRAGMENT, CARNIVAL_SEA_FRAGMENT, CARNIVAL_SHOCKWAVE_FRAGMENT,
  CARNIVAL_SHOCKWAVE_VERTEX, CARNIVAL_SKY_FRAGMENT, CARNIVAL_TONE_VERTEX, CARNIVAL_VERTEX, FLAT_FRAGMENT,
  FLAT_TONE_FRAGMENT, FLAT_TONE_VERTEX, FLAT_VERTEX, GATE_SHADOW_FRAGMENT, SHADOW_FRAGMENT, SHADOW_VERTEX,
  SKY_VERTEX, TOON_TONE_VERTEX, TOON_VERTEX, carnivalToonFragment, toonFragment
} from "./shaders";
import {
  CARNIVAL_CLOUD_FRAGMENT_WGSL, CARNIVAL_CURTAIN_FRAGMENT_WGSL, CARNIVAL_DROPLETS_FRAGMENT_WGSL,
  CARNIVAL_DROPLETS_VERTEX_WGSL, CARNIVAL_INK_FRAGMENT_WGSL, CARNIVAL_SEA_FRAGMENT_WGSL,
  CARNIVAL_SHOCKWAVE_FRAGMENT_WGSL, CARNIVAL_SHOCKWAVE_VERTEX_WGSL, CARNIVAL_SKY_FRAGMENT_WGSL, FLAT_FRAGMENT_WGSL,
  FLAT_TONE_FRAGMENT_WGSL, FLAT_TONE_VERTEX_WGSL, FLAT_VERTEX_WGSL, GATE_SHADOW_FRAGMENT_WGSL, SHADOW_FRAGMENT_WGSL,
  SHADOW_VERTEX_WGSL, SKY_VERTEX_WGSL, carnivalToonFragmentWgsl, carnivalVertexWgsl, toonFragmentWgsl, toonVertexWgsl
} from "./shaders-wgsl";
import { LOOKS, hexToLinear, sunDirection, timeOfDay, timeOfDayKey, type SplatLook, type TimeOfDay } from "./look";
import { createInkFlipbook, createRippleFlipbook, createSparksFlipbook } from "./vfx3d";
import { labCameraOptions, readLabFlags } from "../shared/lab-flags";

/** 5.7.2 texel-locked shadow config centered ahead of the rolling ball (`backdrop.ts` key light). */
export const splatKeyShadow = (ballZ = 0) => ({
  softness: 1.8,
  fit: { center: [0, 0, ballZ - 12] as [number, number, number], extent: 16, depth: 45 }
});

type Rgb = readonly [number, number, number];
type Scene = ReturnType<typeof scene>;
type TextureHandle = ReturnType<typeof texture.canvas>;
type NodeHandle = ReturnType<AuraApp["nodes"]["require"]>;

const f32 = (a: readonly number[]): Float32Array => Float32Array.from(a);

export const hexLinear = (hex: string): Rgb => {
  const v = parseInt(hex.slice(1), 16);
  const lin = (c: number): number => {
    const s = c / 255;
    return s < 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [lin((v >> 16) & 255), lin((v >> 8) & 255), lin(v & 255)];
};

const hslToLinear = (h: number, s: number, l: number): Rgb => {
  const k = (n: number): number => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const lin = (c: number): number => (c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [lin(f(0)), lin(f(8)), lin(f(4))];
};

type CustomSpec = Parameters<typeof material.custom>[0];

export const toonSpec = (base: Rgb, map?: TextureHandle, emissive: Rgb = [0, 0, 0], tone = false): CustomSpec => ({
  glsl: { vertex: tone ? TOON_TONE_VERTEX : TOON_VERTEX, fragment: toonFragment(map !== undefined, tone) },
  wgsl: { vertex: toonVertexWgsl(tone), fragment: toonFragmentWgsl(map !== undefined, tone) },
  uniforms: {
    baseColor: { type: "color3", value: [...base] },
    emissive: { type: "color3", value: [...emissive] },
    alpha: { type: "f32", value: 1 },
    ...(map ? { map: { type: "texture2d" as const, value: map } } : {})
  },
  side: "double"
});

export const flatSpec = (base: Rgb, alpha: number, tone = false): CustomSpec => ({
  glsl: tone ? { vertex: FLAT_TONE_VERTEX, fragment: FLAT_TONE_FRAGMENT } : { vertex: FLAT_VERTEX, fragment: FLAT_FRAGMENT },
  wgsl: tone ? { vertex: FLAT_TONE_VERTEX_WGSL, fragment: FLAT_TONE_FRAGMENT_WGSL } : { vertex: FLAT_VERTEX_WGSL, fragment: FLAT_FRAGMENT_WGSL },
  uniforms: { baseColor: { type: "color3", value: [...base] }, alpha: { type: "f32", value: alpha } },
  transparent: true,
  depthWrite: false,
  side: "double"
});

export const shadowSpec = (): CustomSpec => ({
  glsl: { vertex: SHADOW_VERTEX, fragment: SHADOW_FRAGMENT },
  wgsl: { vertex: SHADOW_VERTEX_WGSL, fragment: SHADOW_FRAGMENT_WGSL },
  uniforms: { baseColor: { type: "color3", value: [0.02, 0.02, 0.05] }, alpha: { type: "f32", value: 0.3 } },
  transparent: true,
  depthWrite: false,
  side: "double"
});

/** The original's 2x512 vertical canvas gradient sky (canvas v: 0 at the top of the sky). */
export const DAY_SKY_STOPS: readonly SkyStop[] = [
  { t: 0, hex: "#1773c0" },
  { t: 0.45, hex: "#3fb0e6" },
  { t: 0.75, hex: "#79cef0" },
  { t: 1, hex: "#a9e0f7" }
];

/**
 * 5.7.0: the original look's day sky is the engine's `sky.gradient` (stylised profile), the same colours as the
 * 5.6 custom dome program within 1/255 (tests/unit/sky/game-sky-migration-parity.test.ts).
 */
export const daySkyOptions = (): AuraSkyGradientOptions => ({ ...gradientSkyOptions(DAY_SKY_STOPS), name: "sky" });

/* ---------------------------------------------------------------- GU47 carnival programs (look.ts drives every value) */

type Uniforms = Record<string, { readonly type: "vec3" | "vec2" | "color3" | "f32"; readonly value: number | number[] }>;
/** Writes every uniform of a carnival uniform block on one node. */
const writeUniforms = (h: NodeHandle, block: Uniforms): void => {
  for (const [name, u] of Object.entries(block)) h.setUniform?.(name, u.value);
};
const scale3 = (c: Rgb, k: number): number[] => [c[0] * k, c[1] * k, c[2] * k];

/** Light, rim and haze uniforms of the carnival toon programs at one time of day (CR-L1, CR-L2, CR-S3). */
export function carnivalLightUniforms(look: SplatLook, tod: TimeOfDay): Uniforms {
  const t = look.toon;
  if (!t) throw new Error("splat-rush-port: carnival uniforms need a toon row");
  const b = t.bounceDirection, bl = Math.hypot(b[0], b[1], b[2]) || 1;
  return {
    crSunDir: { type: "vec3", value: [...tod.sunDirection] },
    crSunColor: { type: "color3", value: scale3(tod.sunColor, tod.sunIntensity) },
    crSkyFill: { type: "color3", value: scale3(tod.skyFill, t.fillIntensity) },
    crGround: { type: "color3", value: scale3(hexToLinear(t.ground), t.fillIntensity) },
    crBounce: { type: "color3", value: scale3(tod.bounce, t.bounceIntensity) },
    crBounceDir: { type: "vec3", value: [b[0] / bl, b[1] / bl, b[2] / bl] },
    crRim: { type: "color3", value: scale3(hexToLinear(t.rim.color), t.rim.intensity) },
    crRimThreshold: { type: "f32", value: t.rim.threshold },
    crFogColor: { type: "color3", value: [...tod.horizon] },
    crFogDensity: { type: "f32", value: t.fogDensity },
    crEnvTop: { type: "color3", value: [...tod.upper] },
    crEnvRose: { type: "color3", value: [...tod.rose] }
  };
}

export interface CarnivalSurface {
  readonly map?: TextureHandle;
  readonly emissive?: Rgb;
  readonly tone?: boolean;
  /** CR-M1 wet-paint gloss (0 = matte). */
  readonly gloss?: number;
  /** CR-M1 seconds a splatter stays wet (0 = always wet). */
  readonly drySeconds?: number;
  /** CR-M2 painted-canvas pattern (deck only). */
  readonly canvas?: readonly [number, number];
  /** CR-AN1 drip wobble vertex (gates only; needs `tone`). */
  readonly wobble?: boolean;
  /** GU47 phase 3 contact darkening where the prop meets the deck (ball, rails, gates, bunting). */
  readonly contact?: boolean;
  /** GU47 phase 3 sky reflection on (default); off on flat splatters, whose reflected ray hits the warm band and shifts the player colour. */
  readonly reflect?: boolean;
  /** GU47 phase 4 enamel dome reflection strength (0 = none). */
  readonly env?: number;
  /** GU47 phase 4 lacquered-deck planar reflection of the gates and ball (deck only). */
  readonly mirror?: boolean;
  /** Smooth subpixel `fwidth`-antialiased cel ink silhouette contour threshold (0 = off). */
  readonly ink?: number;
  /** 5.7.1 clearcoat dielectric lacquer gloss (`clearcoat: 1.0, clearcoatRoughness: 0.06` on ball & gate arches). */
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
  /** Close to the camera the surface fades towards this colour by this share: rows of small bright things pass there
   *  several times a second, a flashing hazard at full contrast (WCAG 2.3.1). */
  readonly near?: readonly [Rgb, number];
}

/** GU47 phase 4: initial (empty) planar-reflection uniforms of the deck; `update` writes the nearest gates and the ball. */
const mirrorUniforms = (look: SplatLook) => {
  const m = look.toon?.mirror;
  const zero = new Array<number>(16).fill(0);
  return {
    crGateP0: { type: "mat4" as const, value: zero }, crGateP1: { type: "mat4" as const, value: zero },
    crGateT0: { type: "mat4" as const, value: zero }, crGateT1: { type: "mat4" as const, value: zero },
    crBall: { type: "vec4" as const, value: [0, 0, 0, 0] },
    crBallTone: { type: "vec3" as const, value: [0, 0, 0] },
    crMirror: { type: "vec3" as const, value: m ? [m.gates, m.sky, m.fadeHeight] : [0, 0, 1] }
  };
};

export const carnivalToonSpec = (look: SplatLook, base: Rgb, surface: CarnivalSurface = {}): CustomSpec => {
  const tod = timeOfDay(look, 0);
  if (!tod || !look.toon) throw new Error("splat-rush-port: carnivalToonSpec needs the carnival look");
  const {
    map, emissive = [0, 0, 0], tone = false, gloss = 0, drySeconds = 0, canvas = [0, 0], wobble = false,
    contact = false, reflect = true, env = 0, mirror = false, ink = 0, clearcoat = 0, clearcoatRoughness = 0.06,
    near = [[0, 0, 0], 0]
  } = surface;
  const withMirror = mirror && look.toon.mirror !== null;
  const inkRgb = look.post ? hexToLinear(look.post.outline.color) : ([0, 0, 0] as Rgb);
  const vertex = wobble && tone ? CARNIVAL_GATE_VERTEX : tone ? CARNIVAL_TONE_VERTEX : CARNIVAL_VERTEX;
  return {
    glsl: { vertex, fragment: carnivalToonFragment(map !== undefined, tone, withMirror) },
    wgsl: { vertex: carnivalVertexWgsl(wobble && tone ? "gate" : tone ? "tone" : "plain"), fragment: carnivalToonFragmentWgsl(map !== undefined, tone, withMirror) },
    uniforms: {
      baseColor: { type: "color3", value: [...base] },
      emissive: { type: "color3", value: [...emissive] },
      alpha: { type: "f32", value: 1 },
      ...(map ? { map: { type: "texture2d" as const, value: map } } : {}),
      ...carnivalLightUniforms(look, tod),
      crGloss: { type: "f32", value: gloss },
      crShininess: { type: "f32", value: look.toon.gloss.shininess },
      crDry: { type: "vec3", value: [0, 1, drySeconds] },
      crCanvas: { type: "vec2", value: [canvas[0], canvas[1]] },
      crSkyReflect: { type: "f32", value: reflect ? look.toon.skyReflect : 0 },
      crContact: { type: "vec2", value: contact ? [look.toon.contact.height, look.toon.contact.strength] : [1, 0] },
      crEnv: { type: "f32", value: env },
      crClearcoat: { type: "vec2", value: [clearcoat, clearcoatRoughness] },
      crInk: { type: "vec4" as const, value: [inkRgb[0], inkRgb[1], inkRgb[2], ink] },
      crNear: { type: "vec4" as const, value: [near[0][0], near[0][1], near[0][2], near[1]] },
      ...(withMirror ? mirrorUniforms(look) : {}),
      ...(wobble && tone ? { crWobble: { type: "vec3" as const, value: [0, 0, 0] } } : {})
    },
    side: "double"
  };
};

const hazeUniforms = (look: SplatLook, tod: TimeOfDay): Uniforms => ({
  crFogColor: { type: "color3", value: [...tod.horizon] },
  crFogDensity: { type: "f32", value: look.toon?.fogDensity ?? 0 }
});

/** CR-S2 cloud program: sunset tops and lilac shadows (tone keeps the sim's high/low cloud split). */
export const carnivalCloudSpec = (look: SplatLook): CustomSpec => {
  const tod = timeOfDay(look, 0) as TimeOfDay;
  return {
    glsl: { vertex: CARNIVAL_TONE_VERTEX, fragment: CARNIVAL_CLOUD_FRAGMENT },
    wgsl: { vertex: carnivalVertexWgsl("tone"), fragment: CARNIVAL_CLOUD_FRAGMENT_WGSL },
    uniforms: {
      alpha: { type: "f32", value: 1 },
      crSunDir: { type: "vec3", value: [...tod.sunDirection] },
      crCloudTop: { type: "color3", value: [...tod.cloudTop] },
      crCloudShadow: { type: "color3", value: [...tod.cloudShadow] },
      ...hazeUniforms(look, tod)
    },
    side: "double"
  };
};

/** Sky uniforms at one time of day (CR-S1). The painted disc sits `discElevationDeg` above the painted horizon. */
export function carnivalSkyUniforms(look: SplatLook, tod: TimeOfDay): Uniforms {
  const sky = look.sky, toon = look.toon;
  if (!sky || !toon) throw new Error("splat-rush-port: carnival sky needs a sky row");
  const horizonDeg = (Math.asin(sky.horizonY) * 180) / Math.PI;
  return {
    crZenith: { type: "color3", value: [...tod.zenith] },
    crUpper: { type: "color3", value: [...tod.upper] },
    crRose: { type: "color3", value: [...tod.rose] },
    crHorizon: { type: "color3", value: [...tod.horizon] },
    crSea: { type: "color3", value: [...tod.sea] },
    crSunColor: { type: "color3", value: [...tod.sunColor] },
    crSunDisc: { type: "vec3", value: [...sunDirection(horizonDeg + sky.discElevationDeg, toon.sunAzimuthDeg)] },
    crSunSize: { type: "vec2", value: [sky.sunDiscDeg, sky.haloDeg] },
    crHorizonY: { type: "f32", value: sky.horizonY },
    crCirrus: { type: "f32", value: sky.cirrus },
    crStars: { type: "f32", value: tod.stars }
  };
}

export const carnivalSkySpec = (look: SplatLook): CustomSpec => ({
  glsl: { vertex: SKY_VERTEX, fragment: CARNIVAL_SKY_FRAGMENT },
  wgsl: { vertex: SKY_VERTEX_WGSL, fragment: CARNIVAL_SKY_FRAGMENT_WGSL },
  uniforms: carnivalSkyUniforms(look, timeOfDay(look, 0) as TimeOfDay),
  side: "double",
  depthWrite: false
});

export const carnivalSeaSpec = (look: SplatLook): CustomSpec => {
  const tod = timeOfDay(look, 0) as TimeOfDay;
  return {
    glsl: { vertex: CARNIVAL_VERTEX, fragment: CARNIVAL_SEA_FRAGMENT },
    wgsl: { vertex: carnivalVertexWgsl("plain"), fragment: CARNIVAL_SEA_FRAGMENT_WGSL },
    uniforms: { crSea: { type: "color3", value: [...tod.sea] }, crScroll: { type: "f32", value: 0 }, ...hazeUniforms(look, tod) },
    side: "double"
  };
};

export const carnivalCurtainSpec = (look: SplatLook): CustomSpec => {
  const tod = timeOfDay(look, 0) as TimeOfDay;
  return {
    glsl: { vertex: CARNIVAL_TONE_VERTEX, fragment: CARNIVAL_CURTAIN_FRAGMENT },
    wgsl: { vertex: carnivalVertexWgsl("tone"), fragment: CARNIVAL_CURTAIN_FRAGMENT_WGSL },
    uniforms: {
      alpha: { type: "f32", value: 0.45 },
      crTime: { type: "f32", value: 0 },
      ...hazeUniforms(look, tod)
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
};

export const carnivalInkSpec = (map: TextureHandle | ReturnType<typeof texture.data>): CustomSpec => ({
  glsl: { vertex: SHADOW_VERTEX, fragment: CARNIVAL_INK_FRAGMENT },
  wgsl: { vertex: SHADOW_VERTEX_WGSL, fragment: CARNIVAL_INK_FRAGMENT_WGSL },
  uniforms: {
    baseColor: { type: "color3", value: [1, 1, 1] },
    alpha: { type: "f32", value: 1 },
    crFrame: { type: "f32", value: 0 },
    map: { type: "texture2d" as const, value: map }
  },
  transparent: true,
  depthWrite: false,
  side: "double"
});

/** 6.4.2 Chromatic prism gate-burst shockwave ring (paired GLSL + WGSL). */
export const carnivalShockwaveSpec = (): CustomSpec => ({
  glsl: { vertex: CARNIVAL_SHOCKWAVE_VERTEX, fragment: CARNIVAL_SHOCKWAVE_FRAGMENT },
  wgsl: { vertex: CARNIVAL_SHOCKWAVE_VERTEX_WGSL, fragment: CARNIVAL_SHOCKWAVE_FRAGMENT_WGSL },
  uniforms: {
    crBurst: { type: "vec4", value: [0, 5.4, 1.15, 0] },
    crColor: { type: "color3", value: [1, 0.45, 0.35] }
  },
  transparent: true,
  blending: "additive",
  depthWrite: false,
  side: "double"
});

/** 6.4.2 Single-draw GPU-animated bouncing 3D glossy paint droplets (paired GLSL + WGSL). */
export const carnivalDropletsSpec = (look: SplatLook): CustomSpec => {
  const tod = timeOfDay(look, 0) as TimeOfDay;
  return {
    glsl: { vertex: CARNIVAL_DROPLETS_VERTEX, fragment: CARNIVAL_DROPLETS_FRAGMENT },
    wgsl: { vertex: CARNIVAL_DROPLETS_VERTEX_WGSL, fragment: CARNIVAL_DROPLETS_FRAGMENT_WGSL },
    uniforms: {
      crDrop: { type: "vec4", value: [0, 0.92, 18.5, 0] },
      crColor: { type: "color3", value: [1, 0.45, 0.35] },
      crSunDir: { type: "vec3", value: [...tod.sunDirection] },
      crSunColor: { type: "color3", value: scale3(tod.sunColor, tod.sunIntensity) }
    },
    transparent: true,
    side: "double"
  };
};

/** Horizontal quad for the chromatic gate-burst shockwave ring (`[-1..1]` expanded in vertex shader). */
function shockwaveDiscMesh(): MeshData {
  return {
    positions: [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1],
    normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
    indices: [0, 2, 1, 0, 3, 2]
  };
}

/** Single-draw mesh of 48 glossy bouncing paint droplets (`tone` = `(azimuth, radialSpeed, launchVelY)`). */
function bouncingDropletsMesh(): { readonly mesh: MeshData; readonly tones: number[] } {
  const unit = sphereMesh(0.145, 8, 6);
  const count = 48;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const tones: number[] = [];
  const indices: number[] = [];
  const vPer = unit.positions.length / 3;
  const h = (n: number): number => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  for (let i = 0; i < count; i++) {
    const baseV = i * vPer;
    const az = (i / count) * Math.PI * 2 + (h(i * 3 + 1) - 0.5) * 0.28;
    const radialSpeed = 2.4 + h(i * 3 + 2) * 4.6;
    const launchVy = 3.8 + h(i * 3 + 3) * 4.8;
    const radiusScale = 0.62 + h(i * 5 + 7) * 0.92;
    const delaySeed = h(i * 7 + 13);
    for (let v = 0; v < vPer; v++) {
      positions.push(unit.positions[v * 3]!, unit.positions[v * 3 + 1]!, unit.positions[v * 3 + 2]!);
      normals.push(unit.normals[v * 3]!, unit.normals[v * 3 + 1]!, unit.normals[v * 3 + 2]!);
      uvs.push(radiusScale, delaySeed);
      tones.push(az, radialSpeed, launchVy);
    }
    for (const idx of unit.indices) indices.push(baseV + idx);
  }
  return { mesh: { positions, normals, uvs, indices }, tones };
}

/** One of each distinct program, so a unit test can compile exactly what the app draws with. */
export const allProgramSpecs = (): readonly { readonly name: string; readonly spec: CustomSpec }[] => {
  const unitTex = texture.data({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }) as unknown as TextureHandle;
  return [
    { name: "toon", spec: toonSpec([0.5, 0.5, 0.5]) },
    { name: "toon-tone", spec: toonSpec([1, 1, 1], undefined, [0, 0, 0], true) },
    { name: "flat-tone", spec: flatSpec([1, 1, 1], 1, true) },
    { name: "toon-map", spec: toonSpec([0.5, 0.5, 0.5], unitTex) },
    { name: "flat", spec: flatSpec([1, 1, 1], 0.4) },
    { name: "shadow", spec: shadowSpec() },
    { name: "carnival-toon", spec: carnivalToonSpec(LOOKS.carnival, [0.5, 0.5, 0.5], { gloss: 0.5 }) },
    { name: "carnival-toon-tone", spec: carnivalToonSpec(LOOKS.carnival, [1, 1, 1], { tone: true, gloss: 0.7, drySeconds: 2 }) },
    { name: "carnival-gate", spec: carnivalToonSpec(LOOKS.carnival, [1, 1, 1], { tone: true, gloss: 0.2, wobble: true }) },
    { name: "carnival-toon-map", spec: carnivalToonSpec(LOOKS.carnival, [0.5, 0.5, 0.5], { map: unitTex, canvas: [0.05, 0.06] }) },
    { name: "carnival-cloud", spec: carnivalCloudSpec(LOOKS.carnival) },
    { name: "carnival-sky", spec: carnivalSkySpec(LOOKS.carnival) },
    { name: "carnival-sea", spec: carnivalSeaSpec(LOOKS.carnival) },
    { name: "carnival-curtain", spec: carnivalCurtainSpec(LOOKS.carnival) },
    { name: "carnival-ink", spec: carnivalInkSpec(unitTex) },
    { name: "carnival-shockwave", spec: carnivalShockwaveSpec() },
    { name: "carnival-droplets", spec: carnivalDropletsSpec(LOOKS.carnival) }
  ];
};

/* ---------------------------------------------------------------- canvases (painted from the sim's own draws) */

export function paintBallCanvas(sim: SplatRushSim): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d") as CanvasRenderingContext2D;
  g.scale(2, 2);
  g.fillStyle = "#f0433a";
  g.fillRect(0, 0, 256, 256);
  // Subtle dual-tone lacquer depth bands so rolling motion reads crisply at close chase range
  g.fillStyle = "rgba(255,255,255,0.11)";
  g.fillRect(0, 56, 256, 26);
  g.fillRect(0, 174, 256, 26);
  g.fillStyle = "rgba(0,0,0,0.06)";
  g.fillRect(0, 114, 256, 28);
  g.fillStyle = "rgba(255,255,255,0.17)";
  for (const [x, y, rx, ry, rot] of sim.paint.ball as [number, number, number, number, number][]) {
    g.beginPath();
    g.ellipse(x, y, rx, ry, rot, 0, 2 * Math.PI);
    g.fill();
  }
  return c;
}

export function paintRampCanvas(sim: SplatRushSim): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 1024;
  const g = c.getContext("2d") as CanvasRenderingContext2D;
  g.scale(2, 2);
  g.fillStyle = "#fdf0e0";
  g.fillRect(0, 0, 512, 512);
  g.fillStyle = "rgba(0,0,0,0.025)";
  for (const [x, y] of sim.paint.speckles as [number, number][]) g.fillRect(x, y, 1.5, 1.5);
  const colors = ["rgba(240,67,58,0.55)", "rgba(249,198,71,0.50)", "rgba(94,202,240,0.50)", "rgba(184,104,232,0.45)"];
  for (const b of sim.paint.blobs) {
    g.fillStyle = colors[b.colorIndex] as string;
    g.beginPath();
    g.moveTo(b.x + b.r, b.y);
    for (let i = 0; i < 6; i++) {
      const s3 = (i / 6) * Math.PI * 2, r3 = ((i + 1) / 6) * Math.PI * 2;
      const [l3, p2] = b.lobes[i] as [number, number];
      g.bezierCurveTo(b.x + Math.cos(s3) * l3 * 1.2, b.y + Math.sin(s3) * l3 * 1.2, b.x + Math.cos(r3) * p2 * 1.2, b.y + Math.sin(r3) * p2 * 1.2, b.x + Math.cos(r3) * p2, b.y + Math.sin(r3) * p2);
    }
    g.closePath();
    g.fill();
  }
  return c;
}

/* ---------------------------------------------------------------- dynamic mesh batches */

function dynamicFrom(m: MeshData) {
  return geometry.dynamic({ positions: f32(m.positions), normals: f32(m.normals), uvs: f32(m.uvs), indices: Uint32Array.from(m.indices) });
}

/** Batches are moved by node transforms and their vertices span the whole run, so their culling bounds are unbounded. */
const OPEN_BOUNDS = { min: [-1e5, -1e4, -1e7] as [number, number, number], max: [1e5, 1e4, 1e7] as [number, number, number] };

/**
 * `max` copies of one template mesh in one `geometry.dynamic` node. `place` writes one instance (optionally from another
 * template with the same vertex count and indices), `collapse` folds it to a point, and `flush` uploads only the vertex
 * range written since the last flush.
 */
export class Batch {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly tones: Float32Array | null;
  readonly vertsPer: number;
  readonly mesh: MeshData;
  /** Instances written since the last flush (positions/normals) and instances whose tone changed. */
  private readonly dirty: Uint8Array;
  private readonly toneDirty: Uint8Array;
  private anyDirty = false;
  private anyToneDirty = false;
  /** Vertex uploads issued by `flush` so far (for tests and the C10 budget). */
  uploadedVertices = 0;
  constructor(
    private readonly template: MeshData,
    readonly max: number,
    tone: Rgb | readonly number[] | null = null,
    private readonly bounds: { readonly min: [number, number, number]; readonly max: [number, number, number] } = OPEN_BOUNDS
  ) {
    this.vertsPer = template.positions.length / 3;
    this.dirty = new Uint8Array(max);
    this.toneDirty = new Uint8Array(max);
    const merged = mergeMeshes(Array.from({ length: max }, () => template));
    this.mesh = merged;
    this.positions = new Float32Array(merged.positions.length);
    this.normals = Float32Array.from(merged.normals);
    if (tone) {
      this.tones = new Float32Array(merged.positions.length);
      const perVertex = tone.length === this.vertsPer * 3;
      for (let i = 0; i < max; i++) {
        for (let v = 0; v < this.vertsPer; v++) {
          const k = (i * this.vertsPer + v) * 3;
          this.tones[k] = perVertex ? (tone[v * 3] as number) : (tone[0] as number);
          this.tones[k + 1] = perVertex ? (tone[v * 3 + 1] as number) : (tone[1] as number);
          this.tones[k + 2] = perVertex ? (tone[v * 3 + 2] as number) : (tone[2] as number);
        }
      }
    } else this.tones = null;
  }

  private mark(i: number): void {
    this.dirty[i] = 1;
    this.anyDirty = true;
  }

  /** Each run of consecutive flagged instances, as [first, count]; clears the flags. */
  private static runs(flags: Uint8Array): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < flags.length; i++) {
      if (!flags[i]) continue;
      let j = i;
      while (j + 1 < flags.length && flags[j + 1]) j++;
      out.push([i, j - i + 1]);
      flags.fill(0, i, j + 1);
      i = j;
    }
    return out;
  }

  /** Place instance `i` at (x, y, z) with yaw about Y and per-axis scale. */
  place(i: number, x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, from: MeshData = this.template): void {
    const t = from, c = Math.cos(yaw), s = Math.sin(yaw), base = i * this.vertsPer * 3;
    for (let v = 0; v < this.vertsPer; v++) {
      const k = v * 3;
      const lx = (t.positions[k] as number) * sx, ly = (t.positions[k + 1] as number) * sy, lz = (t.positions[k + 2] as number) * sz;
      this.positions[base + k] = x + lx * c + lz * s;
      this.positions[base + k + 1] = y + ly;
      this.positions[base + k + 2] = z - lx * s + lz * c;
      const nx = (t.normals[k] as number) / sx, ny = (t.normals[k + 1] as number) / sy, nz = (t.normals[k + 2] as number) / sz;
      const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
      this.normals[base + k] = (nx * c + nz * s) * inv;
      this.normals[base + k + 1] = ny * inv;
      this.normals[base + k + 2] = (-nx * s + nz * c) * inv;
    }
    this.mark(i);
  }

  /** Fold instance `i` to a point (nothing draws). */
  collapse(i: number): void {
    this.positions.fill(0, i * this.vertsPer * 3, (i + 1) * this.vertsPer * 3);
    this.mark(i);
  }

  setTone(i: number, rgb: Rgb): void {
    if (!this.tones) return;
    for (let v = 0; v < this.vertsPer; v++) {
      const k = (i * this.vertsPer + v) * 3;
      this.tones[k] = rgb[0]; this.tones[k + 1] = rgb[1]; this.tones[k + 2] = rgb[2];
    }
    this.toneDirty[i] = 1;
    this.anyToneDirty = true;
  }

  geometry() {
    return geometry.dynamic({
      positions: this.positions.slice(), normals: this.normals.slice(), uvs: f32(this.mesh.uvs), indices: Uint32Array.from(this.mesh.indices), bounds: this.bounds,
      ...(this.tones ? { attributes: { tone: { itemSize: 3, data: this.tones.slice() } } } : {})
    });
  }

  /** Upload each run of instances written since the last flush. `normals: false` for unlit batches. */
  flush(h: NodeHandle, normals = true): void {
    const span = this.vertsPer * 3;
    if (this.anyDirty) {
      for (const [first, count] of Batch.runs(this.dirty)) {
        const from = first * span, to = (first + count) * span, offset = first * this.vertsPer;
        h.updateAttribute?.("position", { array: this.positions.subarray(from, to), offset });
        if (normals) h.updateAttribute?.("normal", { array: this.normals.subarray(from, to), offset });
        this.uploadedVertices += count * this.vertsPer;
      }
      this.anyDirty = false;
    }
    if (this.tones && this.anyToneDirty) {
      for (const [first, count] of Batch.runs(this.toneDirty)) {
        h.updateAttribute?.("tone", { array: this.tones.subarray(first * span, (first + count) * span), offset: first * this.vertsPer });
      }
      this.anyToneDirty = false;
    }
  }
}

/**
 * Stable pool slots for objects that come and go (segments, gates, splatters): an object keeps its slot for its life.
 * Each frame: `retain(live, gone)` first (frees the slots of objects that left, so a full pool can take the newcomers),
 * then `use(item)` for each live object.
 */
export class Slots<T extends object> {
  private readonly slot = new Map<T, number>();
  private readonly free: number[];
  constructor(readonly size: number) {
    this.free = Array.from({ length: size }, (_, i) => size - 1 - i);
  }
  /** The object's slot and whether it was just assigned (`-1` when the pool is full). */
  use(item: T): { slot: number; fresh: boolean } {
    const known = this.slot.get(item);
    if (known !== undefined) return { slot: known, fresh: false };
    const next = this.free.pop();
    if (next === undefined) return { slot: -1, fresh: false };
    this.slot.set(item, next);
    return { slot: next, fresh: true };
  }
  /** Release every object not in `live`; `gone` gets each freed slot. */
  retain(live: Iterable<T>, gone: (slot: number) => void): void {
    const keep = new Set(live);
    for (const [item, s] of this.slot) {
      if (keep.has(item)) continue;
      this.slot.delete(item);
      this.free.push(s);
      gone(s);
    }
  }
}

const boxMesh = (w: number, h: number, d: number): MeshData => {
  const m: MeshData = { positions: [], normals: [], uvs: [], indices: [] };
  const faces: [number, number, number, number[][]][] = [
    [1, 0, 0, [[w / 2, -h / 2, d / 2], [w / 2, -h / 2, -d / 2], [w / 2, h / 2, -d / 2], [w / 2, h / 2, d / 2]]],
    [-1, 0, 0, [[-w / 2, -h / 2, -d / 2], [-w / 2, -h / 2, d / 2], [-w / 2, h / 2, d / 2], [-w / 2, h / 2, -d / 2]]],
    [0, 1, 0, [[-w / 2, h / 2, d / 2], [w / 2, h / 2, d / 2], [w / 2, h / 2, -d / 2], [-w / 2, h / 2, -d / 2]]],
    [0, -1, 0, [[-w / 2, -h / 2, -d / 2], [w / 2, -h / 2, -d / 2], [w / 2, -h / 2, d / 2], [-w / 2, -h / 2, d / 2]]],
    [0, 0, 1, [[-w / 2, -h / 2, d / 2], [w / 2, -h / 2, d / 2], [w / 2, h / 2, d / 2], [-w / 2, h / 2, d / 2]]],
    [0, 0, -1, [[w / 2, -h / 2, -d / 2], [-w / 2, -h / 2, -d / 2], [-w / 2, h / 2, -d / 2], [w / 2, h / 2, -d / 2]]]
  ];
  for (const [nx, ny, nz, quad] of faces) {
    const base = m.positions.length / 3;
    quad.forEach((p, i) => {
      m.positions.push(p[0] as number, p[1] as number, p[2] as number);
      m.normals.push(nx, ny, nz);
      m.uvs.push(i === 0 || i === 3 ? 0 : 1, i < 2 ? 0 : 1);
    });
    m.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return m;
};

/* ---------------------------------------------------------------- CR-W1 festival bunting */

/**
 * Pastel pink and mint pennants: lightened gate colours stay within dE 25 of their gate (yellow and blue never get
 * there), so the pennants use the two pastel hue families that sit >= 27 dE2000 from all four gate colours.
 */
export const BUNTING_COLORS = ["#f3bac8", "#a0eeb3", "#ebc2c2", "#baf3c8"] as const;
const BUNTING_POLE = "#6a3a6c";
const BUNTING_MAX = 18;
/**
 * Pass-through QA (owner 2026-11-18): the ball's corridor is the steering clamp (sim LANE_HALF_WIDTH 3) plus its largest
 * radius (BALL_RADIUS 0.55 x the 1.6 max ball scale). Nothing solid may stand inside it: the milestone finish arch's feet
 * (inner edge 2.40 m at scale 1, measured from splatFinishArch.glb) were in the outer lanes, so the arch is stretched across
 * the road until they clear it; the sweeper mascots (5.18 m out, 1.05 m spin radius) and bunting poles (4.75 m) already do.
 */
export const BALL_CORRIDOR_HALF = 3 + 0.55 * 1.6;
export const FINISH_ARCH_INNER = 2.402;
export const FINISH_ARCH_SCALE = 1.12;
export const FINISH_ARCH_LATERAL = 1.6;
export const SWEEPER_LATERAL = 5.18;
export const BUNTING_LATERAL = 4.75;
/** CR-W1 deck edge in bunting-pole space (pole 4.75 out, deck half-width 4: the runs sit 0.04 outside the side face, under the rail) and the drips hanging from it. */
export const DECK_EDGE_X = 0.71;
export const DECK_DRIPS: readonly { readonly z: number; readonly length: number }[] = [
  { z: 0.6, length: 0.55 }, { z: -1.5, length: 0.8 }, { z: -3.4, length: 0.62 }
];

/**
 * One pole with a string of four pennants running back along the road (local -z), all in one mesh with a per-vertex
 * tone. `side` +1 / -1 mirrors the pennants so they hang over the deck edge.
 */
export function buntingMesh(): { mesh: MeshData; tones: number[] } {
  const pole = mergeMeshes([
    transformMesh(cylinderMesh(0.068, 0.092, 3.2, 20), { ty: 1.6 }),
    sphereMesh(0.105, 18, 12, 0, 3.24, 0)
  ]);
  const mesh: MeshData = { positions: [...pole.positions], normals: [...pole.normals], uvs: [...pole.uvs], indices: [...pole.indices] };
  const tones: number[] = [];
  const plum = hexLinear(BUNTING_POLE);
  for (let v = 0; v < pole.positions.length / 3; v++) tones.push(...plum);
  const slices = 6;
  for (let k = 0; k < 4; k++) {
    const z0 = -0.3 - k * 1.4, z1 = z0 - 1.1, top = 3.05 - k * 0.12;
    const base = mesh.positions.length / 3;
    for (let s = 0; s <= slices; s++) {
      const u = s / slices;
      const z = z0 + (z1 - z0) * u;
      const sag = 0.06 * Math.sin(u * Math.PI);
      const drop = 0.94 * Math.pow(Math.sin(u * Math.PI), 0.85);
      const bowX = 0.025 * Math.sin(u * Math.PI);
      mesh.positions.push(bowX, top - 0.04 * u - sag, z, bowX * 1.2, top - 0.04 * u - sag - drop, z);
      mesh.normals.push(1, 0.08, 0, 1, -0.06, 0);
      mesh.uvs.push(u, 1, u, 0);
    }
    for (let s = 0; s < slices; s++) {
      const a = base + s * 2, b = a + 1, c0 = a + 2, d = a + 3;
      mesh.indices.push(a, c0, b, b, c0, d);
    }
    const c = hexLinear(BUNTING_COLORS[k] as string);
    for (let i = 0; i < (slices + 1) * 2; i++) tones.push(...c);
  }
  /* CR-W1 deck-edge drips: three pennant-coloured runs down the deck's side face (local +x faces the road; the deck edge
   * is 0.75 in from the pole, its top at y 0 and its bottom at -0.3), with a plump rounded bead under the slab */
  for (const [k, d] of DECK_DRIPS.entries()) {
    const run = transformMesh(cylinderMesh(0.082, 0.052, d.length, 18), { tx: DECK_EDGE_X, ty: -d.length / 2 + 0.02, tz: d.z });
    const bead = sphereMesh(0.082, 18, 14, DECK_EDGE_X, -d.length + 0.02, d.z);
    const drip = mergeMeshes([run, bead]);
    const base = mesh.positions.length / 3;
    mesh.positions.push(...drip.positions); mesh.normals.push(...drip.normals); mesh.uvs.push(...drip.uvs);
    for (const i of drip.indices) mesh.indices.push(base + i);
    const c = hexLinear(BUNTING_COLORS[k % BUNTING_COLORS.length] as string);
    for (let v = 0; v < drip.positions.length / 3; v++) tones.push(...c);
  }
  return { mesh, tones };
}

/**
 * Glow of the horizon spires, halfway between the sea and the sky behind them: near-black shafts swept over the pale sea with
 * every turn of the camera, a flashing hazard over a third of the screen (WCAG 2.3.1).
 */
export const spireHaze = (tod: TimeOfDay): Rgb => [0, 1, 2].map((c) => 0.9 * (0.65 * tod.sea[c]! + 0.35 * tod.rose[c]!)) as unknown as Rgb;

/**
 * CR-W2 sculpted lacquer spires and studio domes on a ring around the road (static: the world scrolls past the ball,
 * the horizon does not). Positions come from a fixed integer hash, never from the sim's random stream. Each piece is a
 * smooth 28-sided shaft with a stepped plinth plus a tapered spire or observatory dome, toned with the violet haze colours.
 */
export function spireRingMesh(row: NonNullable<SplatLook["spires"]>): { mesh: MeshData; tones: number[] } {
  const hash = (i: number, k: number): number => {
    let h = (i * 374761393 + k * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const parts: MeshData[] = [];
  const tones: number[] = [];
  const segs = 28;
  for (let i = 0; i < row.count; i++) {
    const a = ((i + 0.6 * hash(i, 1)) / row.count) * Math.PI * 2;
    const r = row.radius * (0.94 + 0.1 * hash(i, 2));
    const h = row.minHeight + (row.maxHeight - row.minHeight) * hash(i, 3);
    const w = 1.6 + 2.2 * hash(i, 4);
    const x = Math.sin(a) * r, z = -Math.cos(a) * r;
    const dome = i % 3 === 2;
    const plinth = transformMesh(cylinderMesh(w * 1.45, w * 1.6, 2.4, segs), { tx: x, ty: row.baseY + 1.2, tz: z });
    const shaft = transformMesh(cylinderMesh(w * (dome ? 1.15 : 0.92), w * (dome ? 1.32 : 1.08), h, segs), { tx: x, ty: row.baseY + h / 2, tz: z });
    const crown = dome
      ? mergeMeshes([
          transformMesh(cylinderMesh(w * 1.36, w * 1.36, 0.9, segs), { tx: x, ty: row.baseY + h + 0.45, tz: z }),
          sphereMesh(w * 1.18, segs, 18, x, row.baseY + h + 0.9, z)
        ])
      : transformMesh(coneMesh(w * 0.96, w * 2.35, segs, 0), { tx: x, ty: row.baseY + h, tz: z });
    const piece = mergeMeshes([plinth, shaft, crown]);
    parts.push(piece);
    const c = hexLinear(row.colors[i % row.colors.length] as string);
    for (let v = 0; v < piece.positions.length / 3; v++) tones.push(...c);
  }
  return { mesh: mergeMeshes(parts), tones };
}

export const CAMERA_FAR = 500;
/** CR-P3: DOF focus distance on the ball (metres, 0.05 m steps so the runtime patch is written only when it moves). */
export function dofFocus(x: number, y: number, z: number, ball: { readonly x: number; readonly y: number; readonly z: number }): number {
  return Math.round(Math.hypot(x - ball.x, y - ball.y, z - ball.z) * 20) / 20;
}
/** CR-P3 runtime post name of the DOF effect (`app.post.setEffectEnabled`). */
export const TITLE_DOF = "depth-of-field";

/* ---------------------------------------------------------------- build */

export interface WorldOptions {
  readonly sim: SplatRushSim;
  readonly aspect: number;
  /** GU47 look row (`look.ts`); default the 4.6.0 look so the existing tests pin today's frame. */
  readonly look?: SplatLook;
  /** Rigged-runner skeleton loader (default: fetch the GLB and map it; tests inject a file-backed loader). */
  readonly loadHumanoid?: (url: string) => Promise<HumanoidDriver>;
}

export interface World {
  readonly scene: Scene;
  readonly textures: { readonly ball: TextureHandle; readonly ramp: TextureHandle };
  bind(app: AuraApp): WorldRuntime;
}

/** How to present one frame (all optional; the default draws the latest step exactly). */
export interface WorldView {
  /** Interpolated ball, camera and clock between the last two steps, and how far to step the road back. */
  readonly shown?: Shown;
  /** Camera override (the reduced-motion camera without shake). */
  readonly camera?: Shown["camera"];
  /** C8: no FOV punch. */
  readonly reducedMotion?: boolean;
  /** C7: colour symbols on the gates and above the ball. */
  readonly symbols?: boolean;
  /** C18: ring under the matching gate of the next row (first run only). */
  readonly guide?: boolean;
  /** CR-C1: presentation camera layers (roll, speed FOV); off on reduced motion and `manual=1`. */
  readonly cameraLayers?: boolean;
  /** Real-frame impact camera trauma + micro-FOV kick from `createImpactRig` (presentation only). */
  readonly impact?: {
    readonly shakeOffset: readonly [number, number, number];
    readonly shakeRoll: number;
    readonly fovDeltaDeg: number;
  };
  /** Real-frame chroma ink-droplet flipbook burst at the ball on gate match / hazard pop. */
  readonly inkBurst?: null | {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly color: Rgb;
    readonly progress: number;
    readonly kind?: "ink" | "sparks" | "ripple";
  };
}

export interface WorldRuntime {
  update(sim: SplatRushSim, aspect: number, view?: WorldView): void;
  readonly nodeCount: number;
  /** Vertices uploaded by the batches so far (C10 budget checks). */
  readonly uploadedVertices: number;
  /** GU47: the time-of-day key last written to the uniforms (-1 for the original look). */
  readonly timeOfDayKey: number;
  /** C14: show every pooled program (pickups, halos, shield, guide, symbols) at a parked spot so `warmPrograms` compiles
   * them before play; `false` hides them again (the next `update` places what is live). */
  warm(on: boolean): void;
}

const MAX_SEG = POOL.segments;
const GATE_MAX = POOL.gates;
const DASH_MAX = 60;
const CLOUDS = 56;
const STREAKS = 50;
/** Gate symbols float this high above the gate's base, over the bar (the bar top is at about 1.74). */
export const GATE_SYMBOL_Y = 2.3 + (BAR_Y - 4.92) * GATE_SCALE;
/** Vertices per splatter instance in the `splats` batch (tests). */
export let splatVertexCount = 0;
/** Vertices per gate instance in the `gates` batch (tests; CR-M3 adds the drips in carnival). */
export let gateVertexCount = 0;
/** Ids of the merged batch nodes. */
/**
 * GU47 phase 3: soft cel shadow of one gate on the deck (local gate frame, y 0): two post strips and the bar strip, cast
 * `length` metres towards the camera (+z) and sheared sideways by `skew` (away from the sun azimuth). Each strip is one quad
 * with 0..1 uvs, so the shadow program's radial falloff makes it a soft ellipse. Footprint matches the gate posts (x +-0.85).
 */
export function gateShadowMesh(length: number, skew: number): MeshData {
  const out: MeshData = { positions: [], normals: [], uvs: [], indices: [] };
  const quad = (x0: number, x1: number, z0: number, z1: number): void => {
    const b = out.positions.length / 3;
    for (const [x, z, u, v] of [[x0 + skew * z0, z0, 0, 0], [x1 + skew * z0, z0, 1, 0], [x1 + skew * z1, z1, 1, 1], [x0 + skew * z1, z1, 0, 1]] as const) {
      out.positions.push(x, 0, z); out.normals.push(0, 1, 0); out.uvs.push(u, v);
    }
    out.indices.push(b, b + 2, b + 1, b, b + 3, b + 2);
  };
  const postX = 0.85, w = 0.2;
  quad(-postX - w, -postX + w, -0.15, length);
  quad(postX - w, postX + w, -0.15, length);
  quad(-postX - w, postX + w, length * 0.82, length * 1.12);
  return out;
}

export const BATCH_IDS = ["deck", "rails", "dashes", "gates", "gate-symbols", "splats", "particles", "clouds", "streaks"] as const;
/** Carnival toon nodes whose light uniforms follow the time of day. */
export const TOON_NODE_IDS = ["ball", "ball-roller", "deck", "rails", "dashes", "gates", "splats", "paint-trail", "particles", "bunting", "spires"] as const;
/** CR-M2 plum enamel rails (carnival). */
export const RAIL_PLUM = "#8a5592";
/** CR-S2 cloud-sea disc radius (inside the 120 m sky dome). */
const SEA_RADIUS = 112;

const roadYaw = (r: number): number => Math.atan(0.04 * Math.cos(0.04 * r) * CONFIG.CURVE_AMPLITUDE);

const rgbHex = (c: Rgb): string => {
  const enc = (v: number): number => {
    const x = Math.min(1, Math.max(0, v));
    return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
  };
  return `#${((1 << 24) | (enc(c[0]) << 16) | (enc(c[1]) << 8) | enc(c[2])).toString(16).slice(1)}`;
};

/** Steepest road yaw (radians) the curve reaches: `roadYaw` at cos = 1. */
const MAX_ROAD_YAW = Math.atan(0.04 * CONFIG.CURVE_AMPLITUDE);

/**
 * CR-C1 presentation camera layers: bank into the road's curve (within ±maxRollDeg) and widen the FOV with speed
 * (0..speedFovDeg). Pure functions of read-only sim values; the sim camera itself is untouched.
 */
export function cameraLayers(row: { readonly maxRollDeg: number; readonly speedFovDeg: number }, yaw: number, speedRatio: number): { rollDeg: number; fovDeg: number } {
  const bank = MAX_ROAD_YAW > 0 ? Math.max(-1, Math.min(1, yaw / MAX_ROAD_YAW)) : 0;
  return { rollDeg: -bank * row.maxRollDeg, fovDeg: Math.max(0, Math.min(1, speedRatio)) * row.speedFovDeg };
}

/** World up rotated by `rollDeg` about the view direction. */
export function rolledUp(position: readonly number[], target: readonly number[], rollDeg: number): readonly [number, number, number] {
  const f = [(target[0] ?? 0) - (position[0] ?? 0), (target[1] ?? 0) - (position[1] ?? 0), (target[2] ?? 0) - (position[2] ?? 0)];
  const fl = Math.hypot(f[0] as number, f[1] as number, f[2] as number) || 1;
  const fx = (f[0] as number) / fl, fy = (f[1] as number) / fl, fz = (f[2] as number) / fl;
  /* right = f x up(0,1,0) = (-fz, 0, fx) */
  let rx = -fz, rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl; rz /= rl;
  /* true up = right x f */
  const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
  const a = (rollDeg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  return [ux * ca + rx * sa, uy * ca, uz * ca + rz * sa];
}

const PAINT_LINEAR: readonly Rgb[] = COLORS.map(hexLinear);

/** Plan scale of a carnival splatter: its outermost drop then lies inside the paint ribbon's narrowest place. */
export const SPLATTER_ON_RIBBON = 0.56;

/** Additive strength of the gate shockwave. At 1.25 its rings lit the near deck to white at every gate (WCAG 2.3.1). */
export const SHOCKWAVE_STRENGTH = 0.45;

/** CR-C2 title rail length (s) and game-over orbit rate (rad/s). */
export const TITLE_RAIL_SECONDS = 3;
export const RESULTS_ORBIT_RATE = 0.22;

type Pose = { readonly x: number; readonly y: number; readonly z: number; readonly lookX: number; readonly lookY: number; readonly lookZ: number };

/**
 * CR-C2 presentation camera, a pure function of the phase clock: on the title the camera rides a rail from high and wide
 * over the islands down onto the sim's own splash pose in 3 s (eased, then holds); on game over it orbits the ball's last
 * position. `null` while playing (the sim camera is used unchanged).
 */
export function presentationPose(phase: string, phaseSeconds: number, sim: Pose, ball: { readonly x: number; readonly y: number; readonly z: number }): Pose | null {
  if (phase === "splash") {
    const t = Math.min(1, Math.max(0, phaseSeconds / TITLE_RAIL_SECONDS));
    const e = 1 - Math.pow(1 - t, 3);
    const from = { x: sim.x - 14, y: sim.y + 16, z: sim.z + 26 };
    return { x: from.x + (sim.x - from.x) * e, y: from.y + (sim.y - from.y) * e, z: from.z + (sim.z - from.z) * e, lookX: sim.lookX, lookY: sim.lookY, lookZ: sim.lookZ };
  }
  if (phase === "gameOver") {
    const dx = sim.x - ball.x, dz = sim.z - ball.z;
    const r = Math.max(6, Math.hypot(dx, dz)), a0 = Math.atan2(dx, dz), a = a0 + RESULTS_ORBIT_RATE * phaseSeconds;
    return { x: ball.x + r * Math.sin(a), y: sim.y, z: ball.z + r * Math.cos(a), lookX: ball.x, lookY: ball.y, lookZ: ball.z };
  }
  return null;
}

export function buildWorld(options: WorldOptions): World {
  const { sim } = options;
  const look = options.look ?? LOOKS.original;
  const carnival = look.toon !== null && look.sky !== null;
  /** Toon program for one surface: today's GLSL for the original look, the carnival program otherwise. */
  const toon = (base: Rgb, surface: CarnivalSurface = {}): CustomSpec =>
    carnival ? carnivalToonSpec(look, base, surface) : toonSpec(base, surface.map, surface.emissive, surface.tone);
  const ballTex = texture.canvas({ canvas: paintBallCanvas(sim), colorSpace: "linear" });
  const rampTex = texture.canvas({ canvas: paintRampCanvas(sim), colorSpace: "linear" });
  const builder: Scene = scene()
    .background(look.background)
    .camera(camera.perspective({ ...labCameraOptions(readLabFlags(), "reversed"), position: [0, 15, 18], target: [0, 0, 0], fov: 55, near: 0.1, far: CAMERA_FAR }));

  const add = (id: string, mesh: MeshData, spec: CustomSpec): void => {
    builder.add(geometry.custom(dynamicFrom(mesh), { name: id, material: material.custom(spec) }).runtime({ id }));
  };
  const addBatch = (id: string, batch: Batch, spec: CustomSpec): void => {
    builder.add(geometry.custom(batch.geometry(), { name: id, material: material.custom(spec) }).runtime({ id }));
  };

  /* sky backdrop: carnival keeps its dome (radius 120, centred on the origin like the original); the original look's
     day gradient is the engine sky */
  if (carnival) add("sky", sphereMesh(120, 32, 32), carnivalSkySpec(look));
  else builder.add(sky.gradient(daySkyOptions()));
  /* CR-S2 cloud sea under the road (+1 draw) */
  if (carnival && look.cloudSea) {
    add("cloud-sea", transformMesh(cylinderMesh(SEA_RADIUS, SEA_RADIUS, 0.1, 48), { ty: look.cloudSea.y }), carnivalSeaSpec(look));
  }
  /* CR-W2 horizon spires (carnival, +1 draw, existing carnival toon-tone program, hazed to the stage horizon) */
  if (carnival && look.spires) {
    const ring = spireRingMesh(look.spires);
    builder.add(geometry.custom(geometry.dynamic({
      positions: f32(ring.mesh.positions), normals: f32(ring.mesh.normals), uvs: f32(ring.mesh.uvs), indices: Uint32Array.from(ring.mesh.indices), bounds: OPEN_BOUNDS,
      attributes: { tone: { itemSize: 3, data: f32(ring.tones) } }
    }), { name: "spires", material: material.custom(toon([1, 1, 1], { tone: true, emissive: spireHaze(timeOfDay(look, 0) as TimeOfDay) })) }).runtime({ id: "spires" }));
  }
  addBackdrop(builder, look, sim.player.z);

  /* player ball: high-tessellation sphere r 0.55 in carnival (+ sculpted 64-seg chrome gyro-gimbal ring), 32x32 in original */
  const coat = look.toon?.clearcoat ?? { clearcoat: 1.0, clearcoatRoughness: 0.06 };
  add(
    "ball",
    carnival ? sphereMesh(CONFIG.BALL_RADIUS, 54, 40) : sphereMesh(CONFIG.BALL_RADIUS, 32, 32),
    toon(hexLinear(COLORS[0] as string), {
      map: ballTex,
      gloss: look.toon?.gloss.ball ?? 0,
      contact: true,
      env: look.toon?.env.ball ?? 0,
      ink: 0.22,
      clearcoat: coat.clearcoat,
      clearcoatRoughness: coat.clearcoatRoughness
    })
  );
  if (carnival) {
    const rollerRig = buildPaintRollerCollarMesh(CONFIG.BALL_RADIUS, { withRunner: false });
    builder.add(
      geometry.custom(
        geometry.dynamic({
          positions: f32(rollerRig.mesh.positions),
          normals: f32(rollerRig.mesh.normals),
          uvs: f32(rollerRig.mesh.uvs),
          indices: Uint32Array.from(rollerRig.mesh.indices),
          attributes: { tone: { itemSize: 3, data: f32(rollerRig.tones) } }
        }),
        { name: "ball-roller", material: material.custom(toon([1, 1, 1], { tone: true, gloss: 0.78, env: 0.54, ink: 0.24 })) }
      ).runtime({ id: "ball-roller" })
    );
    /* Idol vinyl-toy paint-runner surfing the aft cradle (PBR under the backdrop key light; follows the ball-roller pose) */
    builder.add(heroRunnerNode());
    builder.add(heroRunnerBodyNode());
  }

  /* soft contact shadow under the ball (warm plum tint in carnival so it never blotches the foreground paint trail black) */
  add(
    "ball-shadow",
    boxMesh(2, 0.002, 2),
    carnival
      ? { ...shadowSpec(), uniforms: { baseColor: { type: "color3", value: [0.26, 0.14, 0.3] }, alpha: { type: "f32", value: 0.26 } } }
      : shadowSpec()
  );

  /* road batches, in the scrolling frame; world-space movers in carnival take tight CORRIDOR_BOUNDS */
  const worldSpaceBounds = carnival ? CORRIDOR_BOUNDS : OPEN_BOUNDS;
  const deck = new Batch(boxMesh(8, 0.3, 1), MAX_SEG);
  const rails = new Batch(carnival ? curbRailMesh(20) : sphereMesh(1, 8, 6), MAX_SEG * 2);
  const dashes = new Batch(carnival ? trackChevronMesh() : boxMesh(0.15, 0.02, 1.2), DASH_MAX);
  addBatch("deck", deck, toon([1, 1, 1], { map: rampTex, ...(look.toon ? { canvas: [look.toon.canvas.weave, look.toon.canvas.streak] as const, mirror: true } : {}) }));
  addBatch("rails", rails, toon(hexLinear(carnival ? RAIL_PLUM : "#c3b1f0"), { gloss: carnival ? 0.52 : 0, contact: true, env: look.toon?.env.rails ?? 0, ink: 0.2, near: [hexLinear("#c4a0a8"), 0.6] }));
  addBatch("dashes", dashes, toon(carnival ? hexLinear("#fff1dc") : [1, 1, 1], { gloss: carnival ? 0.36 : 0 }));

  /* gates: one gantry per row (gateGantry.ts, pass-through QA): each gate draws its lane's bar segment (+ CR-M3 high-segment
   * collars and liquid drips in carnival); only the outer gates draw a post, outside the ball's reach; colour per gate in `tone` */
  const gantry = gantryGateMeshes(Boolean(look.gates?.drips));
  gateVertexCount = gantry.right.positions.length / 3;
  const gates = new Batch(gantry.right, GATE_MAX, hexLinear(COLORS[0] as string));
  addBatch("gates", gates, toon([1, 1, 1], {
    tone: true,
    gloss: carnival ? 0.52 : 0,
    wobble: look.gates !== null,
    contact: true,
    env: look.toon?.env.gates ?? 0,
    ink: 0.22,
    clearcoat: carnival ? coat.clearcoat : 0,
    clearcoatRoughness: coat.clearcoatRoughness
  }));
  /* Translucent pigment curtain inside each carnival gate arch (+1 batched draw call) */
  const gateCurtains = carnival ? new Batch(gantryCurtainMesh(), GATE_MAX, hexLinear(COLORS[0] as string)) : null;
  if (gateCurtains) addBatch("gate-curtains", gateCurtains, carnivalCurtainSpec(look));
  /* GU47 phase 3: gate cel shadows on the deck (carnival only, +1 draw, same slots as the gates) */
  const shadowSkew = look.toon ? -Math.tan((look.toon.sunAzimuthDeg * Math.PI) / 180) : 0;
  const gateShadowVariants = look.gateShadow ? ([-1, 0, 1] as const).map((side) => gantryShadowMesh(look.gateShadow!.length, shadowSkew, side)) : null;
  const gateShadowOf = (side: GantrySide) => gateShadowVariants?.[side + 1];
  const gateShadows = look.gateShadow && look.toon && gateShadowVariants
    ? new Batch(gateShadowVariants[2]!, GATE_MAX)
    : null;
  if (gateShadows && look.gateShadow) addBatch("gate-shadows", gateShadows, { ...shadowSpec(), glsl: { vertex: SHADOW_VERTEX, fragment: GATE_SHADOW_FRAGMENT }, wgsl: { vertex: SHADOW_VERTEX_WGSL, fragment: GATE_SHADOW_FRAGMENT_WGSL }, uniforms: { baseColor: { type: "color3", value: [0.25, 0.14, 0.3] }, alpha: { type: "f32", value: look.gateShadow.alpha } } });

  /* C7 colour symbols: one per gate (same slots as the gates) plus one over the ball */
  const symbolMeshes = Object.fromEntries((["circle", "triangle", "square", "cross"] as const).map((k) => [k, symbolMesh(k)])) as Record<SymbolKind, ReturnType<typeof symbolMesh>>;
  const gateSymbols = new Batch(symbolMeshes.circle, GATE_MAX, symbolMeshes.circle.tones);
  addBatch("gate-symbols", gateSymbols, flatSpec([1, 1, 1], 1, true));
  const ballSymbol = new Batch(symbolMeshes.circle, 1, symbolMeshes.circle.tones, worldSpaceBounds);
  addBatch("ball-symbol", ballSymbol, flatSpec([1, 1, 1], 1, true));

  /* C18 first-run guide ring under the matching gate */
  add("guide", cylinderMesh(1, 1, 0.02, 32), flatSpec([1, 1, 1], 0.5));

  /* CR-W1 bunting poles every `spacing` segments on both deck edges (carnival only, +1 draw) */
  const bunting = carnival && look.bunting ? (() => { const b = buntingMesh(); return new Batch(b.mesh, BUNTING_MAX, b.tones); })() : null;
  if (bunting) addBatch("bunting", bunting, toon([1, 1, 1], { tone: true, contact: true, near: [hexLinear(look.background), 0.8] }));

  /* Carnival milestone finish arches & spinning roadside sweeper mascots: Idol GLBs, one instanced draw each (carnival only) */
  const FINISH_ARCH_MAX = 6;
  // FINISH_ARCH_LATERAL / FINISH_ARCH_SCALE (exported): the arch's feet stand outside the ball's corridor
  const FINISH_ARCH_EVERY = 52;
  const SWEEPER_MAX = 10;
  const SWEEPER_EVERY = 36;
  const finishArches = carnival ? new IdolPool(FINISH_ARCH_MAX) : null;
  const trackSweepers = carnival ? new IdolPool(SWEEPER_MAX) : null;
  if (finishArches) builder.add(idolInstancedNode("finish-arches", "splatFinishArch", FINISH_ARCH_MAX, { cast: true, receive: true }));
  if (trackSweepers) builder.add(idolInstancedNode("track-sweepers", "splatSweeperBot", SWEEPER_MAX, { cast: true, receive: true }));

  /* power-ups: toy models, one pool per type (pickups.ts) */
  addPickups(builder);

  /* splatters: sculpted 3D ink-hazard puddles in carnival; original flat blob + two satellite droplets in original */
  const rawSplatMesh = mergeMeshes([
    transformMesh(blobMesh(1.5, 0.02), {}),
    transformMesh(blobMesh(0.22, 0.02), { tx: 1.5, ty: 0.015, tz: 1.2 }),
    transformMesh(blobMesh(0.22, 0.02), { tx: -1.2, ty: 0.015, tz: -1.5 })
  ]);
  const splatMesh: MeshData = carnival
    ? buildCarnivalInkHazardMesh()
    : {
        positions: rawSplatMesh.positions,
        normals: Array.from({ length: rawSplatMesh.positions.length }, (_, k) => (k % 3 === 1 ? 1 : 0)),
        uvs: rawSplatMesh.uvs,
        indices: rawSplatMesh.indices
      };
  const splats = new Batch(splatMesh, POOL.splatters, hexLinear(COLORS[0] as string));
  splatVertexCount = splats.vertsPer;
  if (carnival) {
    const trail = paintTrailMesh();
    builder.add(geometry.custom(geometry.dynamic({
      positions: f32(trail.positions), normals: f32(trail.normals), uvs: f32(trail.uvs), indices: Uint32Array.from(trail.indices), bounds: OPEN_BOUNDS,
      attributes: { tone: { itemSize: 3, data: new Float32Array(trail.positions.length) } }
    }), { name: "paint-trail", material: material.custom(toon([1, 1, 1], { tone: true, gloss: look.toon?.gloss.fresh ?? 0, drySeconds: look.toon?.gloss.drySeconds ?? 0, reflect: false })) }).runtime({ id: "paint-trail" }));
  }
  addBatch("splats", splats, toon([1, 1, 1], { tone: true, gloss: look.toon?.gloss.fresh ?? 0, drySeconds: look.toon?.gloss.drySeconds ?? 0, reflect: false }));

  /* thick paint thrown at every matched gate */
  const roadPaint = carnival ? createRoadPaint({ id: "gate-paint", tier: detectSplashTier(false), halfRoad: 4.1, floor: 0.05, seed: 0x5b1a }) : null;
  for (const paint of roadPaint?.nodes ?? []) builder.add(paint);

  /* particles (world space, rewritten while any is alive), clouds (drift frame), streaks (rewritten per frame), shield */
  // CR-V4: reserve a few visual-only paint-pot drops in the existing particle
  // batch, rather than adding an emitter/draw for each island.
  const dripsPerPot = 4;
  const dripCount = carnival ? PAINT_POT_PIECES.length * dripsPerPot : 0;
  const particles = new Batch(carnival ? sphereMesh(0.13, 12, 10) : sphereMesh(0.13, 6, 6), POOL.particles + dripCount, [1, 1, 1], worldSpaceBounds);
  addBatch("particles", particles, toon([1, 1, 1], { tone: true }));
  const cRad = carnival ? 22 : 14;
  const cHeight = carnival ? 16 : 10;
  const puff = mergeMeshes([
    sphereMesh(2.5, cRad, cHeight),
    sphereMesh(1.8, cRad, cHeight, -2, -0.5, 0),
    sphereMesh(1.5, cRad, cHeight, 2, -0.8, 0.5),
    sphereMesh(1.2, cRad, cHeight, 1, -1, -1)
  ]);
  const clouds = new Batch(puff, CLOUDS, [1, 1, 1]);
  const lowCloud = hexLinear(look.clouds.low);
  for (let i = 30; i < CLOUDS; i++) clouds.setTone(i, lowCloud);
  addBatch("clouds", clouds, carnival ? carnivalCloudSpec(look) : toonSpec([1, 1, 1], undefined, [0, 0, 0], true));
  const streaks = new Batch(carnival ? boxMesh(0.038, 0.038, 2.8) : boxMesh(0.08, 0.08, 4), STREAKS, undefined, worldSpaceBounds);
  addBatch("streaks", streaks, flatSpec(hexLinear(look.streaks.color), look.streaks.alpha));
  add("shield", carnival ? sphereMesh(1, 40, 28) : sphereMesh(1, 24, 16), flatSpec(hexLinear("#8fe3ff"), 0.28));
  if (carnival) {
    const inkAtlas = createInkFlipbook();
    const sparksAtlas = createSparksFlipbook();
    const rippleAtlas = createRippleFlipbook();
    builder.add(effects.flipbook({
      name: "ink-burst",
      texture: inkAtlas.texture,
      spriteColumns: inkAtlas.columns,
      spriteRows: inkAtlas.rows,
      frameRate: 30,
      size: 2.35,
      blend: "alpha",
      color: "#fff5ea",
      intensity: 1.2,
      loop: false,
      position: [0, -500, 0]
    }).runtime({ id: "ink-burst" }));
    builder.add(effects.flipbook({
      name: "sparks-burst",
      texture: sparksAtlas.texture,
      spriteColumns: sparksAtlas.columns,
      spriteRows: sparksAtlas.rows,
      frameRate: 34,
      size: 2.0,
      blend: "additive",
      color: "#ffe084",
      /* one per perfect gate, up to 1.9 a second, on top of the gate itself: kept too faint to count as a flash */
      intensity: 0.5,
      loop: false,
      position: [0, -500, 0]
    }).runtime({ id: "sparks-burst" }));
    builder.add(effects.flipbook({
      name: "ripple-burst",
      texture: rippleAtlas.texture,
      spriteColumns: rippleAtlas.columns,
      spriteRows: rippleAtlas.rows,
      frameRate: 32,
      size: 2.25,
      blend: "additive",
      color: "#fff0d2",
      intensity: 0.5,
      loop: false,
      position: [0, -500, 0]
    }).runtime({ id: "ripple-burst" }));
    /* 6.4.2 Chromatic gate-burst shockwave ring + bouncing 3D glossy paint droplets (carnival only, +2 draws) */
    const swMesh = shockwaveDiscMesh();
    builder.add(geometry.custom(geometry.dynamic({
      positions: f32(swMesh.positions), normals: f32(swMesh.normals), uvs: f32(swMesh.uvs), indices: Uint32Array.from(swMesh.indices), bounds: OPEN_BOUNDS
    }), { name: "gate-shockwave", material: material.custom(carnivalShockwaveSpec()), castShadow: false, receiveShadow: false }).runtime({ id: "gate-shockwave" }));
    const drops = bouncingDropletsMesh();
    builder.add(geometry.custom(geometry.dynamic({
      positions: f32(drops.mesh.positions), normals: f32(drops.mesh.normals), uvs: f32(drops.mesh.uvs), indices: Uint32Array.from(drops.mesh.indices), bounds: OPEN_BOUNDS,
      attributes: { tone: { itemSize: 3, data: f32(drops.tones) } }
    }), { name: "gate-droplets", material: material.custom(carnivalDropletsSpec(look)), castShadow: false, receiveShadow: false }).runtime({ id: "gate-droplets" }));
  }

  /* Post stack (carnival): warm cinematic bloom, grade, vignette, fused post-AA (4x MSAA <= 2.4 Mpx / FXAA on Retina > 2.4 Mpx),
   * and title-only thin-lens DOF. Plum cel ink contours use `fwidth`-smoothed shader silhouettes so no un-antialiased post-AA
   * binary mask (`OutlineTargetPass`) ever stamps staircase jaggies onto the ball, gates, or rails. */
  if (look.post) {
    const post = look.post;
    builder
      .add(effects.cinematicBloom({ name: "bloom", color: "#fff5ea", intensity: post.bloom.intensity, threshold: post.bloom.threshold, radius: post.bloom.radius, softKnee: post.bloom.knee }))
      // 6.0 uplift: the look's grounding is drawn: contact shadows under the ball, gates, rails and props, and GTAO.
      .add(effects.contactShadows({ ...post.contactShadows }))
      .add(effects.ambientOcclusion({ name: "ao", intensity: post.ao.intensity, radius: post.ao.radius, falloff: 0.8, multiBounce: false }))
      .add(effects.colorGrade({ name: "grade", contrast: post.grade.contrast, saturation: post.grade.saturation, temperature: post.grade.temperature, gain: post.grade.gain }))
      .add(effects.vignette({ name: "vignette", intensity: post.vignette.intensity, color: post.vignette.color, smoothness: 2 }))
      .add(effects.antiAlias({ name: "aa", mode: post.antiAlias }))
      .add(effects.depthOfField({ name: "title-dof", focusDistance: dofFocus(0, 15, 18, { x: 0, y: 0.55, z: 0 }), fStop: post.dof.fStop, focalLength: post.dof.focalLength, maxBlur: post.dof.maxBlur }));
  }

  return {
    scene: builder,
    textures: { ball: ballTex, ramp: rampTex },
    bind(app: AuraApp): WorldRuntime {
      /* Rigged Idol runner: the skeleton loads once, then it is posed and foot-planted every frame (presentation only). */
      let runner: HumanoidDriver | undefined;
      if (carnival) {
        void (options.loadHumanoid ?? ((url: string) => loadIdolHumanoid(url)))(SPLAT_IDOL_ASSETS.splatRunnerRig.url)
          .then((d) => { runner = d; }, (e: unknown) => { console.warn("splat-rush-port: rigged runner unavailable", e); });
      }
      const handles = new Map<string, NodeHandle>();
      const node = (id: string): NodeHandle => {
        let h = handles.get(id);
        if (!h) handles.set(id, (h = app.nodes.require(id)));
        return h;
      };
      const maybeController = app.camera;
      if (!maybeController) throw new Error("splat-rush-port: the app exposes no camera controller");
      const controller: NonNullable<typeof maybeController> = maybeController;
      hidePickups(node);
      node("shield").setVisible(false);
      node("guide").setVisible(false);
      node("ball-symbol").setVisible(false);
      node("gate-symbols").setVisible(false);
      if (carnival) {
        node("ink-burst").setVisible(false);
        node("sparks-burst").setVisible(false);
        node("ripple-burst").setVisible(false);
        node("gate-shockwave").setVisible(false);
        node("gate-droplets").setVisible(false);
      }

      const segSlots = new Slots<Segment>(MAX_SEG);
      const dashSlots = new Slots<Segment>(DASH_MAX);
      const buntingSlots = new Slots<Segment>(BUNTING_MAX / 2);
      const archSlots = new Slots<Segment>(FINISH_ARCH_MAX);
      const sweeperSlots = new Slots<Segment>(SWEEPER_MAX / 2);
      const buntingEvery = look.bunting ? Math.max(1, Math.round(look.bunting.spacing)) : 0;
      const gateSlots = new Slots<Gate>(GATE_MAX);
      const splatSlots = new Slots<Splatter>(POOL.splatters);
      const gateColor: number[] = Array.from({ length: GATE_MAX }, () => -1);
      /* CR-AN1: per gate slot, whether the sim had marked it passed, when its match squash started (NaN: none), and gone */
      const gatePassed: boolean[] = Array.from({ length: GATE_MAX }, () => false);
      const gateSquashAt: number[] = Array.from({ length: GATE_MAX }, () => Number.NaN);
      const gateGone: boolean[] = Array.from({ length: GATE_MAX }, () => false);
      const splatColor: number[] = Array.from({ length: POOL.splatters }, () => -1);
      const splatScale: number[] = Array.from({ length: POOL.splatters }, () => -1);
      /* `get`, not `require`: the crown asks for nodes its tier leaves out */
      const paintNodes: Pick<AuraApp["nodes"], "get"> = { get: (id) => app.nodes.get?.(id) };
      let paintClock = 0, paintDistance = 0;
      const trail = carnival ? new PaintTrail() : null;
      let trailShown = true;
      const particleColor: string[] = Array.from({ length: POOL.particles }, () => "");
      const particleShown: boolean[] = Array.from({ length: POOL.particles }, () => false);
      const dripShown: boolean[] = Array.from({ length: dripCount }, () => false);
      for (let i = 0; i < dripCount; i++) particles.setTone(POOL.particles + i, hexLinear(i < dripsPerPot ? "#f3bac8" : "#c9b8ec"));
      const cloudLocal: number[] = Array.from({ length: CLOUDS }, () => Number.NaN);
      let ballColorKey = "";
      let ballSymbolKind: SymbolKind | "" = "";
      let symbolsOn = false;
      let todKey = -1;
      const mirrorOn = carnival && (look.toon?.mirror ?? null) !== null;
      let phaseName = "";
      let phaseStart = 0;
      let burstStart = -999;
      let burstX = 0;
      let burstRoadZ = 0;
      let burstColor: Rgb = [1, 0.45, 0.35];
      /* CR-P3: the authored DOF node starts enabled (the app opens on the title) */
      let dofOn = true;
      let dofLast = -1;

      /** GU47: rewrite the time-of-day uniforms (and the GLB key light) when the stage moved by a visible step. */
      function applyTimeOfDay(tod: TimeOfDay): void {
        const lightUniforms = carnivalLightUniforms(look, tod);
        for (const id of TOON_NODE_IDS) {
          writeUniforms(node(id), lightUniforms);
        }
        if (look.spires) node("spires").setUniform?.("emissive", [...spireHaze(tod)]);
        const clouds = node("clouds");
        clouds.setUniform?.("crSunDir", [...tod.sunDirection]);
        clouds.setUniform?.("crCloudTop", [...tod.cloudTop]);
        clouds.setUniform?.("crCloudShadow", [...tod.cloudShadow]);
        clouds.setUniform?.("crFogColor", [...tod.horizon]);
        if (gateCurtains) node("gate-curtains").setUniform?.("crFogColor", [...tod.horizon]);
        const sky = node("sky");
        writeUniforms(sky, carnivalSkyUniforms(look, tod));
        if (look.cloudSea) {
          node("cloud-sea").setUniform?.("crSea", [...tod.sea]);
          node("cloud-sea").setUniform?.("crFogColor", [...tod.horizon]);
        }
        const d = tod.sunDirection;
        node("gate-droplets").setUniform?.("crSunDir", [...d]);
        node("gate-droplets").setUniform?.("crSunColor", scale3(tod.sunColor, tod.sunIntensity));
        node(BACKDROP_KEY_ID).setLight?.({
          position: [d[0] * 100, d[1] * 100, d[2] * 100],
          intensity: BACKDROP_KEY_SCALE * tod.sunIntensity,
          color: rgbHex(tod.sunColor)
        });
      }

      const rainbow = (elapsed: number): Rgb => hslToLinear((0.6 * elapsed) % 1, 0.9, 0.62);

      function update(simNow: SplatRushSim, aspect: number, view: WorldView = {}): void {
        const o = simNow.o;
        const shown = view.shown;
        const back = shown?.back ?? 0;
        if (carnival) {
          const tod = timeOfDay(look, Math.max(0, o.distance - back));
          const key = timeOfDayKey(tod);
          if (tod && key !== todKey) { applyTimeOfDay(tod); todKey = key; }
        }
        const elapsed = shown?.elapsed ?? simNow.elapsed;
        const p = shown ? { ...shown.player, visible: simNow.player.visible } : simNow.player;
        /* ball + 64-segment gyro-gimbal ring */
        const steerBank = carnival ? Math.max(-0.35, Math.min(0.35, (simNow.ye - o.laneOffset) * 0.14)) : 0;
        const ball = node("ball");
        ball
          .setPosition(p.x, p.y, p.z)
          .setRotation(p.rotX, 0, carnival && !view.reducedMotion ? -steerBank * 0.36 : 0)
          .setScale(p.scale)
          .setVisible(p.visible);
        if (carnival) {
          const rollerPitch = view.reducedMotion ? 0.2 : 0.22 + simNow.speedRatio * 0.08;
          node("ball-roller")
            .setPosition(p.x, p.y, p.z)
            .setRotation(rollerPitch, -steerBank * 0.62, -steerBank * 0.42)
            .setScale(p.scale)
            .setVisible(p.visible);
          node(HERO_RUNNER_ID)
            .setPosition(p.x, p.y, p.z)
            .setRotation(rollerPitch, -steerBank * 0.62, -steerBank * 0.42)
            .setScale(p.scale)
            .setVisible(p.visible);
          if (runner) {
            const ride = runnerPose(runner, {
              steer: -steerBank / 0.35,
              time: elapsed,
              speed: simNow.speedRatio,
              lift: Math.max(0, p.y - CONFIG.BALL_RADIUS * p.scale),
              reduced: view.reducedMotion === true
            });
            const w = runnerWorld([p.x, p.y, p.z], [rollerPitch, -steerBank * 0.62, -steerBank * 0.42], p.scale, runnerPlant(ride.feet));
            node(HERO_RUNNER_BODY_ID)
              .setPosition(w.position[0], w.position[1], w.position[2])
              .setRotation(w.rotation[0], w.rotation[1], w.rotation[2])
              .setScale(w.scale)
              .setVisible(p.visible)
              .setAnimationPose?.(ride.pose as never);
          }
        }
        const key = o.isRainbowActive ? "rainbow" : `c${o.playerColorIndex}`;
        const rgb = o.isRainbowActive ? rainbow(elapsed) : hexLinear(COLORS[o.playerColorIndex] as string);
        if (o.isRainbowActive || key !== ballColorKey) {
          ball.setUniform?.("baseColor", [...rgb]);
          ball.setUniform?.("emissive", o.isRainbowActive ? [0.3 * rgb[0], 0.3 * rgb[1], 0.3 * rgb[2]] : [0, 0, 0]);
          ballColorKey = key;
        }
        const lift = Math.max(0, p.y - CONFIG.BALL_RADIUS * p.scale);
        const shadow = node("ball-shadow");
        /* GU47 phase 3: in carnival the soft plum shadow falls away from the low sun without darkening the paint trail */
        const sh = look.gateShadow ? { dx: 0.38, dz: 0.42, alpha: 0.26 } : { dx: -0.5, dz: -0.5, alpha: 0.3 };
        shadow.setVisible(p.visible).setPosition(p.x + sh.dx * p.y, 0.05, p.z + sh.dz * p.y).setScale(p.scale * 0.66 / (1 + 0.12 * lift));
        shadow.setUniform?.("alpha", sh.alpha / (1 + 0.25 * lift));
        /* shield bubble */
        const shield = node("shield");
        shield.setVisible(o.shieldActive && p.visible);
        if (o.shieldActive) {
          shield.setPosition(p.x, p.y, p.z);
          shield.setScale(CONFIG.BALL_RADIUS * o.ballScale * 1.7 * (1 + 0.06 * Math.sin(8 * elapsed)));
        }

        /* road: segments, lane marks (every fourth segment), written once per segment in the scrolling frame */
        const scroll = simNow.scroll;
        segSlots.retain(simNow.segments, (slot) => { deck.collapse(slot); rails.collapse(slot * 2); rails.collapse(slot * 2 + 1); });
        dashSlots.retain(simNow.segments.filter((s) => s.index % 4 === 0), (slot) => dashes.collapse(slot));
        if (bunting) buntingSlots.retain(simNow.segments.filter((s) => s.index % buntingEvery === 0), (slot) => { bunting.collapse(slot * 2); bunting.collapse(slot * 2 + 1); });
        if (finishArches) archSlots.retain(simNow.segments.filter((s) => s.index > 0 && s.index % FINISH_ARCH_EVERY === 0), (slot) => finishArches.collapse(slot));
        if (trackSweepers) sweeperSlots.retain(simNow.segments.filter((s) => s.index > 8 && s.index % SWEEPER_EVERY === 0), (slot) => { trackSweepers.collapse(slot * 2); trackSweepers.collapse(slot * 2 + 1); });
        for (const s of simNow.segments) {
          const { slot, fresh } = segSlots.use(s);
          if (fresh) {
            const r = s.z - scroll, x = curve(-o.distance + s.z), yaw = roadYaw(-o.distance + s.z);
            deck.place(slot, x, -0.15, r, yaw, 1, 1, 1);
            if (carnival) {
              const cx = 4.24 * Math.cos(yaw), cz = 4.24 * Math.sin(yaw);
              rails.place(slot * 2, x - cx, 0.12, r + cz, yaw, 0.3, 0.34, 0.54);
              rails.place(slot * 2 + 1, x + cx, 0.12, r - cz, yaw, 0.3, 0.34, 0.54);
            } else {
              const cx = 4.3 * Math.cos(yaw), cz = 4.3 * Math.sin(yaw);
              rails.place(slot * 2, x - cx, 0.3, r + cz, yaw, 0.32, 0.32, 0.235);
              rails.place(slot * 2 + 1, x + cx, 0.3, r - cz, yaw, 0.32, 0.32, 0.235);
            }
          }
          if (bunting && s.index % buntingEvery === 0) {
            const bs = buntingSlots.use(s);
            if (bs.fresh) {
              const r = s.z - scroll, x = curve(-o.distance + s.z), yaw = roadYaw(-o.distance + s.z);
              const cx = BUNTING_LATERAL * Math.cos(yaw), cz = BUNTING_LATERAL * Math.sin(yaw);
              bunting.place(bs.slot * 2, x - cx, 0, r + cz, yaw, 1, 1, 1);
              bunting.place(bs.slot * 2 + 1, x + cx, 0, r - cz, yaw + Math.PI, 1, 1, -1);
            }
          }
          if (finishArches && s.index > 0 && s.index % FINISH_ARCH_EVERY === 0) {
            const as = archSlots.use(s);
            if (as.slot >= 0 && as.fresh) {
              const r = s.z - scroll, x = curve(-o.distance + s.z), yaw = roadYaw(-o.distance + s.z);
              finishArches.place(as.slot, x, 0, r, yaw, FINISH_ARCH_SCALE, FINISH_ARCH_LATERAL);
            }
          }
          if (trackSweepers && s.index > 8 && s.index % SWEEPER_EVERY === 0) {
            const ss = sweeperSlots.use(s);
            if (ss.slot >= 0 && (ss.fresh || !view.reducedMotion)) {
              const r = s.z - scroll, x = curve(-o.distance + s.z), yaw = roadYaw(-o.distance + s.z);
              const cx = SWEEPER_LATERAL * Math.cos(yaw), cz = SWEEPER_LATERAL * Math.sin(yaw);
              const spin = view.reducedMotion ? 0 : elapsed * 2.6 + s.index * 0.4;
              trackSweepers.place(ss.slot * 2, x - cx, 0, r + cz, yaw + spin);
              trackSweepers.place(ss.slot * 2 + 1, x + cx, 0, r - cz, yaw - spin);
            }
          }
          if (s.index % 4 === 0) {
            const d = dashSlots.use(s);
            if (d.fresh) dashes.place(d.slot, curve(-o.distance + s.z), 0.01, s.z - scroll, roadYaw(-o.distance + s.z), 1, 1, 1);
          }
        }

        /* gates, pigment curtains, and accessibility symbols */
        const wantSymbols = view.symbols === true;
        gateSlots.retain(simNow.gates, (slot) => { gates.collapse(slot); gateCurtains?.collapse(slot); gateSymbols.collapse(slot); gateShadows?.collapse(slot); gateColor[slot] = -1; });
        const squashSeconds = look.gates?.squashSeconds ?? 0;
        for (const g of simNow.gates) {
          const { slot, fresh } = gateSlots.use(g);
          if (slot < 0) continue;
          const r = g.z - scroll, x = g.laneX + curve(-o.distance + g.z);
          if (fresh) {
            const side = gantrySide(g.laneX);
            gates.place(slot, x, 0, r, 0, 1, 1, 1, gantry.of(side));
            gateCurtains?.place(slot, x, 0, r, 0, 1, 1, 1);
            gateShadows?.place(slot, x, 0.012, r, 0, 1, 1, 1, gateShadowOf(side));
            gatePassed[slot] = g.passed; gateSquashAt[slot] = Number.NaN; gateGone[slot] = false;
          }
          if (squashSeconds > 0 && !gatePassed[slot] && g.passed) {
            gatePassed[slot] = true;
            /* reduced motion: the matched gate goes at once, without the squash */
            if (gateMatched(o, g)) {
              gateSquashAt[slot] = view.reducedMotion ? -Infinity : elapsed;
              if (o.phase === "playing") {
                roadPaint?.hit({
                  x: p.x, y: p.y, road: p.z - (scroll - back), speed: o.speed,
                  rgb: PAINT_LINEAR[o.playerColorIndex] ?? PAINT_LINEAR[0]!
                }, view.reducedMotion === true);
              }
              if (carnival && !view.reducedMotion) {
                burstStart = elapsed;
                burstX = x;
                burstRoadZ = r;
                burstColor = o.isRainbowActive ? rainbow(elapsed) : hexLinear(COLORS[g.colorIndex] as string);
              }
            }
          }
          if (!gateGone[slot] && !Number.isNaN(gateSquashAt[slot])) {
            const sq = gateSquash(elapsed - (gateSquashAt[slot] as number), squashSeconds);
            if (sq) {
              gates.place(slot, x, 0, r, 0, sq.sx, sq.sy, sq.sz, gantry.of(gantrySide(g.laneX)));
              gateCurtains?.place(slot, x, 0, r, 0, sq.sx, sq.sy, sq.sz);
            } else {
              gates.collapse(slot); gateCurtains?.collapse(slot); gateSymbols.collapse(slot); gateShadows?.collapse(slot); gateGone[slot] = true;
            }
          }
          if (gateGone[slot]) { gateColor[slot] = g.colorIndex; continue; }
          if (fresh || gateColor[slot] !== g.colorIndex || (wantSymbols && !symbolsOn)) {
            if (gateColor[slot] !== g.colorIndex) {
              const gCol = hexLinear(COLORS[g.colorIndex] as string);
              gates.setTone(slot, gCol);
              gateCurtains?.setTone(slot, gCol);
            }
            gateColor[slot] = g.colorIndex;
            gateSymbols.place(slot, x, GATE_SYMBOL_Y, r, 0, 1, 1, 1, symbolMeshes[SYMBOL_FOR_COLOR[g.colorIndex] ?? "circle"]);
          }
        }
        symbolsOn = wantSymbols;
        node("gate-symbols").setVisible(wantSymbols);
        const showBallSymbol = wantSymbols && p.visible && !o.isRainbowActive && o.phase === "playing";
        node("ball-symbol").setVisible(showBallSymbol);
        if (showBallSymbol) {
          const kind = SYMBOL_FOR_COLOR[o.playerColorIndex] ?? "circle";
          if (kind !== ballSymbolKind) { ballSymbol.place(0, 0, 0, 0, 0, 0.8, 0.8, 1, symbolMeshes[kind]); ballSymbolKind = kind; }
          node("ball-symbol").setPosition(p.x, p.y + CONFIG.BALL_RADIUS * p.scale + 0.75, p.z);
        }

        /* C18 guide: the matching gate of the nearest row still ahead */
        let guideGate: Gate | null = null;
        if (view.guide && o.phase === "playing" && !o.isRainbowActive) {
          for (const g of simNow.gates) {
            if (g.passed || g.z > -0.5 || g.colorIndex !== o.playerColorIndex) continue;
            if (!guideGate || g.z > guideGate.z) guideGate = g;
          }
        }
        const guide = node("guide");
        guide.setVisible(guideGate !== null);
        if (guideGate) {
          const pulse = 0.5 + 0.5 * Math.sin(elapsed * 6);
          guide.setPosition(guideGate.laneX + curve(-o.distance + guideGate.z), 0.07, guideGate.z - back).setScale([1.05 + 0.15 * pulse, 1, 1.05 + 0.15 * pulse]);
          guide.setUniform?.("baseColor", [...hexLinear(COLORS[guideGate.colorIndex] as string)]);
          guide.setUniform?.("alpha", 0.35 + 0.3 * pulse);
        }

        /* GU47 phase 4: lacquered-deck reflection inputs, the eight nearest standing gates ahead of the camera and the ball */
        if (mirrorOn) {
          const near = simNow.gates
            .map((g) => ({ g, z: g.z - back }))
            .filter((e) => e.z < p.z + 3 && e.z > -60 && !(e.g.passed && gateMatched(o, e.g)))
            .sort((a, b) => b.z - a.z)
            .slice(0, 8);
          const pos = [new Array<number>(16).fill(0), new Array<number>(16).fill(0)];
          const tone = [new Array<number>(16).fill(0), new Array<number>(16).fill(0)];
          near.forEach((e, k) => {
            const m = k >> 2, o4 = (k & 3) * 4;
            const c = hexLinear(COLORS[e.g.colorIndex] as string);
            (pos[m] as number[]).splice(o4, 4, e.g.laneX + curve(-o.distance + e.g.z), e.z, 1, 1);
            (tone[m] as number[]).splice(o4, 4, c[0], c[1], c[2], 1);
          });
          const deckNode = node("deck");
          deckNode.setUniform?.("crGateP0", pos[0] as number[]);
          deckNode.setUniform?.("crGateP1", pos[1] as number[]);
          deckNode.setUniform?.("crGateT0", tone[0] as number[]);
          deckNode.setUniform?.("crGateT1", tone[1] as number[]);
          deckNode.setUniform?.("crBall", p.visible ? [p.x, p.y, p.z, CONFIG.BALL_RADIUS * p.scale] : [0, 0, 0, 0]);
          deckNode.setUniform?.("crBallTone", [...rgb]);
        }

        updatePickups(node, simNow.powerups, elapsed, back);

        /* splatters: written when they appear and while they grow */
        splatSlots.retain(simNow.splatters, (slot) => { splats.collapse(slot); splatScale[slot] = -1; });
        for (const sp of simNow.splatters) {
          const { slot } = splatSlots.use(sp);
          if (slot < 0) continue;
          if (splatScale[slot] !== sp.scale) {
            /* carnival: raised blobs on the ribbon; even their outermost drops stay on paint of their own colour */
            const wide = carnival ? SPLATTER_ON_RIBBON * Math.min(1, sp.scale) : sp.scale, high = carnival ? 2.4 * sp.scale : sp.scale;
            splats.place(slot, sp.laneX + curve(-o.distance + sp.z), sp.y, sp.z - scroll, sp.rotY, wide, high, wide);
            splatScale[slot] = sp.scale;
          }
          if (splatColor[slot] !== sp.colorIndex) { splats.setTone(slot, hexLinear(COLORS[sp.colorIndex] as string)); splatColor[slot] = sp.colorIndex; }
        }

        if (roadPaint) {
          if (o.distance < paintDistance - 5 || o.phase === "splash") roadPaint.clear();
          roadPaint.frame(paintNodes, elapsed > paintClock ? elapsed - paintClock : 0, scroll - back);
          paintClock = elapsed; paintDistance = o.distance;
        }

        if (trail) {
          const road = scroll - back - p.z;
          /* the player's own colour, also in rainbow mode: a ribbon that cycles through bright and dark hues would pulse */
          if (o.phase === "playing") trail.step(road, p.x, PAINT_LINEAR[o.playerColorIndex] ?? PAINT_LINEAR[0]!);
          else if (o.phase === "splash") trail.clear();
          const h = node("paint-trail");
          if (trail.active !== trailShown) h.setVisible(trailShown = trail.active);
          if (trail.active) {
            if (o.phase === "playing") {
              trail.write();
              h.updateAttribute?.("position", { array: trail.positions, skipBoundsRefresh: true });
              h.updateAttribute?.("normal", { array: trail.normals, skipBoundsRefresh: true });
              h.updateAttribute?.("tone", { array: trail.tones, skipBoundsRefresh: true });
            }
            h.setPosition(0, 0, scroll - back);
          }
        }

        /* particles */
        for (let i = 0; i < POOL.particles; i++) {
          const pa = simNow.particles[i] as SplatRushSim["particles"][number];
          if (!pa.visible) {
            if (particleShown[i]) { particles.collapse(i); particleShown[i] = false; }
            continue;
          }
          particles.place(i, pa.x, pa.y, pa.z, 0, pa.scale, pa.scale, pa.scale);
          particleShown[i] = true;
          if (particleColor[i] !== pa.color) { particles.setTone(i, hexLinear(pa.color)); particleColor[i] = pa.color; }
        }
        // Droplets fall from the two admitted paint-pot islands. They share
        // their scrolling/fade pose and never consume or mutate sim particles.
        for (let i = 0; i < dripCount; i++) {
          const slot = POOL.particles + i;
          const piece = PIECES[PAINT_POT_PIECES[Math.floor(i / dripsPerPot)]!]!;
          const pose = backdropPose(piece, o.distance - back, elapsed, look);
          if (view.reducedMotion || view.cameraLayers !== true || app.effects?.runtime === "off" || pose.fade <= 0.1) {
            if (dripShown[i]) { particles.collapse(slot); dripShown[i] = false; }
            continue;
          }
          const drop = i % dripsPerPot;
          const phase = ((elapsed * 0.55 + drop / dripsPerPot + piece.z0 * 0.03) % 1 + 1) % 1;
          const offset = (drop - 1.5) * 0.38 * pose.fade;
          const size = pose.fade * (1.2 - 0.35 * phase);
          particles.place(slot, pose.x + offset * Math.cos(pose.yaw), pose.y - (0.15 + phase * 2.8) * pose.fade, pose.z - offset * Math.sin(pose.yaw), 0, size, size * 1.35, size);
          dripShown[i] = true;
        }

        /* clouds: rewritten only when one respawns; the node carries the shared drift */
        const drift = simNow.cloudDrift;
        simNow.clouds.forEach((c, i) => {
          const local = c.z - drift;
          if (Math.abs(local - (cloudLocal[i] as number)) > 1e-6 || Number.isNaN(cloudLocal[i])) {
            clouds.place(i, c.x, c.y, local, c.r, c.s, c.s, c.s);
            cloudLocal[i] = local;
          }
        });

        /* streaks */
        const stretch = (d: number, h2: number): number => 1 + 0.05 * d + 0.6 * h2;
        const d2 = o.phase === "playing" ? o.speed : 0.5 * CONFIG.FORWARD_SPEED_INIT;
        const sz = stretch(d2, simNow.speedRatio);
        simNow.streaks.forEach((s, i) => streaks.place(i, s.x, s.y, s.z, 0, 1, 1, sz));

        /* uploads and frame offsets */
        const roadZ = scroll - back;
        node("deck").setPosition(0, 0, roadZ);
        node("rails").setPosition(0, 0, roadZ);
        node("dashes").setPosition(0, 0, roadZ);
        if (bunting) node("bunting").setPosition(0, 0, roadZ);
        node("gates").setPosition(0, 0, roadZ);
        node("gate-symbols").setPosition(0, 0, roadZ);
        node("splats").setPosition(0, 0, roadZ);
        node("clouds").setPosition(0, 0, drift);
        deck.flush(node("deck"));
        rails.flush(node("rails"));
        dashes.flush(node("dashes"));
        if (bunting) bunting.flush(node("bunting"));
        /* dense instance matrices ignore the node position, so the scrolling frame is baked into the pool matrices */
        if (finishArches) finishArches.flush(node("finish-arches"), false, [0, 0, roadZ]);
        if (trackSweepers) trackSweepers.flush(node("track-sweepers"), false, [0, 0, roadZ]);
        gates.flush(node("gates"));
        if (gateCurtains) {
          const ch = node("gate-curtains");
          ch.setPosition(0, 0, roadZ);
          ch.setUniform?.("crTime", view.reducedMotion ? 0 : elapsed);
          gateCurtains.flush(ch, false);
        }
        if (gateShadows) { node("gate-shadows").setPosition(0, 0, roadZ); gateShadows.flush(node("gate-shadows"), false); }
        gateSymbols.flush(node("gate-symbols"), false);
        ballSymbol.flush(node("ball-symbol"), false);
        splats.flush(node("splats"));
        particles.flush(node("particles"));
        clouds.flush(node("clouds"));
        streaks.flush(node("streaks"), false);

        updateBackdrop(node, o.distance - back, elapsed, look);
        if (carnival) {
          /* CR-M1: splatters dry with their age, read from their distance behind the ball at the road speed */
          if (look.gates) node("gates").setUniform?.("crWobble", [elapsed, view.reducedMotion ? 0 : look.gates.wobble, look.gates.wobbleHz]);
          const dry = [p.z, Math.max(1, o.speed), look.toon?.gloss.drySeconds ?? 0];
          node("splats").setUniform?.("crDry", dry);
          node("paint-trail").setUniform?.("crDry", dry);
          if (look.cloudSea) node("cloud-sea").setUniform?.("crScroll", -drift * 0.045 * look.cloudSea.scroll);
          const ink = node("ink-burst");
          const sparks = node("sparks-burst");
          const ripple = node("ripple-burst");
          const burst = !view.reducedMotion && view.cameraLayers === true ? view.inkBurst : null;
          const active = burst && burst.progress >= 0 && burst.progress < 1;
          if (active && burst) {
            const kind = burst.kind ?? "ink";
            const expand = 0.72 + 1.05 * Math.pow(burst.progress, 0.55);
            const showInk = kind === "ink";
            const showSparks = kind === "sparks";
            const showRipple = kind === "ripple";
            ink.setVisible(showInk);
            sparks.setVisible(showSparks);
            ripple.setVisible(showRipple);
            const target = showSparks ? sparks : showRipple ? ripple : ink;
            target.setPosition(burst.x, burst.y + 0.35, burst.z + 0.45).setScale(expand);
          } else {
            ink.setVisible(false);
            sparks.setVisible(false);
            ripple.setVisible(false);
          }
          /* 6.4.2 Chromatic gate-burst shockwave & bouncing 3D glossy paint droplets */
          const swNode = node("gate-shockwave");
          const drNode = node("gate-droplets");
          const burstAge = o.phase === "playing" && !view.reducedMotion ? elapsed - burstStart : 999;
          const swDur = 0.56;
          const drDur = 0.92;
          if (burstAge >= 0 && burstAge < swDur) {
            swNode.setVisible(true).setPosition(burstX, 0.24, burstRoadZ + roadZ);
            swNode.setUniform?.("crBurst", [burstAge / swDur, 5.4, SHOCKWAVE_STRENGTH, 1]);
            swNode.setUniform?.("crColor", [...burstColor]);
          } else {
            swNode.setVisible(false);
            swNode.setUniform?.("crBurst", [0, 5.4, 0, 0]);
          }
          if (burstAge >= 0 && burstAge < drDur) {
            drNode.setVisible(true).setPosition(burstX, 0, burstRoadZ + roadZ);
            drNode.setUniform?.("crDrop", [burstAge, drDur, 18.5, 1]);
            drNode.setUniform?.("crColor", [...burstColor]);
          } else {
            drNode.setVisible(false);
            drNode.setUniform?.("crDrop", [0, drDur, 18.5, 0]);
          }
        }
        /* camera */
        if (o.phase !== phaseName) { phaseName = o.phase; phaseStart = elapsed; }
        const simCam = view.camera ?? shown?.camera ?? simNow.camera;
        /* CR-C2: title rail and results orbit (carnival, not on reduced motion or manual QA stepping) */
        const rig = carnival && view.cameraLayers === true && !view.reducedMotion ? presentationPose(o.phase, elapsed - phaseStart, simCam, p) : null;
        const c = rig ?? simCam;
        const baseFov = aspect >= 1 ? 55 : 55 + 25 * Math.min(1, (1 - aspect) / 0.5);
        const layers = view.cameraLayers === true && !view.reducedMotion && look.camera !== null && o.phase === "playing";
        const cam = layers && look.camera ? cameraLayers(look.camera, roadYaw(-(o.distance - back)), simNow.speedRatio) : { rollDeg: 0, fovDeg: 0 };
        const imp = layers && view.impact ? view.impact : null;
        const sx = imp ? imp.shakeOffset[0] : 0;
        const sy = imp ? imp.shakeOffset[1] : 0;
        const rollDeg = cam.rollDeg + (imp ? (imp.shakeRoll * 180) / Math.PI : 0);
        const fov = baseFov + (look.camera?.fovOffsetDeg ?? 0) + (view.reducedMotion ? 0 : o._fovApplied) + cam.fovDeg + (imp ? imp.fovDeltaDeg : 0);
        const pos: [number, number, number] = [c.x + sx, c.y + sy, c.z];
        const tgt: [number, number, number] = [c.lookX + sx * 0.35, c.lookY + sy * 0.35, c.lookZ];
        const up = rollDeg === 0 ? [0, 1, 0] as const : rolledUp(pos, tgt, rollDeg);
        controller.setPose({ position: pos, target: tgt, up: [...up], fov }, { cut: false });
        /* CR-P3: depth of field only on the title, focused on the ball; the play frames never run it */
        if (look.post) {
          const title = o.phase === "splash";
          if (title !== dofOn) { app.post?.setEffectEnabled?.(TITLE_DOF, title); dofOn = title; }
          const focus = title ? dofFocus(c.x, c.y, c.z, p) : dofLast;
          if (title && focus !== dofLast) { app.post?.setEffect?.(TITLE_DOF, { focusDistance: focus }); dofLast = focus; }
        }
      }
      const batches = [deck, rails, dashes, gates, ...(gateCurtains ? [gateCurtains] : []), ...(gateShadows ? [gateShadows] : []), gateSymbols, ballSymbol, splats, particles, clouds, streaks];
      const parked = [...pickupNodeIds(), "shield", "guide", "ball-symbol", ...(carnival ? ["ink-burst", "sparks-burst", "ripple-burst", "gate-shockwave", "gate-droplets"] : [])];
      function warm(on: boolean): void {
        for (const id of parked) {
          const h = node(id).setVisible(on);
          if (on) h.setPosition(0, -50, -60);
        }
        node("gate-symbols").setVisible(on);
        roadPaint?.warm(paintNodes, on);
        if (!on) { hidePickups(node); symbolsOn = false; }
      }
      return {
        update,
        warm,
        get timeOfDayKey() { return todKey; },
        get nodeCount() { return handles.size; },
        get uploadedVertices() { return batches.reduce((sum, b) => sum + b.uploadedVertices, 0); }
      };
    }
  };
}
