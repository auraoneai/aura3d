import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { MeshoptEncoder, MeshoptDecoder } from "meshoptimizer";
import { auraDecodersPlugin } from "../../packages/assets/src/vite/auraDecoders";
import { draco } from "../../packages/assets/src/DracoLoader";
import { exportDRACO } from "../../packages/assets/src/exporters/DRACOExporter";
import { createMeshoptDecoder } from "../../packages/assets/src/GLTFCompressionDecoders";
import { createAssetDecoderRegistry, decodeKTX2Texture } from "../../packages/assets/src/AssetDecoderRegistry";

const registryOptions = {
  basePath: "/nested/app/aura-decoders/",
  capabilities: { astc: true, bptc: false, etc2: true, s3tc: false, s3tcSrgb: false },
  maxTextureSize: 4096, workerCount: 1
};

function standaloneFile(name: string): Uint8Array {
  const plugin = auraDecodersPlugin({ basePath: "/nested/aura-decoders/", codecs: ["draco"] });
  let data: Uint8Array | undefined;
  plugin.configureServer({ middlewares: { use(handler) {
    handler({ url: `/nested/aura-decoders/draco/${name}` }, {
      statusCode: 0, setHeader() {}, end(body) { data = typeof body === "string" ? new TextEncoder().encode(body) : body instanceof Uint8Array ? body : undefined; }
    }, () => { throw new Error("Missing decoder"); });
  } } });
  if (!data) throw new Error(`Missing codec ${name}`);
  return data;
}

