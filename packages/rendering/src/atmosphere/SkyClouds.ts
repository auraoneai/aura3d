// Volumetric cloud layer + Hillaire aerial perspective for the PRD-07 sky.
//
// Clouds: `sky.hillaire({ volumetricClouds })` and `world.clouds(...)` nodes resolve to one
// VolumetricCloudsFrame lit by the sky's sun and atmosphere. The raymarch
// (`volumetricCloudsFragmentGlsl` / `volumetricCloudsWgsl`) runs into a reduced-resolution rgba16f target
// (quarter resolution on the low tier, half otherwise) and a bilinear upsample composites it over the sky at the
// far plane with premultiplied alpha, depth-tested so scene geometry occludes the deck. Environment capture draws
// the deck straight into each cube face at a reduced step count.
//
// Scene geometry: one after-opaque pass reads the scene-depth copy, reconstructs each opaque pixel's world
// position and applies, in two full-screen draws, `color * (T_aerial * cloudShadow)` (multiply blend) and then
// `+ inscatter_aerial` (additive blend). T/inscatter come from the Hillaire medium (`a3dHillaireAerialPerspective`);
// the cloud shadow marches the same density field the clouds are drawn from along the sun direction.

import type { NativeShaderStages, PortableShaderBinding, RenderDevice, RenderShaderProgram, RenderTarget, UniformValue } from "../RenderDevice";
import type { AuraQualityTierSettings } from "../contracts/quality";
import type { BlendMode } from "../contracts/blend";
import { Geometry } from "../Geometry";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";
import { TextureBinding } from "../TextureBinding";
import type { Texture } from "../Texture";
import { PRD07_DEPTH_SAMPLER } from "../vfx/depthSampler";
import { SKY_STANDARD_CLIP_Z, skyClipZLiteral } from "./sky.glsl";
import { skyVertexWgsl } from "./sky.wgsl";
import {
  HILLAIRE_ATMOSPHERE_GLSL,
  HILLAIRE_ATMOSPHERE_WGSL,
  evaluateHillaireSky,
  evaluateTransmittance,
  packHillaireUniforms,
  type HillaireAtmosphereFrame
} from "./HillaireAtmosphere";
import {
  CLOUD_SUN_TRANSMITTANCE_GLSL,
  CLOUD_SUN_TRANSMITTANCE_WGSL,
  VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS,
  VOLUMETRIC_CLOUDS_SHADER_MARKER,
  VOLUMETRIC_CLOUD_DENSITY_GLSL,
  VOLUMETRIC_CLOUD_DENSITY_WGSL,
  packVolumetricCloudsUniforms,
  volumetricCloudsFragmentGlsl,
  volumetricCloudsFrame,
  volumetricCloudsVertexGlsl,
  volumetricCloudsWgsl,
  type VolumetricCloudStyle,
  type VolumetricCloudsConfig,
  type VolumetricCloudsFrame
} from "./VolumetricClouds";
import { evaluateSky, type SkyFrame } from "./SkyEval";
import { CLOUD_NOISE_BAKE_MARKER, CLOUD_NOISE_SIZE, cloudNoiseBakeFragmentGlsl, cloudNoiseBakeVertexGlsl, cloudNoiseBakeWgsl } from "./CloudNoise";
import { Sampler } from "../Sampler";
import { invertMat4 } from "@aura3d/scene";

/** Trilinear, repeat-addressed sampler of the baked cloud noise volume. */
export const CLOUD_NOISE_SAMPLER = new Sampler({ minFilter: "linear", magFilter: "linear", addressU: "repeat", addressV: "repeat", addressW: "repeat" });

type Vec3 = readonly [number, number, number];
export type SkyCloudsQuality = "low" | "medium" | "high" | "ultra";

/** Per-tier raymarch budget: resolution divisor of the cloud target, view-ray steps, sun-ward light steps. */
export interface SkyCloudsBudget {
  readonly quality: SkyCloudsQuality;
  readonly downscale: 2 | 4;
  readonly marchSteps: number;
  readonly lightSteps: number;
}

export const SKY_CLOUDS_BUDGETS: Readonly<Record<SkyCloudsQuality, SkyCloudsBudget>> = {
  low: { quality: "low", downscale: 4, marchSteps: 24, lightSteps: 3 },
  medium: { quality: "medium", downscale: 2, marchSteps: 32, lightSteps: 4 },
  high: { quality: "high", downscale: 2, marchSteps: 44, lightSteps: 6 },
  ultra: { quality: "ultra", downscale: 2, marchSteps: 64, lightSteps: 6 }
};

/** Budget of an environment-capture face (drawn at face resolution, no upsample). */
export const SKY_CLOUDS_CAPTURE_BUDGET = { marchSteps: 24, lightSteps: 3 } as const;

const QUALITY_RANK: Readonly<Record<SkyCloudsQuality, number>> = { low: 0, medium: 1, high: 2, ultra: 3 };
const QUALITY_BY_RANK: readonly SkyCloudsQuality[] = ["low", "medium", "high", "ultra"];

/**
 * The renderer's live quality tier (C-27 settings) as a tier name: the tier table differs in `volumetricFog`
 * (froxel-high = ultra, froxel-medium = high) and, between low and medium, in `msaaSamples`.
 */
export function qualityTierName(tier: Pick<AuraQualityTierSettings, "volumetricFog" | "msaaSamples"> | null | undefined): SkyCloudsQuality {
  if (!tier) return "high";
  if (tier.volumetricFog === "froxel-high") return "ultra";
  if (tier.volumetricFog === "froxel-medium") return "high";
  return tier.msaaSamples === 4 ? "medium" : "low";
}

/** The governor's tier caps the node's requested `quality` (default "high"). */
export function skyCloudsBudget(tier: Pick<AuraQualityTierSettings, "volumetricFog" | "msaaSamples"> | null | undefined, requested?: string): SkyCloudsBudget {
  const tierRank = QUALITY_RANK[qualityTierName(tier)];
  const req = requested && requested in QUALITY_RANK ? QUALITY_RANK[requested as SkyCloudsQuality] : QUALITY_RANK.high;
  return SKY_CLOUDS_BUDGETS[QUALITY_BY_RANK[Math.min(tierRank, req)]!];
}

/** The resolved cloud layer for one frame. */
export interface SkyCloudsState {
  readonly frame: VolumetricCloudsFrame;
  /** `sky`: `sky.hillaire({ volumetricClouds })`; `node`: a `world.clouds(...)` scene node. */
  readonly source: "sky" | "node";
  readonly quality: string;
  readonly nodeId?: string;
}

const STYLES: ReadonlySet<string> = new Set<VolumetricCloudStyle>(["cumulus", "stratus", "anvil", "stylised"]);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const vec3 = (value: unknown): Vec3 | undefined =>
  Array.isArray(value) && value.length === 3 && value.every((v) => typeof v === "number" && Number.isFinite(v))
    ? [value[0] as number, value[1] as number, value[2] as number] : undefined;

