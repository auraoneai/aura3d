import { normalizeGeometryAttributes, validateGeometryMetadata } from "../RootGeometry.js";
import type { AuraCustomGeometrySpec, AuraCustomVertexAttributeData, AuraCustomVertexAttributeSpec, AuraRootVec3 } from "../RootGeometry.js";
import { assertGeometryMorphChannels } from "./MorphChannels.js";

/**
 * The array type an interleaved attribute came from, recorded so `deinterleaveAuraAttributes` can restore it:
 * `"number"` for a plain `number[]`, otherwise the name of the typed array.
 */
export type AuraAttributeStorage = "number" | "float32" | "int8" | "uint8" | "int16" | "uint16" | "int32" | "uint32";

/**
 * A tightly interleaved numeric buffer. Stride and offsets are measured in scalar values.
 * `interleaveAuraAttributes` returns one and `deinterleaveAuraAttributes` takes it back.
 */
export interface AuraInterleavedAttributes {
  /** All attributes of vertex 0, then all of vertex 1, and so on: `vertexCount * stride` numbers. */
  readonly data: readonly number[];
  /** Number of vertices in `data`. */
  readonly vertexCount: number;
  /** Numbers per vertex: the sum of every attribute's `itemSize`. */
  readonly stride: number;
  /**
   * Where each named attribute sits inside a vertex: its component count, its offset from the start of the
   * vertex, the array type it came from, and its `normalized` flag when one was given.
   */
  readonly attributes: Readonly<Record<string, { readonly itemSize: 1 | 2 | 3 | 4; readonly offset: number; readonly storage: AuraAttributeStorage; readonly normalized?: boolean }>>;
}

/**
 * The result of `estimateAuraGeometryMemory`, in bytes. `cpu` sizes the arrays the spec holds in JavaScript;
 * `logicalUpload` sizes the vertex, index and morph data the renderer would build from it. Both are computed
 * from array lengths and types, not measured from the heap or the GPU.
 */
export interface AuraGeometryMemoryEstimate {
  /** Bytes held by the spec's own arrays. Each distinct array or backing buffer is counted once. */
  readonly cpu: {
    /** Logical eight-byte numbers in unique source arrays, including interleaved padding. */
    readonly numberArrayBytes: number;
    /** Logical UTF-16 code units in source color strings; string sharing is not observable. */
    readonly colorStringBytes: number;
    /** Current byteLength of each distinct backing buffer object retained by a source view. */
    readonly typedBufferBytes: number;
    /** Union of the source view ranges; a subset of typedBufferBytes, not an additional allocation. */
    readonly typedViewBytes: number;
    /** numberArrayBytes + colorStringBytes + typedBufferBytes, not a JS heap measurement. */
    readonly estimatedBytes: number;
  };
  /** Bytes of the packed vertex, index and morph data built for drawing. */
  readonly logicalUpload: {
    /** Fresh production custom-geometry vertex stride, including alignment and generated normals. */
    readonly vertexStrideBytes: number;
    /** `vertexStrideBytes` times the vertex count. */
    readonly vertexBytes: number;
    /** Index data: 2 bytes per index, or 4 when any index is above 65535. `0` for non-indexed geometry. */
    readonly indexBytes: number;
    /** Float32-equivalent authored morph channels, not the renderer's morph allocation. */
    readonly morphBytes: number;
    /** vertexBytes + indexBytes + morphBytes; this is not GPU residency. */
    readonly totalBytes: number;
  };
}

type AttributeLayout = AuraCustomVertexAttributeSpec & { readonly stride?: number; readonly offset?: number; readonly normalized?: boolean };

function attributeStorage(data: AuraCustomVertexAttributeData): AuraAttributeStorage {
  if (data instanceof Float32Array) return "float32";
  if (data instanceof Int8Array) return "int8";
  if (data instanceof Uint8Array) return "uint8";
  if (data instanceof Int16Array) return "int16";
  if (data instanceof Uint16Array) return "uint16";
  if (data instanceof Int32Array) return "int32";
  if (data instanceof Uint32Array) return "uint32";
  if (Array.isArray(data)) return "number";
  throw new Error("Unsupported attribute storage.");
}

function memoryEstimateError(field: string, message: string): never {
  throw Object.assign(new Error(`Aura3D geometry memory estimate: ${message}`), { code: "AURA_GEOMETRY_INVALID", field });
}

function memoryUnsupportedField(field: string): never {
  throw Object.assign(new Error(`Aura3D geometry memory estimate cannot account for unsupported field "${field}".`), { code: "AURA_GEOMETRY_INCOMPATIBLE", field });
}

function memorySize(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw Object.assign(new RangeError(`Aura3D geometry memory estimate ${field} must be a non-negative safe integer.`), { code: "AURA_GEOMETRY_INVALID", field });
  }
  return value;
}

function memoryAdd(a: number, b: number, field: string): number {
  return memorySize(a + b, field);
}

function memoryMultiply(a: number, b: number, field: string): number {
  return memorySize(a * b, field);
}

/**
 * Estimate source payload and the logical typed footprint of one custom geometry.
 *
 * Source arrays are counted once by identity, and typed views retain their
 * entire backing buffer object once, even when views overlap. Different buffer
 * objects can still share storage (for example cloned SharedArrayBuffers).
 * Number arrays and color strings use logical 8-byte numbers and 2-byte UTF-16
 * code units: actual JS heap layout, array/object overhead, metadata, and
 * string sharing are unknown.
 *
 * The vertex/index figures model a fresh production custom-geometry staging
 * layout, not a device allocation. Distinct semantics are repacked separately
 * even if they share a source buffer. Morph channels are only counted as
 * logical float32 values: uniforms, textures, CPU fallback, backend conversion,
 * copies, sharing with other geometries, and actual GPU residency vary. The
 * shared geometry validators may allocate temporary normalized arrays, which
 * are not included. This validates stream and metadata shape, not drawability.
 *
 * @example
 * import { estimateAuraGeometryMemory } from "@aura3d/engine/geometry-tools";
 * import { heightfieldGeometry } from "@aura3d/engine/procedural";
 *
 * const terrain = heightfieldGeometry({ heightAt: (x, z) => Math.sin(x) * Math.cos(z), size: 64, segments: 128 });
 * const { cpu, logicalUpload } = estimateAuraGeometryMemory(terrain);
 * // 16,641 vertices of 32 bytes each, plus 98,304 two-byte indices.
 * console.log(`${(cpu.estimatedBytes / 1024).toFixed(0)} KiB in JS, ${(logicalUpload.totalBytes / 1024).toFixed(0)} KiB to upload`);
 */
