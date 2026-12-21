/**
 * Alpha-tested and alpha-hashed point casters in depth and shadow passes.
 *
 * A forward point is a screen-space square of `u_pointSize` pixels (attenuated by the scene camera's clip `w` when
 * `sizeAttenuation` is on, capped at `u_pointMaxScreen` of the viewport height unless uncapped), optionally round,
 * textured by `u_pointMap` and masked by `u_billboardMask`. The ordinary depth programs draw a point as a one-pixel
 * point list, which cannot cut that footprint out. This module draws each point as a two-triangle quad instead:
 *
 * - `pointQuadGeometry` expands the point geometry on the CPU into six vertices per point carrying the source position,
 *   a corner coordinate (`a_pointCorner`, 0..1 with the origin at the top-left, like `gl_PointCoord`) and the vertex
 *   colour. The expansion is cached per source geometry and buffer revision (an LRU of `POINT_QUAD_CACHE_LIMIT`).
 * - The vertex stage reproduces the forward expansion in the scene camera's clip space (the item's
 *   `clippingRasterCamera` and its `viewport`), then unprojects the expanded corner to world space with the inverse
 *   scene view-projection and projects it with the pass view-projection. The shadow therefore has the camera-facing
 *   footprint the forward pass drew, as for clipped billboard sprites. A point behind the scene camera, or at a corner
 *   the scene projection cannot invert, has no forward footprint; its fragments are discarded (`v_pointInvalid`).
 *   Offscreen points keep casting: unlike the forward pass, the depth stage does not drop points whose centre leaves
 *   the scene clip volume.
 * - The fragment stage applies the forward coverage: the round footprint, the base colour alpha times the vertex
 *   alpha, the point map alpha (with its UV transform when `u_pointTransformed` is set) and the billboard mask's
 *   green channel, then the alpha cutoff and the alpha hash.
 *
 * WebGL2 and WebGPU draw the same quads; the WGSL twin converts the pass's clip depth with `u_a3dClipRange`.
 */

import type { Mat4 } from "@aura3d/scene";
import { Geometry } from "../Geometry";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";
import type { PortableShaderBinding, RenderDevice, RenderShaderProgram } from "../RenderDevice";
import { ALPHA_HASH_GLSL, ALPHA_HASH_WGSL } from "../program/alphaHash";

export const POINT_QUAD_DEPTH_MARKER = "@aura3d-shader:prd02-point-quad-depth";
/** Expanded point geometries kept per process; the least recently drawn one is disposed past this. */
export const POINT_QUAD_CACHE_LIMIT = 32;

/** Coverage inputs a point caster's forward program applies, as the depth program reproduces them. */
export interface PointQuadDepthVariant {
  readonly round: boolean;
  /** `u_pointMap` alpha; `transformed` applies `u_pointMapOffset / Scale / Rotation`. */
  readonly map: boolean;
  readonly transformed: boolean;
  /** `u_billboardMask` green channel with its UV transform. */
  readonly mask: boolean;
  /** Vertex colour alpha (`a_color.a`). */
  readonly vertexAlpha: boolean;
  /** Size attenuated by the scene camera's clip `w`; `uncapped` skips the `u_pointMaxScreen` cap. */
  readonly attenuated: boolean;
  readonly uncapped: boolean;
  readonly hash: boolean;
  readonly logarithmic: boolean;
}

export function pointQuadVariantKey(variant: PointQuadDepthVariant): string {
  return [variant.round, variant.map, variant.transformed, variant.mask, variant.vertexAlpha, variant.attenuated,
    variant.uncapped, variant.hash, variant.logarithmic].map((value) => (value ? 1 : 0)).join("");
}

const CORNER_ORDER = [0, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1] as const;

function quadFormat(color: boolean): VertexFormat {
  return new VertexFormat([
    { semantic: "position", components: 3, offset: 0 },
    { semantic: "custom:a_pointCorner", components: 2, offset: 12, shaderLocation: 3, shaderName: "a_pointCorner" },
    ...(color ? [{ semantic: "color" as const, components: 4 as const, offset: 20 }] : [])
  ], color ? 36 : 20);
}
const QUAD_FORMATS = { plain: quadFormat(false), color: quadFormat(true) };

interface CachedQuads {
  readonly key: string;
  readonly geometry: Geometry;
}
const quadCache = new Map<Geometry, CachedQuads>();

