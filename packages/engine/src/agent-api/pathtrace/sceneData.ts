/**
 * `renderer.pathTrace` scene integration: turns one frame's render items, collected lights and environment lighting
 * into the packed GPU data both path tracer backends read.
 *
 * Layout (every buffer is an array of vec4 = 4 floats; WebGL2 stores each in an RGBA32F texture `PT_TEXTURE_WIDTH`
 * texels wide, WebGPU in a storage buffer):
 *
 * - `tlas`: 2 vec4 per node, `min.xyz, leftOrFirst | max.xyz, count`, over instance world boxes. Leaves reference
 *   instances directly (instances are written in leaf order).
 * - `instances`: 8 vec4: world-to-object rows 0..2, object-to-world rows 0..2, `(blasRoot, materialId, flags, 0)`,
 *   tint RGBA (instance colour). Flag bit 1 = the material is alpha-tested or alpha-blended.
 * - `blasNodes`: 2 vec4 per node, absolute child and triangle indices.
 * - `blasTris`: 4 vec4 per triangle, object space: `(v0, colour.r) (e1, colour.g) (e2, colour.b) (geometric normal,
 *   hasVertexNormals)`; the colour is the triangle's mean vertex colour.
 * - `blasAttrs`: 4 vec4 per triangle: `(n0, u0) (n1, u1) (n2, u2) (v0, v1, v2, 0)`.
 * - `materials`: 13 vec4 per material (see `MATERIAL_VEC4`).
 * - `lights`: 6 vec4 per light (see `LIGHT_VEC4`).
 *
 * Material textures (base colour, metallic-roughness, normal, emissive) are resampled into one RGBA8 2D-array atlas,
 * one layer per distinct texture, read with each slot's UV transform and wrap mode. Textures whose pixels are not on
 * the CPU (compressed, GPU-only render targets) are decoded asynchronously through `decompressTexture`; the scene is
 * rebuilt once they arrive.
 */

import type { CollectedLight, EnvironmentLightingOptions, RenderItem, RenderDevice, Texture, TextureBinding } from "@aura3d/rendering";
import { decompressTexture, PortableShaderMaterial, VertexBuffer } from "@aura3d/rendering";
import { buildAabbBvh, refitBvh, type AabbBvh } from "./bvh.js";

import { LIGHT_VEC4, MATERIAL_VEC4, INSTANCE_VEC4, TRI_VEC4, NODE_VEC4 } from "./layout.js";
export { PT_TEXTURE_WIDTH, LIGHT_VEC4, MATERIAL_VEC4, INSTANCE_VEC4, TRI_VEC4, NODE_VEC4 } from "./layout.js";

/** Material texture slots in atlas order. */
export const PT_TEXTURE_SLOTS = ["baseColor", "metallicRoughness", "normal", "emissive"] as const;
export type PathTraceTextureSlot = (typeof PT_TEXTURE_SLOTS)[number];

export interface PathTraceEnvironment {
  /** 0 = none, 1 = equirect texture, 2 = cube texture. */
  readonly mode: 0 | 1 | 2;
  readonly texture?: TextureBinding;
  readonly intensity: number;
  readonly rotation: number;
  /** 0 = sampled as is (hardware sRGB decode or linear), 1 = RGBE. */
  readonly rgbe: boolean;
  /** Constant ambient radiance used when no map, hemisphere or gradient is present. */
  readonly ambient: readonly [number, number, number];
  readonly hemisphere?: { readonly sky: readonly [number, number, number]; readonly ground: readonly [number, number, number]; readonly up: readonly [number, number, number] };
  readonly gradient?: { readonly sky: readonly [number, number, number]; readonly horizon: readonly [number, number, number]; readonly ground: readonly [number, number, number] };
}

export interface PathTraceAtlas {
  readonly size: number;
  readonly layers: number;
  readonly data: Uint8Array;
}

export interface PathTraceSceneBuffers {
  readonly tlas: Float32Array;
  readonly instances: Float32Array;
  readonly blasNodes: Float32Array;
  readonly blasTris: Float32Array;
  readonly blasAttrs: Float32Array;
  readonly materials: Float32Array;
  readonly lights: Float32Array;
  readonly lightCount: number;
  readonly instanceCount: number;
  readonly triangleCount: number;
  readonly atlas: PathTraceAtlas;
  readonly environment: PathTraceEnvironment;
  /** Bumped per buffer group when its content changes; backends re-upload only what moved. */
  readonly revisions: {
    readonly geometry: number;
    readonly instances: number;
    readonly materials: number;
    readonly lights: number;
    readonly atlas: number;
    readonly environment: number;
  };
  /** vec4 ranges of `blasNodes` / `blasTris` / `blasAttrs` rewritten by a refit since the previous geometry upload. */
  readonly refitRanges: readonly { readonly nodes: readonly [number, number]; readonly tris: readonly [number, number] }[];
}

export interface PathTraceSceneOptions {
  /** Atlas tile edge in texels (each texture is resampled to this square). */
  readonly atlasTileSize: number;
  /** Upper bound on atlas layers (device limit). */
  readonly maxAtlasLayers: number;
  /** Triangle budget across all distinct meshes; meshes past it are skipped with a diagnostic. */
  readonly maxTriangles: number;
  /**
   * Reads the bytes of a GPU-only (borrowed) vertex stream back to the CPU: synchronously (`getBufferSubData`) or
   * asynchronously (WebGPU staging-buffer `mapAsync`). Absent: such meshes are reported as unreadable.
   */
  readonly readStream?: (buffer: VertexBuffer) => Uint8Array | Promise<Uint8Array>;
  /** Frames between re-reads of a GPU-only stream (its content may change without a CPU revision). Default 30. */
  readonly streamRefreshFrames?: number;
}

interface MeshRecord {
  readonly key: object;
  readonly triangleCount: number;
  bvh: AabbBvh;
  tris: Float32Array;
  attrs: Float32Array;
  boxes: Float32Array;
  /** Object-space root bounds. */
  bounds: Float32Array;
  sourceRevision: string;
  deformHash: number;
  /** Offsets assigned by the last pack. */
  nodeOffset: number;
  triOffset: number;
  lastUsedFrame: number;
  /** What the last `meshFor` did to this record this frame. */
  change: "none" | "rebuilt" | "refit";
}

interface MaterialRecord {
  readonly data: Float32Array;
  readonly textures: readonly (Texture | null)[];
  readonly alphaTested: boolean;
  readonly hash: number;
}

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function hashFloat(h: number, value: number): number {
  f32[0] = value;
  return Math.imul(h ^ u32[0]!, 0x01000193) >>> 0;
}
function hashArray(h: number, values: ArrayLike<number> | undefined): number {
  if (!values) return Math.imul(h ^ 0x9e3779b9, 0x01000193) >>> 0;
  h = hashFloat(h, values.length);
  for (let i = 0; i < values.length; i += 1) h = hashFloat(h, values[i]!);
  return h;
}

let nextObjectId = 1;
const objectIds = new WeakMap<object, number>();
function idOf(value: object | undefined | null): number {
  if (!value) return 0;
  let id = objectIds.get(value);
  if (id === undefined) { id = nextObjectId++; objectIds.set(value, id); }
  return id;
}

