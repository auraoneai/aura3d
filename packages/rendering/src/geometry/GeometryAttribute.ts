import { fromHalfFloat, toHalfFloat } from "../textures/TextureFormatInfo";
/**
 * Named vertex attributes for `Geometry`: the layout logic behind
 * `geometry.setAttribute / getAttribute / deleteAttribute` and the
 * `GeometryAttribute` view that reads and writes one attribute in place.
 *
 * A geometry stores its per-vertex attributes interleaved in one vertex
 * buffer (stream slot 0) and each group of per-instance attributes in its own
 * stream. An attribute is therefore a view (offset, stride, component type)
 * over a shared buffer, and a write marks only the bytes it touched for the
 * next upload.
 */

import type { Geometry } from "../Geometry";
import type { BufferUsageHint } from "../RenderDevice";
import { VertexBuffer } from "../VertexBuffer";
import {
  defaultShaderLocation,
  VertexFormat,
  assignCustomAttributeLocations,
  customAttributeSemantic,
  isCustomAttributeSemantic,
  vertexAttributeComponentBytes,
  type VertexAttribute,
  type VertexAttributeDescriptor,
  type VertexAttributeSemantic,
  type VertexAttributeType,
  type VertexStreamDescriptor
} from "../VertexFormat";

export const TYPED_ARRAYS = {
  float16: Uint16Array, float32: Float32Array, int8: Int8Array, uint8: Uint8Array, int16: Int16Array, uint16: Uint16Array, int32: Int32Array, uint32: Uint32Array
} as const;

/** Typed arrays an attribute can be created from; the array type selects the storage type. */
export type GeometryAttributeData =
  | Float32Array | Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array
  | readonly number[];

/**
 * Description of one named vertex attribute, passed to `geometry.setAttribute`.
 *
 * @example
 * ```ts
 * import { Geometry } from "@aura3d/engine/renderer";
 *
 * const geometry = Geometry.triangle();
 * // Three RGBA colours stored as bytes and read by the shader as 0..1.
 * geometry.setAttribute("color", { data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]), itemSize: 4, normalized: true });
 * // One offset per instance: the attribute advances once per drawn instance.
 * geometry.setAttribute("instanceOffset", { data: new Float32Array([0, 0, 0, 2, 0, 0]), itemSize: 3, instanced: true });
 * ```
 */
export interface GeometryAttributeSource {
  /** Component values, `itemSize` per element. A plain number array is stored as float32. */
  readonly data: GeometryAttributeData;
  /** Pack numeric values as IEEE binary16. Without this option Uint16Array stays integer storage. */
  readonly storage?: "float16";
  /** Components per element, 1 to 4. */
  readonly itemSize: 1 | 2 | 3 | 4;
  /** Integer storage is read by the shader as 0..1 (unsigned) or -1..1 (signed). Default false. */
  readonly normalized?: boolean;
  /** Integer storage is read by the shader as an integer input instead of being converted to float. Default false. */
  readonly integer?: boolean;
  /** The attribute advances once per instance instead of once per vertex. Default false. */
  readonly instanced?: boolean;
  /** Instances drawn per attribute element (three.js `meshPerAttribute`). Setting it implies `instanced`. Default 1. */
  readonly meshPerAttribute?: number;
  /** How often the data is expected to change; applies to the buffer that stores the attribute. */
  readonly usage?: BufferUsageHint;
}

const BUILTIN_SEMANTICS: ReadonlySet<string> = new Set([
  "position", "normal", "uv", "uv1", "uv2", "uv3", "tangent", "color", "joints", "weights", "joints1", "weights1",
  "lineStart", "lineEnd", "lineCorner", "lineDistance"
]);

/** Vertex semantic for a public attribute name: a builtin name, or an author-named custom attribute. */
export function geometryAttributeSemantic(name: string): VertexAttributeSemantic {
  if (typeof name !== "string" || name.length === 0) throw new TypeError("Geometry attribute name must be a non-empty string");
  if (BUILTIN_SEMANTICS.has(name) || name.startsWith("custom:")) return name as VertexAttributeSemantic;
  return customAttributeSemantic(name);
}

