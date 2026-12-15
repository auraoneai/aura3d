import { expect, test } from "@playwright/test";
import { realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import sharp from "sharp";
import { type Plugin, type ViteDevServer } from "vite";
import { createServer } from "./native-vite-server";
import { installedAuraPackageAliases } from "./installed-package-resolve";

const moduleName = "virtual:aura3d-native-gpu-render-compute";
const moduleId = `\0${moduleName}`;
const fixture = String.raw`
import { createAuraApp, scene, camera, lights, material, primitives, tsl } from "@aura3d/engine";
import { Texture, VertexFormat } from "@aura3d/rendering";
window.__nativeGpuEngine = { createAuraApp, scene, camera, lights, material, primitives, tsl, Texture, VertexFormat };
`;

function fixturePlugin(): Plugin {
  return {
    name: "native-gpu-render-compute-fixture",
    resolveId(id) { return id === moduleName ? moduleId : undefined; },
    load(id) { return id === moduleId ? fixture : undefined; },
    configureServer(server) {
      server.middlewares.use("/wp03-native-gpu.html", (_request, response) => {
        response.setHeader("Content-Type", "text/html");
        response.end('<!doctype html><html><body><script type="module" src="/@id/__x00__virtual:aura3d-native-gpu-render-compute"></script></body></html>');
      });
    }
  };
}

/** Phase B: exercise the public root app on an actual native WebGPU device. */
test.describe("root WebGPU render and compute", () => {
  let server: ViteDevServer;
  let origin: string;
  test.beforeAll(async () => {
    const candidate = process.env.A3D_INSTALLED_PACKAGE_ROOT;
    if (!candidate) throw new Error("A3D_INSTALLED_PACKAGE_ROOT must identify the validated packed candidate consumer");
    const aliases = installedAuraPackageAliases();
    const engine = aliases.find(alias => alias.find === "@aura3d/engine");
    const candidateRoot = realpathSync(resolve(candidate));
    if (!engine || !realpathSync(engine.replacement).startsWith(`${candidateRoot}${sep}`)) {
      throw new Error("Expected @aura3d/engine from the packed candidate consumer");
    }
    server = await createServer({ root: process.cwd(), logLevel: "error", resolve: { alias: [...aliases] },
      server: { fs: { allow: [process.cwd(), resolve(candidate)] } }, plugins: [fixturePlugin()] });
    await server.listen(0);
    origin = server.resolvedUrls?.local[0] ?? "";
    if (!origin) throw new Error("Candidate test server has no local origin");
  });
  test.afterAll(async () => { await server.close(); });

  test("uses the selected device for dispatch and changes rendered pixels", async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const pageErrors: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(`${origin}/wp03-native-gpu.html`);
    await page.waitForFunction(() => Boolean((window as unknown as { __nativeGpuEngine?: unknown }).__nativeGpuEngine));
    const result = await page.evaluate(async () => {
      const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      if (!gpu || !await gpu.requestAdapter()) return { unsupported: "No WebGPU adapter", error: "" };
      try {
        const { createAuraApp, scene, camera, lights, material, primitives, tsl, Texture, VertexFormat } = (window as unknown as { __nativeGpuEngine: typeof import("../../packages/engine/src/public/index") & typeof import("../../packages/rendering/src/index") }).__nativeGpuEngine;
        const canvas = document.createElement("canvas");
        canvas.id = "native-gpu-scene";
        canvas.width = 256; canvas.height = 256;
        canvas.style.width = "256px"; canvas.style.height = "256px";
        document.body.append(canvas);
        const authored = scene().background("#101018")
          .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 45 }))
          .add(primitives.box({ name: "gpu-box", size: 1, material: material.pbr({ color: "#e84b22", roughness: 0.7 }) }).runtime({ id: "gpu-box" }))
          .add(lights.directional({ position: [2, 4, 3], intensity: 2 }));
        const app = createAuraApp(canvas, { scene: authored, autoStart: false, resize: false, pixelRatio: 1, strict: true, renderer: { backend: "webgpu", allowFallback: false } });
        await app.ready();
        await app.stepAsync(0);
        const renderer = (app as unknown as Record<symbol, any>)[Symbol.for("a3d.prd01.renderer")];
        const pipeline = app.compute.pipeline({
          wgsl: "@group(0) @binding(0) var<storage, read_write> values: array<u32>; @compute @workgroup_size(1) fn main() { values[0] = 37u; }",
          bindings: [{ binding: 0, type: "storage" }], workgroupSize: [1]
        });
        const buffer = app.compute.buffer({ size: 4 });
        const sharedDevice = buffer.owner.device === renderer?.device?.nativeGpuDevice;
        const dispatch = app.compute.dispatch({ pipeline, bindings: { 0: buffer }, workgroups: [1] });
        await app.compute.idle();
        const value = new Uint32Array(await buffer.read())[0];
        const args = app.compute.buffer({ size: 16, indirect: true });
        const writeArgs = app.compute.pipeline({
          wgsl: "@group(0) @binding(0) var<storage, read_write> args: array<u32>; @compute @workgroup_size(1) fn main() { args[1] = 2u; args[2] = 1u; args[3] = 1u; }",
          bindings: [{ binding: 0, type: "storage" }]
        });
        const indirectOutput = app.compute.buffer({ size: 12 });
        const indirectPipeline = app.compute.pipeline({
          wgsl: "@group(0) @binding(0) var<storage, read_write> values: array<u32>; @compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id: vec3<u32>) { values[id.x] = 37u + id.x; }",
          bindings: [{ binding: 0, type: "storage" }]
        });
        app.compute.dispatch({ pipeline: writeArgs, bindings: { 0: args }, workgroups: [1] });
        app.compute.dispatchIndirect!({ pipeline: indirectPipeline, bindings: { 0: indirectOutput }, indirect: { buffer: args, offset: 4 } });
        const indirectValues = [...new Uint32Array(await indirectOutput.read())];
        // Four groups of 16 lanes, with deliberately uneven bin occupancy.
        const data = Uint32Array.from({ length: 64 }, (_, i) => (i * i + (i >> 3)) % 7 % 4);
        const input = app.compute.buffer({ data });
        const bins = app.compute.buffer({ size: 16 });
        const sums = app.compute.buffer({ size: 16 });
        const histogram = tsl.compute({
          workgroupSize: [16, 1, 1],
          resources: [tsl.storage("data", "u32", "read"), tsl.storage("bins", "u32"), tsl.storage("sums", "u32"),
            tsl.workgroupArray("counts", "u32", 4), tsl.workgroupArray("total", "u32", 1)],
          nodes: [
            { op: "input", id: "gid", name: "globalInvocationId", type: "uvec3" },
            { op: "input", id: "lid", name: "localInvocationId", type: "uvec3" },
            { op: "input", id: "wid", name: "workgroupId", type: "uvec3" },
            { op: "swizzle", id: "index", components: "x", type: "u32", inputs: ["gid"] },
            { op: "swizzle", id: "lane", components: "x", type: "u32", inputs: ["lid"] },
            { op: "swizzle", id: "group", components: "x", type: "u32", inputs: ["wid"] },
            { op: "constant", id: "zero", type: "u32", value: 0 },
            { op: "constant", id: "one", type: "u32", value: 1 },
            { op: "constant", id: "four", type: "u32", value: 4 },
            { op: "less", id: "writer", type: "bool", inputs: ["lane", "four"] },
            { op: "equal", id: "leader", type: "bool", inputs: ["lane", "zero"] },
            tsl.storageLoad("bin", "u32", "data", "index"), tsl.atomicResult("count"), tsl.atomicResult("sum")
          ],
          statements: [
            tsl.atomicAdd("counts", "bin", "one"), tsl.atomicAdd("total", "zero", "bin"), tsl.workgroupBarrier(),
            { op: "if", condition: "writer", then: [tsl.atomicLoad("counts", "lane", "count"), tsl.atomicAdd("bins", "lane", "count")] },
            { op: "if", condition: "leader", then: [tsl.atomicLoad("total", "zero", "sum"), tsl.storageStore("sums", "group", "sum")] }
          ]
        });
        const reduction = app.compute.pipeline({ graph: JSON.parse(JSON.stringify(histogram)) });
        await reduction.bindGraph({ data: input, bins, sums }).dispatch([4]).completion;
        const observedBins = [...new Uint32Array(await bins.read())];
        const observedSums = [...new Uint32Array(await sums.read())];
        const expectedBins = [0, 1, 2, 3].map(id => data.filter(value => value === id).length);
        const expectedSums = [0, 1, 2, 3].map(id => data.slice(id * 16, id * 16 + 16).reduce((a, b) => a + b, 0));
        // Compute writes layer one and enables an initially zero-instance draw.
        // Only the resulting attachment is read back. No host copy feeds the draw.
        const device = renderer.device as import("../../packages/rendering/src/WebGPUDevice").WebGPUDevice;
        const volume = new Texture({ dimension: "3d", width: 2, height: 2, depth: 2, format: "rgba8", usage: ["storage"] });
        const layers = new Texture({ dimension: "2d-array", width: 2, height: 2, layers: 2, format: "rgba8", usage: ["storage"] });
        const drawArgs = app.compute.buffer({ indirect: true, data: new Uint32Array([3, 0, 0, 0]) });
        const producer = app.compute.pipeline({ graph: tsl.compute({
          workgroupSize: [1, 1, 1],
          resources: [tsl.storageTexture("volume", "rgba8unorm", "3d"), tsl.storageTexture("layers", "rgba8unorm", "2d-array"), tsl.storage("drawArgs", "u32")],
          nodes: [
            { op: "constant", id: "xyz", type: "vec3", value: [0, 0, 1] },
            { op: "constant", id: "red", type: "vec4", value: [1, 0, 0, 1] },
            { op: "constant", id: "green", type: "vec4", value: [0, 1, 0, 1] },
            { op: "constant", id: "one", type: "u32", value: 1 }
          ],
          statements: [tsl.textureStore("volume", "xyz", "red"), tsl.textureStore("layers", "xyz", "green"), tsl.storageStore("drawArgs", "one", "one")]
        }) });
        const shader = device.createShaderProgram({
          label: "layered-indirect", marker: "layered-indirect", vertex: "layout(location=0) in vec3 a_position; void main(){gl_Position=vec4(a_position,1.0);}",
          fragment: "out vec4 color; void main(){color=vec4(0.0);}", portableBindings: [],
          webgpu: {
            vertex: "/* @aura3d-bindings */\n@vertex fn vs_main(@location(0) p: vec3<f32>) -> @builtin(position) vec4<f32> { return vec4<f32>(p, 1.0); }",
            fragment: `/* @aura3d-bindings */
              @group(1) @binding(0) var volume: texture_storage_3d<rgba8unorm, read>;
              @group(1) @binding(1) var layers: texture_storage_2d_array<rgba8unorm, read>;
              @fragment fn fs_main() -> @location(0) vec4<f32> {
                return vec4<f32>(textureLoad(volume, vec3<i32>(0, 0, 1)).r, textureLoad(layers, vec2<i32>(0), 1).g, 0.0, 1.0);
              }`,
            storageBindings: [
              { group: 1, binding: 0, kind: "storage-texture", access: "read", visibility: "fragment", format: "rgba8unorm", viewDimension: "3d" },
              { group: 1, binding: 1, kind: "storage-texture", access: "read", visibility: "fragment", format: "rgba8unorm", viewDimension: "2d-array" }
            ]
          }
        });
        const vertices = device.createBuffer("vertex", 36, new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]));
        const target = device.createRenderTarget({ width: 4, height: 4, depth: false });
        producer.bindGraph({ volume, layers, drawArgs }).dispatch([1]);
        device.beginFrame(4, 4);
        let layeredPixel: number[];
        try {
          device.setRenderTarget(target);
          device.clear([0, 0, 0, 1]);
          device.draw({ topology: "triangles", shader, vertexFormat: VertexFormat.P3, vertexBuffer: vertices, vertexCount: 3,
            indirect: { buffer: drawArgs.asRenderBuffer() }, nativeStorageBindings: [
              { name: "volume", group: 1, binding: 0, kind: "storage-texture", texture: volume },
              { name: "layers", group: 1, binding: 1, kind: "storage-texture", texture: layers }
            ] });
          layeredPixel = [...await device.readPixelsAsync(2, 2, 1, 1)];
        } finally {
          device.setRenderTarget(null);
          device.endFrame();
          target.dispose(); vertices.dispose(); shader.dispose(); drawArgs.dispose(); volume.dispose(); layers.dispose(); producer.dispose();
        }
        input.dispose(); bins.dispose(); sums.dispose(); reduction.dispose();
        const diagnostics = app.diagnostics();
        (window as unknown as { __nativeGpuApp: unknown }).__nativeGpuApp = app;
        return {
          unsupported: "", error: "", backend: app.backend, sharedDevice, value, indirectValues,
          observedBins, observedSums, expectedBins, expectedSums, layeredPixel,
          invocations: dispatch.invocations,
          adapter: renderer?.device?.info?.renderer,
          backendSelection: diagnostics.renderer?.backendSelection,
          deviceDiagnostics: renderer?.getDiagnostics()
        };
      } catch (error) {
        return { unsupported: "", error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
      }
    });
    test.skip(Boolean(result.unsupported), result.unsupported);
    expect(result.error).toBe("");
    expect(result.backend).toBe("webgpu");
    expect(result.adapter).toBeTruthy();
    expect(result.sharedDevice).toBe(true);
    expect(result.value).toBe(37);
    expect(result.indirectValues).toEqual([37, 38, 0]);
    expect(result.observedBins).toEqual(result.expectedBins);
    expect(result.observedSums).toEqual(result.expectedSums);
    expect(result.layeredPixel).toEqual([255, 255, 0, 255]);
    expect(result.invocations).toBe(1);
    expect(result.backendSelection).toMatchObject({ requested: "webgpu", active: "webgpu", deviceLost: false });
    expect(result.deviceDiagnostics?.nativeSubmissions).toBeGreaterThan(0);
    const before = await page.locator("#native-gpu-scene").screenshot();
    await page.evaluate(async () => {
      const app = (window as unknown as { __nativeGpuApp: any }).__nativeGpuApp;
      app.nodes.require("gpu-box").setPosition(1, 0, 0);
      await app.stepAsync(0);
    });
    const after = await page.locator("#native-gpu-scene").screenshot();
    const first = await sharp(before).ensureAlpha().raw().toBuffer();
    const second = await sharp(after).ensureAlpha().raw().toBuffer();
    let changed = 0;
    for (let i = 0; i < first.length; i += 4) {
      if (Math.abs(first[i]! - second[i]!) + Math.abs(first[i + 1]! - second[i + 1]!) + Math.abs(first[i + 2]! - second[i + 2]!) > 15) changed++;
    }
    expect(changed).toBeGreaterThan(100);
    expect(pageErrors).toEqual([]);
    await testInfo.attach("webgpu-render-compute", { body: JSON.stringify({ ...result, changedPixels: changed }, null, 2), contentType: "application/json" });
    await testInfo.attach("webgpu-before", { body: before, contentType: "image/png" });
    await testInfo.attach("webgpu-after", { body: after, contentType: "image/png" });
    await page.evaluate(() => (window as unknown as { __nativeGpuApp: { dispose(): void } }).__nativeGpuApp.dispose());
  });
});
