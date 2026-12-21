/**
 * Runtime lightmap baking for `lighting.bakeLightMap(...)`, driven by the scene-lighting driver.
 *
 * For each target draw (a static, uninstanced, unskinned lit triangle mesh) it builds a second UV channel with
 * `buildUVAtlas` (destination `uv1s`, the existing UV atlas tool), rebuilds the draw's geometry with the atlas
 * vertices and `uv1`, and bakes an indirect-only lightmap progressively: `NativeLightmapBake` rasterizes the atlas
 * charts and, per texel, calls a ray-cast gather against the scene BVH (`gatherIndirectIrradiance`: cosine
 * hemisphere rays, one bounce of shadowed direct light plus emission and sky). The bake is stepped on a per-frame
 * time budget; a quick low-sample pass is published first and replaced by the full-sample pass when it finishes.
 * The map is applied as an `add-indirect` lightmap (direct lighting stays dynamic, so nothing is double counted).
 */
import { Geometry, IndexBuffer, VertexBuffer, VertexFormat, type RenderItem } from "@aura3d/rendering";
import {
  NativeLightmapBake, gatherIndirectIrradiance, type NativeBakedLightmapRenderData, type SceneRayTracer, type SceneTraceLight, type TraceVec3
} from "@aura3d/rendering/lighting";
import { buildUVAtlas } from "../geometry/UVAtlas.js";

export interface LightmapBakeConfig {
  readonly samples: number;
  readonly resolution: number;
  readonly maxDistance?: number;
  readonly sky: TraceVec3;
  readonly targets?: readonly string[];
}

/** Per-target state. */
export interface LightmapTarget {
  readonly key: string;
  readonly name: string;
  readonly geometry: Geometry;
  /** Completed map currently applied, if any. */
  map: NativeBakedLightmapRenderData | null;
  /** Samples per texel of `map`. */
  mapSamples: number;
  job: NativeLightmapBake | null;
  jobSamples: number;
  failed: string | null;
}

const MAX_TARGET_TRIANGLES = 16384;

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

/** World matrix of a draw: `modelMatrix · geometryMatrix`. */
export function itemWorldMatrix(item: RenderItem): ArrayLike<number> {
  const model = item.modelMatrix && item.modelMatrix.length >= 16 ? item.modelMatrix : IDENTITY;
  return item.geometryMatrix && item.geometryMatrix.length >= 16 ? multiply(model, item.geometryMatrix) : model;
}

/** Why a draw cannot carry a baked lightmap, or null when it can. */
export function lightmapIneligibility(item: RenderItem): string | null {
  const geometry = item.geometry;
  if (!geometry || geometry.topology !== "triangles") return "not a triangle mesh";
  if (item.instanceTransforms || (item.instanceCount ?? 1) > 1) return "instanced";
  if ((item as { readonly skinning?: unknown }).skinning || (item as { readonly morphTargets?: unknown }).morphTargets) return "deforming";
  const format = geometry.vertexBuffer.format;
  if (!format.hasAttribute("position") || !format.hasAttribute("normal")) return "no normals";
  if (geometry.additionalVertexBuffers.length > 0 || format.streams.length > 1) return "multi-stream geometry";
  const triangles = (geometry.indexBuffer?.data.length ?? geometry.vertexBuffer.vertexCount) / 3;
  if (triangles > MAX_TARGET_TRIANGLES) return `more than ${MAX_TARGET_TRIANGLES} triangles`;
  return null;
}

/**
 * Lay out a lightmap atlas for `item` and return the rebuilt geometry (atlas vertex order, every original
 * attribute copied, `uv1` set to the atlas UVs) plus the bake inputs in world space.
 */