export function estimateAuraGeometryMemory(spec: AuraCustomGeometrySpec): AuraGeometryMemoryEstimate {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) memoryEstimateError("geometry", "geometry must be an object.");
  if (spec.kind !== "aura-custom-geometry") memoryEstimateError("kind", "geometry kind must be aura-custom-geometry.");
  if (spec.dynamic !== undefined && typeof spec.dynamic !== "boolean") memoryEstimateError("dynamic", "dynamic must be boolean.");

  const arrays = new Set<readonly unknown[]>();
  const buffers = new Map<ArrayBufferLike, { size: number; ranges: [number, number][] }>();
  let numberArrayBytes = 0;
  let colorStringBytes = 0;

  const record = (data: unknown, field: string, mode: "vector" | "color" | "numeric" | "index" | "custom"): void => {
    if (ArrayBuffer.isView(data)) {
      const supported = mode === "index" ? data instanceof Uint16Array || data instanceof Uint32Array
        : mode === "custom" ? data instanceof Float32Array || data instanceof Int8Array || data instanceof Uint8Array ||
          data instanceof Int16Array || data instanceof Uint16Array || data instanceof Int32Array || data instanceof Uint32Array
          : data instanceof Float32Array;
      if (!supported) memoryEstimateError(field, `${field} has unsupported typed storage.`);
      const size = memorySize(data.buffer.byteLength, field);
      const start = memorySize(data.byteOffset, field);
      const end = memoryAdd(start, memorySize(data.byteLength, field), field);
      if (end > size) memoryEstimateError(field, `${field} view exceeds its backing buffer.`);
      const existing = buffers.get(data.buffer);
      if (existing && existing.size !== size) memoryEstimateError(field, `${field} backing buffer changed during estimation.`);
      const buffer = existing ?? { size, ranges: [] };
      buffer.ranges.push([start, end]);
      buffers.set(data.buffer, buffer);
      return;
    }
    if (!Array.isArray(data)) memoryEstimateError(field, `${field} must be an array or supported typed view.`);
    // Guard a spoofed array length before walking it or asking the shared
    // normalizer to allocate a corresponding typed array.
    memoryMultiply(memorySize(data.length, field), 8, field);
    if (arrays.has(data)) return;
    arrays.add(data);
    const tupleOrColorArray = (mode === "vector" || mode === "color") && data.length > 0 && typeof data[0] !== "number";
    for (let index = 0; index < data.length; index++) {
      const value: unknown = data[index];
      if (!tupleOrColorArray && typeof value === "number" && Number.isFinite(value)) {
        numberArrayBytes = memoryAdd(numberArrayBytes, 8, field);
      } else if (tupleOrColorArray && typeof value === "string" && mode === "color") {
        colorStringBytes = memoryAdd(colorStringBytes, memoryMultiply(value.length, 2, field), field);
      } else if (tupleOrColorArray && Array.isArray(value)) {
        record(value, field, "numeric");
      } else {
        memoryEstimateError(field, `${field} must contain finite numeric values${mode === "color" ? " or color strings" : ""}.`);
      }
    }
  };

  record(spec.positions, "positions", "vector");
  if (spec.normals !== undefined) record(spec.normals, "normals", "vector");
  if (spec.tangents !== undefined) record(spec.tangents, "tangents", "numeric");
  if (spec.uvs !== undefined) record(spec.uvs, "uvs", "vector");
  if (spec.uv1s !== undefined) record(spec.uv1s, "uv1s", "vector");
  if (spec.colors !== undefined) record(spec.colors, "colors", "color");
  if (spec.indices !== undefined) record(spec.indices, "indices", "index");

  const flatPositions = spec.positions instanceof Float32Array || spec.positions.length === 0 || typeof spec.positions[0] === "number";
  if (flatPositions && spec.positions.length % 3 !== 0) memoryEstimateError("positions", "positions array length must be a multiple of 3.");
  const vertexCount = memorySize(flatPositions ? spec.positions.length / 3 : spec.positions.length, "positions");
  memoryMultiply(vertexCount, 24, "vertexBytes");
  if (spec.attributes !== undefined) {
    if (!spec.attributes || typeof spec.attributes !== "object" || Array.isArray(spec.attributes)) memoryEstimateError("attributes", "attributes must be an object.");
    for (const key of Reflect.ownKeys(spec.attributes)) {
      if (typeof key === "symbol" && Object.prototype.propertyIsEnumerable.call(spec.attributes, key)) memoryUnsupportedField(`attributes.${String(key)}`);
    }
    for (const [name, entry] of Object.entries(spec.attributes)) {
      const field = `attributes.${name}`;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) memoryEstimateError(field, `${field} must be an object.`);
      if (![1, 2, 3, 4].includes(entry.itemSize)) memoryEstimateError(`${field}.itemSize`, `${field} itemSize must be 1, 2, 3 or 4.`);
      const stride = memorySize(entry.stride ?? entry.itemSize, `${field}.stride`);
      const offset = memorySize(entry.offset ?? 0, `${field}.offset`);
      if (stride < entry.itemSize || memoryAdd(offset, entry.itemSize, `${field}.offset`) > stride) {
        memoryEstimateError(field, `${field} stride and offset must describe components within each vertex.`);
      }
      if (vertexCount > 0) memoryAdd(memoryAdd(memoryMultiply(vertexCount - 1, stride, field), offset, field), entry.itemSize, field);
      record(entry.data, `${field}.data`, "custom");
    }
  }
  if (spec.groups !== undefined) {
    if (!Array.isArray(spec.groups)) memoryEstimateError("groups", "groups must be an array of objects.");
    for (const [index, group] of spec.groups.entries()) {
      if (!group || typeof group !== "object" || Array.isArray(group)) memoryEstimateError(`groups[${index}]`, "groups must be an array of objects.");
    }
  }
  if (spec.drawRange !== undefined && (!spec.drawRange || typeof spec.drawRange !== "object" || Array.isArray(spec.drawRange))) {
    memoryEstimateError("drawRange", "drawRange must be an object.");
  }
  if (spec.bounds !== undefined && (!spec.bounds || typeof spec.bounds !== "object" || Array.isArray(spec.bounds))) {
    memoryEstimateError("bounds", "bounds must be an object.");
  }
  if (spec.morphTargets !== undefined) {
    if (!Array.isArray(spec.morphTargets)) memoryEstimateError("morphTargets", "morphTargets must be an array.");
    memoryMultiply(memorySize(spec.morphTargets.length, "morphTargets"), memoryMultiply(vertexCount, 12, "morphBytes"), "morphBytes");
    for (const [index, target] of spec.morphTargets.entries()) {
      if (!target || typeof target !== "object") continue; // The shared morph validator reports the malformed target.
      for (const key of Reflect.ownKeys(target)) {
        if (typeof key === "symbol" && Object.prototype.propertyIsEnumerable.call(target, key)) memoryUnsupportedField(`morphTargets[${index}].${String(key)}`);
      }
    }
  }

  const normalized = normalizeGeometryAttributes(spec);
  validateGeometryMetadata(spec, normalized);
  for (const [index, target] of (spec.morphTargets ?? []).entries()) {
    for (const channel of ["positions", "normals", "tangents", "colors"] as const) {
      const data = target[channel];
      if (data === undefined) continue;
      const field = `morphTargets[${index}].${channel}`;
      record(data, field, "numeric");
    }
  }

  let typedBufferBytes = 0;
  let typedViewBytes = 0;
  for (const { size, ranges } of buffers.values()) {
    typedBufferBytes = memoryAdd(typedBufferBytes, size, "typedBufferBytes");
    ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let start = 0;
    let end = 0;
    for (const [nextStart, nextEnd] of ranges) {
      if (nextStart > end) {
        typedViewBytes = memoryAdd(typedViewBytes, end - start, "typedViewBytes");
        start = nextStart;
      }
      end = Math.max(end, nextEnd);
    }
    typedViewBytes = memoryAdd(typedViewBytes, end - start, "typedViewBytes");
  }
  const estimatedBytes = memoryAdd(memoryAdd(numberArrayBytes, colorStringBytes, "cpu"), typedBufferBytes, "cpu");

  return {
    cpu: { numberArrayBytes, colorStringBytes, typedBufferBytes, typedViewBytes, estimatedBytes },
    logicalUpload: geometryUploadLayout(spec, normalized)
  };
}