const IDENTITY: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Column-major 4x4 product `a * b`. */
export function mulMat4(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

/** Column-major 4x4 inverse; returns null when singular. */
export function invertMat4(m: ArrayLike<number>): Float32Array | null {
  const a00 = m[0]!, a01 = m[1]!, a02 = m[2]!, a03 = m[3]!;
  const a10 = m[4]!, a11 = m[5]!, a12 = m[6]!, a13 = m[7]!;
  const a20 = m[8]!, a21 = m[9]!, a22 = m[10]!, a23 = m[11]!;
  const a30 = m[12]!, a31 = m[13]!, a32 = m[14]!, a33 = m[15]!;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-30) return null;
  const inv = 1 / det;
  return Float32Array.from([
    (a11 * b11 - a12 * b10 + a13 * b09) * inv, (a02 * b10 - a01 * b11 - a03 * b09) * inv,
    (a31 * b05 - a32 * b04 + a33 * b03) * inv, (a22 * b04 - a21 * b05 - a23 * b03) * inv,
    (a12 * b08 - a10 * b11 - a13 * b07) * inv, (a00 * b11 - a02 * b08 + a03 * b07) * inv,
    (a32 * b02 - a30 * b05 - a33 * b01) * inv, (a20 * b05 - a22 * b02 + a23 * b01) * inv,
    (a10 * b10 - a11 * b08 + a13 * b06) * inv, (a01 * b08 - a00 * b10 - a03 * b06) * inv,
    (a30 * b04 - a31 * b02 + a33 * b00) * inv, (a21 * b02 - a20 * b04 - a23 * b00) * inv,
    (a11 * b07 - a10 * b09 - a12 * b06) * inv, (a00 * b09 - a01 * b07 + a02 * b06) * inv,
    (a31 * b01 - a30 * b03 - a32 * b00) * inv, (a20 * b03 - a21 * b01 + a22 * b00) * inv
  ]);
}

type ParamSource = { getParameter?(name: string): unknown; readonly renderState?: { readonly blend?: boolean; readonly blendMode?: unknown } };

function baseMaterialOf(material: unknown): ParamSource | undefined {
  if (!material || typeof material !== "object") return undefined;
  const wrapped = (material as { baseMaterial?: unknown }).baseMaterial;
  return (wrapped && typeof wrapped === "object" ? wrapped : material) as ParamSource;
}

function param(material: ParamSource | undefined, name: string): unknown {
  try { return material?.getParameter?.(name); } catch { return undefined; }
}
function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function vec(value: unknown, n: number, fallback: readonly number[]): number[] {
  if (value && typeof value === "object" && typeof (value as ArrayLike<number>).length === "number" && (value as ArrayLike<number>).length >= n) {
    const out: number[] = [];
    for (let i = 0; i < n; i += 1) out.push(num((value as ArrayLike<number>)[i], fallback[i] ?? 0));
    return out;
  }
  return [...fallback];
}
function bindingOf(value: unknown): TextureBinding | undefined {
  if (!value || typeof value !== "object") return undefined;
  const binding = value as TextureBinding;
  return binding.texture && typeof binding.texture === "object" && !binding.texture.disposed ? binding : undefined;
}

const WRAP_CODE: Readonly<Record<string, number>> = { "clamp-to-edge": 0, repeat: 1, "mirror-repeat": 2 };

/**
 * Reads one render material into the 13-vec4 record:
 *  0 baseColor RGBA
 *  1 emissive RGB (strength applied), roughness
 *  2 metallic, transmission, ior, alphaCutoff (-1 = opaque)
 *  3 atlas layers per slot (base, metal-rough, normal, emissive; -1 = none)
 *  4 unlit, alphaBlend, normalScale, 0
 *  5..12 per slot: (offset.xy, scale.xy), (rotation, wrapS, wrapT, sRGB)
 */
export function readPathTraceMaterial(material: unknown): { readonly values: Float32Array; readonly textures: (Texture | null)[]; readonly alphaTested: boolean; readonly approximated: boolean } {
  const m = baseMaterialOf(material);
  const values = new Float32Array(MATERIAL_VEC4 * 4);
  const hasRoughness = param(m, "u_roughness") !== undefined || param(m, "u_metallic") !== undefined;
  // A custom shader material (`material.custom`, raw GLSL/WGSL): its appearance is whatever its own fragment shader
  // computes, which no path tracer can evaluate from parameters. Primary rays that hit it show the raster pass's own
  // shading of it (coverage 0 there, so the display pass keeps the raster pixel); secondary rays use its declared
  // colour / emissive uniforms and colour texture (`customSurfaceOf`).
  const custom = Boolean(m) && (m instanceof PortableShaderMaterial || (param(m, "u_baseColor") === undefined && param(m, "u_color") === undefined));
  const customSurface = custom ? customSurfaceOf(m!) : undefined;
  const base = customSurface?.base ?? vec(param(m, "u_baseColor") ?? param(m, "u_color"), 4, m ? [1, 1, 1, 1] : [0.8, 0.8, 0.8, 1]);
  const approximated = custom && customSurface!.declared === false;
  const unlit = Boolean(m) && !hasRoughness && !custom;
  const emissive = customSurface?.emissive ?? vec(param(m, "u_emissiveColor"), 3, [0, 0, 0]);
  const emissiveStrength = num(param(m, "u_emissiveStrength"), 1);
  const roughness = Math.min(1, Math.max(0.02, num(param(m, "u_roughness"), approximated ? 0.8 : 0.5)));
  const metallic = Math.min(1, Math.max(0, num(param(m, "u_metallic"), 0)));
  const transmission = Math.min(1, Math.max(0, num(param(m, "u_transmissionFactor"), 0)));
  const ior = Math.max(1, num(param(m, "u_ior"), 1.5));
  const cutoffParam = num(param(m, "u_alphaCutoff"), 0);
  const blend = Boolean(m?.renderState?.blend) || (m?.renderState?.blendMode !== undefined && m.renderState.blendMode !== "opaque" && m.renderState.blendMode !== "none");
  values.set(base, 0);
  values.set([emissive[0]! * emissiveStrength, emissive[1]! * emissiveStrength, emissive[2]! * emissiveStrength, roughness], 4);
  values.set([metallic, transmission, ior, cutoffParam > 0 ? cutoffParam : -1], 8);
  const textures: (Texture | null)[] = [];
  const slotParams: Readonly<Record<PathTraceTextureSlot, string>> = {
    baseColor: "u_baseColorTexture",
    metallicRoughness: "u_metallicRoughnessTexture",
    normal: "u_normalTexture",
    emissive: "u_emissiveTexture"
  };
  PT_TEXTURE_SLOTS.forEach((slot, index) => {
    const name = slotParams[slot];
    const binding = bindingOf(param(m, name)) ?? (slot === "baseColor" ? customSurface?.texture : undefined);
    const enabledFlag = param(m, `${name}Enabled`);
    const enabled = binding !== undefined && (enabledFlag === undefined || num(enabledFlag, 1) > 0.5);
    const texture = enabled ? binding!.texture! : null;
    textures.push(texture && texture.dimension === "2d" ? texture : null);
    const offset = vec(param(m, `${name}Offset`) ?? binding?.offset, 2, [0, 0]);
    const scale = vec(param(m, `${name}Scale`) ?? binding?.scale, 2, [1, 1]);
    const rotation = num(param(m, `${name}Rotation`) ?? binding?.rotation, 0);
    const wrapS = WRAP_CODE[binding?.sampler?.addressU ?? "repeat"] ?? 1;
    const wrapT = WRAP_CODE[binding?.sampler?.addressV ?? "repeat"] ?? 1;
    const srgb = texture?.colorSpace === "srgb" ? 1 : 0;
    values.set([offset[0]!, offset[1]!, scale[0]!, scale[1]!, rotation, wrapS, wrapT, srgb], (5 + index * 2) * 4);
  });
  const normalScale = vec(param(m, "u_normalScale"), 1, [1])[0]!;
  const alphaBlend = blend && (base[3]! < 0.999 || textures[0] !== null);
  values.set([unlit ? 1 : 0, alphaBlend ? 1 : 0, normalScale, custom ? 1 : 0], 16);
  // Layer indices are filled in by the packer once the atlas is assigned; mark slots present with 0 here.
  values.set(textures.map((t) => (t ? 0 : -1)), 12);
  return { values, textures, alphaTested: cutoffParam > 0 || alphaBlend, approximated };
}

