/** Pure math, colour, visibility and transform helpers shared by the 6.4.2 world handlers. */
import { Geometry, IndexBuffer, VertexBuffer, VertexFormat, computeBounds } from "@aura3d/rendering";
import { type AuraColor, type AuraRuntimeNodeHandle, type AuraTransformSpec, type AuraVec3 } from "../../nodes/types.js";
import { runtimeNodeEffectiveVisibility, runtimeNodeQueryState } from "../../runtimeNodeQuerySeam.js";
import { colorToLinearRgba } from "../../colorUtils.js";
import { localMatrixOf } from "../../sceneGraph.js";
import { worldTransformOf } from "../sceneGraph.js";

/* -------------------------------------------------------------------------- */
/* Shared Pure Math, Geometry, Color & Transform Helpers                      */
/* -------------------------------------------------------------------------- */

export const P3N3C4 = new VertexFormat([
  { semantic: "position", components: 3, offset: 0 },
  { semantic: "normal", components: 3, offset: 12 },
  { semantic: "color", components: 4, offset: 24 }
]);

export type Rgb3 = readonly [number, number, number];

export function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

export function clampCount(raw: number | undefined, fallback: number, max: number): number {
  if (raw === undefined || !Number.isFinite(raw)) return Math.min(fallback, max);
  return Math.max(1, Math.min(max, Math.floor(raw)));
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function resolveLinearRgb3(
  input: AuraColor | readonly [number, number, number] | undefined,
  fallback: Rgb3
): Rgb3 {
  if (input === undefined) return fallback;
  if (Array.isArray(input) && input.length >= 3) {
    const r = Number(input[0]), g = Number(input[1]), b = Number(input[2]);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [clamp01(r), clamp01(g), clamp01(b)];
    }
    return fallback;
  }
  if (typeof input === "string" && input.trim().length > 0) {
    try {
      const [r, g, b] = colorToLinearRgba(input);
      return [clamp01(r), clamp01(g), clamp01(b)];
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function nodeLabel(node: { readonly id?: string; readonly name?: string; readonly kind: string }): string {
  return `v64.${node.kind}.${node.id ?? node.name ?? "node"}`;
}

export function isVisible(
  node: { readonly visible?: boolean },
  handle: AuraRuntimeNodeHandle | undefined
): boolean {
  if (handle && "snapshot" in handle) return runtimeNodeEffectiveVisibility(handle);
  return node.visible !== false;
}

export function resolveNodeWorldMatrix(
  node: AuraTransformSpec & { readonly options?: { readonly position?: AuraVec3; readonly rotation?: AuraVec3; readonly scale?: number | AuraVec3 } },
  handle: AuraRuntimeNodeHandle | undefined
): Float32Array {
  if (handle && "snapshot" in handle) {
    const world = runtimeNodeQueryState(handle)?.worldMatrix;
    if (world) return world;
  }
  const flattened = !handle ? worldTransformOf(node)?.matrix : undefined;
  if (flattened) return Float32Array.from(flattened);
  return localMatrixOf(
    {
      ...node,
      position: handle?.position ?? node.position ?? node.options?.position,
      rotation: handle?.rotation ?? node.rotation ?? node.options?.rotation,
      scale: handle?.scale ?? node.scale ?? node.options?.scale
    },
    new Float32Array(16)
  );
}

export function transformPointMat4(m: Float32Array, x: number, y: number, z: number): readonly [number, number, number] {
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
  ];
}

export interface TimeTracker {
  lastSeconds: number | null;
  elapsed: number;
}

/** Converts compiler `time` (milliseconds from renderer loop) into smooth clamped delta seconds. */
export function stepTimeTracker(tracker: TimeTracker, timeMs: number): { readonly dt: number; readonly seconds: number } {
  const rawSeconds = Number.isFinite(timeMs) ? Math.max(0, timeMs / 1000) : tracker.elapsed;
  if (tracker.lastSeconds === null) {
    tracker.lastSeconds = rawSeconds;
    tracker.elapsed = rawSeconds;
    return { dt: 0, seconds: rawSeconds };
  }
  const delta = rawSeconds - tracker.lastSeconds;
  tracker.lastSeconds = rawSeconds;
  const dt = delta > 0 ? Math.min(0.05, delta) : 0;
  tracker.elapsed += dt;
  return { dt, seconds: tracker.elapsed };
}

/** Write column-major T * Rz * Ry * Rx * S matrix into `out[o..o+15]` with zero allocations. */
export function writeMatrixTRS(
  out: Float32Array,
  o: number,
  tx: number, ty: number, tz: number,
  rx: number, ry: number, rz: number,
  sx: number, sy: number, sz: number
): void {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);

  // R = Rz * Ry * Rx
  const r00 = cz * cy;
  const r01 = cz * syr * sxr - szr * cx;
  const r02 = cz * syr * cx + szr * sxr;

  const r10 = szr * cy;
  const r11 = szr * syr * sxr + cz * cx;
  const r12 = szr * syr * cx - cz * sxr;

  const r20 = -syr;
  const r21 = cy * sxr;
  const r22 = cy * cx;

  out[o] = r00 * sx;      out[o + 1] = r10 * sx;  out[o + 2] = r20 * sx;  out[o + 3] = 0;
  out[o + 4] = r01 * sy;  out[o + 5] = r11 * sy;  out[o + 6] = r21 * sy;  out[o + 7] = 0;
  out[o + 8] = r02 * sz;  out[o + 9] = r12 * sz;  out[o + 10] = r22 * sz; out[o + 11] = 0;
  out[o + 12] = tx;       out[o + 13] = ty;       out[o + 14] = tz;       out[o + 15] = 1;
}

/** Write column-major T * R(forward +Z, bank roll) * S matrix into `out[o..o+15]`. */
export function writeMatrixForward(
  out: Float32Array,
  o: number,
  tx: number, ty: number, tz: number,
  vx: number, vy: number, vz: number,
  bankRad: number,
  sx: number, sy: number, sz: number
): void {
  const len = Math.hypot(vx, vy, vz);
  let fx = 0, fy = 0, fz = 1;
  if (len > 1e-5) {
    fx = vx / len;
    fy = vy / len;
    fz = vz / len;
  }
  // Right = normalize(worldUp x forward) so local +Z points along velocity and +Y points up.
  let rx = fz;
  let ry = 0;
  let rz = -fx;
  let rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-4) {
    rx = 1; ry = 0; rz = 0;
    rLen = 1;
  } else {
    rx /= rLen; rz /= rLen;
  }
  // Up = forward x right
  let ux = fy * rz - fz * ry;
  let uy = fz * rx - fx * rz;
  let uz = fx * ry - fy * rx;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen; uy /= uLen; uz /= uLen;

  if (Math.abs(bankRad) > 1e-5) {
    const cb = Math.cos(bankRad), sb = Math.sin(bankRad);
    const nrx = rx * cb + ux * sb;
    const nry = ry * cb + uy * sb;
    const nrz = rz * cb + uz * sb;
    const nux = ux * cb - rx * sb;
    const nuy = uy * cb - ry * sb;
    const nuz = uz * cb - rz * sb;
    rx = nrx; ry = nry; rz = nrz;
    ux = nux; uy = nuy; uz = nuz;
  }

  out[o] = rx * sx;       out[o + 1] = ry * sx;   out[o + 2] = rz * sx;   out[o + 3] = 0;
  out[o + 4] = ux * sy;   out[o + 5] = uy * sy;   out[o + 6] = uz * sy;   out[o + 7] = 0;
  out[o + 8] = fx * sz;   out[o + 9] = fy * sz;   out[o + 10] = fz * sz;  out[o + 11] = 0;
  out[o + 12] = tx;       out[o + 13] = ty;       out[o + 14] = tz;       out[o + 15] = 1;
}

