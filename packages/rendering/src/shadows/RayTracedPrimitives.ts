/**
 * Ray-traced sun shadows (`shadows.rayTraced`): casters that are not triangle meshes in world space.
 *
 * Points, billboard sprites and lines have no surface of their own: their forward programs expand them on screen. For
 * the sun's visibility each becomes what it looks like to the camera, turned to face the sun, as a world-space quad:
 * - points (`topology: "points"`): a square of the point's on-screen size at its distance from the camera (attenuated
 *   points: `size * 0.5 * viewportHeight / clipW` pixels capped at `u_pointMaxScreen`; plain points: `min(size, 256)`
 *   pixels), with point-coordinate UVs so `u_roundPoints`, `u_pointMap` and `u_billboardMask` cut it like the forward
 *   pass does;
 * - sprites (`u_spriteMode = 1`): the sprite quad (anchor `u_spriteCenter`, rotation `u_spriteRotation`, the model's
 *   x / y scale, multiplied by the view depth when `u_spriteSizeAttenuation` is 0) with the geometry's UVs;
 * - screen-space lines (`SCREEN_SPACE_LINE` format) and GL `lines`: one quad per segment of the line's world width
 *   (`u_lineWidth` in world units, or its pixel width at each endpoint's distance; GL lines are one device pixel),
 *   extended by half a width at square / round caps, with `u = lineDistance` so dashes cut it.
 * A quad lies in the plane through its centre perpendicular to the sun, so its shadow has exactly the on-screen size.
 * The result is regenerated (and its BLAS refitted) when the sun turns, the camera moves or the caster changes.
 */

import type { RenderItem } from "../contracts/renderItem";
import { readCasterAttribute } from "./RayTracedGeometry";

/** Camera facts the on-screen size of points, sprites and pixel-wide lines depends on. */
export interface TraceView {
  /** World-to-view matrix (column-major). */
  readonly viewMatrix: ArrayLike<number>;
  /** True for an orthographic projection. */
  readonly orthographic: boolean;
  /** `1 / projection[5]`: tan(fovY / 2) for perspective, the half view height for orthographic. */
  readonly halfHeight: number;
  /** Render target height in device pixels. */
  readonly viewportHeight: number;
}

/** Flat world-space mesh with per-corner (u, v, alpha) records. */
export interface FlatPrimitiveMesh {
  /** 9 floats per triangle. */
  readonly triangles: Float32Array;
  /** 9 floats per triangle: (u, v, alpha) per corner. */
  readonly records: Float32Array;
  readonly triangleCount: number;
}

export type PrimitiveKind = "points" | "sprite" | "screen-line" | "gl-lines";

/** Which non-mesh primitive an item draws, or null for an ordinary triangle mesh. */
export function primitiveKindOf(item: RenderItem): PrimitiveKind | null {
  const geometry = item.geometry;
  if (geometry.topology === "points" || pointQuadGeometry(item)) return "points";
  if (geometry.topology === "lines") return "gl-lines";
  if (geometry.vertexBuffer.format.hasAttribute("lineStart")) return "screen-line";
  if (item.material?.getParameter?.("u_spriteMode") === 1) return "sprite";
  return null;
}

/**
 * Points expanded into quads by the engine (`u_pointQuad = 1`): triangle geometry with four copies of each point's
 * centre (`pointQuads`), corners chosen in the vertex stage. Traced as points.
 */
function pointQuadGeometry(item: RenderItem): boolean {
  return item.geometry.topology === "triangles" && item.material?.getParameter?.("u_pointQuad") === 1;
}

/** Point centres a points caster draws: vertex ids of a point list, or every fourth vertex of an expanded-quad one. */
export function pointElements(item: RenderItem, vertexCount: number): number[] {
  if (!pointQuadGeometry(item)) return drawElements(item, vertexCount);
  const range = item.drawRange;
  const quads = Math.floor((range ? range.count : (item.geometry.indexBuffer?.count ?? vertexCount * 1.5)) / 6);
  const first = range ? Math.floor(range.start / 6) : 0;
  const out: number[] = [];
  for (let q = first; q < first + quads && q * 4 < vertexCount; q += 1) out.push(q * 4);
  return out;
}