/**
 * Secondary-ray surface of a custom shader material from its declared uniforms: the first vec3/vec4 whose name reads
 * as a surface colour (base, albedo, diffuse, color, tint), the first whose name reads as emission (emissive, glow),
 * and the first 2D texture whose name reads as a colour map (map, tex, albedo, diffuse, base, color).
 */
export function customSurfaceOf(material: ParamSource): { base: number[]; emissive: number[]; texture?: TextureBinding; declared: boolean } {
  let params: ReadonlyMap<string, unknown> = new Map();
  try { params = (material as { getParameters?(): ReadonlyMap<string, unknown> }).getParameters?.() ?? new Map(); } catch { /* none */ }
  let base: number[] | undefined;
  let emissive: number[] | undefined;
  let texture: TextureBinding | undefined;
  for (const [name, value] of params) {
    const lower = name.toLowerCase();
    const binding = bindingOf(value);
    if (binding) {
      if (!texture && binding.texture?.dimension === "2d" && /(map|tex|albedo|diffuse|base|color|colour)/.test(lower)) texture = binding;
      continue;
    }
    if (!value || typeof value !== "object" || typeof (value as ArrayLike<number>).length !== "number") continue;
    const length = (value as ArrayLike<number>).length;
    if (length !== 3 && length !== 4) continue;
    if (!emissive && /(emissi|glow)/.test(lower)) { emissive = vec(value, 3, [0, 0, 0]); continue; }
    if (!base && /(base|albedo|diffuse|color|colour|tint)/.test(lower)) base = length === 4 ? vec(value, 4, [1, 1, 1, 1]) : [...vec(value, 3, [1, 1, 1]), 1];
  }
  return { base: base ?? [0.8, 0.8, 0.8, 1], emissive: emissive ?? [0, 0, 0], ...(texture ? { texture } : {}), declared: Boolean(base || emissive || texture) };
}

/**
 * Light record (6 vec4):
 *  0 position, kind (0 directional, 1 point, 2 spot, 3 rect)
 *  1 direction (light travel / rect emitter normal), range (<= 0 infinite)
 *  2 colour * intensity, decay
 *  3 cos(outer), cos(inner), width, height
 *  4 right axis, twoSided
 *  5 up axis, castsShadow
 */
export function packPathTraceLight(light: CollectedLight, out: Float32Array, offset: number): void {
  const kind = light.kind === "directional" ? 0 : light.kind === "point" ? 1 : light.kind === "spot" ? 2 : 3;
  const outer = Math.max(1e-4, light.spotAngle);
  const inner = outer * Math.max(1 - (light.penumbra ?? 0), 0.001);
  const intensity = Math.max(0, light.intensity) * (light.photometricDimmer ?? 1);
  out.set([
    light.position[0], light.position[1], light.position[2], kind,
    light.direction[0], light.direction[1], light.direction[2], light.range,
    light.color[0] * intensity, light.color[1] * intensity, light.color[2] * intensity, light.decay ?? 2,
    Math.cos(outer), Math.cos(inner), light.width ?? 1, light.height ?? 1,
    light.right?.[0] ?? 1, light.right?.[1] ?? 0, light.right?.[2] ?? 0, light.twoSided ? 1 : 0,
    light.up?.[0] ?? 0, light.up?.[1] ?? 1, light.up?.[2] ?? 0, light.castsShadow ? 1 : 0
  ], offset);
}

/** Reads the frame's environment lighting into the path tracer's environment description. */
export function readPathTraceEnvironment(environment: EnvironmentLightingOptions | false | undefined): PathTraceEnvironment {
  if (!environment) return { mode: 0, intensity: 0, rotation: 0, rgbe: false, ambient: [0, 0, 0] };
  const cube = bindingOf(environment.environmentCubeMapTexture);
  const equirect = bindingOf(environment.environmentMapTexture);
  const texture = cube ?? equirect;
  const mode: 0 | 1 | 2 = cube ? 2 : equirect ? 1 : 0;
  const ambientScale = Math.max(0, environment.intensity);
  const hemisphere = environment.hemisphere
    ? { sky: [...environment.hemisphere.sky] as [number, number, number], ground: [...environment.hemisphere.ground] as [number, number, number], up: [...((environment.hemisphere as { direction?: readonly number[] }).direction ?? [0, 1, 0])] as [number, number, number] }
    : undefined;
  const procedural = environment.proceduralMap;
  const gradient = procedural && !texture
    ? {
        sky: procedural.skyColor.map((c) => c * procedural.intensity) as [number, number, number],
        horizon: procedural.horizonColor.map((c) => c * procedural.intensity) as [number, number, number],
        ground: procedural.groundColor.map((c) => c * procedural.intensity) as [number, number, number]
      }
    : undefined;
  return {
    mode,
    ...(texture ? { texture } : {}),
    intensity: texture ? Math.max(0, environment.environmentMapIntensity ?? environment.intensity) : 0,
    rotation: environment.environmentMapRotation ?? 0,
    rgbe: environment.environmentMapEncoding === "rgbe",
    // Beside a probe the colour is the authored ambient light, which adds to the map; otherwise it is the map's own stand-in.
    ambient: !environment.environmentProbe && (texture || hemisphere || gradient)
      ? [0, 0, 0]
      : [environment.color[0] * ambientScale, environment.color[1] * ambientScale, environment.color[2] * ambientScale],
    ...(hemisphere ? { hemisphere } : {}),
    ...(gradient ? { gradient } : {})
  };
}

function itemIsTraceable(item: RenderItem): boolean {
  const geometry = item.geometry;
  if (!geometry || geometry.disposed || geometry.topology !== "triangles") return false;
  if (item.depthOutput || item.sceneGuide || item.conditionalLine) return false;
  const material = baseMaterialOf(item.material) as { colorWrite?: readonly boolean[]; renderState?: { colorWrite?: readonly boolean[] } } | undefined;
  const mask = material?.renderState?.colorWrite;
  if (mask && mask.every((channel) => !channel)) return false;
  return true;
}

/** Reads object-space triangles of one item (morph and skin applied) into a mesh record. */
interface AttributeReader { readonly count: number; readonly itemSize: number; get(index: number, component: number): number }

/**
 * Reads one named attribute: from the geometry's CPU bytes, or, for a GPU-only (borrowed) stream, from the CPU copy
 * read back from the device (`streamCopies`, keyed by buffer slot).
 */
function attributeReader(geometry: RenderItem["geometry"], name: string, streamCopies: ReadonlyMap<number, VertexBuffer>): AttributeReader | null {
  const format = geometry.vertexBuffer.format;
  const semantic = name as Parameters<typeof format.hasAttribute>[0];
  if (!format.hasAttribute(semantic)) return null;
  const attribute = format.getAttribute(semantic);
  const copy = streamCopies.get(attribute.bufferSlot);
  if (copy) {
    const cache = new Map<number, readonly number[]>();
    return {
      count: copy.vertexCount,
      itemSize: attribute.components,
      get(index, component) {
        let values = cache.get(index);
        if (!values) { values = copy.getDecodedAttribute(index, semantic); cache.set(index, values); }
        return values[component] ?? 0;
      }
    };
  }
  try {
    const attr = geometry.getAttribute(name);
    return attr ? { count: attr.count, itemSize: attr.itemSize, get: (i, c) => attr.getComponent(i, c) } : null;
  } catch {
    return null;
  }
}

