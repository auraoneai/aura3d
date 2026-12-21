/**
 * Flattened, uncapped scene geometry for the scene ray tracers (CPU `SceneRayTracer` and the WebGPU compute
 * tracer `GpuSceneTracer`), shared so both trace exactly the same triangles and materials.
 *
 * - Triangles are a world-space soup: 9 floats of positions and 6 floats of the material's texture coordinates per
 *   triangle, plus a per-triangle material index. Every triangle and every instance of every opaque triangle draw is
 *   kept; nothing is truncated.
 * - Materials are packed 16 floats each, the exact layout the WGSL kernels read (`SCENE_TRACE_MATERIAL_FLOATS`):
 *   `albedo.rgb, tile layer | emission.rgb, alpha cutoff | uv offset.xy, uv scale.xy | uv rotation, tile x, tile y,
 *   wrap` (flipped images are stored unflipped in their tile). A material with an albedo texture has `tile layer >= 0`.
 * - Base-colour textures are resampled into one tile each of a shared texture array (`SceneTraceAlbedoAtlas`):
 *   `layers` of `layerSize²` RGBA8 texels holding sRGB-encoded colour (linear textures are encoded on packing), so
 *   the GPU samples an `rgba8unorm` 2D array and the CPU decodes the same bytes with the same sRGB curve. A layer
 *   holds `(layerSize / tileSize)²` tiles; the tile size halves until every texture fits the device's array-layer
 *   limit, so any number of textures is admitted. Sampling is manual bilinear inside the tile with the material's
 *   wrap mode (repeat, clamp or mirror), identical on both backends.
 * - Texture texels are read from CPU data: a texture's RGBA8 / float mip 0, its decoded RGBA8 fallback (compressed
 *   KTX2 textures carry one), or, in a browser, its image source drawn through an `OffscreenCanvas`. A texture with
 *   none of these (GPU-only compressed uploads, render-target textures) still gets its tile: it is listed in
 *   `pendingTextures` and the renderer device fills the tile from the GPU (WebGPU: a render-pass blit straight into
 *   the texture array, then a readback; WebGL2: an FBO draw read back asynchronously). The texels then land in this
 *   module's cache (`registerSceneTraceTexels`) and the next build carries them on the CPU too. Only a texture the
 *   device cannot sample at all (`markSceneTraceTextureUnsampleable`) is listed in `unreadableTextures` and traced
 *   with the material's constant base colour.
 */
import type { RenderItem } from "../contracts/renderItem";
import type { Texture } from "../Texture";

export type TraceVec3 = readonly [number, number, number];

/** Floats per packed material. */
export const SCENE_TRACE_MATERIAL_FLOATS = 16;
/** Side of one texture-array layer in texels. */
export const SCENE_TRACE_LAYER_SIZE = 256;

/** Albedo texture of a traced mesh: the renderer texture plus its UV transform and sampler wrap. */
export interface SceneTraceTexture {
  readonly texture: Texture;
  readonly offset?: readonly [number, number];
  readonly scale?: readonly [number, number];
  readonly rotation?: number;
  /** 0 repeat (default), 1 clamp, 2 mirror. */
  readonly wrap?: 0 | 1 | 2;
}

/** One opaque world-space triangle list with a single material. */
export interface SceneTraceMesh {
  /** World-space xyz triples. */
  readonly positions: ArrayLike<number>;
  /** Triangle indices; omit for a non-indexed list. */
  readonly indices?: ArrayLike<number>;
  /** Linear diffuse albedo in [0, 1] (multiplies the texture). */
  readonly albedo: TraceVec3;
  /** Linear emitted radiance. Default black. */
  readonly emission?: TraceVec3;
  /** Per-vertex texture coordinates of the albedo texture's UV set (2 per vertex). */
  readonly uvs?: ArrayLike<number>;
  readonly albedoTexture?: SceneTraceTexture;
  /** Alpha-tested materials: texels below this alpha do not occlude rays. 0 = opaque. */
  readonly alphaCutoff?: number;
}

/** Resampled base-colour tiles for every traced texture. */
export interface SceneTraceAlbedoAtlas {
  readonly layerSize: number;
  readonly tileSize: number;
  readonly layers: number;
  /** `layers · layerSize² · 4` sRGB-encoded RGBA8 bytes. */
  readonly data: Uint8Array;
}

