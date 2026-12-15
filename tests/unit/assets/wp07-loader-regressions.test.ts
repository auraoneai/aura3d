import { afterEach, describe, expect, it, vi } from "vitest";
import { DataTextureLoader } from "../../../packages/assets/src/DataTextureLoader";
import { draco } from "../../../packages/assets/src/DracoLoader";
import { EXRLoader } from "../../../packages/assets/src/EXRLoader";
import { decodeDracoGeometry, type GLTFDracoDecoderModule } from "../../../packages/assets/src/GLTFCompressionDecoders";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { MaterialLoader } from "../../../packages/assets/src/MaterialLoader";
import { loadObjectDocument } from "../../../packages/assets/src/ObjectDocument";
import { SceneLoader } from "../../../packages/assets/src/SceneLoader";
import {
  TextureResidencyController,
  type TextureResidencyAdapter,
  type TextureResidencyEntrySnapshot
} from "../../../packages/assets/src/TextureResidencyController";
import { WorkerAssetJobs } from "../../../packages/assets/src/WorkerAssetJobs";
import { AURA_EXPORT_CAPABILITIES } from "../../../packages/assets/src/exporters/ExportContext";
import { exportKTX2, KTX2ExportError } from "../../../packages/assets/src/exporters/KTX2Exporter";
import { ColorLutLoader, ImageColorLutLoader } from "../../../packages/assets/src/loaders/ColorLutLoaders";
import { ColladaLoader } from "../../../packages/assets/src/loaders/ColladaLoader";
import { decodeRadianceHDR } from "../../../packages/assets/src/loaders/HDRLoader";
import { LWOLoader } from "../../../packages/assets/src/loaders/LWOLoader";
import type { LDrawEdge, LoadedLegacySceneAsset } from "../../../packages/assets/src/loaders/LegacySceneLoaders";
import { MaterialDocumentLoader } from "../../../packages/assets/src/loaders/MaterialDocumentLoader";
import { Model3MFLoader } from "../../../packages/assets/src/loaders/Model3MFLoader";
import { RhinoLoader } from "../../../packages/assets/src/loaders/RhinoLoader";
import { Texture } from "../../../packages/rendering/src/Texture";