function sourceKey(source: Geometry, range: { readonly start: number; readonly count: number }, color: boolean): string {
  const revisions = source.vertexBuffer.format.streams.map((stream) => source.getVertexBuffer(stream.slot).revision).join(",");
  return `${revisions}|${source.indexBuffer?.revision ?? -1}|${range.start}:${range.count}|${color ? 1 : 0}`;
}

/** Six quad vertices per drawn point: position, corner, and the vertex colour when `color` is set. */
export function expandPointQuads(source: Geometry, range: { readonly start: number; readonly count: number }, color: boolean): Geometry {
  const positions = source.getAttributeBuffer("position");
  const colors = color && source.vertexBuffer.format.hasAttribute("color") ? source.getAttributeBuffer("color") : undefined;
  const indices = source.indexBuffer?.data;
  const format = color ? QUAD_FORMATS.color : QUAD_FORMATS.plain;
  const buffer = new VertexBuffer(format, Math.max(1, range.count) * 6);
  for (let point = 0; point < range.count; point += 1) {
    const vertex = indices ? indices[range.start + point]! : range.start + point;
    const position = positions.getDecodedAttribute(vertex, "position");
    const rgba = colors ? colors.getDecodedAttribute(vertex, "color") : undefined;
    for (let corner = 0; corner < 6; corner += 1) {
      const target = point * 6 + corner;
      buffer.setAttribute(target, "position", [position[0] ?? 0, position[1] ?? 0, position[2] ?? 0]);
      buffer.setAttribute(target, "custom:a_pointCorner", [CORNER_ORDER[corner * 2]!, CORNER_ORDER[corner * 2 + 1]!]);
      if (color) buffer.setAttribute(target, "color", rgba ? [rgba[0] ?? 1, rgba[1] ?? 1, rgba[2] ?? 1, rgba[3] ?? 1] : [1, 1, 1, 1]);
    }
  }
  return new Geometry(buffer, null, "triangles");
}

/**
 * The cached quad expansion of a point geometry's draw range. The cache owns the returned geometry: callers must not
 * dispose it. A changed buffer revision or range rebuilds it; a disposed source evicts it.
 */
export function pointQuadGeometry(source: Geometry, range: { readonly start: number; readonly count: number }, color: boolean): Geometry {
  for (const [geometry, entry] of quadCache) {
    if (geometry.disposed) { entry.geometry.dispose(); quadCache.delete(geometry); }
  }
  const key = sourceKey(source, range, color);
  const cached = quadCache.get(source);
  if (cached) {
    quadCache.delete(source);
    if (cached.key === key && !cached.geometry.disposed) { quadCache.set(source, cached); return cached.geometry; }
    cached.geometry.dispose();
  }
  const geometry = expandPointQuads(source, range, color);
  quadCache.set(source, { key, geometry });
  while (quadCache.size > POINT_QUAD_CACHE_LIMIT) {
    const [oldest, entry] = quadCache.entries().next().value as [Geometry, CachedQuads];
    quadCache.delete(oldest);
    entry.geometry.dispose();
  }
  return geometry;
}

/**
 * Linear-blend skinned copy of a point geometry's drawn points (positions, and colours when present) for the quad
 * expansion: `p' = sum(w_i * M[j_i] * p)` over four (or eight, `extraInfluences`) influences, as the forward skinning
 * chunk computes it; a vertex whose weights sum to zero stays unskinned. The caller owns and disposes the result.
 */
