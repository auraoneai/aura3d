/**
 * Ray-traced sun shadows (`shadows.rayTraced`): alpha cut-outs.
 *
 * An alpha-tested (`u_alphaCutoff > 0`) or alpha-hashed caster (`casterAlphaHash`) gets a material slot: cutoff, mode,
 * base alpha (`u_baseColor.a`), the base-color map's UV transform (`u_baseColorLinear`, scale, rotation, offset, in the
 * forward program's order) and wrap modes, and a cell of the alpha atlas holding the map's alpha channel. The trace
 * shader interpolates the hit's UVs from the BVH leaf, applies the transform, reads the atlas cell with bilinear
 * filtering and the slot's wrap, multiplies the base and per-instance alpha, and ignores the hit when the alpha is
 * below the cutoff (test) or below a hash of the hit position (hash, averaged by the per-pixel rays and the temporal
 * blend).
 *
 * Atlas: rgba8, `RT_ALPHA_ATLAS_WIDTH` wide, square cells of 256 texels (up to 64 maps) or 128 texels (up to
 * `RT_MAX_ALPHA_MAPS`), each map resampled to its cell. Map alpha comes from the texture's retained CPU pixels (data
 * textures; compressed textures' decoded fallback levels) or, for image-backed textures, from a 2D canvas read of the
 * source. Limits, each reported once with `RAY_TRACED_ALPHA_LIMITED`: maps past `RT_MAX_ALPHA_MAPS`, maps with no
 * readable pixels (a compressed texture without decoded fallback outside a browser, a cross-origin image), and
 * environment-mapped base-color UVs (`u_baseColorMapping.x > 0`, view dependent) cast with their base alpha only.
 * Vertex-colour alpha is not traced.
 */

import type { RenderItem } from "../contracts/renderItem";
import { isTextureBinding, type TextureBinding } from "../TextureBinding";
import type { Texture } from "../Texture";
import { casterAlphaCutoff, casterAlphaHash } from "./Prd02DepthShaderLibrary";

export const RT_ALPHA_ATLAS_WIDTH = 2048;
/** Alpha maps the atlas holds at most (128-texel cells). */
export const RT_MAX_ALPHA_MAPS = 256;
/** Texels per material slot in the instance texture. */
export const RT_MATERIAL_TEXELS = 4;

export interface TraceAlphaMaterial {
  /** Cache key: equal keys mean the same slot contents. */
  readonly key: string;
  readonly cutoff: number;
  /** 1 alpha test, 2 alpha hash. */
  readonly mode: 1 | 2;
  readonly baseAlpha: number;
  readonly uvSet: 0 | 1 | null;
  readonly texture: Texture | null;
  readonly offset: readonly [number, number];
  readonly scale: readonly [number, number];
  readonly rotation: number;
  readonly linear: readonly [number, number, number, number];
  /** 0 repeat, 1 clamp, 2 mirror. */
  readonly wrap: readonly [number, number];
  readonly limited?: string;
}

const textureIds = new WeakMap<object, number>();
let nextTextureId = 1;
function textureId(value: object): number {
  let id = textureIds.get(value);
  if (id === undefined) { id = nextTextureId++; textureIds.set(value, id); }
  return id;
}

function vec(value: unknown, length: number, fallback: readonly number[]): number[] {
  if (value && typeof value === "object" && "length" in (value as ArrayLike<number>) && (value as ArrayLike<number>).length === length) {
    const out = Array.from(value as ArrayLike<number>);
    if (out.every(Number.isFinite)) return out;
  }
  return [...fallback];
}

function wrapCode(mode: string | undefined): number { return mode === "clamp-to-edge" ? 1 : mode === "mirror-repeat" ? 2 : 0; }

