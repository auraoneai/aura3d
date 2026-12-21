/**
 * Aura3D 6.4.2 (WP-09) — Public Pure Builders for Underwater Biome, Underwater
 * Optical Post-Pass, Buoyant Dive Camera, Next-Gen Open Ocean / Stylized / Ripple-Tank
 * Water, and 3D Volumetric Backlit Waterfalls.
 *
 * Pure, side-effect-free builders (zero top-level side effects, zero Three.js).
 */

import type { ShaderSources } from "@aura3d/rendering";
import {
  BuoyantCameraRig,
  DEFAULT_UNDERWATER_ABSORPTION,
  DiveEntryShockController,
  InteractiveWaterTank,
  OceanFftCascadeSimulator,
  VolumetricWaterfallSystem,
  createInteractiveTankComputeWgsl,
  createInteractiveTankShaderSources,
  createOceanFftComputeShaders,
  createOceanFftSurfaceShaderSources,
  createStylizedWaterShaderSources,
  createUnderwaterKelpShaderSources,
  createUnderwaterPostShaderSources,
  evaluateBeerLambertTransmittance,
  evaluateBreakwaterSpray,
  evaluateChromaticCaustics,
  evaluateShoreBreaker,
  evaluateSnellsWindow,
  evaluateSplitWaterlineMeniscus,
  evaluateStylizedWaterBand,
  evaluateVolumetricSunbeamCaustics,
  generateUnderwaterBiome,
  isUnderwaterPoint,
  packStylizedWaterUniforms,
  resolveOceanPreset,
  resolveStylizedWaterConfig,
  sampleFourPointBuoyancy,
  stepUnderwaterBiome,
  type BeaufortOceanPreset,
  type BreakwaterSpraySample,
  type BuoyantCameraState,
  type BuoyantCameraStepInput,
  type BuoyantProbeCount,
  type DiveEntryShockState,
  type InteractiveTankBoundaryMode,
  type OceanBackendPreference,
  type OceanCascadeCount,
  type OceanFftComputeShaderBundle,
  type OceanSample,
  type OceanSeaState,
  type OceanSpectrumKind,
  type ShoreBreakerConfig,
  type ShoreBreakerSample,
  type SnellsWindowSample,
  type SplitWaterlineMeniscusState,
  type StylizedWaterBandSample,
  type StylizedWaterConfig,
  type StylizedWaterOptions,
  type StylizedWaterUniformValues,
  type UnderwaterBiomeBounds,
  type UnderwaterBiomeState,
  type VolumetricWaterfallGeometryData,
  type VolumetricWaterfallSpraySample
} from "@aura3d/rendering/world";
import type { AuraCameraPose, AuraCameraRig, AuraCameraRigContext } from "../../contracts/camera.js";
import { parseAuraColorLinear } from "../color.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import type { AuraColor, AuraCustomMaterialSpec, AuraCustomUniformSpec, AuraGroupNode, AuraMaterialSpec, AuraSceneNode, AuraTransformSpec, AuraVec3 } from "../nodes/types.js";
import { geometry as geometryNodes } from "../nodes/geometry.js";
import { group } from "../nodes/groups.js";
import { instances } from "../nodes/instances.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import type { AuraWorldNodeBase } from "./types.js";
import {
  FOAM_FRAGMENT_GLSL,
  FOAM_FRAGMENT_WGSL,
  FOAM_VERTEX_GLSL,
  FOAM_VERTEX_WGSL,
  KELP_FRAGMENT_GLSL,
  KELP_FRAGMENT_WGSL,
  KELP_VERTEX_GLSL,
  KELP_VERTEX_WGSL,
  PARTICLE_FRAGMENT_GLSL,
  PARTICLE_FRAGMENT_WGSL,
  PARTICLE_VERTEX_GLSL,
  PARTICLE_VERTEX_WGSL,
  SEABED_FRAGMENT_GLSL,
  SEABED_FRAGMENT_WGSL,
  SEABED_VERTEX_GLSL,
  SEABED_VERTEX_WGSL,
  SWIM_FRAGMENT_GLSL,
  SWIM_FRAGMENT_WGSL,
  SWIM_VERTEX_GLSL,
  SWIM_VERTEX_WGSL,
  WATERFALL_VOLUME_FRAGMENT_GLSL,
  WATERFALL_VOLUME_FRAGMENT_WGSL,
  WATERFALL_VOLUME_VERTEX_GLSL,
  WATERFALL_VOLUME_VERTEX_WGSL
} from "./underwaterShaders.js";
import {
  worldWater,
  type AuraWaterBuoyancy,
  type AuraWaterHandle,
  type AuraWaterNode,
  type AuraWaterOptions
} from "./water.js";
import { AuraWorldNodeBuilder } from "./worldNodeBuilder.js";
import { registerEffectHandle } from "../../production-runtime/effects/EffectHandleRegistry.js";
import type { AuraCustomPostPass } from "../../contracts/post.js";
import { createUnderwaterPostDriver, createUnderwaterPostPass, type UnderwaterPostParams } from "./underwaterPostPass.js";

function toLinearRgb(
  color: AuraColor | readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number],
  where: string
): readonly [number, number, number] {
  if (color === undefined) return fallback;
  if (Array.isArray(color)) {
    if (color.length !== 3 || !Number.isFinite(color[0]) || !Number.isFinite(color[1]) || !Number.isFinite(color[2])) {
      throw new RangeError(`${where}: expected finite [r, g, b] triple`);
    }
    if (color[0] < 0 || color[1] < 0 || color[2] < 0) {
      throw new RangeError(`${where}: RGB channels must be >= 0`);
    }
    return [color[0], color[1], color[2]];
  }
  const rgba = parseAuraColorLinear(color as string | number);
  return [rgba[0], rgba[1], rgba[2]];
}

let underwaterSeq = 0;
let underwaterFxSeq = 0;
let buoyantCamSeq = 0;
let waterNextGenSeq = 0;
let waterfallVolSeq = 0;


/* ========================================================================= */
/* Scene lowering helpers (scene().add for waterfallVolumetric / underwater)  */
/* ========================================================================= */

type Rgb = readonly [number, number, number];
type UniformMap = Record<string, AuraCustomUniformSpec>;

function customSurface(
  owner: string,
  glsl: { readonly vertex: string; readonly fragment: string },
  wgsl: { readonly vertex: string; readonly fragment: string },
  uniforms: UniformMap,
  state: Pick<AuraCustomMaterialSpec, "transparent" | "depthWrite" | "side" | "blending" | "sceneDepth">
): AuraMaterialSpec {
  const custom: AuraCustomMaterialSpec = { glsl, wgsl, uniforms, ...state };
  assertPureCustomMaterialSpec(custom, owner);
  return { kind: "custom", custom, side: state.side ?? "front", userData: { aura3dWorld: owner } };
}

const v3 = (value: Rgb | AuraVec3): AuraCustomUniformSpec => ({ type: "vec3", value: [value[0], value[1], value[2]] });
const v4 = (a: number, b: number, c: number, d: number): AuraCustomUniformSpec => ({ type: "vec4", value: [a, b, c, d] });
const f1 = (value: number): AuraCustomUniformSpec => ({ type: "f32", value });

function transformOf(descriptor: object): AuraTransformSpec {
  const { position, rotation, scale } = descriptor as AuraTransformSpec;
  return {
    ...(position !== undefined ? { position } : {}),
    ...(rotation !== undefined ? { rotation } : {}),
    ...(scale !== undefined ? { scale } : {})
  };
}

/** Unit quad in XY with uv in [0, 1]; the particle vertex stage expands it toward the camera. */
function particleQuadSpec() {
  return geometryNodes.define({
    positions: [[-0.5, -0.5, 0], [0.5, -0.5, 0], [0.5, 0.5, 0], [-0.5, 0.5, 0]],
    normals: [[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]],
    uvs: [[0, 0], [1, 0], [1, 1], [0, 1]],
    indices: [0, 1, 2, 0, 2, 3]
  });
}

/** Flat disc of radius 1 in XZ facing +Y. */
function discSpec(segments: number, radius = 1) {
  const positions: [number, number, number][] = [[0, 0, 0]];
  const normals: [number, number, number][] = [[0, 1, 0]];
  const uvs: [number, number][] = [[0.5, 0.5]];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    positions.push([Math.cos(a) * radius, 0, Math.sin(a) * radius]);
    normals.push([0, 1, 0]);
    uvs.push([0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5]);
    if (i > 0) indices.push(0, i + 1, i);
  }
  return geometryNodes.define({ positions, normals, uvs, indices });
}