export function skinPoints(source: Geometry, range: { readonly start: number; readonly count: number },
  skinning: { readonly jointCount: number; readonly matrices: Float32Array; readonly extraInfluences?: boolean }): Geometry {
  const format = source.vertexBuffer.format;
  const color = format.hasAttribute("color");
  const out = new VertexBuffer(color
    ? new VertexFormat([{ semantic: "position", components: 3, offset: 0 }, { semantic: "color", components: 4, offset: 12 }], 28)
    : VertexFormat.P3, Math.max(1, range.count));
  const read = (semantic: "joints" | "weights" | "joints1" | "weights1", vertex: number): readonly number[] =>
    format.hasAttribute(semantic) ? source.getAttributeBuffer(semantic).getDecodedAttribute(vertex, semantic) : [0, 0, 0, 0];
  const indices = source.indexBuffer?.data;
  const last = Math.max(0, skinning.jointCount - 1);
  for (let point = 0; point < range.count; point += 1) {
    const vertex = indices ? indices[range.start + point]! : range.start + point;
    const [x = 0, y = 0, z = 0] = source.getAttributeBuffer("position").getDecodedAttribute(vertex, "position");
    const sets: (readonly [readonly number[], readonly number[]])[] = [[read("joints", vertex), read("weights", vertex)]];
    if (skinning.extraInfluences) sets.push([read("joints1", vertex), read("weights1", vertex)]);
    let sx = 0, sy = 0, sz = 0, total = 0;
    for (const [joints, weights] of sets) for (let i = 0; i < 4; i += 1) {
      const weight = weights[i] ?? 0;
      if (weight === 0) continue;
      const m = Math.min(last, Math.max(0, Math.round(joints[i] ?? 0))) * 16;
      const matrix = skinning.matrices;
      sx += weight * (matrix[m]! * x + matrix[m + 4]! * y + matrix[m + 8]! * z + matrix[m + 12]!);
      sy += weight * (matrix[m + 1]! * x + matrix[m + 5]! * y + matrix[m + 9]! * z + matrix[m + 13]!);
      sz += weight * (matrix[m + 2]! * x + matrix[m + 6]! * y + matrix[m + 10]! * z + matrix[m + 14]!);
      total += weight;
    }
    out.setAttribute(point, "position", total > 0.0001 ? [sx, sy, sz] : [x, y, z]);
    if (color) out.setAttribute(point, "color", [...source.getAttributeBuffer("color").getDecodedAttribute(vertex, "color")] as [number, number, number, number]);
  }
  return new Geometry(out, null, "points");
}

/**
 * The points of an engine index-quad point geometry (four equal positions per point, six indices per point; see the
 * engine's `pointQuads`): one point per drawn quad, with its position and colour. The caller owns and disposes it.
 */
export function pointsFromIndexQuads(source: Geometry, range: { readonly start: number; readonly count: number }): Geometry {
  const format = source.vertexBuffer.format;
  const color = format.hasAttribute("color");
  const first = Math.floor(range.start / 6), count = Math.floor(range.count / 6);
  const out = new VertexBuffer(color
    ? new VertexFormat([{ semantic: "position", components: 3, offset: 0 }, { semantic: "color", components: 4, offset: 12 }], 28)
    : VertexFormat.P3, Math.max(1, count));
  const indices = source.indexBuffer?.data;
  for (let point = 0; point < count; point += 1) {
    const vertex = indices ? indices[(first + point) * 6]! : (first + point) * 4;
    out.setAttribute(point, "position", [...source.getAttributeBuffer("position").getDecodedAttribute(vertex, "position")].slice(0, 3) as [number, number, number]);
    if (color) out.setAttribute(point, "color", [...source.getAttributeBuffer("color").getDecodedAttribute(vertex, "color")] as [number, number, number, number]);
  }
  return new Geometry(out, null, "points");
}

/** Test and diagnostics hook. */
export function pointQuadCacheSize(): number {
  return quadCache.size;
}

const BILLBOARD_UV_GLSL = `vec2 a3dPointMapUv(vec2 uv, vec2 offset, vec2 scale, float angle) {
  float c = cos(angle), s = sin(angle);
  return mat2(c, s, -s, c) * (uv * scale) + offset;
}`;
const BILLBOARD_UV_WGSL = `fn a3dPointMapUv(uv: vec2<f32>, offset: vec2<f32>, scale: vec2<f32>, angle: f32) -> vec2<f32> {
  let c = cos(angle); let s = sin(angle);
  return mat2x2<f32>(c, s, -s, c) * (uv * scale) + offset;
}`;

