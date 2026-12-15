import {
  AnimationClip, AnimationTrack, BooleanKeyframeTrack, ColorKeyframeTrack, NumberKeyframeTrack,
  QuaternionKeyframeTrack, StringKeyframeTrack, VectorKeyframeTrack
} from "@aura3d/animation";
import { Geometry, IndexBuffer } from "@aura3d/rendering";
import { FileLoader, type FileLoaderOptions } from "./FileLoader.js";

type RecordJSON = Record<string, unknown>;
function record(input: unknown, label: string): RecordJSON {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError(`Expected ${label} object`);
  return input as RecordJSON;
}
function numbers(input: unknown, label: string): number[] {
  if (!Array.isArray(input) || !input.every(Number.isFinite)) throw new TypeError(`Expected finite numbers for ${label}`);
  return input;
}

function interpolation(mode: unknown) {
  switch (mode) {
    case undefined: case 2301: case "linear": return "linear";
    case 2300: case "discrete": case "step": return "step";
    case 2302: case "smooth": return "smooth";
    default: throw new TypeError("Unsupported track interpolation");
  }
}

function parseTrack(input: unknown, fps: number): AnimationTrack {
  const track = record(input, "track");
  if (Array.isArray(track.keyframes)) return AnimationTrack.fromJSON(track as Parameters<typeof AnimationTrack.fromJSON>[0]);
  if (typeof track.name !== "string" || typeof track.type !== "string") throw new TypeError("Expected track name and type");
  const target = track.name.replace(/^(?:.*\.)?bones\[([^\]]+)\]\./, "$1.")
    .replace(/\.quaternion$/, ".rotation").replace(/\.position$/, ".translation");
  const times = numbers(track.times, "times").map(time => time / fps);
  const mode = interpolation(track.interpolation);
  const type = track.type.toLowerCase();
  if (type === "bool" || type === "boolean" || type === "string") {
    if (track.interpolation !== undefined && mode !== "step") throw new TypeError("Boolean and string tracks require step interpolation");
    if (!Array.isArray(track.values)) throw new TypeError("Expected track values");
    return type === "string" ? StringKeyframeTrack(target, times, track.values) : BooleanKeyframeTrack(target, times, track.values);
  }
  const values = numbers(track.values, "values");
  switch (type) {
    case "float": case "number": case "scalar": return NumberKeyframeTrack(target, times, values, mode);
    case "vector": case "vector3": return VectorKeyframeTrack(target, times, values, mode);
    case "vector2": case "vector4": return VectorKeyframeTrack(target, times, values, mode, type === "vector2" ? 2 : 4);
    case "quaternion": return QuaternionKeyframeTrack(target, times, values, mode);
    case "color": return ColorKeyframeTrack(target, times, values, mode);
    default: throw new TypeError(`Unsupported track type ${type}`);
  }
}

function parseClips(input: unknown): AnimationClip[] {
  return (Array.isArray(input) ? input : [input]).map((entry, index) => {
    const clip = record(entry, "clip");
    if (!Array.isArray(clip.tracks)) throw new TypeError("Expected clip tracks");
    const fps = clip.fps ?? 1;
    if (typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0) throw new RangeError("Expected positive fps");
    if (clip.duration !== undefined && typeof clip.duration !== "number") throw new TypeError("Expected numeric duration");
    if (clip.events !== undefined && !Array.isArray(clip.events)) throw new TypeError("Expected clip events");
    return new AnimationClip({
      name: typeof clip.name === "string" && clip.name.trim() ? clip.name : `clip-${index}`,
      duration: clip.duration === -1 ? undefined : clip.duration,
      tracks: clip.tracks.map(track => parseTrack(track, fps)),
      events: clip.events
    });
  });
}

/** Returns one clip per document entry. External key times use fps, explicit durations are in seconds. */
export const clips = {
  parse: parseClips,
  async load(url: string, options: FileLoaderOptions = {}): Promise<AnimationClip[]> {
    return parseClips(await new FileLoader().setResponseType("json").loadAsync(url, undefined, options));
  }
};