function readMeshTriangles(item: RenderItem, streamCopies: ReadonlyMap<number, VertexBuffer> = new Map()): { positions: Float32Array; normals: Float32Array | null; uvs: Float32Array | null; colors: Float32Array | null; indices: Uint32Array } | null {
  const geometry = item.geometry;
  const positionAttr = attributeReader(geometry, "position", streamCopies);
  if (!positionAttr) return null;
  const vertexCount = positionAttr.count;
  const positions = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i += 1) {
    positions[i * 3] = positionAttr.get(i, 0);
    positions[i * 3 + 1] = positionAttr.get(i, 1);
    positions[i * 3 + 2] = positionAttr.get(i, 2);
  }
  const read = (name: string, components: number): Float32Array | null => {
    const attr = attributeReader(geometry, name, streamCopies);
    if (!attr) return null;
    const out = new Float32Array(vertexCount * components);
    const n = Math.min(components, attr.itemSize);
    for (let i = 0; i < vertexCount; i += 1) {
      for (let c = 0; c < components; c += 1) out[i * components + c] = c < n ? attr.get(i, c) : (c === 3 ? 1 : 0);
    }
    return out;
  };
  let normals = read("normal", 3);
  const uvs = read("uv", 2);
  const colors = geometry.useVertexColors ? read("color", 4) : null;
  // Morph targets: weighted position and normal deltas.
  const morphs = item.morphTargets;
  const weights = item.morphWeights;
  if (morphs && weights) {
    for (let t = 0; t < morphs.length; t += 1) {
      const w = weights[t] ?? 0;
      if (w === 0) continue;
      const delta = morphs[t]!;
      delta.positions?.forEach((d, v) => {
        if (v >= vertexCount) return;
        positions[v * 3] += d[0] * w; positions[v * 3 + 1] += d[1] * w; positions[v * 3 + 2] += d[2] * w;
      });
      if (normals) delta.normals?.forEach((d, v) => {
        if (v >= vertexCount) return;
        normals![v * 3] += d[0] * w; normals![v * 3 + 1] += d[1] * w; normals![v * 3 + 2] += d[2] * w;
      });
    }
  }
  // Linear-blend skinning with the frame's joint palette.
  const skin = item.skinning;
  if (skin && skin.matrices.length >= skin.jointCount * 16) {
    const joints = read("joints", 4);
    const skinWeights = read("weights", 4);
    if (joints && skinWeights) {
      const palette = skin.matrices;
      const p = new Float32Array(positions.length);
      const n = normals ? new Float32Array(normals.length) : null;
      for (let v = 0; v < vertexCount; v += 1) {
        let sum = 0;
        const x = positions[v * 3]!, y = positions[v * 3 + 1]!, z = positions[v * 3 + 2]!;
        const nx = normals?.[v * 3] ?? 0, ny = normals?.[v * 3 + 1] ?? 0, nz = normals?.[v * 3 + 2] ?? 0;
        for (let k = 0; k < 4; k += 1) {
          const w = skinWeights[v * 4 + k]!;
          if (w <= 0) continue;
          const j = Math.min(skin.jointCount - 1, Math.max(0, Math.round(joints[v * 4 + k]!))) * 16;
          sum += w;
          p[v * 3] += w * (palette[j]! * x + palette[j + 4]! * y + palette[j + 8]! * z + palette[j + 12]!);
          p[v * 3 + 1] += w * (palette[j + 1]! * x + palette[j + 5]! * y + palette[j + 9]! * z + palette[j + 13]!);
          p[v * 3 + 2] += w * (palette[j + 2]! * x + palette[j + 6]! * y + palette[j + 10]! * z + palette[j + 14]!);
          if (n) {
            n[v * 3] += w * (palette[j]! * nx + palette[j + 4]! * ny + palette[j + 8]! * nz);
            n[v * 3 + 1] += w * (palette[j + 1]! * nx + palette[j + 5]! * ny + palette[j + 9]! * nz);
            n[v * 3 + 2] += w * (palette[j + 2]! * nx + palette[j + 6]! * ny + palette[j + 10]! * nz);
          }
        }
        if (sum <= 1e-4) {
          p[v * 3] = x; p[v * 3 + 1] = y; p[v * 3 + 2] = z;
          if (n) { n[v * 3] = nx; n[v * 3 + 1] = ny; n[v * 3 + 2] = nz; }
        }
      }
      positions.set(p);
      if (n) normals = n;
    }
  }
  const range = item.drawRange ?? geometry.drawRange;
  let indices: Uint32Array;
  const index = geometry.indexBuffer;
  if (index) {
    const start = range ? Math.max(0, range.start) : 0;
    const end = range ? Math.min(index.count, range.start + range.count) : index.count;
    indices = Uint32Array.from(index.data.subarray(start, end - ((end - start) % 3)));
  } else {
    const start = range ? Math.max(0, range.start) : 0;
    const end = range ? Math.min(vertexCount, range.start + range.count) : vertexCount;
    const count = end - start - ((end - start) % 3);
    indices = new Uint32Array(count);
    for (let i = 0; i < count; i += 1) indices[i] = start + i;
  }
  return { positions, normals, uvs, colors, indices };
}

function buildMeshArrays(source: NonNullable<ReturnType<typeof readMeshTriangles>>): { tris: Float32Array; attrs: Float32Array; boxes: Float32Array; triangleCount: number } {
  const { positions, normals, uvs, colors, indices } = source;
  const triangleCount = Math.floor(indices.length / 3);
  const tris = new Float32Array(triangleCount * TRI_VEC4 * 4);
  const attrs = new Float32Array(triangleCount * TRI_VEC4 * 4);
  const boxes = new Float32Array(triangleCount * 6);
  for (let t = 0; t < triangleCount; t += 1) {
    const i0 = indices[t * 3]!, i1 = indices[t * 3 + 1]!, i2 = indices[t * 3 + 2]!;
    const ax = positions[i0 * 3]!, ay = positions[i0 * 3 + 1]!, az = positions[i0 * 3 + 2]!;
    const bx = positions[i1 * 3]!, by = positions[i1 * 3 + 1]!, bz = positions[i1 * 3 + 2]!;
    const cx = positions[i2 * 3]!, cy = positions[i2 * 3 + 1]!, cz = positions[i2 * 3 + 2]!;
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const colorOf = (c: number): number => colors ? (colors[i0 * 4 + c]! + colors[i1 * 4 + c]! + colors[i2 * 4 + c]!) / 3 : 1;
    const o = t * 16;
    tris.set([ax, ay, az, colorOf(0), e1x, e1y, e1z, colorOf(1), e2x, e2y, e2z, colorOf(2), nx, ny, nz, normals ? 1 : 0], o);
    const n = (i: number, c: number): number => normals ? normals[i * 3 + c]! : c === 0 ? nx : c === 1 ? ny : nz;
    const uv = (i: number, c: number): number => uvs ? uvs[i * 2 + c]! : 0;
    attrs.set([
      n(i0, 0), n(i0, 1), n(i0, 2), uv(i0, 0),
      n(i1, 0), n(i1, 1), n(i1, 2), uv(i1, 0),
      n(i2, 0), n(i2, 1), n(i2, 2), uv(i2, 0),
      uv(i0, 1), uv(i1, 1), uv(i2, 1), colors ? colorOf(3) : 1
    ], o);
    boxes.set([
      Math.min(ax, bx, cx), Math.min(ay, by, cy), Math.min(az, bz, cz),
      Math.max(ax, bx, cx), Math.max(ay, by, cy), Math.max(az, bz, cz)
    ], t * 6);
  }
  return { tris, attrs, boxes, triangleCount };
}

function geometryRevision(item: RenderItem, streamGeneration = ""): string {
  const g = item.geometry;
  let vertexRevision = 0;
  try { vertexRevision = g.vertexBuffer.revision; } catch { vertexRevision = -1; }
  const range = item.drawRange ?? g.drawRange;
  return `${vertexRevision}:${g.indexBuffer?.revision ?? -1}:${range ? `${range.start},${range.count}` : "all"}${streamGeneration}`;
}

