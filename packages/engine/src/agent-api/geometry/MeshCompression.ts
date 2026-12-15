import { geometryUploadLayout } from "./GeometryUtilities.js";
import { normalizeGeometryAttributes, validateGeometryMetadata } from "../RootGeometry.js";
import type { AuraCustomGeometrySpec } from "../RootGeometry.js";

/**
 * Lossy vertex-stream quantization for custom geometry.
 *
 * Positions and UV channels are stored as unsigned integers over their
 * per-component range; normals are stored as signed normalized integers.
 * Index streams narrow to 16 bits when every vertex is addressable. Colors,
 * custom attributes, morph targets, groups, draw range, topology, bounds and
 * the dynamic flag are carried unchanged (copied) and listed in
 * `uncompressedFields`, so nothing is silently dropped. Every quantized field
 * reports its measured maximum absolute reconstruction error.
 *
 * This is an in-memory transport/storage helper with an explicit decoder, not
 * a GPU vertex format: `dequantizeAuraGeometry` restores float32 streams.
 */

/**
 * Bit depths and the vertex budget for `quantizeAuraGeometry`. Every field is optional.
 *
 * @example
 * import { quantizeAuraGeometry, type AuraGeometryQuantizeOptions } from "@aura3d/engine/geometry-tools";
 * import { latheGeometry } from "@aura3d/engine/procedural";
 *
 * // Coarser positions and normals for a small prop: 12 and 8 bits per component.
 * const options: AuraGeometryQuantizeOptions = { positionBits: 12, normalBits: 8 };
 * const packed = quantizeAuraGeometry(latheGeometry({ profile: [[0, 0], [0.4, 0], [0.3, 1], [0, 1]] }), options);
 * console.log(packed.positions.maxError); // largest position error, in the geometry's units
 */
export interface AuraGeometryQuantizeOptions {
  /** Bits per position component, 8-16 (default 16). */
  readonly positionBits?: number;
  /** Bits per normal component including sign, 8-16 (default 12). */
  readonly normalBits?: number;
  /** Bits per UV component, 8-16 (default 16). */
  readonly uvBits?: number;
  /** Vertex budget checked before allocation; default and hard maximum 1,048,576. */
  readonly maxVertices?: number;
}

/**
 * `value = offset[c] + q * scale[c]` for unsigned ranges; `value = q * scale[c]` for signed normals.
 * One quantized vertex stream of an `AuraQuantizedGeometry`, with what is needed to decode it.
 */
export interface AuraQuantizedStream {
  /** Bits of precision used per component, 8 to 16. The data is stored in 16-bit integers whatever this is. */
  readonly bits: number;
  /** Components per vertex: 3 for positions and normals, 2 for UVs. */
  readonly itemSize: 2 | 3;
  /** `true` for normals, which are stored as signed integers; `false` for positions and UVs. */
  readonly signed: boolean;
  /** The quantized integers, `itemSize` per vertex. */
  readonly data: Uint16Array | Int16Array;
  /** Per-component value that integer 0 decodes to: the minimum of that component, or 0 for normals. */
  readonly offset: readonly number[];
  /** Per-component size of one integer step. It is 0 for a component that has the same value at every vertex. */
  readonly scale: readonly number[];
  /** Largest absolute component error measured after decoding. */
  readonly maxError: number;
}

/** Name of a geometry field that `quantizeAuraGeometry` copies without quantizing. */
export type AuraGeometryUncompressedField =
  "colors" | "tangents" | "attributes" | "morphTargets" | "sourceParts" | "groups" | "drawRange" | "topology" | "bounds" | "dynamic";

/**
 * A geometry whose positions, normals and UVs are stored as 16-bit integers, as produced by
 * `quantizeAuraGeometry`. It is a compact form for storing or sending a mesh: it cannot be drawn directly, so
 * decode it with `dequantizeAuraGeometry` first.
 */
