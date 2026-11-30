import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { renderModelOnWebGpu, saveWebGpuScreenshot, WEBGPU_HARNESS, WEBGPU_LAUNCH_ARGS } from "./parity-loading-webgpu-support";

/**
 * three.js r187 parity, loading step: the model-from-a-URL checks of `parity-loading-model-url.spec.ts`, repeated on
 * the WebGPU backend with fallback refused.
 *
 * The GLB is authored in memory and served by route interception; nothing is downloaded.
 * Renderer: software WebGPU (SwiftShader). This is not evidence for a real GPU.
 */
test.use({ launchOptions: { args: [...WEBGPU_LAUNCH_ARGS] } });

const TRIANGLE = [-0.8, -0.8, 0, 0.8, -0.8, 0, 0, 0.8, 0];

/** One unlit red triangle; `binUri` moves the vertex buffer into a separate file referenced by a relative URI. */
function triangleDocument(buffer: { readonly uri?: string }): { readonly json: Buffer; readonly bin: Buffer } {
  const bin = Buffer.alloc(36);
  TRIANGLE.forEach((value, index) => bin.writeFloatLE(value, index * 4));
  const json = Buffer.from(JSON.stringify({
    asset: { version: "2.0", generator: "Aura3D parity loading test" },
    extensionsUsed: ["KHR_materials_unlit"],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] }, extensions: { KHR_materials_unlit: {} } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-0.8, -0.8, 0], max: [0.8, 0.8, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length, target: 34962 }],
    buffers: [{ ...(buffer.uri ? { uri: buffer.uri } : {}), byteLength: bin.length }]
  }));
  return { json, bin };
}

function triangleGlb(): Buffer {
  const { json, bin } = triangleDocument({});
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const result = Buffer.alloc(12 + 8 + jsonLength + 8 + bin.length);
  result.writeUInt32LE(0x46546c67, 0);
  result.writeUInt32LE(2, 4);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(jsonLength, 12);
  result.writeUInt32LE(0x4e4f534a, 16);
  result.fill(0x20, 20, 20 + jsonLength);
  json.copy(result, 20);
  const binaryHeader = 20 + jsonLength;
  result.writeUInt32LE(bin.length, binaryHeader);
  result.writeUInt32LE(0x004e4942, binaryHeader + 4);
  bin.copy(result, binaryHeader + 8);
  return result;
}

const RED_TRIANGLE = { cameraDistance: 3, waitFor: "red-center" } as const;

