/**
 * WP-2 — Static GPU Instance Batch Cache (`StaticInstanceBatch`).
 *
 * Packs static per-instance TRS matrices and optional linear sRGB colors into
 * contiguous `Float32Array` buffers, precomputes a tight world-space AABB, and
 * uploads GPU vertex buffers ONCE per `(device, device.generation, sourceRevision)`.
 *
 * On camera-only frames (`sourceRevision` unchanged), repeat lookups are O(1)
 * with zero allocations, zero color-string parsing, zero matrix re-packing,
 * zero AABB re-scanning, and zero GPU buffer uploads.
 */

import { srgbToLinearChannel } from "../ColorManagement";
import type { BufferUsage, BufferUsageHint, RenderBuffer } from "../RenderDevice";

/** Shared cross-package symbol already recognized by ForwardPass for static matrices. */
export const STATIC_INSTANCE_TRANSFORMS_SYMBOL = Symbol.for("aura3d.staticInstanceTransforms");
/** Cross-package symbol attaching a StaticInstanceBatch descriptor onto a packed buffer or item. */
export const STATIC_INSTANCE_BATCH_SYMBOL = Symbol.for("aura3d.staticInstanceBatch");
/** Cross-package symbol recording the monotonic source revision on a packed buffer or item. */
export const STATIC_INSTANCE_REVISION_SYMBOL = Symbol.for("aura3d.staticInstanceRevision");

export interface StaticInstanceTransformSpec {
  readonly position?: readonly [number, number, number];
  readonly rotation?: readonly [number, number, number];
  readonly scale?: number | readonly [number, number, number];
  readonly quaternion?: readonly [number, number, number, number];
  readonly pivot?: readonly [number, number, number];
}

export type StaticInstanceColorInput =
  | string
  | number
  | readonly [number, number, number]
  | readonly [number, number, number, number];

export interface StaticInstanceBounds {
  readonly min: ArrayLike<number>;
  readonly max: ArrayLike<number>;
}

/** Minimal device subset required to allocate and upload static instance GPU buffers. */
export interface StaticInstanceGpuDevice {
  readonly generation?: number;
  createBuffer(
    usage: BufferUsage,
    byteLength: number,
    initialData?: ArrayBufferView,
    usageHint?: BufferUsageHint
  ): RenderBuffer;
  updateBuffer(buffer: RenderBuffer, byteOffset: number, data: ArrayBufferView): void;
}

export interface StaticInstanceGpuBinding {
  readonly matrixBuffer: RenderBuffer;
  readonly colorBuffer?: RenderBuffer;
  readonly uploaded: boolean;
}

/**
 * PRD 6.1.3 §3.2 `StaticInstanceBatch` contract.
 * Immutable per `sourceRevision`: CPU arrays, world AABB, and GPU buffers are built ONCE.
 */
export interface StaticInstanceBatch {
  readonly batchId: string;
  readonly instanceCount: number;
  readonly sourceRevision: number;
  readonly matrices: Float32Array;
  readonly colors?: Float32Array;
  readonly matrixBuffer: unknown;
  readonly colorBuffer?: unknown;
  readonly worldBoundsMin: Float32Array;
  readonly worldBoundsMax: Float32Array;
  readonly hasColors: boolean;
  readonly disposed: boolean;
  readonly packCount: number;
  readonly uploadCount: number;
  ensureGpuBuffers(device: StaticInstanceGpuDevice): StaticInstanceGpuBinding;
  dispose(): void;
}

export interface StaticInstanceBatchBuildOptions {
  readonly batchId?: string;
  readonly sourceRevision?: number;
  readonly transforms: Float32Array | readonly StaticInstanceTransformSpec[];
  readonly colors?: Float32Array | readonly StaticInstanceColorInput[];
  /** Node primitive size folded into each instance matrix (`T · R · S(scale ⊙ nodeSize)`). */
  readonly nodeSize?: number | readonly [number, number, number];
  /** Optional geometry local-space bounds (defaults to unit cube `[-0.5, 0.5]^3`). */
  readonly localBounds?: StaticInstanceBounds;
  /** Optional parent/node model matrix applied to the world AABB (defaults to identity). */
  readonly modelMatrix?: ArrayLike<number>;
  /** Optional fallback color parser returning linear RGBA `[r, g, b, a]` for non-fast-path CSS forms. */
  readonly colorParser?: (color: string | number) => readonly [number, number, number, number];
}

const DEFAULT_LOCAL_BOUNDS: StaticInstanceBounds = {
  min: [-0.5, -0.5, -0.5],
  max: [0.5, 0.5, 0.5]
};

// Precomputed exact piecewise sRGB byte [0..255] -> linear float64 table (bit-exact with srgbToLinearChannel).
const SRGB_BYTE_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i += 1) {
  SRGB_BYTE_TO_LINEAR[i] = srgbToLinearChannel(i / 255);
}

let nextStaticBatchOrdinal = 1;

function resolveNodeSize(size: number | readonly [number, number, number] | undefined): readonly [number, number, number] {
  if (size === undefined) return [1, 1, 1];
  if (typeof size === "number") return [size, size, size];
  return [size[0] ?? 1, size[1] ?? 1, size[2] ?? 1];
}

function hexNibble(code: number): number {
  if (code >= 48 && code <= 57) return code - 48; // '0'-'9'
  if (code >= 65 && code <= 70) return code - 55; // 'A'-'F'
  if (code >= 97 && code <= 102) return code - 87; // 'a'-'f'
  return -1;
}

