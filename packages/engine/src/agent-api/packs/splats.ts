/**
 * Aura3D 6.4.2 (WP-12) — Public Pure Builders for Native 3D Gaussian Splatting
 * (`splats.load`) and SDF Pixel-Splat Dioramas (`splats.sdfPixelDiorama`).
 *
 * Tree-shakeable standalone leaf module (`0 B` minimal WebGL2 cube startup overhead,
 * zero top-level side effects, dual WebGPU WGSL + WebGL2 GLSL ES 3.00 backed).
 */

import {
  GAUSSIAN_RADIX_SORT_WGSL,
  GAUSSIAN_SPLAT_FRAGMENT_GLSL,
  GAUSSIAN_SPLAT_FRAGMENT_WGSL,
  GAUSSIAN_SPLAT_VERTEX_GLSL,
  GAUSSIAN_SPLAT_VERTEX_WGSL,
  GaussianSplatEngine,
  RESOLVED_SPLAT_FORMATS,
  SDF_PIXEL_DIORAMA_FRAGMENT_GLSL,
  SDF_PIXEL_DIORAMA_FRAGMENT_WGSL,
  SDF_PIXEL_DIORAMA_VERTEX_GLSL,
  SDF_PIXEL_DIORAMA_VERTEX_WGSL,
  SDF_PIXEL_PALETTES,
  SDF_PIXEL_SHADOW_FRAGMENT_GLSL,
  SDF_PIXEL_SHADOW_FRAGMENT_WGSL,
  SDF_PIXEL_SHADOW_VERTEX_GLSL,
  SDF_PIXEL_SHADOW_VERTEX_WGSL,
  SPLAT_FORMATS,
  SPLAT_PROJECTION_MODES,
  SplatSortScratch,
  bakeSdfPixelSplatDiorama,
  computeSdfAo,
  computeSdfNormal,
  createGaussianSplatShaderSpec,
  createSdfPixelDioramaShaderSpec,
  detectSplatFormat,
  encodeSplatPlyBuffer,
  encodeSplatRadBuffer,
  encodeSplatRdxBuffer,
  encodeSplatSpzBuffer,
  evaluateSdf,
  parseGaussianSplatBuffer,
  projectSplatCovariance2D,
  quantizeColorToPalette,
  resolveSdfPixelPalette,
  sdfBox,
  sdfCapsule,
  sdfCylinder,
  sdfIntersect,
  sdfRoundBox,
  sdfSmoothUnion,
  sdfSphere,
  sdfSubtract,
  sdfTorus,
  sdfUnion,
  sortSplatsByCameraDepth,
  validateSplatFormat,
  validateSplatProjectionMode,
  type BakedSdfPixelDiorama,
  type GaussianSplatEngineOptions,
  type GaussianSplatPackedCloud,
  type GaussianSplatShaderSpec,
  type ParseGaussianSplatOptions,
  type ProjectedSplat2D,
  type ResolvedSplatFormat,
  type SdfPixelDioramaShaderSpec,
  type SdfPixelPaletteName,
  type SdfPixelSplatDioramaOptions,
  type SdfRgb,
  type SdfSceneInput,
  type SdfSceneNode,
  type SplatBounds3,
  type SplatDepthSortOptions,
  type SplatDepthSortResult,
  type SplatFormat,
  type SplatProjectionMode
} from "@aura3d/rendering";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";
import { AuraNodeBuilder } from "../nodes/builder.js";
import { group } from "../nodes/groups.js";
import { primitives } from "../nodes/primitives.js";
import type {
  AuraAssetRef,
  AuraCustomMaterialSpec,
  AuraCustomUniformSpec,
  AuraGroupNode,
  AuraVec3
} from "../nodes/types.js";

export {
  GAUSSIAN_RADIX_SORT_WGSL,
  GAUSSIAN_SPLAT_FRAGMENT_GLSL,
  GAUSSIAN_SPLAT_FRAGMENT_WGSL,
  GAUSSIAN_SPLAT_VERTEX_GLSL,
  GAUSSIAN_SPLAT_VERTEX_WGSL,
  GaussianSplatEngine,
  RESOLVED_SPLAT_FORMATS,
  SDF_PIXEL_DIORAMA_FRAGMENT_GLSL,
  SDF_PIXEL_DIORAMA_FRAGMENT_WGSL,
  SDF_PIXEL_DIORAMA_VERTEX_GLSL,
  SDF_PIXEL_DIORAMA_VERTEX_WGSL,
  SDF_PIXEL_PALETTES,
  SDF_PIXEL_SHADOW_FRAGMENT_GLSL,
  SDF_PIXEL_SHADOW_FRAGMENT_WGSL,
  SDF_PIXEL_SHADOW_VERTEX_GLSL,
  SDF_PIXEL_SHADOW_VERTEX_WGSL,
  SPLAT_FORMATS,
  SPLAT_PROJECTION_MODES,
  SplatSortScratch,
  bakeSdfPixelSplatDiorama,
  computeSdfAo,
  computeSdfNormal,
  createGaussianSplatShaderSpec,
  createSdfPixelDioramaShaderSpec,
  detectSplatFormat,
  encodeSplatPlyBuffer,
  encodeSplatRadBuffer,
  encodeSplatRdxBuffer,
  encodeSplatSpzBuffer,
  evaluateSdf,
  parseGaussianSplatBuffer,
  projectSplatCovariance2D,
  quantizeColorToPalette,
  resolveSdfPixelPalette,
  sdfBox,
  sdfCapsule,
  sdfCylinder,
  sdfIntersect,
  sdfRoundBox,
  sdfSmoothUnion,
  sdfSphere,
  sdfSubtract,
  sdfTorus,
  sdfUnion,
  sortSplatsByCameraDepth
};