/** Convert row-major 3×4 PCG matrix `[m00,m01,m02,tx, m10,m11,m12,ty, m20,m21,m22,tz]` to column-major 4×4. */
export function writeRowMajor3x4AsColMajor4x4(
  out: Float32Array,
  dstOff: number,
  src: Float32Array,
  srcOff: number,
  extraScale = 1
): void {
  out[dstOff] = src[srcOff]! * extraScale;
  out[dstOff + 1] = src[srcOff + 4]! * extraScale;
  out[dstOff + 2] = src[srcOff + 8]! * extraScale;
  out[dstOff + 3] = 0;

  out[dstOff + 4] = src[srcOff + 1]! * extraScale;
  out[dstOff + 5] = src[srcOff + 5]! * extraScale;
  out[dstOff + 6] = src[srcOff + 9]! * extraScale;
  out[dstOff + 7] = 0;

  out[dstOff + 8] = src[srcOff + 2]! * extraScale;
  out[dstOff + 9] = src[srcOff + 6]! * extraScale;
  out[dstOff + 10] = src[srcOff + 10]! * extraScale;
  out[dstOff + 11] = 0;

  out[dstOff + 12] = src[srcOff + 3]!;
  out[dstOff + 13] = src[srcOff + 7]!;
  out[dstOff + 14] = src[srcOff + 11]!;
  out[dstOff + 15] = 1;
}

export function buildIndexedPbrGeometry(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  indices: ArrayLike<number>,
  colors?: ArrayLike<number>
): Geometry {
  const vertexCount = Math.floor(positions.length / 3);
  const hasColors = colors !== undefined && colors.length >= vertexCount * 4;
  const vb = new VertexBuffer(hasColors ? P3N3C4 : VertexFormat.P3N3, vertexCount);
  for (let i = 0; i < vertexCount; i += 1) {
    const p = i * 3;
    const px = Number.isFinite(positions[p]) ? positions[p]! : 0;
    const py = Number.isFinite(positions[p + 1]) ? positions[p + 1]! : 0;
    const pz = Number.isFinite(positions[p + 2]) ? positions[p + 2]! : 0;
    let nx = Number.isFinite(normals[p]) ? normals[p]! : 0;
    let ny = Number.isFinite(normals[p + 1]) ? normals[p + 1]! : 1;
    let nz = Number.isFinite(normals[p + 2]) ? normals[p + 2]! : 0;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-6) {
      nx /= nLen; ny /= nLen; nz /= nLen;
    } else {
      nx = 0; ny = 1; nz = 0;
    }
    vb.setAttribute(i, "position", [px, py, pz]);
    vb.setAttribute(i, "normal", [nx, ny, nz]);
    if (hasColors) {
      const c = i * 4;
      vb.setAttribute(i, "color", [
        clamp01(colors[c] ?? 1),
        clamp01(colors[c + 1] ?? 1),
        clamp01(colors[c + 2] ?? 1),
        clamp01(colors[c + 3] ?? 1)
      ]);
    }
  }
  const indexArray: number[] = new Array(indices.length);
  for (let i = 0; i < indices.length; i += 1) indexArray[i] = indices[i]!;
  const ib = new IndexBuffer(indexArray, vertexCount);
  const bounds = computeBounds(vb);
  return new Geometry(vb, ib, "triangles", bounds);
}