type GeometryJSON = ReturnType<Geometry["toJSON"]>;
type Attribute = GeometryJSON["attributes"][number];
const storage = {
  Float32Array: "float32", Float16Array: "float16", Uint8Array: "uint8", Uint16Array: "uint16",
  Uint32Array: "uint32", Int8Array: "int8", Int16Array: "int16", Int32Array: "int32"
} as const;

function attribute(name: string, input: unknown): Attribute {
  const attr = record(input, name);
  if (typeof attr.type !== "string" || !Object.hasOwn(storage, attr.type)) throw new TypeError(`Unsupported storage for ${name}`);
  const type = storage[attr.type as keyof typeof storage];
  const size = attr.itemSize;
  if (size !== 1 && size !== 2 && size !== 3 && size !== 4) throw new TypeError(`Invalid itemSize for ${name}`);
  const array = numbers(attr.array, name);
  if (!array.length || array.length % size !== 0) throw new RangeError(`Invalid component count for ${name}`);
  if (type === "float32" && array.some(n => !Number.isFinite(Math.fround(n)))) throw new RangeError(`Component outside float32 for ${name}`);
  if (type !== "float32") {
    const signed = type.startsWith("int");
    const limit = 2 ** (Number(type.match(/\d+$/)![0]) - Number(signed));
    if (array.some(n => !Number.isInteger(n) || n < (signed ? -limit : 0) || n >= limit)) throw new RangeError(`Component outside ${type} for ${name}`);
  }
  const divisor = attr.meshPerAttribute;
  if (divisor !== undefined && (typeof divisor !== "number" || !Number.isSafeInteger(divisor) || divisor < 1)) throw new RangeError("Invalid meshPerAttribute");
  return { name, itemSize: size, type, array, normalized: attr.normalized === true,
    integer: attr.integer === true || attr.gpuType === 1013, meshPerAttribute: divisor };
}

// Interleaved streams are serialized as raw 32-bit words, even for byte/short attributes.
function geometryAttributes(data: RecordJSON) {
  const buffers = new Map<string, ArrayBuffer>();
  const views = { Float32Array, Float16Array: Uint16Array, Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array };
  return Object.entries(record(data.attributes, "attributes")).map(([name, input]) => {
    const attr = record(input, name);
    if (!attr.isInterleavedBufferAttribute) return attribute(name, attr);
    if (typeof attr.data !== "string") throw new TypeError("Invalid interleaved stream reference");
    const { buffer, type, stride } = record(record(data.interleavedBuffers, "interleavedBuffers")[attr.data], "stream");
    const { itemSize, offset } = attr;
    if (typeof buffer !== "string" || typeof type !== "string" || !Object.hasOwn(views, type) ||
        typeof stride !== "number" || !Number.isSafeInteger(stride) || typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 ||
        typeof itemSize !== "number" || !Number.isInteger(itemSize) || itemSize < 1 || itemSize > 4 || stride < offset + itemSize) {
      throw new RangeError(`Invalid interleaved layout for ${name}`);
    }
    let raw = buffers.get(buffer);
    if (!raw) {
      const words = numbers(record(data.arrayBuffers, "arrayBuffers")[buffer], "buffer words");
      if (words.some(word => !Number.isInteger(word) || word < 0 || word > 0xffffffff)) throw new RangeError("Invalid buffer word");
      raw = Uint32Array.from(words).buffer;
      buffers.set(buffer, raw);
    }
    const stream = new views[type as keyof typeof views](raw);
    if (stream.length % stride !== 0) throw new RangeError(`Truncated interleaved stream for ${name}`);
    const array = Array.from({ length: stream.length / stride * itemSize },
      (_, i) => stream[Math.floor(i / itemSize) * stride + offset + i % itemSize]!);
    return attribute(name, { ...attr, type, array });
  });
}