/** Shared staging estimate for already validated streams. */
export function geometryUploadLayout(
  spec: AuraCustomGeometrySpec, normalized: ReturnType<typeof normalizeGeometryAttributes>
): AuraGeometryMemoryEstimate["logicalUpload"] {
  let morphBytes = 0;
  for (const target of spec.morphTargets ?? []) {
    for (const channel of ["positions", "normals", "tangents", "colors"] as const) {
      morphBytes = memoryAdd(morphBytes, memoryMultiply(target[channel]?.length ?? 0, 4, "morphBytes"), "morphBytes");
    }
  }
  // Match createProductionGeometryFromCustomSpec/customAttributeLayout: the
  // renderer repacks the source, and only normalized 8/16-bit vec2/vec4
  // attributes keep their integer format. Other custom fields become floats.
  let vertexStrideBytes = 24 + (normalized.uvs ? 8 : 0) + (normalized.uv1s ? 8 : 0) + (normalized.colors ? 16 : 0) + (normalized.tangents ? 16 : 0);
  for (const entry of normalized.custom) {
    const source = spec.attributes![entry.name]!;
    const raw = source.data;
    let bytes = 4;
    if (source.normalized && (entry.itemSize === 2 || entry.itemSize === 4)) {
      if (raw instanceof Int8Array || raw instanceof Uint8Array) bytes = 1;
      else if (raw instanceof Int16Array || raw instanceof Uint16Array) bytes = 2;
    }
    const alignment = Math.min(4, bytes * entry.itemSize);
    vertexStrideBytes = memoryAdd(vertexStrideBytes, (alignment - vertexStrideBytes % alignment) % alignment, "vertexStrideBytes");
    vertexStrideBytes = memoryAdd(vertexStrideBytes, bytes * entry.itemSize, "vertexStrideBytes");
  }
  vertexStrideBytes = memoryAdd(vertexStrideBytes, (4 - vertexStrideBytes % 4) % 4, "vertexStrideBytes");
  const vertexBytes = memoryMultiply(normalized.vertexCount, vertexStrideBytes, "vertexBytes");
  let indexBytes = 0;
  if (normalized.indices) {
    const bytes = normalized.indices.some((index) => index > 65535) ? 4 : 2;
    indexBytes = memoryMultiply(normalized.indices.length, bytes, "indexBytes");
  }
  const totalBytes = memoryAdd(memoryAdd(vertexBytes, indexBytes, "logicalUpload"), morphBytes, "logicalUpload");
  return { vertexStrideBytes, vertexBytes, indexBytes, morphBytes, totalBytes };
}

function storedArray(storage: AuraAttributeStorage, values: number[]): AuraCustomVertexAttributeData {
  switch (storage) {
    case "number": return values;
    case "float32": return Float32Array.from(values);
    case "int8": return Int8Array.from(values);
    case "uint8": return Uint8Array.from(values);
    case "int16": return Int16Array.from(values);
    case "uint16": return Uint16Array.from(values);
    case "int32": return Int32Array.from(values);
    case "uint32": return Uint32Array.from(values);
    default: throw new Error("Unsupported attribute storage.");
  }
}

function layout(attribute: AttributeLayout, count?: number): { stride: number; offset: number; count: number } {
  const { itemSize, data } = attribute;
  if (![1, 2, 3, 4].includes(itemSize)) throw new Error("Attribute itemSize must be 1, 2, 3 or 4.");
  for (const key of Reflect.ownKeys(attribute)) {
    if (!Object.prototype.propertyIsEnumerable.call(attribute, key)) continue;
    if (typeof key === "string" && ["itemSize", "data", "normalized", "stride", "offset"].includes(key)) continue;
    throw new Error(`Unsupported attribute metadata ${String(key)}.`);
  }
  if (attribute.normalized !== undefined && typeof attribute.normalized !== "boolean") throw new Error("Attribute normalized must be boolean.");
  const stride = attribute.stride ?? itemSize;
  const offset = attribute.offset ?? 0;
  if (!Number.isInteger(stride) || stride < itemSize || !Number.isInteger(offset) || offset < 0 || offset + itemSize > stride) {
    throw new Error("Attribute stride and offset must describe components within each vertex.");
  }
  const inferredCount = data.length < offset + itemSize ? 0 : 1 + Math.floor((data.length - offset - itemSize) / stride);
  const actualCount = count ?? inferredCount;
  if (!Number.isSafeInteger(actualCount) || actualCount < 0 || (actualCount > 0 && (actualCount - 1) * stride + offset + itemSize > data.length)) {
    throw new Error("Attribute data does not contain the requested vertex count.");
  }
  if (count === undefined && attribute.stride === undefined && attribute.offset === undefined && data.length % itemSize !== 0) {
    throw new Error("Packed attribute data must contain complete vertices.");
  }
  return { stride, offset, count: actualCount };
}

/**
 * Pack attributes in sorted name order into an owned buffer without changing their numeric values.
 * Attributes are laid out vertex by vertex, and each one's source array type is recorded so
 * `deinterleaveAuraAttributes` can restore it. Every attribute must describe the same number of vertices; pass
 * `requestedVertexCount` to read only that many. Throws for unequal counts, a non-finite value, or
 * `normalized` on float data.
 *
 * @example
 * import { interleaveAuraAttributes } from "@aura3d/engine/geometry-tools";
 *
 * const packed = interleaveAuraAttributes({
 *   wind: { itemSize: 2, data: [0, 0, 1, 0, 1, 1] },
 *   heat: { itemSize: 1, data: new Uint8Array([10, 20, 30]), normalized: true }
 * });
 * // packed.stride is 3 and packed.data is [10, 0, 0, 20, 1, 0, 30, 1, 1]: "heat" sorts before "wind".
 * const heatOffset = packed.attributes.heat!.offset; // 0
 */
export function interleaveAuraAttributes(attributes: Readonly<Record<string, AuraCustomVertexAttributeSpec>>, requestedVertexCount?: number): AuraInterleavedAttributes {
  if (requestedVertexCount !== undefined && (!Number.isSafeInteger(requestedVertexCount) || requestedVertexCount < 0)) {
    throw new Error("Requested vertex count must be a non-negative safe integer.");
  }
  const names = Object.keys(attributes).sort();
  if (names.length === 0) return { data: [], vertexCount: requestedVertexCount ?? 0, stride: 0, attributes: {} };
  let vertexCount: number | undefined;
  let stride = 0;
  const fields: Record<string, { itemSize: 1 | 2 | 3 | 4; offset: number; storage: AuraAttributeStorage; normalized?: boolean }> = Object.create(null);
  const layouts = names.map((name) => {
    const attribute = attributes[name] as AttributeLayout;
    const resolved = layout(attribute, requestedVertexCount);
    if (vertexCount !== undefined && resolved.count !== vertexCount) throw new Error("Interleaved attributes must have equal vertex counts.");
    vertexCount = resolved.count;
    const storage = attributeStorage(attribute.data);
    if (attribute.normalized && (storage === "number" || storage === "float32")) throw new Error("Normalized attributes require integer storage.");
    fields[name] = { itemSize: attribute.itemSize, offset: stride, storage, ...(attribute.normalized !== undefined ? { normalized: attribute.normalized } : {}) };
    stride += attribute.itemSize;
    return resolved;
  });
  const count = vertexCount ?? 0;
  const data = new Array<number>(count * stride);
  for (let field = 0; field < names.length; field++) {
    const source = attributes[names[field]] as AttributeLayout;
    const sourceLayout = layouts[field];
    const targetOffset = fields[names[field]].offset;
    for (let vertex = 0; vertex < count; vertex++) for (let component = 0; component < source.itemSize; component++) {
      const value = source.data[vertex * sourceLayout.stride + sourceLayout.offset + component];
      if (!Number.isFinite(value)) throw new Error("Attribute values must be finite.");
      data[vertex * stride + targetOffset + component] = value;
    }
  }
  return { data, vertexCount: count, stride, attributes: fields };
}

/**
 * Reverse interleaving into independent packed arrays; no input buffer is shared.
 * Each array is rebuilt in the array type recorded for its attribute. Throws when the dimensions do not match
 * `data`, fields overlap, a value is not finite, or a value does not fit the recorded array type (for example
 * 300 in a `Uint8Array`).
 *
 * @example
 * import { deinterleaveAuraAttributes, interleaveAuraAttributes } from "@aura3d/engine/geometry-tools";
 *
 * const packed = interleaveAuraAttributes({
 *   wind: { itemSize: 2, data: new Float32Array([0, 0, 1, 0, 1, 1]) },
 *   heat: { itemSize: 1, data: new Uint8Array([10, 20, 30]) }
 * });
 * const separate = deinterleaveAuraAttributes(packed);
 * const heat = separate.heat!.data; // Uint8Array [10, 20, 30]
 */