/** True when the primitive's world size depends on the camera (then it is regenerated when the camera moves). */
export function primitiveViewDependent(item: RenderItem, kind: PrimitiveKind): boolean {
  const number = (name: string, fallback: number): number => {
    const value = item.material?.getParameter?.(name);
    return typeof value === "number" ? value : fallback;
  };
  if (kind === "points" || kind === "gl-lines") return true;
  if (kind === "screen-line") return number("u_lineWorldUnits", 0) < 0.5;
  return number("u_spriteSizeAttenuation", 1) < 0.5;
}

function mul(m: ArrayLike<number>, x: number, y: number, z: number): [number, number, number] {
  return [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!];
}

/** World size of one device pixel at world point `p` (0 when the point is behind a perspective camera). */
export function worldPerPixel(view: TraceView, p: readonly number[]): number {
  if (view.orthographic) return 2 * view.halfHeight / Math.max(1, view.viewportHeight);
  const m = view.viewMatrix;
  const depth = -(m[2]! * p[0]! + m[6]! * p[1]! + m[10]! * p[2]! + m[14]!);
  return depth > 0 ? 2 * depth * view.halfHeight / Math.max(1, view.viewportHeight) : 0;
}

/** Orthonormal (tangent, bitangent) perpendicular to the unit `sun`, the same frame the trace shader jitters in. */
export function sunBasis(sun: readonly number[]): { t: [number, number, number]; b: [number, number, number] } {
  const [sx, sy, sz] = sun as [number, number, number];
  const up = Math.abs(sy) < 0.99 ? [0, 1, 0] : [1, 0, 0];
  let t: [number, number, number] = [sy * up[2]! - sz * up[1]!, sz * up[0]! - sx * up[2]!, sx * up[1]! - sy * up[0]!];
  const l = Math.hypot(...t) || 1;
  t = [t[0] / l, t[1] / l, t[2] / l];
  const b: [number, number, number] = [sy * t[2] - sz * t[1], sz * t[0] - sx * t[2], sx * t[1] - sy * t[0]];
  return { t, b };
}

class Writer {
  readonly triangles: number[] = [];
  readonly records: number[] = [];
  quad(corners: readonly (readonly number[])[], uvs: readonly (readonly number[])[], alphas: readonly number[]): void {
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]] as const) {
      for (const k of [a, b, c]) {
        this.triangles.push(corners[k]![0]!, corners[k]![1]!, corners[k]![2]!);
        this.records.push(uvs[k]![0]!, uvs[k]![1]!, alphas[k]!);
      }
    }
  }
  done(): FlatPrimitiveMesh {
    return { triangles: Float32Array.from(this.triangles), records: Float32Array.from(this.records), triangleCount: this.triangles.length / 9 };
  }
}

function drawElements(item: RenderItem, count: number): number[] {
  const index = item.geometry.indexBuffer;
  const elements = index ? index.count : count;
  const range = item.drawRange;
  const first = range ? Math.max(0, Math.min(elements, range.start)) : 0;
  const n = range ? Math.max(0, Math.min(elements - first, range.count)) : elements - first;
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) out.push(index ? index.data[first + i]! : first + i);
  return out;
}

/** The item's world matrices (model x instance x geometry), one per instance. */
export type WorldMatrices = readonly ArrayLike<number>[];

/**
 * World-space sun-facing quads of a point, sprite or line caster. `maxQuads` bounds a point cloud: past it the points
 * are subsampled evenly and each kept point's quad grows by `sqrt(n / kept)` so the cloud keeps its covered area.
 */
