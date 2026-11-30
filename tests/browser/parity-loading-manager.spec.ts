import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, loading step: the app loading manager (`createAuraApp({ loading })`, `app.loading`).
 *
 * The GLB is authored in memory and served by route interception; nothing is downloaded.
 * Renderer: software WebGL2 (SwiftShader). This is not evidence for a real GPU or for WebGPU.
 */
function triangleGlb(): Buffer {
  const positions = Buffer.alloc(36);
  [-0.8, -0.8, 0, 0.8, -0.8, 0, 0, 0.8, 0].forEach((value, index) => positions.writeFloatLE(value, index * 4));
  const json = Buffer.from(JSON.stringify({
    asset: { version: "2.0", generator: "Aura3D parity loading test" },
    extensionsUsed: ["KHR_materials_unlit"],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] }, extensions: { KHR_materials_unlit: {} } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-0.8, -0.8, 0], max: [0.8, 0.8, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length, target: 34962 }],
    buffers: [{ byteLength: positions.length }]
  }));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const result = Buffer.alloc(12 + 8 + jsonLength + 8 + positions.length);
  result.writeUInt32LE(0x46546c67, 0);
  result.writeUInt32LE(2, 4);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(jsonLength, 12);
  result.writeUInt32LE(0x4e4f534a, 16);
  result.fill(0x20, 20, 20 + jsonLength);
  json.copy(result, 20);
  const binaryHeader = 20 + jsonLength;
  result.writeUInt32LE(positions.length, binaryHeader);
  result.writeUInt32LE(0x004e4942, binaryHeader + 4);
  positions.copy(result, binaryHeader + 8);
  return result;
}

const OUTPUT_DIR = "/tmp/parity-s05-loading";
const HARNESS = "/tests/browser/rendering-webgpu-harness.html";

interface ManagerResult {
  readonly ready: string;
  readonly log: readonly string[];
  readonly counts: { readonly itemsLoaded: number; readonly itemsTotal: number; readonly itemsFailed: number; readonly loading: boolean };
  readonly items: readonly { readonly url: string; readonly assetId?: string; readonly status: string; readonly message?: string }[];
  readonly redPixels: number;
  readonly png: string;
}