/** The caster's alpha material, or null for an opaque caster. */
export function traceAlphaMaterial(item: RenderItem): TraceAlphaMaterial | null {
  const material = item.material;
  if (!material) return null;
  const cutoff = casterAlphaCutoff(item);
  const hash = casterAlphaHash(item);
  if (cutoff === null && !hash) return null;
  const get = (name: string): unknown => material.getParameter?.(name);
  const baseAlpha = vec(get("u_baseColor"), 4, [1, 1, 1, 1])[3]!;
  const enabled = get("u_baseColorTextureEnabled");
  const raw = get("u_baseColorTexture");
  const binding: TextureBinding | null = isTextureBinding(raw as never) && (raw as TextureBinding).texture && !(typeof enabled === "number" && enabled <= 0)
    ? raw as TextureBinding : null;
  let limited: string | undefined;
  const mapping = get("u_baseColorMapping");
  let texture = binding?.texture ?? null;
  if (texture && mapping && typeof mapping === "object" && !isTextureBinding(mapping as never) && ((mapping as ArrayLike<number>)[0] ?? 0) > 0.5) {
    limited = "environment-mapped base-color UVs are view dependent";
    texture = null;
  }
  const coord = get("u_baseColorTextureTexCoord");
  const uvSet: 0 | 1 | null = texture ? (typeof coord === "number" && coord > 0.5 ? 1 : 0) : null;
  const offset = vec(get("u_baseColorTextureOffset") ?? binding?.offset, 2, binding?.offset ?? [0, 0]) as [number, number];
  const scale = vec(get("u_baseColorTextureScale") ?? binding?.scale, 2, binding?.scale ?? [1, 1]) as [number, number];
  const rotationValue = get("u_baseColorTextureRotation");
  const rotation = typeof rotationValue === "number" && Number.isFinite(rotationValue) ? rotationValue : binding?.rotation ?? 0;
  const linear = vec(get("u_baseColorLinear"), 4, [0, 0, 0, 0]) as [number, number, number, number];
  const wrap: [number, number] = [wrapCode(binding?.sampler.addressU), wrapCode(binding?.sampler.addressV)];
  const mode: 1 | 2 = hash ? 2 : 1;
  const key = [mode, cutoff ?? 0, baseAlpha, texture ? `${textureId(texture)}@${texture.revision}` : "-", uvSet ?? "-", ...offset, ...scale, rotation, ...linear, ...wrap].join(",");
  return { key, cutoff: cutoff ?? 0, mode, baseAlpha, uvSet, texture, offset, scale, rotation, linear, wrap, ...(limited ? { limited } : {}) };
}

/** RGBA8 pixels plus size of a texture's level 0, or null when none are readable on the CPU. Rows in upload order. */
export function readTextureAlpha(texture: Texture): { readonly width: number; readonly height: number; readonly alpha: Uint8Array } | null {
  const pick = (width: number, height: number, data: ArrayLike<number>, scale: number): { width: number; height: number; alpha: Uint8Array } | null => {
    if (data.length < width * height * 4) return null;
    const alpha = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i += 1) alpha[i] = Math.max(0, Math.min(255, Math.round(data[i * 4 + 3]! * scale)));
    return { width, height, alpha };
  };
  if (texture.dimension !== "2d") return null;
  const level = texture.source ? null : texture.getMipLevel(0);
  if (level && (texture.format === "rgba8")) return pick(level.width, level.height, level.data as ArrayLike<number>, 1);
  if (level && (texture.format === "rgba32f")) return pick(level.width, level.height, level.data as ArrayLike<number>, 255);
  const fallback = texture.fallbackTextureLevels[0];
  if (fallback && fallback.data.length >= fallback.width * fallback.height * 4) return pick(fallback.width, fallback.height, fallback.data as ArrayLike<number>, 1);
  const source = texture.source as (CanvasImageSource & { width?: number; height?: number }) | null;
  if (!source) return null;
  try {
    const width = Math.max(1, Math.floor((source as { naturalWidth?: number }).naturalWidth ?? source.width ?? texture.width));
    const height = Math.max(1, Math.floor((source as { naturalHeight?: number }).naturalHeight ?? source.height ?? texture.height));
    const Offscreen = (globalThis as { OffscreenCanvas?: new (w: number, h: number) => { getContext(kind: "2d"): CanvasRenderingContext2D | null } }).OffscreenCanvas;
    const canvas = Offscreen ? new Offscreen(width, height)
      : (globalThis as { document?: Document }).document?.createElement("canvas");
    if (!canvas) return null;
    if (!Offscreen) { (canvas as HTMLCanvasElement).width = width; (canvas as HTMLCanvasElement).height = height; }
    const context = (canvas as { getContext(kind: "2d"): CanvasRenderingContext2D | null }).getContext("2d");
    if (!context) return null;
    context.drawImage(source, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height).data;
    const out = pick(width, height, image, 1);
    if (!out || !texture.flipY) return out;
    // Uploaded with flipY: GPU row 0 is the image's bottom row.
    const flipped = new Uint8Array(out.alpha.length);
    for (let y = 0; y < height; y += 1) flipped.set(out.alpha.subarray((height - 1 - y) * width, (height - y) * width), y * width);
    return { width, height, alpha: flipped };
  } catch {
    return null;
  }
}

/** Cell edge of the alpha atlas for `maps` maps. */
export function alphaAtlasCell(maps: number): number { return maps <= 64 ? 256 : 128; }

