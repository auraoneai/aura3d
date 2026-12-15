import { resolveDecoderManifest } from "./DecoderManifest.js";
import { loadMeshoptModule, loadUmdGlobal } from "./MeshDecoderModules.js";
import { createDracoDecoder, createMeshoptDecoder, type GLTFDracoDecoderModule, type GLTFMeshoptDecoderModule } from "./GLTFCompressionDecoders.js";
import { AssetDecoderUnavailable, decoderAbortReason } from "./decoderLoad.js";
import type { AssetDecoderRegistryOptions } from "./AssetDecoderRegistry.js";
import type { GLTFDracoDecodeDescriptor, GLTFDracoDecodedPrimitive, GLTFMeshoptDecodeDescriptor } from "./GLTFLoader.js";
import { parsePLY, parseSTL, type MeshImportLimits, type PlyImportOptions, type PlyMeshData, type StlMeshData } from "./loaders/MeshFormatLoaders.js";

export type MeshDecodeRequest = { readonly bytes: Uint8Array } & (
  | { readonly kind: "draco"; readonly descriptor: GLTFDracoDecodeDescriptor }
  | { readonly kind: "meshopt"; readonly descriptor: GLTFMeshoptDecodeDescriptor }
  | { readonly kind: "ply"; readonly options?: PlyImportOptions }
  | { readonly kind: "stl"; readonly options?: MeshImportLimits }
);

export interface MeshDecodeResults {
  draco: GLTFDracoDecodedPrimitive;
  meshopt: Uint8Array;
  ply: PlyMeshData;
  stl: StlMeshData;
}

export interface MeshDecodeMessage {
  readonly id: string;
  readonly request: MeshDecodeRequest;
  readonly deployment: Pick<AssetDecoderRegistryOptions, "basePath" | "manifest" | "workerAssets">;
}

/** Both execution paths enforce the same allocation limits and parser options. */
export async function decodeMesh({ request, deployment }: MeshDecodeMessage, signal?: AbortSignal): Promise<MeshDecodeResults[keyof MeshDecodeResults]> {
  signal?.throwIfAborted();
  if (request.kind === "ply") return parsePLY(request.bytes, request.options);
  if (request.kind === "stl") return parseSTL(request.bytes, request.options);
  if (request.kind === "meshopt" && request.descriptor.count * request.descriptor.byteStride > 256 * 1024 * 1024) {
    throw new RangeError("Meshopt output exceeds 256 MiB");
  }
  const root = deployment.basePath ?? "/aura-decoders/";
  const assets = deployment.manifest ? resolveDecoderManifest(deployment.manifest, root) : deployment.workerAssets;
  if (assets && !assets[request.kind === "draco" ? "dracoModule" : "meshoptModule"]) {
    throw new AssetDecoderUnavailable(request.kind, root);
  }
  if (request.kind === "meshopt") {
    // The registry can retry a missing deployment via its bundled module on
    // the page. Keep this optional chunk out of a classic worker build.
    const module = await loadMeshoptModule(root, assets).catch(() => {
      throw new AssetDecoderUnavailable("meshopt", assets?.meshoptModule ?? root);
    });
    const decoder = createMeshoptDecoder(module.MeshoptDecoder as GLTFMeshoptDecoderModule);
    const result = await decoder(request.bytes, request.descriptor);
    return result instanceof Uint8Array ? result : new Uint8Array(result);
  }
  const factory = await loadUmdGlobal("draco", root + "draco/", "draco_decoder.js", "DracoDecoderModule", signal, assets);
  if (typeof factory !== "function") throw new AssetDecoderUnavailable("draco", root);
  const module = await new Promise<GLTFDracoDecoderModule>((resolve, reject) => {
    Promise.resolve(factory({ onAbort: (reason: unknown) => reject(new Error(`Draco initialization failed: ${decoderAbortReason(reason)}`)) })).then(resolve, reject);
  });
  return createDracoDecoder(module)(request.bytes, request.descriptor);
}

interface PackedDraco {
  readonly attributes: Record<string, { values: Float32Array; size: number }>;
  readonly indices?: Uint32Array;
}

function packDraco(result: GLTFDracoDecodedPrimitive): PackedDraco {
  const attributes: PackedDraco["attributes"] = Object.create(null);
  for (const [name, rows] of Object.entries(result.attributes)) {
    const size = rows[0]?.length ?? 0;
    const values = new Float32Array(rows.length * size);
    rows.forEach((row, i) => values.set(row, i * size));
    attributes[name] = { values, size };
  }
  return { attributes, indices: result.indices && Uint32Array.from(result.indices) };
}

export function unpackDraco(result: PackedDraco): GLTFDracoDecodedPrimitive {
  const attributes: Record<string, number[][]> = Object.create(null);
  for (const [name, { values, size }] of Object.entries(result.attributes)) {
    const rows: number[][] = [];
    if (values.length && (!Number.isSafeInteger(size) || size < 1 || values.length % size)) throw new Error("Invalid Draco output");
    for (let i = 0; i < values.length; i += size) rows.push(Array.from(values.subarray(i, i + size)));
    attributes[name] = rows;
  }
  return { attributes, indices: result.indices && Array.from(result.indices) };
}

function buffers(value: unknown, list = new Set<ArrayBuffer>()): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer) list.add(value.buffer);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) buffers(item, list);
  }
  return list;
}

export async function handleMeshDecodeMessage(message: MeshDecodeMessage, post: (reply: unknown, transfer: ArrayBuffer[]) => void): Promise<void> {
  try {
    const result = await decodeMesh(message);
    const value = message.request.kind === "draco" ? packDraco(result as GLTFDracoDecodedPrimitive) : result;
    post({ id: message.id, ok: true, value }, [...buffers(value)]);
  } catch (error) {
    post({
      id: message.id, ok: false, missingCodec: error instanceof AssetDecoderUnavailable,
      error: error instanceof Error ? error.message : "Mesh decode failed"
    }, []);
  }
}