test.describe("parity loading: app loading manager", () => {
  let server: ExampleDevServer;
  const fixture = triangleGlb();

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  async function run(page: import("@playwright/test").Page, urls: readonly string[]): Promise<ManagerResult> {
    return await page.evaluate(async ({ engineUrl, urls }) => {
      const { camera, createAuraApp, model, scene } = await import(engineUrl);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 96;
      document.body.append(canvas);
      const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
      if (!gl) throw new Error("WebGL2 context was not created");
      const log: string[] = [];
      let built = scene().background("#000000").camera(camera.perspective({ position: [0, 0, 3], target: [0, 0, 0], fov: 45 }));
      urls.forEach((url: string, index: number) => { built = built.add(model(model.unverifiedUrl(url, { id: `item-${index}` }), { name: `item-${index}` })); });
      const app = createAuraApp(canvas, {
        scene: built,
        autoStart: false, resize: false, pixelRatio: 1, quality: "production",
        loading: {
          baseUrl: "/fixtures/parity-loading/manager",
          urlModifier: (url: string) => `${url}?rev=7`,
          headers: { "X-Parity-Loading": "manager" },
          onStart: (url: string, loaded: number, total: number) => log.push(`start ${url} ${loaded}/${total}`),
          onProgress: (url: string, loaded: number, total: number) => log.push(`progress ${url} ${loaded}/${total}`),
          onLoad: () => log.push("load"),
          onError: (url: string, message: string) => log.push(`error ${url}`)
        }
      });
      let ready = "resolved";
      try { await app.ready(); } catch (error) { ready = `rejected: ${error instanceof Error ? error.message : String(error)}`; }
      const pixels = new Uint8Array(96 * 96 * 4);
      let redPixels = 0;
      for (let attempt = 0; attempt < 90 && ready === "resolved"; attempt += 1) {
        app.step(1 / 60);
        gl.readPixels(0, 0, 96, 96, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        redPixels = 0;
        for (let offset = 0; offset < pixels.length; offset += 4) {
          if (pixels[offset]! > 80 && pixels[offset]! > 2 * pixels[offset + 1]! && pixels[offset]! > 2 * pixels[offset + 2]!) redPixels += 1;
        }
        if (redPixels > 600) break;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const loading = app.loading;
      const result = {
        ready,
        log,
        counts: { itemsLoaded: loading.itemsLoaded, itemsTotal: loading.itemsTotal, itemsFailed: loading.itemsFailed, loading: loading.loading },
        items: loading.items(),
        redPixels,
        png: canvas.toDataURL("image/png")
      };
      await app.disposeAsync();
      canvas.remove();
      return result;
    }, { engineUrl: `${server.origin}/packages/engine/src/public/index.ts`, urls });
  }

  test("counts two models, rewrites their URLs before fetch and sends the configured header", async ({ page }) => {
    test.setTimeout(120_000);
    const requests: { readonly path: string; readonly query: string; readonly header: string | undefined }[] = [];
    await page.route("**/fixtures/parity-loading/manager/**", async (route) => {
      const url = new URL(route.request().url());
      requests.push({ path: url.pathname, query: url.search, header: route.request().headers()["x-parity-loading"] });
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await run(page, ["first.glb", "props/second.glb"]);
    mkdirSync(OUTPUT_DIR, { recursive: true });
    writeFileSync(`${OUTPUT_DIR}/loading-manager-two-models.png`, Buffer.from(result.png.replace(/^data:image\/png;base64,/, ""), "base64"));

    expect(result.ready).toBe("resolved");
    expect(result.counts).toEqual({ itemsLoaded: 2, itemsTotal: 2, itemsFailed: 0, loading: false });
    expect(result.items.map((item) => [item.assetId, item.status]).sort()).toEqual([["item-0", "loaded"], ["item-1", "loaded"]]);
    // Reported URLs carry the base path, and no query string.
    expect(result.items.map((item) => item.url).sort()).toEqual([
      "/fixtures/parity-loading/manager/first.glb", "/fixtures/parity-loading/manager/props/second.glb"
    ]);
    expect(result.log.filter((entry) => entry.startsWith("start "))).toHaveLength(2);
    expect(result.log.filter((entry) => entry.startsWith("progress "))).toHaveLength(2);
    expect(result.log.filter((entry) => entry.startsWith("error "))).toHaveLength(0);
    expect(result.log.filter((entry) => entry === "load")).toHaveLength(1);
    expect(result.log.at(-1)).toBe("load");
    expect(result.log.filter((entry) => entry.startsWith("progress ")).at(-1)).toMatch(/ 2\/2$/);
    // Every fetch of a model went to the rewritten URL with the header.
    expect(requests.length).toBeGreaterThanOrEqual(2);
    expect(new Set(requests.map((request) => request.path))).toEqual(new Set([
      "/fixtures/parity-loading/manager/first.glb", "/fixtures/parity-loading/manager/props/second.glb"
    ]));
    expect(requests.every((request) => request.query === "?rev=7")).toBe(true);
    expect(requests.every((request) => request.header === "manager")).toBe(true);
    expect(result.redPixels).toBeGreaterThan(600);
    expect(pageErrors).toEqual([]);
  });

  test("reports a failed item through onError and still fires onLoad", async ({ page }) => {
    test.setTimeout(120_000);
    await page.route("**/fixtures/parity-loading/manager/**", async (route) => {
      if (new URL(route.request().url()).pathname.endsWith("/missing.glb")) await route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
      else await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await run(page, ["first.glb", "missing.glb"]);

    expect(result.counts.itemsTotal).toBe(2);
    expect(result.counts.itemsFailed).toBe(1);
    expect(result.counts.loading).toBe(false);
    const failed = result.items.find((item) => item.assetId === "item-1")!;
    expect(failed.status).toBe("error");
    expect(failed.url).toBe("/fixtures/parity-loading/manager/missing.glb");
    expect(failed.message).toBeTruthy();
    expect(result.log).toContain("error /fixtures/parity-loading/manager/missing.glb");
    expect(result.log.at(-1)).toBe("load");
  });
});