function hexToLinear(hex: unknown): Vec3 | undefined {
  if (typeof hex !== "string" || !/^#[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  const lin = (v: number): number => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return [lin(parseInt(hex.slice(1, 3), 16)), lin(parseInt(hex.slice(3, 5), 16)), lin(parseInt(hex.slice(5, 7), 16))];
}

/** Map an engine `ResolvedWorldCloudsSpec` (the `world.clouds` / `volumetricClouds` spec) onto the cloud config. */
export function cloudsConfigFromSpec(spec: Readonly<Record<string, unknown>>): VolumetricCloudsConfig {
  const style = typeof spec.style === "string" && STYLES.has(spec.style) ? (spec.style as VolumetricCloudStyle) : "cumulus";
  const out: { -readonly [K in keyof VolumetricCloudsConfig]: VolumetricCloudsConfig[K] } = { style };
  const coverage = num(spec.coverage), altitude = num(spec.altitude), thickness = num(spec.thickness), density = num(spec.density);
  const silver = num(spec.silverLining), shadow = num(spec.shadowStrength);
  if (coverage !== undefined) out.coverage = coverage;
  if (altitude !== undefined) out.altitude = altitude;
  if (thickness !== undefined) out.thickness = thickness;
  if (density !== undefined) out.density = density;
  if (silver !== undefined) out.silverLiningIntensity = silver;
  if (shadow !== undefined) out.shadowStrength = shadow;
  const wind = vec3(spec.wind);
  if (wind) out.wind = wind;
  for (const key of ["cloudShadows", "lightShafts", "aerialHaze"] as const) if (typeof spec[key] === "boolean") out[key] = spec[key] as boolean;
  const tint = hexToLinear(spec.color);
  if (tint) out.cloudTint = tint;
  return out;
}

/** Sun direction, sun radiance (scene-linear, exposure applied) and zenith/horizon sky radiance lighting the deck. */
export interface SkyCloudsLighting {
  readonly sunDirection: Vec3;
  readonly sunColor: Vec3;
  readonly skyZenithColor: Vec3;
  readonly skyHorizonColor: Vec3;
}

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * `sky.hillaire`: the sun radiance reaching the deck is the solar illuminance times the atmosphere's transmittance
 * at the sun's zenith angle, with the preset exposure applied (the same scale the sky program draws with), and the
 * ambient terms are the Hillaire zenith/horizon radiance. Other skies use their CPU radiance and a unit-white sun
 * scaled to the same range.
 */
export function cloudsLightingForSky(sky: SkyFrame): SkyCloudsLighting {
  const h = sky.hillaire;
  if (h) return hillaireCloudsLighting(h);
  const sunDirection = (sky.preetham?.sunDirection ?? sky.gradient?.sunDirection ?? [0.35, 0.52, -0.78]) as Vec3;
  const zenith = evaluateSky(sky, [0, 1, 0]);
  const horizon = evaluateSky(sky, [Math.sin(0.6), 0.05, Math.cos(0.6)]);
  const clampSky = (v: Vec3): Vec3 => [Math.min(v[0], 4), Math.min(v[1], 4), Math.min(v[2], 4)];
  const fade = smoothstep(-0.04, 0.12, sunDirection[1]);
  // A daylight sun at the radiance the Hillaire Earth preset reaches at mid elevation (scene-linear ~6).
  return { sunDirection, sunColor: [6 * fade, 5.6 * fade, 5 * fade], skyZenithColor: clampSky(zenith), skyHorizonColor: clampSky(horizon) };
}

const lightingCache = new WeakMap<HillaireAtmosphereFrame, SkyCloudsLighting>();

function hillaireCloudsLighting(h: HillaireAtmosphereFrame): SkyCloudsLighting {
  const cached = lightingCache.get(h);
  if (cached) return cached;
  const T = evaluateTransmittance(h.cameraAltitudeKm, h.sunDirection[1], h, 12);
  const fade = smoothstep(-0.06, 0.04, h.sunDirection[1]);
  const sunColor: Vec3 = [
    h.solarIlluminance[0] * T[0] * h.exposure * fade,
    h.solarIlluminance[1] * T[1] * h.exposure * fade,
    h.solarIlluminance[2] * T[2] * h.exposure * fade
  ];
  const az = Math.atan2(h.sunDirection[0], h.sunDirection[2]) + Math.PI * 0.5;
  const zenith = evaluateHillaireSky(h, [0, 1, 0], { steps: 12, includeSunDisc: false });
  const horizon = evaluateHillaireSky(h, [Math.sin(az) * 0.9987, 0.05, Math.cos(az) * 0.9987], { steps: 12, includeSunDisc: false });
  const lighting = { sunDirection: h.sunDirection, sunColor, skyZenithColor: zenith, skyHorizonColor: horizon };
  lightingCache.set(h, lighting);
  return lighting;
}

/**
 * Diffuse sky lighting of a `sky.hillaire` scene, evaluated on the CPU from the same atmosphere the sky program draws
 * (scene-linear, preset exposure applied): the irradiance the open sky delivers to an upward-facing surface, the
 * irradiance an inverted surface gets back from the sunlit ground below, and the mean sky radiance (a uniform
 * reflection colour). The engine binds it as the scene's hemisphere + reflection term when no environment is
 * authored, so the fill light matches the visible sky on WebGL2 and WebGPU alike (warm and dim at golden hour, blue at
 * noon, ochre on Mars) without a cube capture or a GPU readback.
 */
export interface HillaireSkyAmbient {
  readonly skyIrradiance: Vec3;
  readonly groundIrradiance: Vec3;
  readonly meanRadiance: Vec3;
}

const ambientCache = new WeakMap<HillaireAtmosphereFrame, HillaireSkyAmbient>();

export function hillaireSkyAmbient(h: HillaireAtmosphereFrame): HillaireSkyAmbient {
  const cached = ambientCache.get(h);
  if (cached) return cached;
  // Cosine-weighted Fibonacci hemisphere: E = pi * mean(L) over cosine-distributed directions.
  const n = 96;
  const golden = Math.PI * (3 - Math.sqrt(5));
  const sum: [number, number, number] = [0, 0, 0];
  const uniform: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const r = Math.sqrt(u);
    const phi = golden * i;
    const dir: Vec3 = [r * Math.cos(phi), Math.max(0.02, Math.sqrt(1 - u)), r * Math.sin(phi)];
    const L = evaluateHillaireSky(h, dir, { steps: 10, includeSunDisc: false });
    for (let k = 0; k < 3; k++) sum[k] += L[k]!;
    // Uniform-solid-angle mean for the reflection colour.
    const uy = 1 - u;
    const ur = Math.sqrt(Math.max(0, 1 - uy * uy));
    const Lu = evaluateHillaireSky(h, [ur * Math.cos(phi), Math.max(0.02, uy), ur * Math.sin(phi)], { steps: 10, includeSunDisc: false });
    for (let k = 0; k < 3; k++) uniform[k] += Lu[k]!;
  }
  const skyIrradiance: Vec3 = [Math.PI * sum[0] / n, Math.PI * sum[1] / n, Math.PI * sum[2] / n];
  const sun = cloudsLightingForSky({ hillaire: h } as SkyFrame).sunColor;
  const sunOnGround = Math.max(0, h.sunDirection[1]);
  const groundIrradiance: Vec3 = [0, 1, 2].map((k) => h.groundAlbedo[k]! * (skyIrradiance[k]! + sun[k]! * sunOnGround)) as unknown as Vec3;
  const result = { skyIrradiance, groundIrradiance, meanRadiance: [uniform[0] / n, uniform[1] / n, uniform[2] / n] as Vec3 };
  ambientCache.set(h, result);
  return result;
}

/** A `world.clouds` node's per-frame record on the render source (`prd07.worldClouds`). */
export interface WorldCloudsSourceRecord {
  readonly id?: string;
  readonly spec: Readonly<Record<string, unknown>>;
}

const stateCache = new WeakMap<object, WeakMap<object, SkyCloudsState>>();
const NO_SKY = {};

/**
 * The frame's cloud layer: a `world.clouds` node (`prd07.worldClouds` on the source) wins over the sky's coupled
 * `volumetricClouds`; null when neither exists or coverage/density is zero.
 */