export interface AuraQuantizedGeometry {
  /** Marks the value as a quantized geometry. */
  readonly kind: "aura-quantized-geometry";
  /** Format version. `dequantizeAuraGeometry` accepts only `1`. */
  readonly version: 1;
  /** Number of vertices in every stream. */
  readonly vertexCount: number;
  /** Positions, quantized over the range of each axis. */
  readonly positions: AuraQuantizedStream;
  /** Normals, present when the source had them. */
  readonly normals?: AuraQuantizedStream;
  /** First UV channel, present when the source had it. */
  readonly uvs?: AuraQuantizedStream;
  /** Second UV channel, present when the source had it. */
  readonly uv1s?: AuraQuantizedStream;
  /** Absent for a sequential, non-indexed stream. */
  readonly indices?: Uint16Array | Uint32Array;
  /** Carried unchanged; see `uncompressedFields`. */
  readonly passthrough: Readonly<Pick<AuraCustomGeometrySpec, AuraGeometryUncompressedField>>;
  /** Names of the fields held in `passthrough`, so a caller can see what was not made smaller. */
  readonly uncompressedFields: readonly AuraGeometryUncompressedField[];
  /** Logical bytes: float32 vertex streams and 32-bit indices before, typed storage after. */
  readonly bytes: {
    readonly before: number;
    readonly after: number;
    /** Packed streams and indices only, identical to after. */
    readonly packed: number;
    /** Full decoded staging layout including padding, custom channels and morphs. Excludes driver overhead. */
    readonly totalUpload: number;
  };
}

const HARD_MAX_VERTICES = 1_048_576;

function fail(field: string, message: string): never {
  throw Object.assign(new RangeError(`Aura3D geometry quantization: ${message}`), { code: "AURA_GEOMETRY_INVALID", field });
}

function bitsOption(value: number | undefined, fallback: number, field: string): number {
  const bits = value ?? fallback;
  if (!Number.isSafeInteger(bits) || bits < 8 || bits > 16) fail(field, `${field} must be an integer from 8 through 16`);
  return bits;
}

function quantizeRange(values: Float32Array, itemSize: 2 | 3, bits: number): AuraQuantizedStream {
  const levels = 2 ** bits - 1;
  const offset: number[] = [], scale: number[] = [];
  for (let c = 0; c < itemSize; c += 1) {
    let min = Infinity, max = -Infinity;
    for (let i = c; i < values.length; i += itemSize) { min = Math.min(min, values[i]!); max = Math.max(max, values[i]!); }
    if (min === Infinity) { min = 0; max = 0; }
    offset.push(min);
    scale.push(max > min ? (max - min) / levels : 0);
  }
  const data = new Uint16Array(values.length);
  let maxError = 0;
  for (let i = 0; i < values.length; i += 1) {
    const c = i % itemSize, step = scale[c]!;
    const q = step > 0 ? Math.min(levels, Math.max(0, Math.round((values[i]! - offset[c]!) / step))) : 0;
    data[i] = q;
    maxError = Math.max(maxError, Math.abs(offset[c]! + q * step - values[i]!));
  }
  return { bits, itemSize, signed: false, data, offset, scale, maxError };
}

function quantizeSigned(values: Float32Array, bits: number): AuraQuantizedStream {
  const levels = 2 ** (bits - 1) - 1, step = 1 / levels;
  const data = new Int16Array(values.length);
  let maxError = 0;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]!;
    if (value < -1 - 1e-6 || value > 1 + 1e-6) fail("normals", "normal components must lie in [-1, 1]");
    const q = Math.round(Math.min(1, Math.max(-1, value)) * levels);
    data[i] = q;
    maxError = Math.max(maxError, Math.abs(q * step - value));
  }
  return { bits, itemSize: 3, signed: true, data, offset: [0, 0, 0], scale: [step, step, step], maxError };
}

function decode(stream: AuraQuantizedStream): Float32Array {
  const out = new Float32Array(stream.data.length);
  for (let i = 0; i < out.length; i += 1) {
    const c = i % stream.itemSize;
    out[i] = stream.offset[c]! + stream.data[i]! * stream.scale[c]!;
  }
  return out;
}