function deformHashOf(item: RenderItem): number {
  let h = 0x811c9dc5;
  if (item.skinning) h = hashArray(h, item.skinning.matrices);
  if (item.morphWeights) h = hashArray(h, item.morphWeights);
  return h;
}

/** CPU pixels of a texture as RGBA8 at `size x size`, or null when they must be read back from the GPU first. */
function cpuTexturePixels(texture: Texture, size: number): Uint8Array | null {
  const resample = (src: ArrayLike<number>, w: number, h: number, scale: number, flip: boolean): Uint8Array => {
    const out = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      const sy = Math.min(h - 1, Math.floor(((y + 0.5) / size) * h));
      const row = flip ? h - 1 - sy : sy;
      for (let x = 0; x < size; x += 1) {
        const sx = Math.min(w - 1, Math.floor(((x + 0.5) / size) * w));
        const s = (row * w + sx) * 4;
        const d = (y * size + x) * 4;
        for (let c = 0; c < 4; c += 1) out[d + c] = Math.max(0, Math.min(255, Math.round(src[s + c]! * scale)));
      }
    }
    return out;
  };
  const level = (() => { try { return texture.getMipLevel?.(0); } catch { return undefined; } })();
  const data = level?.data ?? texture.data;
  const w = level?.width ?? texture.width;
  const h = level?.height ?? texture.height;
  if (data && (texture.format === "rgba8" || texture.format === "rgba8-srgb" as string) && data.length >= w * h * 4) {
    return resample(data, w, h, 1, false);
  }
  if (data instanceof Float32Array && texture.format === "rgba32f" && data.length >= w * h * 4) return resample(data, w, h, 255, false);
  const fallback = texture.fallbackTextureLevels?.[0];
  if (fallback && (fallback.data instanceof Uint8Array || fallback.data instanceof Uint8ClampedArray)) {
    return resample(fallback.data, fallback.width, fallback.height, 1, false);
  }
  const source = texture.source as (CanvasImageSource & { width?: number; height?: number }) | null;
  if (source && typeof OffscreenCanvas !== "undefined") {
    try {
      const canvas = new OffscreenCanvas(size, size);
      const ctx = canvas.getContext("2d", { willReadFrequently: true } as CanvasRenderingContext2DSettings) as OffscreenCanvasRenderingContext2D | null;
      if (!ctx) return null;
      ctx.drawImage(source, 0, 0, size, size);
      const pixels = ctx.getImageData(0, 0, size, size).data;
      // Uploaded rows follow `flipY`: unflipped images keep their top row at t = 0, as the raster samples them.
      return resample(pixels, size, size, 1, texture.flipY === true);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Incremental scene builder. `update` is called once per frame; it hashes the frame inputs and rebuilds only the
 * parts that changed (meshes are cached across frames and refitted in place when they deform).
 */
export class PathTraceSceneBuilder {
  private readonly meshes = new Map<object, MeshRecord>();
  private readonly materials = new Map<unknown, MaterialRecord>();
  private readonly atlasPixels = new Map<Texture, Uint8Array>();
  private readonly atlasPending = new Set<Texture>();
  private readonly atlasFailed = new Set<Texture>();
  private sceneHash = -1;
  private lightHash = -1;
  private envHash = -1;
  private frame = 0;
  private current: PathTraceSceneBuffers | null = null;
  private revisions = { geometry: 0, instances: 0, materials: 0, lights: 0, atlas: 0, environment: 0 };
  private atlasLayout = "";
  private atlasDirty = false;
  private readonly warnings = new Set<string>();
  /** Set when an asynchronous texture readback finished; the next update rebuilds. */
  private asyncChange = false;
  /** CPU copies of GPU-only vertex streams, refreshed every `streamRefreshFrames`. */
  private readonly streamCopies = new Map<VertexBuffer, { copy: VertexBuffer; generation: number; hash: number; frame: number }>();
  private readonly streamPending = new Set<VertexBuffer>();
  private readonly streamFailed = new Set<VertexBuffer>();

  /** GPU-only vertex streams whose first readback has not landed yet. */
  get pendingGeometry(): number {
    let n = 0;
    for (const buffer of this.streamPending) if (!this.streamCopies.has(buffer)) n += 1;
    return n;
  }

  /**
   * Borrowed streams of `item`'s geometry: schedules (re)reads and returns the slot -> CPU copy map, or "pending"
   * until every stream has a first copy, or null when one cannot be read at all.
   */
  private streamsFor(item: RenderItem): { copies: Map<number, VertexBuffer>; generation: string } | "pending" | null {
    const copies = new Map<number, VertexBuffer>();
    let generation = "";
    let pending = false;
    const geometry = item.geometry;
    let format;
    try { format = geometry.vertexBuffer.format; } catch { return null; }
    for (const stream of format.streams) {
      let buffer: VertexBuffer;
      try { buffer = geometry.getVertexBuffer(stream.slot); } catch { continue; }
      if (buffer.ownership !== "borrowed") continue;
      if (this.streamFailed.has(buffer) || !this.options.readStream) return null;
      const entry = this.streamCopies.get(buffer);
      const due = !entry || this.frame - entry.frame >= (this.options.streamRefreshFrames ?? 30);
      if (due && !this.streamPending.has(buffer)) this.readStream(buffer, stream.slot);
      const current = this.streamCopies.get(buffer);
      if (!current) { pending = true; continue; }
      copies.set(stream.slot, current.copy);
      generation += `|s${stream.slot}g${current.generation}`;
    }
    return pending ? "pending" : { copies, generation };
  }

  private readStream(buffer: VertexBuffer, slot: number): void {
    const land = (bytes: Uint8Array): void => {
      const hash = hashArray(0x811c9dc5, new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4)));
      const previous = this.streamCopies.get(buffer);
      if (previous && previous.hash === hash) { previous.frame = this.frame; return; }
      const copy = new VertexBuffer(buffer.format, buffer.vertexCount, slot);
      copy.writeBytes(0, bytes.subarray(0, Math.min(bytes.byteLength, copy.byteLength)));
      this.streamCopies.set(buffer, { copy, generation: (previous?.generation ?? 0) + 1, hash, frame: this.frame });
      previous?.copy.dispose();
      this.asyncChange = true;
    };
    const fail = (error: unknown): void => {
      this.streamFailed.add(buffer);
      this.warnings.add(`PATH_TRACE_GEOMETRY_READBACK_FAILED: a GPU-only vertex stream could not be read back (${error instanceof Error ? error.message : String(error)}); that mesh is drawn by the raster pass only.`);
    };
    let result: Uint8Array | Promise<Uint8Array>;
    try { result = this.options.readStream!(buffer); } catch (error) { fail(error); return; }
    if (result instanceof Uint8Array) { land(result); return; }
    this.streamPending.add(buffer);
    result.then(land, fail).finally(() => this.streamPending.delete(buffer));
  }

  constructor(private readonly device: RenderDevice | null, private readonly options: PathTraceSceneOptions) {}

  diagnostics(): readonly string[] {
    return [...this.warnings];
  }

  get pendingTextures(): number {
    return this.atlasPending.size;
  }

  /** Returns the packed scene, and whether any traced content changed since the previous call. */
  update(items: readonly RenderItem[], lights: readonly CollectedLight[], environment: EnvironmentLightingOptions | false | undefined): { readonly scene: PathTraceSceneBuffers; readonly changed: boolean } {
    this.frame += 1;
    const traced = items.filter(itemIsTraceable);
    let hash = 0x811c9dc5;
    for (const item of traced) {
      const streams = this.streamsFor(item);
      if (streams && streams !== "pending") hash = hashArray(hash, Array.from(streams.generation, (c) => c.charCodeAt(0)));
      else if (streams === "pending") hash = hashFloat(hash, 0x7e57);
      hash = hashFloat(hash, idOf(item.geometry));
      hash = hashArray(hash, Array.from(geometryRevision(item), (c) => c.charCodeAt(0)));
      hash = hashFloat(hash, idOf(baseMaterialOf(item.material) as object | undefined));
      hash = hashArray(hash, item.modelMatrix ?? IDENTITY);
      if (item.geometryMatrix) hash = hashArray(hash, item.geometryMatrix);
      if (item.instanceTransforms) hash = hashArray(hash, item.instanceTransforms);
      if (item.instanceColors) hash = hashArray(hash, item.instanceColors);
      hash = hashFloat(hash, deformHashOf(item));
      hash = hashFloat(hash, this.materialRecord(item.material).hash);
    }
    let lightHash = 0x811c9dc5;
    const lightData = new Float32Array(Math.max(1, lights.length) * LIGHT_VEC4 * 4);
    lights.forEach((light, i) => packPathTraceLight(light, lightData, i * LIGHT_VEC4 * 4));
    lightHash = hashArray(lightHash, lightData);
    const env = readPathTraceEnvironment(environment);
    let envHash = hashFloat(0x811c9dc5, idOf(env.texture?.texture ?? null));
    envHash = hashArray(envHash, [env.mode, env.intensity, env.rotation, env.rgbe ? 1 : 0, ...env.ambient, ...(env.hemisphere ? [...env.hemisphere.sky, ...env.hemisphere.ground, ...env.hemisphere.up] : []), ...(env.gradient ? [...env.gradient.sky, ...env.gradient.horizon, ...env.gradient.ground] : [])]);

    const sceneChanged = hash !== this.sceneHash || this.asyncChange || this.current === null;
    const lightsChanged = lightHash !== this.lightHash || this.current === null;
    const envChanged = envHash !== this.envHash || this.current === null;
    if (!sceneChanged && !lightsChanged && !envChanged) return { scene: this.current!, changed: false };
    this.asyncChange = false;
    if (lightsChanged) this.revisions.lights += 1;
    if (envChanged) this.revisions.environment += 1;
    const scene = sceneChanged
      ? this.rebuild(traced, lightData, lights.length, env)
      : { ...this.current!, lights: lightData, lightCount: lights.length, environment: env, revisions: { ...this.revisions }, refitRanges: [] };
    this.sceneHash = hash;
    this.lightHash = lightHash;
    this.envHash = envHash;
    this.current = scene;
    return { scene, changed: true };
  }

  private materialRecord(material: unknown): MaterialRecord {
    const read = readPathTraceMaterial(material);
    const hash = hashArray(hashArray(0x811c9dc5, read.values), read.textures.map((t) => idOf(t)));
    const key = baseMaterialOf(material) ?? null;
    const cached = this.materials.get(key);
    if (cached && cached.hash === hash) return cached;
    if (read.approximated) this.warnings.add("PATH_TRACE_CUSTOM_MATERIAL_UNDECLARED: a custom shader material declares no colour uniform or colour texture; camera rays show its own raster shading, and reflections / bounced light of it use neutral grey.");
    const record: MaterialRecord = { data: read.values, textures: read.textures, alphaTested: read.alphaTested, hash };
    this.materials.set(key, record);
    return record;
  }

  private meshFor(item: RenderItem, budget: { remaining: number }): MeshRecord | null {
    const deforming = Boolean(item.skinning || (item.morphTargets && item.morphWeights?.some((w) => w !== 0)));
    // A deforming mesh is per drawn item (its pose is per item); a static one is shared by every item with the
    // same geometry and range.
    const range = item.drawRange ?? item.geometry.drawRange;
    const key: object = deforming
      ? ((item.temporalObjectKey as object | undefined) ?? item)
      : rangeKey(item.geometry, range);
    const streams = this.streamsFor(item);
    if (streams === "pending") {
      this.warnings.add("PATH_TRACE_GEOMETRY_READBACK_PENDING: a mesh whose vertex data lives only on the GPU is being read back; it is traced once the readback lands.");
      return null;
    }
    const revision = geometryRevision(item, streams?.generation ?? "");
    const deform = deformHashOf(item);
    const cached = this.meshes.get(key);
    if (cached && cached.sourceRevision === revision && cached.deformHash === deform) {
      if (cached.lastUsedFrame !== this.frame) cached.change = "none";
      cached.lastUsedFrame = this.frame;
      return cached;
    }
    const source = streams === null ? null : readMeshTriangles(item, streams.copies);
    if (!source || source.indices.length < 3) {
      if (!source) this.warnings.add("PATH_TRACE_GEOMETRY_UNREADABLE: a mesh has no readable positions (no position attribute, or a GPU-only stream on a device without buffer readback); it is drawn by the raster pass only.");
      return null;
    }
    const arrays = buildMeshArrays(source);
    if (cached && cached.sourceRevision === revision && cached.triangleCount === arrays.triangleCount) {
      // Same topology, new pose: refit the existing tree and rewrite its triangles in leaf order.
      refitBvh(cached.bvh, arrays.boxes);
      cached.tris = reorder(arrays.tris, cached.bvh.order);
      cached.attrs = reorder(arrays.attrs, cached.bvh.order);
      cached.boxes = arrays.boxes;
      cached.bounds = rootBounds(cached.bvh);
      cached.deformHash = deform;
      cached.lastUsedFrame = this.frame;
      cached.change = "refit";
      return cached;
    }
    if (arrays.triangleCount > budget.remaining) {
      this.warnings.add(`PATH_TRACE_TRIANGLE_BUDGET: the scene exceeds the ${this.options.maxTriangles}-triangle path tracing budget; raise renderer.pathTrace({ maxTriangles }) to trace every mesh.`);
      return null;
    }
    const bvh = buildAabbBvh(arrays.boxes, arrays.triangleCount, 4);
    const record: MeshRecord = {
      key,
      triangleCount: arrays.triangleCount,
      bvh,
      tris: reorder(arrays.tris, bvh.order),
      attrs: reorder(arrays.attrs, bvh.order),
      boxes: arrays.boxes,
      bounds: rootBounds(bvh),
      sourceRevision: revision,
      deformHash: deform,
      nodeOffset: 0,
      triOffset: 0,
      lastUsedFrame: this.frame,
      change: "rebuilt"
    };
    this.meshes.set(key, record);
    return record;
  }

  private rebuild(items: readonly RenderItem[], lightData: Float32Array, lightCount: number, env: PathTraceEnvironment): PathTraceSceneBuffers {
    const budget = { remaining: this.options.maxTriangles };
    type Instance = { mesh: MeshRecord; world: Float32Array; material: number; tint: readonly number[]; alpha: boolean };
    const instances: Instance[] = [];
    const materialIndex = new Map<MaterialRecord, number>();
    const materialList: MaterialRecord[] = [];
    const usedMeshes: MeshRecord[] = [];
    for (const item of items) {
      const mesh = this.meshFor(item, budget);
      if (!mesh) continue;
      if (mesh.lastUsedFrame === this.frame && !usedMeshes.includes(mesh)) {
        usedMeshes.push(mesh);
        budget.remaining -= mesh.triangleCount;
      }
      const record = this.materialRecord(item.material);
      let m = materialIndex.get(record);
      if (m === undefined) { m = materialList.length; materialList.push(record); materialIndex.set(record, m); }
      const model = item.modelMatrix ?? IDENTITY;
      const inner = item.geometryMatrix ?? IDENTITY;
      const transforms = item.instanceTransforms;
      const colors = item.instanceColors;
      const copies = transforms ? Math.floor(transforms.length / 16) : 1;
      for (let i = 0; i < copies; i += 1) {
        const instanceMatrix = transforms ? Array.prototype.slice.call(transforms, i * 16, i * 16 + 16) as number[] : IDENTITY;
        const world = mulMat4(mulMat4(model, instanceMatrix), inner);
        const tint = colors && colors.length >= (i + 1) * 4
          ? [colors[i * 4]!, colors[i * 4 + 1]!, colors[i * 4 + 2]!, colors[i * 4 + 3]!]
          : colors && colors.length >= (i + 1) * 3 && colors.length === copies * 3
            ? [colors[i * 3]!, colors[i * 3 + 1]!, colors[i * 3 + 2]!, 1]
            : [1, 1, 1, 1];
        instances.push({ mesh, world, material: m, tint, alpha: record.alphaTested });
      }
    }
    // Drop meshes not drawn for a while so memory follows the scene.
    for (const [key, mesh] of this.meshes) if (this.frame - mesh.lastUsedFrame > 120) this.meshes.delete(key);

    // Bottom level: concatenate trees and triangles; child and triangle indices become absolute.
    let nodeTotal = 0;
    let triTotal = 0;
    for (const mesh of usedMeshes) {
      mesh.nodeOffset = nodeTotal;
      mesh.triOffset = triTotal;
      nodeTotal += mesh.bvh.nodeCount;
      triTotal += mesh.triangleCount;
    }
    const blasNodes = new Float32Array(Math.max(1, nodeTotal) * NODE_VEC4 * 4);
    const blasTris = new Float32Array(Math.max(1, triTotal) * TRI_VEC4 * 4);
    const blasAttrs = new Float32Array(Math.max(1, triTotal) * TRI_VEC4 * 4);
    const refitRanges: { nodes: [number, number]; tris: [number, number] }[] = [];
    for (const mesh of usedMeshes) {
      const src = mesh.bvh.nodes;
      for (let n = 0; n < mesh.bvh.nodeCount; n += 1) {
        const o = (mesh.nodeOffset + n) * 8;
        blasNodes.set(src.subarray(n * 8, n * 8 + 8), o);
        const count = src[n * 8 + 7]!;
        blasNodes[o + 3] = count > 0 ? src[n * 8 + 3]! + mesh.triOffset : src[n * 8 + 3]! + mesh.nodeOffset;
      }
      blasTris.set(mesh.tris, mesh.triOffset * 16);
      blasAttrs.set(mesh.attrs, mesh.triOffset * 16);
      if (mesh.change === "refit") {
        refitRanges.push({ nodes: [mesh.nodeOffset * NODE_VEC4, (mesh.nodeOffset + mesh.bvh.nodeCount) * NODE_VEC4], tris: [mesh.triOffset * TRI_VEC4, (mesh.triOffset + mesh.triangleCount) * TRI_VEC4] });
      }
    }
    const layout = usedMeshes.map((m) => `${idOf(m.key)}:${m.triangleCount}:${m.bvh.nodeCount}`).join("|");
    const layoutChanged = layout !== this.meshLayout;
    const anyRebuilt = usedMeshes.some((m) => m.change === "rebuilt");
    const geometryChanged = layoutChanged || anyRebuilt || refitRanges.length > 0;
    // Only a pure refit of an unchanged layout can be uploaded as ranges; anything else re-uploads the buffers.
    const refitOnly = !layoutChanged && !anyRebuilt && refitRanges.length > 0;
    if (geometryChanged) this.revisions.geometry += 1;
    this.meshLayout = layout;
    for (const mesh of usedMeshes) mesh.change = "none";

    // Atlas: one layer per distinct texture.
    const textures: Texture[] = [];
    for (const record of materialList) for (const t of record.textures) if (t && !textures.includes(t)) textures.push(t);
    const layers = Math.min(textures.length, this.options.maxAtlasLayers);
    if (textures.length > layers) this.warnings.add(`PATH_TRACE_ATLAS_LAYERS: ${textures.length} material textures exceed the device's ${layers} texture array layers; the rest are traced with their material factors.`);
    const size = this.options.atlasTileSize;
    const layoutKey = `${size}:${textures.slice(0, layers).map((t) => `${idOf(t)}@${t.revision}`).join(",")}`;
    for (const texture of textures.slice(0, layers)) this.ensureTexturePixels(texture, size);
    if (layoutKey !== this.atlasLayout || this.atlasDirty) {
      this.atlasLayout = layoutKey;
      this.atlasDirty = false;
      this.revisions.atlas += 1;
    }
    const atlasData = new Uint8Array(Math.max(1, layers) * size * size * 4);
    textures.slice(0, layers).forEach((texture, layer) => {
      const pixels = this.atlasPixels.get(texture);
      if (pixels) atlasData.set(pixels, layer * size * size * 4);
    });

    // Materials with resolved layers (a slot whose pixels are pending or failed reads its factor only).
    const materials = new Float32Array(Math.max(1, materialList.length) * MATERIAL_VEC4 * 4);
    materialList.forEach((record, i) => {
      const values = Float32Array.from(record.data);
      record.textures.forEach((texture, slot) => {
        const layer = texture ? textures.indexOf(texture) : -1;
        values[12 + slot] = layer >= 0 && layer < layers && this.atlasPixels.has(texture!) ? layer : -1;
      });
      materials.set(values, i * MATERIAL_VEC4 * 4);
    });
    this.revisions.materials += 1;

    // Top level over instance world boxes; instances are written in leaf order.
    const boxes = new Float32Array(Math.max(1, instances.length) * 6);
    instances.forEach((inst, i) => worldBox(inst.mesh.bounds, inst.world, boxes, i * 6));
    const tlasBvh = buildAabbBvh(boxes, instances.length, 2);
    const tlas = new Float32Array(Math.max(1, tlasBvh.nodeCount) * NODE_VEC4 * 4);
    tlas.set(tlasBvh.nodes);
    const instanceData = new Float32Array(Math.max(1, instances.length) * INSTANCE_VEC4 * 4);
    let degenerate = 0;
    for (let slot = 0; slot < instances.length; slot += 1) {
      const inst = instances[tlasBvh.order[slot]!]!;
      const w2o = invertMat4(inst.world);
      const o = slot * INSTANCE_VEC4 * 4;
      if (!w2o) { degenerate += 1; continue; }
      const m = inst.world;
      instanceData.set([
        w2o[0]!, w2o[4]!, w2o[8]!, w2o[12]!,
        w2o[1]!, w2o[5]!, w2o[9]!, w2o[13]!,
        w2o[2]!, w2o[6]!, w2o[10]!, w2o[14]!,
        m[0]!, m[4]!, m[8]!, m[12]!,
        m[1]!, m[5]!, m[9]!, m[13]!,
        m[2]!, m[6]!, m[10]!, m[14]!,
        inst.mesh.nodeOffset, inst.material, inst.alpha ? 1 : 0, 0,
        inst.tint[0]!, inst.tint[1]!, inst.tint[2]!, inst.tint[3]!
      ], o);
    }
    if (degenerate > 0) this.warnings.add("PATH_TRACE_DEGENERATE_INSTANCE: an instance with a zero-scale transform is skipped.");
    this.revisions.instances += 1;
    return {
      tlas,
      instances: instanceData,
      blasNodes,
      blasTris,
      blasAttrs,
      materials,
      lights: lightData,
      lightCount,
      instanceCount: instances.length,
      triangleCount: triTotal,
      atlas: { size, layers: Math.max(1, layers), data: atlasData },
      environment: env,
      revisions: { ...this.revisions },
      refitRanges: refitOnly ? refitRanges : []
    };
  }

  private meshLayout = "";

  private ensureTexturePixels(texture: Texture, size: number): void {
    if (this.atlasPixels.has(texture) || this.atlasPending.has(texture) || this.atlasFailed.has(texture)) return;
    const pixels = cpuTexturePixels(texture, size);
    if (pixels) { this.atlasPixels.set(texture, pixels); return; }
    if (!this.device) { this.atlasFailed.add(texture); return; }
    this.atlasPending.add(texture);
    decompressTexture(this.device, texture, { maxTextureSize: size, filter: "linear" })
      .then((result) => {
        const data = result.data;
        const bytes = data instanceof Float32Array ? Uint8Array.from(data, (v) => Math.max(0, Math.min(255, Math.round(v * 255)))) : data;
        // Readback rows run bottom-up on both backends' render targets; resample to the tile and keep row 0 at t = 0.
        const out = new Uint8Array(size * size * 4);
        for (let y = 0; y < size; y += 1) {
          const sy = Math.min(result.height - 1, Math.floor(((y + 0.5) / size) * result.height));
          for (let x = 0; x < size; x += 1) {
            const sx = Math.min(result.width - 1, Math.floor(((x + 0.5) / size) * result.width));
            out.set(bytes.subarray((sy * result.width + sx) * 4, (sy * result.width + sx) * 4 + 4), (y * size + x) * 4);
          }
        }
        result.texture.dispose();
        this.atlasPixels.set(texture, out);
        this.atlasDirty = true;
        this.asyncChange = true;
      })
      .catch(() => {
        this.atlasFailed.add(texture);
        this.warnings.add(`PATH_TRACE_TEXTURE_UNREADABLE: texture "${texture.label}" could not be read back; its material slot is traced with the material factor.`);
      })
      .finally(() => this.atlasPending.delete(texture));
  }
}

