import type {
  GLTFDracoDecodeDescriptor,
  GLTFDracoDecodedPrimitive,
  GLTFDracoDecoder,
  GLTFMeshoptDecodeDescriptor,
  GLTFMeshoptDecoder
} from "./GLTFLoader";

/** The part of the `meshoptimizer` package's `MeshoptDecoder` that {@link createMeshoptDecoder} uses. */
export interface GLTFMeshoptDecoderModule {
  readonly supported?: boolean;
  readonly ready?: PromiseLike<void>;
  decodeGltfBuffer(
    target: Uint8Array,
    count: number,
    size: number,
    source: Uint8Array,
    mode: GLTFMeshoptDecodeDescriptor["mode"],
    filter?: GLTFMeshoptDecodeDescriptor["filter"]
  ): void;
}

/** The status object the Draco decoder returns from a decode call. */
export interface GLTFDracoStatus {
  ok(): boolean;
  error_msg(): string;
}

/** The Draco module's input buffer object. */
export interface GLTFDracoDecoderBuffer {
  Init(data: Uint8Array, byteLength: number): void;
}

/** The Draco module's decoded point cloud or mesh. */
export interface DracoPointCloud {
  num_points(): number;
  num_attributes?(): number;
}

export interface GLTFDracoMesh extends DracoPointCloud {
  num_faces(): number;
}

/** One attribute of a decoded Draco mesh. */
export interface GLTFDracoAttribute {
  num_components(): number;
  unique_id?(): number;
  attribute_type?(): number;
  readonly ptr?: number;
}

/** The Draco module's typed array wrapper (`DracoFloat32Array`, `DracoInt32Array`). */
export interface GLTFDracoNumericArray {
  size(): number;
  GetValue(index: number): number;
}

/** The methods of the Draco module's `Decoder` class that {@link createDracoDecoder} calls. */
export interface GLTFDracoDecoderInstance {
  GetEncodedGeometryType(buffer: GLTFDracoDecoderBuffer): number;
  DecodeBufferToMesh(buffer: GLTFDracoDecoderBuffer, mesh: GLTFDracoMesh): GLTFDracoStatus;
  DecodeBufferToPointCloud?(buffer: GLTFDracoDecoderBuffer, points: DracoPointCloud): GLTFDracoStatus;
  GetAttribute?(geometry: DracoPointCloud, index: number): GLTFDracoAttribute;
  GetAttributeByUniqueId(mesh: DracoPointCloud, uniqueId: number): GLTFDracoAttribute | null;
  GetAttributeFloatForAllPoints(mesh: DracoPointCloud, attribute: GLTFDracoAttribute, out: GLTFDracoNumericArray): boolean;
  GetFaceFromMesh(mesh: GLTFDracoMesh, faceIndex: number, out: GLTFDracoNumericArray): boolean;
}

/**
 * The part of the Google Draco decoder module (the object `DracoDecoderModule()` resolves with) that
 * {@link createDracoDecoder} uses. When `destroy` is present it is called on every temporary object after each decode.
 */
export interface GLTFDracoDecoderModule {
  readonly TRIANGULAR_MESH: number;
  readonly POINT_CLOUD?: number;
  readonly PointCloud?: new () => DracoPointCloud;
  readonly POSITION?: number;
  readonly NORMAL?: number;
  readonly COLOR?: number;
  readonly TEX_COORD?: number;
  readonly Decoder: new () => GLTFDracoDecoderInstance;
  readonly DecoderBuffer: new () => GLTFDracoDecoderBuffer;
  readonly Mesh: new () => GLTFDracoMesh;
  readonly DracoFloat32Array: new () => GLTFDracoNumericArray;
  readonly DracoInt32Array: new () => GLTFDracoNumericArray;
  destroy?(object: unknown): void;
}

