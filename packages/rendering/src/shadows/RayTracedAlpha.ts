/**
 * Ray-traced sun shadows (`shadows.rayTraced`): per-hit surface evaluation (alpha cut-outs and primitive shapes).
 *
 * A caster whose coverage is not its whole triangle surface gets a surface slot in the instance texture:
 * - alpha test (`u_alphaCutoff > 0`) or alpha hash (`casterAlphaHash`): base alpha (`u_baseColor.a`), per-instance
 *   colour alpha, per-vertex colour alpha (when the forward program multiplies `a_color`), and up to two maps: the
 *   base-colour map (`u_baseColorTexture`, or `u_pointMap` for points) read in its alpha channel and the billboard mask
 *   (`u_billboardMask`) read in its green channel, each with its own UV transform. The base-colour map also carries
 *   `u_baseColorLinear` and environment UV mapping (`u_baseColorMapping`): reflection / refraction / equirect / cube
 *   lookups use the shadow ray as the view ray (incident = the direction the sunlight travels, normal = the hit's
 *   interpolated world normal), the same convention the shadow-map depth pass uses for a directional light;
 * - shapes: round points (`u_roundPoints`: a disc in point coordinates) and dashed lines (`u_lineDashSize > 0`: the
 *   gap phase of `lineDistance * dashScale + dashOffset`).
 *
 * Maps live in one rgba8 atlas (`RayTracedAlphaAtlas`), square cells; the trace samples a cell bilinearly with the
 * slot's wrap. Every map gets a cell: the cell edge shrinks (256, 128, 64, 32, 16 texels) until all maps fit the
 * device's texture height (`atlasLayout`), and the cells are filled on the GPU by drawing each map, in the channel the
 * forward program reads, into its cell. So maps without CPU pixels (images, video, compressed, render targets) work the
 * same as data textures.
 */

import type { RenderItem } from "../contracts/renderItem";
import { isTextureBinding, type TextureBinding } from "../TextureBinding";
import type { Texture } from "../Texture";
import { casterAlphaCutoff, casterAlphaHash } from "./Prd02DepthShaderLibrary";

export const RT_ALPHA_ATLAS_WIDTH = 2048;
/** Texels per surface slot in the instance texture. */
export const RT_MATERIAL_TEXELS = 8;
/** Cell edges the atlas tries, largest first. */
export const RT_ALPHA_CELL_SIZES = [256, 128, 64, 32, 16] as const;

/** One atlas map: a texture read in one channel. */
export interface TraceAlphaMap {
  readonly texture: Texture;
  /** 3: alpha, 1: green (billboard masks). */
  readonly channel: 1 | 3;
}

interface MapUse {
  readonly map: TraceAlphaMap;
  readonly offset: readonly [number, number];
  readonly scale: readonly [number, number];
  readonly rotation: number;
  /** 0 repeat, 1 clamp, 2 mirror. */
  readonly wrap: readonly [number, number];
}

export interface TraceSurfaceMaterial {
  /** Cache key: equal keys mean the same slot contents. */
  readonly key: string;
  readonly cutoff: number;
  /** 0 shape only (opaque), 1 alpha test, 2 alpha hash. */
  readonly mode: 0 | 1 | 2;
  readonly baseAlpha: number;
  /** UV set of the surface records (0 or 1); points use point coordinates, lines (lineDistance, across). */
  readonly uvSet: 0 | 1;
  readonly primary: MapUse | null;
  readonly mask: MapUse | null;
  readonly linear: readonly [number, number, number, number];
  /** `u_baseColorMapping`: x 0 uv / 1 reflection / 2 refraction, y 0 equirect / 1 cube, z yaw, w relative IOR. */
  readonly mapping: readonly [number, number, number, number];
  readonly vertexAlpha: boolean;
  /** 0 none, 1 round point, 2 dashed line. */
  readonly shape: 0 | 1 | 2;
  readonly dash: readonly [number, number, number, number];
  /** True when the mesh records need normals (environment mapping). */
  readonly needsNormals: boolean;
}

/** @deprecated 6.x name. */
export type TraceAlphaMaterial = TraceSurfaceMaterial;