export type {
  BakedSdfPixelDiorama,
  GaussianSplatEngineOptions,
  GaussianSplatPackedCloud,
  GaussianSplatShaderSpec,
  ParseGaussianSplatOptions,
  ProjectedSplat2D,
  ResolvedSplatFormat,
  SdfPixelDioramaShaderSpec,
  SdfPixelPaletteName,
  SdfPixelSplatDioramaOptions,
  SdfRgb,
  SdfSceneInput,
  SdfSceneNode,
  SplatBounds3,
  SplatDepthSortOptions,
  SplatDepthSortResult,
  SplatFormat,
  SplatProjectionMode
};

/** Public `splats.load(asset, options?)` contract (Aura3D 6.4.2 PRD §3). */
export interface AuraSplatLoadOptions {
  readonly format?: SplatFormat;
  readonly projection?: SplatProjectionMode;
  readonly gpuSort?: boolean;
  readonly depthComposite?: boolean;
  readonly stereoXr?: boolean;
  readonly maxSplats?: number;
  readonly sigmaCutoff?: number;
  readonly opacityCutoff?: number;
  readonly maxRadiusPx?: number;
  readonly initialBuffer?: ArrayBuffer | Uint8Array;
  readonly cloud?: GaussianSplatPackedCloud;
  readonly name?: string;
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

/** Public `splats.sdfPixelDiorama(sdfScene, options?)` contract (Aura3D 6.4.2 PRD §3). */
export interface AuraSdfPixelDioramaOptions extends SdfPixelSplatDioramaOptions {
  readonly name?: string;
  readonly position?: AuraVec3;
  readonly rotation?: AuraVec3;
  readonly scale?: number | AuraVec3;
}

function resolveSplatAsset(
  asset: AuraAssetRef | string,
  owner: string
): { readonly url: string; readonly id?: string; readonly assetFormat?: string } {
  if (typeof asset === "string") {
    const url = asset.trim();
    if (!url) throw new RangeError(`${owner}: asset URL string must be non-empty.`);
    return { url };
  }
  if (
    asset &&
    typeof asset === "object" &&
    asset.kind === "aura-asset-ref" &&
    typeof asset.url === "string" &&
    asset.url.trim().length > 0
  ) {
    return { url: asset.url.trim(), id: asset.id, assetFormat: asset.format };
  }
  throw new RangeError(`${owner}: asset must be a non-empty URL string or typed AuraAssetRef.`);
}

function assertFiniteVec3(vec: AuraVec3 | undefined, label: string): AuraVec3 | undefined {
  if (vec === undefined) return undefined;
  if (!Array.isArray(vec) || vec.length !== 3 || !vec.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new RangeError(`${label} must be a finite [x, y, z] tuple.`);
  }
  return [vec[0], vec[1], vec[2]];
}

function assertPositiveScale(scale: number | AuraVec3 | undefined, label: string): number | AuraVec3 | undefined {
  if (scale === undefined) return undefined;
  if (typeof scale === "number") {
    if (!Number.isFinite(scale) || scale <= 0) throw new RangeError(`${label} must be a positive finite number.`);
    return scale;
  }
  const v = assertFiniteVec3(scale, label)!;
  if (v[0] <= 0 || v[1] <= 0 || v[2] <= 0) throw new RangeError(`${label} components must be positive finite numbers.`);
  return v;
}

function assertOptionalBool(value: unknown, label: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new RangeError(`${label} must be a boolean.`);
  return value;
}

function boundsToProxySize(bounds: SplatBounds3 | undefined): AuraVec3 {
  if (!bounds) return [2, 2, 2];
  return [
    Math.max(0.25, bounds.max[0] - bounds.min[0]),
    Math.max(0.25, bounds.max[1] - bounds.min[1]),
    Math.max(0.25, bounds.max[2] - bounds.min[2])
  ];
}

function lowerUniforms(
  raw: Readonly<Record<string, { readonly type: string; readonly value?: number | readonly number[] }>>
): Readonly<Record<string, AuraCustomUniformSpec>> {
  const out: Record<string, AuraCustomUniformSpec> = {};
  for (const [k, u] of Object.entries(raw)) {
    if (u.type === "texture2d") {
      out[k] = { type: "texture2d" };
    } else {
      out[k] = {
        type: u.type as "f32" | "i32" | "u32" | "vec2" | "vec3" | "vec4",
        value: Array.isArray(u.value) ? [...u.value] : u.value
      };
    }
  }
  return out;
}

export class AuraSplatLoadNodeBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly assetUrl: string;
  readonly format: SplatFormat;
  readonly projection: SplatProjectionMode;
  readonly gpuSort: boolean;
  readonly depthComposite: boolean;
  readonly stereoXr: boolean;
  readonly engine: GaussianSplatEngine;
  readonly shaderSpec: GaussianSplatShaderSpec;

