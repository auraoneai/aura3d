/**
 * Aura3D 6.4.2 — Pure Public Builders for Sparse OpenVDB Volumes (`effects.vdbVolume`),
 * Compute Froxel Volumetric Fog Volumes (`effects.fogVolume`), and Streaming Alembic /
 * `.webabc` Baked Mesh Caches (`world.meshCache`) (WP-15).
 *
 * Tree-shakeable standalone leaf module (`0 B` minimal WebGL2 cube startup overhead,
 * zero top-level side effects, pure Aura3D runtime).
 */

import {
  VDB_MEDIUM_PRESETS,
  VDB_MEDIUM_PRESET_NAMES,
  OPENVDB_RAYMARCH_GLSL,
  OPENVDB_RAYMARCH_WGSL,
  createOpenVdbShaderSpec,
  evaluateBlackbodyRgb,
  extractFrameEmissionLight,
  MeshCachePlayer,
  FROXEL_DEFAULT_WIDTH,
  FROXEL_DEFAULT_HEIGHT,
  FROXEL_DEFAULT_DEPTH,
  FROXEL_INJECT_WGSL,
  FROXEL_ACCUMULATE_WGSL,
  FROXEL_APPLY_WGSL,
  FROXEL_FALLBACK_GLSL,
  createFroxelGridConfig,
  normalizeFroxelFogVolume,
  createFroxelFallbackShaderSpec,
  type FrameEmissionLight,
  type FroxelFogShape,
  type FroxelFogVolumeDescriptor,
  type FroxelGridConfig,
  type MeshCacheSample,
  type OpenVdbVolumeData,
  type VdbMediumPreset,
  type WebAbcCacheData
} from "@aura3d/rendering";
import type {
  AuraAssetRef,
  AuraColor,
  AuraCustomMaterialSpec,
  AuraEffectNode,
  AuraGroupNode,
  AuraMaterialSpec,
  AuraPrimitiveNode,
  AuraVec3
} from "../nodes/types.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { group } from "../nodes/groups.js";
import { lights } from "../nodes/lights.js";
import { primitive, primitives } from "../nodes/primitives.js";
import { defineAuraDynamicGeometry } from "../RootGeometry.js";
import { auraColorToHex } from "../color.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import { parsePureAuraColorLinear } from "../linearColorPure.js";

function resolveAssetDescriptor(
  asset: AuraAssetRef | string,
  owner: string
): { readonly url: string; readonly id?: string; readonly format?: string } {
  if (typeof asset === "string") {
    const trimmed = asset.trim();
    if (!trimmed) {
      throw new RangeError(`${owner}: asset URL string must be non-empty.`);
    }
    return { url: trimmed };
  }
  if (asset && typeof asset === "object" && asset.kind === "aura-asset-ref" && typeof asset.url === "string" && asset.url.trim()) {
    return { url: asset.url.trim(), id: asset.id, format: asset.format };
  }
  throw new RangeError(`${owner}: asset must be a non-empty URL string or typed AuraAssetRef.`);
}

function assertFiniteVec3(value: AuraVec3 | undefined, label: string): AuraVec3 | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length !== 3 || !value.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new RangeError(`${label} must be a finite [x, y, z] tuple.`);
  }
  return [value[0], value[1], value[2]];
}

function assertPositiveVec3(value: AuraVec3, label: string): AuraVec3 {
  const vec = assertFiniteVec3(value, label)!;
  if (vec[0] <= 0 || vec[1] <= 0 || vec[2] <= 0) {
    throw new RangeError(`${label} components must all be positive finite numbers.`);
  }
  return vec;
}

function linearRgbToHex(rgb: readonly [number, number, number]): string {
  const toSrgbByte = (lin: number): number => {
    const c = Math.min(1, Math.max(0, lin));
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, s)) * 255);
  };
  const hex = (n: number): string => n.toString(16).padStart(2, "0");
  return `#${hex(toSrgbByte(rgb[0]))}${hex(toSrgbByte(rgb[1]))}${hex(toSrgbByte(rgb[2]))}`;
}