function parseGeometry(input: unknown): Geometry {
  const root = record(input, "geometry");
  if (root.kind === "aura-geometry") return Geometry.fromJSON(input as GeometryJSON);
  const data = record(root.data ?? root, "geometry data");
  const attributes = geometryAttributes(data);
  const position = attributes.find(attr => attr.name === "position");
  if (!position || position.itemSize !== 3) throw new TypeError("Expected vec3 positions");
  const count = position.array.length / 3;
  const index = data.index == null ? undefined : record(data.index, "index");
  if (index && index.type !== "Uint16Array" && index.type !== "Uint32Array") throw new TypeError("Unsupported index type");
  const indices = index && numbers(index.array, "indices");
  const morphs = record(data.morphAttributes ?? {}, "morphAttributes");
  let targetCount: number | undefined;
  for (const [name, entries] of Object.entries(morphs)) {
    if (!["position", "normal", "color", "tangent"].includes(name) || !Array.isArray(entries)) throw new TypeError(`Unsupported morph channel ${name}`);
    if (targetCount !== undefined && entries.length !== targetCount) throw new RangeError("Inconsistent morph counts");
    targetCount = entries.length;
  }
  const morphTargets = Array.from({ length: targetCount ?? 0 }, (_, i) => {
    let targetName: string | undefined;
    function channel(name: string) {
      const entries = morphs[name];
      if (!Array.isArray(entries)) return undefined;
      const entry = record(entries[i], name);
      if (typeof entry.name === "string") targetName ??= entry.name;
      const attr = attribute(name, entry);
      const size = name === "color" && attr.itemSize === 4 ? 4 : 3;
      if (attr.itemSize !== size || attr.type !== "float32" || attr.array.length !== count * size) throw new RangeError(`Invalid morph ${name}`);
      if (data.morphTargetsRelative === true) return attr.array;
      const base = attributes.find(a => a.name === name);
      if (!base || base.type !== "float32" || base.itemSize < size) throw new TypeError(`Missing float base for absolute morph ${name}`);
      return attr.array.map((v, j) => v - base.array[Math.floor(j / size) * base.itemSize + j % size]!);
    }
    const positions = channel("position") ?? new Array<number>(count * 3).fill(0);
    return { positions, normals: channel("normal"), colors: channel("color"), tangents: channel("tangent"), name: targetName };
  });
  const result = Geometry.fromJSON({ kind: "aura-geometry", version: 1, topology: "triangles", attributes, morphTargets: morphTargets.length ? morphTargets : undefined });
  try {
    if (indices) result.indexBuffer = new IndexBuffer(indices, count, index?.type === "Uint32Array" ? "uint32" : "uint16");
    if (data.groups !== undefined && !Array.isArray(data.groups)) throw new TypeError("Expected groups array");
    if (data.groups) result.groups = data.groups.map(entry => {
      const { start, count: length, materialIndex = 0 } = record(entry, "group");
      if (typeof start !== "number" || !Number.isSafeInteger(start) || start < 0 ||
          typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 || start + length > (indices?.length ?? count) ||
          typeof materialIndex !== "number" || !Number.isSafeInteger(materialIndex) || materialIndex < 0) throw new RangeError("Invalid geometry group");
      return { start, count: length, materialIndex };
    });
    const range = data.drawRange ?? root.drawRange;
    if (range) {
      const { start, count } = record(range, "drawRange");
      if (typeof start !== "number" || typeof count !== "number") throw new TypeError("Invalid drawRange");
      result.setDrawRange(start, count);
    }
    return result;
  } catch (error) {
    result.dispose();
    throw error;
  }
}

/** Recomputes bounds from vertex data and converts absolute morphs to packed deltas. */
export const geometry = {
  parse: parseGeometry,
  async load(url: string, options: FileLoaderOptions = {}): Promise<Geometry> {
    return parseGeometry(await new FileLoader().setResponseType("json").loadAsync(url, undefined, options));
  }
};