/** Public attribute name of a vertex semantic (the inverse of `geometryAttributeSemantic`). */
export function geometryAttributeName(semantic: VertexAttributeSemantic): string {
  return isCustomAttributeSemantic(semantic) ? semantic.slice("custom:".length) : semantic;
}

function storageTypeOf(data: GeometryAttributeData): VertexAttributeType {
  if (data instanceof Float32Array) return "float32";
  if (data instanceof Int8Array) return "int8";
  if (data instanceof Uint8Array || data instanceof Uint8ClampedArray) return "uint8";
  if (data instanceof Int16Array) return "int16";
  if (data instanceof Uint16Array) return "uint16";
  if (data instanceof Int32Array) return "int32";
  if (data instanceof Uint32Array) return "uint32";
  if (Array.isArray(data)) return "float32";
  throw new TypeError("Geometry attribute data must be a number array or an Int8, Uint8, Uint8Clamped, Int16, Uint16, Int32, Uint32 or Float32 array");
}

function integerRange(type: Exclude<VertexAttributeType, "float32" | "float16">): readonly [number, number] {
  switch (type) {
    case "int8": return [-128, 127];
    case "uint8": return [0, 255];
    case "int16": return [-32768, 32767];
    case "uint16": return [0, 65535];
    case "int32": return [-2147483648, 2147483647];
    case "uint32": return [0, 4294967295];
  }
}

function writeRaw(view: DataView, offset: number, type: VertexAttributeType, value: number): void {
  switch (type) {
    case "float16": view.setUint16(offset, toHalfFloat(value), true); break;
    case "float32": view.setFloat32(offset, value, true); break;
    case "int8": view.setInt8(offset, value); break;
    case "uint8": view.setUint8(offset, value); break;
    case "int16": view.setInt16(offset, value, true); break;
    case "uint16": view.setUint16(offset, value, true); break;
    case "int32": view.setInt32(offset, value, true); break;
    case "uint32": view.setUint32(offset, value, true); break;
  }
}

function readRaw(view: DataView, offset: number, type: VertexAttributeType): number {
  switch (type) {
    case "float16": return fromHalfFloat(view.getUint16(offset, true));
    case "float32": return view.getFloat32(offset, true);
    case "int8": return view.getInt8(offset);
    case "uint8": return view.getUint8(offset);
    case "int16": return view.getInt16(offset, true);
    case "uint16": return view.getUint16(offset, true);
    case "int32": return view.getInt32(offset, true);
    case "uint32": return view.getUint32(offset, true);
  }
}