/* ========================================================================= */
/* 1. effectsVdbVolume — Sparse OpenVDB (`.vdb`/`.wvdb`) Volumetric Node     */
/* ========================================================================= */

export interface AuraVdbVolumeOptions {
  readonly name?: string;
  /** Physical volumetric medium preset (default `"fireball"`). */
  readonly medium?: VdbMediumPreset;
  /** Enable self-shadowing light-march inside the volume (default `true`). */
  readonly shadows?: boolean;
  /** Attach a synchronized dynamic point light driven by hot active voxels (default: preset-driven). */
  readonly emissionLight?: boolean;
  /** Multiplier for blackbody thermal emission intensity (default: preset-driven). */
  readonly blackbodyScale?: number;
  /** Loop animated `.wvdb` frame sequences seamlessly (default `true`). */
  readonly loop?: boolean;
  /** Playback frames per second for animated `.wvdb` volumes (default `24`). */
  readonly fps?: number;
  /** Density scale multiplier (default: preset-driven). */
  readonly densityScale?: number;
  /** World-space position of the volume center. */
  readonly position?: AuraVec3;
  /** Euler XYZ rotation in radians. */
  readonly rotation?: AuraVec3;
  /** Uniform or per-axis scale multiplier. */
  readonly scale?: number | AuraVec3;
  /** Proxy bounding-box extents in metres (default derived from `volumeData.bounds` or `[2, 2, 2]`). */
  readonly size?: AuraVec3;
  /** Optional pre-decoded sparse `OpenVdbVolumeData` for immediate CPU/light extraction. */
  readonly volumeData?: OpenVdbVolumeData;
}

export class AuraVdbVolumeNodeBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly assetUrl: string;
  readonly medium: VdbMediumPreset;
  readonly emissionLightInfo: FrameEmissionLight | null;

  constructor(
    node: AuraGroupNode,
    assetUrl: string,
    medium: VdbMediumPreset,
    emissionLightInfo: FrameEmissionLight | null
  ) {
    super(node);
    this.assetUrl = assetUrl;
    this.medium = medium;
    this.emissionLightInfo = emissionLightInfo;
  }
}

/**
 * `effects.vdbVolume(asset, options)`: sparse OpenVDB (`.vdb`/`.wvdb`) raymarched volumetric
 * media node with dual WebGPU WGSL + WebGL2 GLSL ES 3.00 shaders, blackbody Kelvin thermal
 * emission, self-shadowing march, and optional `FrameEmissionLight` point light attachment.
 */