describe("R187-476 standalone DRC", () => {
  it.each(["points", "triangles"] as const)("reopens %s with semantic IDs, topology and quantized coordinates", async mode => {
    const positions = [-1, 0.125, 0, 0, 1, 0, 1, 0.22, 0];
    const encoded = await exportDRACO({
      mode, attributes: {
        POSITION: { itemSize: 3, values: positions },
        _ORDER: { itemSize: 1, values: [0, 1, 2] }
      }, indices: mode === "triangles" ? [0, 1, 2] : undefined
    }, { encoder: "draco3d", quantization: { POSITION: 10 } });
    const bytes = encoded.data as Uint8Array;
    const geometry = await draco.decode(bytes);
    const { default: factory } = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(standaloneFile("standalone.mjs")).toString("base64")}`);
    vi.stubGlobal("self", { location: { href: "https://example.com/nested/draco.worker.js" } });
    try {
      const module = await factory({ wasmBinary: standaloneFile("standalone.wasm") });
      const deployed = await draco.decode(bytes, { module });
      expect(deployed).toEqual(geometry);
    } finally { vi.unstubAllGlobals(); }
    expect(geometry.mode).toBe(mode);
    expect(geometry.attributeIds.POSITION).toBe(encoded.attributeIds.POSITION);
    expect(geometry.indices?.slice().sort()).toEqual(mode === "triangles" ? [0, 1, 2] : undefined);
    const loaded = await draco.load(`data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`, { attributeIds: encoded.attributeIds });
    expect(loaded.attributes.POSITION).toEqual(geometry.attributes.POSITION);
    expect(loaded.attributes._ORDER!.flat().sort()).toEqual([0, 1, 2]);
    loaded.attributes.POSITION!.forEach((row, vertex) => row.forEach((value, component) => {
      expect(Math.abs(value - positions[loaded.attributes._ORDER![vertex]![0]! * 3 + component]!)).toBeLessThanOrEqual(2 / 1023);
    }));
  });
  it("terminates active workers on abort, bounds jobs and retains caller bytes", async () => {
    const controller = new AbortController();
    const terminate = vi.fn();
    const worker = () => ({ terminate, postMessage: vi.fn() }) as unknown as Worker;
    const bytes = Uint8Array.of(1);
    const jobs = Array.from({ length: 4 }, () => draco.decode(bytes, { worker, signal: controller.signal }));
    await expect(draco.decode(bytes, { worker })).rejects.toThrow(/busy/);
    controller.abort();
    for (const job of jobs) await expect(job).rejects.toMatchObject({ name: "AbortError" });
    expect(terminate).toHaveBeenCalledTimes(4);
    expect(draco.diagnostics().active).toBe(0);
    expect(bytes.byteLength).toBe(1);
    await expect(draco.decode(bytes)).rejects.toThrow(/Draco/);
  });
});

describe("R187-478 Meshopt", () => {
  it("rejects oversized output before waiting for initialization or invoking WASM", async () => {
    const decodeGltfBuffer = vi.fn();
    const decode = createMeshoptDecoder({ decodeGltfBuffer, get ready(): never { throw new Error("unexpected ready"); } });
    await expect(decode(new Uint8Array(), {
      count: 2 ** 26, byteStride: 8, mode: "ATTRIBUTES", bufferViewIndex: 6, filter: "NONE"
    })).rejects.toThrow(/bufferView 6.*byte budget/);
    expect(decodeGltfBuffer).not.toHaveBeenCalled();
  });
  it.each(["ATTRIBUTES", "TRIANGLES"] as const)("restores real %s bytes with direct and lazy decoders", async mode => {
    await MeshoptEncoder.ready;
    const bytes = new Uint8Array(mode === "ATTRIBUTES" ? new Float32Array([0.5, 1, 3]).buffer : new Uint16Array([0, 1, 2]).buffer);
    const byteStride = bytes.byteLength / 3;
    const encoded = MeshoptEncoder.encodeGltfBuffer(bytes, 3, byteStride, mode);
    const registry = createAssetDecoderRegistry(registryOptions);
    try {
      const lazy = (await registry.require(["meshopt"])).meshopt!;
      const url = new URL("../../packages/assets/vendor/meshopt/meshopt_decoder.mjs", import.meta.url);
      const deployed = createMeshoptDecoder((await import(/* @vite-ignore */ url.href)).MeshoptDecoder);
      for (const decode of [deployed, lazy, createMeshoptDecoder(MeshoptDecoder, { maxDecodedBytes: bytes.byteLength })]) {
        expect(await decode(encoded, { count: 3, byteStride, mode, filter: "NONE", bufferViewIndex: 0 })).toEqual(bytes);
      }
    } finally { await registry.disposeAsync(); }
  });
});

describe("R187-477 KTX2 registry", () => {
  it("preserves all ETC1S mips and fallback when targeting compressed devices", async () => {
    const bytes = Uint8Array.from(readFileSync(new URL("./native-fixtures/ktx2-red-mips-4x4.ktx2", import.meta.url)));
    const registry = createAssetDecoderRegistry(registryOptions);
    try {
      const decoded = await decodeKTX2Texture(bytes, registry);
      expect(decoded.format).toBe("etc2-rgb8unorm");
      expect(decoded.mipLevels?.map(m => m.width)).toEqual([4, 2, 1]);
      const fallback = await decodeKTX2Texture(bytes);
      expect(fallback.format).toBe("rgba8");
      expect(decoded.fallbackMipLevels).toEqual(fallback.mipLevels);
    } finally { await registry.disposeAsync(); }
  });
  it("keeps the UASTC sRGB alpha ramp when transcoding to ASTC and RGBA", async () => {
    // Basis Universal 1.16 RGBA ramp used by native-exporters.test.ts.
    const bytes = Uint8Array.from(Buffer.from("q0tUWCAyMLsNChoKAAAAAAEAAAAEAAAABAAAAAAAAAAAAAAAAQAAAAEAAAAAAAAAaAAAACwAAACUAAAALAAAAAAAAAAAAAAAAAAAAAAAAADAAAAAAAAAABAAAAAAAAAAEAAAAAAAAAAsAAAAAAAAAAIAKACmAQIAAwMAABAAAAAAAAAAAAB/AwAAAAAAAAAA/////x8AAABLVFh3cml0ZXIAQmFzaXMgVW5pdmVyc2FsIDEuMTYAAAQAAAB/fwAAKqAHIKuIRLAQMlR2mLrc/g==", "base64"));
    const registry = createAssetDecoderRegistry(registryOptions);
    try {
      const decoded = await decodeKTX2Texture(bytes, registry);
      expect(decoded).toMatchObject({ format: "astc-4x4-rgba-unorm", colorSpace: "srgb" });
      const rgba = await decodeKTX2Texture(bytes);
      expect(rgba.data).toEqual(decoded.fallbackData);
      const alpha = Array.from(rgba.data as Uint8Array).filter((_, i) => i % 4 === 3);
      expect(alpha).toHaveLength(16);
      alpha.forEach((a, i) => expect(Math.abs(a - (64 + i * 10))).toBeLessThanOrEqual(4));
    } finally { await registry.disposeAsync(); }
  });
});