/** Round to the nearest integer, ties to even: the conversion a `Uint8ClampedArray` applies. */
function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction < 0.5) return floor;
  if (fraction > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * Stored value for a shader-visible value: normalized integers scale by their range; integers round (ties to
 * even) and clamp to the storage range, so an out-of-range write saturates and never wraps.
 */
function encodeComponent(value: number, type: VertexAttributeType, normalized: boolean): number {
  if (!Number.isFinite(value)) throw new RangeError("Geometry attribute values must be finite");
  if (type === "float16") {
    if (Math.abs(value) > 65504) throw new RangeError("Geometry attribute exceeds float16 range");
    return value;
  }
  if (type === "float32") return value;
  const [min, max] = integerRange(type);
  const scaled = normalized ? (min < 0 ? Math.max(value, -1) * max : value * max) : value;
  return Math.min(max, Math.max(min, roundHalfEven(scaled)));
}

export function decodeComponent(raw: number, type: VertexAttributeType, normalized: boolean): number {
  if (type === "float32" || type === "float16" || !normalized) return raw;
  const [min, max] = integerRange(type);
  return min < 0 ? Math.max(raw / max, -1) : raw / max;
}

/** One attribute detached from its buffer: packed component bytes plus everything needed to lay it out again. */
export interface GeometryAttributeRecord {
  readonly name: string;
  readonly semantic: VertexAttributeSemantic;
  readonly components: 1 | 2 | 3 | 4;
  readonly type: VertexAttributeType;
  readonly normalized: boolean;
  readonly integer: boolean;
  /** Stream the attribute lives in; new per-vertex attributes join slot 0. */
  readonly slot: number;
  /** 0 for a per-vertex attribute, otherwise the instance divisor. */
  readonly divisor: number;
  /** Element count (vertices, or instance records). */
  readonly count: number;
  /** Packed little-endian component bytes, `count * components * componentBytes` long. */
  readonly bytes: Uint8Array;
  readonly shaderLocation?: number;
  readonly shaderName?: string;
}

/** Detach every attribute of a geometry into packed records, in format order. */
export function readGeometryAttributeRecords(geometry: Geometry): GeometryAttributeRecord[] {
  const format = geometry.vertexBuffer.format;
  return format.attributes.map((attribute) => {
    const buffer = geometry.getVertexBuffer(attribute.bufferSlot);
    const stream = format.streams.find((candidate) => candidate.slot === attribute.bufferSlot)!;
    if (buffer.ownership === "borrowed") throw new Error("Borrowed vertex streams cannot be copied from the CPU");
    const count = buffer.vertexCount;
    const size = attribute.byteLength;
    const bytes = new Uint8Array(count * size);
    const source = new Uint8Array(buffer.data);
    for (let index = 0; index < count; index += 1) {
      const from = index * stream.stride + attribute.offset;
      bytes.set(source.subarray(from, from + size), index * size);
    }
    return {
      name: geometryAttributeName(attribute.semantic),
      semantic: attribute.semantic,
      components: attribute.components,
      type: attribute.type,
      normalized: attribute.normalized,
      integer: attribute.integer,
      slot: attribute.bufferSlot,
      divisor: stream.stepMode === "instance" ? stream.divisor : 0,
      count,
      bytes,
      shaderLocation: attribute.shaderLocation,
      shaderName: attribute.shaderName
    };
  });
}

/** Validate a source without allocating the packed GPU stream. */
export function validateAttributeShape(name: string, source: GeometryAttributeSource): VertexAttributeType {
  if (!source || typeof source !== "object") throw new TypeError(`Geometry attribute "${name}" requires { data, itemSize }`);
  const { data, itemSize } = source;
  if (![1, 2, 3, 4].includes(itemSize)) throw new RangeError(`Geometry attribute "${name}" itemSize must be 1, 2, 3 or 4`);
  const type = storageTypeOf(data);
  if (data.length === 0 || data.length % itemSize !== 0) {
    throw new RangeError(`Geometry attribute "${name}" data length ${data.length} must be a positive multiple of itemSize ${itemSize}`);
  }
  return source.storage ?? type;
}

/** Build a packed record from an authored attribute source. `slot` is filled in by `layoutGeometryAttributes`. */
export function geometryAttributeRecordFromSource(name: string, source: GeometryAttributeSource): GeometryAttributeRecord {
  const type = validateAttributeShape(name, source);
  const { data, itemSize } = source;
  const normalized = source.normalized === true && type !== "float32" && type !== "float16";
  const integer = source.integer === true;
  if (integer && (type === "float32" || type === "float16" || normalized)) throw new Error(`Geometry attribute "${name}" integer input requires unnormalized integer storage`);
  const divisor = source.meshPerAttribute ?? (source.instanced === true ? 1 : 0);
  if (!Number.isSafeInteger(divisor) || divisor < 0 || (source.instanced === true && divisor < 1)) {
    throw new RangeError(`Geometry attribute "${name}" meshPerAttribute must be a positive integer`);
  }
  const componentBytes = vertexAttributeComponentBytes(type);
  const bytes = new Uint8Array(data.length * componentBytes);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < data.length; index += 1) {
    const value = data[index]!;
    if (!Number.isFinite(value)) throw new RangeError(`Geometry attribute "${name}" values must be finite`);
    // Typed arrays already hold stored values; a plain array holds float32 values.
    writeRaw(view, index * componentBytes, type, type === "float16" ? encodeComponent(value, type, false) : value);
  }
  return {
    name,
    semantic: geometryAttributeSemantic(name),
    components: itemSize,
    type,
    normalized,
    integer,
    slot: -1,
    divisor,
    count: data.length / itemSize,
    bytes
  };
}