export function resolveSkyClouds(
  skySpec: Readonly<Record<string, unknown>> | null | undefined,
  sky: SkyFrame,
  node: WorldCloudsSourceRecord | null | undefined
): SkyCloudsState | null {
  const coupled = skySpec?.model === "hillaire" && skySpec.volumetricClouds && typeof skySpec.volumetricClouds === "object"
    ? (skySpec.volumetricClouds as Readonly<Record<string, unknown>>) : null;
  const spec = node?.spec && typeof node.spec === "object" ? node.spec : coupled;
  if (!spec) return null;
  // Specs are replaced, not mutated, on change: cache per (cloud spec, sky spec) so the CPU lighting is evaluated once.
  const skyKey = skySpec ?? NO_SKY;
  let bySky = stateCache.get(spec);
  const hit = bySky?.get(skyKey);
  if (hit) return hit;
  const lighting = cloudsLightingForSky(sky);
  const frame = volumetricCloudsFrame({ ...cloudsConfigFromSpec(spec), ...lighting });
  if (frame.coverage <= 0 || frame.density <= 0) return null;
  const state: SkyCloudsState = {
    frame,
    source: node?.spec ? "node" : "sky",
    quality: typeof spec.quality === "string" ? spec.quality : "high",
    ...(node?.id ? { nodeId: node.id } : {})
  };
  if (!bySky) stateCache.set(spec, (bySky = new WeakMap()));
  bySky.set(skyKey, state);
  return state;
}

/** The C-31 clouds pass report the renderer records for the last main-view frame. */
export interface SkyCloudsFrameReport {
  readonly clouds: null | {
    readonly source: "sky" | "node";
    readonly style: VolumetricCloudStyle;
    readonly coverage: number;
    readonly quality: SkyCloudsQuality;
    readonly resolution: readonly [number, number];
    readonly downscale: number;
    readonly marchSteps: number;
    readonly lightSteps: number;
    readonly lightShafts: boolean;
    readonly cloudShadows: "applied" | "off" | "depth-unavailable";
  };
  readonly aerialPerspective: "applied" | "off" | "depth-unavailable" | "no-hillaire-sky";
}

const frameReports = new WeakMap<RenderDevice, SkyCloudsFrameReport>();
const EMPTY_REPORT: SkyCloudsFrameReport = Object.freeze({ clouds: null, aerialPerspective: "off" });

export function noteSkyCloudsFrame(device: RenderDevice, report: SkyCloudsFrameReport): void {
  frameReports.set(device, report);
}

/** The clouds / aerial-perspective work of the last main-view frame on `device`. */
export function skyCloudsFrameReport(device: RenderDevice): SkyCloudsFrameReport {
  return frameReports.get(device) ?? EMPTY_REPORT;
}

// ---------------------------------------------------------------------------
// GPU: fullscreen geometry, cloud composite and aerial/shadow apply programs
// ---------------------------------------------------------------------------

const FULLSCREEN_FORMAT = new VertexFormat([{ semantic: "position", components: 2, offset: 0, shaderName: "a_pos" }]);

function fullscreenTriangle(): Geometry {
  const vertices = new VertexBuffer(FULLSCREEN_FORMAT, 3);
  vertices.setAttribute(0, "position", [-1, -1]);
  vertices.setAttribute(1, "position", [3, -1]);
  vertices.setAttribute(2, "position", [-1, 3]);
  return new Geometry(vertices, null, "triangles", { min: [-1, -1, 0], max: [3, 3, 0] });
}

export const SKY_CLOUDS_COMPOSITE_MARKER = "aura3d.volumetric.clouds.composite";
export const SKY_AERIAL_MARKER = "aura3d.hillaire.aerial";

/**
 * Standard window depth at and above which a scene-depth texel is background. The sky triangle draws at clip z
 * 0.999999 (window depth 0.9999995 for minus-one-to-one clip, 0.999999 for zero-to-one) and writes depth, so
 * comparing the linear view depth with the far plane alone treated sky pixels as geometry ~20 km away and darkened
 * them with cloud shadows (vertical streaks above the horizon). Geometry only reaches this depth beyond
 * near / 1.2e-6 (83 km at near 0.1), where it would already be hidden behind the sky.
 */
export const SKY_BACKGROUND_DEPTH_THRESHOLD = 0.9999988;

/**
 * Scale from scene metres to the atmosphere's path length in the aerial-perspective term. At 1 (physical) clear Earth
 * air hazes only ~15% of the way to the horizon colour over 9 km, which reads as no haze at all in scenes built at
 * game scale. 4 puts 4.5 km at about a quarter and 9 km at about half of the way to the horizon colour (the visibility
 * of a hazy summer evening) while objects within a few hundred metres keep their albedo.
 */
export const HILLAIRE_AERIAL_DISTANCE_SCALE = 4;

const COMPOSITE_BINDINGS: readonly PortableShaderBinding[] = [{ name: "u_clouds", kind: "texture2d", required: true }];
const NOISE_BAKE_BINDINGS: readonly PortableShaderBinding[] = [{ name: "u_noiseSlice", kind: "vec4" }];

export function cloudsCompositeFragmentGlsl(): string {
  return `#version 300 es
// ${SKY_CLOUDS_COMPOSITE_MARKER} fragment
precision highp float;
uniform sampler2D u_clouds;
in vec2 v_clip;
layout(location=0) out vec4 o_color;
void main() {
  // Premultiplied (scattered radiance, coverage) from the reduced-resolution raymarch. Four bilinear taps at diagonal
  // 0.75-texel offsets form a 4x4 tent filter: it upsamples smoothly and removes the per-pixel jitter pattern of the
  // march (the deck is low-frequency, so no cloud detail is lost at this radius).
  vec2 uv = v_clip * 0.5 + 0.5;
  vec2 o = 0.75 / vec2(textureSize(u_clouds, 0));
  vec4 c = texture(u_clouds, uv + vec2(-o.x, -o.y)) + texture(u_clouds, uv + vec2(o.x, -o.y))
         + texture(u_clouds, uv + vec2(-o.x, o.y)) + texture(u_clouds, uv + vec2(o.x, o.y));
  o_color = max(c * 0.25, vec4(0.0));
}
`;
}

export function cloudsCompositeWgsl(clipZ: number): NativeShaderStages {
  return {
    vertex: skyVertexWgsl(skyClipZLiteral(clipZ)),
    fragment: /* wgsl */ `
// ${SKY_CLOUDS_COMPOSITE_MARKER} fragment
/* @aura3d-bindings */
@fragment fn fs_main(@location(0) clip: vec2<f32>) -> @location(0) vec4<f32> {
  // Render targets are top-row-first on WebGPU: clip +y is texture v = 0.
  let uv = vec2<f32>(clip.x * 0.5 + 0.5, 0.5 - clip.y * 0.5);
  let o = vec2<f32>(0.75) / vec2<f32>(textureDimensions(u_cloudsTexture, 0));
  let c = textureSampleLevel(u_cloudsTexture, u_cloudsSampler, uv + vec2<f32>(-o.x, -o.y), 0.0)
        + textureSampleLevel(u_cloudsTexture, u_cloudsSampler, uv + vec2<f32>(o.x, -o.y), 0.0)
        + textureSampleLevel(u_cloudsTexture, u_cloudsSampler, uv + vec2<f32>(-o.x, o.y), 0.0)
        + textureSampleLevel(u_cloudsTexture, u_cloudsSampler, uv + vec2<f32>(o.x, o.y), 0.0);
  return max(c * 0.25, vec4<f32>(0.0));
}`
  };
}

export const SKY_CLOUDS_RESOLVE_MARKER = "aura3d.volumetric.clouds.resolve";

const RESOLVE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_invViewProj", kind: "mat4" },
  { name: "u_prevViewProj", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  // x weight of the new frame, y history valid (0/1), z reprojection distance (m), w unused
  { name: "u_taaParams", kind: "vec4" },
  { name: "u_current", kind: "texture2d", required: true },
  { name: "u_history", kind: "texture2d", required: true }
];

/** Weight of the current frame in the cloud history (about 8 frames to converge). */
export const SKY_CLOUDS_TEMPORAL_WEIGHT = 0.12;
/** Distance (m) along the view ray at which the deck is reprojected into the previous frame. */
export const SKY_CLOUDS_REPROJECT_DISTANCE = 6000;
/** Camera movement (m) in one frame beyond which the history is dropped (a cut). */
export const SKY_CLOUDS_HISTORY_RESET_DISTANCE = 250;