export function deinterleaveAuraAttributes(input: AuraInterleavedAttributes | AuraInterleavedViews): Readonly<Record<string, AuraCustomVertexAttributeSpec>> {
  if ("buffer" in input) {
    return Object.fromEntries(Object.entries(input.attributes).map(([name, view]) => [name, deepCloneAuraAttribute(view, input.vertexCount)]));
  }
  if (!Number.isSafeInteger(input.vertexCount) || input.vertexCount < 0 || !Number.isInteger(input.stride) || input.stride < 0 || input.data.length !== input.vertexCount * input.stride) {
    throw new Error("Invalid interleaved buffer dimensions.");
  }
  const result: Record<string, AuraCustomVertexAttributeSpec> = Object.create(null);
  const occupied = new Set<number>();
  for (const name of Object.keys(input.attributes).sort()) {
    const field = input.attributes[name];
    if (![1, 2, 3, 4].includes(field.itemSize) || !Number.isInteger(field.offset) || field.offset < 0 || field.offset + field.itemSize > input.stride) {
      throw new Error(`Invalid interleaved field ${name}.`);
    }
    for (const key of Reflect.ownKeys(field)) {
      if (!Object.prototype.propertyIsEnumerable.call(field, key)) continue;
      if (typeof key === "string" && ["itemSize", "offset", "storage", "normalized"].includes(key)) continue;
      throw new Error(`Unsupported interleaved field metadata ${String(key)}.`);
    }
    if (field.normalized !== undefined && typeof field.normalized !== "boolean") throw new Error("Attribute normalized must be boolean.");
    for (let c = 0; c < field.itemSize; c++) {
      if (occupied.has(field.offset + c)) throw new Error("Interleaved fields overlap.");
      occupied.add(field.offset + c);
    }
    const data = new Array<number>(input.vertexCount * field.itemSize);
    for (let v = 0; v < input.vertexCount; v++) for (let c = 0; c < field.itemSize; c++) {
      const value = input.data[v * input.stride + field.offset + c];
      if (!Number.isFinite(value)) throw new Error("Attribute values must be finite.");
      data[v * field.itemSize + c] = value;
    }
    const restored = storedArray(field.storage, data);
    if (Array.from(restored).some((value, i) => value !== data[i])) throw new Error(`Interleaved field ${name} cannot be represented by its storage type.`);
    if (field.normalized && (field.storage === "number" || field.storage === "float32")) throw new Error("Normalized attributes require integer storage.");
    result[name] = { itemSize: field.itemSize, data: restored, ...(field.normalized !== undefined ? { normalized: field.normalized } : {}) };
  }
  return result;
}

function indexStream(spec: AuraCustomGeometrySpec, vertexCount: number): number[] {
  return spec.indices?.length ? Array.from(spec.indices) : Array.from({ length: vertexCount }, (_, i) => i);
}

function copyPacked(source: ArrayLike<number>, size: number, newToOld: readonly number[]): Float32Array {
  const result = new Float32Array(newToOld.length * size);
  for (let i = 0; i < newToOld.length; i++) for (let c = 0; c < size; c++) result[i * size + c] = source[newToOld[i] * size + c];
  return result;
}

function copyCustom(attribute: AttributeLayout, count: number, newToOld: readonly number[]): AuraCustomVertexAttributeSpec {
  const sourceLayout = layout(attribute, count);
  const values = new Array<number>(newToOld.length * attribute.itemSize);
  for (let i = 0; i < newToOld.length; i++) for (let c = 0; c < attribute.itemSize; c++) {
    values[i * attribute.itemSize + c] = attribute.data[newToOld[i] * sourceLayout.stride + sourceLayout.offset + c];
  }
  // Preserve the source integer/float storage type and normalized flag while packing it.
  const original = attribute.data;
  const data = Array.isArray(original) ? values : new (original.constructor as { new(values: ArrayLike<number>): typeof original })(values);
  const { stride: _stride, offset: _offset, ...metadata } = attribute;
  return { ...metadata, data } as AuraCustomVertexAttributeSpec;
}

/** Copy only this attribute's components to owned packed storage, preserving normalization. */
export function deepCloneAuraAttribute(attribute: AuraCustomVertexAttributeSpec, vertexCount?: number): AuraCustomVertexAttributeSpec {
  const { count } = layout(attribute, vertexCount);
  return copyCustom(attribute, count, Array.from({ length: count }, (_, i) => i));
}

/** Independent, packed geometry with the original vertex order and indexing mode. */
export function deinterleaveAuraGeometry(spec: AuraCustomGeometrySpec): AuraCustomGeometrySpec {
  const normalized = normalizeGeometryAttributes(spec);
  const order = Array.from({ length: normalized.vertexCount }, (_, i) => i);
  const copy = remapVertices(spec, normalized, order);
  return { ...copy, indices: spec.indices.length ? copy.indices : spec.indices.slice() };
}

/** Views share one allocation. Attribute offsets and strides are in elements of the corresponding typed array. */
export interface AuraInterleavedViews {
  readonly buffer: ArrayBuffer;
  readonly byteStride: number;
  readonly vertexCount: number;
  readonly attributes: Readonly<Record<string, AuraCustomVertexAttributeSpec & {
    readonly data: Exclude<AuraCustomVertexAttributeData, readonly number[]>;
    readonly stride: number;
    readonly offset: number;
  }>>;
}

/**
 * Interleave typed attributes in name order with natural alignment, preserving integer normalization.
 * For example, vertex v begins at v * stride + offset in each view. Use the scalar
 * interleaveAuraAttributes variant for plain number arrays requiring double precision.
 */
export function interleaveAuraAttributeViews(
  attributes: Readonly<Record<string, AuraCustomVertexAttributeSpec>>, requestedVertexCount?: number
): AuraInterleavedViews {
  let count = requestedVertexCount;
  if (count !== undefined && (!Number.isSafeInteger(count) || count < 0)) throw new Error("Invalid vertex count.");
  let byteStride = 0;
  let alignment = 1;
  const fields = Object.keys(attributes).sort().map((name) => {
    const source = attributes[name];
    const resolved = layout(source, requestedVertexCount);
    if (count !== undefined && resolved.count !== count) throw new Error("Interleaved attributes must have equal vertex counts.");
    count = resolved.count;
    const storage = attributeStorage(source.data);
    if (storage === "number") throw new Error("Shared interleaving requires typed arrays.");
    if (source.normalized && storage === "float32") throw new Error("Normalized attributes require integer storage.");
    const typed = source.data as Exclude<AuraCustomVertexAttributeData, readonly number[]>;
    const bytes = typed.BYTES_PER_ELEMENT;
    alignment = Math.max(alignment, bytes);
    const byteOffset = Math.ceil(byteStride / bytes) * bytes;
    byteStride = byteOffset + source.itemSize * bytes;
    return { name, source, resolved, typed, bytes, byteOffset };
  });
  byteStride = Math.ceil(byteStride / alignment) * alignment;
  const vertexCount = count ?? 0;
  const buffer = new ArrayBuffer(vertexCount * byteStride);
  const views: Record<string, AuraInterleavedViews["attributes"][string]> = Object.create(null);
  for (const { name, source, resolved, typed, bytes, byteOffset } of fields) {
    const data = new (typed.constructor as { new(buffer: ArrayBuffer): typeof typed })(buffer);
    const stride = byteStride / bytes;
    const offset = byteOffset / bytes;
    for (let i = 0; i < vertexCount; i++) for (let c = 0; c < source.itemSize; c++) {
      const value = typed[i * resolved.stride + resolved.offset + c];
      if (!Number.isFinite(value)) throw new Error("Attribute values must be finite.");
      data[i * stride + offset + c] = value;
    }
    views[name] = { ...source, data, stride, offset };
  }
  return { buffer, byteStride, vertexCount, attributes: views };
}