/** GLSL ES 3.00 and WGSL stages plus portable bindings of one point-quad depth variant. */
export function pointQuadDepthSources(variant: PointQuadDepthVariant): {
  readonly label: string;
  readonly marker: string;
  readonly vertex: string;
  readonly fragment: string;
  readonly webgpu: { readonly vertex: string; readonly fragment: string };
  readonly portableBindings: readonly PortableShaderBinding[];
} {
  const v = variant;
  const label = `prd02/point-quad-depth:${pointQuadVariantKey(v)}`;
  const glslVertex = `#version 300 es
// ${POINT_QUAD_DEPTH_MARKER}
precision highp float;
layout(location = 0) in vec3 a_position;
layout(location = 3) in vec2 a_pointCorner;
${v.vertexAlpha ? "layout(location = 4) in vec4 a_color;\nout float v_pointVertexAlpha;" : ""}
uniform mat4 u_modelMatrix;
uniform mat4 u_a3dPointSceneViewProjection;
uniform mat4 u_a3dPointSceneInverseViewProjection;
uniform mat4 u_a3dDepthViewProjection;
uniform vec4 u_a3dPointRaster;
${v.logarithmic ? "uniform mat4 u_a3dLogDepthView;\nout float v_a3dViewDistance;" : ""}
out vec2 v_pointCoord;
out float v_pointInvalid;
${v.hash ? "out vec3 v_pointWorld;" : ""}
void main() {
  vec4 world = u_modelMatrix * vec4(a_position, 1.0);
  vec4 sceneClip = u_a3dPointSceneViewProjection * world;
  vec4 position = vec4(2.0, 2.0, 2.0, 1.0);
  vec3 cornerWorld = world.xyz;
  float invalid = 1.0;
  if (sceneClip.w > 1e-6${v.attenuated ? " && sceneClip.w >= 0.05" : ""}) {
    float pixels = ${v.attenuated
      ? `u_a3dPointRaster.x * (0.5 * u_a3dPointRaster.z) / max(sceneClip.w, 1e-3)${v.uncapped ? "" : ";\n    pixels = min(pixels, u_a3dPointRaster.w * u_a3dPointRaster.z)"}`
      : "min(max(u_a3dPointRaster.x, 1.0), 256.0)"};
    vec2 direction = vec2(a_pointCorner.x - 0.5, 0.5 - a_pointCorner.y);
    vec4 expanded = vec4(sceneClip.xy + direction * (2.0 * pixels / u_a3dPointRaster.yz) * sceneClip.w, sceneClip.zw);
    vec4 worldH = u_a3dPointSceneInverseViewProjection * expanded;
    if (worldH.w > 1e-8) {
      cornerWorld = worldH.xyz / worldH.w;
      position = u_a3dDepthViewProjection * vec4(cornerWorld, 1.0);
      invalid = 0.0;
    }
  }
  v_pointCoord = a_pointCorner;
  v_pointInvalid = invalid;
  ${v.vertexAlpha ? "v_pointVertexAlpha = a_color.a;" : ""}
  ${v.hash ? "v_pointWorld = cornerWorld;" : ""}
  ${v.logarithmic ? "v_a3dViewDistance = -(u_a3dLogDepthView * vec4(cornerWorld, 1.0)).z;" : ""}
  gl_Position = position;
}
`;
  const glslFragment = `#version 300 es
// ${POINT_QUAD_DEPTH_MARKER}
precision highp float;
uniform vec4 u_baseColor;
uniform float u_alphaCutoff;
in vec2 v_pointCoord;
in float v_pointInvalid;
${v.vertexAlpha ? "in float v_pointVertexAlpha;" : ""}
${v.hash ? `in vec3 v_pointWorld;\n${ALPHA_HASH_GLSL}` : ""}
${v.map || v.mask ? BILLBOARD_UV_GLSL : ""}
${v.map ? "uniform sampler2D u_pointMap;" : ""}
${v.map && v.transformed ? "uniform vec2 u_pointMapOffset;\nuniform vec2 u_pointMapScale;\nuniform float u_pointMapRotation;" : ""}
${v.mask ? "uniform sampler2D u_billboardMask;\nuniform vec2 u_billboardMaskOffset;\nuniform vec2 u_billboardMaskScale;\nuniform float u_billboardMaskRotation;" : ""}
${v.logarithmic ? "in float v_a3dViewDistance;\nuniform vec2 u_a3dLogDepthRange;" : ""}
out vec4 outColor;
void main() {
  if (v_pointInvalid > 0.0) discard;
  ${v.round ? "if (length(v_pointCoord - vec2(0.5)) > 0.5) discard;" : ""}
  float alpha = u_baseColor.a${v.vertexAlpha ? " * v_pointVertexAlpha" : ""};
  ${v.map ? `alpha *= texture(u_pointMap, ${v.transformed ? "a3dPointMapUv(v_pointCoord, u_pointMapOffset, u_pointMapScale, u_pointMapRotation)" : "v_pointCoord"}).a;` : ""}
  ${v.mask ? "alpha *= texture(u_billboardMask, a3dPointMapUv(v_pointCoord, u_billboardMaskOffset, u_billboardMaskScale, u_billboardMaskRotation)).g;" : ""}
  if (alpha < u_alphaCutoff) discard;
  ${v.hash ? "if (alpha <= a3dAlphaHash(v_pointWorld)) discard;" : ""}
  ${v.logarithmic ? `float logNear = log(u_a3dLogDepthRange.x);
  float logDepth = clamp((log(max(v_a3dViewDistance, u_a3dLogDepthRange.x)) - logNear) / (log(u_a3dLogDepthRange.y) - logNear), 0.0, 1.0);
  gl_FragDepth = logDepth;
  outColor = vec4(vec3(logDepth), 1.0);` : "outColor = vec4(vec3(gl_FragCoord.z), 1.0);"}
}
`;
  const varyings = `@builtin(position) position: vec4<f32>,
  @location(0) pointCoord: vec2<f32>,
  @location(1) pointInvalid: f32,
  ${v.vertexAlpha ? "@location(2) vertexAlpha: f32," : ""}
  ${v.hash ? "@location(3) world: vec3<f32>," : ""}
  ${v.logarithmic ? "@location(4) viewDistance: f32," : ""}`;
  const wgslVertex = `// ${POINT_QUAD_DEPTH_MARKER}
/* @aura3d-bindings */
struct PointDepthOut {
  ${varyings}
};
@vertex fn vs_main(@location(0) position: vec3<f32>, @location(3) corner: vec2<f32>${v.vertexAlpha ? ", @location(4) color: vec4<f32>" : ""}) -> PointDepthOut {
  var out: PointDepthOut;
  let world = aura.u_modelMatrix * vec4<f32>(position, 1.0);
  let sceneClip = aura.u_a3dPointSceneViewProjection * world;
  var clip = vec4<f32>(2.0, 2.0, 2.0, 1.0);
  var cornerWorld = world.xyz;
  out.pointInvalid = 1.0;
  if (sceneClip.w > 1e-6${v.attenuated ? " && sceneClip.w >= 0.05" : ""}) {
    var pixels = ${v.attenuated
      ? `aura.u_a3dPointRaster.x * (0.5 * aura.u_a3dPointRaster.z) / max(sceneClip.w, 1e-3);${v.uncapped ? "" : "\n    pixels = min(pixels, aura.u_a3dPointRaster.w * aura.u_a3dPointRaster.z);"}`
      : "min(max(aura.u_a3dPointRaster.x, 1.0), 256.0);"}
    let direction = vec2<f32>(corner.x - 0.5, 0.5 - corner.y);
    let expanded = vec4<f32>(sceneClip.xy + direction * (2.0 * pixels / aura.u_a3dPointRaster.yz) * sceneClip.w, sceneClip.zw);
    let worldH = aura.u_a3dPointSceneInverseViewProjection * expanded;
    if (worldH.w > 1e-8) {
      cornerWorld = worldH.xyz / worldH.w;
      let depthClip = aura.u_a3dDepthViewProjection * vec4<f32>(cornerWorld, 1.0);
      // The pass projection is GL-range unless it is a native zero-to-one projection (u_a3dClipRange = 1).
      clip = vec4<f32>(depthClip.xy, select((depthClip.z + depthClip.w) * 0.5, depthClip.z, aura.u_a3dClipRange > 0.5), depthClip.w);
      out.pointInvalid = 0.0;
    }
  }
  out.position = clip;
  out.pointCoord = corner;
  ${v.vertexAlpha ? "out.vertexAlpha = color.a;" : ""}
  ${v.hash ? "out.world = cornerWorld;" : ""}
  ${v.logarithmic ? "out.viewDistance = -(aura.u_a3dLogDepthView * vec4<f32>(cornerWorld, 1.0)).z;" : ""}
  return out;
}`;
  const wgslFragment = `// ${POINT_QUAD_DEPTH_MARKER}
/* @aura3d-bindings */
${v.hash ? ALPHA_HASH_WGSL : ""}
${v.map || v.mask ? BILLBOARD_UV_WGSL : ""}
struct PointDepthIn {
  ${varyings}
};
${v.logarithmic ? "struct PointDepthLogOut { @location(0) color: vec4<f32>, @builtin(frag_depth) depth: f32, };" : ""}
@fragment fn fs_main(input: PointDepthIn) -> ${v.logarithmic ? "PointDepthLogOut" : "@location(0) vec4<f32>"} {
  if (input.pointInvalid > 0.0) { discard; }
  ${v.round ? "if (length(input.pointCoord - vec2<f32>(0.5)) > 0.5) { discard; }" : ""}
  var alpha = aura.u_baseColor.a${v.vertexAlpha ? " * input.vertexAlpha" : ""};
  ${v.map ? `alpha *= textureSample(u_pointMapTexture, u_pointMapSampler, ${v.transformed ? "a3dPointMapUv(input.pointCoord, aura.u_pointMapOffset, aura.u_pointMapScale, aura.u_pointMapRotation)" : "input.pointCoord"}).a;` : ""}
  ${v.mask ? "alpha *= textureSample(u_billboardMaskTexture, u_billboardMaskSampler, a3dPointMapUv(input.pointCoord, aura.u_billboardMaskOffset, aura.u_billboardMaskScale, aura.u_billboardMaskRotation)).g;" : ""}
  if (alpha < aura.u_alphaCutoff) { discard; }
  ${v.hash ? "if (alpha <= a3dAlphaHash(input.world)) { discard; }" : ""}
  ${v.logarithmic ? `let logNear = log(aura.u_a3dLogDepthRange.x);
  let logDepth = clamp((log(max(input.viewDistance, aura.u_a3dLogDepthRange.x)) - logNear) / (log(aura.u_a3dLogDepthRange.y) - logNear), 0.0, 1.0);
  return PointDepthLogOut(vec4<f32>(vec3<f32>(logDepth), 1.0), logDepth);` : "return vec4<f32>(vec3<f32>(input.position.z), 1.0);"}
}`;
  const portableBindings: PortableShaderBinding[] = [
    { name: "u_modelMatrix", kind: "mat4" },
    { name: "u_a3dPointSceneViewProjection", kind: "mat4" },
    { name: "u_a3dPointSceneInverseViewProjection", kind: "mat4" },
    { name: "u_a3dDepthViewProjection", kind: "mat4" },
    { name: "u_a3dPointRaster", kind: "vec4" },
    { name: "u_a3dClipRange", kind: "float" },
    { name: "u_baseColor", kind: "vec4" },
    { name: "u_alphaCutoff", kind: "float" },
    ...(v.map ? [{ name: "u_pointMap", kind: "texture2d" as const }] : []),
    ...(v.map && v.transformed ? [
      { name: "u_pointMapOffset", kind: "vec2" as const },
      { name: "u_pointMapScale", kind: "vec2" as const },
      { name: "u_pointMapRotation", kind: "float" as const }
    ] : []),
    ...(v.mask ? [
      { name: "u_billboardMask", kind: "texture2d" as const },
      { name: "u_billboardMaskOffset", kind: "vec2" as const },
      { name: "u_billboardMaskScale", kind: "vec2" as const },
      { name: "u_billboardMaskRotation", kind: "float" as const }
    ] : []),
    ...(v.logarithmic ? [{ name: "u_a3dLogDepthView", kind: "mat4" as const }, { name: "u_a3dLogDepthRange", kind: "vec2" as const }] : [])
  ];
  return { label, marker: POINT_QUAD_DEPTH_MARKER, vertex: glslVertex, fragment: glslFragment, webgpu: { vertex: wgslVertex, fragment: wgslFragment }, portableBindings };
}