/**
 * Temporal resolve of the reduced-resolution march (GLSL 300 es): the march jitters its start offset per pixel and
 * per frame (interleaved gradient noise), and this pass reprojects the previous resolved frame along the view ray,
 * clamps it to the 3x3 neighbourhood of the new frame (no ghosting when clouds or the camera move) and blends, so the
 * jitter converges to a smooth integral instead of a fixed dither pattern on cloud edges.
 */
export function cloudsResolveFragmentGlsl(): string {
  return `#version 300 es
// ${SKY_CLOUDS_RESOLVE_MARKER} fragment
precision highp float;
uniform sampler2D u_current;
uniform sampler2D u_history;
uniform mat4 u_invViewProj;
uniform mat4 u_prevViewProj;
uniform vec3 u_cameraPosition;
uniform vec4 u_taaParams;
in vec2 v_clip;
layout(location=0) out vec4 o_color;
void main() {
  ivec2 size = textureSize(u_current, 0);
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 cur = texelFetch(u_current, px, 0);
  vec4 lo = cur;
  vec4 hi = cur;
  for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    vec4 c = texelFetch(u_current, clamp(px + ivec2(dx, dy), ivec2(0), size - 1), 0);
    lo = min(lo, c);
    hi = max(hi, c);
  }
  if (u_taaParams.y < 0.5) { o_color = cur; return; }
  vec4 fw = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nw = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 dir = normalize(fw.xyz / fw.w - nw.xyz / nw.w);
  vec4 pc = u_prevViewProj * vec4(u_cameraPosition + dir * u_taaParams.z, 1.0);
  if (pc.w <= 1e-4) { o_color = cur; return; }
  vec2 uv = pc.xy / pc.w * 0.5 + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { o_color = cur; return; }
  vec4 hist = clamp(texture(u_history, uv), lo, hi);
  o_color = mix(hist, cur, u_taaParams.x);
}
`;
}

/** WGSL twin of `cloudsResolveFragmentGlsl` (render targets are top-row-first on WebGPU). */
export function cloudsResolveWgsl(): NativeShaderStages {
  return {
    vertex: skyVertexWgsl(skyClipZLiteral(0)),
    fragment: /* wgsl */ `
// ${SKY_CLOUDS_RESOLVE_MARKER} fragment
/* @aura3d-bindings */
@fragment fn fs_main(@builtin(position) fragCoord: vec4<f32>, @location(0) clip: vec2<f32>) -> @location(0) vec4<f32> {
  let size = vec2<i32>(textureDimensions(u_currentTexture, 0));
  let px = vec2<i32>(fragCoord.xy);
  let cur = textureLoad(u_currentTexture, px, 0);
  var lo = cur;
  var hi = cur;
  for (var dy = -1; dy <= 1; dy += 1) { for (var dx = -1; dx <= 1; dx += 1) {
    let c = textureLoad(u_currentTexture, clamp(px + vec2<i32>(dx, dy), vec2<i32>(0), size - vec2<i32>(1)), 0);
    lo = min(lo, c);
    hi = max(hi, c);
  } }
  let fw = aura.u_invViewProj * vec4<f32>(clip, 1.0, 1.0);
  let nw = aura.u_invViewProj * vec4<f32>(clip, 0.0, 1.0);
  let dir = normalize(fw.xyz / fw.w - nw.xyz / nw.w);
  let pc = aura.u_prevViewProj * vec4<f32>(aura.u_cameraPosition + dir * aura.u_taaParams.z, 1.0);
  let ndc = pc.xy / max(pc.w, 1e-4);
  let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  let hist = clamp(textureSampleLevel(u_historyTexture, u_historySampler, clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0), lo, hi);
  let valid = aura.u_taaParams.y > 0.5 && pc.w > 1e-4 && all(uv >= vec2<f32>(0.0)) && all(uv <= vec2<f32>(1.0));
  return select(cur, mix(hist, cur, aura.u_taaParams.x), valid);
}`
  };
}

/** Which terms the aerial apply program variant evaluates. */
export interface SkyAerialShaderOptions {
  /** `multiply`: color *= T_aerial * cloudShadow. `add`: color += inscatter_aerial. */
  readonly stage: "multiply" | "add";
  readonly aerial: boolean;
  readonly cloudShadows: boolean;
}

const AERIAL_BASE_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_invViewProj", kind: "mat4" },
  { name: "u_cameraPosition", kind: "vec3" },
  { name: "u_cameraForward", kind: "vec3" },
  { name: "u_depthLinearize", kind: "vec4" },
  // x cloud-shadow share of the lit colour, y metres->km, z background view-z threshold (fraction of far),
  // w background window-depth threshold (standard depth; the sky triangle is drawn at clip z 0.999999 and writes depth)
  { name: "u_apParams", kind: "vec4" },
  { name: "u_sunDirection", kind: "vec3" }
];
const HILLAIRE_AERIAL_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_planetRadii", kind: "vec4" },
  { name: "u_rayleigh", kind: "vec4" },
  { name: "u_mieScatter", kind: "vec4" },
  { name: "u_mieExtinct", kind: "vec4" },
  { name: "u_ozone", kind: "vec4" },
  { name: "u_ozoneGround", kind: "vec4" },
  { name: "u_solar", kind: "vec4" }
];
const CLOUD_SHADOW_BINDINGS: readonly PortableShaderBinding[] = VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS.filter((binding) =>
  binding.name === "u_wind" || binding.name === "u_cloudLayer" || binding.name === "u_cloudShape" || binding.name === "u_cloudMisc" ||
  binding.name === "u_cloudNoise");

export function skyAerialPortableBindings(options: SkyAerialShaderOptions): readonly PortableShaderBinding[] {
  return [
    ...AERIAL_BASE_BINDINGS,
    ...(options.aerial ? HILLAIRE_AERIAL_BINDINGS : []),
    ...(options.cloudShadows && options.stage === "multiply" ? CLOUD_SHADOW_BINDINGS : []),
    { name: "u_sceneDepth", kind: "depth2d", required: true }
  ];
}