function parseColorChannelToken(token: string, scalePercent: number): number {
  if (token === "none") return 0;
  if (token.endsWith("%")) {
    const n = Number(token.slice(0, -1));
    return Number.isFinite(n) ? (n / 100) * scalePercent : Number.NaN;
  }
  const n = Number(token);
  return Number.isFinite(n) ? n : Number.NaN;
}

/**
 * Allocation-minimal fast-path linear RGBA parser for the common instanced color formats:
 * - `color(srgb-linear r g b)` / `color(srgb-linear r g b / a)` (used by forest canopies & rocks)
 * - `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`
 * - `0xRRGGBB`, `0xRRGGBBAA`
 * - `[r, g, b]` / `[r, g, b, a]` numeric tuples (assumed linear RGBA)
 * Falls back to `fallbackParser` (or built-in `rgb()`/`hsl()` parsing) for all other CSS forms.
 */
export function writeFastLinearColor(
  color: StaticInstanceColorInput,
  out: Float32Array,
  offset: number,
  fallbackParser?: (color: string | number) => readonly [number, number, number, number]
): void {
  if (typeof color === "number") {
    if (!Number.isFinite(color) || color < 0) {
      throw new RangeError(`StaticInstanceBatch: invalid numeric color ${String(color)}`);
    }
    const v = color >>> 0;
    if (color > 0xffffff) {
      out[offset] = SRGB_BYTE_TO_LINEAR[(v >>> 24) & 0xff]!;
      out[offset + 1] = SRGB_BYTE_TO_LINEAR[(v >>> 16) & 0xff]!;
      out[offset + 2] = SRGB_BYTE_TO_LINEAR[(v >>> 8) & 0xff]!;
      out[offset + 3] = (v & 0xff) / 255;
    } else {
      out[offset] = SRGB_BYTE_TO_LINEAR[(v >>> 16) & 0xff]!;
      out[offset + 1] = SRGB_BYTE_TO_LINEAR[(v >>> 8) & 0xff]!;
      out[offset + 2] = SRGB_BYTE_TO_LINEAR[v & 0xff]!;
      out[offset + 3] = 1;
    }
    return;
  }

  if (typeof color !== "string") {
    const r = color[0]!;
    const g = color[1]!;
    const b = color[2]!;
    const a = color.length >= 4 ? (color[3] ?? 1) : 1;
    if (!Number.isFinite(r + g + b + a)) {
      throw new RangeError("StaticInstanceBatch: non-finite color tuple");
    }
    out[offset] = r;
    out[offset + 1] = g;
    out[offset + 2] = b;
    out[offset + 3] = a;
    return;
  }

  const trimmed = color.trim();
  const len = trimmed.length;

  // Fast path 1: hex strings `#rrggbb`, `#rgb`, `#rrggbbaa`, `#rgba`
  if (len > 0 && trimmed.charCodeAt(0) === 35 /* '#' */) {
    if (len === 7) {
      const r0 = hexNibble(trimmed.charCodeAt(1)), r1 = hexNibble(trimmed.charCodeAt(2));
      const g0 = hexNibble(trimmed.charCodeAt(3)), g1 = hexNibble(trimmed.charCodeAt(4));
      const b0 = hexNibble(trimmed.charCodeAt(5)), b1 = hexNibble(trimmed.charCodeAt(6));
      if ((r0 | r1 | g0 | g1 | b0 | b1) >= 0) {
        out[offset] = SRGB_BYTE_TO_LINEAR[(r0 << 4) | r1]!;
        out[offset + 1] = SRGB_BYTE_TO_LINEAR[(g0 << 4) | g1]!;
        out[offset + 2] = SRGB_BYTE_TO_LINEAR[(b0 << 4) | b1]!;
        out[offset + 3] = 1;
        return;
      }
    } else if (len === 4) {
      const r = hexNibble(trimmed.charCodeAt(1));
      const g = hexNibble(trimmed.charCodeAt(2));
      const b = hexNibble(trimmed.charCodeAt(3));
      if ((r | g | b) >= 0) {
        out[offset] = SRGB_BYTE_TO_LINEAR[(r << 4) | r]!;
        out[offset + 1] = SRGB_BYTE_TO_LINEAR[(g << 4) | g]!;
        out[offset + 2] = SRGB_BYTE_TO_LINEAR[(b << 4) | b]!;
        out[offset + 3] = 1;
        return;
      }
    } else if (len === 9) {
      const r0 = hexNibble(trimmed.charCodeAt(1)), r1 = hexNibble(trimmed.charCodeAt(2));
      const g0 = hexNibble(trimmed.charCodeAt(3)), g1 = hexNibble(trimmed.charCodeAt(4));
      const b0 = hexNibble(trimmed.charCodeAt(5)), b1 = hexNibble(trimmed.charCodeAt(6));
      const a0 = hexNibble(trimmed.charCodeAt(7)), a1 = hexNibble(trimmed.charCodeAt(8));
      if ((r0 | r1 | g0 | g1 | b0 | b1 | a0 | a1) >= 0) {
        out[offset] = SRGB_BYTE_TO_LINEAR[(r0 << 4) | r1]!;
        out[offset + 1] = SRGB_BYTE_TO_LINEAR[(g0 << 4) | g1]!;
        out[offset + 2] = SRGB_BYTE_TO_LINEAR[(b0 << 4) | b1]!;
        out[offset + 3] = ((a0 << 4) | a1) / 255;
        return;
      }
    } else if (len === 5) {
      const r = hexNibble(trimmed.charCodeAt(1));
      const g = hexNibble(trimmed.charCodeAt(2));
      const b = hexNibble(trimmed.charCodeAt(3));
      const a = hexNibble(trimmed.charCodeAt(4));
      if ((r | g | b | a) >= 0) {
        out[offset] = SRGB_BYTE_TO_LINEAR[(r << 4) | r]!;
        out[offset + 1] = SRGB_BYTE_TO_LINEAR[(g << 4) | g]!;
        out[offset + 2] = SRGB_BYTE_TO_LINEAR[(b << 4) | b]!;
        out[offset + 3] = ((a << 4) | a) / 255;
        return;
      }
    }
  }

  // Fast path 2: `color(srgb-linear r g b)` / `color(srgb-linear r g b / a)`
  if (len > 18 && trimmed.charCodeAt(len - 1) === 41 /* ')' */) {
    const prefix = trimmed.slice(0, 18);
    if (prefix === "color(srgb-linear " || prefix.toLowerCase() === "color(srgb-linear ") {
      let pos = 18;
      const end = len - 1;
      const nextToken = (): string | null => {
        while (pos < end && trimmed.charCodeAt(pos) <= 32) pos += 1;
        if (pos >= end) return null;
        if (trimmed.charCodeAt(pos) === 47 /* '/' */) {
          pos += 1;
          return "/";
        }
        const start = pos;
        while (pos < end) {
          const ch = trimmed.charCodeAt(pos);
          if (ch <= 32 || ch === 47) break;
          pos += 1;
        }
        return trimmed.slice(start, pos);
      };
      const t0 = nextToken();
      const t1 = nextToken();
      const t2 = nextToken();
      const t3 = nextToken();
      if (t0 !== null && t1 !== null && t2 !== null) {
        const r = parseColorChannelToken(t0, 1);
        const g = parseColorChannelToken(t1, 1);
        const b = parseColorChannelToken(t2, 1);
        let a = 1;
        let ok = Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b);
        if (ok && t3 !== null) {
          if (t3 === "/") {
            const ta = nextToken();
            const extra = nextToken();
            if (ta !== null && extra === null) {
              const parsedA = parseColorChannelToken(ta, 1);
              ok = Number.isFinite(parsedA);
              a = Math.max(0, Math.min(1, parsedA));
            } else {
              ok = false;
            }
          } else {
            ok = false;
          }
        }
        if (ok) {
          out[offset] = r;
          out[offset + 1] = g;
          out[offset + 2] = b;
          out[offset + 3] = a;
          return;
        }
      }
    }
  }

  if (fallbackParser) {
    const rgba = fallbackParser(color);
    out[offset] = rgba[0];
    out[offset + 1] = rgba[1];
    out[offset + 2] = rgba[2];
    out[offset + 3] = rgba[3];
    return;
  }

  // Built-in minimal `rgb(...)` / `rgba(...)` fallback when no external parser is supplied.
  if ((trimmed.startsWith("rgb(") || trimmed.startsWith("rgba(")) && trimmed.endsWith(")")) {
    const body = trimmed.slice(trimmed.indexOf("(") + 1, -1).trim();
    const parts = body.includes(",") ? body.split(",") : body.replace("/", " ").split(/\s+/);
    if (parts.length === 3 || parts.length === 4) {
      const r = parseColorChannelToken(parts[0]!.trim(), 255) / 255;
      const g = parseColorChannelToken(parts[1]!.trim(), 255) / 255;
      const b = parseColorChannelToken(parts[2]!.trim(), 255) / 255;
      const a = parts.length === 4 ? parseColorChannelToken(parts[3]!.trim(), 1) : 1;
      if (Number.isFinite(r + g + b + a)) {
        out[offset] = srgbToLinearChannel(Math.max(0, Math.min(1, r)));
        out[offset + 1] = srgbToLinearChannel(Math.max(0, Math.min(1, g)));
        out[offset + 2] = srgbToLinearChannel(Math.max(0, Math.min(1, b)));
        out[offset + 3] = Math.max(0, Math.min(1, a));
        return;
      }
    }
  }

  throw new RangeError(`StaticInstanceBatch: unsupported color format "${trimmed}" (supply colorParser for full CSS syntax)`);
}

