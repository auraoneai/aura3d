import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { resolveConfig } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAssetDecoderRegistry } from "../../../packages/assets/src/AssetDecoderRegistry";
import { GLTFLoader } from "../../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { auraDecodersPlugin, resolveAuraDecodersDeployment } from "../../../packages/assets/src/vite/auraDecoders";

const capabilities = { astc: false, bptc: false, etc2: false, s3tc: false, s3tcSrgb: false };
const defineKey = "import.meta.env.AURA3D_DECODER_BASE_PATH";
const temporary: string[] = [];

function directory(prefix: string): string {
  const created = mkdtempSync(path.join(tmpdir(), prefix));
  temporary.push(created);
  return created;
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const created of temporary.splice(0)) rmSync(created, { recursive: true, force: true });
});

describe("Meshopt decodes with no decoder deployment", () => {
  it("falls back to the bundled decoder when no file is served at the decoder URL, and decodes a real fixture", async () => {
    // A browser main thread whose `/aura-decoders/` directory was never deployed: the directory exists but is empty.
    const emptyDeployment = directory("aura-no-decoders-");
    vi.stubGlobal("document", {});
    const registry = createAssetDecoderRegistry({ basePath: `${emptyDeployment}/`, capabilities, maxTextureSize: 64, workerCount: 1 });
    try {
      const { meshopt } = await registry.require(["meshopt"]);
      expect(meshopt).toBeTypeOf("function");
      expect(registry.diagnostics()).toMatchObject({ loaded: ["meshopt"], failed: [] });

      const bytes = readFileSync("tests/fixtures/gltf/meshopt-spheres.glb");
      const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString("utf8")) as { extensionsRequired?: string[] };
      expect(json.extensionsRequired).toContain("EXT_meshopt_compression");
      const asset = await new GLTFLoader({ meshoptDecoder: meshopt }).load(
        { url: `data:model/gltf-binary;base64,${bytes.toString("base64")}` }, new LoadContext()
      );
      // Two UV spheres, 24x12 and 12x8 segments (tests/fixtures/gltf/build-fixtures.mjs).
      expect(asset.meshes.map((mesh) => mesh.positions.length)).toEqual([323, 115]);
      expect(asset.meshes.map((mesh) => mesh.indices?.length)).toEqual([24 * 11 * 6, 12 * 7 * 6]);
      const radii = asset.meshes[0]!.positions.map((point) => Math.hypot(point[0]!, point[1]!, point[2]!));
      expect(Math.min(...radii)).toBeGreaterThan(0.999);
      expect(Math.max(...radii)).toBeLessThan(1.001);
    } finally {
      registry.dispose();
    }
  });

  it("does the same inside a module worker", async () => {
    const emptyDeployment = directory("aura-no-decoders-worker-");
    vi.stubGlobal("WorkerGlobalScope", class { static [Symbol.hasInstance](value: unknown) { return value === globalThis; } });
    const registry = createAssetDecoderRegistry({ basePath: `${emptyDeployment}/`, capabilities, maxTextureSize: 64, workerCount: 1 });
    try {
      expect((await registry.require(["meshopt"])).meshopt).toBeTypeOf("function");
      expect(registry.diagnostics().failed).toEqual([]);
    } finally {
      registry.dispose();
    }
  });

  it("still prefers a decoder file that is deployed at the decoder URL", async () => {
    const deployment = directory("aura-deployed-decoders-");
    mkdirSync(path.join(deployment, "meshopt"));
    writeFileSync(path.join(deployment, "meshopt", "meshopt_decoder.mjs"), `
      globalThis.__deployedMeshoptLoads = (globalThis.__deployedMeshoptLoads ?? 0) + 1;
      export const MeshoptDecoder = { ready: Promise.resolve(), decodeGltfBuffer(target) { target.fill(7); } };
    `);
    vi.stubGlobal("document", {});
    vi.stubGlobal("__deployedMeshoptLoads", 0);
    const registry = createAssetDecoderRegistry({ basePath: `${deployment}/`, capabilities, maxTextureSize: 64, workerCount: 1 });
    try {
      const { meshopt } = await registry.require(["meshopt"]);
      expect((globalThis as unknown as { __deployedMeshoptLoads: number }).__deployedMeshoptLoads).toBe(1);
      const decoded = await meshopt!(new Uint8Array(4), { bufferViewIndex: 0, count: 2, byteStride: 4, mode: "ATTRIBUTES", filter: "NONE" } as never);
      // Only the deployed module writes 7s; the bundled decoder would reject this buffer.
      expect(Array.from(decoded instanceof Uint8Array ? decoded : new Uint8Array(decoded))).toEqual([7, 7, 7, 7, 7, 7, 7, 7]);
    } finally {
      registry.dispose();
    }
  });

  it("Draco still needs a deployed decoder: a missing file is AssetDecoderUnavailable, not a hang", async () => {
    const emptyDeployment = directory("aura-no-draco-");
    vi.stubGlobal("WorkerGlobalScope", class { static [Symbol.hasInstance](value: unknown) { return value === globalThis; } });
    const registry = createAssetDecoderRegistry({ basePath: `${emptyDeployment}/`, capabilities, maxTextureSize: 64, workerCount: 1 });
    try {
      await expect(registry.require(["draco"])).rejects.toMatchObject({ name: "AssetDecoderUnavailable", decoderId: "draco" });
    } finally {
      registry.dispose();
    }
  });
});