export function effectsVdbVolume(
  asset: AuraAssetRef | string,
  options: AuraVdbVolumeOptions = {}
): AuraVdbVolumeNodeBuilder {
  const owner = "effects.vdbVolume";
  const resolved = resolveAssetDescriptor(asset, owner);
  const medium: VdbMediumPreset = options.medium ?? "fireball";
  const preset = VDB_MEDIUM_PRESETS[medium];
  if (!preset) {
    throw new RangeError(
      `${owner}: unsupported medium "${String(medium)}". Expected ${VDB_MEDIUM_PRESET_NAMES.join(" | ")}.`
    );
  }

  const shadows = options.shadows ?? true;
  const emissionLightEnabled = options.emissionLight ?? preset.defaultEmissionLight;
  const blackbodyScale = options.blackbodyScale ?? preset.blackbodyScale;
  const loop = options.loop ?? true;
  const fps = options.fps ?? 24;
  const position = assertFiniteVec3(options.position, `${owner} position`);
  const rotation = assertFiniteVec3(options.rotation, `${owner} rotation`);

  if (options.scale !== undefined) {
    if (typeof options.scale === "number") {
      if (!Number.isFinite(options.scale) || options.scale <= 0) {
        throw new RangeError(`${owner}: scale must be a positive finite number.`);
      }
    } else {
      assertPositiveVec3(options.scale, `${owner} scale`);
    }
  }

  const shaderSpec = createOpenVdbShaderSpec({
    medium,
    shadows,
    blackbodyScale,
    densityScale: options.densityScale,
    loop,
    fps
  });

  const custom: AuraCustomMaterialSpec = {
    glsl: {
      vertex: shaderSpec.glsl.vertex,
      fragment: shaderSpec.glsl.fragment
    },
    wgsl: {
      vertex: shaderSpec.wgsl.vertex,
      fragment: shaderSpec.wgsl.fragment
    },
    uniforms: shaderSpec.uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: "front",
    blending: "custom",
    blendEquation: {
      equation: "add",
      src: "one",
      dst: "one-minus-src-alpha",
      equationAlpha: "add",
      srcAlpha: "one",
      dstAlpha: "one-minus-src-alpha"
    },
    fog: false,
    castShadow: false
  };
  assertPureCustomMaterialSpec(custom, owner);

  let proxySize: AuraVec3 = [2, 2, 2];
  if (options.size !== undefined) {
    proxySize = assertPositiveVec3(options.size, `${owner} size`);
  } else if (options.volumeData) {
    const b = options.volumeData.bounds;
    const dx = Math.max(0.25, b.max[0] - b.min[0]);
    const dy = Math.max(0.25, b.max[1] - b.min[1]);
    const dz = Math.max(0.25, b.max[2] - b.min[2]);
    proxySize = [dx, dy, dz];
  }

  const name = options.name ?? `${medium} vdb volume`;
  const proxyBox = primitives.box({
    name: `${name} proxy`,
    size: proxySize,
    castShadow: false,
    receiveShadow: false,
    material: { kind: "custom", custom }
  });

  const children = [proxyBox] as Array<AuraNodeBuilder<AuraGroupNode["children"][number]>>;
  let emissionInfo: FrameEmissionLight | null = null;

  if (emissionLightEnabled) {
    if (options.volumeData) {
      emissionInfo = extractFrameEmissionLight(options.volumeData, { blackbodyScale });
    } else {
      const defaultKelvin = medium === "nebula" ? 9500 : 2800;
      const defaultRgb = evaluateBlackbodyRgb(defaultKelvin);
      emissionInfo = {
        position: [0, 0, 0],
        color: defaultRgb,
        intensity: Math.max(0.5, blackbodyScale * 2.5),
        radius: Math.max(proxySize[0], proxySize[1], proxySize[2]) * 2.5,
        peakTemperatureK: defaultKelvin,
        hotVoxelCount: 0,
        active: blackbodyScale > 0
      };
    }

    if (emissionInfo.active && emissionInfo.intensity > 0) {
      children.push(
        lights.point({
          name: `${name} emission light`,
          position: [emissionInfo.position[0], emissionInfo.position[1], emissionInfo.position[2]],
          color: linearRgbToHex(emissionInfo.color),
          intensity: emissionInfo.intensity,
          distance: Math.max(4, emissionInfo.radius * 3),
          decay: 2,
          shadow: shadows
        })
      );
    }
  }

  const built = group(name, children, {
    ...(position !== undefined ? { position } : {}),
    ...(rotation !== undefined ? { rotation } : {}),
    ...(options.scale !== undefined ? { scale: options.scale } : {}),
    userData: {
      auraVdbVolume: {
        assetUrl: resolved.url,
        ...(resolved.id !== undefined ? { assetId: resolved.id } : {}),
        ...(resolved.format !== undefined ? { assetFormat: resolved.format } : {}),
        medium,
        shadows,
        emissionLight: emissionLightEnabled,
        blackbodyScale,
        loop,
        fps,
        size: proxySize,
        shaders: {
          glsl: OPENVDB_RAYMARCH_GLSL,
          wgsl: OPENVDB_RAYMARCH_WGSL
        }
      }
    }
  });

  return new AuraVdbVolumeNodeBuilder(built.toJSON(), resolved.url, medium, emissionInfo);
}

/* ========================================================================= */
/* 2. effectsFogVolume — Compute Froxel Volumetric Fog Volume Builder        */
/* ========================================================================= */