export function prepareLightmapTarget(item: RenderItem, resolution: number): {
  readonly geometry: Geometry;
  readonly atlas: { readonly width: number; readonly height: number; readonly gutter: number; readonly texelDensity: number; readonly charts: readonly { x: number; y: number; width: number; height: number; triangles: readonly number[] }[] };
  readonly positions: Float64Array;
  readonly normals: Float64Array;
  readonly uvs: Float64Array;
  readonly indices: Uint32Array;
} {
  const source = item.geometry;
  const vb = source.vertexBuffer;
  const count = vb.vertexCount;
  const positions = new Float64Array(count * 3);
  const normals = new Float64Array(count * 3);
  for (let v = 0; v < count; v += 1) {
    positions.set(vb.getDecodedAttribute(v, "position").slice(0, 3), v * 3);
    normals.set(vb.getDecodedAttribute(v, "normal").slice(0, 3), v * 3);
  }
  const indices = source.indexBuffer ? Array.from(source.indexBuffer.data) : Array.from({ length: count }, (_, i) => i);
  // Texel density so the surface area fills about half the atlas; halve until the charts pack.
  let area = 0;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    const e1 = [positions[b]! - positions[a]!, positions[b + 1]! - positions[a + 1]!, positions[b + 2]! - positions[a + 2]!];
    const e2 = [positions[c]! - positions[a]!, positions[c + 1]! - positions[a + 1]!, positions[c + 2]! - positions[a + 2]!];
    area += 0.5 * Math.hypot(e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!);
  }
  const gutter = resolution >= 128 ? 2 : 1;
  let density = Math.max(1e-3, resolution * Math.sqrt(0.5 / Math.max(area, 1e-6)));
  let atlas: ReturnType<typeof buildUVAtlas> | undefined;
  for (let attempt = 0; attempt < 8 && !atlas; attempt += 1) {
    try {
      atlas = buildUVAtlas({ kind: "aura-custom-geometry", positions: Array.from(positions), normals: Array.from(normals), indices },
        { destination: "uv1s", width: resolution, height: resolution, texelDensity: density, gutter, overwrite: true });
    } catch (error) {
      if ((error as { code?: string }).code !== "CAPACITY") throw error;
      density *= 0.7;
    }
  }
  if (!atlas) throw new Error("lightmap charts do not fit the atlas resolution");
  const remap = atlas.vertexRemap;
  const uv1 = atlas.geometry.uv1s!;
  const uvAt = (i: number): [number, number] => typeof uv1[0] === "number"
    ? [(uv1 as ArrayLike<number>)[i * 2]!, (uv1 as ArrayLike<number>)[i * 2 + 1]!]
    : [...(uv1 as readonly (readonly [number, number])[])[i]!] as [number, number];
  // Same attributes plus uv1 (shader location 7). Reuse the source layout and append uv1.
  const sourceFormat = vb.format;
  const hasUv1 = sourceFormat.hasAttribute("uv1");
  const format = hasUv1 ? sourceFormat : new VertexFormat([
    ...sourceFormat.attributes.map((attribute) => ({ semantic: attribute.semantic, components: attribute.components, offset: attribute.offset,
      type: attribute.type, normalized: attribute.normalized, integer: attribute.integer, shaderLocation: attribute.shaderLocation, shaderName: attribute.shaderName })),
    { semantic: "uv1", components: 2, offset: sourceFormat.stride }
  ], sourceFormat.stride + 8);
  const out = new VertexBuffer(format, remap.length);
  const semantics = sourceFormat.attributes.map((attribute) => attribute.semantic).filter((semantic) => semantic !== "uv1");
  const worldPositions = new Float64Array(remap.length * 3);
  const worldNormals = new Float64Array(remap.length * 3);
  const uvs = new Float64Array(remap.length * 2);
  const m = itemWorldMatrix(item);
  // Normal matrix: inverse transpose of the upper 3x3.
  const a = [m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!];
  const det = a[0]! * (a[4]! * a[8]! - a[5]! * a[7]!) - a[3]! * (a[1]! * a[8]! - a[2]! * a[7]!) + a[6]! * (a[1]! * a[5]! - a[2]! * a[4]!);
  const inv = det === 0 ? a : [
    (a[4]! * a[8]! - a[5]! * a[7]!) / det, (a[2]! * a[7]! - a[1]! * a[8]!) / det, (a[1]! * a[5]! - a[2]! * a[4]!) / det,
    (a[5]! * a[6]! - a[3]! * a[8]!) / det, (a[0]! * a[8]! - a[2]! * a[6]!) / det, (a[2]! * a[3]! - a[0]! * a[5]!) / det,
    (a[3]! * a[7]! - a[4]! * a[6]!) / det, (a[1]! * a[6]! - a[0]! * a[7]!) / det, (a[0]! * a[4]! - a[1]! * a[3]!) / det
  ];
  for (let v = 0; v < remap.length; v += 1) {
    const src = remap[v]!;
    for (const semantic of semantics) out.setAttribute(v, semantic, vb.getAttribute(src, semantic) as number[]);
    const [u, w] = uvAt(v);
    out.setAttribute(v, "uv1", [u, w]);
    uvs[v * 2] = Math.min(1, Math.max(0, u)); uvs[v * 2 + 1] = Math.min(1, Math.max(0, w));
    const x = positions[src * 3]!, y = positions[src * 3 + 1]!, z = positions[src * 3 + 2]!;
    worldPositions[v * 3] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
    worldPositions[v * 3 + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
    worldPositions[v * 3 + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
    const nx = normals[src * 3]!, ny = normals[src * 3 + 1]!, nz = normals[src * 3 + 2]!;
    // (M^-1)^T · n, with inv stored column-major as M^-1.
    const wx = inv[0]! * nx + inv[1]! * ny + inv[2]! * nz;
    const wy = inv[3]! * nx + inv[4]! * ny + inv[5]! * nz;
    const wz = inv[6]! * nx + inv[7]! * ny + inv[8]! * nz;
    const l = Math.hypot(wx, wy, wz) || 1;
    worldNormals[v * 3] = wx / l; worldNormals[v * 3 + 1] = wy / l; worldNormals[v * 3 + 2] = wz / l;
  }
  const atlasIndices = Uint32Array.from(atlas.geometry.indices as ArrayLike<number>);
  const geometry = new Geometry(out, new IndexBuffer(atlasIndices, remap.length), "triangles", source.bounds);
  return {
    geometry,
    atlas: { width: atlas.width, height: atlas.height, gutter: atlas.gutter, texelDensity: atlas.texelDensity,
      charts: atlas.charts.map((chart) => ({ ...chart.contentBounds, triangles: chart.triangles })) },
    positions: worldPositions, normals: worldNormals, uvs, indices: atlasIndices
  };
}

/** Start an indirect-only bake job for a prepared target at `samples` rays per texel. */
export function startLightmapBake(prepared: ReturnType<typeof prepareLightmapTarget>, tracer: SceneRayTracer, lights: readonly SceneTraceLight[],
  samples: number, sky: TraceVec3, maxDistance: number): NativeLightmapBake {
  let seed = 0;
  return new NativeLightmapBake({
    atlas: { ...prepared.atlas, uvChannel: 1 },
    mesh: { positions: prepared.positions, normals: prepared.normals, uvs: prepared.uvs, indices: prepared.indices },
    lights: [],
    indirect: (position, normal) => gatherIndirectIrradiance(tracer, lights, position, normal, samples, sky, maxDistance, (seed += 1))
  });
}