function boundsOf(positions: ArrayLike<number>): { min: AuraRootVec3; max: AuraRootVec3 } | undefined {
  if (!positions.length) return undefined;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const value = positions[i];
    if (!Number.isFinite(value)) throw new Error("Geometry positions must be finite.");
    min[i % 3] = Math.min(min[i % 3], value);
    max[i % 3] = Math.max(max[i % 3], value);
  }
  return { min, max };
}

function conservativeBounds(positions: ArrayLike<number>, authored: AuraCustomGeometrySpec["bounds"]): AuraCustomGeometrySpec["bounds"] {
  const computed = boundsOf(positions);
  if (!authored) return computed;
  if (!computed) return { min: [...authored.min] as AuraRootVec3, max: [...authored.max] as AuraRootVec3 };
  return {
    min: [Math.min(computed.min[0], authored.min[0]), Math.min(computed.min[1], authored.min[1]), Math.min(computed.min[2], authored.min[2])],
    max: [Math.max(computed.max[0], authored.max[0]), Math.max(computed.max[1], authored.max[1]), Math.max(computed.max[2], authored.max[2])]
  };
}

/**
 * Copy vertices according to new-to-old indices (`newToOld[i]` is the source vertex of output vertex `i`),
 * including morphs and custom attributes; standard streams come back as `Float32Array` data and custom
 * attributes keep their array type. `indexRemap`, when supplied, provides one output index for each original
 * index entry; without it, references use the first copy of each old vertex. Group and draw ranges address
 * index entries, so they remain unchanged, and unreferenced vertices may be omitted. Throws when an index
 * entry refers to a vertex that `newToOld` leaves out.
 *
 * @example
 * import { remapAuraGeometryVertices, type AuraCustomGeometrySpec } from "@aura3d/engine/geometry-tools";
 *
 * const quad: AuraCustomGeometrySpec = {
 *   kind: "aura-custom-geometry",
 *   positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
 *   indices: [0, 1, 2, 0, 2, 3]
 * };
 * // Give the second triangle its own copies of vertices 0 and 2, so the two triangles share nothing.
 * const unshared = remapAuraGeometryVertices(quad, [0, 1, 2, 3, 0, 2], [0, 1, 2, 4, 5, 3]);
 * // unshared has 6 vertices and indices [0, 1, 2, 4, 5, 3].
 */
export function remapAuraGeometryVertices(spec: AuraCustomGeometrySpec, newToOld: readonly number[], indexRemap?: readonly number[]): AuraCustomGeometrySpec {
  return remapVertices(spec, normalizeGeometryAttributes(spec), newToOld, indexRemap);
}

function remapVertices(
  spec: AuraCustomGeometrySpec, normalized: ReturnType<typeof normalizeGeometryAttributes>,
  newToOld: readonly number[], indexRemap?: readonly number[]
): AuraCustomGeometrySpec {
  validateGeometryMetadata(spec, normalized);
  const oldIndices = indexStream(spec, normalized.vertexCount);
  const first = new Int32Array(normalized.vertexCount).fill(-1);
  newToOld.forEach((old, next) => {
    if (!Number.isInteger(old) || old < 0 || old >= normalized.vertexCount) throw new Error("Vertex remap is out of range.");
    if (first[old] < 0) first[old] = next;
  });
  if (indexRemap && indexRemap.length !== oldIndices.length) throw new Error("Index remap must match the source index count.");
  const newIndices = oldIndices.map((old, i) => {
    const next = indexRemap ? indexRemap[i] : first[old];
    if (!Number.isInteger(next) || next < 0 || next >= newToOld.length || newToOld[next] !== old) throw new Error("Index remap must reference a copy of the original vertex.");
    return next;
  });
  const attributes: Record<string, AuraCustomVertexAttributeSpec> = Object.create(null);
  for (const [name, attribute] of Object.entries(spec.attributes ?? {})) attributes[name] = copyCustom(attribute as AttributeLayout, normalized.vertexCount, newToOld);
  const positions = copyPacked(normalized.positions, 3, newToOld);
  const morphTargets = spec.morphTargets?.map((target) => {
    return {
      ...target,
      positions: copyPacked(target.positions, 3, newToOld),
      ...(target.normals !== undefined ? { normals: copyPacked(target.normals, 3, newToOld) } : {}),
      ...(target.tangents !== undefined ? { tangents: copyPacked(target.tangents, 3, newToOld) } : {}),
      ...(target.colors !== undefined ? { colors: copyPacked(target.colors, target.colors.length === normalized.vertexCount * 4 ? 4 : 3, newToOld) } : {})
    };
  });
  return {
    ...spec,
    positions,
    normals: normalized.normals ? copyPacked(normalized.normals, 3, newToOld) : undefined,
    ...(normalized.tangents ? { tangents: copyPacked(normalized.tangents, 4, newToOld) } : {}),
    uvs: normalized.uvs ? copyPacked(normalized.uvs, 2, newToOld) : undefined,
    uv1s: normalized.uv1s ? copyPacked(normalized.uv1s, 2, newToOld) : undefined,
    colors: normalized.colors ? copyPacked(normalized.colors, 4, newToOld) : undefined,
    attributes: spec.attributes ? attributes : undefined,
    morphTargets,
    indices: newToOld.length > 65536 ? Uint32Array.from(newIndices) : Uint16Array.from(newIndices),
    groups: spec.groups?.map((group) => ({ ...group })),
    drawRange: spec.drawRange ? { ...spec.drawRange } : undefined,
    bounds: conservativeBounds(positions, spec.bounds)
  };
}

/** The result of `weldAuraGeometry`: the welded geometry and the two maps between old and new vertex numbers. */
export interface AuraWeldResult {
  /** The welded copy, with indices that point at the merged vertices. */
  readonly geometry: AuraCustomGeometrySpec;
  /** For each original vertex, the resulting vertex index. */
  readonly oldToNew: readonly number[];
  /** For each resulting vertex, its retained original vertex index. */
  readonly newToOld: readonly number[];
}

/**
 * Weld nearby positions only when every other attribute and morph value agrees exactly.
 * "Nearby" means Euclidean distance at most `tolerance` (default `0.000001`, in the geometry's units), and "exactly" is strict:
 * `0` and `-0` count as different values. A hard edge whose two sides carry different normals therefore
 * stays split; remove the normals first to weld by position alone. The source is not modified.
 *
 * @example
 * import { weldAuraGeometry, type AuraCustomGeometrySpec } from "@aura3d/engine/geometry-tools";
 *
 * // Two triangles that repeat the two vertices of their shared edge.
 * const soup: AuraCustomGeometrySpec = {
 *   kind: "aura-custom-geometry",
 *   positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0],
 *   indices: []
 * };
 * const { geometry, oldToNew } = weldAuraGeometry(soup);
 * // 4 vertices remain, and oldToNew is [0, 1, 2, 0, 2, 3].
 */