/**
 * Pack TRS instance specs (or pre-packed `Float32Array` matrices) into a single
 * column-major `Float32Array(count * 16)` with ZERO per-instance heap allocations.
 * Rotation order matches `sceneMath.ts:rotationXYZ` (`Rz · Ry · Rx`), and `nodeSize`
 * folds identically as `T · R · S(scale ⊙ nodeSize)`.
 */
export function packStaticInstanceTransforms(
  transforms: Float32Array | readonly StaticInstanceTransformSpec[],
  nodeSize?: number | readonly [number, number, number]
): Float32Array {
  const [bsx, bsy, bsz] = resolveNodeSize(nodeSize);
  if (transforms instanceof Float32Array) {
    if (transforms.length % 16 !== 0) {
      throw new RangeError(`StaticInstanceBatch: matrix array length must be a multiple of 16, got ${transforms.length}`);
    }
    const unitSize = bsx === 1 && bsy === 1 && bsz === 1;
    const out = new Float32Array(transforms.length);
    if (unitSize) {
      for (let i = 0; i < transforms.length; i += 1) {
        const v = transforms[i]!;
        if (!Number.isFinite(v)) throw new RangeError(`StaticInstanceBatch: non-finite matrix scalar at index ${i}`);
        out[i] = v;
      }
    } else {
      for (let o = 0; o < transforms.length; o += 16) {
        const m0 = transforms[o]!, m1 = transforms[o + 1]!, m2 = transforms[o + 2]!, m3 = transforms[o + 3]!;
        const m4 = transforms[o + 4]!, m5 = transforms[o + 5]!, m6 = transforms[o + 6]!, m7 = transforms[o + 7]!;
        const m8 = transforms[o + 8]!, m9 = transforms[o + 9]!, m10 = transforms[o + 10]!, m11 = transforms[o + 11]!;
        const m12 = transforms[o + 12]!, m13 = transforms[o + 13]!, m14 = transforms[o + 14]!, m15 = transforms[o + 15]!;
        if (!Number.isFinite(m0 + m1 + m2 + m3 + m4 + m5 + m6 + m7 + m8 + m9 + m10 + m11 + m12 + m13 + m14 + m15)) {
          throw new RangeError(`StaticInstanceBatch: non-finite matrix at instance ${o / 16}`);
        }
        out[o] = m0 * bsx; out[o + 1] = m1 * bsx; out[o + 2] = m2 * bsx; out[o + 3] = m3;
        out[o + 4] = m4 * bsy; out[o + 5] = m5 * bsy; out[o + 6] = m6 * bsy; out[o + 7] = m7;
        out[o + 8] = m8 * bsz; out[o + 9] = m9 * bsz; out[o + 10] = m10 * bsz; out[o + 11] = m11;
        out[o + 12] = m12; out[o + 13] = m13; out[o + 14] = m14; out[o + 15] = m15;
      }
    }
    return markPackedStaticMatrices(out);
  }

  const count = transforms.length;
  const out = new Float32Array(count * 16);
  for (let i = 0; i < count; i += 1) {
    const t = transforms[i]!;
    const p = t.position;
    const px = p ? p[0] : 0;
    const py = p ? p[1] : 0;
    const pz = p ? p[2] : 0;

    const sc = t.scale;
    let scx: number, scy: number, scz: number;
    if (sc === undefined) {
      scx = 1; scy = 1; scz = 1;
    } else if (typeof sc === "number") {
      scx = sc; scy = sc; scz = sc;
    } else {
      scx = sc[0]; scy = sc[1]; scz = sc[2];
    }
    const sx = scx * bsx;
    const sy = scy * bsy;
    const sz = scz * bsz;

    let r00: number, r10: number, r20: number;
    let r01: number, r11: number, r21: number;
    let r02: number, r12: number, r22: number;

    const q = t.quaternion;
    if (q !== undefined) {
      const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
      const x = q[0] / len, y = q[1] / len, z = q[2] / len, w = q[3] / len;
      const xx = x * x, yy = y * y, zz = z * z;
      const xy = x * y, xz = x * z, yz = y * z;
      const wx = w * x, wy = w * y, wz = w * z;
      r00 = 1 - 2 * (yy + zz); r10 = 2 * (xy + wz); r20 = 2 * (xz - wy);
      r01 = 2 * (xy - wz); r11 = 1 - 2 * (xx + zz); r21 = 2 * (yz + wx);
      r02 = 2 * (xz + wy); r12 = 2 * (yz - wx); r22 = 1 - 2 * (xx + yy);
    } else {
      const rot = t.rotation;
      if (rot === undefined || (rot[0] === 0 && rot[1] === 0 && rot[2] === 0)) {
        r00 = 1; r10 = 0; r20 = 0;
        r01 = 0; r11 = 1; r21 = 0;
        r02 = 0; r12 = 0; r22 = 1;
      } else if (rot[0] === 0 && rot[2] === 0) {
        // Common Y-yaw-only fast path (trees, rocks, props): skips 4 trig calls.
        const cy = Math.cos(rot[1]);
        const siny = Math.sin(rot[1]);
        r00 = cy; r10 = 0; r20 = -siny;
        r01 = 0; r11 = 1; r21 = 0;
        r02 = siny; r12 = 0; r22 = cy;
      } else {
        // Exact R = Rz * Ry * Rx matching sceneMath.ts:rotationXYZ.
        const cx = Math.cos(rot[0]), sinx = Math.sin(rot[0]);
        const cy = Math.cos(rot[1]), siny = Math.sin(rot[1]);
        const cz = Math.cos(rot[2]), sinz = Math.sin(rot[2]);
        r00 = cz * cy;
        r10 = sinz * cy;
        r20 = -siny;
        r01 = cz * siny * sinx - sinz * cx;
        r11 = sinz * siny * sinx + cz * cx;
        r21 = cy * sinx;
        r02 = cz * siny * cx + sinz * sinx;
        r12 = sinz * siny * cx - cz * sinx;
        r22 = cy * cx;
      }
    }

    let tx = px;
    let ty = py;
    let tz = pz;
    const pivot = t.pivot;
    if (pivot !== undefined && (pivot[0] !== 0 || pivot[1] !== 0 || pivot[2] !== 0)) {
      const pvx = pivot[0] * scx;
      const pvy = pivot[1] * scy;
      const pvz = pivot[2] * scz;
      tx += pivot[0] - (r00 * pvx + r01 * pvy + r02 * pvz);
      ty += pivot[1] - (r10 * pvx + r11 * pvy + r12 * pvz);
      tz += pivot[2] - (r20 * pvx + r21 * pvy + r22 * pvz);
    }

    if (!Number.isFinite(r00 + r10 + r20 + r01 + r11 + r21 + r02 + r12 + r22 + sx + sy + sz + tx + ty + tz)) {
      throw new RangeError(`StaticInstanceBatch: non-finite transform at instance ${i}`);
    }

    const o = i * 16;
    out[o] = r00 * sx;
    out[o + 1] = r10 * sx;
    out[o + 2] = r20 * sx;
    out[o + 3] = 0;
    out[o + 4] = r01 * sy;
    out[o + 5] = r11 * sy;
    out[o + 6] = r21 * sy;
    out[o + 7] = 0;
    out[o + 8] = r02 * sz;
    out[o + 9] = r12 * sz;
    out[o + 10] = r22 * sz;
    out[o + 11] = 0;
    out[o + 12] = tx;
    out[o + 13] = ty;
    out[o + 14] = tz;
    out[o + 15] = 1;
  }
  return markPackedStaticMatrices(out);
}