test.describe("parity loading: model from a URL (webgpu)", () => {
  let server: ExampleDevServer;
  const fixture = triangleGlb();
  const fixtureSha256 = createHash("sha256").update(fixture).digest("hex");

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("model.unverifiedUrl renders a same-origin GLB that has no declared hash on WebGPU", async ({ page }) => {
    test.setTimeout(120_000);
    const path = "/fixtures/parity-loading/url-triangle.glb";
    let requests = 0;
    await page.route(`**${path}`, async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${WEBGPU_HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModelOnWebGpu(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "unverified-url", url: path }, RED_TRIANGLE);
    saveWebGpuScreenshot("webgpu-model-url-same-origin", result.png);

    expect(result.ready).toBe("resolved");
    expect(result.backend).toBe("webgpu");
    expect(requests).toBeGreaterThan(0);
    expect(result.center[0]).toBeGreaterThan(80);
    expect(result.center[0]).toBeGreaterThan(2 * result.center[1]!);
    expect(result.center[0]).toBeGreaterThan(2 * result.center[2]!);
    expect(result.corner.slice(0, 3).every((channel) => channel < 16)).toBe(true);
    // The triangle covers roughly a fifth of the 9216-pixel canvas at this camera distance.
    expect(result.redPixels).toBeGreaterThan(600);
    expect(result.errors).toEqual([]);
    expect(result.assets).toEqual([expect.objectContaining({ url: path, provenance: expect.objectContaining({ source: "unsafe-url", unverifiedOptIn: true }) })]);
    expect(result.assets[0]!.provenance!.hash).toBeUndefined();
    expect(result.warnings.join("\n")).toContain("loads through model.unverifiedUrl with no SHA-256 check");
    expect(pageErrors).toEqual([]);
  });

  test("model.unverifiedUrl renders a GLB from another origin on WebGPU", async ({ page }) => {
    test.setTimeout(120_000);
    const url = "http://assets.parity-loading.test/models/url-triangle.glb?rev=7";
    let requests = 0;
    await page.route("http://assets.parity-loading.test/**", async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", headers: { "access-control-allow-origin": "*" }, body: fixture });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${WEBGPU_HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModelOnWebGpu(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "unverified-url", url }, RED_TRIANGLE);
    saveWebGpuScreenshot("webgpu-model-url-cross-origin", result.png);

    expect(result.ready).toBe("resolved");
    expect(result.backend).toBe("webgpu");
    expect(requests).toBeGreaterThan(0);
    expect(result.center[0]).toBeGreaterThan(80);
    expect(result.center[0]).toBeGreaterThan(2 * result.center[1]!);
    expect(result.redPixels).toBeGreaterThan(600);
    expect(result.errors).toEqual([]);
    expect(result.assets[0]!.provenance).toMatchObject({ source: "unsafe-url", unverifiedOptIn: true });
    expect(pageErrors).toEqual([]);
  });

  test("model.unverifiedUrl loads a .gltf and its external buffer on WebGPU", async ({ page }) => {
    test.setTimeout(120_000);
    const { json, bin } = triangleDocument({ uri: "buffers/url-triangle.bin" });
    const requested: string[] = [];
    await page.route("**/fixtures/parity-loading/external/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      requested.push(pathname);
      if (pathname.endsWith("/scene.gltf")) await route.fulfill({ status: 200, contentType: "model/gltf+json", body: json });
      else if (pathname.endsWith("/buffers/url-triangle.bin")) await route.fulfill({ status: 200, contentType: "application/octet-stream", body: bin });
      else await route.fulfill({ status: 404, body: "not found" });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${WEBGPU_HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModelOnWebGpu(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "unverified-url", url: "/fixtures/parity-loading/external/scene.gltf" }, RED_TRIANGLE);
    saveWebGpuScreenshot("webgpu-model-url-gltf-external-buffer", result.png);

    expect(result.ready).toBe("resolved");
    expect(result.backend).toBe("webgpu");
    expect(requested).toContain("/fixtures/parity-loading/external/scene.gltf");
    expect(requested).toContain("/fixtures/parity-loading/external/buffers/url-triangle.bin");
    expect(result.center[0]).toBeGreaterThan(80);
    expect(result.center[0]).toBeGreaterThan(2 * result.center[1]!);
    expect(result.redPixels).toBeGreaterThan(600);
    expect(result.errors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("the typed path still verifies the SHA-256 on WebGPU: the right digest renders, a wrong digest draws nothing", async ({ page }) => {
    test.setTimeout(180_000);
    const path = "/fixtures/parity-loading/typed-triangle.glb";
    await page.route(`**${path}`, async (route) => {
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    await page.goto(`${server.origin}${WEBGPU_HARNESS}`, { waitUntil: "domcontentloaded" });
    const engineUrl = `${server.origin}/packages/engine/src/public/index.ts`;

    const verified = await renderModelOnWebGpu(page, engineUrl, { kind: "typed", url: path, sha256: fixtureSha256 }, RED_TRIANGLE);
    saveWebGpuScreenshot("webgpu-model-typed-right-digest", verified.png);
    expect(verified.ready).toBe("resolved");
    expect(verified.backend).toBe("webgpu");
    expect(verified.redPixels).toBeGreaterThan(600);
    expect(verified.assets[0]!.provenance).toMatchObject({ source: "typed-aura-assets-manifest", hash: `sha256-${fixtureSha256}` });
    expect(verified.assets[0]!.provenance!.unverifiedOptIn).toBeUndefined();

    const tampered = await renderModelOnWebGpu(page, engineUrl, { kind: "typed", url: path, sha256: "0".repeat(64) }, RED_TRIANGLE);
    saveWebGpuScreenshot("webgpu-model-typed-wrong-digest", tampered.png);
    expect(tampered.redPixels).toBe(0);
    expect(`${tampered.ready}\n${tampered.errors.join("\n")}`).toMatch(/integrity|digest|sha-?256|hash/i);
  });

  test("a model that did not opt in is still rejected on WebGPU", async ({ page }) => {
    test.setTimeout(120_000);
    const path = "/fixtures/parity-loading/inline-triangle.glb";
    let requests = 0;
    await page.route(`**${path}`, async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    await page.goto(`${server.origin}${WEBGPU_HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModelOnWebGpu(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "inline", url: path }, RED_TRIANGLE);
    saveWebGpuScreenshot("webgpu-model-inline-rejected", result.png);

    expect(result.redPixels).toBe(0);
    expect(requests).toBe(0);
    expect(`${result.ready}\n${result.errors.join("\n")}\n${result.warnings.join("\n")}`).toContain("inline model definitions without manifest hashes are blocked");
  });
});