const textureIds = new WeakMap<object, number>();
let nextTextureId = 1;
export function textureId(value: object): number {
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

/** True when the forward program multiplies the per-vertex colour (and so its alpha) into the base colour. */
export function forwardUsesVertexColor(item: RenderItem): boolean {
  const material = item.material as unknown as { requiredAttributes?: readonly string[]; vertexColors?: string; baseMaterial?: unknown } | undefined;
  if (!material) return false;
  const base = (material.baseMaterial ?? material) as { requiredAttributes?: readonly string[]; vertexColors?: string };
  const color = item.geometry.vertexBuffer.format.attributes.find((attribute) => attribute.semantic === "color");
  if (!color || color.components !== 4 || color.integer) return false;
  if (base.requiredAttributes?.includes("a_color")) return true;
  return base.vertexColors !== undefined && base.vertexColors !== "off";
}

/**
 * The caster's surface slot, or null when every hit on its triangles blocks (an opaque mesh without shape cuts).
 * `kind` is the primitive kind (`RayTracedPrimitives.primitiveKindOf`) or null for meshes.
 */
export function traceSurfaceMaterial(item: RenderItem, kind: "points" | "sprite" | "screen-line" | "gl-lines" | null = null): TraceSurfaceMaterial | null {
  const material = item.material;
  if (!material) return null;
  const get = (name: string): unknown => material.getParameter?.(name);
  const number = (name: string, fallback: number): number => {
    const value = get(name);
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  };
  const cutoff = casterAlphaCutoff(item);
  const hash = casterAlphaHash(item);
  const shape: 0 | 1 | 2 = kind === "points" && number("u_roundPoints", 0) > 0.5 ? 1
    : kind === "screen-line" && number("u_lineDashSize", 0) > 0 ? 2 : 0;
  if (cutoff === null && !hash && shape === 0) return null;
  const mode: 0 | 1 | 2 = hash ? 2 : cutoff !== null ? 1 : 0;
  const mapUse = (name: string, channel: 1 | 3, transformPrefix: string): MapUse | null => {
    if (mode === 0) return null;
    const raw = get(name);
    const enabled = get(`${name}Enabled`);
    if (!isTextureBinding(raw as never) || !(raw as TextureBinding).texture || (typeof enabled === "number" && enabled <= 0)) return null;
    const binding = raw as TextureBinding;
    const offset = vec(get(`${transformPrefix}Offset`), 2, binding.offset) as [number, number];
    const scale = vec(get(`${transformPrefix}Scale`), 2, binding.scale) as [number, number];
    const rotation = number(`${transformPrefix}Rotation`, binding.rotation);
    return { map: { texture: binding.texture!, channel }, offset, scale, rotation, wrap: [wrapCode(binding.sampler.addressU), wrapCode(binding.sampler.addressV)] };
  };
  const primary = kind === "points" ? mapUse("u_pointMap", 3, "u_pointMap") : mapUse("u_baseColorTexture", 3, "u_baseColorTexture");
  const mask = kind === "points" || kind === "sprite" ? mapUse("u_billboardMask", 1, "u_billboardMask") : null;
  const coord = get("u_baseColorTextureTexCoord");
  const uvSet: 0 | 1 = kind === null && typeof coord === "number" && coord > 0.5 ? 1 : 0;
  const baseAlpha = vec(get("u_baseColor"), 4, [1, 1, 1, 1])[3]!;
  const linear = kind === null || kind === "sprite" ? vec(get("u_baseColorLinear"), 4, [0, 0, 0, 0]) as [number, number, number, number] : [0, 0, 0, 0] as const;
  const mapping = kind === null && primary ? vec(get("u_baseColorMapping"), 4, [0, 0, 0, 0]) as [number, number, number, number] : [0, 0, 0, 0] as const;
  const vertexAlpha = mode !== 0 && forwardUsesVertexColor(item);
  const dash: [number, number, number, number] = shape === 2
    ? [number("u_lineDashSize", 0), number("u_lineGapSize", 0), number("u_lineDashScale", 1), number("u_lineDashOffset", 0)] : [0, 0, 0, 0];
  const mapKey = (use: MapUse | null) => use ? `${textureId(use.map.texture)}@${use.map.texture.revision}.${use.map.channel}:${use.offset}:${use.scale}:${use.rotation}:${use.wrap}` : "-";
  const key = [mode, cutoff ?? 0, baseAlpha, uvSet, mapKey(primary), mapKey(mask), ...linear, ...mapping, vertexAlpha ? 1 : 0, shape, ...dash].join(",");
  return { key, cutoff: cutoff ?? 0, mode, baseAlpha, uvSet, primary, mask, linear, mapping, vertexAlpha, shape, dash, needsNormals: mapping[0] > 0.5 };
}

/** @deprecated 6.x name; meshes only. */
export function traceAlphaMaterial(item: RenderItem): TraceSurfaceMaterial | null {
  return traceSurfaceMaterial(item, null);
}

/** Atlas layout for `maps` cells within `maxHeight` texels (the device's 2D texture limit). */
export function atlasLayout(maps: number, maxHeight: number): { readonly cell: number; readonly perRow: number; readonly height: number } {
  if (maps === 0) return { cell: 0, perRow: 0, height: 1 };
  for (const cell of RT_ALPHA_CELL_SIZES) {
    // 256-texel cells only while they keep the atlas small.
    if (cell === 256 && maps > 64) continue;
    const perRow = RT_ALPHA_ATLAS_WIDTH / cell;
    const height = cell * Math.ceil(maps / perRow);
    if (height <= maxHeight) return { cell, perRow, height };
  }
  const cell = RT_ALPHA_CELL_SIZES[RT_ALPHA_CELL_SIZES.length - 1];
  const perRow = RT_ALPHA_ATLAS_WIDTH / cell;
  throw new RangeError(`RAY_TRACED_ALPHA_ATLAS_CAPACITY: ${maps} alpha maps need ${cell * Math.ceil(maps / perRow)} atlas rows; the device allows ${maxHeight}`);
}

/** Number of 16-texel cells the largest atlas the device allows holds: `RT_ALPHA_ATLAS_WIDTH / 16 * floor(maxHeight / 16)`. */
export function atlasCapacity(maxHeight: number): number {
  return (RT_ALPHA_ATLAS_WIDTH / 16) * Math.floor(maxHeight / 16);
}

/**
 * The eight slot texels:
 * 0 (cutoff, mode, baseAlpha, primaryCell) · 1 (primary offset.xy, scale.xy) · 2 (primary rotation, wrapU, wrapV,
 * flags: 1 vertex alpha, 2 environment mapped, 4 round point, 8 dashed line) · 3 linear · 4 mapping ·
 * 5 (dashSize, gapSize, dashScale, dashOffset) · 6 (maskCell, mask rotation, mask offset.xy) · 7 (mask scale.xy, wrapU, wrapV).
 * Cell -1: no map.
 */
export function packSurfaceMaterial(material: TraceSurfaceMaterial, primaryCell: number, maskCell: number, out: Float32Array, offset: number): void {
  const p = material.primary, m = material.mask;
  const flags = (material.vertexAlpha ? 1 : 0) + (material.mapping[0] > 0.5 ? 2 : 0) + (material.shape === 1 ? 4 : 0) + (material.shape === 2 ? 8 : 0);
  out.set([
    material.cutoff, material.mode, material.baseAlpha, p ? primaryCell : -1,
    p?.offset[0] ?? 0, p?.offset[1] ?? 0, p?.scale[0] ?? 1, p?.scale[1] ?? 1,
    p?.rotation ?? 0, p?.wrap[0] ?? 0, p?.wrap[1] ?? 0, flags,
    ...material.linear,
    ...material.mapping,
    ...material.dash,
    m ? maskCell : -1, m?.rotation ?? 0, m?.offset[0] ?? 0, m?.offset[1] ?? 0,
    m?.scale[0] ?? 1, m?.scale[1] ?? 1, m?.wrap[0] ?? 0, m?.wrap[1] ?? 0
  ], offset);
}

/** @deprecated 6.x layout helper kept for callers; packs into the 8-texel slot. */
export function packAlphaMaterial(material: TraceSurfaceMaterial, cellIndex: number, out: Float32Array, offset: number): void {
  packSurfaceMaterial(material, cellIndex, -1, out, offset);
}

export function wrapCoord(t: number, mode: number): number {
  if (mode === 1) return Math.min(1, Math.max(0, t));
  if (mode === 2) { const m = ((t % 2) + 2) % 2; return m > 1 ? 2 - m : m; }
  return t - Math.floor(t);
}

/** (uv * scale) rotated, plus offset: the forward programs' map transform. */
export function transformUv(offset: readonly number[], scale: readonly number[], rotation: number, u: number, v: number): [number, number] {
  const su = u * scale[0]!, sv = v * scale[1]!;
  const c = Math.cos(rotation), s = Math.sin(rotation);
  return [c * su - s * sv + offset[0]!, s * su + c * sv + offset[1]!];
}

/** Transformed base-map UV: (uv + L uv) * scale, rotated, plus offset. */
export function alphaUv(material: { readonly offset: readonly number[]; readonly scale: readonly number[]; readonly rotation: number; readonly linear: readonly number[] }, u: number, v: number): [number, number] {
  const l = material.linear;
  return transformUv(material.offset, material.scale, material.rotation, u + l[0]! * u + l[2]! * v, v + l[1]! * u + l[3]! * v);
}

/**
 * `a3dMappedUv` (shaders/textureMapping.ts) for a shadow ray: `incident` is the direction the light travels, `normal`
 * the world normal. Returns null when the mapping is plain UV.
 */
export function environmentUv(mapping: readonly number[], incident: readonly number[], normal: readonly number[]): [number, number] | null {
  if (!(mapping[0]! > 0.5)) return null;
  const norm = (a: readonly number[]) => { const l = Math.hypot(a[0]!, a[1]!, a[2]!) || 1; return [a[0]! / l, a[1]! / l, a[2]! / l]; };
  const i = norm(incident), n = norm(normal);
  const dot = i[0]! * n[0]! + i[1]! * n[1]! + i[2]! * n[2]!;
  const reflect = [i[0]! - 2 * dot * n[0]!, i[1]! - 2 * dot * n[1]!, i[2]! - 2 * dot * n[2]!];
  let d = reflect;
  if (mapping[0]! > 1.5) {
    const eta = mapping[3]!;
    const k = 1 - eta * eta * (1 - dot * dot);
    if (k >= 0) {
      const refracted = [eta * i[0]! - (eta * dot + Math.sqrt(k)) * n[0]!, eta * i[1]! - (eta * dot + Math.sqrt(k)) * n[1]!, eta * i[2]! - (eta * dot + Math.sqrt(k)) * n[2]!];
      if (refracted[0]! ** 2 + refracted[1]! ** 2 + refracted[2]! ** 2 >= 1e-8) d = refracted;
    }
  }
  const c = Math.cos(mapping[2]!), s = Math.sin(mapping[2]!);
  d = norm([c * d[0]! + s * d[2]!, d[1]!, c * d[2]! - s * d[0]!]);
  if (mapping[1]! < 0.5) {
    const longitude = d[0]! * d[0]! + d[2]! * d[2]! < 1e-12 ? 0 : Math.atan2(d[2]!, d[0]!);
    return [longitude * 0.15915494309 + 0.5, Math.asin(Math.max(-1, Math.min(1, d[1]!))) * 0.31830988618 + 0.5];
  }
  const a = d.map(Math.abs);
  const major = Math.max(a[0]!, a[1]!, a[2]!);
  const axis = major === a[0] ? 0 : major === a[1] ? 1 : 2;
  const side = Math.sign(axis === 0 ? d[0]! : axis === 1 ? d[1]! : d[2]!);
  const face = axis === 0 ? [-side * d[2]!, -d[1]!] : axis === 1 ? [d[0]!, side * d[2]!] : [side * d[0]!, -d[1]!];
  return [(axis + 0.5 + 0.5 * face[0]! / major) / 3, ((side < 0 ? 1 : 0) + 0.5 + 0.5 * face[1]! / major) / 2];
}

/**
 * CPU mirror of the shader's atlas read: bilinear inside the cell with the slot's wrap per axis. `atlas` is rgba8
 * (alpha replicated), `cell` its cell edge. Returns alpha in [0, 1].
 */
export function sampleAlphaAtlas(atlas: Uint8Array, cell: number, cellIndex: number, wrap: readonly [number, number] | readonly number[], u: number, v: number): number {
  const perRow = RT_ALPHA_ATLAS_WIDTH / cell;
  const ox = (cellIndex % perRow) * cell, oy = Math.floor(cellIndex / perRow) * cell;
  const px = wrapCoord(u, wrap[0]!) * cell - 0.5, py = wrapCoord(v, wrap[1]!) * cell - 0.5;
  const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
  const texel = (x: number, y: number): number => {
    const cx = wrap[0] === 0 ? (x + cell) % cell : Math.min(cell - 1, Math.max(0, x));
    const cy = wrap[1] === 0 ? (y + cell) % cell : Math.min(cell - 1, Math.max(0, y));
    return atlas[((oy + cy) * RT_ALPHA_ATLAS_WIDTH + ox + cx) * 4 + 3]! / 255;
  };
  const a = texel(x0, y0), b = texel(x0 + 1, y0), c = texel(x0, y0 + 1), d = texel(x0 + 1, y0 + 1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/**
 * CPU pixels of a map's channel, resampled to `cell` (box filter over each cell texel's footprint, the same 4x4 taps
 * the GPU blit uses), or null when the texture keeps no CPU pixels. Only the CPU mirror (tests, diagnostics) uses it;
 * the renderer fills the atlas on the GPU.
 */
export function cpuCellPixels(map: TraceAlphaMap, cell: number): Uint8Array | null {
  const texture = map.texture;
  if (texture.dimension !== "2d" || texture.source) return null;
  const level = texture.getMipLevel(0) ?? texture.fallbackTextureLevels[0] ?? null;
  if (!level) return null;
  const scale = texture.format === "rgba32f" || texture.format === "rgba16f" ? 255 : 1;
  if (texture.format !== "rgba8" && texture.format !== "rgba32f" && !(texture.fallbackTextureLevels[0] && level === texture.fallbackTextureLevels[0])) return null;
  const data = level.data as ArrayLike<number>;
  if (data.length < level.width * level.height * 4) return null;
  const out = new Uint8Array(cell * cell);
  for (let y = 0; y < cell; y += 1) for (let x = 0; x < cell; x += 1) {
    let sum = 0;
    for (let ty = 0; ty < 4; ty += 1) for (let tx = 0; tx < 4; tx += 1) {
      const u = (x + (tx + 0.5) / 4) / cell, v = (y + (ty + 0.5) / 4) / cell;
      const sx = Math.min(level.width - 1, Math.floor(u * level.width)), sy = Math.min(level.height - 1, Math.floor(v * level.height));
      sum += data[(sy * level.width + sx) * 4 + map.channel]! * scale;
    }
    out[y * cell + x] = Math.max(0, Math.min(255, Math.round(sum / 16)));
  }
  return out;
}

/** CPU mirror of the atlas (rgba8, alpha replicated); cells without CPU pixels read 1 (opaque). */
export function packAlphaAtlas(maps: readonly (TraceAlphaMap | { readonly width: number; readonly height: number; readonly alpha: Uint8Array })[], maxHeight = 16384): { readonly data: Uint8Array; readonly width: number; readonly height: number; readonly cell: number } {
  if (maps.length === 0) return { data: new Uint8Array([255, 255, 255, 255]), width: 1, height: 1, cell: 0 };
  const layout = atlasLayout(maps.length, maxHeight);
  const { cell, perRow, height } = layout;
  const data = new Uint8Array(RT_ALPHA_ATLAS_WIDTH * height * 4).fill(255);
  maps.forEach((map, index) => {
    let pixels: Uint8Array | null;
    if ("alpha" in map) {
      pixels = new Uint8Array(cell * cell);
      for (let y = 0; y < cell; y += 1) for (let x = 0; x < cell; x += 1) {
        const sy = Math.min(map.height - 1, Math.floor((y + 0.5) * map.height / cell));
        const sx = Math.min(map.width - 1, Math.floor((x + 0.5) * map.width / cell));
        pixels[y * cell + x] = map.alpha[sy * map.width + sx]!;
      }
    } else pixels = cpuCellPixels(map, cell);
    if (!pixels) return;
    const ox = (index % perRow) * cell, oy = Math.floor(index / perRow) * cell;
    for (let y = 0; y < cell; y += 1) for (let x = 0; x < cell; x += 1) {
      const a = pixels[y * cell + x]!;
      data.fill(a, ((oy + y) * RT_ALPHA_ATLAS_WIDTH + ox + x) * 4, ((oy + y) * RT_ALPHA_ATLAS_WIDTH + ox + x) * 4 + 4);
    }
  });
  return { data, width: RT_ALPHA_ATLAS_WIDTH, height, cell };
}

/** Hash in [0, 1) of a local hit position and frame (shared by the CPU mirror and both shaders). */
export function alphaHashNoise(x: number, y: number, z: number, frame: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + frame * 0.618) * 43758.5453;
  return v - Math.floor(v);
}

/** Octahedral encoding of a unit normal into one float (12 bits per axis, exact in f32). */
export function encodeNormal(x: number, y: number, z: number): number {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / l, v = y / l;
  if (z < 0) { const ou = u; u = (1 - Math.abs(v)) * Math.sign(ou || 1); v = (1 - Math.abs(ou)) * Math.sign(v || 1); }
  const qu = Math.round((u * 0.5 + 0.5) * 4095), qv = Math.round((v * 0.5 + 0.5) * 4095);
  return qu * 4096 + qv;
}

/** Inverse of `encodeNormal`. */
export function decodeNormal(packed: number): [number, number, number] {
  const qu = Math.floor(packed / 4096), qv = packed - qu * 4096;
  let u = qu / 4095 * 2 - 1, v = qv / 4095 * 2 - 1;
  const z = 1 - Math.abs(u) - Math.abs(v);
  if (z < 0) { const ou = u; u = (1 - Math.abs(v)) * Math.sign(ou || 1); v = (1 - Math.abs(ou)) * Math.sign(v || 1); }
  const l = Math.hypot(u, v, z) || 1;
  return [u / l, v / l, z / l];
}