/**
 * Adapts a meshoptimizer decoder module to the callback {@link GLTFLoader} calls for buffer views compressed
 * with `EXT_meshopt_compression` or `KHR_meshopt_compression`. The callback awaits `module.ready`, decodes into a new `Uint8Array` of
 * `count * byteStride` bytes, and throws an error naming the buffer view when decoding fails.
 * The per-view decoded byte budget defaults to 256 MiB and is checked before waiting for WASM.
 *
 * @example
 * import { createMeshoptDecoder, GLTFLoader, type GLTFMeshoptDecoderModule } from "@aura3d/engine/assets";
 *
 * // `MeshoptDecoder` from the `meshoptimizer` package has this shape.
 * declare const MeshoptDecoder: GLTFMeshoptDecoderModule;
 * const loader = new GLTFLoader({ meshoptDecoder: createMeshoptDecoder(MeshoptDecoder) });
 */
export function createMeshoptDecoder(module: GLTFMeshoptDecoderModule, options: { readonly maxDecodedBytes?: number } = {}): GLTFMeshoptDecoder {
  const limit = options.maxDecodedBytes ?? 256 * 1024 * 1024;
  if (!Number.isSafeInteger(limit) || limit <= 0) throw new RangeError("Meshopt maxDecodedBytes must be a positive safe integer");
  return async (source, descriptor) => {
    const label = `glTF Meshopt bufferView ${descriptor.bufferViewIndex}`;
    if (module.supported === false) throw new Error(`${label}: decoder is unsupported in this environment`);
    if (typeof module.decodeGltfBuffer !== "function") throw new Error(`${label}: decoder module is missing decodeGltfBuffer`);
    if (!Number.isSafeInteger(descriptor.count) || descriptor.count < 0 ||
        !Number.isSafeInteger(descriptor.byteStride) || descriptor.byteStride <= 0 ||
        !Number.isSafeInteger(descriptor.count * descriptor.byteStride)) {
      throw new Error(`${label}: invalid count or byteStride`);
    }
    const { mode, filter, byteStride, count } = descriptor;
    if (mode === "ATTRIBUTES") {
      if (byteStride % 4 || byteStride > 256) throw new Error(`${label}: invalid attribute byteStride`);
      const validFilter = filter === "NONE" || filter === "EXPONENTIAL" ||
        (filter === "QUATERNION" && byteStride === 8) ||
        ((filter === "COLOR" || filter === "OCTAHEDRAL") && (byteStride === 4 || byteStride === 8));
      if (!validFilter) throw new Error(`${label}: invalid attribute filter or byteStride`);
    } else if ((mode !== "INDICES" && mode !== "TRIANGLES") || (byteStride !== 2 && byteStride !== 4)
      || filter !== "NONE" || (mode === "TRIANGLES" && count % 3 !== 0)) {
      throw new Error(`${label}: invalid index mode, count, filter or byteStride`);
    }
    const length = count * byteStride;
    if (length > limit) throw new RangeError(`${label}: decoded size ${length} exceeds byte budget ${limit}`);
    try {
      const ready = module.ready;
      if (ready) await ready;
      const target = new Uint8Array(length);
      module.decodeGltfBuffer(target, descriptor.count, descriptor.byteStride, source, descriptor.mode, descriptor.filter);
      return target;
    } catch (error) {
      throw new Error(`${label}: decode failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  };
}

/**
 * Adapts a Draco decoder module to the callback {@link GLTFLoader} calls for primitives compressed with
 * `KHR_draco_mesh_compression`. Only triangle meshes are accepted, and a point cloud or a failed decode
 * throws. Every attribute is read as floats. Decoding is synchronous and the temporary Draco objects are
 * destroyed before the callback returns.
 *
 * @example
 * import { createDracoDecoder, GLTFLoader, type GLTFDracoDecoderModule } from "@aura3d/engine/assets";
 *
 * // The object that `DracoDecoderModule()` from draco_decoder.js resolves with has this shape.
 * declare const draco: GLTFDracoDecoderModule;
 * const loader = new GLTFLoader({ dracoDecoder: createDracoDecoder(draco) });
 */
export function createDracoDecoder(module: GLTFDracoDecoderModule): GLTFDracoDecoder {
  return (source, descriptor) => {
    const { attributes, indices } = decodeDracoGeometry(module, source, descriptor);
    return { attributes, indices };
  };
}

export interface DracoGeometry extends GLTFDracoDecodedPrimitive {
  readonly mode: "triangles" | "points";
  readonly attributeIds: Readonly<Record<string, number>>;
}

/** glTF supplies a descriptor and requires triangles. Standalone streams infer their own semantics. */
export function decodeDracoGeometry(
  module: GLTFDracoDecoderModule, source: Uint8Array, gltf?: GLTFDracoDecodeDescriptor,
  ids?: Readonly<Record<string, number>>
): DracoGeometry {
  const allocated: unknown[] = [];
  const label = gltf ? `glTF Draco primitive ${descriptorLabel(gltf)}` : "Draco geometry";
  try {
    const decoder = track(new module.Decoder(), allocated);
    const buffer = track(new module.DecoderBuffer(), allocated);
    buffer.Init(source, source.byteLength);
    const kind = decoder.GetEncodedGeometryType(buffer);
    let mesh: GLTFDracoMesh | undefined;
    let geometry: DracoPointCloud;
    let status: GLTFDracoStatus;
    if (kind === module.TRIANGULAR_MESH) {
      geometry = mesh = track(new module.Mesh(), allocated);
      status = decoder.DecodeBufferToMesh(buffer, mesh);
    } else if (!gltf && kind === module.POINT_CLOUD && module.PointCloud && decoder.DecodeBufferToPointCloud) {
      geometry = track(new module.PointCloud(), allocated);
      status = decoder.DecodeBufferToPointCloud(buffer, geometry);
    } else {
      throw new Error(gltf ? `${label} must decode to a triangular mesh` : "Invalid or unsupported Draco geometry type");
    }
    if (!status.ok()) throw new Error(`${label} decode failed: ${status.error_msg()}`);
    const descriptor = gltf ?? {
      meshIndex: 0, primitiveIndex: 0, bufferViewIndex: 0,
      attributes: ids ?? inferAttributes(module, decoder, geometry)
    };
    return {
      mode: mesh ? "triangles" : "points",
      attributeIds: descriptor.attributes,
      attributes: decodeDracoAttributes(module, decoder, geometry, descriptor, allocated),
      indices: mesh ? decodeDracoIndices(module, decoder, mesh, descriptor, allocated) : undefined
    };
  } finally {
    destroyAllocated(module, allocated);
  }
}

function inferAttributes(module: GLTFDracoDecoderModule, decoder: GLTFDracoDecoderInstance, geometry: DracoPointCloud) {
  const ids: Record<string, number> = {};
  if (!geometry.num_attributes || !decoder.GetAttribute) throw new Error("Provide Draco attributeIds for this decoder");
  const count = geometry.num_attributes();
  for (let i = 0; i < count; ++i) {
    const attribute = decoder.GetAttribute(geometry, i);
    const type = attribute.attribute_type?.();
    const id = attribute.unique_id?.();
    if (type === undefined || id === undefined) throw new Error("Missing Draco attribute metadata");
    const name = type === module.POSITION ? "POSITION" : type === module.NORMAL ? "NORMAL"
      : type === module.COLOR ? "COLOR" : type === module.TEX_COORD ? "TEXCOORD" : "_GENERIC";
    let n = 0;
    let key = name === "POSITION" || name === "NORMAL" ? name : `${name}_${n}`;
    while (key in ids) key = `${name}_${++n}`;
    ids[key] = id;
  }
  return ids;
}

function decodeDracoAttributes(
  module: GLTFDracoDecoderModule,
  decoder: GLTFDracoDecoderInstance,
  mesh: DracoPointCloud,
  descriptor: GLTFDracoDecodeDescriptor,
  allocated: unknown[]
): GLTFDracoDecodedPrimitive["attributes"] {
  const pointCount = mesh.num_points();
  if (!Number.isSafeInteger(pointCount) || pointCount < 0) {
    throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} has invalid point count ${pointCount}`);
  }
  const attributes: Record<string, number[][]> = Object.create(null);

  for (const [semantic, uniqueId] of Object.entries(descriptor.attributes)) {
    const attribute = decoder.GetAttributeByUniqueId(mesh, uniqueId);
    if (!attribute || attribute.ptr === 0) {
      throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} is missing decoded attribute ${semantic} unique id ${uniqueId}`);
    }

    const componentCount = attribute.num_components();
    if (!Number.isInteger(componentCount) || componentCount <= 0) {
      throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} decoded attribute ${semantic} has invalid component count ${componentCount}`);
    }

    const values = track(new module.DracoFloat32Array(), allocated);
    if (!decoder.GetAttributeFloatForAllPoints(mesh, attribute, values)) {
      throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} failed to read decoded attribute ${semantic}`);
    }
    if (values.size() !== pointCount * componentCount) {
      throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} decoded attribute ${semantic} has ${values.size()} values but expected ${pointCount * componentCount}`);
    }

    const rows: number[][] = [];
    for (let pointIndex = 0; pointIndex < pointCount; pointIndex += 1) {
      const row: number[] = [];
      for (let componentIndex = 0; componentIndex < componentCount; componentIndex += 1) {
        row.push(values.GetValue(pointIndex * componentCount + componentIndex));
      }
      rows.push(row);
    }
    attributes[semantic] = rows;
  }

  return attributes;
}