export interface GeometryAttributeLayout {
  readonly format: VertexFormat;
  /** One entry per stream, in slot order: the record count and the packed stream bytes. */
  readonly streams: readonly { readonly slot: number; readonly count: number; readonly bytes: Uint8Array }[];
}

const alignTo = (value: number, alignment: number): number => Math.ceil(value / alignment) * alignment;

/**
 * Lay attribute records out as vertex streams. Records with `slot >= 0` keep
 * their stream; a new per-vertex record (`slot < 0`) joins slot 0 and a new
 * per-instance record joins an existing instance stream with the same divisor
 * and count, or opens a new one. Offsets and strides are 4-byte aligned, which
 * both back ends accept.
 */
export function layoutGeometryAttributes(records: readonly GeometryAttributeRecord[]): GeometryAttributeLayout {
  if (!records.some((record) => record.divisor === 0 && (record.slot <= 0))) {
    throw new Error("Geometry requires at least one per-vertex attribute in stream 0");
  }
  const slotOf = new Map<GeometryAttributeRecord, number>();
  const streamInfo = new Map<number, { divisor: number; count: number }>();
  for (const record of records) {
    if (record.slot < 0) continue;
    const info = streamInfo.get(record.slot);
    if (info && (info.divisor !== record.divisor || info.count !== record.count)) {
      throw new RangeError(`Geometry attribute "${record.name}" has ${record.count} elements; its stream holds ${info.count}`);
    }
    streamInfo.set(record.slot, { divisor: record.divisor, count: record.count });
    slotOf.set(record, record.slot);
  }
  for (const record of records) {
    if (record.slot >= 0) continue;
    let slot = -1;
    if (record.divisor === 0) {
      slot = 0;
    } else {
      for (const [candidate, info] of streamInfo) {
        if (candidate !== 0 && info.divisor === record.divisor && info.count === record.count) { slot = candidate; break; }
      }
      if (slot < 0) slot = Math.max(0, ...streamInfo.keys()) + 1;
    }
    const info = streamInfo.get(slot);
    if (info && info.count !== record.count) {
      throw new RangeError(`Geometry attribute "${record.name}" has ${record.count} elements; the geometry has ${info.count} vertices`);
    }
    streamInfo.set(slot, { divisor: record.divisor, count: record.count });
    slotOf.set(record, slot);
  }

  const custom = records.filter(record => isCustomAttributeSemantic(record.semantic));
  const occupied = records.filter(record => !isCustomAttributeSemantic(record.semantic))
    .map(record => record.shaderLocation ?? defaultShaderLocation(record.semantic));
  const existing = custom.filter(record => record.shaderLocation !== undefined);
  const capacity = Math.max(16, records.length, ...records.map(record => (record.shaderLocation ?? 0) + 1));
  const pooled = assignCustomAttributeLocations(existing.map(record => record.name), { occupied, maxVertexAttributes: capacity });
  const pinned = existing.every(record => pooled.get(record.name) === record.shaderLocation) ? [] :
    existing.filter(record => !occupied.includes(record.shaderLocation!));
  const locations = new Map(pinned.map(record => [record.name, record.shaderLocation!]));
  const fresh = custom.filter(record => !locations.has(record.name));
  for (const [name, location] of assignCustomAttributeLocations(fresh.map(record => record.name), {
    occupied: [...occupied, ...locations.values()], maxVertexAttributes: capacity
  })) locations.set(name, location);

  const slots = [...streamInfo.keys()].sort((a, b) => a - b);
  const descriptors: VertexAttributeDescriptor[] = [];
  const streamDescriptors: VertexStreamDescriptor[] = [];
  const placements = new Map<GeometryAttributeRecord, number>();
  const strides = new Map<number, number>();
  for (const slot of slots) {
    let cursor = 0;
    for (const record of records) {
      if (slotOf.get(record) !== slot) continue;
      const offset = alignTo(cursor, 4);
      placements.set(record, offset);
      cursor = offset + record.components * vertexAttributeComponentBytes(record.type);
    }
    const stride = alignTo(cursor, 4);
    strides.set(slot, stride);
    const info = streamInfo.get(slot)!;
    streamDescriptors.push(info.divisor > 0 ? { slot, stride, stepMode: "instance", divisor: info.divisor } : { slot, stride });
  }
  for (const record of records) {
    const isCustom = isCustomAttributeSemantic(record.semantic);
    descriptors.push({
      semantic: record.semantic,
      components: record.components,
      offset: placements.get(record)!,
      type: record.type,
      ...(record.normalized ? { normalized: true } : {}),
      ...(record.integer ? { integer: true } : {}),
      bufferSlot: slotOf.get(record)!,
      ...(isCustom ? { shaderLocation: locations.get(record.name)! } : record.shaderLocation !== undefined ? { shaderLocation: record.shaderLocation } : {}),
      ...(record.shaderName !== undefined ? { shaderName: record.shaderName } : isCustom ? { shaderName: record.name } : {})
    });
  }
  const format = new VertexFormat(descriptors, strides.get(0), streamDescriptors);

  const streams = slots.map((slot) => {
    const stride = strides.get(slot)!;
    const count = streamInfo.get(slot)!.count;
    const bytes = new Uint8Array(stride * count);
    for (const record of records) {
      if (slotOf.get(record) !== slot) continue;
      const size = record.components * vertexAttributeComponentBytes(record.type);
      const offset = placements.get(record)!;
      for (let index = 0; index < count; index += 1) {
        bytes.set(record.bytes.subarray(index * size, index * size + size), index * stride + offset);
      }
    }
    return { slot, count, bytes };
  });
  return { format, streams };
}