function copyPassthrough(spec: AuraCustomGeometrySpec): { passthrough: AuraQuantizedGeometry["passthrough"]; fields: AuraGeometryUncompressedField[] } {
  const passthrough: Record<string, unknown> = {};
  const fields: AuraGeometryUncompressedField[] = [];
  const keep = (field: AuraGeometryUncompressedField, value: unknown): void => {
    if (value === undefined) return;
    passthrough[field] = value;
    fields.push(field);
  };
  const copyArray = <T>(value: T): T => (ArrayBuffer.isView(value) ? (value as unknown as Float32Array).slice() : Array.isArray(value) ? [...value] : value) as T;
  keep("colors", spec.colors === undefined ? undefined : copyArray(spec.colors));
  keep("tangents", spec.tangents === undefined ? undefined : copyArray(spec.tangents));
  keep("attributes", spec.attributes === undefined ? undefined : Object.fromEntries(Object.entries(spec.attributes).map(([name, attribute]) => [name, { ...attribute, data: copyArray(attribute.data) }])));
  keep("morphTargets", spec.morphTargets?.map((target) => {
    const copy: Record<string, unknown> = { ...target };
    for (const key of ["positions", "normals", "tangents", "colors"] as const) if (target[key] !== undefined) copy[key] = copyArray(target[key]);
    return copy;
  }));
  keep("sourceParts", spec.sourceParts?.map((part) => ({ ...part })));
  keep("groups", spec.groups?.map((group) => ({ ...group })));
  keep("drawRange", spec.drawRange === undefined ? undefined : { ...spec.drawRange });
  keep("topology", spec.topology);
  keep("bounds", spec.bounds === undefined ? undefined : { min: [...spec.bounds.min], max: [...spec.bounds.max] });
  keep("dynamic", spec.dynamic);
  return { passthrough: passthrough as AuraQuantizedGeometry["passthrough"], fields };
}

/**
 * Quantize one custom geometry; the source is validated first and never modified. Positions, normals and UVs
 * become 16-bit integers, which halves those streams, and indices narrow to 16 bits when there are at most
 * 65,536 vertices; each stream reports the largest error it introduced in `maxError`. Colours, custom
 * tangent frames, attributes, morph targets, groups, draw range, topology and bounds are copied unchanged and listed in
 * `uncompressedFields`. Throws a `RangeError` for a bit depth outside 8 to 16, more vertices than
 * `maxVertices`, or a normal component outside -1 to 1.
 *
 * @example
 * import { quantizeAuraGeometry } from "@aura3d/engine/geometry-tools";
 * import { heightfieldGeometry } from "@aura3d/engine/procedural";
 *
 * const terrain = heightfieldGeometry({ heightAt: (x, z) => Math.sin(x) * Math.cos(z), size: 64, segments: 128 });
 * const packed = quantizeAuraGeometry(terrain);
 * console.log(`${packed.bytes.before} -> ${packed.bytes.after} bytes`); // 925728 -> 462864
 * console.log(packed.positions.maxError); // under 0.001 for a 64-unit terrain at 16 bits
 */