export function buildPrimitiveMesh(item: RenderItem, kind: PrimitiveKind, worlds: WorldMatrices, sun: readonly number[], view: TraceView | null,
  device: object, frameIndex: number, vertexAlpha: boolean, maxQuads = Infinity): FlatPrimitiveMesh | null {
  const positions = readCasterAttribute(item, "position", 3, device, frameIndex);
  if (!positions) return null;
  const colors = vertexAlpha ? readCasterAttribute(item, "color", 4, device, frameIndex) : null;
  const alphaOf = (v: number): number => colors ? colors.values[v * 4 + 3]! : 1;
  const number = (name: string, fallback: number): number => {
    const value = item.material?.getParameter?.(name);
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
  };
  const { t, b } = sunBasis(sun);
  const pixel = (p: readonly number[]): number => view ? worldPerPixel(view, p) : 0;
  const out = new Writer();
  const vertexCount = item.geometry.getAttributeBuffer("position").vertexCount;
  if (kind === "points") {
    const size = number("u_pointSize", 7);
    const attenuated = number("u_pointSizeAttenuation", 0) > 0.5;
    const maxScreen = number("u_pointMaxScreen", 0);
    const elements = pointElements(item, vertexCount);
    const total = elements.length * worlds.length;
    const keep = Math.min(total, Math.max(1, Math.floor(maxQuads)));
    const step = total / keep;
    const grow = Math.sqrt(total / keep);
    for (let k = 0; k < keep; k += 1) {
      const flat = Math.min(total - 1, Math.floor(k * step));
      const world = worlds[Math.floor(flat / elements.length)]!;
      const v = elements[flat % elements.length]!;
      const c = mul(world, positions.values[v * 3]!, positions.values[v * 3 + 1]!, positions.values[v * 3 + 2]!);
      const wpp = pixel(c);
      if (!(wpp > 0)) continue;
      let pixels: number;
      if (attenuated) {
        // clipW = view depth (perspective) or 1 (orthographic); worldPerPixel already carries the same depth.
        const depth = view!.orthographic ? 1 : wpp * view!.viewportHeight / (2 * view!.halfHeight);
        pixels = size * 0.5 * view!.viewportHeight / Math.max(depth, 1e-3);
        if (maxScreen > 0) pixels = Math.min(pixels, maxScreen * view!.viewportHeight);
      } else {
        pixels = Math.min(Math.max(size, 1), 256);
      }
      const r = 0.5 * pixels * wpp * grow;
      const corner = (x: number, y: number) => [c[0] + (t[0] * x + b[0] * y) * r, c[1] + (t[1] * x + b[1] * y) * r, c[2] + (t[2] * x + b[2] * y) * r];
      const a = alphaOf(v);
      // gl_PointCoord: origin top-left, y down.
      out.quad([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)], [[0, 1], [1, 1], [1, 0], [0, 0]], [a, a, a, a]);
    }
    return out.done();
  }
  if (kind === "sprite") {
    const uvs = readCasterAttribute(item, "uv", 2, device, frameIndex);
    const centerValue = item.material?.getParameter?.("u_spriteCenter") as ArrayLike<number> | undefined;
    const center = centerValue && centerValue.length === 2 ? [Number(centerValue[0]), Number(centerValue[1])] : [0.5, 0.5];
    const rotation = number("u_spriteRotation", 0);
    const attenuation = number("u_spriteSizeAttenuation", 1);
    const cos = Math.cos(rotation), sin = Math.sin(rotation);
    const elements = drawElements(item, vertexCount);
    for (const world of worlds) {
      const origin = [world[12]!, world[13]!, world[14]!];
      let sx = Math.hypot(world[0]!, world[1]!, world[2]!), sy = Math.hypot(world[4]!, world[5]!, world[6]!);
      if (attenuation < 0.5 && view && !view.orthographic) {
        const m = view.viewMatrix;
        const depth = -(m[2]! * origin[0]! + m[6]! * origin[1]! + m[10]! * origin[2]! + m[14]!);
        sx *= depth; sy *= depth;
      }
      for (let i = 0; i + 2 < elements.length; i += 3) {
        const corners: number[][] = [], cornerUvs: number[][] = [], alphas: number[] = [];
        for (let k = 0; k < 3; k += 1) {
          const v = elements[i + k]!;
          const ax = (positions.values[v * 3]! - (center[0]! - 0.5)) * sx;
          const ay = (positions.values[v * 3 + 1]! - (center[1]! - 0.5)) * sy;
          const x = cos * ax - sin * ay, y = sin * ax + cos * ay;
          corners.push([origin[0]! + t[0] * x + b[0] * y, origin[1]! + t[1] * x + b[1] * y, origin[2]! + t[2] * x + b[2] * y]);
          cornerUvs.push(uvs ? [uvs.values[v * 2]!, uvs.values[v * 2 + 1]!] : [0, 0]);
          alphas.push(alphaOf(v));
        }
        for (let k = 0; k < 3; k += 1) {
          out.triangles.push(...corners[k]!);
          out.records.push(cornerUvs[k]![0]!, cornerUvs[k]![1]!, alphas[k]!);
        }
      }
    }
    return out.done();
  }
  // Lines.
  const segments: { s: number[]; e: number[]; ds: number; de: number; as: number; ae: number }[] = [];
  if (kind === "screen-line") {
    const starts = readCasterAttribute(item, "lineStart", 3, device, frameIndex);
    const ends = readCasterAttribute(item, "lineEnd", 3, device, frameIndex);
    const distances = readCasterAttribute(item, "lineDistance", 1, device, frameIndex);
    const other = readCasterAttribute(item, "custom:lineOtherDistance", 1, device, frameIndex);
    const otherColors = readCasterAttribute(item, "custom:lineOtherColor", 4, device, frameIndex);
    const lineColors = readCasterAttribute(item, "color", 4, device, frameIndex);
    if (!starts || !ends) return null;
    const range = item.drawRange;
    const quads = Math.floor((range ? range.count : (item.geometry.indexBuffer?.count ?? vertexCount)) / 6);
    const first = range ? Math.floor(range.start / 6) : 0;
    for (let q = first; q < first + quads && q * 4 < vertexCount; q += 1) {
      const v = q * 4; // corner 0: along 0 at the start
      segments.push({
        s: [starts.values[v * 3]!, starts.values[v * 3 + 1]!, starts.values[v * 3 + 2]!],
        e: [ends.values[v * 3]!, ends.values[v * 3 + 1]!, ends.values[v * 3 + 2]!],
        ds: distances?.values[v] ?? 0, de: other?.values[v] ?? 0,
        as: lineColors ? lineColors.values[v * 4 + 3]! : 1, ae: otherColors ? otherColors.values[v * 4 + 3]! : 1
      });
    }
  } else {
    const elements = drawElements(item, vertexCount);
    let distance = 0;
    for (let i = 0; i + 1 < elements.length; i += 2) {
      const a = elements[i]!, c = elements[i + 1]!;
      const s = [positions.values[a * 3]!, positions.values[a * 3 + 1]!, positions.values[a * 3 + 2]!];
      const e = [positions.values[c * 3]!, positions.values[c * 3 + 1]!, positions.values[c * 3 + 2]!];
      const length = Math.hypot(e[0]! - s[0]!, e[1]! - s[1]!, e[2]! - s[2]!);
      segments.push({ s, e, ds: distance, de: distance + length, as: alphaOf(a), ae: alphaOf(c) });
      distance += length;
    }
  }
  const worldUnits = kind === "screen-line" && number("u_lineWorldUnits", 0) > 0.5;
  const width = kind === "screen-line" ? number("u_lineWidth", 1) : 1;
  const pixelRatio = kind === "screen-line" ? number("u_linePixelRatio", 1) : 1;
  const caps = kind === "screen-line" && (number("u_lineSquareCaps", 0) > 0.5 || number("u_lineRoundCaps", 0) > 0.5);
  for (const world of worlds) {
    for (const segment of segments) {
      const s = mul(world, segment.s[0]!, segment.s[1]!, segment.s[2]!);
      const e = mul(world, segment.e[0]!, segment.e[1]!, segment.e[2]!);
      const hs = worldUnits ? width / 2 : 0.5 * width * pixelRatio * pixel(s);
      const he = worldUnits ? width / 2 : 0.5 * width * pixelRatio * pixel(e);
      if (!(hs > 0) && !(he > 0)) continue;
      let d = [e[0] - s[0], e[1] - s[1], e[2] - s[2]];
      const length = Math.hypot(d[0]!, d[1]!, d[2]!);
      d = length > 1e-9 ? d.map((x) => x / length) : [t[0], t[1], t[2]];
      let side = [d[1]! * sun[2]! - d[2]! * sun[1]!, d[2]! * sun[0]! - d[0]! * sun[2]!, d[0]! * sun[1]! - d[1]! * sun[0]!];
      const sideLength = Math.hypot(side[0]!, side[1]!, side[2]!);
      // A segment along the sun shadows a point: give it the width across `t`.
      side = sideLength > 1e-6 ? side.map((x) => x / sideLength) : [t[0], t[1], t[2]];
      const ss = caps ? s.map((x, k) => x - d[k]! * hs) : s;
      const ee = caps ? e.map((x, k) => x + d[k]! * he) : e;
      const corner = (p: readonly number[], h: number, sign: number) => [p[0]! + side[0]! * h * sign, p[1]! + side[1]! * h * sign, p[2]! + side[2]! * h * sign];
      out.quad([corner(ss, hs, -1), corner(ss, hs, 1), corner(ee, he, 1), corner(ee, he, -1)],
        [[segment.ds, 0], [segment.ds, 1], [segment.de, 1], [segment.de, 0]], [segment.as, segment.as, segment.ae, segment.ae]);
    }
  }
  return out.done();
}