/**
 * Pack instance color strings/numbers/tuples (or copy a `Float32Array`) into a
 * contiguous linear-sRGB RGBA `Float32Array(instanceCount * 4)`.
 */
export function packStaticInstanceColors(
  colors: Float32Array | readonly StaticInstanceColorInput[] | undefined,
  instanceCount: number,
  fallbackParser?: (color: string | number) => readonly [number, number, number, number]
): Float32Array | undefined {
  if (colors === undefined) return undefined;
  if (colors instanceof Float32Array) {
    if (colors.length !== instanceCount * 4) {
      throw new RangeError(`StaticInstanceBatch: color buffer length ${colors.length} does not match instanceCount * 4 (${instanceCount * 4})`);
    }
    const copy = new Float32Array(colors.length);
    for (let i = 0; i < colors.length; i += 1) {
      const v = colors[i]!;
      if (!Number.isFinite(v)) throw new RangeError(`StaticInstanceBatch: non-finite color channel at index ${i}`);
      copy[i] = v;
    }
    return copy;
  }
  if (colors.length !== instanceCount) {
    throw new RangeError(`StaticInstanceBatch: color count ${colors.length} does not match instanceCount ${instanceCount}`);
  }
  const out = new Float32Array(instanceCount * 4);
  for (let i = 0; i < instanceCount; i += 1) {
    writeFastLinearColor(colors[i]!, out, i * 4, fallbackParser);
  }
  return out;
}