function decodeDracoIndices(
  module: GLTFDracoDecoderModule,
  decoder: GLTFDracoDecoderInstance,
  mesh: GLTFDracoMesh,
  descriptor: GLTFDracoDecodeDescriptor,
  allocated: unknown[]
): number[] | undefined {
  const faceCount = mesh.num_faces();
  if (!Number.isSafeInteger(faceCount) || faceCount < 0) {
    throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} has invalid face count ${faceCount}`);
  }
  if (faceCount === 0) return undefined;
  const pointCount = mesh.num_points();
  if (!Number.isSafeInteger(pointCount) || pointCount < 0) {
    throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} has invalid point count ${pointCount}`);
  }

  const face = track(new module.DracoInt32Array(), allocated);
  const indices: number[] = [];
  for (let faceIndex = 0; faceIndex < faceCount; faceIndex += 1) {
    if (!decoder.GetFaceFromMesh(mesh, faceIndex, face)) {
      throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} failed to read decoded face ${faceIndex}`);
    }
    if (face.size() !== 3) {
      throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} decoded face ${faceIndex} has ${face.size()} indices but expected 3`);
    }
    const i0 = face.GetValue(0);
    const i1 = face.GetValue(1);
    const i2 = face.GetValue(2);
    if (!Number.isSafeInteger(i0) || !Number.isSafeInteger(i1) || !Number.isSafeInteger(i2)
        || i0 < 0 || i1 < 0 || i2 < 0 || i0 >= pointCount || i1 >= pointCount || i2 >= pointCount) {
      throw new Error(`glTF Draco primitive ${descriptorLabel(descriptor)} decoded face ${faceIndex} contains out-of-range vertex index`);
    }
    indices.push(i0, i1, i2);
  }
  return indices;
}

function track<T>(value: T, allocated: unknown[]): T {
  allocated.push(value);
  return value;
}

function destroyAllocated(module: GLTFDracoDecoderModule, allocated: unknown[]): void {
  if (!module.destroy) return;
  for (let index = allocated.length - 1; index >= 0; index -= 1) {
    module.destroy(allocated[index]);
  }
}

function descriptorLabel(descriptor: GLTFDracoDecodeDescriptor): string {
  return `${descriptor.meshIndex}/${descriptor.primitiveIndex}`;
}
