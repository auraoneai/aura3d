import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MeshoptEncoder } from "meshoptimizer";
import { expect, it, vi } from "vitest";
import { createAssetDecoderRegistry } from "../../../packages/assets/src/AssetDecoderRegistry";
import { createMeshoptDecoder } from "../../../packages/assets/src/GLTFCompressionDecoders";
import { GLTFLoader, type GLTFMeshoptDecodeDescriptor } from "../../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";

const position = new Uint8Array(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]).buffer);
const normal = new Uint8Array(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]).buffer);
const indices = new Uint8Array(new Uint16Array([0, 1, 2]).buffer);
const streams = [position, normal, indices];
const capabilities = { astc: false, bptc: false, etc2: false, s3tc: false, s3tcSrgb: false };
const descriptors: GLTFMeshoptDecodeDescriptor[] = streams.map((_, bufferViewIndex) => ({
  bufferViewIndex, count: 3, byteStride: bufferViewIndex === 2 ? 2 : 12,
  mode: bufferViewIndex === 2 ? "TRIANGLES" : "ATTRIBUTES", filter: "NONE"
}));

function triangleGLB(compressed?: readonly Uint8Array[]): string {
  const chunks = compressed ?? streams;
  const binary = Buffer.concat(chunks);
  const extension = "EXT_meshopt_compression";
  const bufferViews = chunks.map((chunk, i) => {
    const byteOffset = chunks.slice(0, i).reduce((sum, bytes) => sum + bytes.length, 0);
    if (!compressed) return { buffer: 0, byteOffset, byteLength: chunk.length };
    const { count, byteStride, mode, filter } = descriptors[i]!;
    return {
      buffer: 1, byteOffset: streams.slice(0, i).reduce((sum, bytes) => sum + bytes.length, 0),
      byteLength: streams[i]!.length,
      extensions: { [extension]: { buffer: 0, byteOffset, byteLength: chunk.length, count, byteStride, mode, filter } }
    };
  });
  const json = JSON.stringify({
    asset: { version: "2.0" },
    ...(compressed ? { extensionsUsed: [extension], extensionsRequired: [extension] } : {}),
    buffers: [{ byteLength: binary.length }, ...(compressed ? [{ byteLength: 78 }] : [])],
    bufferViews,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 2, componentType: 5123, count: 3, type: "SCALAR" }
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }]
  });
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const paddedLength = Math.ceil(binary.length / 4) * 4;
  const file = Buffer.alloc(28 + text.length + paddedLength);
  file.writeUInt32LE(0x46546c67, 0);
  file.writeUInt32LE(2, 4);
  file.writeUInt32LE(file.length, 8);
  file.writeUInt32LE(text.length, 12);
  file.writeUInt32LE(0x4e4f534a, 16);
  text.copy(file, 20);
  file.writeUInt32LE(paddedLength, 20 + text.length);
  file.writeUInt32LE(0x004e4942, 24 + text.length);
  binary.copy(file, 28 + text.length);
  return `data:model/gltf-binary;base64,${file.toString("base64")}`;
}

it("R187-478/521: lazily decodes attribute and index bytes and matches the uncompressed GLB", async () => {
  const registry = createAssetDecoderRegistry({
    basePath: "/unused/", maxTextureSize: 4096, workerCount: 0,
    capabilities
  });
  try {
    expect(registry.diagnostics().loaded).toEqual([]);
    const { meshopt } = await registry.require(["meshopt"]);
    expect(registry.diagnostics().loaded).toEqual(["meshopt"]);
    await MeshoptEncoder.ready;
    const compressed = streams.map((stream, i) => {
      const { count, byteStride, mode } = descriptors[i]!;
      return MeshoptEncoder.encodeGltfBuffer(stream, count, byteStride, mode);
    });
    for (const [i, source] of compressed.entries()) {
      expect(await meshopt!(source, descriptors[i]!)).toEqual(streams[i]);
    }
    const load = (loader: GLTFLoader, url: string) => loader.load({ format: "glb", url }, new LoadContext());
    const url = triangleGLB(compressed);
    const asset = await load(new GLTFLoader({ meshoptDecoder: meshopt }), url);
    const control = await load(new GLTFLoader(), triangleGLB());
    expect(asset.meshes[0]!.positions).toEqual(control.meshes[0]!.positions);
    expect(asset.meshes[0]!.normals).toEqual(control.meshes[0]!.normals);
    expect(asset.meshes[0]!.indices).toEqual(control.meshes[0]!.indices);
    expect(asset.meshes[0]!.geometry.bounds).toEqual(control.meshes[0]!.geometry.bounds);
    expect(asset.meshes[0]!.geometry.bounds).toEqual({ min: [-1, -1, 0], max: [1, 1, 0] });
    expect(asset.meshes[0]!.positions).toEqual([[-1, -1, 0], [1, -1, 0], [0, 1, 0]]);
    expect(asset.meshes[0]!.normals).toEqual([[0, 0, 1], [0, 0, 1], [0, 0, 1]]);
    await expect(load(new GLTFLoader({ meshoptDecoder: () => new Uint8Array(1) }), url))
      .rejects.toThrow(/decoded 1 bytes but expected 36/);
  } finally {
    await registry.disposeAsync();
  }
});

it("R187-478: deployed and browser fallback Meshopt decoders return the same authored bytes", async () => {
  const directory = mkdtempSync(join(tmpdir(), "aura-r187-meshopt-"));
  const decodedByDeployment = vi.fn();
  vi.stubGlobal("document", {});
  vi.stubGlobal("r187DeployedMeshopt", decodedByDeployment);
  try {
    const deployed = join(directory, "deployed", "meshopt");
    mkdirSync(deployed, { recursive: true });
    cpSync("packages/assets/vendor/meshopt/meshopt_decoder.mjs", join(deployed, "vendor.mjs"));
    writeFileSync(join(deployed, "meshopt_decoder.mjs"), `
      import { MeshoptDecoder as decoder } from "./vendor.mjs";
      export const MeshoptDecoder = { ...decoder, decodeGltfBuffer(...args) {
        globalThis.r187DeployedMeshopt();
        return decoder.decodeGltfBuffer(...args);
      } };
    `);
    await MeshoptEncoder.ready;
    for (const location of ["deployed", "missing"]) {
      const registry = createAssetDecoderRegistry({
        basePath: join(directory, location), maxTextureSize: 64, workerCount: 0, capabilities
      });
      try {
        const { meshopt } = await registry.require(["meshopt"]);
        for (const [i, stream] of streams.entries()) {
          const descriptor = descriptors[i]!;
          const source = MeshoptEncoder.encodeGltfBuffer(stream, descriptor.count, descriptor.byteStride, descriptor.mode);
          expect(await meshopt!(source, descriptor)).toEqual(stream);
        }
      } finally {
        await registry.disposeAsync();
      }
      expect(decodedByDeployment).toHaveBeenCalledTimes(streams.length);
    }
  } finally {
    vi.unstubAllGlobals();
    rmSync(directory, { recursive: true, force: true });
  }
});

it("R187-478: rejects oversized output before the decoder runs", async () => {
  const decodeGltfBuffer = vi.fn();
  const decode = createMeshoptDecoder({ decodeGltfBuffer });
  await expect(decode(new Uint8Array(1), { ...descriptors[0]!, count: 2 ** 26 })).rejects.toThrow(/256 MiB limit/);
  expect(decodeGltfBuffer).not.toHaveBeenCalled();
});