/** Create the vertex buffers of a layout. The caller owns them. */
export function createGeometryStreamBuffers(layout: GeometryAttributeLayout): VertexBuffer[] {
  const buffers: VertexBuffer[] = [];
  try {
    for (const stream of layout.streams) {
      const buffer = new VertexBuffer(layout.format, stream.count, stream.slot);
      buffers.push(buffer);
      buffer.writeBytes(0, stream.bytes);
    }
  } catch (error) {
    for (const buffer of buffers) buffer.dispose();
    throw error;
  }
  return buffers;
}

/**
 * A named vertex attribute of a geometry: element access, bulk writes and
 * dirty tracking over the buffer that stores it. Get one from
 * `geometry.getAttribute(name)`. Values are the ones the shader sees: a
 * normalized integer attribute reads and writes 0..1 (or -1..1).
 *
 * A write marks only the bytes it touched, and the next draw uploads exactly
 * those bytes. Writes to separate parts of an attribute upload as separate
 * ranges.
 *
 * @example
 * ```ts
 * import { Geometry } from "@aura3d/engine/renderer";
 *
 * const geometry = Geometry.triangle();
 * const position = geometry.getAttribute("position")!;
 * position.setXYZ(2, 0, 0.8, 0); // move the top vertex; 12 bytes are uploaded on the next draw
 * console.log(position.count, position.itemSize, position.getY(2)); // 3 3 0.8
 * geometry.computeBoundingBox();
 * ```
 */
export class GeometryAttribute {
  private cachedPrimary: VertexBuffer | null = null;
  private cachedBuffer: VertexBuffer | null = null;
  private cachedAttribute: VertexAttribute | null = null;
  private cachedStride = 0;
  private cachedDivisor = 0;
  private cachedView: DataView | null = null;

  constructor(
    private readonly geometry: Geometry,
    /** Attribute name as passed to `geometry.getAttribute`. */
    public readonly name: string
  ) {
    this.resolve();
  }

  private resolve(): VertexAttribute {
    const primary = this.geometry.vertexBuffer;
    if (primary !== this.cachedPrimary || this.cachedAttribute === null) {
      const semantic = geometryAttributeSemantic(this.name);
      const format = primary.format;
      if (!format.hasAttribute(semantic)) throw new Error(`Geometry has no attribute "${this.name}"`);
      const attribute = format.getAttribute(semantic);
      const stream = format.streams.find((candidate) => candidate.slot === attribute.bufferSlot)!;
      const buffer = this.geometry.getVertexBuffer(attribute.bufferSlot);
      if (buffer.ownership === "borrowed") throw new Error("Borrowed vertex streams have no CPU attributes");
      this.cachedPrimary = primary;
      this.cachedBuffer = buffer;
      this.cachedAttribute = attribute;
      this.cachedStride = stream.stride;
      this.cachedDivisor = stream.stepMode === "instance" ? stream.divisor : 0;
      this.cachedView = new DataView(buffer.data);
    }
    return this.cachedAttribute!;
  }