/** Seeded deterministic PRNG for lowered placement. */
function seededRandom(seed: number): () => number {
  let a = (seed | 0) ^ 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rolling seabed heightfield across the biome bounds. */
function seabedSpec(bounds: UnderwaterBiomeBounds, seed: number) {
  const n = 48;
  const [minX, minY, minZ] = bounds.min;
  const [maxX, , maxZ] = bounds.max;
  const pad = Math.max(maxX - minX, maxZ - minZ) * 0.25;
  const x0 = minX - pad, z0 = minZ - pad, sx = (maxX - minX + 2 * pad) / n, sz = (maxZ - minZ + 2 * pad) / n;
  const phase = (seed % 997) * 0.013;
  const h = (x: number, z: number): number =>
    minY + 0.45 * Math.sin(x * 0.21 + phase) * Math.cos(z * 0.17 - phase) + 0.25 * Math.sin((x + z) * 0.43 + phase * 2);
  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];
  for (let j = 0; j <= n; j += 1) {
    for (let i = 0; i <= n; i += 1) {
      const x = x0 + i * sx, z = z0 + j * sz, e = 0.05;
      const nx = -(h(x + e, z) - h(x - e, z)) / (2 * e);
      const nz = -(h(x, z + e) - h(x, z - e)) / (2 * e);
      const len = Math.hypot(nx, 1, nz);
      positions.push([x, h(x, z), z]);
      normals.push([nx / len, 1 / len, nz / len]);
      uvs.push([i / n, j / n]);
    }
  }
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  return geometryNodes.define({ positions, normals, uvs, indices });
}