function buildUncompressedHdr(headerLines: readonly string[], resolutionLine: string, pixels: readonly (readonly [number, number, number, number])[], crlf = false): Uint8Array {
  const sep = crlf ? "\r\n" : "\n";
  const head = new TextEncoder().encode([...headerLines, "", resolutionLine, ""].join(sep));
  const out = new Uint8Array(head.length + pixels.length * 4);
  out.set(head, 0);
  pixels.forEach((px, i) => out.set(px, head.length + i * 4));
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("WP07 asset loaders, round-trips & API 6.0->6.1 minor-compat regressions", () => {
  it("R187-597: decodeRadianceHDR handles CRLF, cumulative EXPOSURE division, all 8 axis orders, FORMAT validation, and RLE bounds", () => {
    const exposed = buildUncompressedHdr(
      ["#?RADIANCE", "FORMAT=32-bit_rle_rgbe", "EXPOSURE=2", "EXPOSURE=4"],
      "-Y 1 +X 1",
      [[128, 64, 32, 130]],
      true
    );
    const decoded = decodeRadianceHDR(exposed);
    expect(decoded.width).toBe(1);
    expect(decoded.height).toBe(1);
    expect(decoded.exposure).toBeCloseTo(8, 6);
    expect(decoded.data[0]).toBeCloseTo(0.25, 6);
    expect(decoded.data[1]).toBeCloseTo(0.125, 6);
    expect(decoded.data[2]).toBeCloseTo(0.0625, 6);

    expect(() => decodeRadianceHDR(buildUncompressedHdr(["#?RADIANCE", "FORMAT=32-bit_rle_rgbe", "EXPOSURE=0"], "-Y 1 +X 1", [[128, 128, 128, 128]]))).toThrow(/EXPOSURE/i);
    expect(() => decodeRadianceHDR(buildUncompressedHdr(["#?RADIANCE", "FORMAT=32-bit_rle_xyze"], "-Y 1 +X 1", [[128, 128, 128, 128]]))).toThrow(/FORMAT/i);

    const twoPx: readonly (readonly [number, number, number, number])[] = [[128, 0, 0, 129], [0, 128, 0, 129]];
    for (const [res, expW, expH, firstIdx] of [
      ["-Y 1 +X 2", 2, 1, 0],
      ["-Y 1 -X 2", 2, 1, 3],
      ["+Y 1 +X 2", 2, 1, 0],
      ["+Y 1 -X 2", 2, 1, 3],
      ["+X 2 -Y 1", 2, 1, 0],
      ["-X 2 -Y 1", 2, 1, 3],
      ["+X 2 +Y 1", 2, 1, 0],
      ["-X 2 +Y 1", 2, 1, 3]
    ] as const) {
      const img = decodeRadianceHDR(buildUncompressedHdr(["#?RADIANCE", "FORMAT=32-bit_rle_rgbe"], res, twoPx));
      expect(img.width).toBe(expW);
      expect(img.height).toBe(expH);
      expect(img.data[firstIdx]).toBeCloseTo(1, 5);
    }

    const rleHead = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 8\n");
    const rleZeroCount = new Uint8Array(rleHead.length + 6);
    rleZeroCount.set(rleHead, 0);
    rleZeroCount.set([2, 2, 0, 8, 0, 0], rleHead.length);
    expect(() => decodeRadianceHDR(rleZeroCount)).toThrow(/RLE/i);

    const rleOverflow = new Uint8Array(rleHead.length + 4 + 10);
    rleOverflow.set(rleHead, 0);
    rleOverflow.set([2, 2, 0, 8, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9], rleHead.length);
    expect(() => decodeRadianceHDR(rleOverflow)).toThrow(/RLE|overflow/i);
  });

  it("R187-493: MaterialLoader accepts Three.js null map/sampler, resolves baseUrl, honors abort, and redacts malformed JSON", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith("/bad.mat.json")) {
        return new Response("{secret_token_12345", { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(
        JSON.stringify({ type: "MeshStandardMaterial", name: "MatA", map: null, baseColorTexture: null, sampler: null, color: 0xff8040 }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }));

    const loader = new MaterialLoader();
    const ctx = new LoadContext({ baseUrl: "https://assets.example.com/mats/" });
    const loaded = await loader.load({ url: "mat.json" }, ctx);
    expect(requestedUrls[0]).toBe("https://assets.example.com/mats/mat.json");
    expect(loaded.name).toBe("MatA");
    expect(loaded.properties.baseColorTexture).toBeUndefined();

    let badMessage = "";
    try {
      await loader.load({ url: "bad.mat.json" }, ctx);
    } catch (error) {
      badMessage = error instanceof Error ? error.message : String(error);
    }
    expect(badMessage).toMatch(/Invalid material JSON/i);
    expect(badMessage).not.toContain("secret_token_12345");

    const ac = new AbortController();
    ac.abort(new DOMException("cancelled", "AbortError"));
    await expect(loader.load({ url: "mat.json", signal: ac.signal }, ctx)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("R187-494: SceneLoader forwards constructor texture bindings and ObjectDocument rejects non-positive geometry dimensions", async () => {
    const tex = new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });
    const doc = {
      metadata: { version: 4.5, type: "Object" },
      geometries: [{ uuid: "g1", type: "BoxGeometry", width: 2, height: 2, depth: 2 }],
      materials: [{ uuid: "m1", type: "MeshStandardMaterial", map: "t1", normalMap: null }],
      object: { uuid: "o1", type: "Mesh", name: "Crate", geometry: "g1", material: "m1" }
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(doc), { status: 200 })));

    const loader = new SceneLoader({ textures: new Map([["t1", tex]]) });
    const loaded = await loader.load({ url: "https://assets.example.com/scene.json" }, new LoadContext());
    expect(loaded.scene.root.children[0]?.name).toBe("Crate");
    expect("materialLibrary" in loaded ? loaded.materialLibrary.size : 0).toBe(1);

    expect(() =>
      loadObjectDocument({
        metadata: { version: 4.5, type: "Object" },
        geometries: [{ uuid: "bad-box", type: "BoxGeometry", width: 0, height: 1, depth: 1 }],
        object: { uuid: "o", type: "Mesh", geometry: "bad-box" }
      })
    ).toThrow(/positive/i);
    expect(() =>
      loadObjectDocument({
        metadata: { version: 4.5, type: "Object" },
        geometries: [{ uuid: "bad-sphere", type: "SphereGeometry", radius: -2 }],
        object: { uuid: "o", type: "Mesh", geometry: "bad-sphere" }
      })
    ).toThrow(/positive/i);
  });

  it("R187-476: draco.decode rejects malformed worker messages and decodeDracoGeometry rejects out-of-range face indices", async () => {
    const makeFakeWorker = (payload: unknown) => {
      const worker = {
        onmessage: null as ((event: { data: unknown }) => void) | null,
        onerror: null as ((event: unknown) => void) | null,
        onmessageerror: null as ((event: unknown) => void) | null,
        postMessage: () => {
          queueMicrotask(() => worker.onmessage?.({ data: payload }));
        },
        terminate: vi.fn()
      };
      return worker as unknown as Worker;
    };

    for (const badPayload of [null, {}, { ok: true }]) {
      await expect(draco.decode(new Uint8Array([1, 2, 3, 4]), { worker: () => makeFakeWorker(badPayload) })).rejects.toThrow(/Draco worker/i);
    }

    const makeFakeModule = (pointCount: number, faceCount: number, faceIndices: readonly number[]): GLTFDracoDecoderModule => {
      class FakeDecoder {
        GetEncodedGeometryType() { return 1; }
        DecodeBufferToMesh() { return { ok: () => true }; }
        GetAttributeByUniqueId() { return { num_components: () => 3 }; }
        GetAttributeByType() { return { num_components: () => 3 }; }
        GetAttributeFloatForAllPoints(_m: unknown, _a: unknown, out: { GetValue: (i: number) => number }) { void out; return true; }
        GetFaceFromMesh(_m: unknown, _face: number, out: { set?: (v: readonly number[]) => void }) {
          out.set?.(faceIndices);
          return true;
        }
      }
      return {
        TRIANGULAR_MESH: 1,
        POSITION: 0,
        DecoderBuffer: class { Init() {} } as unknown as GLTFDracoDecoderModule["DecoderBuffer"],
        Decoder: FakeDecoder as unknown as GLTFDracoDecoderModule["Decoder"],
        Mesh: class { num_points() { return pointCount; } num_faces() { return faceCount; } } as unknown as GLTFDracoDecoderModule["Mesh"],
        DracoFloat32Array: class { size() { return pointCount * 3; } GetValue() { return 0; } } as unknown as GLTFDracoDecoderModule["DracoFloat32Array"],
        DracoInt32Array: class {
          private vals: readonly number[] = [0, 0, 0];
          set(v: readonly number[]) { this.vals = v; }
          size() { return this.vals.length; }
          GetValue(i: number) { return this.vals[i] ?? 0; }
        } as unknown as GLTFDracoDecoderModule["DracoInt32Array"],
        destroy: () => {}
      };
    };

    expect(() => decodeDracoGeometry(makeFakeModule(3, 1, [0, 1, 99]), new Uint8Array([1]), undefined, { POSITION: 0 })).toThrow(/out-of-range/i);
    expect(() => decodeDracoGeometry(makeFakeModule(-1, 0, []), new Uint8Array([1]), undefined, { POSITION: 0 })).toThrow(/point count/i);
  });

  it("R187-601 & direct loader hygiene: ColorLutLoader, ImageColorLutLoader, and 5 format loaders resolve context baseUrl and honor AbortSignal", async () => {
    const requested: string[] = [];
    const lut3dl = [
      "0 1023",
      "0 0 0", "0 0 4095", "0 4095 0", "0 4095 4095",
      "4095 0 0", "4095 0 4095", "4095 4095 0", "4095 4095 4095"
    ].join("\n");
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      requested.push(String(input));
      return new Response(lut3dl, { status: 200 });
    }));

    const ctx = new LoadContext({ baseUrl: "https://cdn.example.com/luts/" });
    const lut = await new ColorLutLoader().load({ url: "film.3dl" }, ctx);
    expect(requested[0]).toBe("https://cdn.example.com/luts/film.3dl");
    expect(lut.size).toBe(2);

    const ac = new AbortController();
    ac.abort(new DOMException("aborted", "AbortError"));
    const beforeCount = requested.length;
    for (const loader of [
      new ColorLutLoader(),
      new ImageColorLutLoader({ size: 2, decodeImage: async () => ({ width: 4, height: 2, pixels: new Uint8Array(32) }) }),
      new ColladaLoader(),
      new LWOLoader(),
      new MaterialDocumentLoader(),
      new Model3MFLoader(),
      new RhinoLoader({ decoder: { decode: async () => ({ meshes: [] }) as never } })
    ]) {
      await expect(loader.load({ url: "sample.asset", signal: ac.signal }, ctx)).rejects.toThrow(/abort/i);
    }
    expect(requested.length).toBe(beforeCount);
  });

  it("R187-486/500/560/593: DataTextureLoader callback abort, KTX2Exporter abort, WorkerAssetJobs crash recovery, and EXRLoader abort", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })));
    const ac = new AbortController();
    class SlowLoader extends DataTextureLoader<number> {
      async parse(): Promise<number> {
        ac.abort(new DOMException("late cancel", "AbortError"));
        return 42;
      }
    }
    const onLoad = vi.fn();
    const onError = vi.fn();
    await expect(new SlowLoader().load("https://assets.example.com/x.bin", onLoad, undefined, onError, { signal: ac.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(onLoad).not.toHaveBeenCalled();

    const ktxAc = new AbortController();
    ktxAc.abort(new DOMException("ktx abort", "AbortError"));
    await expect(
      exportKTX2(
        { width: 2, height: 2, format: "rgba8unorm", levels: [{ data: new Uint8Array(16) }] },
        { signal: ktxAc.signal, encoding: "basis-etc1s" }
      )
    ).rejects.toThrow(KTX2ExportError);

    let attempt = 0;
    const pipeline = {
      start: () => ({
        run: async () => {
          attempt += 1;
          if (attempt === 1) throw new Error("worker crash");
          return "recovered";
        }
      })
    };
    const jobs = new WorkerAssetJobs(pipeline as never, {
      run: async (_job: unknown, _signal?: unknown) => {
        attempt += 1;
        if (attempt === 1) throw new Error("worker crash");
        return "recovered";
      }
    } as never, { maxConcurrent: 1 });
    await expect(jobs.run({ id: "job-a", kind: "mesh", input: {} } as never)).rejects.toThrow(/crash/i);
    await expect(jobs.run({ id: "job-b", kind: "mesh", input: {} } as never)).resolves.toBe("recovered");
    await jobs.dispose();

    const exrAc = new AbortController();
    exrAc.abort(new DOMException("exr cancelled", "AbortError"));
    await expect(new EXRLoader().load({ url: "https://assets.example.com/sky.exr", signal: exrAc.signal }, new LoadContext())).rejects.toThrow(/exr cancelled/i);
  });

  it("API 6.0->6.1 minor-compat #4/#5/#6: TextureResidencyEntrySnapshot, AURA_EXPORT_CAPABILITIES, and LDrawEdge stay minor-compatible", () => {
    const legacyEntry: TextureResidencyEntrySnapshot = {
      texture: {},
      consumers: 1,
      desiredLevels: 3,
      residentLevels: 2,
      residentBytes: 64,
      status: "resident"
    };
    expect(legacyEntry.visibleMip).toBeUndefined();

    const adapter: TextureResidencyAdapter<Uint8Array, { readonly id: number }> = {
      device: {},
      generation: () => 1,
      isLost: () => false,
      usageBytes: () => 0,
      acquireBudgetLimit: () => ({ setLimit: () => {}, release: () => {} }),
      estimate: () => 64,
      prepare: () => {},
      allocate: async () => ({ allocation: { id: 1 }, bytes: 64, generation: 1, levels: 1 }),
      publish: () => {},
      retire: async () => {},
      unprepare: () => Promise.resolve(),
      onDeviceLost: () => () => {},
      onDeviceRestored: () => () => {}
    };
    const controller = new TextureResidencyController(adapter, { budgetBytes: 1024 });
    const snap = controller.snapshot();
    expect(snap.entries).toEqual([]);
    const checkNarrowed = (entry: (typeof snap.entries)[number]) => {
      const visible: number | null = entry.visibleMip;
      const fallback: boolean = entry.fallback;
      return { visible, fallback };
    };
    expect(typeof checkNarrowed).toBe("function");

    expect(AURA_EXPORT_CAPABILITIES.gltf.instancing).toBe("EXT_mesh_gpu_instancing-trs-and-custom-_COLOR_0;no-skin-or-shear;colors-require-consumer-adapter;max-1000000-colored-instances");
    expect(AURA_EXPORT_CAPABILITIES.gltf.instancingStreams).toBe("custom-streams");
    expect(AURA_EXPORT_CAPABILITIES.exr.compression).toEqual(["none", "rle", "piz"]);
    expect(AURA_EXPORT_CAPABILITIES.exr.additionalCompression).toEqual(["zips", "zip"]);
    expect(AURA_EXPORT_CAPABILITIES.ktx2.lazyCompression).toBe(true);

    const edge: LDrawEdge = {
      colorCode: "16",
      points: [[0, 0, 0], [1, 0, 0]],
      subfile: "part.dat",
      instance: 0,
      rgba: [1, 1, 1, 1]
    };
    const edgesRef: LoadedLegacySceneAsset["legacyScene"]["edges"] = [edge];
    expect(edgesRef[0]?.subfile).toBe("part.dat");
  });
});