/**
 * Compute tight world-space AABB `[worldBoundsMin, worldBoundsMax]` ONCE across
 * all packed column-major mat4 instances, allocation-free.
 */
export function computeStaticInstanceWorldBounds(
  matrices: Float32Array,
  localBounds: StaticInstanceBounds = DEFAULT_LOCAL_BOUNDS,
  modelMatrix?: ArrayLike<number>
): { readonly worldBoundsMin: Float32Array; readonly worldBoundsMax: Float32Array } {
  const minOut = new Float32Array(3);
  const maxOut = new Float32Array(3);
  const length = matrices.length;
  if (
    length < 16 ||
    !(localBounds.min[0]! <= localBounds.max[0]! && localBounds.min[1]! <= localBounds.max[1]! && localBounds.min[2]! <= localBounds.max[2]!)
  ) {
    minOut[0] = minOut[1] = minOut[2] = 0;
    maxOut[0] = maxOut[1] = maxOut[2] = 0;
    return { worldBoundsMin: minOut, worldBoundsMax: maxOut };
  }

  const cx = (localBounds.min[0]! + localBounds.max[0]!) * 0.5;
  const cy = (localBounds.min[1]! + localBounds.max[1]!) * 0.5;
  const cz = (localBounds.min[2]! + localBounds.max[2]!) * 0.5;
  const hx = (localBounds.max[0]! - localBounds.min[0]!) * 0.5;
  const hy = (localBounds.max[1]! - localBounds.min[1]!) * 0.5;
  const hz = (localBounds.max[2]! - localBounds.min[2]!) * 0.5;

  let minX = Number.POSITIVE_INFINITY, minY = Number.POSITIVE_INFINITY, minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY, maxY = Number.NEGATIVE_INFINITY, maxZ = Number.NEGATIVE_INFINITY;

  const hasModel = modelMatrix !== undefined && modelMatrix.length >= 16;
  if (!hasModel) {
    for (let o = 0; o + 16 <= length; o += 16) {
      const a0 = matrices[o]!, a1 = matrices[o + 1]!, a2 = matrices[o + 2]!;
      const a4 = matrices[o + 4]!, a5 = matrices[o + 5]!, a6 = matrices[o + 6]!;
      const a8 = matrices[o + 8]!, a9 = matrices[o + 9]!, a10 = matrices[o + 10]!;
      const wx = a0 * cx + a4 * cy + a8 * cz + matrices[o + 12]!;
      const wy = a1 * cx + a5 * cy + a9 * cz + matrices[o + 13]!;
      const wz = a2 * cx + a6 * cy + a10 * cz + matrices[o + 14]!;
      const ex = Math.abs(a0) * hx + Math.abs(a4) * hy + Math.abs(a8) * hz;
      const ey = Math.abs(a1) * hx + Math.abs(a5) * hy + Math.abs(a9) * hz;
      const ez = Math.abs(a2) * hx + Math.abs(a6) * hy + Math.abs(a10) * hz;
      if (wx - ex < minX) minX = wx - ex;
      if (wx + ex > maxX) maxX = wx + ex;
      if (wy - ey < minY) minY = wy - ey;
      if (wy + ey > maxY) maxY = wy + ey;
      if (wz - ez < minZ) minZ = wz - ez;
      if (wz + ez > maxZ) maxZ = wz + ez;
    }
  } else {
    const m = modelMatrix;
    const m0 = m[0]!, m1 = m[1]!, m2 = m[2]!;
    const m4 = m[4]!, m5 = m[5]!, m6 = m[6]!;
    const m8 = m[8]!, m9 = m[9]!, m10 = m[10]!;
    const m12 = m[12]!, m13 = m[13]!, m14 = m[14]!;
    for (let o = 0; o + 16 <= length; o += 16) {
      const a0 = matrices[o]!, a1 = matrices[o + 1]!, a2 = matrices[o + 2]!;
      const a4 = matrices[o + 4]!, a5 = matrices[o + 5]!, a6 = matrices[o + 6]!;
      const a8 = matrices[o + 8]!, a9 = matrices[o + 9]!, a10 = matrices[o + 10]!;
      const a12 = matrices[o + 12]!, a13 = matrices[o + 13]!, a14 = matrices[o + 14]!;
      const e00 = m0 * a0 + m4 * a1 + m8 * a2;
      const e10 = m1 * a0 + m5 * a1 + m9 * a2;
      const e20 = m2 * a0 + m6 * a1 + m10 * a2;
      const e01 = m0 * a4 + m4 * a5 + m8 * a6;
      const e11 = m1 * a4 + m5 * a5 + m9 * a6;
      const e21 = m2 * a4 + m6 * a5 + m10 * a6;
      const e02 = m0 * a8 + m4 * a9 + m8 * a10;
      const e12 = m1 * a8 + m5 * a9 + m9 * a10;
      const e22 = m2 * a8 + m6 * a9 + m10 * a10;
      const tx = m0 * a12 + m4 * a13 + m8 * a14 + m12;
      const ty = m1 * a12 + m5 * a13 + m9 * a14 + m13;
      const tz = m2 * a12 + m6 * a13 + m10 * a14 + m14;
      const wx = e00 * cx + e01 * cy + e02 * cz + tx;
      const wy = e10 * cx + e11 * cy + e12 * cz + ty;
      const wz = e20 * cx + e21 * cy + e22 * cz + tz;
      const ex = Math.abs(e00) * hx + Math.abs(e01) * hy + Math.abs(e02) * hz;
      const ey = Math.abs(e10) * hx + Math.abs(e11) * hy + Math.abs(e12) * hz;
      const ez = Math.abs(e20) * hx + Math.abs(e21) * hy + Math.abs(e22) * hz;
      if (wx - ex < minX) minX = wx - ex;
      if (wx + ex > maxX) maxX = wx + ex;
      if (wy - ey < minY) minY = wy - ey;
      if (wy + ey > maxY) maxY = wy + ey;
      if (wz - ez < minZ) minZ = wz - ez;
      if (wz + ez > maxZ) maxZ = wz + ez;
    }
  }

  minOut[0] = minX; minOut[1] = minY; minOut[2] = minZ;
  maxOut[0] = maxX; maxOut[1] = maxY; maxOut[2] = maxZ;
  return { worldBoundsMin: minOut, worldBoundsMax: maxOut };
}