  constructor(
    node: AuraGroupNode,
    meta: {
      readonly assetUrl: string;
      readonly format: SplatFormat;
      readonly projection: SplatProjectionMode;
      readonly gpuSort: boolean;
      readonly depthComposite: boolean;
      readonly stereoXr: boolean;
      readonly engine: GaussianSplatEngine;
      readonly shaderSpec: GaussianSplatShaderSpec;
    }
  ) {
    super(node);
    this.assetUrl = meta.assetUrl;
    this.format = meta.format;
    this.projection = meta.projection;
    this.gpuSort = meta.gpuSort;
    this.depthComposite = meta.depthComposite;
    this.stereoXr = meta.stereoXr;
    this.engine = meta.engine;
    this.shaderSpec = meta.shaderSpec;
  }

  loadBuffer(buffer: ArrayBuffer | Uint8Array, options?: ParseGaussianSplatOptions): GaussianSplatPackedCloud {
    return this.engine.loadBuffer(buffer, options);
  }

  sortByCameraDepth(viewMatrix: ArrayLike<number>, options?: Omit<SplatDepthSortOptions, "scratch">): SplatDepthSortResult {
    return this.engine.sortByCameraDepth(viewMatrix, options);
  }
}

/**
 * `splats.load(asset, options?)`: Native WebGPU + WebGL2 3D Gaussian Splatting loader node
 * supporting `.spz`, `.ply`, `.rad`, `.rdx`, single-draw GPU radix sorting, `"ewa" | "3dgut" | "htgs"`
 * projections, hardware PBR depth compositing, and single-sort `stereoXr`.
 */
export function splatsLoad(
  asset: AuraAssetRef | string,
  options: AuraSplatLoadOptions = {}
): AuraSplatLoadNodeBuilder {
  const owner = "splats.load";
  const resolved = resolveSplatAsset(asset, owner);
  const format = validateSplatFormat(options.format ?? "auto");
  const projection = validateSplatProjectionMode(options.projection ?? "ewa");
  const gpuSort = assertOptionalBool(options.gpuSort, `${owner} gpuSort`, true);
  const depthComposite = assertOptionalBool(options.depthComposite, `${owner} depthComposite`, true);
  const stereoXr = assertOptionalBool(options.stereoXr, `${owner} stereoXr`, false);
  const position = assertFiniteVec3(options.position, `${owner} position`);
  const rotation = assertFiniteVec3(options.rotation, `${owner} rotation`);
  const scale = assertPositiveScale(options.scale, `${owner} scale`);

  const engine = new GaussianSplatEngine({
    format,
    projection,
    gpuSort,
    depthComposite,
    stereoXr,
    maxSplats: options.maxSplats,
    sigmaCutoff: options.sigmaCutoff,
    opacityCutoff: options.opacityCutoff,
    maxRadiusPx: options.maxRadiusPx
  });
  if (options.cloud) {
    engine.setCloud(options.cloud);
  } else if (options.initialBuffer) {
    engine.loadBuffer(options.initialBuffer);
  }

  const shaderSpec = engine.shaderSpec;
  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: shaderSpec.glsl.vertex, fragment: shaderSpec.glsl.fragment },
    wgsl: { vertex: shaderSpec.wgsl.vertex, fragment: shaderSpec.wgsl.fragment },
    uniforms: lowerUniforms(shaderSpec.uniforms),
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: "double",
    blending: "custom",
    blendEquation: {
      equation: "add",
      src: "one",
      dst: "one-minus-src-alpha",
      equationAlpha: "add",
      srcAlpha: "one",
      dstAlpha: "one-minus-src-alpha"
    },
    fog: false
  };
  assertPureCustomMaterialSpec(custom, owner);

  const name = options.name ?? resolved.id ?? `gaussian splat (${projection})`;
  const proxy = primitives.box({
    name: `${name} proxy`,
    size: boundsToProxySize(engine.getCloud()?.bounds),
    castShadow: false,
    receiveShadow: false,
    material: { kind: "custom", custom }
  });

  let root = group(name, [proxy]);
  if (position) root = root.position(position);
  if (rotation) root = root.rotate(rotation);
  if (scale !== undefined) root = root.scale(scale);

  return new AuraSplatLoadNodeBuilder(root.toJSON(), {
    assetUrl: resolved.url,
    format,
    projection,
    gpuSort,
    depthComposite,
    stereoXr,
    engine,
    shaderSpec
  });
}