export interface AuraFroxelFogVolumeOptions {
  readonly name?: string;
  /** Localized fog volume primitive shape (`"box" | "ellipsoid" | "cone"`). */
  readonly shape: FroxelFogShape;
  /** World-space center of the localized mist pocket or spotlight cone. */
  readonly position: AuraVec3;
  /** Full world-space extents `[width, height, depth]` in metres. */
  readonly size: AuraVec3;
  /** Optional cone axis vector for `"cone"` volumes (default `[0, -1, 0]`). */
  readonly direction?: AuraVec3;
  /** Optional cone half-angle in radians for `"cone"` volumes. */
  readonly coneAngleRad?: number;
  /** Optical extinction density coefficient (default `0.18`). */
  readonly density?: number;
  /** Henyey-Greenstein phase anisotropy in `(-1, 1)` (default `0.55`). */
  readonly anisotropy?: number;
  /** Fog scattering albedo color (default `"#a9bccf"`). */
  readonly color?: AuraColor;
  /** Animated 3D mist noise scroll speed (default `0.25`). */
  readonly noiseSpeed?: number;
  /** Spatial frequency of 3D mist noise (default `0.35`). */
  readonly noiseScale?: number;
  /** Modulation amplitude of 3D mist noise in `[0, 1]` (default `0.35`). */
  readonly noiseStrength?: number;
  /** Sample scene shadow map inside this volume (default `true`). */
  readonly receiveShadows?: boolean;
  /** Optional height falloff rate for backward compatibility with PRD-07 fog volumes. */
  readonly heightFalloff?: number;
}

export class AuraFroxelFogVolumeNodeBuilder extends AuraNodeBuilder<AuraEffectNode> {
  readonly descriptor: FroxelFogVolumeDescriptor;
  readonly froxelGrid: FroxelGridConfig;
  readonly fallbackMaterial: AuraMaterialSpec;

  constructor(
    node: AuraEffectNode,
    descriptor: FroxelFogVolumeDescriptor,
    froxelGrid: FroxelGridConfig,
    fallbackMaterial: AuraMaterialSpec
  ) {
    super(node);
    this.descriptor = descriptor;
    this.froxelGrid = froxelGrid;
    this.fallbackMaterial = fallbackMaterial;
  }
}

/**
 * `effects.fogVolume(options)`: localized `"box" | "ellipsoid" | "cone"` mist pocket or
 * shadowed spotlight cone backed by Aura3D's 3-pass `160×90×64` WebGPU compute froxel
 * pipeline (`FROXEL_INJECT_WGSL` → `FROXEL_ACCUMULATE_WGSL` → `FROXEL_APPLY_WGSL`) and
 * WebGL2 analytical Fresnel volume fallback (`FROXEL_FALLBACK_GLSL`).
 */