export function weldAuraGeometry(spec: AuraCustomGeometrySpec, tolerance = 1e-6): AuraWeldResult {
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error("Weld tolerance must be finite and non-negative.");
  const normalized = normalizeGeometryAttributes(spec);
  validateGeometryMetadata(spec, normalized);
  boundsOf(normalized.positions);
  const extra: { data: ArrayLike<number>; itemSize: number; stride: number; offset: number }[] = [];
  if (normalized.normals) extra.push({ data: normalized.normals, itemSize: 3, stride: 3, offset: 0 });
  if (normalized.tangents) extra.push({ data: normalized.tangents, itemSize: 4, stride: 4, offset: 0 });
  if (normalized.uvs) extra.push({ data: normalized.uvs, itemSize: 2, stride: 2, offset: 0 });
  if (normalized.uv1s) extra.push({ data: normalized.uv1s, itemSize: 2, stride: 2, offset: 0 });
  if (normalized.colors) extra.push({ data: normalized.colors, itemSize: 4, stride: 4, offset: 0 });
  for (const attr of Object.values(spec.attributes ?? {})) {
    const a = attr as AttributeLayout;
    const resolved = layout(a, normalized.vertexCount);
    extra.push({ data: a.data, itemSize: a.itemSize, stride: resolved.stride, offset: resolved.offset });
  }
  for (const target of spec.morphTargets ?? []) {
    extra.push({ data: target.positions, itemSize: 3, stride: 3, offset: 0 });
    if (target.normals) extra.push({ data: target.normals, itemSize: 3, stride: 3, offset: 0 });
    if (target.tangents) extra.push({ data: target.tangents, itemSize: 3, stride: 3, offset: 0 });
    if (target.colors) {
      const size = target.colors.length === normalized.vertexCount * 4 ? 4 : 3;
      extra.push({ data: target.colors, itemSize: size, stride: size, offset: 0 });
    }
  }
  const position = normalized.positions;
  const buckets = new Map<string, number[]>();
  const newToOld: number[] = [];
  const oldToNew = new Array<number>(normalized.vertexCount);
  const same = (a: number, b: number): boolean => {
    if (Math.hypot(position[a * 3] - position[b * 3], position[a * 3 + 1] - position[b * 3 + 1], position[a * 3 + 2] - position[b * 3 + 2]) > tolerance) return false;
    for (const attr of extra) for (let c = 0; c < attr.itemSize; c++) {
      if (!Object.is(attr.data[a * attr.stride + attr.offset + c], attr.data[b * attr.stride + attr.offset + c])) return false;
    }
    return true;
  };
  for (let vertex = 0; vertex < normalized.vertexCount; vertex++) {
    const point = [position[vertex * 3], position[vertex * 3 + 1], position[vertex * 3 + 2]];
    const cell = tolerance === 0 ? point : point.map((value) => Math.floor(value / tolerance));
    let match = -1;
    const offsets = tolerance === 0 ? [0] : [-1, 0, 1];
    outer: for (const x of offsets) for (const y of offsets) for (const z of offsets) {
      const key = `${cell[0] + x},${cell[1] + y},${cell[2] + z}`;
      for (const candidate of buckets.get(key) ?? []) if (same(vertex, newToOld[candidate])) { match = candidate; break outer; }
    }
    if (match < 0) {
      match = newToOld.length;
      newToOld.push(vertex);
      const key = cell.join(",");
      const bucket = buckets.get(key) ?? [];
      bucket.push(match);
      buckets.set(key, bucket);
    }
    oldToNew[vertex] = match;
  }
  // Welding deliberately makes multiple old vertices share one output vertex.
  // Build a remap against the retained vertices, then replace the index stream.
  const retainedSource: AuraCustomGeometrySpec = { ...spec, indices: Uint32Array.from(newToOld), groups: undefined, drawRange: undefined };
  const retained = remapAuraGeometryVertices(retainedSource, newToOld);
  const indices = indexStream(spec, normalized.vertexCount).map((old) => oldToNew[old]);
  return { geometry: { ...retained, indices: newToOld.length > 65536 ? Uint32Array.from(indices) : Uint16Array.from(indices), groups: spec.groups?.map((g) => ({ ...g })), drawRange: spec.drawRange ? { ...spec.drawRange } : undefined }, oldToNew, newToOld };
}

/**
 * Merge adjacent groups without reordering draw calls. Unchanged geometry buffers are shared.
 * Two groups merge when the second starts where the first ends and both use the same material; a missing
 * `materialIndex` counts as `0`. Fewer groups means fewer draw calls.
 *
 * @example
 * import { mergeAuraGeometryGroups, type AuraCustomGeometrySpec } from "@aura3d/engine/geometry-tools";
 *
 * const twoGroups: AuraCustomGeometrySpec = {
 *   kind: "aura-custom-geometry",
 *   positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
 *   indices: [0, 1, 2, 0, 2, 3],
 *   groups: [{ start: 0, count: 3, materialIndex: 0 }, { start: 3, count: 3, materialIndex: 0 }]
 * };
 * const merged = mergeAuraGeometryGroups(twoGroups);
 * // merged.groups is [{ start: 0, count: 6, materialIndex: 0 }].
 */
export function mergeAuraGeometryGroups(spec: AuraCustomGeometrySpec): AuraCustomGeometrySpec {
  validateGeometryMetadata(spec, normalizeGeometryAttributes(spec));
  const merged: { start: number; count: number; materialIndex?: number }[] = [];
  for (const group of spec.groups ?? []) {
    if (!Number.isInteger(group.start) || group.start < 0 || !Number.isInteger(group.count) || group.count < 0) throw new Error("Group ranges must be non-negative integers.");
    const previous = merged[merged.length - 1];
    if (previous && previous.start + previous.count === group.start && (previous.materialIndex ?? 0) === (group.materialIndex ?? 0)) previous.count += group.count;
    else merged.push({ ...group });
  }
  return { ...spec, groups: spec.groups ? merged : undefined };
}

/**
 * Group complete primitives by material in first-use order. Returns owned geometry
 * plus bidirectional maps of index entries (sequential vertex slots for triangle soup).
 * Requires a complete partition and a full draw range so no primitive is lost or added.
 */
export function regroupAuraGeometryByMaterial(spec: AuraCustomGeometrySpec): {
  geometry: AuraCustomGeometrySpec;
  oldToNew: number[];
  newToOld: number[];
} {
  const geometry = deinterleaveAuraGeometry(spec);
  const vertexCount = geometry.positions.length / 3;
  const source = indexStream(spec, vertexCount);
  if (spec.drawRange && (spec.drawRange.start !== 0 || spec.drawRange.count < source.length)) {
    throw new Error("Material regrouping requires a full draw range.");
  }
  const size = spec.topology === "points" ? 1 : spec.topology === "lines" ? 2 : 3;
  const partition = spec.groups?.length ? spec.groups : [{ start: 0, count: source.length, materialIndex: 0 }];
  const byMaterial = new Map<number, number[]>();
  const oldToNew = new Array<number>(source.length).fill(-1);
  for (const { start, count, materialIndex = 0 } of partition) {
    if (start % size || count % size) throw new Error("Material groups must contain complete primitives.");
    if (!count) continue;
    const slots = byMaterial.get(materialIndex) ?? [];
    for (let slot = start; slot < start + count; slot++) slots.push(slot);
    byMaterial.set(materialIndex, slots);
  }
  const newToOld: number[] = [];
  const groups = [];
  for (const [materialIndex, slots] of byMaterial) {
    groups.push({ materialIndex, start: newToOld.length, count: slots.length });
    for (const slot of slots) {
      if (oldToNew[slot] !== -1) throw new Error("Material groups must not overlap.");
      oldToNew[slot] = newToOld.length;
      newToOld.push(slot);
    }
  }
  if (newToOld.length !== source.length) throw new Error("Material groups must cover the entire mesh.");
  const Index = vertexCount > 65536 ? Uint32Array : Uint16Array;
  const indices = new Index(newToOld.length);
  for (let slot = 0; slot < indices.length; slot++) indices[slot] = source[newToOld[slot]];
  return { geometry: { ...geometry, groups, indices }, oldToNew, newToOld };
}