describe("auraDecodersPlugin with a relative Vite base", () => {
  const quiet = { configFile: false as const, envFile: false as const, logLevel: "silent" as const };

  it.each(["./", ""])("serves the decoders at /aura-decoders/ under vite dev with base %j and no options", async (base) => {
    const plugin = auraDecodersPlugin();
    const config = await resolveConfig({ ...quiet, base, plugins: [plugin] }, "serve");

    expect(config.base).toBe("/");
    expect(config.define?.[defineKey]).toBe('"/aura-decoders/"');
    expect(config.optimizeDeps.esbuildOptions?.define?.[defineKey]).toBe('"/aura-decoders/"');
    const id = plugin.resolveId("virtual:aura3d-decoder-deployment")!;
    expect(plugin.load(id)).toBe('export const decoderBasePath = "/aura-decoders/";\n');
  });

  it.each(["./", ""])("stops a build with base %j and says exactly what to set", async (base) => {
    const failure = await resolveConfig({ ...quiet, base, plugins: [auraDecodersPlugin()] }, "build").then(() => undefined, (error: Error) => error);

    expect(failure).toBeInstanceOf(Error);
    expect(failure!.message).toContain(`Vite base ${JSON.stringify(base)} is relative`);
    expect(failure!.message).toContain('base: "/my-app/"');
    expect(failure!.message).toContain('auraDecodersPlugin({ basePath: "/my-app/aura-decoders/", outputPath: "aura-decoders" })');
  });

  it("names both missing options when only one is given", async () => {
    for (const options of [{ basePath: "/my-app/aura-decoders/" }, { outputPath: "aura-decoders" }]) {
      await expect(resolveConfig({ ...quiet, base: "./", plugins: [auraDecodersPlugin(options)] }, "build"))
        .rejects.toThrow(/pass both options: auraDecodersPlugin\(\{ basePath: .*outputPath: /);
    }
  });

  it("builds with base ./ when basePath and outputPath are given, and copies the decoders into the output directory", async () => {
    const root = directory("aura-relative-base-");
    const plugin = auraDecodersPlugin({ basePath: "/my-app/codecs/", outputPath: "static/codecs", codecs: ["meshopt", "draco"] });
    const config = await resolveConfig({ ...quiet, root, base: "./", build: { outDir: "out" }, plugins: [plugin] }, "build");

    expect(config.base).toBe("./");
    expect(config.define?.[defineKey]).toBe('"/my-app/codecs/"');
    expect(plugin.load(plugin.resolveId("virtual:aura3d-decoder-deployment")!)).toBe('export const decoderBasePath = "/my-app/codecs/";\n');
    await plugin.closeBundle();
    const target = path.join(root, "out", "static", "codecs");
    expect(existsSync(path.join(target, "meshopt", "meshopt_decoder.mjs"))).toBe(true);
    expect(existsSync(path.join(target, "draco", "draco_decoder.wasm"))).toBe(true);
    expect(existsSync(path.join(target, "draco", "draco_decoder.mjs"))).toBe(true);
    expect(existsSync(path.join(target, "basis"))).toBe(false);
  });

  it("treats a server-side build like the dev server, where Vite resolves the relative base to /", async () => {
    const plugin = auraDecodersPlugin();
    const config = await resolveConfig({ ...quiet, base: "./", build: { ssr: true }, plugins: [plugin] }, "build", "production", "production", false);

    expect(config.base).toBe("/");
    expect(config.define?.[defineKey]).toBe('"/aura-decoders/"');
  });

  it("rejects an unsafe outputPath, and outputPath with an absolute base", async () => {
    for (const outputPath of ["/absolute", "../outside", "a/../b", "a//b", ""]) {
      await expect(resolveConfig({ ...quiet, base: "./", plugins: [auraDecodersPlugin({ basePath: "/app/codecs/", outputPath })] }, "build"))
        .rejects.toThrow(/outputPath|path segment/);
    }
    await expect(resolveConfig({ ...quiet, base: "/app/", plugins: [auraDecodersPlugin({ outputPath: "codecs" })] }, "build"))
      .rejects.toThrow(/outputPath applies only to a relative Vite base/);
  });

  it("keeps absolute bases exactly as before", async () => {
    const config = await resolveConfig({ ...quiet, base: "/store/", plugins: [auraDecodersPlugin()] }, "build");

    expect(config.define?.[defineKey]).toBe('"/store/aura-decoders/"');
    expect(resolveAuraDecodersDeployment("/store/")).toEqual({ basePath: "/store/aura-decoders/", outputPath: "aura-decoders" });
    expect(() => resolveAuraDecodersDeployment("./")).toThrow(/is relative, so the URL of the decoder files is not known at build time/);
  });
});