const rangeKeys = new WeakMap<object, Map<string, object>>();
function rangeKey(geometry: object, range: { readonly start: number; readonly count: number } | undefined): object {
  let map = rangeKeys.get(geometry);
  if (!map) { map = new Map(); rangeKeys.set(geometry, map); }
  const id = range ? `${range.start}:${range.count}` : "all";
  let key = map.get(id);
  if (!key) { key = { geometry, id }; map.set(id, key); }
  return key;
}

function reorder(values: Float32Array, order: Uint32Array): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < order.length; i += 1) out.set(values.subarray(order[i]! * 16, order[i]! * 16 + 16), i * 16);
  return out;
}

function rootBounds(bvh: AabbBvh): Float32Array {
  const n = bvh.nodes;
  return Float32Array.from([n[0]!, n[1]!, n[2]!, n[4]!, n[5]!, n[6]!]);
}

function worldBox(bounds: Float32Array, m: ArrayLike<number>, out: Float32Array, o: number): void {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let c = 0; c < 8; c += 1) {
    const x = c & 1 ? bounds[3]! : bounds[0]!;
    const y = c & 2 ? bounds[4]! : bounds[1]!;
    const z = c & 4 ? bounds[5]! : bounds[2]!;
    const wx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
    const wy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
    const wz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
    minX = Math.min(minX, wx); minY = Math.min(minY, wy); minZ = Math.min(minZ, wz);
    maxX = Math.max(maxX, wx); maxY = Math.max(maxY, wy); maxZ = Math.max(maxZ, wz);
  }
  out[o] = minX; out[o + 1] = minY; out[o + 2] = minZ; out[o + 3] = maxX; out[o + 4] = maxY; out[o + 5] = maxZ;
}