/**
 * Convert a triangle strip or fan to indexed triangles, preserving winding.
 * `sourceTopology` says how to read the geometry's index list (or its vertex order when it has none);
 * `"triangles"` just returns a copy. Triangles that repeat a vertex are dropped. Throws for geometry with
 * groups or a draw range, or when no triangle is left.
 *
 * @example
 * import { convertAuraTriangleTopology, type AuraCustomGeometrySpec } from "@aura3d/engine/geometry-tools";
 *
 * // Four vertices in strip order: bottom-left, top-left, bottom-right, top-right.
 * const strip: AuraCustomGeometrySpec = {
 *   kind: "aura-custom-geometry",
 *   positions: [0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0],
 *   indices: []
 * };
 * const list = convertAuraTriangleTopology(strip, "triangle-strip");
 * // list.indices is [0, 1, 2, 2, 1, 3].
 */
export function convertAuraTriangleTopology(spec: AuraCustomGeometrySpec, sourceTopology: "triangles" | "triangle-strip" | "triangle-fan"): AuraCustomGeometrySpec {
  if (spec.topology && spec.topology !== "triangles") throw new Error("Triangle conversion requires triangle geometry.");
  const normalized = normalizeGeometryAttributes(spec);
  validateGeometryMetadata(spec, normalized);
  const source = indexStream(spec, normalized.vertexCount);
  if (sourceTopology === "triangles") {
    if (source.length % 3 !== 0) throw new Error("Triangle index count must be divisible by three.");
    return remapAuraGeometryVertices(spec, Array.from({ length: normalized.vertexCount }, (_, i) => i));
  }
  if (sourceTopology !== "triangle-strip" && sourceTopology !== "triangle-fan") throw new Error("Unsupported triangle topology.");
  // Group/draw boundaries start a new primitive; rejecting them avoids changing that meaning.
  if (spec.groups?.length || spec.drawRange) throw new Error("Strip/fan conversion with groups or draw range requires explicit segmentation.");
  const triangles: number[] = [];
  for (let i = 2; i < source.length; i++) {
    const a = sourceTopology === "triangle-fan" ? source[0] : source[i - 2];
    const b = source[i - 1];
    const c = source[i];
    if (a === b || b === c || a === c) continue;
    if (sourceTopology === "triangle-strip" && i % 2 === 1) triangles.push(b, a, c);
    else triangles.push(a, b, c);
  }
  // Empty indices mean non-indexed drawing in Aura geometry, so an empty list
  // would accidentally draw the source vertices rather than an empty mesh.
  if (triangles.length === 0) throw new Error("Triangle strip or fan has no non-degenerate triangles.");
  const copied = remapAuraGeometryVertices(spec, Array.from({ length: normalized.vertexCount }, (_, i) => i));
  return { ...copied, topology: "triangles", indices: normalized.vertexCount > 65536 ? Uint32Array.from(triangles) : Uint16Array.from(triangles) };
}

/**
 * Evaluate relative morph deltas (the geometry default), or absolute targets, into an owned array.
 * Pass one weight per morph target. By default each target holds offsets that are scaled by its weight and
 * added to the base positions; with `relative: false` each target holds final positions and the result moves
 * toward them. Throws when the weight count does not match the target count.
 *
 * @example
 * import { evaluateAuraMorphPositions, type AuraCustomGeometrySpec } from "@aura3d/engine/geometry-tools";
 *
 * const flag: AuraCustomGeometrySpec = {
 *   kind: "aura-custom-geometry",
 *   positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
 *   indices: [0, 1, 2, 0, 2, 3],
 *   morphTargets: [{ name: "lift", positions: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1] }]
 * };
 * const halfLifted = evaluateAuraMorphPositions(flag, [0.5]);
 * // Every vertex has moved 0.5 along Z: [0, 0, 0.5, 1, 0, 0.5, 1, 1, 0.5, 0, 1, 0.5].
 */
export function evaluateAuraMorphPositions(spec: AuraCustomGeometrySpec, weights: readonly number[], options: { readonly relative?: boolean } = {}): Float32Array {
  return evaluateMorphPositions(spec, normalizeGeometryAttributes(spec), weights, options);
}

function evaluateMorphPositions(
  spec: AuraCustomGeometrySpec, normalized: ReturnType<typeof normalizeGeometryAttributes>,
  weights: readonly number[], options: { readonly relative?: boolean }
): Float32Array {
  assertGeometryMorphChannels(spec.morphTargets, normalized.vertexCount);
  const targets = spec.morphTargets ?? [];
  if (weights.length !== targets.length || weights.some((value) => !Number.isFinite(value))) throw new Error("Supply one finite weight per morph target.");
  const output = Float64Array.from(normalized.positions);
  targets.forEach((target, index) => {
    if (target.positions.length !== output.length) throw new Error("Morph target position count must match the geometry.");
    for (let i = 0; i < output.length; i++) {
      const value = target.positions[i];
      if (!Number.isFinite(value)) throw new Error("Morph target positions must be finite.");
      output[i] += weights[index] * (options.relative !== false ? value : value - normalized.positions[i]);
    }
  });
  const packed = Float32Array.from(output);
  if (packed.some((value) => !Number.isFinite(value))) throw new Error("Morph evaluation must produce finite float32 positions.");
  return packed;
}

/** Packed local-space joint palette (column-major mat4s) and per-vertex joint influences. */
export interface AuraGeometrySkin {
  readonly matrices: ArrayLike<number>;
  readonly joints: ArrayLike<number>;
  readonly weights: ArrayLike<number>;
  /** Defaults to four. */
  readonly influences?: 4 | 8;
}

/**
 * Apply relative (or absolute) morphs before local-space skinning. Matches the shader's
 * zero-weight fallback and uses the blended linear transform for authored normals.
 * The output contains unit normals when present, leaving zero vectors unchanged.
 */
export function evaluateAuraDeformedAttributes(
  spec: AuraCustomGeometrySpec, weights: readonly number[],
  options: { readonly relative?: boolean; readonly skin?: AuraGeometrySkin } = {}
): { positions: Float32Array; normals?: Float32Array } {
  const normalized = normalizeGeometryAttributes(spec);
  const positions = evaluateMorphPositions(spec, normalized, weights, options);
  const { vertexCount, normals: base } = normalized;
  const normals = base && Float64Array.from(base);
  spec.morphTargets?.forEach((target, index) => {
    if (!target.normals) return;
    if (!base || !normals) throw new Error("Morph normals require base normals.");
    for (let i = 0; i < normals.length; i++) {
      normals[i] += weights[index] * (target.normals[i] - (options.relative === false ? base[i] : 0));
    }
  });
  const skin = options.skin;
  if (skin) {
    const { matrices, joints, weights: jointWeights, influences = 4 } = skin;
    if ((influences !== 4 && influences !== 8) || joints.length !== vertexCount * influences ||
        jointWeights.length !== joints.length || matrices.length % 16 !== 0) {
      throw new Error("Invalid skin palette or influence dimensions.");
    }
    for (let i = 0; i < matrices.length; i++) if (!Number.isFinite(matrices[i])) throw new Error("Skin matrices must be finite.");
    const blend = new Float64Array(16);
    for (let vertex = 0; vertex < vertexCount; vertex++) {
      blend.fill(0);
      let total = 0;
      for (let lane = vertex * influences; lane < (vertex + 1) * influences; lane++) {
        const weight = jointWeights[lane];
        if (!Number.isFinite(weight) || weight < 0) throw new Error("Skin weights must be finite and non-negative.");
        if (weight === 0) continue;
        const joint = joints[lane];
        if (!Number.isInteger(joint) || joint < 0 || joint >= matrices.length / 16) throw new Error("Skin joint is outside the palette.");
        total += weight;
        for (let i = 0; i < 16; i++) blend[i] += weight * matrices[joint * 16 + i];
      }
      if (total <= 1e-4) continue;
      const offset = vertex * 3;
      applySkinTransform(positions, offset, blend, true);
      if (normals) applySkinTransform(normals, offset, blend, false);
    }
    if (positions.some((v) => !Number.isFinite(v))) throw new Error("Skinning must produce finite float32 positions.");
  }
  if (!normals) return { positions };
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (!Number.isFinite(length)) throw new Error("Deformation must produce finite normals.");
    if (length > 0) for (let axis = 0; axis < 3; axis++) normals[i + axis] /= length;
  }
  return { positions, normals: Float32Array.from(normals) };
}