/** Crossed ribbon strand (two vertical quads) from y = 0 to 1 with `segments` rows, width 1. */
function kelpStrandSpec(segments = 8) {
  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];
  for (let plane = 0; plane < 2; plane += 1) {
    const base = positions.length;
    for (let r = 0; r <= segments; r += 1) {
      const y = r / segments;
      const w = 0.5 * (1 - 0.65 * y) * (0.75 + 0.25 * Math.sin(y * 9));
      for (const side of [-1, 1]) {
        positions.push(plane === 0 ? [side * w, y, 0] : [0, y, side * w]);
        normals.push(plane === 0 ? [0, 0, 1] : [1, 0, 0]);
        uvs.push([side < 0 ? 0 : 1, y]);
      }
    }
    for (let r = 0; r < segments; r += 1) {
      const a = base + r * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  return geometryNodes.define({ positions, normals, uvs, indices });
}

/** Spindle fish body facing +Z (length 1) with a tail fin. */
function fishBodySpec() {
  const rings = 8, seg = 8;
  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];
  for (let r = 0; r <= rings; r += 1) {
    const t = r / rings;
    const z = 0.5 - t;
    const rad = Math.sin(Math.PI * Math.min(t * 1.15, 1)) * 0.16 + 0.004;
    for (let k = 0; k <= seg; k += 1) {
      const a = (k / seg) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      positions.push([c * rad * 0.6, s * rad, z]);
      normals.push([c, s, 0]);
      uvs.push([k / seg, t]);
    }
  }
  for (let r = 0; r < rings; r += 1) {
    for (let k = 0; k < seg; k += 1) {
      const a = r * (seg + 1) + k, b = a + seg + 1;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const tail = positions.length;
  positions.push([0, 0, -0.48], [0, 0.18, -0.72], [0, -0.18, -0.72]);
  normals.push([1, 0, 0], [1, 0, 0], [1, 0, 0]);
  uvs.push([0.5, 1], [0, 1], [1, 1]);
  indices.push(tail, tail + 1, tail + 2);
  return geometryNodes.define({ positions, normals, uvs, indices });
}

/** Flat manta: diamond wings spanning x in [-1, 1], facing +Z, with a slight dorsal ridge and a thin tail (draw double-sided). */
function mantaBodySpec() {
  const positions: [number, number, number][] = [
    [0, 0.06, 0.55], [-1, 0, -0.05], [0, 0.12, -0.1], [1, 0, -0.05], [-0.05, 0.02, -0.45], [0.05, 0.02, -0.45], [0, 0, -1.15]
  ];
  const normals: [number, number, number][] = positions.map(() => [0, 1, 0]);
  const uvs: [number, number][] = positions.map(([x, , z]) => [x * 0.5 + 0.5, z * 0.5 + 0.5]);
  const indices = [0, 2, 1, 0, 3, 2, 1, 2, 4, 2, 5, 4, 2, 3, 5, 4, 5, 6];
  return geometryNodes.define({ positions, normals, uvs, indices });
}

function scaledTransform(position: AuraVec3, scale: AuraVec3): AuraTransformSpec {
  return { position, scale };
}

/* ========================================================================= */
/* 1. worldUnderwater                                                        */
/* ========================================================================= */

export interface WorldUnderwaterMarineLifeOptions {
  readonly manta?: number;
  readonly fishBoids?: number;
}

export interface WorldUnderwaterOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly kelp?: number;
  readonly godRays?: boolean;
  readonly caustics?: boolean;
  readonly marineLife?: WorldUnderwaterMarineLifeOptions;
  readonly bubbles?: number;
  readonly plankton?: number;
  readonly waterHeight?: number;
  readonly bounds?: UnderwaterBiomeBounds;
  readonly seed?: number;
}

export interface ResolvedWorldUnderwaterSpec {
  readonly kelp: number;
  readonly godRays: boolean;
  readonly caustics: boolean;
  readonly manta: number;
  readonly fishBoids: number;
  readonly bubbles: number;
  readonly plankton: number;
  readonly waterHeight: number;
  readonly bounds: UnderwaterBiomeBounds;
  readonly seed: number;
}

export interface AuraWorldUnderwaterNode extends AuraWorldNodeBase {
  readonly kind: "world-underwater";
  readonly id: string;
  readonly name: string;
  readonly spec: ResolvedWorldUnderwaterSpec;
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

export interface AuraWorldUnderwaterHandle {
  readonly id: string;
  readonly spec: ResolvedWorldUnderwaterSpec;
  readonly state: UnderwaterBiomeState;
  readonly kelpShaderSources: ShaderSources;
  readonly postShaderSources: ShaderSources;
  step(dtSeconds: number, timeSeconds: number): void;
}

/**
 * `world.underwater(...)`: `scene().add(biome)` mounts an `AuraGroupNode` (see {@link worldUnderwater}); `.handle`
 * keeps the CPU biome simulation and the shader sources.
 */
export type AuraWorldUnderwaterBuilder = AuraWorldNodeBuilder<AuraWorldUnderwaterNode, AuraGroupNode> & {
  readonly id: string;
  readonly handle: AuraWorldUnderwaterHandle;
};

const UNDERWATER_FOG: Rgb = [0.018, 0.13, 0.17];
const UNDERWATER_SUN: Rgb = [2.1, 1.95, 1.7];
const UNDERWATER_SUN_DIR: Rgb = [0.25, 0.92, 0.3];

function underwaterSceneNodes(id: string, spec: ResolvedWorldUnderwaterSpec, state: UnderwaterBiomeState): AuraSceneNode[] {
  const owner = `world.underwater(${id})`;
  const [minX, minY, minZ] = state.bounds.min;
  const [maxX, , maxZ] = state.bounds.max;
  const pad = Math.max(maxX - minX, maxZ - minZ) * 0.25;
  const shared = (): UniformMap => ({
    waterLevel: f1(spec.waterHeight),
    fogParams: v4(UNDERWATER_FOG[0], UNDERWATER_FOG[1], UNDERWATER_FOG[2], 0.045),
    sunDir: v3(UNDERWATER_SUN_DIR),
    sunColor: v3(UNDERWATER_SUN),
    absorption: v3(DEFAULT_UNDERWATER_ABSORPTION)
  });
  const fogOnly = (): UniformMap => ({ waterLevel: f1(spec.waterHeight), fogParams: v4(UNDERWATER_FOG[0], UNDERWATER_FOG[1], UNDERWATER_FOG[2], 0.045) });
  const nodes: AuraSceneNode[] = [];

  // (1) The water body: WaterRuntime draws the surface from above and, with the camera below it,
  //     the underwater shell plus the Beer-Lambert absorption of the opaque scene (drawSubmergedScene).
  nodes.push(
    worldWater({
      id: `${id}-water`,
      name: `${id}-water`,
      kind: "ocean",
      shape: { kind: "polygon", points: [[minX - pad, minZ - pad], [maxX + pad, minZ - pad], [maxX + pad, maxZ + pad], [minX - pad, maxZ + pad]] },
      height: spec.waterHeight,
      waves: "calm",
      underwater: true,
      caustics: spec.caustics
    }).toJSON() as unknown as AuraSceneNode
  );

  // (2) Seabed: animated caustics, depth absorption, god-ray bands and underwater distance fog.
  nodes.push(
    geometryNodes.custom(seabedSpec(state.bounds, spec.seed), {
      name: `${id}-seabed`,
      receiveShadow: true,
      material: customSurface(owner + ".seabed", { vertex: SEABED_VERTEX_GLSL, fragment: SEABED_FRAGMENT_GLSL },
        { vertex: SEABED_VERTEX_WGSL, fragment: SEABED_FRAGMENT_WGSL },
        { ...shared(), sandColor: v3([0.62, 0.55, 0.4]), causticParams: v4(spec.caustics ? 1.1 : 0, 0.55, 1.0, spec.godRays ? 1 : 0) }, {})
    }).toJSON()
  );

  // (3) Kelp strands swaying in the current (vertex stage).
  if (state.kelp.length > 0) {
    nodes.push(
      instances.custom(kelpStrandSpec(), {
        name: `${id}-kelp`,
        transforms: state.kelp.map((k) => scaledTransform([k.x, k.y, k.z], [k.frondWidth * 2.2, k.height, k.frondWidth * 2.2])),
        frustumCulled: false,
        material: customSurface(owner + ".kelp", { vertex: KELP_VERTEX_GLSL, fragment: KELP_FRAGMENT_GLSL },
          { vertex: KELP_VERTEX_WGSL, fragment: KELP_FRAGMENT_WGSL },
          { ...shared(), kelpColor: v3([0.16, 0.34, 0.08]), swayParams: v4(1.0, 0.9, 0, 0) }, { side: "double" })
      }).toJSON()
    );
  }

  // (4) Rising bubbles and drifting marine-snow plankton (camera-facing, animated in the vertex stage).
  const spanY = Math.max(0.5, spec.waterHeight - minY);
  if (state.bubbles.length > 0) {
    nodes.push(
      instances.custom(particleQuadSpec(), {
        name: `${id}-bubbles`,
        transforms: state.bubbles.map((b) => scaledTransform([b.originX, b.originY, b.originZ], [b.radius * 2.4, b.radius * 2.4, 1])),
        frustumCulled: false,
        material: customSurface(owner + ".bubbles", { vertex: PARTICLE_VERTEX_GLSL, fragment: PARTICLE_FRAGMENT_GLSL },
          { vertex: PARTICLE_VERTEX_WGSL, fragment: PARTICLE_FRAGMENT_WGSL },
          { ...fogOnly(), motion: v4(1, 0.9, spanY, 1), tint: v4(0.78, 0.92, 1.0, 0.85) }, { transparent: true, depthWrite: false, side: "double", sceneDepth: true })
      }).toJSON()
    );
  }
  if (state.plankton.length > 0) {
    nodes.push(
      instances.custom(particleQuadSpec(), {
        name: `${id}-plankton`,
        transforms: state.plankton.map((p) => scaledTransform([p.x, p.y, p.z], [p.size * 3, p.size * 3, 1])),
        frustumCulled: false,
        material: customSurface(owner + ".plankton", { vertex: PARTICLE_VERTEX_GLSL, fragment: PARTICLE_FRAGMENT_GLSL },
          { vertex: PARTICLE_VERTEX_WGSL, fragment: PARTICLE_FRAGMENT_WGSL },
          { ...fogOnly(), motion: v4(2, 0.18, 0, 0.6), tint: v4(0.85, 0.95, 0.9, 0.55) }, { transparent: true, depthWrite: false, blending: "additive", side: "double", sceneDepth: true })
      }).toJSON()
    );
  }

  // (5) Fish school on figure-eight paths and mantas on wide orbits.
  if (state.fishSchool.length > 0) {
    const rand = seededRandom(spec.seed ^ 0x51f15e);
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const span = Math.min(maxX - minX, maxZ - minZ);
    nodes.push(
      instances.custom(fishBodySpec(), {
        name: `${id}-fish`,
        transforms: state.fishSchool.map((f) => {
          const radius = Math.max(1.5, span * (0.12 + 0.1 * rand()));
          const speed = Math.hypot(f.vx, f.vz);
          return scaledTransform([cx + (f.x - cx) * 0.35, f.y, cz + (f.z - cz) * 0.35], [radius, f.scale * 3.2, speed]);
        }),
        frustumCulled: false,
        material: customSurface(owner + ".fish", { vertex: SWIM_VERTEX_GLSL, fragment: SWIM_FRAGMENT_GLSL },
          { vertex: SWIM_VERTEX_WGSL, fragment: SWIM_FRAGMENT_WGSL },
          { ...shared(), swimParams: v4(0, 1, 0, 0.8), bodyColor: v3([0.38, 0.5, 0.62]), bellyColor: v3([0.86, 0.88, 0.84]) }, { side: "double" })
      }).toJSON()
    );
  }
  if (state.mantaRays.length > 0) {
    nodes.push(
      instances.custom(mantaBodySpec(), {
        name: `${id}-mantas`,
        transforms: state.mantaRays.map((m) =>
          scaledTransform([m.orbitCenterX, m.cruiseAltitude, m.orbitCenterZ], [m.orbitRadius, m.wingSpan * 0.5, m.speed])),
        frustumCulled: false,
        material: customSurface(owner + ".mantas", { vertex: SWIM_VERTEX_GLSL, fragment: SWIM_FRAGMENT_GLSL },
          { vertex: SWIM_VERTEX_WGSL, fragment: SWIM_FRAGMENT_WGSL },
          { ...shared(), swimParams: v4(1, 0, 2.6, 0.6), bodyColor: v3([0.08, 0.1, 0.13]), bellyColor: v3([0.85, 0.86, 0.84]) }, { side: "double" })
      }).toJSON()
    );
  }
  return nodes;
}

/**
 * Builder for an underwater biome (`world.underwater`): swaying kelp, rising bubbles, marine-snow plankton,
 * gliding manta rays, a schooling fish school, seabed caustics and god-ray bands.
 *
 * `scene().add(world.underwater(...))` mounts a group of ordinary scene nodes on WebGL2 and WebGPU:
 * a `world.water` ocean body at `waterHeight` (its surface from above; with the camera below the surface the water
 * runtime draws the underwater shell and Beer-Lambert absorption of the scene behind it), a seabed with animated
 * caustics, instanced kelp, bubbles, plankton, fish and mantas. Every layer is animated in its vertex stage from the
 * frame time and fogs toward the water colour while the camera is below `waterHeight`. `.handle.step(...)` and
 * `.handle.state` remain the CPU simulation for gameplay queries; they do not drive the mounted draws.
 *
 * @example
 * scene().add(world.underwater({ waterHeight: 0, kelp: 48, marineLife: { fishBoids: 40, manta: 3 } }));
 */
export function worldUnderwater(options: WorldUnderwaterOptions = {}): AuraWorldUnderwaterBuilder {
  const waterHeight = options.waterHeight ?? 0;
  if (!Number.isFinite(waterHeight)) {
    throw new RangeError("worldUnderwater: waterHeight must be finite");
  }
  const kelp = options.kelp ?? 64;
  const bubbles = options.bubbles ?? 96;
  const plankton = options.plankton ?? 180;
  const manta = options.marineLife?.manta ?? 4;
  const fishBoids = options.marineLife?.fishBoids ?? 48;
  const seed = options.seed ?? 90421;
  if (!Number.isFinite(seed)) {
    throw new RangeError("worldUnderwater: seed must be finite");
  }

  const state = generateUnderwaterBiome({
    kelpCount: kelp,
    bubbleCount: bubbles,
    planktonCount: plankton,
    mantaCount: manta,
    fishBoidCount: fishBoids,
    waterHeight,
    bounds: options.bounds,
    seed
  });

  const spec: ResolvedWorldUnderwaterSpec = {
    kelp,
    godRays: options.godRays ?? true,
    caustics: options.caustics ?? true,
    manta,
    fishBoids,
    bubbles,
    plankton,
    waterHeight,
    bounds: state.bounds,
    seed
  };

  const id = options.id ?? `world-underwater-${++underwaterSeq}`;
  const node: AuraWorldUnderwaterNode = {
    kind: "world-underwater",
    id,
    name: options.name ?? id,
    spec,
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  const handle: AuraWorldUnderwaterHandle = {
    id,
    spec,
    state,
    kelpShaderSources: createUnderwaterKelpShaderSources(),
    postShaderSources: createUnderwaterPostShaderSources(),
    step: (dtSeconds: number, timeSeconds: number) => stepUnderwaterBiome(state, dtSeconds, timeSeconds)
  };

  let parts: readonly AuraSceneNode[] | undefined;
  const lower = (descriptor: AuraWorldUnderwaterNode): AuraGroupNode => {
    parts ??= underwaterSceneNodes(id, spec, state);
    return group(descriptor.name ?? id, parts, transformOf(descriptor)).toJSON();
  };
  const builder = new AuraWorldNodeBuilder<AuraWorldUnderwaterNode, AuraGroupNode>({ ...node }, lower) as AuraWorldUnderwaterBuilder;
  Object.defineProperties(builder, {
    id: { value: id, enumerable: true },
    handle: { value: handle, enumerable: true }
  });
  return builder;
}

/* ========================================================================= */
/* 2. effectsUnderwater                                                      */
/* ========================================================================= */

export type WaterHeightSource = number | ((x: number, z: number, timeSeconds?: number) => number);

export interface EffectsUnderwaterCausticsOptions {
  readonly dispersion?: number;
  readonly volumetricPlaneDepth?: number;
  readonly strength?: number;
}

export interface EffectsUnderwaterOptions {
  readonly name?: string;
  readonly waterHeight: WaterHeightSource;
  readonly absorption?: AuraVec3;
  readonly caustics?: boolean | EffectsUnderwaterCausticsOptions;
  readonly godRays?: number | boolean;
  readonly snellsWindow?: boolean;
  readonly splitLens?: boolean;
  readonly diveEntryShock?: boolean;
  readonly turbidity?: number;
  readonly clarity?: number;
  readonly lensRadiusMeters?: number;
  readonly meniscusThicknessUv?: number;
  readonly shockDurationSeconds?: number;
  /** Direction toward the sun (world space) for caustics, sunbeams and the Snell's window sun disc. Default `[0.3, 0.9, 0.2]`. */
  readonly sunDirection?: AuraVec3;
  /** Sun radiance (linear RGB or colour). Default `[1.6, 1.5, 1.3]`. */
  readonly sunColor?: AuraColor | AuraVec3;
  /** Deep-water in-scatter colour the absorbed light tends to (linear RGB or colour). Default `[0.02, 0.16, 0.22]`. */
  readonly scatterColor?: AuraColor | AuraVec3;
  /** Sky colour seen straight up through Snell's window. Default `[0.35, 0.62, 0.95]`. */
  readonly skyZenithColor?: AuraColor | AuraVec3;
  /** Sky colour at the edge of Snell's window and on the meniscus band. Default `[0.72, 0.86, 0.98]`. */
  readonly skyHorizonColor?: AuraColor | AuraVec3;
}

export interface ResolvedEffectsUnderwaterSpec {
  readonly absorption: AuraVec3;
  readonly causticStrength: number;
  readonly causticDispersion: number;
  readonly volumetricPlaneDepth: number;
  readonly godRays: number;
  readonly snellsWindow: boolean;
  readonly splitLens: boolean;
  readonly diveEntryShock: boolean;
  readonly turbidity: number;
  readonly clarity: number;
  readonly lensRadiusMeters: number;
  readonly meniscusThicknessUv: number;
}

export interface AuraUnderwaterEffectNode {
  readonly kind: "effect";
  readonly effect: "underwater";
  readonly id: string;
  readonly name: string;
  readonly spec: ResolvedEffectsUnderwaterSpec;
  /**
   * `auraPostPasses`: the optical post pass the effect system mounts while the node is in the scene and visible;
   * `auraPostDriver`: id of the per-frame driver that writes the camera/water uniforms into it.
   */
  readonly userData: {
    readonly auraPostPasses: readonly AuraCustomPostPass[];
    readonly auraPostDriver: string;
  };
}

export interface AuraUnderwaterEffectHandle {
  readonly id: string;
  readonly spec: ResolvedEffectsUnderwaterSpec;
  /** The post pass the node mounts automatically (also usable with `app.post.addPostPass` on a node-less setup). */
  readonly postPass: AuraCustomPostPass;
  /** Standalone full-screen ShaderSources for custom renderers (not used by the auto-mounted pass). */
  readonly shaderSources: ShaderSources;
  readonly diveShock: DiveEntryShockController;
  sampleWaterHeight(x: number, z: number, timeSeconds?: number): number;
  isSubmerged(point: AuraVec3, timeSeconds?: number): boolean;
  evaluateAbsorption(depthMeters: number): readonly [number, number, number];
  evaluateSnellsWindow(viewDir: AuraVec3, waveNormal?: AuraVec3): SnellsWindowSample;
  evaluateMeniscus(cameraY: number, x: number, z: number, timeSeconds?: number, waveSlopeRight?: number): SplitWaterlineMeniscusState;
  evaluateCaustics(worldPos: AuraVec3, sunDir: AuraVec3, timeSeconds: number): readonly [number, number, number];
  evaluateSunbeams(rayOrigin: AuraVec3, rayDir: AuraVec3, maxDistance: number, sunDir: AuraVec3, timeSeconds: number): readonly [number, number, number];
  stepDiveShock(cameraPosition: AuraVec3, dtSeconds: number, verticalVelocityMps?: number, timeSeconds?: number): DiveEntryShockState;
}

export type AuraUnderwaterEffectBuilder = AuraNodeBuilder<AuraSceneNode> & {
  readonly id: string;
  readonly handle: AuraUnderwaterEffectHandle;
};

/**
 * Underwater optical look (`effects.underwater`). Add the returned node to the scene: while it is in the scene and
 * visible, the engine mounts its post pass (linear HDR, before tone mapping, WebGL2 and WebGPU) and drives it every
 * frame from the camera, so the image turns underwater exactly when the camera is below `waterHeight` (sampled at the
 * camera's x/z; a function sampler is evaluated on the CPU each frame). Submerged pixels get Beer-Lambert RGB
 * absorption by view distance (`absorption`, `turbidity`, `clarity`) toward `scatterColor`, chromatic seabed caustics
 * (`caustics`), the wave-broken Snell's window (`snellsWindow`), view-ray sunbeams (`godRays`), the split-waterline
 * meniscus band when the waterline crosses the lens (`splitLens`, `lensRadiusMeters`, `meniscusThicknessUv`) and a
 * dive-entry lens shock when the camera goes under (`diveEntryShock`, `shockDurationSeconds`). Above the water the
 * pass is an identity copy, so the node can stay in the scene. `handle` keeps the CPU evaluators (`isSubmerged`,
 * `evaluateAbsorption`, ...) and `handle.postPass` for manual mounting.
 */
export function effectsUnderwater(options: EffectsUnderwaterOptions): AuraUnderwaterEffectBuilder {
  if (!options || (typeof options.waterHeight !== "number" && typeof options.waterHeight !== "function")) {
    throw new RangeError("effectsUnderwater: waterHeight must be a finite number or sampler function");
  }
  if (typeof options.waterHeight === "number" && !Number.isFinite(options.waterHeight)) {
    throw new RangeError("effectsUnderwater: waterHeight must be finite");
  }

  const absorption: AuraVec3 = options.absorption ?? DEFAULT_UNDERWATER_ABSORPTION;
  if (!Array.isArray(absorption) || absorption.length !== 3 || !absorption.every((v) => Number.isFinite(v) && v >= 0)) {
    throw new RangeError("effectsUnderwater: absorption must be a non-negative finite [r, g, b] triple");
  }
  const turbidity = options.turbidity ?? 0.05;
  const clarity = options.clarity ?? 1.0;
  if (!Number.isFinite(turbidity) || turbidity < 0 || turbidity > 1) {
    throw new RangeError("effectsUnderwater: turbidity must be finite in [0, 1]");
  }
  if (!Number.isFinite(clarity) || clarity <= 0) {
    throw new RangeError("effectsUnderwater: clarity must be finite and > 0");
  }

  const causticsInput = options.caustics;
  const causticStrength =
    causticsInput === false
      ? 0
      : typeof causticsInput === "object" && causticsInput !== null
        ? (causticsInput.strength ?? 1.0)
        : 1.0;
  const causticDispersion =
    typeof causticsInput === "object" && causticsInput !== null
      ? (causticsInput.dispersion ?? 1.0)
      : 1.0;
  const volumetricPlaneDepth =
    typeof causticsInput === "object" && causticsInput !== null
      ? (causticsInput.volumetricPlaneDepth ?? 24.0)
      : 24.0;
  if (!Number.isFinite(causticStrength) || causticStrength < 0) {
    throw new RangeError("effectsUnderwater: caustics.strength must be finite and >= 0");
  }
  if (!Number.isFinite(causticDispersion) || causticDispersion < 0) {
    throw new RangeError("effectsUnderwater: caustics.dispersion must be finite and >= 0");
  }
  if (!Number.isFinite(volumetricPlaneDepth) || volumetricPlaneDepth <= 0) {
    throw new RangeError("effectsUnderwater: caustics.volumetricPlaneDepth must be finite and > 0");
  }

  const godRays =
    typeof options.godRays === "number"
      ? options.godRays
      : options.godRays === false
        ? 0
        : 1.0;
  if (!Number.isFinite(godRays) || godRays < 0) {
    throw new RangeError("effectsUnderwater: godRays must be finite and >= 0");
  }

  const lensRadiusMeters = options.lensRadiusMeters ?? 0.065;
  const meniscusThicknessUv = options.meniscusThicknessUv ?? 0.024;
  if (!Number.isFinite(lensRadiusMeters) || lensRadiusMeters <= 0) {
    throw new RangeError("effectsUnderwater: lensRadiusMeters must be finite and > 0");
  }
  if (!Number.isFinite(meniscusThicknessUv) || meniscusThicknessUv <= 0 || meniscusThicknessUv > 0.5) {
    throw new RangeError("effectsUnderwater: meniscusThicknessUv must be finite in (0, 0.5]");
  }

  const spec: ResolvedEffectsUnderwaterSpec = {
    absorption: [absorption[0], absorption[1], absorption[2]],
    causticStrength,
    causticDispersion,
    volumetricPlaneDepth,
    godRays,
    snellsWindow: options.snellsWindow ?? true,
    splitLens: options.splitLens ?? true,
    diveEntryShock: options.diveEntryShock ?? true,
    turbidity,
    clarity,
    lensRadiusMeters,
    meniscusThicknessUv
  };

  const sampleWaterHeight = (x: number, z: number, timeSeconds = 0): number =>
    typeof options.waterHeight === "function" ? options.waterHeight(x, z, timeSeconds) : options.waterHeight;

  const diveShock = new DiveEntryShockController({
    durationSeconds: options.shockDurationSeconds ?? 1.35
  });

  const id = `effects-underwater-${++underwaterFxSeq}`;
  const sunDirection = options.sunDirection ?? [0.3, 0.9, 0.2];
  if (!Array.isArray(sunDirection) || sunDirection.length !== 3 || !sunDirection.every(Number.isFinite) || Math.hypot(...sunDirection) <= 1e-6) {
    throw new RangeError("effectsUnderwater: sunDirection must be a finite non-zero [x, y, z]");
  }
  const sunLen = Math.hypot(sunDirection[0], sunDirection[1], sunDirection[2]);
  const postParams: UnderwaterPostParams = {
    absorption: spec.absorption,
    scatterColor: toLinearRgb(options.scatterColor, [0.02, 0.16, 0.22], "effectsUnderwater.scatterColor"),
    sunDirection: [sunDirection[0] / sunLen, sunDirection[1] / sunLen, sunDirection[2] / sunLen],
    sunColor: toLinearRgb(options.sunColor, [1.6, 1.5, 1.3], "effectsUnderwater.sunColor"),
    skyZenithColor: toLinearRgb(options.skyZenithColor, [0.35, 0.62, 0.95], "effectsUnderwater.skyZenithColor"),
    skyHorizonColor: toLinearRgb(options.skyHorizonColor, [0.72, 0.86, 0.98], "effectsUnderwater.skyHorizonColor"),
    causticStrength: spec.causticStrength,
    causticDispersion: spec.causticDispersion,
    volumetricPlaneDepth: spec.volumetricPlaneDepth,
    godRays: spec.godRays,
    snellsWindow: spec.snellsWindow,
    splitLens: spec.splitLens,
    turbidity: spec.turbidity,
    clarity: spec.clarity,
    meniscusThicknessUv: spec.meniscusThicknessUv
  };
  const postPass = createUnderwaterPostPass(`aura-underwater:${id}`, postParams);

  const handle: AuraUnderwaterEffectHandle = {
    id,
    spec,
    postPass,
    shaderSources: createUnderwaterPostShaderSources(),
    diveShock,
    sampleWaterHeight,
    isSubmerged: (point, timeSeconds = 0) => isUnderwaterPoint(point, (x, z, t) => sampleWaterHeight(x, z, t), timeSeconds),
    evaluateAbsorption: (depthMeters) => evaluateBeerLambertTransmittance(depthMeters, spec.absorption, spec.turbidity, spec.clarity),
    evaluateSnellsWindow: (viewDir, waveNormal) => evaluateSnellsWindow(viewDir, waveNormal),
    evaluateMeniscus: (cameraY, x, z, timeSeconds = 0, waveSlopeRight = 0) =>
      evaluateSplitWaterlineMeniscus({
        cameraY,
        waterHeightAtLens: sampleWaterHeight(x, z, timeSeconds),
        lensRadiusMeters: spec.lensRadiusMeters,
        waveSlopeRight,
        meniscusThicknessUv: spec.meniscusThicknessUv,
        timeSeconds
      }),
    evaluateCaustics: (worldPos, sunDir, timeSeconds) =>
      evaluateChromaticCaustics(
        worldPos,
        sampleWaterHeight(worldPos[0], worldPos[2], timeSeconds),
        sunDir,
        timeSeconds,
        spec.causticDispersion
      ),
    evaluateSunbeams: (rayOrigin, rayDir, maxDistance, sunDir, timeSeconds) =>
      evaluateVolumetricSunbeamCaustics(
        rayOrigin,
        rayDir,
        maxDistance,
        sampleWaterHeight(rayOrigin[0], rayOrigin[2], timeSeconds),
        sunDir,
        timeSeconds,
        {
          absorption: spec.absorption,
          godRayStrength: spec.godRays,
          dispersion: spec.causticDispersion,
          volumetricPlaneDepth: spec.volumetricPlaneDepth
        }
      ),
    stepDiveShock: (cameraPosition, dtSeconds, verticalVelocityMps = -3.0, timeSeconds = 0) => {
      if (!spec.diveEntryShock) {
        return {
          active: false,
          progress: 1,
          contrastDip: 0,
          radialBloomGlow: 0,
          chromaticSplit: 0,
          bubbleBurstIntensity: 0,
          bubbles: []
        };
      }
      const submerged = isUnderwaterPoint(cameraPosition, (x, z, t) => sampleWaterHeight(x, z, t), timeSeconds);
      return diveShock.update(submerged, dtSeconds, verticalVelocityMps);
    }
  };

  const driver = createUnderwaterPostDriver(postPass.name, handle, postParams);
  const userData = { auraPostPasses: [postPass] as readonly AuraCustomPostPass[], auraPostDriver: "" };
  userData.auraPostDriver = registerEffectHandle("underwater-post", driver, userData);
  const node: AuraUnderwaterEffectNode = {
    kind: "effect",
    effect: "underwater",
    id,
    name: options.name ?? id,
    spec,
    userData
  };

  const builder = new AuraNodeBuilder(node as unknown as AuraSceneNode) as AuraUnderwaterEffectBuilder;
  Object.defineProperties(builder, {
    id: { value: id, enumerable: true },
    handle: { value: handle, enumerable: true }
  });
  return builder;
}

/* ========================================================================= */
/* 3. cameraBuoyant                                                          */
/* ========================================================================= */

export type BuoyantWaterTarget =
  | number
  | ((x: number, z: number, timeSeconds: number) => number)
  | { readonly heightAt: (x: number, z: number, timeSeconds: number) => number }
  | { readonly handle: { readonly heightAt: (x: number, z: number, timeSeconds: number) => number } }
  | OceanFftCascadeSimulator
  | InteractiveWaterTank;

export interface CameraBuoyantOptions {
  readonly id?: string;
  /** Water surface, builder, handle, simulator, ripple tank, sampler, or constant Y height. */
  readonly water: BuoyantWaterTarget;
  /** Number of hydrostatic probes (`4` or `9`, default `9`). */
  readonly probes?: BuoyantProbeCount;
  /** Linear vertical heave damping (s⁻¹, default `3.4`). */
  readonly heaveDamping?: number;
  /** Hydrostatic pitch/roll restoring-moment responsiveness multiplier (default `1.0`). */
  readonly pitchRollResponse?: number;
  /** Allow diving seamlessly below the water surface (default `true`). */
  readonly allowDive?: boolean;
  readonly hullLength?: number;
  readonly hullBeam?: number;
  readonly eyeHeight?: number;
  readonly lookDistance?: number;
  readonly maxDiveDepth?: number;
  readonly position?: AuraVec3;
  readonly yaw?: number;
  readonly fov?: number;
  readonly near?: number;
  readonly far?: number;
}

export interface AuraBuoyantCameraRig extends AuraCameraRig {
  readonly rig: BuoyantCameraRig;
  readonly state: BuoyantCameraState;
  step(dtSeconds: number, timeSeconds: number, input?: BuoyantCameraStepInput): BuoyantCameraState;
  setDiveTarget(depthMeters: number): void;
}

function resolveHeightSampler(water: BuoyantWaterTarget): (x: number, z: number, t: number) => number {
  if (typeof water === "number") {
    if (!Number.isFinite(water)) throw new RangeError("cameraBuoyant: numeric water height must be finite");
    return () => water;
  }
  if (typeof water === "function") {
    return water;
  }
  if (water && typeof water === "object") {
    if (water instanceof OceanFftCascadeSimulator) {
      return (x, z, t) => water.sampleOceanAt(x, z, t).height;
    }
    if (water instanceof InteractiveWaterTank) {
      return (x, z) => water.heightAtWorld(x, z);
    }
    if ("heightAt" in water && typeof water.heightAt === "function") {
      return (x, z, t) => water.heightAt(x, z, t);
    }
    if ("handle" in water && water.handle && typeof water.handle.heightAt === "function") {
      const h = water.handle;
      return (x, z, t) => h.heightAt(x, z, t);
    }
  }
  throw new RangeError("cameraBuoyant: water must be a water handle, builder, FFT simulator, ripple tank, height sampler, or finite number");
}

/**
 * Pure builder for the 4- or 9-probe hydrostatic buoyant dive camera (`camera.buoyant`).
 * Implements `AuraCameraRig` (`update(ctx) => AuraCameraPose`) and exposes direct
 * hydrostatic `step(...)` and `setDiveTarget(...)` control.
 */
export function cameraBuoyant(options: CameraBuoyantOptions): AuraBuoyantCameraRig {
  const heightAt = resolveHeightSampler(options.water);
  const fov = options.fov ?? 58;
  const near = options.near ?? 0.1;
  const far = options.far ?? 1000;
  if (!Number.isFinite(fov) || fov <= 1 || fov >= 175) throw new RangeError("cameraBuoyant: fov must be in (1, 175)");
  if (!Number.isFinite(near) || near <= 0) throw new RangeError("cameraBuoyant: near must be > 0");
  if (!Number.isFinite(far) || far <= near) throw new RangeError("cameraBuoyant: far must be > near");

  const rig = new BuoyantCameraRig({
    heightAt,
    probes: options.probes ?? 9,
    heaveDamping: options.heaveDamping,
    pitchRollResponse: options.pitchRollResponse,
    allowDive: options.allowDive ?? true,
    hullLength: options.hullLength,
    hullBeam: options.hullBeam,
    eyeHeight: options.eyeHeight,
    lookDistance: options.lookDistance,
    maxDiveDepth: options.maxDiveDepth,
    initialPosition: options.position,
    initialYaw: options.yaw
  });

  const id = options.id ?? `buoyant-camera-${++buoyantCamSeq}`;

  return {
    id,
    continuous: true,
    rig,
    get state(): BuoyantCameraState {
      return rig.state;
    },
    step: (dtSeconds, timeSeconds, input) => rig.step(dtSeconds, timeSeconds, input),
    setDiveTarget: (depthMeters) => rig.setDiveTarget(depthMeters),
    update: (ctx: AuraCameraRigContext): AuraCameraPose => {
      const s = rig.step(Math.max(0, ctx.dt), ctx.time);
      return {
        position: s.position,
        target: s.target,
        up: s.up,
        roll: s.roll,
        fov,
        near,
        far
      };
    },
    reset: (pose?: AuraCameraPose) => {
      rig.reset(pose?.position ?? options.position, options.yaw ?? 0);
    }
  };
}

/* ========================================================================= */
/* 4. worldWaterNextGen (`oceanFFT` | `stylized` | `interactiveTank`)        */
/* ========================================================================= */

export type AuraWaterNextGenMode = "sierra" | "classic" | "oceanFFT" | "stylized";

export interface InteractiveTankBuilderOptions {
  readonly resolution?: 128 | 256 | number;
  readonly damping?: number;
  readonly refractiveCaustics?: boolean;
  readonly worldSize?: number;
  readonly origin?: readonly [number, number];
  readonly waveSpeed?: number;
  readonly boundary?: InteractiveTankBoundaryMode;
  readonly floorDepthMeters?: number;
}

export interface AuraWaterNextGenOptions extends AuraWaterOptions {
  /** Water optics & synthesis mode (default `"sierra"`). */
  readonly mode?: AuraWaterNextGenMode;
  /** Number of ocean FFT spectral cascades (`1 | 2 | 3 | 4`, default `3`). */
  readonly cascades?: OceanCascadeCount;
  /** FFT per-cascade resolution (power of 2 in `[16, 256]`, default `32`). */
  readonly fftResolution?: number;
  /** Named open-ocean sea-state preset (`"harbor" | "windsea" | "squall"`). */
  readonly seaState?: OceanSeaState;
  /** WMO Beaufort scale override (`0..10`). */
  readonly beaufort?: number;
  /** Ocean spectral model (`"jonswap"` | `"phillips"`). */
  readonly spectrum?: OceanSpectrumKind;
  /** Enable plunging curling shore breakers (`true` or detailed config). */
  readonly shoreBreakers?: boolean | ShoreBreakerConfig;
  /** Enable breakwater/seawall wave-impact spray sheets. */
  readonly breakwaterSpray?: boolean;
  /** Enable beach swash run-up foam. */
  readonly swashFoam?: boolean;
  /** Enable interactive 2D wave-equation heightfield ripple tank (`true` or config). */
  readonly interactiveTank?: boolean | InteractiveTankBuilderOptions;
  /** Optional stylized anime/cel water overrides when `mode: "stylized"`. */
  readonly stylized?: StylizedWaterOptions;
  /** Backend preference for FFT ocean (`"auto" | "webgpu" | "webgl2"`). */
  readonly backend?: OceanBackendPreference;
  /** Deterministic PRNG seed for FFT wave phases. */
  readonly seed?: number;
}

export interface AuraWaterNextGenNode extends AuraWorldNodeBase {
  readonly kind: "water";
  readonly id: string;
  readonly mode: AuraWaterNextGenMode;
  readonly options: AuraWaterNextGenOptions;
  readonly baseNode: AuraWaterNode;
}

export interface AuraWaterNextGenHandle extends AuraWaterHandle {
  readonly mode: AuraWaterNextGenMode;
  readonly preset?: BeaufortOceanPreset;
  readonly oceanFft?: OceanFftCascadeSimulator;
  readonly oceanComputeShaders?: OceanFftComputeShaderBundle;
  readonly oceanSurfaceShaders?: ShaderSources;
  readonly stylizedConfig?: StylizedWaterConfig;
  readonly stylizedShaders?: ShaderSources;
  readonly tank?: InteractiveWaterTank;
  readonly tankComputeWgsl?: string;
  readonly tankShaders?: ShaderSources;
  readonly shoreBreakerConfig?: ShoreBreakerConfig;
  sampleOcean?(x: number, z: number, timeSeconds: number): OceanSample;
  evaluateShoreBreaker?(waterDepthMeters: number, shoreDistanceMeters: number, timeSeconds: number): ShoreBreakerSample;
  evaluateBreakwaterSpray?(waveHeight: number, impactVelocity: number, wallDistance: number, windSpeed: number, timeSeconds: number): BreakwaterSpraySample;
  evaluateStylizedBand?(depthMeters: number, timeSeconds?: number): StylizedWaterBandSample;
  packStylizedUniforms?(timeSeconds: number): StylizedWaterUniformValues;
  stepTank?(dtSeconds: number): void;
}

export type AuraWaterNextGenBuilder = AuraWorldNodeBuilder<AuraWaterNextGenNode> & {
  readonly id: string;
  readonly handle: AuraWaterNextGenHandle;
};

/**
 * Pure next-generation `world.water` builder extending Sierra/classic water with:
 * - `mode: "oceanFFT"` (1–4-cascade WebGPU Stockham IFFT ocean + shore breakers + WebGL2 Sierra fallback)
 * - `mode: "stylized"` (dual WGSL+GLSL anime/cel Uber Stylized Water)
 * - `interactiveTank` (2D wave-equation ripple tank + refractive floor caustics composable with any mode)
 */
export function worldWaterNextGen(options: AuraWaterNextGenOptions): AuraWaterNextGenBuilder {
  const mode: AuraWaterNextGenMode = options.mode ?? options.optics ?? "sierra";
  if (mode !== "sierra" && mode !== "classic" && mode !== "oceanFFT" && mode !== "stylized") {
    throw new RangeError(`worldWaterNextGen: invalid mode "${String(mode)}"`);
  }

  const baseId = options.id ?? `water-nextgen-${++waterNextGenSeq}`;
  const baseWater = worldWater({
    ...options,
    id: baseId,
    optics: mode === "classic" ? "classic" : "sierra"
  });
  const baseHandle = baseWater.handle;
  const restHeight = options.height ?? options.environment?.waterLevel ?? 0;

  // Optional 1–4-cascade FFT Ocean subsystem
  let oceanFft: OceanFftCascadeSimulator | undefined;
  let preset: BeaufortOceanPreset | undefined;
  let oceanComputeShaders: OceanFftComputeShaderBundle | undefined;
  let oceanSurfaceShaders: ShaderSources | undefined;
  if (mode === "oceanFFT") {
    preset = resolveOceanPreset({ seaState: options.seaState, beaufort: options.beaufort });
    oceanFft = new OceanFftCascadeSimulator({
      cascades: options.cascades ?? 3,
      resolution: options.fftResolution ?? 32,
      seaState: options.seaState,
      beaufort: options.beaufort,
      spectrum: options.spectrum ?? "jonswap",
      windDirectionDeg: options.flowDirectionDeg ?? 28,
      backend: options.backend ?? "auto",
      seed: options.seed
    });
    oceanComputeShaders = createOceanFftComputeShaders();
    oceanSurfaceShaders = createOceanFftSurfaceShaderSources();
  }

  // Optional anime/cel Stylized Water subsystem
  let stylizedConfig: StylizedWaterConfig | undefined;
  let stylizedShaders: ShaderSources | undefined;
  if (mode === "stylized") {
    stylizedConfig = resolveStylizedWaterConfig({
      ...(options.stylized ?? {}),
      ...(options.shallowColor !== undefined && options.stylized?.shallowColor === undefined
        ? { shallowColor: toLinearRgb(options.shallowColor, [0.16, 0.84, 0.86], "worldWaterNextGen(shallowColor)") }
        : {}),
      ...(options.deepColor !== undefined && options.stylized?.deepColor === undefined
        ? { deepColor: toLinearRgb(options.deepColor, [0.02, 0.16, 0.42], "worldWaterNextGen(deepColor)") }
        : {})
    });
    stylizedShaders = createStylizedWaterShaderSources();
  }

  // Optional Interactive 2D Ripple Tank subsystem (works standalone or layered onto any mode)
  let tank: InteractiveWaterTank | undefined;
  let tankComputeWgsl: string | undefined;
  let tankShaders: ShaderSources | undefined;
  if (options.interactiveTank) {
    const tankOpts = options.interactiveTank === true ? {} : options.interactiveTank;
    const defaultSize = options.shape.kind === "circle" ? options.shape.radius * 2 : 16;
    const defaultOrigin: readonly [number, number] = options.shape.kind === "circle" ? options.shape.center : [0, 0];
    tank = new InteractiveWaterTank({
      resolution: tankOpts.resolution ?? 128,
      damping: tankOpts.damping ?? 0.985,
      refractiveCaustics: tankOpts.refractiveCaustics ?? true,
      worldSize: tankOpts.worldSize ?? defaultSize,
      origin: tankOpts.origin ?? defaultOrigin,
      waveSpeed: tankOpts.waveSpeed ?? 2.6,
      boundary: tankOpts.boundary ?? "absorbing",
      floorDepthMeters: tankOpts.floorDepthMeters ?? 1.2
    });
    tankComputeWgsl = createInteractiveTankComputeWgsl();
    tankShaders = createInteractiveTankShaderSources();
  }

  const shoreBreakerConfig: ShoreBreakerConfig | undefined =
    options.shoreBreakers || options.breakwaterSpray || options.swashFoam
      ? {
          ...(typeof options.shoreBreakers === "object" && options.shoreBreakers !== null ? options.shoreBreakers : {}),
          enabled: options.shoreBreakers !== false,
          breakwaterSpray: options.breakwaterSpray ?? true,
          swashFoam: options.swashFoam ?? true
        }
      : undefined;

  const heightAt = (x: number, z: number, timeSeconds: number): number => {
    const baseY = oceanFft ? restHeight + oceanFft.sampleOceanAt(x, z, timeSeconds).height : baseHandle.heightAt(x, z, timeSeconds);
    return baseY + (tank ? tank.heightAtWorld(x, z) : 0);
  };

  const normalAt = (x: number, z: number, timeSeconds: number): AuraVec3 => {
    if (oceanFft) {
      return oceanFft.sampleOceanAt(x, z, timeSeconds).normal;
    }
    return baseHandle.normalAt(x, z, timeSeconds);
  };

  const handle: AuraWaterNextGenHandle = {
    id: baseId,
    mode,
    ...(preset ? { preset } : {}),
    ...(oceanFft ? { oceanFft } : {}),
    ...(oceanComputeShaders ? { oceanComputeShaders } : {}),
    ...(oceanSurfaceShaders ? { oceanSurfaceShaders } : {}),
    ...(stylizedConfig ? { stylizedConfig } : {}),
    ...(stylizedShaders ? { stylizedShaders } : {}),
    ...(tank ? { tank } : {}),
    ...(tankComputeWgsl ? { tankComputeWgsl } : {}),
    ...(tankShaders ? { tankShaders } : {}),
    ...(shoreBreakerConfig ? { shoreBreakerConfig } : {}),
    reflectionStatus: (viewId) => baseHandle.reflectionStatus(viewId),
    heightAt,
    normalAt,
    isUnderwater: (point, timeSeconds) => isUnderwaterPoint(point, heightAt, timeSeconds),
    ripple: (x, z, strength, radius) => {
      baseHandle.ripple(x, z, strength, radius);
      if (tank) {
        tank.injectWorldImpulse(x, z, strength ?? 0.35, radius ?? 0.45);
      }
    },
    setWake: (id, x, z, dirX, dirZ, speed, beam) => baseHandle.setWake(id, x, z, dirX, dirZ, speed, beam),
    clearWake: (id) => baseHandle.clearWake(id),
    sampleBuoyancy: (x, z, timeSeconds, length = 4.2, beam = 1.6, yawRad = 0): AuraWaterBuoyancy =>
      sampleFourPointBuoyancy(heightAt, x, z, timeSeconds, length, beam, yawRad),
    ...(oceanFft ? { sampleOcean: (x: number, z: number, t: number) => oceanFft.sampleOceanAt(x, z, t) } : {}),
    ...(shoreBreakerConfig
      ? {
          evaluateShoreBreaker: (depth: number, shoreDist: number, t: number) =>
            evaluateShoreBreaker(depth, shoreDist, t, shoreBreakerConfig),
          evaluateBreakwaterSpray: (h: number, v: number, d: number, w: number, t: number) =>
            evaluateBreakwaterSpray(h, v, d, w, t)
        }
      : {}),
    ...(stylizedConfig
      ? {
          evaluateStylizedBand: (depthMeters: number, timeSeconds = 0) =>
            evaluateStylizedWaterBand(depthMeters, stylizedConfig, timeSeconds),
          packStylizedUniforms: (timeSeconds: number) => packStylizedWaterUniforms(stylizedConfig, timeSeconds)
        }
      : {}),
    ...(tank ? { stepTank: (dtSeconds: number) => tank.step(dtSeconds) } : {})
  };

  const node: AuraWaterNextGenNode = {
    kind: "water",
    id: baseId,
    name: options.name ?? baseId,
    mode,
    options,
    baseNode: baseWater.toJSON(),
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  const builder = new AuraWorldNodeBuilder<AuraWaterNextGenNode>({ ...node }) as AuraWaterNextGenBuilder;
  Object.defineProperties(builder, {
    id: { value: baseId, enumerable: true },
    handle: { value: handle, enumerable: true }
  });
  return builder;
}

/* ========================================================================= */
/* 5. worldWaterfallVolumetric                                               */
/* ========================================================================= */

export interface AuraVolumetricWaterfallOptions extends AuraWorldNodeBase {
  readonly id?: string;
  readonly position?: AuraVec3;
  readonly width?: number;
  readonly height?: number;
  readonly depth?: number;
  readonly flowSpeed?: number;
  readonly volumetricMist?: boolean;
  readonly backlitSpray?: boolean;
  readonly shadowReceivers?: boolean;
  readonly depthSoftFade?: number;
  readonly raymarchSteps?: number;
  readonly backscatterAnisotropy?: number;
  readonly mistDensity?: number;
  readonly waterColor?: AuraColor | readonly [number, number, number];
  readonly foamColor?: AuraColor | readonly [number, number, number];
  readonly mistTint?: AuraColor | readonly [number, number, number];
}

export interface AuraVolumetricWaterfallNode extends AuraWorldNodeBase {
  readonly kind: "waterfall-volumetric";
  readonly id: string;
  readonly name: string;
  readonly options: AuraVolumetricWaterfallOptions;
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

export interface AuraVolumetricWaterfallHandle {
  readonly id: string;
  readonly system: VolumetricWaterfallSystem;
  readonly geometry: VolumetricWaterfallGeometryData;
  readonly shaderSources: ShaderSources;
  uniformValues(
    timeSeconds: number,
    sunDirection?: AuraVec3,
    sunColor?: AuraVec3,
    skyColor?: AuraVec3
  ): Readonly<Record<string, Float32Array | number>>;
  evaluateBacklitSpray(
    localPos: AuraVec3,
    viewDir: AuraVec3,
    sunDir: AuraVec3,
    shadowVisibility?: number,
    timeSeconds?: number
  ): VolumetricWaterfallSpraySample;
}

/**
 * `world.waterfallVolumetric(...)`: `scene().add(fall)` mounts an `AuraGroupNode` (see
 * {@link worldWaterfallVolumetric}); `.handle` keeps the system, proxy geometry and raw shader sources.
 */
export type AuraVolumetricWaterfallBuilder = AuraWorldNodeBuilder<AuraVolumetricWaterfallNode, AuraGroupNode> & {
  readonly id: string;
  readonly handle: AuraVolumetricWaterfallHandle;
};

const WATERFALL_SUN_DIR: Rgb = [0.35, 0.88, 0.32];
const WATERFALL_SUN: Rgb = [1.0, 0.96, 0.88];
const WATERFALL_SKY: Rgb = [0.52, 0.72, 0.94];

function waterfallSceneNodes(id: string, system: VolumetricWaterfallSystem, geometry: VolumetricWaterfallGeometryData, seed: number): AuraSceneNode[] {
  const owner = `world.waterfallVolumetric(${id})`;
  const packed = system.packUniforms(0, WATERFALL_SUN_DIR, WATERFALL_SUN, WATERFALL_SKY);
  const vec = (name: string): AuraCustomUniformSpec => {
    const value = packed[name] as Float32Array;
    return value.length === 4 ? v4(value[0]!, value[1]!, value[2]!, value[3]!) : v3([value[0]!, value[1]!, value[2]!]);
  };
  const scatter = packed.u_scatterParams as Float32Array;
  const nodes: AuraSceneNode[] = [];

  // Raymarched vapour curtain inside the volume proxy box.
  nodes.push(
    geometryNodes.custom(geometryNodes.define({ positions: geometry.positions, normals: geometry.normals, uvs: geometry.uvs, indices: geometry.indices }), {
      name: `${id}-volume`,
      castShadow: false,
      receiveShadow: false,
      renderOrder: 2,
      material: customSurface(owner + ".volume", { vertex: WATERFALL_VOLUME_VERTEX_GLSL, fragment: WATERFALL_VOLUME_FRAGMENT_GLSL },
        { vertex: WATERFALL_VOLUME_VERTEX_WGSL, fragment: WATERFALL_VOLUME_FRAGMENT_WGSL }, {
          volumeBounds: vec("u_volumeBounds"),
          volumetricFlags: vec("u_volumetricFlags"),
          scatterParams: v4(scatter[0]!, scatter[1]!, Math.min(48, Math.max(8, scatter[2]!)), scatter[3]!),
          sunDir: vec("u_sunDirection"),
          sunColor: vec("u_sunColor"),
          skyColor: vec("u_skyColor"),
          waterColor: vec("u_waterColor"),
          foamColor: vec("u_foamColor"),
          mistTint: vec("u_mistTint")
        }, { transparent: true, depthWrite: false, side: "back", sceneDepth: true })
    }).toJSON()
  );

  // Plunge-pool foam disc at the base of the curtain.
  const poolRadius = Math.max(system.width * 0.75, system.depth * 1.2);
  nodes.push(
    geometryNodes.custom(discSpec(48, poolRadius), {
      name: `${id}-foam`,
      position: [0, 0.02, system.depth * 0.6],
      renderOrder: 1,
      material: customSurface(owner + ".foam", { vertex: FOAM_VERTEX_GLSL, fragment: FOAM_FRAGMENT_GLSL },
        { vertex: FOAM_VERTEX_WGSL, fragment: FOAM_FRAGMENT_WGSL }, {
          foamParams: v4(poolRadius, system.flowSpeed, 0.92, 0),
          waterColor: vec("u_waterColor"),
          foamColor: vec("u_foamColor"),
          sunColor: vec("u_sunColor"),
          skyColor: vec("u_skyColor")
        }, { transparent: true, depthWrite: false, side: "double" })
    }).toJSON()
  );

  // Spray and mist particles rising and spreading from the plunge pool.
  if (system.volumetricMist || system.backlitSpray) {
    const rand = seededRandom(seed);
    const count = Math.round(Math.min(900, 160 + system.width * system.height * 6 * system.mistDensity));
    const transforms: AuraTransformSpec[] = [];
    for (let i = 0; i < count; i += 1) {
      const size = 0.12 + rand() * 0.32;
      transforms.push(scaledTransform(
        [(rand() - 0.5) * system.width * 0.9, rand() * 0.25, system.depth * (0.35 + rand() * 0.5)],
        [size, size, 1]
      ));
    }
    const tint = system.mistTint;
    nodes.push(
      instances.custom(particleQuadSpec(), {
        name: `${id}-spray`,
        transforms,
        frustumCulled: false,
        renderOrder: 3,
        material: customSurface(owner + ".spray", { vertex: PARTICLE_VERTEX_GLSL, fragment: PARTICLE_FRAGMENT_GLSL },
          { vertex: PARTICLE_VERTEX_WGSL, fragment: PARTICLE_FRAGMENT_WGSL }, {
            motion: v4(0, system.flowSpeed, Math.max(1, system.height * 0.35), Math.max(0.8, system.width * 0.45)),
            tint: v4(tint[0] * 1.1, tint[1] * 1.1, tint[2] * 1.1, Math.min(0.9, 0.35 + 0.35 * system.mistDensity)),
            // Spray is above water: disable the underwater fog term.
            waterLevel: f1(-1e9),
            fogParams: v4(0, 0, 0, 0)
          }, { transparent: true, depthWrite: false, side: "double", sceneDepth: true })
      }).toJSON()
    );
  }
  return nodes;
}

/**
 * Builder for the 3D volumetric backlit waterfall (`world.waterfall` 6.4.2 upgrade).
 *
 * `scene().add(world.waterfallVolumetric(...))` mounts a group on WebGL2 and WebGPU: the volume proxy box shaded by a
 * raymarched vapour curtain (curtain core plus base mist plume, flowing ripples and streaks over time, Henyey-Greenstein
 * backlit sun phase, Beer-Lambert self-attenuation), an animated plunge-pool foam disc, and instanced spray/mist
 * particles that rise and spread from the pool (omitted when both `volumetricMist` and `backlitSpray` are false).
 * With `shadowReceivers` (default on) every lit march sample marches four density steps toward the sun, so the curtain's
 * sun-facing side is bright and its far side and the plume behind it fall into its own shadow. The volume and the spray
 * read the opaque scene depth (`sceneDepth: true` materials): the march stops at rocks or ground inside the box and
 * fades over `depthSoftFade` metres in front of them, and spray fades where it meets a surface, on both backends.
 * The curtain spans `x ∈ [-width/2, width/2]`, `y ∈ [0, height]`, `z ∈ [0, depth]` in local space. `.handle` keeps the
 * raw system, geometry and the screen-depth-soft shader sources for custom render paths.
 *
 * @example
 * scene().add(world.waterfallVolumetric({ width: 6, height: 12, depth: 2.5 }).position(0, 0, -8));
 */
export function worldWaterfallVolumetric(options: AuraVolumetricWaterfallOptions = {}): AuraVolumetricWaterfallBuilder {
  const waterColor = toLinearRgb(options.waterColor, [0.12, 0.48, 0.58], "worldWaterfallVolumetric(waterColor)");
  const foamColor = toLinearRgb(options.foamColor, [0.94, 0.97, 1.0], "worldWaterfallVolumetric(foamColor)");
  const mistTint = toLinearRgb(options.mistTint, [0.88, 0.94, 0.98], "worldWaterfallVolumetric(mistTint)");

  const system = new VolumetricWaterfallSystem({
    width: options.width,
    height: options.height,
    depth: options.depth,
    flowSpeed: options.flowSpeed,
    volumetricMist: options.volumetricMist,
    backlitSpray: options.backlitSpray,
    shadowReceivers: options.shadowReceivers,
    depthSoftFade: options.depthSoftFade,
    raymarchSteps: options.raymarchSteps,
    backscatterAnisotropy: options.backscatterAnisotropy,
    mistDensity: options.mistDensity,
    waterColor,
    foamColor,
    mistTint
  });

  const geometry = system.createVolumeProxyGeometry();
  const id = options.id ?? `waterfall-volumetric-${++waterfallVolSeq}`;
  const node: AuraVolumetricWaterfallNode = {
    kind: "waterfall-volumetric",
    id,
    name: options.name ?? id,
    options,
    ...(options.position ? { position: options.position } : {}),
    ...(options.diagnosticsLabel ? { diagnosticsLabel: options.diagnosticsLabel } : {})
  };

  const handle: AuraVolumetricWaterfallHandle = {
    id,
    system,
    geometry,
    shaderSources: system.shaderSources,
    uniformValues: (timeSeconds, sunDirection, sunColor, skyColor) =>
      system.packUniforms(timeSeconds, sunDirection, sunColor, skyColor),
    evaluateBacklitSpray: (localPos, viewDir, sunDir, shadowVisibility = 1, timeSeconds = 0) =>
      system.evaluateBacklitSpraySample(localPos, viewDir, sunDir, shadowVisibility, timeSeconds)
  };

  let parts: readonly AuraSceneNode[] | undefined;
  const seed = Array.from(id).reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const lower = (descriptor: AuraVolumetricWaterfallNode): AuraGroupNode => {
    parts ??= waterfallSceneNodes(id, system, geometry, seed);
    return group(descriptor.name ?? id, parts, transformOf(descriptor)).toJSON();
  };
  const builder = new AuraWorldNodeBuilder<AuraVolumetricWaterfallNode, AuraGroupNode>({ ...node }, lower) as AuraVolumetricWaterfallBuilder;
  Object.defineProperties(builder, {
    id: { value: id, enumerable: true },
    handle: { value: handle, enumerable: true }
  });
  return builder;
}