  /** Components per element. */
  get itemSize(): 1 | 2 | 3 | 4 { return this.resolve().components; }
  /** Element count: vertices, or instance records for an instanced attribute. */
  get count(): number { this.resolve(); return this.cachedBuffer!.vertexCount; }
  /** Storage type of one component. */
  get type(): VertexAttributeType { return this.resolve().type; }
  /** True when integer storage is read by the shader as 0..1 or -1..1. */
  get normalized(): boolean { return this.resolve().normalized; }
  /** True when the attribute advances once per instance. */
  get instanced(): boolean { this.resolve(); return this.cachedDivisor > 0; }
  /** Instances drawn per element; 0 for a per-vertex attribute. */
  get meshPerAttribute(): number { this.resolve(); return this.cachedDivisor; }
  /** The buffer that stores this attribute, shared with the other attributes of its stream. */
  get buffer(): VertexBuffer { this.resolve(); return this.cachedBuffer!; }
  /** Bytes between consecutive elements in the buffer. */
  get stride(): number { this.resolve(); return this.cachedStride; }
  /** Byte offset of this attribute inside one element of the buffer. */
  get offset(): number { return this.resolve().offset; }
  /** True when the buffer also stores other attributes. */
  get interleaved(): boolean {
    const attribute = this.resolve();
    return this.cachedStride > attribute.byteLength;
  }
  /** Changes whenever the buffer's bytes change. */
  get version(): number { this.resolve(); return this.cachedBuffer!.revision; }
  /** Allocation hint of the buffer that stores this attribute. */
  get usage(): BufferUsageHint { this.resolve(); return this.cachedBuffer!.usageHint ?? "dynamic"; }

  /** Set the allocation hint of the buffer. It applies when the buffer is next created on a device. */
  setUsage(usage: BufferUsageHint): this {
    this.resolve();
    this.cachedBuffer!.usageHint = usage;
    return this;
  }

  private at(index: number, component: number): number {
    const attribute = this.resolve();
    if (!Number.isInteger(index) || index < 0 || index >= this.cachedBuffer!.vertexCount) throw new RangeError(`Attribute "${this.name}" index ${index} is out of range`);
    if (!Number.isInteger(component) || component < 0 || component >= attribute.components) throw new RangeError(`Attribute "${this.name}" has no component ${component}`);
    return index * this.cachedStride + attribute.offset + component * vertexAttributeComponentBytes(attribute.type);
  }

  /** Read one component of one element. */
  getComponent(index: number, component: number): number {
    const offset = this.at(index, component);
    const attribute = this.cachedAttribute!;
    return decodeComponent(readRaw(this.cachedView!, offset, attribute.type), attribute.type, attribute.normalized);
  }

  /** Write one component of one element and mark it for upload. */
  setComponent(index: number, component: number, value: number): this {
    const offset = this.at(index, component);
    const attribute = this.cachedAttribute!;
    writeRaw(this.cachedView!, offset, attribute.type, encodeComponent(value, attribute.type, attribute.normalized));
    this.cachedBuffer!.markUpdateRange(offset, vertexAttributeComponentBytes(attribute.type));
    return this;
  }

  getX(index: number): number { return this.getComponent(index, 0); }
  getY(index: number): number { return this.getComponent(index, 1); }
  getZ(index: number): number { return this.getComponent(index, 2); }
  getW(index: number): number { return this.getComponent(index, 3); }
  setX(index: number, x: number): this { return this.setComponent(index, 0, x); }
  setY(index: number, y: number): this { return this.setComponent(index, 1, y); }
  setZ(index: number, z: number): this { return this.setComponent(index, 2, z); }
  setW(index: number, w: number): this { return this.setComponent(index, 3, w); }
  setXY(index: number, x: number, y: number): this { return this.set([x, y], index); }
  setXYZ(index: number, x: number, y: number, z: number): this { return this.set([x, y, z], index); }
  setXYZW(index: number, x: number, y: number, z: number, w: number): this { return this.set([x, y, z, w], index); }