/** GLSL 300 es aerial-perspective / cloud-shadow apply fragment (one variant per stage and term set). */
export function skyAerialFragmentGlsl(options: SkyAerialShaderOptions): string {
  const multiply = options.stage === "multiply";
  const shadows = options.cloudShadows && multiply;
  const neutral = multiply ? "vec4(1.0)" : "vec4(0.0, 0.0, 0.0, 0.0)";
  return `#version 300 es
// ${SKY_AERIAL_MARKER} ${options.stage} fragment
precision highp float;
uniform mat4 u_invViewProj;
uniform vec3 u_cameraPosition;
uniform vec3 u_cameraForward;
uniform vec4 u_depthLinearize;
uniform vec4 u_apParams;
uniform vec3 u_sunDirection;
uniform highp sampler2D u_sceneDepth;
${options.aerial ? `uniform vec4 u_planetRadii;
uniform vec4 u_rayleigh;
uniform vec4 u_mieScatter;
uniform vec4 u_mieExtinct;
uniform vec4 u_ozone;
uniform vec4 u_ozoneGround;
uniform vec4 u_solar;
${HILLAIRE_ATMOSPHERE_GLSL}` : ""}
${shadows ? `uniform vec4 u_wind;
uniform vec4 u_cloudLayer;
uniform vec4 u_cloudShape;
uniform vec4 u_cloudMisc;
${VOLUMETRIC_CLOUD_DENSITY_GLSL}
${CLOUD_SUN_TRANSMITTANCE_GLSL}` : ""}
in vec2 v_clip;
layout(location=0) out vec4 o_color;

float a3dSceneViewZ(float depth) {
  if (u_depthLinearize.w == 2.0) return u_depthLinearize.x * pow(u_depthLinearize.y / u_depthLinearize.x, depth);
  if (u_depthLinearize.w > 0.5) depth = 1.0 - depth;
  if (u_depthLinearize.z > 0.5) return mix(u_depthLinearize.x, u_depthLinearize.y, depth);
  return u_depthLinearize.x * u_depthLinearize.y / max(u_depthLinearize.y - depth * (u_depthLinearize.y - u_depthLinearize.x), 1e-4);
}
${options.aerial && multiply ? `
vec3 a3dAerialTransmittance(vec3 d, float distanceKm) {
  float r0 = u_planetRadii.x + u_planetRadii.z;
  float ds = max(distanceKm, 0.0) / 8.0;
  vec3 tau = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float t = (float(i) + 0.5) * ds;
    vec3 pos = vec3(d.x * t, r0 + d.y * t, d.z * t);
    vec3 sS; vec3 sT; vec3 rS; vec3 mS;
    a3dHillaireMedium(max(0.0, length(pos) - u_planetRadii.x), u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround.w, sS, sT, rS, mS);
    tau += sT * ds;
  }
  return exp(-tau);
}` : ""}
${shadows ? `
// World position of the depth texel at pixel px (clip from the pixel centre).
vec3 a3dDepthWorld(ivec2 px, vec2 size) {
  ivec2 c = clamp(px, ivec2(0), ivec2(size) - 1);
  float z = a3dSceneViewZ(texelFetch(u_sceneDepth, c, 0).r);
  vec2 clip = (vec2(c) + 0.5) / size * 2.0 - 1.0;
  vec4 fw = u_invViewProj * vec4(clip, 1.0, 1.0);
  vec4 nw = u_invViewProj * vec4(clip, 0.0, 1.0);
  vec3 dir = normalize(fw.xyz / fw.w - nw.xyz / nw.w);
  return u_cameraPosition + dir * (z / max(dot(dir, normalize(u_cameraForward)), 1e-3));
}
// Surface normal from the depth copy. Fixed-point depth steps grow with distance (tens of metres at kilometres), so
// the finite-difference baseline grows with distance and, per axis, the one-sided difference that stays on the
// surface (smaller depth change) is used; the sign is chosen to face the camera.
vec3 a3dDepthNormal(vec3 p, float dist) {
  vec2 size = vec2(textureSize(u_sceneDepth, 0));
  ivec2 px = ivec2(gl_FragCoord.xy);
  int r = int(clamp(dist / 400.0, 1.0, 12.0));
  vec3 xp = a3dDepthWorld(px + ivec2(r, 0), size) - p, xm = p - a3dDepthWorld(px - ivec2(r, 0), size);
  vec3 yp = a3dDepthWorld(px + ivec2(0, r), size) - p, ym = p - a3dDepthWorld(px - ivec2(0, r), size);
  vec3 dx = dot(xp, xp) < dot(xm, xm) ? xp : xm;
  vec3 dy = dot(yp, yp) < dot(ym, ym) ? yp : ym;
  vec3 n = cross(dx, dy);
  if (dot(n, n) <= 1e-12) return vec3(0.0);
  n = normalize(n);
  return dot(n, u_cameraPosition - p) < 0.0 ? -n : n;
}
// Sun transmittance through the deck above worldPos (same density field the clouds draw), faded out at low sun. It
// only removes direct sunlight: surfaces turned away from the sun (their colour is sky light alone) keep it.
float a3dCloudGroundShadow(vec3 worldPos, float dist) {
  vec3 s = normalize(u_sunDirection);
  vec3 n = a3dDepthNormal(worldPos, dist);
  float direct = dot(n, n) > 0.0 ? smoothstep(0.0, 0.2, dot(n, s)) : 1.0;
  float fade = smoothstep(0.02, 0.16, s.y);
  return 1.0 - u_apParams.x * fade * direct * (1.0 - a3dCloudSunTransmittance(worldPos, s));
}` : ""}

void main() {
  float depth = texelFetch(u_sceneDepth, ivec2(gl_FragCoord.xy), 0).r;
  float viewZ = a3dSceneViewZ(depth);
  float stdDepth = u_depthLinearize.w > 0.5 && u_depthLinearize.w < 1.5 ? 1.0 - depth : depth;
  if (viewZ >= u_depthLinearize.y * u_apParams.z || (u_depthLinearize.w != 2.0 && stdDepth >= u_apParams.w)) { o_color = ${neutral}; return; }
  vec4 farW = u_invViewProj * vec4(v_clip, 1.0, 1.0);
  vec4 nearW = u_invViewProj * vec4(v_clip, 0.0, 1.0);
  vec3 d = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  float dist = viewZ / max(dot(d, normalize(u_cameraForward)), 1e-3);
${multiply ? `  vec3 f = vec3(1.0);
${options.aerial ? "  f *= a3dAerialTransmittance(d, dist * u_apParams.y);\n" : ""}${shadows ? "  f *= a3dCloudGroundShadow(u_cameraPosition + d * dist, dist);\n" : ""}  o_color = vec4(f, 1.0);` : `  vec3 inscatter; vec3 transmittance;
  a3dHillaireAerialPerspective(d, dist * u_apParams.y, normalize(u_sunDirection), u_planetRadii, u_rayleigh, u_mieScatter, u_mieExtinct, u_ozone, u_ozoneGround, u_solar, inscatter, transmittance);
  o_color = vec4(inscatter, 0.0);`}
}
`;
}