export interface SceneTraceGeometry {
  readonly triangleCount: number;
  /** 9 floats per triangle. */
  readonly positions: Float32Array;
  /** 6 floats per triangle (the material texture's UV set). */
  readonly uvs: Float32Array;
  readonly materialIds: Uint32Array;
  /** `SCENE_TRACE_MATERIAL_FLOATS` per material. */
  readonly materials: Float32Array;
  readonly materialCount: number;
  readonly atlas: SceneTraceAlbedoAtlas;
  readonly bounds: { readonly min: TraceVec3; readonly max: TraceVec3 } | null;
  /** Labels of textures the device cannot sample at all (traced with the constant base colour). */
  readonly unreadableTextures: readonly string[];
  /** Textures whose tile (white until filled) must be filled from the GPU copy: tile rectangle in the atlas. */
  readonly pendingTextures: readonly SceneTracePendingTexture[];
  /** Changes whenever triangle count, order or materials change (a refit is valid while it stays equal). */
  readonly topologyKey: string;
}

/** A texture without CPU texels and the atlas tile the device fills for it. */
export interface SceneTracePendingTexture {
  readonly texture: Texture;
  readonly layer: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

export interface SceneTraceGeometryOptions {
  /** Most texture-array layers the consumer can bind (WebGPU `maxTextureArrayLayers`, default 256). */
  readonly maxLayers?: number;
}

// ---------------------------------------------------------------------------------------------------------------
// sRGB

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
/** The sRGB EOTF the kernels use (`srgbToLinear` in WGSL), tabulated for bytes. */
export function srgbByteToLinear(byte: number): number { return SRGB_TO_LINEAR[byte]!; }
function linearToSrgbByte(value: number): number {
  const c = Math.min(1, Math.max(0, value));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

// ---------------------------------------------------------------------------------------------------------------
// Texture texel access

interface TexelImage {
  readonly width: number; readonly height: number; readonly rgba: Uint8Array;
  /** Texels read back from a GPU texture: already in sampled orientation (no flipY flip on resampling). */
  readonly sampled?: boolean;
}

const imageCache = new WeakMap<Texture, { readonly revision: number; readonly image: TexelImage | null }>();

function halfToFloat(h: number): number {
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}

/** sRGB-encoded RGBA8 texels of a texture's mip 0, or null when no CPU copy exists. */
const unsampleable = new WeakMap<Texture, number>();

/**
 * Record texels of a texture read from the GPU (`size`² sRGB-encoded RGBA8, rows top to bottom as the texture is
 * sampled) for the texture's current revision; later builds use them like CPU pixels.
 */
export function registerSceneTraceTexels(texture: Texture, size: number, rgba: Uint8Array): void {
  if (rgba.length < size * size * 4) throw new RangeError("scene trace texels need size² RGBA8 values");
  // Texels read from the device are already oriented as sampled: the tile copies rows without the flipY flip.
  imageCache.set(texture, { revision: texture.revision, image: { width: size, height: size, rgba: rgba.slice(0, size * size * 4), sampled: true } });
}

/** Record that the device cannot sample `texture` (this revision): it is traced with the constant base colour. */
export function markSceneTraceTextureUnsampleable(texture: Texture): void { unsampleable.set(texture, texture.revision); }

function readTexelImage(texture: Texture): TexelImage | null {
  const cached = imageCache.get(texture);
  if (cached && cached.revision === texture.revision) return cached.image;
  let image: TexelImage | null = null;
  try { image = decodeTexture(texture); } catch { image = null; }
  imageCache.set(texture, { revision: texture.revision, image });
  return image;
}

function decodeTexture(texture: Texture): TexelImage | null {
  if (texture.dimension !== "2d" || texture.disposed) return null;
  const srgb = texture.colorSpace === "srgb";
  const encode = (linearOrSrgb: Uint8Array): Uint8Array => {
    if (srgb) return linearOrSrgb;
    const out = new Uint8Array(linearOrSrgb.length);
    for (let i = 0; i < out.length; i += 4) {
      out[i] = linearToSrgbByte(linearOrSrgb[i]! / 255); out[i + 1] = linearToSrgbByte(linearOrSrgb[i + 1]! / 255);
      out[i + 2] = linearToSrgbByte(linearOrSrgb[i + 2]! / 255); out[i + 3] = linearOrSrgb[i + 3]!;
    }
    return out;
  };
  const level = texture.getMipLevel(0);
  if (level && level.width > 0 && level.height > 0) {
    const count = level.width * level.height;
    const data = level.data;
    if (texture.format === "rgba8" && (data instanceof Uint8Array || data instanceof Uint8ClampedArray) && data.length >= count * 4) {
      return { width: level.width, height: level.height, rgba: encode(Uint8Array.from(data.subarray(0, count * 4))) };
    }
    if ((texture.format === "rgba32f" && data instanceof Float32Array) || (texture.format === "rgba16f" && data instanceof Uint16Array)) {
      const out = new Uint8Array(count * 4);
      for (let i = 0; i < count * 4; i += 1) {
        const raw = data instanceof Float32Array ? data[i]! : halfToFloat(data[i]!);
        const v = Number.isFinite(raw) ? raw : 0;
        // Float textures hold linear values (colour in [0, 1]).
        out[i] = (i & 3) === 3 ? Math.round(Math.min(1, Math.max(0, v)) * 255) : linearToSrgbByte(v);
      }
      return { width: level.width, height: level.height, rgba: out };
    }
  }
  const fallback = texture.fallbackTextureLevels[0];
  if (fallback && (fallback.data instanceof Uint8Array || fallback.data instanceof Uint8ClampedArray)
      && fallback.data.length >= fallback.width * fallback.height * 4) {
    return { width: fallback.width, height: fallback.height, rgba: encode(Uint8Array.from(fallback.data.subarray(0, fallback.width * fallback.height * 4))) };
  }
  const source = texture.source as (CanvasImageSource & { readonly width?: number; readonly height?: number }) | null;
  const Offscreen = (globalThis as { OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas }).OffscreenCanvas;
  if (source && Offscreen) {
    const width = texture.width, height = texture.height;
    if (width > 0 && height > 0) {
      const canvas = new Offscreen(width, height);
      const context = canvas.getContext("2d", { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null;
      if (context) {
        context.drawImage(source, 0, 0, width, height);
        const pixels = context.getImageData(0, 0, width, height).data;
        // Canvas pixels are sRGB-encoded display values; a linear-colour-space texture stores them as data.
        const bytes = Uint8Array.from(pixels);
        return { width, height, rgba: srgb ? bytes : encode(bytes) };
      }
    }
  }
  return null;
}

/** Box-filtered resample of an image into a `size²` tile (`flipY` images are stored bottom row first). */
function resampleTile(image: TexelImage, size: number, flipY: boolean, out: Uint8Array, outStride: number, ox: number, oy: number): void {
  const sx = image.width / size, sy = image.height / size;
  for (let y = 0; y < size; y += 1) {
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      // Average in linear light, then re-encode.
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < Math.min(y1, image.height); yy += 1) {
        const row = flipY ? image.height - 1 - yy : yy;
        for (let xx = x0; xx < Math.min(x1, image.width); xx += 1) {
          const o = (row * image.width + xx) * 4;
          r += SRGB_TO_LINEAR[image.rgba[o]!]!; g += SRGB_TO_LINEAR[image.rgba[o + 1]!]!; b += SRGB_TO_LINEAR[image.rgba[o + 2]!]!;
          a += image.rgba[o + 3]!; n += 1;
        }
      }
      const d = ((oy + y) * outStride + ox + x) * 4;
      out[d] = linearToSrgbByte(r / n); out[d + 1] = linearToSrgbByte(g / n); out[d + 2] = linearToSrgbByte(b / n);
      out[d + 3] = Math.round(a / n);
    }
  }
}

/** Tile size for `count` textures within `maxLayers` layers. */
export function sceneTraceTileSize(count: number, maxLayers: number, layerSize = SCENE_TRACE_LAYER_SIZE): number {
  let tile = layerSize;
  while (tile > 1 && Math.ceil(count / ((layerSize / tile) ** 2)) > maxLayers) tile /= 2;
  return tile;
}

// ---------------------------------------------------------------------------------------------------------------
// Flattening

function readVec(value: unknown, fallback: TraceVec3): TraceVec3 {
  if ((Array.isArray(value) || ArrayBuffer.isView(value)) && (value as ArrayLike<number>).length >= 3) {
    const v = value as ArrayLike<number>;
    if ([v[0], v[1], v[2]].every((n) => typeof n === "number" && Number.isFinite(n))) return [v[0]!, v[1]!, v[2]!];
  }
  return fallback;
}

function multiply(a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
    let sum = 0;
    for (let k = 0; k < 4; k += 1) sum += a[k * 4 + r]! * b[c * 4 + k]!;
    out[c * 4 + r] = sum;
  }
  return out;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

interface ItemParameters { getParameter?: (name: string) => unknown }

function wrapCode(binding: unknown): 0 | 1 | 2 {
  const mode = (binding as { readonly sampler?: { readonly addressU?: string } } | undefined)?.sampler?.addressU;
  return mode === "clamp" || mode === "clamp-to-edge" ? 1 : mode === "mirror" || mode === "mirror-repeat" || mode === "mirrored-repeat" ? 2 : 0;
}

/**
 * Flatten opaque triangle render items into tracer meshes: world positions through `modelMatrix · geometryMatrix`
 * and every instance transform (all instances, no cap), albedo from `u_baseColor` (times the instance colour) and
 * the base-colour texture `u_baseColorTexture` with its UV transform, UV set and sampler wrap, emission from
 * `u_emissiveColor · u_emissiveStrength`, and the alpha cutoff of alpha-tested materials. Lines, points, additive
 * items and items without normals are skipped.
 */
export function traceMeshesFromRenderItems(items: readonly RenderItem[]): SceneTraceMesh[] {
  const meshes: SceneTraceMesh[] = [];
  for (const item of items) {
    const geometry = item.geometry;
    if (!geometry || geometry.topology !== "triangles") continue;
    const format = geometry.vertexBuffer.format;
    if (!format.hasAttribute("position") || !format.hasAttribute("normal")) continue;
    const material = item.material && "baseMaterial" in item.material ? (item.material as { baseMaterial: RenderItem["material"] }).baseMaterial : item.material;
    const parameter = (name: string): unknown => (material as ItemParameters | undefined)?.getParameter?.(name);
    const blend = (material as { blendMode?: string } | undefined)?.blendMode;
    if (blend === "additive") continue;
    const base = readVec(parameter("u_baseColor"), [0.8, 0.8, 0.8]);
    const emissiveColor = readVec(parameter("u_emissiveColor"), [0, 0, 0]);
    const strengthValue = parameter("u_emissiveStrength");
    const strength = typeof strengthValue === "number" ? strengthValue : 1;
    const cutoffValue = parameter("u_alphaCutoff");
    const alphaCutoff = typeof cutoffValue === "number" && cutoffValue > 0 ? cutoffValue : 0;
    const binding = parameter("u_baseColorTexture") as { readonly texture?: Texture | null; readonly offset?: readonly [number, number]; readonly scale?: readonly [number, number]; readonly rotation?: number } | undefined;
    const enabled = parameter("u_baseColorTextureEnabled");
    const texture = binding?.texture && enabled !== 0 && !binding.texture.label?.startsWith("default-") ? binding.texture : null;
    const texCoord = parameter("u_baseColorTextureTexCoord") === 1 ? "uv1" : "uv";
    const uvSemantic = texture && format.hasAttribute(texCoord) ? texCoord : null;
    const offset = readVec([...(numbersOf(parameter("u_baseColorTextureOffset")) ?? binding?.offset ?? [0, 0]), 0], [0, 0, 0]);
    const scale = readVec([...(numbersOf(parameter("u_baseColorTextureScale")) ?? binding?.scale ?? [1, 1]), 0], [1, 1, 0]);
    const rotationValue = parameter("u_baseColorTextureRotation");
    const rotation = typeof rotationValue === "number" ? rotationValue : (binding?.rotation ?? 0);
    const vertexCount = geometry.vertexBuffer.vertexCount;
    const local = readAttribute(geometry.vertexBuffer, "position", 3);
    const uvs = uvSemantic ? new Float32Array(readAttribute(geometry.vertexBuffer, uvSemantic, 2)) : undefined;
    const indices = geometry.indexBuffer?.data;
    const model = item.modelMatrix && item.modelMatrix.length >= 16 ? item.modelMatrix : IDENTITY;
    const shaped = item.geometryMatrix && item.geometryMatrix.length >= 16 ? multiply(model, item.geometryMatrix) : model;
    const instanceCount = item.instanceTransforms && item.instanceTransforms.length >= 16
      ? Math.min(Math.floor(item.instanceTransforms.length / 16), item.instanceCount ?? Infinity) : 0;
    const colors = item.instanceColors;
    const emission: TraceVec3 = [emissiveColor[0] * strength, emissiveColor[1] * strength, emissiveColor[2] * strength];
    const albedoTexture: SceneTraceTexture | undefined = texture && uvs
      ? { texture, offset: [offset[0], offset[1]], scale: [scale[0], scale[1]], rotation, wrap: wrapCode(binding) } : undefined;
    const emit = (m: ArrayLike<number>, tint: TraceVec3) => {
      const world = new Float32Array(vertexCount * 3);
      for (let v = 0; v < vertexCount; v += 1) {
        const x = local[v * 3]!, y = local[v * 3 + 1]!, z = local[v * 3 + 2]!;
        world[v * 3] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
        world[v * 3 + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
        world[v * 3 + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
      }
      meshes.push({
        positions: world,
        ...(indices ? { indices } : {}),
        albedo: [base[0] * tint[0], base[1] * tint[1], base[2] * tint[2]],
        emission,
        ...(albedoTexture && uvs ? { uvs, albedoTexture } : {}),
        ...(alphaCutoff > 0 ? { alphaCutoff } : {})
      });
    };
    if (instanceCount > 0) {
      const instance = new Float64Array(16);
      for (let i = 0; i < instanceCount; i += 1) {
        for (let k = 0; k < 16; k += 1) instance[k] = item.instanceTransforms![i * 16 + k]!;
        const tint: TraceVec3 = colors && colors.length >= (i + 1) * 4 ? [colors[i * 4]!, colors[i * 4 + 1]!, colors[i * 4 + 2]!] : [1, 1, 1];
        emit(multiply(shaped, instance), tint);
      }
    } else emit(shaped, [1, 1, 1]);
  }
  return meshes;
}

type TraceVertexBuffer = RenderItem["geometry"]["vertexBuffer"];

/** `components` decoded floats per vertex; float32 attributes are read straight from the interleaved store. */
function readAttribute(vb: TraceVertexBuffer, semantic: "position" | "uv" | "uv1", components: number): Float64Array {
  const count = vb.vertexCount;
  const out = new Float64Array(count * components);
  const attribute = vb.format.getAttribute(semantic);
  const stream = vb.format.streams.find((candidate) => candidate.slot === vb.bufferSlot);
  if (attribute.type === "float32" && attribute.bufferSlot === vb.bufferSlot && stream && attribute.offset % 4 === 0 && stream.stride % 4 === 0
      && attribute.components >= components) {
    const floats = vb.floats, stride = stream.stride / 4, offset = attribute.offset / 4;
    for (let v = 0; v < count; v += 1) for (let c = 0; c < components; c += 1) out[v * components + c] = floats[v * stride + offset + c]!;
    return out;
  }
  for (let v = 0; v < count; v += 1) {
    const value = vb.getDecodedAttribute(v, semantic);
    for (let c = 0; c < components; c += 1) out[v * components + c] = value[c]!;
  }
  return out;
}

function numbersOf(value: unknown): [number, number] | undefined {
  if ((Array.isArray(value) || ArrayBuffer.isView(value)) && (value as ArrayLike<number>).length >= 2) {
    const v = value as ArrayLike<number>;
    if (Number.isFinite(v[0]) && Number.isFinite(v[1])) return [v[0]!, v[1]!];
  }
  return undefined;
}

/** Build the flattened geometry, material table and albedo atlas of `meshes`. */
export function buildSceneTraceGeometry(meshes: readonly SceneTraceMesh[], options: SceneTraceGeometryOptions = {}): SceneTraceGeometry {
  let triangleCount = 0;
  for (const mesh of meshes) triangleCount += Math.floor((mesh.indices ? mesh.indices.length : mesh.positions.length / 3) / 3);
  const positions = new Float32Array(triangleCount * 9);
  const uvs = new Float32Array(triangleCount * 6);
  const materialIds = new Uint32Array(triangleCount);
  // Textures: one tile per distinct texture; textures without CPU texels get a (white) tile the GPU fills.
  const textureTiles = new Map<Texture, number>();
  const images: (TexelImage | null)[] = [];
  const pendingList: Texture[] = [];
  const flips: boolean[] = [];
  const unreadable = new Set<string>();
  for (const mesh of meshes) {
    const texture = mesh.albedoTexture?.texture;
    if (!texture || textureTiles.has(texture)) continue;
    if (unsampleable.get(texture) === texture.revision || texture.disposed) { unreadable.add(texture.label || "texture"); textureTiles.set(texture, -1); continue; }
    const image = readTexelImage(texture);
    textureTiles.set(texture, images.length);
    images.push(image);
    if (!image) pendingList.push(texture);
    flips.push(texture.flipY === true && image?.sampled !== true);
  }
  const maxLayers = Math.max(1, Math.floor(options.maxLayers ?? 256));
  const layerSize = SCENE_TRACE_LAYER_SIZE;
  const tileSize = sceneTraceTileSize(images.length, maxLayers, layerSize);
  const perRow = layerSize / tileSize;
  const perLayer = perRow * perRow;
  const layers = Math.max(1, Math.ceil(images.length / perLayer));
  const data = new Uint8Array(layers * layerSize * layerSize * 4);
  const pendingTextures: SceneTracePendingTexture[] = [];
  images.forEach((image, index) => {
    const layer = Math.floor(index / perLayer), slot = index % perLayer;
    const layerBytes = layerSize * layerSize * 4;
    const view = data.subarray(layer * layerBytes, (layer + 1) * layerBytes);
    const x = (slot % perRow) * tileSize, y = Math.floor(slot / perRow) * tileSize;
    if (image) { resampleTile(image, tileSize, flips[index]!, view, layerSize, x, y); return; }
    for (let row = 0; row < tileSize; row += 1) view.fill(255, ((y + row) * layerSize + x) * 4, ((y + row) * layerSize + x + tileSize) * 4);
    pendingTextures.push({ texture: pendingList.shift()!, layer, x, y, size: tileSize });
  });
  // Materials: one per mesh (meshes of the same draw share values; the table stays small relative to triangles).
  const materials = new Float32Array(Math.max(1, meshes.length) * SCENE_TRACE_MATERIAL_FLOATS);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let t = 0;
  let key = 2166136261;
  const mix = (value: number) => { key = Math.imul(key ^ (value | 0), 16777619) >>> 0; };
  meshes.forEach((mesh, m) => {
    const o = m * SCENE_TRACE_MATERIAL_FLOATS;
    const tile = mesh.albedoTexture ? textureTiles.get(mesh.albedoTexture.texture) ?? -1 : -1;
    const hasUvs = tile >= 0 && mesh.uvs !== undefined;
    for (let c = 0; c < 3; c += 1) {
      materials[o + c] = Math.min(1, Math.max(0, mesh.albedo[c]!));
      materials[o + 4 + c] = Math.max(0, mesh.emission?.[c] ?? 0);
    }
    materials[o + 3] = hasUvs ? Math.floor(tile / perLayer) : -1;
    materials[o + 7] = Math.max(0, mesh.alphaCutoff ?? 0);
    const tex = mesh.albedoTexture;
    materials[o + 8] = tex?.offset?.[0] ?? 0; materials[o + 9] = tex?.offset?.[1] ?? 0;
    materials[o + 10] = tex?.scale?.[0] ?? 1; materials[o + 11] = tex?.scale?.[1] ?? 1;
    materials[o + 12] = tex?.rotation ?? 0;
    const slot = hasUvs ? tile % perLayer : 0;
    materials[o + 13] = (slot % perRow) * tileSize;
    materials[o + 14] = Math.floor(slot / perRow) * tileSize;
    materials[o + 15] = (tex?.wrap ?? 0);
    const count = mesh.indices ? mesh.indices.length : mesh.positions.length / 3;
    mix(count); mix(tile);
    for (let i = 0; i + 2 < count; i += 3) {
      for (let k = 0; k < 3; k += 1) {
        const v = mesh.indices ? mesh.indices[i + k]! : i + k;
        for (let c = 0; c < 3; c += 1) {
          const value = mesh.positions[v * 3 + c]!;
          positions[t * 9 + k * 3 + c] = value;
          if (value < min[c]!) min[c] = value;
          if (value > max[c]!) max[c] = value;
        }
        if (hasUvs) { uvs[t * 6 + k * 2] = mesh.uvs![v * 2]!; uvs[t * 6 + k * 2 + 1] = mesh.uvs![v * 2 + 1]!; }
      }
      materialIds[t] = m;
      t += 1;
    }
  });
  return {
    triangleCount,
    positions, uvs, materialIds, materials, materialCount: meshes.length,
    atlas: { layerSize, tileSize, layers, data },
    bounds: triangleCount > 0 ? { min: [min[0]!, min[1]!, min[2]!], max: [max[0]!, max[1]!, max[2]!] } : null,
    unreadableTextures: [...unreadable],
    pendingTextures,
    topologyKey: `${triangleCount}:${meshes.length}:${key}:${tileSize}`
  };
}

/** Surface of a traced triangle: albedo (material × texture, linear), emission and texture alpha. */
export interface SceneTraceSurface {
  readonly albedo: [number, number, number];
  readonly emission: [number, number, number];
  readonly alpha: number;
}

function wrapCoord(value: number, size: number, mode: number): number {
  if (mode === 1) return Math.min(size - 1, Math.max(0, value));
  if (mode === 2) {
    const period = size * 2;
    const m = ((value % period) + period) % period;
    return m < size ? m : period - 1 - m;
  }
  return ((value % size) + size) % size;
}

/**
 * Albedo texture fetch shared by the CPU tracer and mirrored by `sceneTraceAlbedo` in WGSL: UV transform
 * (scale, rotation, offset), then a manual bilinear fetch inside the material's tile with its wrap mode; returns
 * linear RGB and alpha.
 */
export function sampleSceneTraceAlbedo(atlas: SceneTraceAlbedoAtlas, materials: Float32Array, material: number, u: number, v: number): [number, number, number, number] {
  const o = material * SCENE_TRACE_MATERIAL_FLOATS;
  const layer = materials[o + 3]!;
  if (layer < 0) return [1, 1, 1, 1];
  const px = u * materials[o + 10]!, py = v * materials[o + 11]!;
  const c = Math.cos(materials[o + 12]!), s = Math.sin(materials[o + 12]!);
  const tu = c * px - s * py + materials[o + 8]!, tv = s * px + c * py + materials[o + 9]!;
  const size = atlas.tileSize;
  const x = tu * size - 0.5, y = tv * size - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const mode = materials[o + 15]!;
  const ox = materials[o + 13]!, oy = materials[o + 14]!;
  const base = layer * atlas.layerSize * atlas.layerSize;
  const out = [0, 0, 0, 0];
  for (let dy = 0; dy < 2; dy += 1) for (let dx = 0; dx < 2; dx += 1) {
    const w = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
    const tx = wrapCoord(x0 + dx, size, mode) + ox, ty = wrapCoord(y0 + dy, size, mode) + oy;
    const i = (base + ty * atlas.layerSize + tx) * 4;
    out[0] += SRGB_TO_LINEAR[atlas.data[i]!]! * w;
    out[1] += SRGB_TO_LINEAR[atlas.data[i + 1]!]! * w;
    out[2] += SRGB_TO_LINEAR[atlas.data[i + 2]!]! * w;
    out[3] += atlas.data[i + 3]! / 255 * w;
  }
  return [out[0]!, out[1]!, out[2]!, out[3]!];
}

/** Interpolated material UV of source triangle `tri` at barycentrics (u, v) (weights `1 - u - v`, u, v). */
export function sceneTraceUv(geometry: Pick<SceneTraceGeometry, "uvs">, tri: number, u: number, v: number): [number, number] {
  const o = tri * 6, w = 1 - u - v, uv = geometry.uvs;
  return [w * uv[o]! + u * uv[o + 2]! + v * uv[o + 4]!, w * uv[o + 1]! + u * uv[o + 3]! + v * uv[o + 5]!];
}

export function sceneTraceSurface(geometry: SceneTraceGeometry, tri: number, u: number, v: number): SceneTraceSurface {
  const m = geometry.materialIds[tri]!;
  const o = m * SCENE_TRACE_MATERIAL_FLOATS;
  const mat = geometry.materials;
  let r = mat[o]!, g = mat[o + 1]!, b = mat[o + 2]!, alpha = 1;
  if (mat[o + 3]! >= 0) {
    const [tu, tv] = sceneTraceUv(geometry, tri, u, v);
    const texel = sampleSceneTraceAlbedo(geometry.atlas, mat, m, tu, tv);
    r *= texel[0]; g *= texel[1]; b *= texel[2]; alpha = texel[3];
  }
  return { albedo: [r, g, b], emission: [mat[o + 4]!, mat[o + 5]!, mat[o + 6]!], alpha };
}
