import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";
import { Worker as Thread } from "node:worker_threads";
import { transform } from "esbuild";
import * as workerAssets from "../../../packages/core/src/workerAssets";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDracoDecoder, createMeshoptDecoder } from "../../../packages/assets/src/GLTFCompressionDecoders";
import { transcodeKTX2Levels } from "../../../packages/assets/src/KTX2TranscodeDriver";
import { createAssetDecoderRegistry } from "../../../packages/assets/src/AssetDecoderRegistry";
import { resolveDecoderManifest, type AuraDecoderManifest } from "../../../packages/assets/src/DecoderManifest";
import { GLTFLoader } from "../../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { MeshDecodeJobs, type MeshDecodeRequest } from "../../../packages/assets/src/MeshDecodeJobs";
import { auraDecodersPlugin } from "../../../packages/assets/src/vite/auraDecoders";

afterEach(() => { vi.unstubAllGlobals(); });

describe("versioned decoder deployment", () => {
  it.each(["/viewer/", "./"])("matches emitted files, the injected manifest and nested browser paths for %s", async (base) => {
    const root = mkdtempSync(path.join(tmpdir(), "aura-manifest-"));
    try {
      const plugin = auraDecodersPlugin();
      const config = plugin.config.handler({ base }, { command: "build" });
      plugin.configResolved({ ...config, base, root, command: "build" });
      await plugin.closeBundle();
      const directory = path.join(root, "dist/aura-decoders");
      const json = readFileSync(path.join(directory, "decoder-manifest.json"), "utf8");
      expect(JSON.parse(config.define["import.meta.env.AURA3D_DECODER_MANIFEST"])).toBe(json);
      const manifest: AuraDecoderManifest = JSON.parse(json);
      vi.stubGlobal("document", { baseURI: "https://aura.invalid/viewer/index.html" });
      const urls = resolveDecoderManifest(manifest);
      expect(Object.keys(urls)).toHaveLength(7);
      for (const url of Object.values(urls)) {
        expect(url).toMatch(/^https:\/\/aura.invalid\/viewer\/aura-decoders\//);
        const file = new URL(url);
        expect(file.searchParams.get("v")).toBeTruthy();
        expect(existsSync(path.join(directory, file.pathname.split("aura-decoders/")[1]!))).toBe(true);
      }
      // invariant: the packaged worker factory must forward versioned decoder URLs
      // through the host's worker URL, independently of worker-side Vite defines.
      const factory = readFileSync("packages/engine/src/agent-api/app/workerFactoryPackaged.ts", "utf8");
      const output = await transform(factory, {
        loader: "ts", format: "cjs", target: "es2022",
        define: { ...config.define, "import.meta.url": '"https://aura.invalid/assets/factory.js"' }
      });
      const mod = { exports: {} as { workerRendererUrl(): URL } };
      new Function("module", "exports", "require", output.code)(mod, mod.exports, () => workerAssets);
      const packaged = JSON.parse(mod.exports.workerRendererUrl().searchParams.get("aura3dWorkerAssets")!);
      expect(packaged).toMatchObject(urls);
      const emitted = (url: string) => path.join(directory, new URL(url).pathname.split("aura-decoders/")[1]!);
      const load = (url: string) => import(/* @vite-ignore */ pathToFileURL(emitted(url)).href);
      const meshopt = createMeshoptDecoder((await load(urls.meshoptModule!)).MeshoptDecoder);
      const mesh = compressed("meshopt");
      if (mesh.kind !== "meshopt") throw new Error("Missing meshopt fixture");
      const triangles = await meshopt(mesh.bytes, mesh.descriptor);
      expect(triangles.byteLength).toBe(4176);
      const draco = createDracoDecoder(await (await load(urls.dracoModule!)).default({ wasmBinary: readFileSync(emitted(urls.dracoWasm!)) }));
      const drc = compressed("draco");
      if (drc.kind !== "draco") throw new Error("Missing draco fixture");
      expect((await draco(drc.bytes, drc.descriptor)).indices).toHaveLength(1584);
      const basis = await (await load(urls.basisModule!)).default({ wasmBinary: readFileSync(emitted(urls.basisWasm!)) });
      basis.initializeBasis();
      const encoded = new Uint8Array(readFileSync("tests/assets/native-fixtures/ktx2-red-4x4.ktx2"));
      const decoded = transcodeKTX2Levels(basis, encoded, 13);
      expect(decoded.levels[0]!.data).toHaveLength(64);
      expect(decoded.levels[0]!.data[0]).toBeGreaterThan(180);
      expect(resolveDecoderManifest(manifest, "/tenant/codecs/").dracoModule).toContain("/tenant/codecs/draco/");
      expect(() => resolveDecoderManifest({ ...manifest, files: { ...manifest.files, dracoWasm: "draco/../evil.wasm" } })).toThrow(/Invalid decoder/);
      expect(() => resolveDecoderManifest(manifest, "https://external.invalid/")).toThrow(/same-origin/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("issues no request for plain assets or omitted families", async () => {
    const fetch = vi.fn(async () => new Response(readFileSync("tests/assets/corpus/khronos/Fox/Fox.glb")));
    vi.stubGlobal("fetch", fetch);
    const plugin = auraDecodersPlugin({ codecs: ["meshopt"] });
    const config = plugin.config.handler({ base: "/viewer/" }, { command: "build" });
    const manifest = JSON.parse(JSON.parse(config.define["import.meta.env.AURA3D_DECODER_MANIFEST"]));
    expect(Object.keys(manifest.files)).toEqual(["meshoptModule"]);
    const registry = createAssetDecoderRegistry({
      manifest, capabilities: { astc: false, bptc: false, etc2: false, s3tc: false, s3tcSrgb: false }, maxTextureSize: 64, workerCount: 1
    });
    expect(await registry.require([])).toEqual({});
    await expect(registry.require(["draco"])).rejects.toMatchObject({ name: "AssetDecoderUnavailable" });
    expect(fetch).not.toHaveBeenCalled();
    const trace = vi.fn();
    const jobs = new MeshDecodeJobs({ manifest, onDispatch: trace });
    const loader = new GLTFLoader(jobs.decoders());
    const asset = await loader.load({ url: "https://aura.invalid/viewer/fox.glb" }, new LoadContext());
    expect(asset.meshes.length).toBeGreaterThan(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(trace).not.toHaveBeenCalled();
    expect(registry.diagnostics().loaded).toEqual([]);
    loader.dispose(asset);
    await jobs.dispose();
    await registry.disposeAsync();
  });
});

const ply = new TextEncoder().encode("ply\nformat ascii 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n1 2 3\n");
const stl = new TextEncoder().encode("solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid test\n");

function compressed(kind: "draco" | "meshopt"): MeshDecodeRequest {
  const glb = readFileSync(`tests/fixtures/gltf/${kind}-spheres.glb`);
  const end = 20 + glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, end).toString());
  const first = json.bufferViews[0];
  const view = kind === "draco" ? first : first.extensions.EXT_meshopt_compression;
  const begin = end + 8 + view.byteOffset;
  const bytes = glb.subarray(begin, begin + view.byteLength);
  if (kind === "draco") return { kind, bytes, descriptor: {
    meshIndex: 0, primitiveIndex: 0, bufferViewIndex: 0,
    attributes: json.meshes[0].primitives[0].extensions.KHR_draco_mesh_compression.attributes
  } };
  return { kind, bytes, descriptor: { bufferViewIndex: 0, filter: "NONE", ...view } };
}

describe("bounded mesh decode jobs", () => {
  it("transfers slices and result buffers across real threads and matches serial bytes for a mixed batch", async () => {
    let active = 0, peak = 0;
    const transfers: number[] = [];
    const threads = new Set<number>();
    const dispatch = vi.fn();
    const jobs = new MeshDecodeJobs({ maxConcurrent: 2, onDispatch: dispatch, workerFactory() {
      // Adapt the browser entry point to a real Node worker. Load its production
      // handlers unchanged, including the transfer list supplied to postMessage.
      const thread = new Thread(`
        const { parentPort, workerData } = require("node:worker_threads");
        globalThis.postMessage = (reply, transfer) => parentPort.postMessage({ reply, count: transfer.length }, transfer);
        import("tsx/esm/api").then(async ({ tsImport }) => {
          // This source test runs before workspace packages have a dist directory.
          await tsImport(workerData, {
            parentURL: require("node:url").pathToFileURL(process.cwd() + "/entry.ts").href,
            tsconfig: require("node:path").resolve("tsconfig.base.json")
          });
          parentPort.on("message", data => globalThis.onmessage({ data }));
        });
      `, { eval: true, workerData: path.resolve("packages/assets/src/workers/mesh.worker.ts") });
      threads.add(thread.threadId);
      peak = Math.max(++active, peak);
      const worker = {
        onmessage: null as ((event: { data: unknown }) => void) | null,
        postMessage(message: unknown, transfer: ArrayBuffer[]) {
          thread.postMessage(message, transfer);
          expect(transfer[0]!.byteLength).toBe(0);
        },
        terminate() { active--; void thread.terminate(); }
      };
      thread.on("message", ({ reply, count }) => { transfers.push(count); worker.onmessage?.({ data: reply }); });
      return worker as unknown as Worker;
    } });
    const reference = new MeshDecodeJobs({ workerFactory: false });
    try {
      const requests: MeshDecodeRequest[] = [compressed("draco"), compressed("meshopt"), { kind: "ply", bytes: ply }, { kind: "stl", bytes: stl }];
      const actual = await Promise.all(requests.map((request) => jobs.run(request)));
      for (const [i, request] of requests.entries()) {
        expect(request.bytes.byteLength).toBeGreaterThan(0);
        expect(actual[i]).toEqual(await reference.run(request));
      }
      expect(peak).toBe(2);
      expect(active).toBe(0);
      expect(threads.size).toBe(4);
      expect(transfers).toHaveLength(4);
      expect(transfers.every((count) => count > 0)).toBe(true);
      expect(dispatch.mock.calls.map(([event]) => event.workerId)).toEqual([1, 2, 3, 4]);
    } finally { await Promise.all([jobs.dispose(), reference.dispose()]); }
  }, 20_000);

  it("aborts running and queued jobs and prevents late publication", async () => {
    const terminate = vi.fn();
    const worker = { terminate, postMessage: vi.fn(), onmessage: null } as unknown as Worker;
    const jobs = new MeshDecodeJobs({ maxConcurrent: 1, maxQueued: 1, workerFactory: () => worker });
    const controller = new AbortController();
    const first = jobs.run({ kind: "ply", bytes: ply }, controller.signal);
    const second = jobs.run({ kind: "stl", bytes: stl }, controller.signal);
    await expect(jobs.run(compressed("meshopt"))).rejects.toThrow(/queue is full/);
    const late = worker.onmessage!;
    controller.abort();
    late.call(worker, { data: { id: "mesh-1", ok: true, value: "late" } } as MessageEvent);
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    await jobs.dispose();
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(jobs.diagnostics()).toMatchObject({ active: 0, queued: 0 });
  });

  it("reports startup fallback and retains parser failures", async () => {
    const trace = vi.fn();
    const jobs = new MeshDecodeJobs({ onDispatch: trace, workerFactory() { throw new Error("no worker"); } });
    expect((await jobs.run({ kind: "ply", bytes: ply })).positions).toEqual(new Float32Array([1, 2, 3]));
    expect(trace).toHaveBeenCalledWith(expect.objectContaining({ fallback: "startup" }));
    await expect(jobs.run({ kind: "ply", bytes: stl })).rejects.toThrow(/PLY/i);
    await jobs.dispose();
  });
});