export function quantizeAuraGeometry(spec: AuraCustomGeometrySpec, options: AuraGeometryQuantizeOptions = {}): AuraQuantizedGeometry {
  if (!spec || typeof spec !== "object" || spec.kind !== "aura-custom-geometry") fail("kind", "geometry kind must be aura-custom-geometry");
  if (!options || typeof options !== "object" || Array.isArray(options)) fail("options", "options must be an object");
  const positionBits = bitsOption(options.positionBits, 16, "positionBits");
  const normalBits = bitsOption(options.normalBits, 12, "normalBits");
  const uvBits = bitsOption(options.uvBits, 16, "uvBits");
  const maxVertices = options.maxVertices ?? HARD_MAX_VERTICES;
  if (!Number.isSafeInteger(maxVertices) || maxVertices < 1 || maxVertices > HARD_MAX_VERTICES) fail("maxVertices", `maxVertices must be an integer from 1 through ${HARD_MAX_VERTICES}`);
  const positionCount = Array.isArray(spec.positions) && Array.isArray(spec.positions[0]) ? spec.positions.length : (spec.positions?.length ?? 0) / 3;
  if (positionCount > maxVertices) fail("positions", `geometry has ${positionCount} vertices; the budget is ${maxVertices}`);

  const normalized = normalizeGeometryAttributes(spec);
  validateGeometryMetadata(spec, normalized);
  const { vertexCount } = normalized;
  const positions = quantizeRange(normalized.positions, 3, positionBits);
  const normals = normalized.normals ? quantizeSigned(normalized.normals, normalBits) : undefined;
  const uvs = normalized.uvs ? quantizeRange(normalized.uvs, 2, uvBits) : undefined;
  const uv1s = normalized.uv1s ? quantizeRange(normalized.uv1s, 2, uvBits) : undefined;
  const sourceIndices = normalized.indices;
  const indices = sourceIndices === undefined || sourceIndices.length === 0 ? undefined
    : vertexCount <= 65_536 ? Uint16Array.from(sourceIndices) : Uint32Array.from(sourceIndices);
  const { passthrough, fields } = copyPassthrough(spec);
  const floats = normalized.positions.length + (normalized.normals?.length ?? 0) + (normalized.uvs?.length ?? 0) + (normalized.uv1s?.length ?? 0);
  const before = floats * 4 + (sourceIndices?.length ?? 0) * 4;
  const after = [positions, normals, uvs, uv1s].reduce((sum, stream) => sum + (stream?.data.byteLength ?? 0), 0) + (indices?.byteLength ?? 0);
  return {
    kind: "aura-quantized-geometry", version: 1, vertexCount, positions,
    ...(normals ? { normals } : {}), ...(uvs ? { uvs } : {}), ...(uv1s ? { uv1s } : {}), ...(indices ? { indices } : {}),
    passthrough, uncompressedFields: fields, bytes: { before, after, packed: after, totalUpload: geometryUploadLayout(spec, normalized).totalBytes }
  };
}

/**
 * Decode a quantized geometry back to float32 streams plus its carried fields.
 * The result is a normal custom geometry with `Float32Array` positions, normals and UVs and a plain
 * `number[]` of indices. Its values differ from the original by no more than each stream's `maxError`, plus
 * float32 rounding. Throws a `RangeError` when the value is not a version 1 quantized geometry, a stream
 * length does not match `vertexCount`, or an index is out of range.
 *
 * @example
 * import { geometry, material } from "@aura3d/engine";
 * import { dequantizeAuraGeometry, quantizeAuraGeometry } from "@aura3d/engine/geometry-tools";
 * import { latheGeometry } from "@aura3d/engine/procedural";
 *
 * const packed = quantizeAuraGeometry(latheGeometry({ profile: [[0, 0], [0.4, 0], [0.3, 1], [0, 1]] }));
 * // Later, for example after loading the packed form: decode it and draw it.
 * const vase = geometry.custom(dequantizeAuraGeometry(packed), { material: material.pbr({ color: "#b5651d" }) });
 */
export function dequantizeAuraGeometry(quantized: AuraQuantizedGeometry): AuraCustomGeometrySpec {
  if (!quantized || quantized.kind !== "aura-quantized-geometry" || quantized.version !== 1) fail("kind", "expected an aura-quantized-geometry version 1 value");
  const streams = [quantized.positions, quantized.normals, quantized.uvs, quantized.uv1s];
  for (const stream of streams) {
    if (stream && stream.data.length !== quantized.vertexCount * stream.itemSize) fail("vertexCount", "stream length does not match vertexCount");
  }
  if (quantized.indices && quantized.indices.some((index) => index >= quantized.vertexCount)) fail("indices", "index out of range");
  return {
    kind: "aura-custom-geometry",
    positions: decode(quantized.positions),
    ...(quantized.normals ? { normals: decode(quantized.normals) } : {}),
    ...(quantized.uvs ? { uvs: decode(quantized.uvs) } : {}),
    ...(quantized.uv1s ? { uv1s: decode(quantized.uv1s) } : {}),
    indices: quantized.indices ? Array.from(quantized.indices) : [],
    ...quantized.passthrough
  };
}
