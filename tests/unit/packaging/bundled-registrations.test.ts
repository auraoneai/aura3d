import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build as esbuild } from "esbuild";
import { build as vite7 } from "vite";
import { build as vite8 } from "../../support/vite8/index";
import { afterAll, describe, expect, it } from "vitest";
import { aliasEntries } from "../../../vite.aliases.generated";

/**
 * Bundlers drop a module that is imported only for its setup, so code that relied on such an import worked unbundled
 * and lost its registrations in production. A check of the `sideEffects` lists cannot see that (6.5.1 passed one while
 * the bundle had no material lobes). These tests bundle small apps with Vite 7 (Rollup), Vite 8 (Rolldown) and esbuild and run the result.
 */
const root = resolve(import.meta.dirname, "../../..");
const work = mkdtempSync(join(tmpdir(), "aura-registrations-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const alias = aliasEntries.map(([find, target]) => [find, resolve(root, target)] as const);
const external = [/^node:/, "rhino3dm", /^@dimforge\//, /recast/];

const namespaces = (from: string): string => `    import { environments, geometry } from "${from}";
    void (async () => {
    const document = { attributes: { position: { itemSize: 3, type: "Float32Array", array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } } };
    const pmrem = environments.pmrem();
    globalThis.report({
      biomes: ["outdoor", "room", "space", "underwater"].map((name) => environments[name]().toJSON().biome),
      studio: environments.studio().toJSON().preset,
      pmrem: typeof pmrem.fromEquirectangular,
      vertices: geometry.parse({ data: document }).vertexBuffer.vertexCount
    });
    pmrem.dispose();
    })();`;

const APPS = {
  /** @aura3d/assets and @aura3d/rendering without the engine. */
  gltf: `    import { createGLTFRenderResources, GLTFLoader, LoadContext } from "@aura3d/assets/browser";
    import { materialLobes } from "@aura3d/rendering/contracts";
    void (async () => {
    const flags = { values: { A3D_QR_MATERIALS: true }, on: () => true };
    const lobes = () => materialLobes(flags).map((lobe) => lobe.id).sort();
    const positions = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer).toString("base64");
    const load = async (material) => {
      const document = {
        asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }], materials: [material],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
        bufferViews: [{ buffer: 0, byteLength: 36 }],
        buffers: [{ byteLength: 36, uri: "data:application/octet-stream;base64," + positions }]
      };
      const url = "data:model/gltf+json;base64," + Buffer.from(JSON.stringify(document)).toString("base64");
      const resources = await createGLTFRenderResources(await new GLTFLoader().load({ url }, new LoadContext()));
      resources.dispose();
    };
    const result = { start: lobes() };
    await load({ pbrMetallicRoughness: { roughnessFactor: 0.4 } });
    result.plain = lobes();
    await load({ extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1 } } });
    result.clearcoat = lobes();
    globalThis.report(result);
    })();`,
  /** The renderer alone, with materials built in code. */
  renderer: `    import { generateProgram, PBRMaterial, Renderer } from "@aura3d/rendering";
    import { frameContributors, frameUniformsSlot, instanceBufferSlot, materialLobes, programCacheSlot, shaderFeaturesFor } from "@aura3d/rendering/contracts";
    void (async () => {
    const on = { values: { A3D_QR_MATERIALS: true }, on: (name) => name.startsWith("A3D_QR_MATERIALS") };
    const lobes = () => materialLobes(on).map((lobe) => lobe.id).sort();
    const slots = () => [frameUniformsSlot, instanceBufferSlot, programCacheSlot].map((slot) => slot.provided);
    (await Renderer.create({ backend: "mock", width: 4, height: 4 })).dispose();
    const result = { slots: slots(), withoutMaterials: lobes() };
    (await Renderer.create({ backend: "mock", width: 4, height: 4, qrFlags: on })).dispose();
    result.withMaterials = lobes();
    result.transmission = [shaderFeaturesFor(on), frameContributors(on)].map((list) => list.some((entry) => entry.id.startsWith("prd04.")));
    const tier = { maxLightsPerPixel: 16 };
    const features = new PBRMaterial({ clearcoatFactor: 1 }).programFeatures({ flags: on, tier });
    result.extensions = features.extensions.map((extension) => extension.lobe).sort();
    try { generateProgram({}); } catch (error) { result.generator = String(error.message); }
    globalThis.report(result);
    })();`,
  /** Members of the engine's root namespaces that another module used to provide. */
  engine: namespaces("@aura3d/engine"),
  /** The same members of the versioned entry. */
  v5: namespaces("@aura3d/engine/v5"),
  /** An object document's clips are real animation clips without the JSON loaders in the app. */
  document: `    import { loadObjectDocument } from "@aura3d/assets/object-document";
    void (async () => {
    const { animations } = loadObjectDocument({
      metadata: { version: 4.6, type: "Object" }, geometries: [], materials: [],
      animations: [{ name: "slide", uuid: "clip", duration: 1, tracks: [{ name: "box.position", type: "vector", times: [0, 1], values: [0, 0, 0, 1, 1, 1] }] }],
      object: { uuid: "stage", type: "Scene", animations: ["clip"] }
    });
    globalThis.report({ name: animations[0].name, methods: ["clone", "trim", "optimize"].map((name) => typeof animations[0][name]) });
    })();`
} as const;
type App = keyof typeof APPS;

async function buildWithVite(vite: typeof vite7, entry: string, outDir: string): Promise<void> {
  await vite({
    root: work, configFile: false, logLevel: "error",
    resolve: { alias: alias.map(([find, replacement]) => ({ find: new RegExp(`^${find.replace(/[/.]/g, "\\$&")}$`), replacement })) },
    build: { outDir, minify: false, target: "esnext", lib: { entry, formats: ["es"], fileName: "entry" }, rollupOptions: { external } }
  });
}

const BUNDLERS = {
  vite7: (entry: string, outDir: string) => buildWithVite(vite7, entry, outDir),
  vite8: (entry: string, outDir: string) => buildWithVite(vite8 as typeof vite7, entry, outDir),
  async esbuild(entry: string, outDir: string): Promise<void> {
    const paths = new Map<string, string>(alias);
    await esbuild({
      entryPoints: { entry }, outdir: outDir, bundle: true, splitting: true, format: "esm", platform: "browser", target: "esnext", logLevel: "error",
      external: ["node:*", "module", "fs", "path", "url", "worker_threads", "rhino3dm", "@dimforge/*", "@aura3d/navigation-recast", "recast-navigation"],
      plugins: [{
        name: "workspace",
        setup(context) {
          context.onResolve({ filter: /^@aura3d\// }, ({ path, kind, resolveDir }) => {
            const target = paths.get(path);
            return target ? context.resolve(target, { kind, resolveDir }) : undefined;
          });
        }
      }]
    });
  }
} as const;

async function run(bundler: keyof typeof BUNDLERS, app: App): Promise<{ result: Record<string, unknown>; startup: string }> {
  const dir = join(work, `${bundler}-${app}`), outDir = join(dir, "out");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "app.js"), APPS[app]);
  await BUNDLERS[bundler](join(dir, "app.js"), outDir);
  writeFileSync(join(outDir, "package.json"), '{"type":"module"}');
  const entry = readdirSync(outDir).find((file) => /^entry\.m?js$/.test(file))!;
  writeFileSync(join(outDir, "run.mjs"), `globalThis.report = (value) => process.stdout.write("@@" + JSON.stringify(value), () => process.exit(0));\nawait import("./${entry}");\n`);
  const output = execFileSync(process.execPath, ["run.mjs"], { cwd: outDir, encoding: "utf8", timeout: 60_000 });
  // Everything the browser downloads before the app asks for more.
  const seen = new Set<string>();
  const follow = (file: string): string => {
    // A bundle can quote an import in a comment.
    if (seen.has(file) || !existsSync(join(outDir, file))) return "";
    seen.add(file);
    const code = readFileSync(join(outDir, file), "utf8");
    return code + [...code.matchAll(/(?:from|^import)\s*["']\.\/([^"']+)["']/gm)].map((match) => follow(match[1]!)).join("");
  };
  return { result: JSON.parse(output.split("@@")[1]!) as Record<string, unknown>, startup: follow(entry) };
}

describe.each(["vite7", "vite8", "esbuild"] as const)("registrations in a %s bundle", (bundler) => {
  it("a glTF with a physical coating registers the lobes; one without does not load them", async () => {
    const { result, startup } = await run(bundler, "gltf");
    expect(result.start).toEqual([]);
    expect(result.plain).toEqual([]);
    expect(result.clearcoat).toEqual(expect.arrayContaining(["clearcoat", "sheen", "specular", "transmission", "volume"]));
    expect(startup).not.toContain("a3d_prd04_clearcoat");
  }, 240_000);

  it("Renderer.create provides the program cache, frame uniforms, instance buffers and, with materials on, the lobes", async () => {
    const { result } = await run(bundler, "renderer");
    expect(result.slots).toEqual([true, true, true]);
    expect(result.withoutMaterials).toEqual([]);
    expect(result.withMaterials).toEqual(expect.arrayContaining(["clearcoat", "sheen", "transmission"]));
    expect(result.transmission, "shader features and scene capture").toEqual([true, true]);
    expect(result.extensions).toContain("clearcoat");
    expect(String(result.generator)).not.toContain("PROGRAM_GENERATOR_PENDING");
  }, 240_000);

  it.each(["engine", "v5"] as const)("the %s entry's environments and geometry namespaces keep the members that need another module", async (entry) => {
    const { result } = await run(bundler, entry);
    expect(result).toEqual({ biomes: ["outdoor-day", "interior-neutral", "space", "underwater"], studio: "studio", pmrem: "function", vertices: 3 });
  }, 240_000);

  it("object documents parse into real animation clips", async () => {
    const { result } = await run(bundler, "document");
    expect(result).toEqual({ name: "slide", methods: ["function", "function", "function"] });
  }, 240_000);
});