/** Tag a packed `Float32Array` so ForwardPass & WebGPUDevice recognize it as immutable static data. */
export function markPackedStaticMatrices(matrices: Float32Array, revision?: number, batch?: StaticInstanceBatch): Float32Array {
  Object.defineProperty(matrices, STATIC_INSTANCE_TRANSFORMS_SYMBOL, { value: true, configurable: true });
  if (revision !== undefined) {
    Object.defineProperty(matrices, STATIC_INSTANCE_REVISION_SYMBOL, { value: revision, configurable: true });
  }
  if (batch !== undefined) {
    Object.defineProperty(matrices, STATIC_INSTANCE_BATCH_SYMBOL, { value: batch, configurable: true });
  }
  return matrices;
}

/** Attach a `StaticInstanceBatch` descriptor onto any target object (RenderItem, Float32Array, node) non-enumerably. */
export function attachStaticInstanceBatch(target: object, batch: StaticInstanceBatch): void {
  Object.defineProperty(target, STATIC_INSTANCE_BATCH_SYMBOL, { value: batch, configurable: true });
  Object.defineProperty(target, STATIC_INSTANCE_REVISION_SYMBOL, { value: batch.sourceRevision, configurable: true });
}

/** Read an attached `StaticInstanceBatch` from a RenderItem, Float32Array, or node handle. */
export function staticInstanceBatchFor(target: object | null | undefined): StaticInstanceBatch | undefined {
  if (!target || typeof target !== "object") return undefined;
  return (target as Record<symbol, unknown>)[STATIC_INSTANCE_BATCH_SYMBOL] as StaticInstanceBatch | undefined;
}