/** WGSL twin of `skyAerialFragmentGlsl`. */
export function skyAerialWgsl(options: SkyAerialShaderOptions): NativeShaderStages {
  const multiply = options.stage === "multiply";
  const shadows = options.cloudShadows && multiply;
  const neutral = multiply ? "vec4<f32>(1.0)" : "vec4<f32>(0.0)";
  const fragment = /* wgsl */ `
// ${SKY_AERIAL_MARKER} ${options.stage} fragment
/* @aura3d-bindings */
${options.aerial ? HILLAIRE_ATMOSPHERE_WGSL : ""}
${shadows ? `${VOLUMETRIC_CLOUD_DENSITY_WGSL}\n${CLOUD_SUN_TRANSMITTANCE_WGSL}` : ""}
fn a3dSceneViewZ(depthIn: f32) -> f32 {
  let lin = aura.u_depthLinearize;
  if (lin.w == 2.0) { return lin.x * pow(lin.y / lin.x, depthIn); }
  let depth = select(depthIn, 1.0 - depthIn, lin.w > 0.5);
  if (lin.z > 0.5) { return mix(lin.x, lin.y, depth); }
  return lin.x * lin.y / max(lin.y - depth * (lin.y - lin.x), 1e-4);
}
${options.aerial && multiply ? `
fn a3dAerialTransmittance(d: vec3<f32>, distanceKm: f32) -> vec3<f32> {
  let r0 = aura.u_planetRadii.x + aura.u_planetRadii.z;
  let ds = max(distanceKm, 0.0) / 8.0;
  var tau = vec3<f32>(0.0);
  for (var i = 0; i < 8; i += 1) {
    let t = (f32(i) + 0.5) * ds;
    let pos = vec3<f32>(d.x * t, r0 + d.y * t, d.z * t);
    let m = a3dHillaireMedium(max(0.0, length(pos) - aura.u_planetRadii.x), aura.u_rayleigh, aura.u_mieScatter, aura.u_mieExtinct, aura.u_ozone, aura.u_ozoneGround.w);
    tau += m.sigmaT * ds;
  }
  return exp(-tau);
}` : ""}
${shadows ? `
fn a3dDepthWorld(px: vec2<i32>, size: vec2<i32>) -> vec3<f32> {
  let c = clamp(px, vec2<i32>(0), size - vec2<i32>(1));
  let z = a3dSceneViewZ(textureLoad(u_sceneDepthTexture, c, 0));
  // Render targets are top-row-first on WebGPU: pixel row 0 is clip y = +1.
  let uv = (vec2<f32>(c) + vec2<f32>(0.5)) / vec2<f32>(size);
  let clip = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let fw = aura.u_invViewProj * vec4<f32>(clip, 1.0, 1.0);
  let nw = aura.u_invViewProj * vec4<f32>(clip, 0.0, 1.0);
  let dir = normalize(fw.xyz / fw.w - nw.xyz / nw.w);
  return aura.u_cameraPosition + dir * (z / max(dot(dir, normalize(aura.u_cameraForward)), 1e-3));
}
fn a3dDepthNormal(p: vec3<f32>, dist: f32, px: vec2<i32>) -> vec3<f32> {
  let size = vec2<i32>(textureDimensions(u_sceneDepthTexture));
  let r = i32(clamp(dist / 400.0, 1.0, 12.0));
  let xp = a3dDepthWorld(px + vec2<i32>(r, 0), size) - p;
  let xm = p - a3dDepthWorld(px - vec2<i32>(r, 0), size);
  let yp = a3dDepthWorld(px + vec2<i32>(0, r), size) - p;
  let ym = p - a3dDepthWorld(px - vec2<i32>(0, r), size);
  let dx = select(xm, xp, dot(xp, xp) < dot(xm, xm));
  let dy = select(ym, yp, dot(yp, yp) < dot(ym, ym));
  let n0 = cross(dx, dy);
  if (dot(n0, n0) <= 1e-12) { return vec3<f32>(0.0); }
  let n = normalize(n0);
  return select(n, -n, dot(n, aura.u_cameraPosition - p) < 0.0);
}
fn a3dCloudGroundShadow(worldPos: vec3<f32>, dist: f32, px: vec2<i32>) -> f32 {
  let s = normalize(aura.u_sunDirection);
  let n = a3dDepthNormal(worldPos, dist, px);
  let direct = select(1.0, smoothstep(0.0, 0.2, dot(n, s)), dot(n, n) > 0.0);
  let fade = smoothstep(0.02, 0.16, s.y);
  return 1.0 - aura.u_apParams.x * fade * direct * (1.0 - a3dCloudSunTransmittance(worldPos, s));
}` : ""}

@fragment fn fs_main(@builtin(position) fragCoord: vec4<f32>, @location(0) clip: vec2<f32>) -> @location(0) vec4<f32> {
  let depthSize = vec2<i32>(textureDimensions(u_sceneDepthTexture));
  let texel = clamp(vec2<i32>(fragCoord.xy), vec2<i32>(0), depthSize - vec2<i32>(1));
  let rawDepth = textureLoad(u_sceneDepthTexture, texel, 0);
  let viewZ = a3dSceneViewZ(rawDepth);
  let stdDepth = select(rawDepth, 1.0 - rawDepth, aura.u_depthLinearize.w > 0.5 && aura.u_depthLinearize.w < 1.5);
  if (viewZ >= aura.u_depthLinearize.y * aura.u_apParams.z || (aura.u_depthLinearize.w != 2.0 && stdDepth >= aura.u_apParams.w)) { return ${neutral}; }
  let farW = aura.u_invViewProj * vec4<f32>(clip, 1.0, 1.0);
  let nearW = aura.u_invViewProj * vec4<f32>(clip, 0.0, 1.0);
  let d = normalize(farW.xyz / farW.w - nearW.xyz / nearW.w);
  let dist = viewZ / max(dot(d, normalize(aura.u_cameraForward)), 1e-3);
${multiply ? `  var f = vec3<f32>(1.0);
${options.aerial ? "  f = f * a3dAerialTransmittance(d, dist * aura.u_apParams.y);\n" : ""}${shadows ? "  f = f * a3dCloudGroundShadow(aura.u_cameraPosition + d * dist, dist, texel);\n" : ""}  return vec4<f32>(f, 1.0);` : `  let ap = a3dHillaireAerialPerspective(d, dist * aura.u_apParams.y, normalize(aura.u_sunDirection), aura.u_planetRadii, aura.u_rayleigh, aura.u_mieScatter, aura.u_mieExtinct, aura.u_ozone, aura.u_ozoneGround, aura.u_solar);
  return vec4<f32>(ap.inscatter, 0.0);`}
}`;
  return { vertex: skyVertexWgsl(skyClipZLiteral(0)), fragment };
}