export function effectsFogVolume(options: AuraFroxelFogVolumeOptions): AuraFroxelFogVolumeNodeBuilder {
  const owner = "effects.fogVolume";
  const hexColor = options.color !== undefined
    ? auraColorToHex(options.color, `${owner}({ color })`)
    : "#a9bccf";
  const linearColor = options.color !== undefined
    ? (() => {
        const [r, g, b] = parsePureAuraColorLinear(options.color);
        return [r, g, b] as const;
      })()
    : ([0.663, 0.737, 0.812] as const);

  const descriptor = normalizeFroxelFogVolume({
    id: options.name,
    shape: options.shape,
    position: options.position,
    size: options.size,
    direction: options.direction,
    coneAngleRad: options.coneAngleRad,
    density: options.density,
    anisotropy: options.anisotropy,
    color: linearColor,
    noiseSpeed: options.noiseSpeed,
    noiseScale: options.noiseScale,
    noiseStrength: options.noiseStrength,
    receiveShadows: options.receiveShadows
  });

  if (options.heightFalloff !== undefined && (!Number.isFinite(options.heightFalloff) || options.heightFalloff < 0)) {
    throw new RangeError(`${owner}: heightFalloff must be a non-negative finite number.`);
  }

  const froxelGrid = createFroxelGridConfig({
    width: FROXEL_DEFAULT_WIDTH,
    height: FROXEL_DEFAULT_HEIGHT,
    depth: FROXEL_DEFAULT_DEPTH
  });

  const fallbackSpec = createFroxelFallbackShaderSpec(descriptor);
  const customFallback: AuraCustomMaterialSpec = {
    glsl: fallbackSpec.glsl,
    wgsl: fallbackSpec.wgsl,
    uniforms: fallbackSpec.uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: "front",
    blending: "custom",
    blendEquation: {
      equation: "add",
      src: "one",
      dst: "one-minus-src-alpha",
      equationAlpha: "add",
      srcAlpha: "one",
      dstAlpha: "one-minus-src-alpha"
    },
    fog: false,
    castShadow: false
  };
  assertPureCustomMaterialSpec(customFallback, `${owner}.fallback`);
  const fallbackMaterial: AuraMaterialSpec = { kind: "custom", custom: customFallback };

  const node = {
    kind: "effect" as const,
    effect: "fogVolume" as const,
    name: options.name ?? `fog volume (${descriptor.shape})`,
    color: hexColor,
    density: descriptor.density,
    position: [descriptor.position[0], descriptor.position[1], descriptor.position[2]] as AuraVec3,
    size: [descriptor.size[0], descriptor.size[1], descriptor.size[2]] as AuraVec3,
    scatteringAnisotropy: descriptor.anisotropy,
    heightFalloff: options.heightFalloff ?? 0.35,
    userData: {
      auraFroxelFogVolume: {
        descriptor,
        froxelGrid,
        computeShaders: {
          inject: FROXEL_INJECT_WGSL,
          accumulate: FROXEL_ACCUMULATE_WGSL,
          apply: FROXEL_APPLY_WGSL
        },
        fallbackGlsl: FROXEL_FALLBACK_GLSL,
        fallbackMaterial
      }
    }
  } as unknown as AuraEffectNode;

  return new AuraFroxelFogVolumeNodeBuilder(node, descriptor, froxelGrid, fallbackMaterial);
}

/* ========================================================================= */
/* 3. worldMeshCache — Streaming `.abc` / `.webabc` Baked Mesh Cache Node    */
/* ========================================================================= */

export type AuraMeshCacheFormat = "auto" | "abc" | "webabc";

const VALID_MESH_CACHE_FORMATS: readonly AuraMeshCacheFormat[] = ["auto", "abc", "webabc"] as const;

export interface AuraMeshCacheOptions {
  readonly name?: string;
  /** Container format override or `"auto"` extension detection (default `"auto"`). */
  readonly format?: AuraMeshCacheFormat;
  /** Playback rate in frames per second (default `60`). */
  readonly fps?: number;
  /** Seamlessly loop animation frames (default `true`). */
  readonly loop?: boolean;
  /** Surface material applied to the streaming baked mesh. */
  readonly material?: AuraMaterialSpec;
  /** World-space position. */
  readonly position?: AuraVec3;
  /** Euler XYZ rotation in radians. */
  readonly rotation?: AuraVec3;
  /** Uniform or per-axis scale multiplier. */
  readonly scale?: number | AuraVec3;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  /** Optional preloaded `.webabc` binary buffer or decoded `WebAbcCacheData` for immediate playback. */
  readonly cacheData?: WebAbcCacheData | Uint8Array | ArrayBuffer;
}

export class AuraMeshCacheNodeBuilder extends AuraNodeBuilder<AuraPrimitiveNode> {
  readonly assetUrl: string;
  readonly resolvedFormat: "abc" | "webabc";
  readonly fps: number;
  readonly loop: boolean;
  readonly player: MeshCachePlayer | null;

  constructor(
    node: AuraPrimitiveNode,
    assetUrl: string,
    resolvedFormat: "abc" | "webabc",
    fps: number,
    loop: boolean,
    player: MeshCachePlayer | null
  ) {
    super(node);
    this.assetUrl = assetUrl;
    this.resolvedFormat = resolvedFormat;
    this.fps = fps;
    this.loop = loop;
    this.player = player;
  }