/** Read the monotonic sourceRevision attached to a static instance target, if present. */
export function staticInstanceRevisionFor(target: object | null | undefined): number | undefined {
  if (!target || typeof target !== "object") return undefined;
  const rev = (target as Record<symbol, unknown>)[STATIC_INSTANCE_REVISION_SYMBOL];
  return typeof rev === "number" ? rev : undefined;
}

interface DeviceUploadRecord {
  readonly generation: number | undefined;
  readonly revision: number;
  readonly matrixBuffer: RenderBuffer;
  readonly colorBuffer?: RenderBuffer;
}

/**
 * Concrete upload-once static instance batch.
 * Holds packed matrices, optional packed linear sRGB colors, precomputed world AABB,
 * and per-device GPU buffers uploaded ONCE per `(device.generation, sourceRevision)`.
 */
export class StaticInstanceBatchImpl implements StaticInstanceBatch {
  readonly batchId: string;
  readonly instanceCount: number;
  readonly sourceRevision: number;
  readonly matrices: Float32Array;
  readonly colors?: Float32Array;
  readonly worldBoundsMin: Float32Array;
  readonly worldBoundsMax: Float32Array;
  readonly hasColors: boolean;
  readonly packCount: number;

  private _matrixBuffer: RenderBuffer | null = null;
  private _colorBuffer?: RenderBuffer;
  private _uploadCount = 0;
  private _disposed = false;
  private readonly deviceBuffers = new WeakMap<object, DeviceUploadRecord>();
  private readonly liveBuffers = new Set<RenderBuffer>();

  constructor(params: {
    readonly batchId: string;
    readonly instanceCount: number;
    readonly sourceRevision: number;
    readonly matrices: Float32Array;
    readonly colors?: Float32Array;
    readonly worldBoundsMin: Float32Array;
    readonly worldBoundsMax: Float32Array;
    readonly packCount?: number;
  }) {
    this.batchId = params.batchId;
    this.instanceCount = params.instanceCount;
    this.sourceRevision = params.sourceRevision;
    this.matrices = params.matrices;
    this.colors = params.colors;
    this.worldBoundsMin = params.worldBoundsMin;
    this.worldBoundsMax = params.worldBoundsMax;
    this.hasColors = params.colors !== undefined;
    this.packCount = params.packCount ?? 1;
    markPackedStaticMatrices(this.matrices, this.sourceRevision, this);
    if (this.colors) {
      attachStaticInstanceBatch(this.colors, this);
    }
  }

  get matrixBuffer(): RenderBuffer | null {
    return this._matrixBuffer;
  }

  get colorBuffer(): RenderBuffer | undefined {
    return this._colorBuffer;
  }

  get uploadCount(): number {
    return this._uploadCount;
  }

  get disposed(): boolean {
    return this._disposed;
  }

  /**
   * Ensure GPU vertex buffers are allocated and uploaded ONCE for `device` at
   * `(device.generation, this.sourceRevision)`. Subsequent frames return the
   * cached buffers in O(1) with ZERO `createBuffer` / `updateBuffer` calls.
   */
  ensureGpuBuffers(device: StaticInstanceGpuDevice): StaticInstanceGpuBinding {
    if (this._disposed) {
      throw new Error(`StaticInstanceBatch "${this.batchId}" has been disposed`);
    }
    const existing = this.deviceBuffers.get(device);
    if (
      existing &&
      existing.generation === device.generation &&
      existing.revision === this.sourceRevision &&
      !existing.matrixBuffer.disposed &&
      (!existing.colorBuffer || !existing.colorBuffer.disposed)
    ) {
      this._matrixBuffer = existing.matrixBuffer;
      this._colorBuffer = existing.colorBuffer;
      return existing.colorBuffer
        ? { matrixBuffer: existing.matrixBuffer, colorBuffer: existing.colorBuffer, uploaded: false }
        : { matrixBuffer: existing.matrixBuffer, uploaded: false };
    }

    if (existing) {
      this.disposeBufferSafe(existing.matrixBuffer);
      if (existing.colorBuffer) this.disposeBufferSafe(existing.colorBuffer);
      this.deviceBuffers.delete(device);
    }

    // Allocate & upload ONCE via initialData (static usage hint).
    const matrixByteLength = Math.max(64, this.matrices.byteLength);
    const matrixBuffer = this.matrices.byteLength > 0
      ? device.createBuffer("vertex", matrixByteLength, this.matrices, "static")
      : device.createBuffer("vertex", matrixByteLength, undefined, "static");
    this.liveBuffers.add(matrixBuffer);

    let colorBuffer: RenderBuffer | undefined;
    if (this.colors !== undefined) {
      const colorByteLength = Math.max(16, this.colors.byteLength);
      colorBuffer = this.colors.byteLength > 0
        ? device.createBuffer("vertex", colorByteLength, this.colors, "static")
        : device.createBuffer("vertex", colorByteLength, undefined, "static");
      this.liveBuffers.add(colorBuffer);
    }

    const record: DeviceUploadRecord = {
      generation: device.generation,
      revision: this.sourceRevision,
      matrixBuffer,
      ...(colorBuffer ? { colorBuffer } : {})
    };
    this.deviceBuffers.set(device, record);
    this._matrixBuffer = matrixBuffer;
    this._colorBuffer = colorBuffer;
    this._uploadCount += 1;

    return colorBuffer
      ? { matrixBuffer, colorBuffer, uploaded: true }
      : { matrixBuffer, uploaded: true };
  }