function aerialVertexGlsl(): string {
  return `#version 300 es
// ${SKY_AERIAL_MARKER} vertex
in vec2 a_pos;
out vec2 v_clip;
void main() {
  v_clip = a_pos;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;
}

/** dst *= src (colour only; destination alpha kept). */
export const SKY_AERIAL_MULTIPLY_BLEND: BlendMode = {
  kind: "custom",
  color: { equation: "add", src: "dst-color", dst: "zero" },
  alpha: { equation: "add", src: "zero", dst: "one" }
};
/** dst += src (colour only; destination alpha kept). */
export const SKY_AERIAL_ADD_BLEND: BlendMode = {
  kind: "custom",
  color: { equation: "add", src: "one", dst: "one" },
  alpha: { equation: "add", src: "zero", dst: "one" }
};

/** Inputs of one aerial-perspective / cloud-shadow application. */
export interface SkyAerialInput {
  readonly hillaire: HillaireAtmosphereFrame | null;
  readonly clouds: VolumetricCloudsFrame | null;
  readonly sceneDepth: Texture;
  readonly depthLinearize: readonly [number, number, number, number];
  readonly invViewProj: Float32Array;
  readonly cameraPosition: Vec3;
  readonly cameraForward: Vec3;
  readonly timeSeconds: number;
  /** Baked cloud noise volume (`SkyCloudsRenderer.noiseTexture()`); required for cloud shadows. */
  readonly cloudNoise?: Texture | null;
}

/**
 * Per-device cloud + aerial renderer. Programs are cached per variant and dropped when the device generation
 * changes (context restore); the reduced-resolution cloud target is resized on demand.
 */
export class SkyCloudsRenderer {
  private readonly programs = new Map<string, RenderShaderProgram>();
  private programGeneration: number | undefined;
  private fullscreen: Geometry | null = null;
  private target: RenderTarget | null = null;
  /** Ping-pong temporal history of the resolved deck. */
  private history: [RenderTarget | null, RenderTarget | null] = [null, null];
  private historyIndex = 0;
  private historyValid = false;
  private frameCounter = 0;
  private lastViewProj: Float32Array | null = null;
  private lastCameraPosition: Vec3 | null = null;
  private noise: RenderTarget | null = null;
  private noiseGeneration: number | undefined;

  constructor(private readonly device: RenderDevice) {}

  /**
   * The tileable cloud noise volume (CloudNoise.ts), baked on the GPU once per device generation: one
   * CLOUD_NOISE_SIZE^3 rgba8 3D render target, one fullscreen draw per slice. Leaves the caller's target bound.
   */
  noiseTexture(): Texture {
    if (this.noise && !this.noise.disposed && this.noiseGeneration === this.device.generation) return this.noise.colorTexture;
    this.noise?.dispose();
    const n = CLOUD_NOISE_SIZE;
    const volume = this.device.createRenderTarget({ width: n, height: n, dimension: "3d", layers: n, format: "rgba8", depth: false, label: "prd07.sky.clouds.noise" });
    const slices = volume.layerTargets ?? [];
    const geometry = this.geometry();
    const vertexBuffer = geometry.vertexBuffer.upload(this.device);
    const shader = this.program("noise-bake", () => ({
      label: "prd07.sky.clouds.noise-bake",
      vertex: cloudNoiseBakeVertexGlsl(),
      fragment: cloudNoiseBakeFragmentGlsl(),
      marker: CLOUD_NOISE_BAKE_MARKER,
      ...(this.device.kind === "webgpu" ? { webgpu: cloudNoiseBakeWgsl(), portableBindings: NOISE_BAKE_BINDINGS } : {})
    }));
    const prev = this.device.getRenderTarget?.() ?? null;
    try {
      for (let z = 0; z < n; z++) {
        this.device.setRenderTarget(slices[z] ?? volume);
        const uniforms = new Map<string, UniformValue>([["u_noiseSlice", [z, n, 0, 0]]]);
        this.device.draw({
          label: "prd07.sky.clouds.noise-bake", topology: "triangles", vertexBuffer, vertexFormat: geometry.vertexBuffer.format,
          vertexCount: 3, shader, uniforms,
          renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" }
        });
      }
    } finally {
      this.device.setRenderTarget(prev);
    }
    this.noise = volume;
    this.noiseGeneration = this.device.generation;
    return volume.colorTexture;
  }

  private program(key: string, create: () => Parameters<RenderDevice["createShaderProgram"]>[0]): RenderShaderProgram {
    if (this.programGeneration !== this.device.generation) {
      this.disposePrograms();
      this.programGeneration = this.device.generation;
    }
    let p = this.programs.get(key);
    if (p?.disposed) { this.programs.delete(key); p = undefined; }
    if (!p) {
      p = this.device.createShaderProgram(create());
      this.programs.set(key, p);
    }
    return p;
  }

  private geometry(): Geometry {
    return this.fullscreen ?? (this.fullscreen = fullscreenTriangle());
  }

  private cloudsProgram(frame: VolumetricCloudsFrame, marchSteps: number, lightSteps: number, clipZ: number): RenderShaderProgram {
    const options = { clipZ, marchSteps, lightSteps, lightShafts: frame.lightShafts, aerialHaze: frame.aerialHaze };
    const key = `clouds|${marchSteps}|${lightSteps}|${frame.lightShafts ? 1 : 0}|${frame.aerialHaze ? 1 : 0}|${skyClipZLiteral(clipZ)}`;
    return this.program(key, () => ({
      label: `prd07.sky.clouds.${marchSteps}x${lightSteps}`,
      vertex: volumetricCloudsVertexGlsl(clipZ),
      fragment: volumetricCloudsFragmentGlsl(options),
      marker: VOLUMETRIC_CLOUDS_SHADER_MARKER,
      ...(this.device.kind === "webgpu" ? { webgpu: volumetricCloudsWgsl(options), portableBindings: VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS } : {})
    }));
  }

  private cloudsUniforms(frame: VolumetricCloudsFrame, invViewProj: Float32Array, cameraPosition: Vec3, timeSeconds: number, frameIndex = 0): Map<string, UniformValue> {
    const uniforms = new Map<string, UniformValue>();
    uniforms.set("u_cloudNoise", new TextureBinding({ name: "u_cloudNoise", texture: this.noiseTexture(), sampler: CLOUD_NOISE_SAMPLER, required: true }));
    uniforms.set("u_invViewProj", invViewProj);
    uniforms.set("u_cameraPosition", [cameraPosition[0], cameraPosition[1], cameraPosition[2]]);
    // Main view: the jitter rotates per frame and the resolve pass accumulates it; environment capture keeps frame 0.
    for (const [name, value] of Object.entries(packVolumetricCloudsUniforms(frame, timeSeconds, frameIndex))) uniforms.set(name, [...value]);
    return uniforms;
  }

  /**
   * Main view: raymarch into the reduced-resolution target, then composite over the bound target at the far
   * plane (premultiplied, depth-tested when `depthTested`). Leaves the caller's target bound.
   */
  drawClouds(o: {
    readonly frame: VolumetricCloudsFrame;
    readonly budget: SkyCloudsBudget;
    readonly invViewProj: Float32Array;
    readonly cameraPosition: Vec3;
    readonly timeSeconds: number;
    readonly width: number;
    readonly height: number;
    readonly clipZ: number;
    readonly depthTested: boolean;
  }): readonly [number, number] {
    const w = Math.max(1, Math.ceil(o.width / o.budget.downscale));
    const h = Math.max(1, Math.ceil(o.height / o.budget.downscale));
    if (!this.target || this.target.disposed || this.target.width !== w || this.target.height !== h) {
      this.target?.dispose();
      this.target = this.device.createRenderTarget({ width: w, height: h, format: "rgba16f", label: "prd07.sky.clouds" });
      for (const t of this.history) t?.dispose();
      this.history = [
        this.device.createRenderTarget({ width: w, height: h, format: "rgba16f", label: "prd07.sky.clouds.history-0" }),
        this.device.createRenderTarget({ width: w, height: h, format: "rgba16f", label: "prd07.sky.clouds.history-1" })
      ];
      this.historyValid = false;
    }
    const viewProj = new Float32Array(invertMat4(o.invViewProj as unknown as import("@aura3d/scene").Mat4) as unknown as Float32Array);
    const moved = this.lastCameraPosition
      ? Math.hypot(o.cameraPosition[0] - this.lastCameraPosition[0], o.cameraPosition[1] - this.lastCameraPosition[1], o.cameraPosition[2] - this.lastCameraPosition[2])
      : Infinity;
    const historyUsable = this.historyValid && this.lastViewProj !== null && moved < SKY_CLOUDS_HISTORY_RESET_DISTANCE &&
      this.history.every((t) => t && !t.disposed);
    const frameIndex = this.frameCounter++ % 16;
    const geometry = this.geometry();
    const vertexBuffer = geometry.vertexBuffer.upload(this.device);
    const prev = this.device.getRenderTarget?.() ?? null;
    this.device.setRenderTarget(this.target);
    try {
      // Every fragment of the fullscreen triangle writes (rgb, a); no clear is needed.
      this.device.draw({
        label: "prd07.sky.clouds.march",
        topology: "triangles",
        vertexBuffer,
        vertexFormat: geometry.vertexBuffer.format,
        vertexCount: 3,
        shader: this.cloudsProgram(o.frame, o.budget.marchSteps, o.budget.lightSteps, SKY_STANDARD_CLIP_Z),
        uniforms: this.cloudsUniforms(o.frame, o.invViewProj, o.cameraPosition, o.timeSeconds, frameIndex),
        renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" }
      });
      const read = this.history[this.historyIndex]!;
      const write = this.history[1 - this.historyIndex]!;
      this.device.setRenderTarget(write);
      const resolveUniforms = new Map<string, UniformValue>();
      resolveUniforms.set("u_invViewProj", o.invViewProj);
      resolveUniforms.set("u_prevViewProj", this.lastViewProj ?? viewProj);
      resolveUniforms.set("u_cameraPosition", [o.cameraPosition[0], o.cameraPosition[1], o.cameraPosition[2]]);
      resolveUniforms.set("u_taaParams", [SKY_CLOUDS_TEMPORAL_WEIGHT, historyUsable ? 1 : 0, SKY_CLOUDS_REPROJECT_DISTANCE, 0]);
      resolveUniforms.set("u_current", new TextureBinding({ name: "u_current", texture: this.target.colorTexture, required: true }));
      resolveUniforms.set("u_history", new TextureBinding({ name: "u_history", texture: read.colorTexture, required: true }));
      this.device.draw({
        label: "prd07.sky.clouds.resolve",
        topology: "triangles",
        vertexBuffer,
        vertexFormat: geometry.vertexBuffer.format,
        vertexCount: 3,
        shader: this.program("resolve", () => ({
          label: "prd07.sky.clouds.resolve",
          vertex: aerialVertexGlsl().replace(`// ${SKY_AERIAL_MARKER} vertex`, `// ${SKY_CLOUDS_RESOLVE_MARKER} vertex`),
          fragment: cloudsResolveFragmentGlsl(),
          marker: SKY_CLOUDS_RESOLVE_MARKER,
          ...(this.device.kind === "webgpu" ? { webgpu: cloudsResolveWgsl(), portableBindings: RESOLVE_BINDINGS } : {})
        })),
        uniforms: resolveUniforms,
        renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" }
      });
      this.historyIndex = 1 - this.historyIndex;
      this.historyValid = true;
      this.lastViewProj = viewProj;
      this.lastCameraPosition = [o.cameraPosition[0], o.cameraPosition[1], o.cameraPosition[2]];
    } finally {
      this.device.setRenderTarget(prev);
    }
    const resolved = this.history[this.historyIndex]!;
    const composite = this.program(`composite|${skyClipZLiteral(o.clipZ)}`, () => ({
      label: "prd07.sky.clouds.composite",
      vertex: volumetricCloudsVertexGlsl(o.clipZ).replace(`// ${VOLUMETRIC_CLOUDS_SHADER_MARKER} vertex`, `// ${SKY_CLOUDS_COMPOSITE_MARKER} vertex`),
      fragment: cloudsCompositeFragmentGlsl(),
      marker: SKY_CLOUDS_COMPOSITE_MARKER,
      ...(this.device.kind === "webgpu" ? { webgpu: cloudsCompositeWgsl(o.clipZ), portableBindings: COMPOSITE_BINDINGS } : {})
    }));
    const uniforms = new Map<string, UniformValue>();
    uniforms.set("u_clouds", new TextureBinding({ name: "u_clouds", texture: resolved.colorTexture, required: true }));
    this.device.draw({
      label: "prd07.sky.clouds.composite",
      topology: "triangles",
      vertexBuffer,
      vertexFormat: geometry.vertexBuffer.format,
      vertexCount: 3,
      shader: composite,
      uniforms,
      renderState: o.depthTested
        ? { depthTest: true, depthWrite: false, cullMode: "none", blend: true, blendMode: "premultiplied", depthCompare: "less-equal" }
        : { depthTest: false, depthWrite: false, cullMode: "none", blend: true, blendMode: "premultiplied", depthCompare: "always" }
    });
    return [w, h];
  }

  /** Environment capture: raymarch straight into the bound cube face (premultiplied over the sky just drawn). */
  drawCloudsDirect(frame: VolumetricCloudsFrame, invViewProj: Float32Array, cameraPosition: Vec3, timeSeconds: number, clipZ: number): void {
    const geometry = this.geometry();
    this.device.draw({
      label: "prd07.sky.clouds.capture",
      topology: "triangles",
      vertexBuffer: geometry.vertexBuffer.upload(this.device),
      vertexFormat: geometry.vertexBuffer.format,
      vertexCount: 3,
      shader: this.cloudsProgram(frame, SKY_CLOUDS_CAPTURE_BUDGET.marchSteps, SKY_CLOUDS_CAPTURE_BUDGET.lightSteps, clipZ),
      uniforms: this.cloudsUniforms(frame, invViewProj, cameraPosition, timeSeconds),
      renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: true, blendMode: "premultiplied", depthCompare: "always" }
    });
  }

  private aerialProgram(options: SkyAerialShaderOptions): RenderShaderProgram {
    const key = `aerial|${options.stage}|${options.aerial ? 1 : 0}|${options.cloudShadows ? 1 : 0}`;
    return this.program(key, () => ({
      label: `prd07.sky.aerial.${options.stage}`,
      vertex: aerialVertexGlsl(),
      fragment: skyAerialFragmentGlsl(options),
      marker: SKY_AERIAL_MARKER,
      ...(this.device.kind === "webgpu" ? { webgpu: skyAerialWgsl(options), portableBindings: skyAerialPortableBindings(options) } : {})
    }));
  }

  /** Uniforms of an aerial variant: exactly its declared bindings. */
  static aerialUniforms(input: SkyAerialInput, options: SkyAerialShaderOptions): Map<string, UniformValue> {
    const u = new Map<string, UniformValue>();
    u.set("u_invViewProj", input.invViewProj);
    u.set("u_cameraPosition", [...input.cameraPosition]);
    u.set("u_cameraForward", [...input.cameraForward]);
    u.set("u_depthLinearize", [...input.depthLinearize]);
    const shadowShare = input.clouds ? Math.min(1, Math.max(0, input.clouds.shadowStrength)) * 0.8 : 0;
    u.set("u_apParams", [shadowShare, 0.001 * HILLAIRE_AERIAL_DISTANCE_SCALE, 0.9995, SKY_BACKGROUND_DEPTH_THRESHOLD]);
    u.set("u_sunDirection", [...(input.hillaire?.sunDirection ?? input.clouds?.sunDirection ?? [0, 1, 0])]);
    if (options.aerial && input.hillaire) {
      const packed = packHillaireUniforms(input.hillaire);
      for (const name of ["u_planetRadii", "u_rayleigh", "u_mieScatter", "u_mieExtinct", "u_ozone", "u_ozoneGround", "u_solar"] as const) u.set(name, [...packed[name]]);
    }
    if (options.cloudShadows && options.stage === "multiply" && input.clouds) {
      const packed = packVolumetricCloudsUniforms(input.clouds, input.timeSeconds, 0);
      for (const name of ["u_wind", "u_cloudLayer", "u_cloudShape", "u_cloudMisc"] as const) u.set(name, [...packed[name]]);
      u.set("u_cloudNoise", new TextureBinding({ name: "u_cloudNoise", texture: input.cloudNoise ?? null, sampler: CLOUD_NOISE_SAMPLER, required: true }));
    }
    u.set("u_sceneDepth", new TextureBinding({ name: "u_sceneDepth", texture: input.sceneDepth, sampler: PRD07_DEPTH_SAMPLER, required: true }));
    return u;
  }

  /** Apply aerial perspective and/or cloud shadows to the opaque pixels of `target` (restores the bound target). */
  applyAerial(target: RenderTarget | null, input: SkyAerialInput, terms: { readonly aerial: boolean; readonly cloudShadows: boolean }): void {
    const aerial = terms.aerial && input.hillaire !== null;
    const cloudShadows = terms.cloudShadows && input.clouds !== null;
    if (!aerial && !cloudShadows) return;
    if (cloudShadows && !input.cloudNoise) input = { ...input, cloudNoise: this.noiseTexture() };
    const geometry = this.geometry();
    const vertexBuffer = geometry.vertexBuffer.upload(this.device);
    const prev = this.device.getRenderTarget?.() ?? null;
    if (target !== prev) this.device.setRenderTarget(target);
    try {
      const stages: SkyAerialShaderOptions[] = [{ stage: "multiply", aerial, cloudShadows }];
      if (aerial) stages.push({ stage: "add", aerial, cloudShadows: false });
      for (const options of stages) {
        this.device.draw({
          label: `prd07.sky.aerial.${options.stage}`,
          topology: "triangles",
          vertexBuffer,
          vertexFormat: geometry.vertexBuffer.format,
          vertexCount: 3,
          shader: this.aerialProgram(options),
          uniforms: SkyCloudsRenderer.aerialUniforms(input, options),
          renderState: {
            depthTest: false, depthWrite: false, cullMode: "none", blend: true, depthCompare: "always",
            blendMode: options.stage === "multiply" ? SKY_AERIAL_MULTIPLY_BLEND : SKY_AERIAL_ADD_BLEND
          }
        });
      }
    } finally {
      if (target !== prev) this.device.setRenderTarget(prev);
    }
  }

  dispose(): void {
    try {
      this.disposePrograms();
    } finally {
      this.target?.dispose();
      this.target = null;
      for (const t of this.history) t?.dispose();
      this.history = [null, null];
      this.historyValid = false;
      this.noise?.dispose();
      this.noise = null;
      this.fullscreen?.dispose();
      this.fullscreen = null;
    }
  }

  private disposePrograms(): void {
    const programs = [...this.programs.values()];
    this.programs.clear();
    for (const program of programs) if (!program.disposed) program.dispose?.();
  }
}

const renderers = new WeakMap<RenderDevice, SkyCloudsRenderer>();

export function skyCloudsRendererFor(device: RenderDevice): SkyCloudsRenderer {
  let r = renderers.get(device);
  if (!r) renderers.set(device, (r = new SkyCloudsRenderer(device)));
  return r;
}