/**
 * CPU mirror of the GLSL/WGSL two-level closest-hit traversal, used by tests to prove the packed buffers are
 * consistent (absolute indices, leaf order, world-to-object rows).
 */
export function tracePackedScene(scene: PathTraceSceneBuffers, origin: readonly [number, number, number], direction: readonly [number, number, number]): { t: number; instance: number; triangle: number; u: number; v: number } | null {
  let best: { t: number; instance: number; triangle: number; u: number; v: number } | null = null;
  const slab = (nodes: Float32Array, i: number, ro: readonly number[], inv: readonly number[], tMax: number): number => {
    const b = i * 8;
    let tmin = -Infinity, tmax = Infinity;
    for (let a = 0; a < 3; a += 1) {
      const t0 = (nodes[b + a]! - ro[a]!) * inv[a]!;
      const t1 = (nodes[b + 4 + a]! - ro[a]!) * inv[a]!;
      tmin = Math.max(tmin, Math.min(t0, t1));
      tmax = Math.min(tmax, Math.max(t0, t1));
    }
    return tmax >= Math.max(1e-6, tmin) && tmin < tMax ? tmin : Infinity;
  };
  const invOf = (d: readonly number[]): number[] => d.map((x) => 1 / (Math.abs(x) < 1e-12 ? 1e-12 : x));
  const stack = [0];
  if (scene.instanceCount === 0) return null;
  while (stack.length) {
    const node = stack.pop()!;
    if (slab(scene.tlas, node, origin, invOf(direction), best?.t ?? Infinity) === Infinity) continue;
    const count = scene.tlas[node * 8 + 7]!;
    const first = scene.tlas[node * 8 + 3]!;
    if (count === 0) { stack.push(first, first + 1); continue; }
    for (let inst = first; inst < first + count; inst += 1) {
      const I = scene.instances.subarray(inst * 32, inst * 32 + 32);
      const ro = [0, 1, 2].map((r) => I[r * 4]! * origin[0] + I[r * 4 + 1]! * origin[1] + I[r * 4 + 2]! * origin[2] + I[r * 4 + 3]!);
      const rd = [0, 1, 2].map((r) => I[r * 4]! * direction[0] + I[r * 4 + 1]! * direction[1] + I[r * 4 + 2]! * direction[2]);
      const inv = invOf(rd);
      const inner = [I[24]!];
      while (inner.length) {
        const n = inner.pop()!;
        if (slab(scene.blasNodes, n, ro, inv, best?.t ?? Infinity) === Infinity) continue;
        const c = scene.blasNodes[n * 8 + 7]!;
        const f = scene.blasNodes[n * 8 + 3]!;
        if (c === 0) { inner.push(f, f + 1); continue; }
        for (let t = f; t < f + c; t += 1) {
          const T = scene.blasTris.subarray(t * 16, t * 16 + 16);
          const e1 = [T[4]!, T[5]!, T[6]!], e2 = [T[8]!, T[9]!, T[10]!];
          const p = [rd[1]! * e2[2]! - rd[2]! * e2[1]!, rd[2]! * e2[0]! - rd[0]! * e2[2]!, rd[0]! * e2[1]! - rd[1]! * e2[0]!];
          const det = e1[0]! * p[0]! + e1[1]! * p[1]! + e1[2]! * p[2]!;
          if (Math.abs(det) < 1e-12) continue;
          const id = 1 / det;
          const s = [ro[0]! - T[0]!, ro[1]! - T[1]!, ro[2]! - T[2]!];
          const u = (s[0]! * p[0]! + s[1]! * p[1]! + s[2]! * p[2]!) * id;
          if (u < 0 || u > 1) continue;
          const q = [s[1]! * e1[2]! - s[2]! * e1[1]!, s[2]! * e1[0]! - s[0]! * e1[2]!, s[0]! * e1[1]! - s[1]! * e1[0]!];
          const v = (rd[0]! * q[0]! + rd[1]! * q[1]! + rd[2]! * q[2]!) * id;
          if (v < 0 || u + v > 1) continue;
          const tt = (e2[0]! * q[0]! + e2[1]! * q[1]! + e2[2]! * q[2]!) * id;
          if (tt > 1e-5 && tt < (best?.t ?? Infinity)) best = { t: tt, instance: inst, triangle: t, u, v };
        }
      }
    }
  }
  return best;
}