function applySkinTransform(data: Float32Array | Float64Array, offset: number, matrix: Float64Array, point: boolean): void {
  const x = data[offset], y = data[offset + 1], z = data[offset + 2];
  for (let row = 0; row < 3; row++) {
    data[offset + row] = x * matrix[row] + y * matrix[4 + row] + z * matrix[8 + row] + (point ? matrix[12 + row] : 0);
  }
}

function creaseVertexRoots(positions: ArrayLike<number>, indices: readonly number[], faces: readonly (readonly number[])[], coincident: boolean): readonly number[] {
  const roots = Array.from({ length: positions.length / 3 }, (_, index) => index);
  const positionIds = new Map<string, number>();
  const positionAt = roots.map((vertex) => {
    const offset = vertex * 3;
    const key = `${positions[offset]},${positions[offset + 1]},${positions[offset + 2]}`;
    const existing = positionIds.get(key);
    if (existing !== undefined) return existing;
    positionIds.set(key, vertex);
    return vertex;
  });
  if (coincident) return positionAt;
  if (positionIds.size === roots.length) return roots;
  const rootOf = (vertex: number): number => {
    while (roots[vertex] !== vertex) {
      roots[vertex] = roots[roots[vertex]];
      vertex = roots[vertex];
    }
    return vertex;
  };
  const edges = new Map<string, [number, number, number][]>();
  faces.forEach((face, faceIndex) => {
    if (face.every((component) => component === 0)) return;
    const offset = faceIndex * 3;
    for (let corner = 0; corner < 3; corner += 1) {
      const start = indices[offset + corner];
      const end = indices[offset + (corner + 1) % 3];
      const opposite = indices[offset + (corner + 2) % 3];
      const startId = positionAt[start];
      const endId = positionAt[end];
      const key = startId < endId ? `${startId}:${endId}` : `${endId}:${startId}`;
      const uses = edges.get(key);
      if (uses) uses.push([start, end, opposite]);
      else edges.set(key, [[start, end, opposite]]);
    }
  });
  for (const uses of edges.values()) {
    if (uses.length !== 2) continue;
    const [[start, end, opposite], [otherStart, otherEnd, otherOpposite]] = uses;
    // Pair only unambiguous edges with opposite winding and distinct faces.
    if (positionAt[start] !== positionAt[otherEnd] || positionAt[opposite] === positionAt[otherOpposite]) continue;
    roots[rootOf(start)] = rootOf(otherEnd);
    roots[rootOf(end)] = rootOf(otherStart);
  }
  return roots.map((_, vertex) => rootOf(vertex));
}

/**
 * Calculate normals at each triangle corner. Weight by face area (default) or give
 * each face equal weight with `weighting: "uniform"`. Use `adjacency: "position"`
 * to include all exact position matches, even across disconnected corners.
 * An explicit adjacency setting overrides smoothAcrossSeams. A corner averages faces within
 * `creaseAngle` radians (`0` to pi) that share its source vertex or meet it through a seam
 * with matching edge endpoints and opposite winding. Pass `{ smoothAcrossSeams: false }` to
 * keep coincident disconnected shells separate when they share an edge's positions.
 * The output duplicates corners, retaining groups, UV splits, other attributes and morphs, so its
 * vertex count equals the index count. Throws when a morph target carries normal or tangent deltas, which
 * cannot be kept.
 *
 * @example
 * import { computeAuraCreasedNormals, type AuraCustomGeometrySpec } from "@aura3d/engine/geometry-tools";
 *
 * // Two faces of a box meeting at a right angle along the edge between vertices 1 and 2.
 * const corner: AuraCustomGeometrySpec = {
 *   kind: "aura-custom-geometry",
 *   positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, -1, 1, 1, -1],
 *   indices: [0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2]
 * };
 * // 30 degrees is less than the 90 degree fold, so the edge stays sharp.
 * const creased = computeAuraCreasedNormals(corner, Math.PI / 6);
 * // creased has 12 vertices: one per triangle corner.
 */
export function computeAuraCreasedNormals(
  spec: AuraCustomGeometrySpec,
  creaseAngle: number,
  options: {
    readonly smoothAcrossSeams?: boolean;
    readonly adjacency?: "index" | "edge" | "position";
    readonly weighting?: "area" | "uniform";
  } = {}
): AuraCustomGeometrySpec {
  if (!Number.isFinite(creaseAngle) || creaseAngle < 0 || creaseAngle > Math.PI) throw new Error("Crease angle must be between zero and pi radians.");
  if (spec.topology && spec.topology !== "triangles") throw new Error("Creased normals require triangle geometry.");
  const normalized = normalizeGeometryAttributes(spec);
  validateGeometryMetadata(spec, normalized);
  if (spec.morphTargets?.some((target) => target.normals !== undefined || target.tangents !== undefined)) {
    throw new Error("Creased normal recomputation cannot preserve morph normal or tangent deltas.");
  }
  const indices = indexStream(spec, normalized.vertexCount);
  if (indices.length % 3 !== 0) throw new Error("Triangle index count must be divisible by three.");
  const faces: [number, number, number][] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i], indices[i + 1], indices[i + 2]];
    const p = normalized.positions;
    const ab = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]];
    const ac = [p[c * 3] - p[a * 3], p[c * 3 + 1] - p[a * 3 + 1], p[c * 3 + 2] - p[a * 3 + 2]];
    faces.push([ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]]);
  }
  const adjacency = options.adjacency ?? (options.smoothAcrossSeams === false ? "index" : "edge");
  if (!["index", "edge", "position"].includes(adjacency)) throw new Error("Invalid crease adjacency.");
  const weighting = options.weighting ?? "area";
  if (weighting !== "area" && weighting !== "uniform") throw new Error("Invalid crease weighting.");
  const roots = adjacency === "index" ? undefined : creaseVertexRoots(normalized.positions, indices, faces, adjacency === "position");
  const incident: number[][] = Array.from({ length: normalized.vertexCount }, () => []);
  for (let i = 0; i < indices.length; i += 3) {
    const vertices = indices.slice(i, i + 3).map((index) => roots?.[index] ?? index);
    for (const vertex of new Set(vertices)) incident[vertex].push(i / 3);
  }
  const cosine = Math.cos(creaseAngle) - 1e-12;
  const normals = new Float32Array(indices.length * 3);
  for (let i = 0; i < indices.length; i++) {
    const face = faces[Math.floor(i / 3)];
    const faceLength = Math.hypot(...face);
    let x = 0, y = 0, z = 0;
    if (faceLength > 0) for (const neighborIndex of incident[roots?.[indices[i]] ?? indices[i]]) {
      const neighbor = faces[neighborIndex];
      const length = Math.hypot(...neighbor);
      if (length > 0 && (face[0] * neighbor[0] + face[1] * neighbor[1] + face[2] * neighbor[2]) / (faceLength * length) >= cosine) {
        const scale = weighting === "uniform" ? 1 / length : 1;
        x += neighbor[0] * scale; y += neighbor[1] * scale; z += neighbor[2] * scale;
      }
    }
    const length = Math.hypot(x, y, z);
    if (length > 0) { normals[i * 3] = x / length; normals[i * 3 + 1] = y / length; normals[i * 3 + 2] = z / length; }
  }
  const geometry = remapVertices(spec, normalized, indices, indices.map((_, i) => i));
  return { ...geometry, normals };
}