  private disposeBufferSafe(buffer: RenderBuffer): void {
    this.liveBuffers.delete(buffer);
    if (!buffer.disposed) {
      buffer.dispose();
    }
  }

  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    const errors: unknown[] = [];
    for (const buffer of [...this.liveBuffers]) {
      try {
        this.disposeBufferSafe(buffer);
      } catch (error) {
        errors.push(error);
      }
    }
    this.liveBuffers.clear();
    this._matrixBuffer = null;
    this._colorBuffer = undefined;
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, `StaticInstanceBatch "${this.batchId}" dispose failed`);
  }
}

interface CachedStaticBatchEntry {
  readonly sourceRevision: number;
  readonly transformsRef: object;
  readonly colorsRef: object | undefined;
  readonly instanceCount: number;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly boundsMinX: number;
  readonly boundsMinY: number;
  readonly boundsMinZ: number;
  readonly boundsMaxX: number;
  readonly boundsMaxY: number;
  readonly boundsMaxZ: number;
  readonly modelMatrixRef: object | undefined;
  readonly batch: StaticInstanceBatchImpl;
}

/**
 * WeakMap-backed cache keyed by `(node or transforms identity, sourceRevision)`.
 * Guarantees O(1) zero-allocation retrieval on camera-only frames and disposes
 * superseded GPU buffers whenever `sourceRevision` or source identity changes.
 */
export class StaticInstanceBatchCache {
  private readonly entries = new WeakMap<object, CachedStaticBatchEntry>();

  get(key: object): StaticInstanceBatchImpl | undefined {
    const entry = this.entries.get(key);
    return entry && !entry.batch.disposed ? entry.batch : undefined;
  }

  getOrCreate(key: object, options: StaticInstanceBatchBuildOptions): StaticInstanceBatchImpl {
    const revision = options.sourceRevision ?? 1;
    const instanceCount = options.transforms instanceof Float32Array
      ? Math.floor(options.transforms.length / 16)
      : options.transforms.length;
    const [sizeX, sizeY, sizeZ] = resolveNodeSize(options.nodeSize);
    const bounds = options.localBounds ?? DEFAULT_LOCAL_BOUNDS;
    const bMinX = bounds.min[0]!, bMinY = bounds.min[1]!, bMinZ = bounds.min[2]!;
    const bMaxX = bounds.max[0]!, bMaxY = bounds.max[1]!, bMaxZ = bounds.max[2]!;

    const cached = this.entries.get(key);
    if (
      cached &&
      !cached.batch.disposed &&
      cached.sourceRevision === revision &&
      cached.transformsRef === options.transforms &&
      cached.colorsRef === options.colors &&
      cached.instanceCount === instanceCount &&
      cached.sizeX === sizeX && cached.sizeY === sizeY && cached.sizeZ === sizeZ &&
      cached.boundsMinX === bMinX && cached.boundsMinY === bMinY && cached.boundsMinZ === bMinZ &&
      cached.boundsMaxX === bMaxX && cached.boundsMaxY === bMaxY && cached.boundsMaxZ === bMaxZ &&
      cached.modelMatrixRef === options.modelMatrix
    ) {
      return cached.batch;
    }

    if (cached && !cached.batch.disposed) {
      cached.batch.dispose();
    }

    const matrices = packStaticInstanceTransforms(options.transforms, options.nodeSize);
    const colors = packStaticInstanceColors(options.colors, instanceCount, options.colorParser);
    const { worldBoundsMin, worldBoundsMax } = computeStaticInstanceWorldBounds(
      matrices,
      bounds,
      options.modelMatrix
    );
    const batchId = options.batchId ?? `static-instance-batch-${nextStaticBatchOrdinal++}`;
    const batch = new StaticInstanceBatchImpl({
      batchId,
      instanceCount,
      sourceRevision: revision,
      matrices,
      ...(colors ? { colors } : {}),
      worldBoundsMin,
      worldBoundsMax,
      packCount: 1
    });

    this.entries.set(key, {
      sourceRevision: revision,
      transformsRef: options.transforms,
      colorsRef: options.colors,
      instanceCount,
      sizeX, sizeY, sizeZ,
      boundsMinX: bMinX, boundsMinY: bMinY, boundsMinZ: bMinZ,
      boundsMaxX: bMaxX, boundsMaxY: bMaxY, boundsMaxZ: bMaxZ,
      modelMatrixRef: options.modelMatrix,
      batch
    });

    return batch;
  }

  invalidate(key: object): void {
    const existing = this.entries.get(key);
    if (!existing) return;
    this.entries.delete(key);
    if (!existing.batch.disposed) {
      existing.batch.dispose();
    }
  }
}

const defaultStaticInstanceBatchCache = new StaticInstanceBatchCache();

export function getOrCreateStaticInstanceBatch(
  key: object,
  options: StaticInstanceBatchBuildOptions
): StaticInstanceBatchImpl {
  return defaultStaticInstanceBatchCache.getOrCreate(key, options);
}

export function getCachedStaticInstanceBatch(key: object): StaticInstanceBatchImpl | undefined {
  return defaultStaticInstanceBatchCache.get(key);
}

export function invalidateStaticInstanceBatch(key: object): void {
  defaultStaticInstanceBatchCache.invalidate(key);
}