export class AuraSdfPixelDioramaNodeBuilder extends AuraNodeBuilder<AuraGroupNode> {
  readonly baked: BakedSdfPixelDiorama;
  readonly cloud: GaussianSplatPackedCloud;
  readonly normals: Float32Array;
  readonly ao: Float32Array;
  readonly paletteName: string;
  readonly pixelHeight: number;
  readonly outline: boolean;
  readonly castShadows: boolean;
  readonly shaders: SdfPixelDioramaShaderSpec;

  constructor(node: AuraGroupNode, baked: BakedSdfPixelDiorama) {
    super(node);
    this.baked = baked;
    this.cloud = baked.cloud;
    this.normals = baked.normals;
    this.ao = baked.ao;
    this.paletteName = baked.paletteName;
    this.pixelHeight = baked.pixelHeight;
    this.outline = baked.outline;
    this.castShadows = baked.castShadows;
    this.shaders = baked.shaders;
  }
}

/**
 * `splats.sdfPixelDiorama(sdfScene, options?)`: Adaptive octree zero-isosurface SDF-to-flat-splat
 * diorama builder with exact SDF AO, palette quantization, shadow-casting flags, and dual WGSL/GLSL
 * crisp integer pixel-art outline + Bayer dither shaders.
 */
export function splatsSdfPixelDiorama(
  sdfScene: SdfSceneInput,
  options: AuraSdfPixelDioramaOptions = {}
): AuraSdfPixelDioramaNodeBuilder {
  const owner = "splats.sdfPixelDiorama";
  if (!sdfScene || (typeof sdfScene !== "object" && typeof sdfScene !== "function")) {
    throw new RangeError(`${owner}: sdfScene must be a valid SDF node, custom scene, or evaluator function.`);
  }
  const outline = assertOptionalBool(options.outline, `${owner} outline`, true);
  const castShadows = assertOptionalBool(options.castShadows, `${owner} castShadows`, true);
  const position = assertFiniteVec3(options.position, `${owner} position`);
  const rotation = assertFiniteVec3(options.rotation, `${owner} rotation`);
  const scale = assertPositiveScale(options.scale, `${owner} scale`);

  const baked = bakeSdfPixelSplatDiorama(sdfScene, {
    splats: options.splats,
    palette: options.palette,
    pixelHeight: options.pixelHeight,
    outline,
    castShadows,
    bounds: options.bounds,
    maxDepth: options.maxDepth,
    aoSteps: options.aoSteps,
    flatness: options.flatness
  });

  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: baked.shaders.glsl.vertex, fragment: baked.shaders.glsl.fragment },
    wgsl: { vertex: baked.shaders.wgsl.vertex, fragment: baked.shaders.wgsl.fragment },
    uniforms: lowerUniforms(baked.shaders.uniforms),
    transparent: false,
    depthWrite: true,
    depthTest: true,
    side: "double",
    fog: false
  };
  assertPureCustomMaterialSpec(custom, owner);

  const name = options.name ?? `sdf pixel diorama (${baked.paletteName})`;
  const proxy = primitives.box({
    name: `${name} proxy`,
    size: boundsToProxySize(baked.cloud.bounds),
    castShadow: castShadows,
    receiveShadow: true,
    material: { kind: "custom", custom }
  });

  let root = group(name, [proxy]);
  if (position) root = root.position(position);
  if (rotation) root = root.rotate(rotation);
  if (scale !== undefined) root = root.scale(scale);

  return new AuraSdfPixelDioramaNodeBuilder(root.toJSON(), baked);
}

/** Public `splats.*` namespace object (Aura3D 6.4.2 PRD §3). */
export const splats = Object.freeze({
  load: splatsLoad,
  sdfPixelDiorama: splatsSdfPixelDiorama,
  sphere: sdfSphere,
  box: sdfBox,
  roundBox: sdfRoundBox,
  cylinder: sdfCylinder,
  torus: sdfTorus,
  capsule: sdfCapsule,
  union: sdfUnion,
  smoothUnion: sdfSmoothUnion,
  subtract: sdfSubtract,
  intersect: sdfIntersect
});