/**
 * Packs alpha maps into the atlas (nearest resample of each map to its cell; cell `i` at column `i % perRow`, row
 * `floor(i / perRow)`). Returns rgba8 data with alpha replicated into every channel.
 */
export function packAlphaAtlas(maps: readonly { readonly width: number; readonly height: number; readonly alpha: Uint8Array }[]): { readonly data: Uint8Array; readonly width: number; readonly height: number; readonly cell: number } {
  if (maps.length === 0) return { data: new Uint8Array([255, 255, 255, 255]), width: 1, height: 1, cell: 0 };
  const cell = alphaAtlasCell(maps.length);
  const perRow = RT_ALPHA_ATLAS_WIDTH / cell;
  const height = cell * Math.ceil(maps.length / perRow);
  const data = new Uint8Array(RT_ALPHA_ATLAS_WIDTH * height * 4);
  maps.forEach((map, index) => {
    const ox = (index % perRow) * cell, oy = Math.floor(index / perRow) * cell;
    for (let y = 0; y < cell; y += 1) {
      const sy = Math.min(map.height - 1, Math.floor((y + 0.5) * map.height / cell));
      for (let x = 0; x < cell; x += 1) {
        const sx = Math.min(map.width - 1, Math.floor((x + 0.5) * map.width / cell));
        const a = map.alpha[sy * map.width + sx]!;
        const d = ((oy + y) * RT_ALPHA_ATLAS_WIDTH + ox + x) * 4;
        data[d] = a; data[d + 1] = a; data[d + 2] = a; data[d + 3] = a;
      }
    }
  });
  return { data, width: RT_ALPHA_ATLAS_WIDTH, height, cell };
}

/** The four material texels of a slot (see `RT_MATERIAL_TEXELS`); `cellIndex` -1 means no map. */
export function packAlphaMaterial(material: TraceAlphaMaterial, cellIndex: number, out: Float32Array, offset: number): void {
  out.set([material.cutoff, material.mode, material.baseAlpha, cellIndex,
    material.offset[0], material.offset[1], material.scale[0], material.scale[1],
    material.rotation, material.wrap[0], material.wrap[1], 0,
    ...material.linear], offset);
}

function wrapCoord(t: number, mode: number): number {
  if (mode === 1) return Math.min(1, Math.max(0, t));
  if (mode === 2) { const m = ((t % 2) + 2) % 2; return m > 1 ? 2 - m : m; }
  return t - Math.floor(t);
}

/** Transformed UV of a hit, in the forward program's order: (uv + L * uv) * scale, rotated, plus offset. */
export function alphaUv(material: Pick<TraceAlphaMaterial, "offset" | "scale" | "rotation" | "linear">, u: number, v: number): [number, number] {
  const l = material.linear;
  const mu = (u + l[0] * u + l[2] * v) * material.scale[0];
  const mv = (v + l[1] * u + l[3] * v) * material.scale[1];
  const c = Math.cos(material.rotation), s = Math.sin(material.rotation);
  return [c * mu - s * mv + material.offset[0], s * mu + c * mv + material.offset[1]];
}

/**
 * CPU mirror of the shader's atlas read: bilinear inside the cell with the slot's wrap per axis. `atlas` is the packed
 * rgba8 data, `cell` its cell edge. Returns alpha in [0, 1].
 */
export function sampleAlphaAtlas(atlas: Uint8Array, cell: number, cellIndex: number, wrap: readonly [number, number], u: number, v: number): number {
  const perRow = RT_ALPHA_ATLAS_WIDTH / cell;
  const ox = (cellIndex % perRow) * cell, oy = Math.floor(cellIndex / perRow) * cell;
  const px = wrapCoord(u, wrap[0]) * cell - 0.5, py = wrapCoord(v, wrap[1]) * cell - 0.5;
  const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
  const texel = (x: number, y: number): number => {
    const cx = wrap[0] === 0 ? ((x % cell) + cell) % cell : Math.min(cell - 1, Math.max(0, x));
    const cy = wrap[1] === 0 ? ((y % cell) + cell) % cell : Math.min(cell - 1, Math.max(0, y));
    return atlas[((oy + cy) * RT_ALPHA_ATLAS_WIDTH + ox + cx) * 4 + 3]! / 255;
  };
  const a = texel(x0, y0), b = texel(x0 + 1, y0), c = texel(x0, y0 + 1), d = texel(x0 + 1, y0 + 1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/** Hash in [0, 1) of a local hit position and frame (shared by the CPU mirror and both shaders). */
export function alphaHashNoise(x: number, y: number, z: number, frame: number): number {
  const f = (value: number): number => value - Math.floor(value);
  const h = f(Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + frame * 0.618) * 43758.5453);
  return h;
}