  /**
   * Write consecutive elements starting at element `index`. `values` holds
   * whole elements unless it is shorter than one element, in which case it
   * writes the leading components of element `index`.
   */
  set(values: ArrayLike<number>, index = 0): this {
    const attribute = this.resolve();
    const components = attribute.components;
    const count = this.cachedBuffer!.vertexCount;
    const partial = values.length < components;
    if (!partial && values.length % components !== 0) throw new RangeError(`Attribute "${this.name}" values must be whole elements of ${components} components`);
    const elements = partial ? 1 : values.length / components;
    if (!Number.isInteger(index) || index < 0 || index + elements > count) throw new RangeError(`Attribute "${this.name}" write of ${elements} elements at ${index} exceeds ${count}`);
    if (values.length === 0) return this;
    const componentBytes = vertexAttributeComponentBytes(attribute.type);
    // Encode first, so a rejected value leaves the buffer untouched.
    const encoded = new Array<number>(values.length);
    for (let i = 0; i < values.length; i += 1) encoded[i] = encodeComponent(values[i]!, attribute.type, attribute.normalized);
    const view = this.cachedView!;
    for (let i = 0; i < values.length; i += 1) {
      const element = index + Math.floor(i / components);
      writeRaw(view, element * this.cachedStride + attribute.offset + (i % components) * componentBytes, attribute.type, encoded[i]!);
    }
    const start = index * this.cachedStride + attribute.offset;
    const lastElementBytes = partial ? values.length * componentBytes : attribute.byteLength;
    this.cachedBuffer!.markUpdateRange(start, (elements - 1) * this.cachedStride + lastElementBytes);
    return this;
  }

  /** Copy packed storage without conversion, preserving integer IDs, normalized bytes and binary16 bits. */
  toTypedArray() {
    const attribute = this.resolve();
    const buffer = this.cachedBuffer!;
    const size = attribute.byteLength;
    const result = new TYPED_ARRAYS[attribute.type](buffer.vertexCount * attribute.components);
    const packed = new Uint8Array(result.buffer);
    const source = new Uint8Array(buffer.data);
    for (let i = 0; i < buffer.vertexCount; i++) {
      const start = i * this.cachedStride + attribute.offset;
      packed.set(source.subarray(start, start + size), i * size);
    }
    return result;
  }

  /** Copy the attribute out as a packed array of shader-visible values, `itemSize` per element. */
  toArray(): Float32Array {
    const attribute = this.resolve();
    const count = this.cachedBuffer!.vertexCount;
    const out = new Float32Array(count * attribute.components);
    const componentBytes = vertexAttributeComponentBytes(attribute.type);
    const view = this.cachedView!;
    for (let index = 0; index < count; index += 1) {
      const base = index * this.cachedStride + attribute.offset;
      for (let component = 0; component < attribute.components; component += 1) {
        out[index * attribute.components + component] = decodeComponent(readRaw(view, base + component * componentBytes, attribute.type), attribute.type, attribute.normalized);
      }
    }
    return out;
  }

  /** Mark `count` elements starting at element `start` for upload, after writing the buffer's bytes directly. */
  addUpdateRange(start: number, count: number): this {
    const attribute = this.resolve();
    const total = this.cachedBuffer!.vertexCount;
    if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 || count < 0 || start + count > total) {
      throw new RangeError(`Attribute "${this.name}" update range [${start}, ${start + count}) exceeds ${total} elements`);
    }
    if (count > 0) this.cachedBuffer!.markUpdateRange(start * this.cachedStride + attribute.offset, (count - 1) * this.cachedStride + attribute.byteLength);
    return this;
  }

  /** Setting `needsUpdate = true` marks the whole attribute for upload. */
  set needsUpdate(value: boolean) {
    if (value) this.addUpdateRange(0, this.count);
  }
}