  /** Samples interpolated vertices & normals at `timeSeconds` when `cacheData` is loaded. */
  sampleAtTime(timeSeconds: number): MeshCacheSample | null {
    return this.player ? this.player.sampleAtTime(timeSeconds) : null;
  }
}

function inferMeshCacheFormat(
  requested: AuraMeshCacheFormat,
  url: string,
  assetFormat?: string
): "abc" | "webabc" {
  if (requested === "abc" || requested === "webabc") return requested;
  const candidate = (assetFormat ?? url).toLowerCase();
  if (candidate.endsWith(".webabc") || candidate === "webabc") return "webabc";
  if (candidate.endsWith(".abc") || candidate === "abc" || candidate === "alembic") return "abc";
  return "webabc";
}

/**
 * `world.meshCache(asset, options)`: streaming Alembic (`.abc`) / delta-quantized `.webabc`
 * baked mesh cache player for Houdini/Blender liquid splashes & destruction collapses at 60 fps.
 */
export function worldMeshCache(
  asset: AuraAssetRef | string,
  options: AuraMeshCacheOptions = {}
): AuraMeshCacheNodeBuilder {
  const owner = "world.meshCache";
  const resolved = resolveAssetDescriptor(asset, owner);
  const format: AuraMeshCacheFormat = options.format ?? "auto";
  if (!VALID_MESH_CACHE_FORMATS.includes(format)) {
    throw new RangeError(
      `${owner}: unsupported format "${String(format)}". Expected ${VALID_MESH_CACHE_FORMATS.join(" | ")}.`
    );
  }
  const fps = options.fps ?? 60;
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0) {
    throw new RangeError(`${owner}: fps must be a positive finite number, got ${String(fps)}.`);
  }
  const loop = options.loop ?? true;
  const position = assertFiniteVec3(options.position, `${owner} position`);
  const rotation = assertFiniteVec3(options.rotation, `${owner} rotation`);
  if (options.scale !== undefined) {
    if (typeof options.scale === "number") {
      if (!Number.isFinite(options.scale) || options.scale <= 0) {
        throw new RangeError(`${owner}: scale must be a positive finite number.`);
      }
    } else {
      assertPositiveVec3(options.scale, `${owner} scale`);
    }
  }

  const resolvedFormat = inferMeshCacheFormat(format, resolved.url, resolved.format);
  const player = options.cacheData
    ? new MeshCachePlayer(options.cacheData, { fps, loop })
    : null;

  const geometry = player
    ? defineAuraDynamicGeometry({
        positions: player.positions,
        normals: player.normals,
        ...(player.uvs ? { uvs: player.uvs } : {}),
        indices: player.indices
      })
    : defineAuraDynamicGeometry({
        positions: new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]),
        normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
        indices: new Uint32Array([0, 1, 2])
      });

  const material: AuraMaterialSpec = options.material ?? {
    color: "#cfd7e2",
    roughness: 0.38,
    metallic: 0.05
  };

  const node = primitive("custom", {
    name: options.name ?? `mesh-cache (${resolvedFormat})`,
    ...(position !== undefined ? { position } : {}),
    ...(rotation !== undefined ? { rotation } : {}),
    ...(options.scale !== undefined ? { scale: options.scale } : {}),
    geometry,
    material,
    castShadow: options.castShadow ?? true,
    receiveShadow: options.receiveShadow ?? true,
    userData: {
      auraMeshCache: {
        assetUrl: resolved.url,
        ...(resolved.id !== undefined ? { assetId: resolved.id } : {}),
        format: resolvedFormat,
        fps,
        loop,
        preloaded: player !== null,
        frameCount: player?.frameCount ?? 0,
        vertexCount: player?.vertexCount ?? 0
      }
    }
  });

  return new AuraMeshCacheNodeBuilder(node.toJSON(), resolved.url, resolvedFormat, fps, loop, player);
}