const programs = new WeakMap<RenderDevice, { generation: number; byKey: Map<string, RenderShaderProgram> }>();

/** Compile (or fetch) the point-quad depth program of a variant on a device. */
export function pointQuadDepthProgram(device: RenderDevice, variant: PointQuadDepthVariant): RenderShaderProgram {
  const generation = device.generation ?? 0;
  let cache = programs.get(device);
  if (!cache || cache.generation !== generation) {
    for (const program of cache?.byKey.values() ?? []) program.dispose();
    cache = { generation, byKey: new Map() };
    programs.set(device, cache);
  }
  const key = pointQuadVariantKey(variant);
  let program = cache.byKey.get(key);
  if (!program || program.disposed) {
    const sources = pointQuadDepthSources(variant);
    program = device.createShaderProgram(device.kind === "webgpu"
      ? sources
      : { label: sources.label, marker: sources.marker, vertex: sources.vertex, fragment: sources.fragment });
    cache.byKey.set(key, program);
  }
  return program;
}

/** The scene raster transforms the point expansion needs, or undefined when the projection cannot be inverted. */
export function pointSceneTransforms(view: Mat4, projection: Mat4, invert: (matrix: Mat4) => Mat4, multiply: (a: Mat4, b: Mat4) => Mat4):
  { readonly viewProjection: Mat4; readonly inverse: Mat4 } | undefined {
  const viewProjection = multiply(projection, view);
  const inverse = invert(viewProjection);
  if (!inverse.every(Number.isFinite) || inverse.every((value) => value === 0)) return undefined;
  return { viewProjection, inverse };
}
