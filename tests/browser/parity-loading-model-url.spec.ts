import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, loading step: a model loaded straight from a URL with no pre-computed SHA-256
 * (`model.unverifiedUrl(url)`), and proof that the integrity-checked typed path is unchanged.
 *
 * The GLB is authored in memory and served by route interception; nothing is downloaded.
 * Renderer: software WebGL2 (SwiftShader). This is not evidence for a real GPU or for WebGPU.
 */
function triangleGlb(color: readonly [number, number, number, number]): Buffer {
  const positions = Buffer.alloc(36);
  [-0.8, -0.8, 0, 0.8, -0.8, 0, 0, 0.8, 0].forEach((value, index) => positions.writeFloatLE(value, index * 4));
  const json = Buffer.from(JSON.stringify({
    asset: { version: "2.0", generator: "Aura3D parity loading test" },
    extensionsUsed: ["KHR_materials_unlit"],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: color }, extensions: { KHR_materials_unlit: {} } }],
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

/** The same triangle as a `.gltf` document whose vertex buffer is a separate `.bin` file, referenced by a relative URI. */
function triangleGltfWithExternalBuffer(binUri: string): { readonly gltf: Buffer; readonly bin: Buffer } {
  const bin = Buffer.alloc(36);
  [-0.8, -0.8, 0, 0.8, -0.8, 0, 0, 0.8, 0].forEach((value, index) => bin.writeFloatLE(value, index * 4));
  const gltf = Buffer.from(JSON.stringify({
    asset: { version: "2.0", generator: "Aura3D parity loading test" },
    extensionsUsed: ["KHR_materials_unlit"],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] }, extensions: { KHR_materials_unlit: {} } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-0.8, -0.8, 0], max: [0.8, 0.8, 0] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length, target: 34962 }],
    buffers: [{ uri: binUri, byteLength: bin.length }]
  }));
  return { gltf, bin };
}

const OUTPUT_DIR = "/tmp/parity-s05-loading";
const HARNESS = "/tests/browser/rendering-webgpu-harness.html";

interface RenderResult {
  readonly ready: string;
  readonly center: readonly number[];
  readonly corner: readonly number[];
  readonly redPixels: number;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly assets: readonly { readonly id: string; readonly url: string; readonly provenance?: { readonly source: string; readonly unverifiedOptIn?: boolean; readonly hash?: string } }[];
  readonly png: string;
}

type Declaration =
  | { readonly kind: "unverified-url"; readonly url: string }
  | { readonly kind: "typed"; readonly url: string; readonly sha256: string }
  | { readonly kind: "inline"; readonly url: string }
  | { readonly kind: "blob"; readonly bytes: string };

/** Mount one model on a 96x96 canvas, step until it draws (or 90 frames pass) and read the pixels back. */
async function renderModel(page: Page, engineUrl: string, declaration: Declaration): Promise<RenderResult> {
  return await page.evaluate(async ({ engineUrl, declaration }) => {
    const errorDetails = (error: unknown, depth = 0): unknown => {
      if (!(error instanceof Error) || depth === 5) return String(error);
      const { name, message, cause } = error;
      const { code, details } = error as Error & { code?: unknown; details?: unknown };
      return { name, message, code, details, ...(cause === undefined ? {} : { cause: errorDetails(cause, depth + 1) }) };
    };
    const describeFailure = (error: unknown): string => {
      const visited = new WeakSet<object>();
      return JSON.stringify(errorDetails(error), (_key, value: unknown) => {
        if (typeof value === "bigint") return String(value);
        if (value && typeof value === "object") {
          if (visited.has(value)) return "[Circular]";
          visited.add(value);
        }
        return value;
      });
    };
    const engine = await import(engineUrl);
    const { camera, createAuraApp, defineAuraAssets, defineModelAssets, model, scene } = engine;
    const blob = declaration.kind === "blob"
      ? URL.createObjectURL(new Blob([Uint8Array.from(atob(declaration.bytes), byte => byte.charCodeAt(0))], { type: "model/gltf-binary" }))
      : undefined;
    const ref = declaration.kind === "unverified-url"
      ? model.unverifiedUrl(declaration.url)
      : declaration.kind === "blob"
        ? model.unverifiedUrl(blob!, { format: "glb", id: "r187-preview" })
        : declaration.kind === "typed"
          ? defineModelAssets({ subject: { url: declaration.url, sha256: declaration.sha256 } }, { license: "MIT" }).refs.subject
          : defineAuraAssets({ subject: { type: "model", format: "glb", url: declaration.url } }).subject;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    document.body.append(canvas);
    const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL2 context was not created");
    const read = () => {
      const pixels = new Uint8Array(96 * 96 * 4);
      gl.readPixels(0, 0, 96, 96, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const at = (pixels: Uint8Array, x: number, y: number) => Array.from(pixels.subarray((y * 96 + x) * 4, (y * 96 + x) * 4 + 4));
    const isRed = (pixels: Uint8Array, offset: number) => pixels[offset]! > 80 && pixels[offset]! > 2 * pixels[offset + 1]! && pixels[offset]! > 2 * pixels[offset + 2]!;
    let app: any;
    let ready = "resolved";
    try {
      app = createAuraApp(canvas, {
        scene: scene().background("#000000")
          .camera(camera.perspective({ position: [0, 0, 3], target: [0, 0, 0], fov: 45 }))
          .add(model(ref, { name: "url-subject" })),
        autoStart: false, resize: false, pixelRatio: 1, quality: "production"
      });
      await app.ready();
    } catch (error) {
      ready = `rejected: ${declaration.kind === "blob" ? describeFailure(error) : error instanceof Error ? error.message : String(error)}`;
    }
    let pixels = read();
    if (app && ready === "resolved") {
      for (let attempt = 0; attempt < 90; attempt += 1) {
        try { app.step(1 / 60); }
        catch (error) {
          if (declaration.kind !== "blob") throw error;
          throw new Error(describeFailure(error), { cause: error });
        }
        pixels = read();
        if (isRed(pixels, (48 * 96 + 48) * 4)) break;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
    }
    let redPixels = 0;
    for (let offset = 0; offset < pixels.length; offset += 4) if (isRed(pixels, offset)) redPixels += 1;
    const diagnostics = app ? app.diagnostics() : { errors: [], warnings: [], assets: [] };
    const result = {
      ready,
      center: at(pixels, 48, 48),
      // readPixels row 0 is the bottom row; the top-left corner is never covered by the triangle or the default floor.
      corner: at(pixels, 2, 93),
      redPixels,
      errors: [...diagnostics.errors],
      warnings: [...diagnostics.warnings],
      assets: diagnostics.assets.map((asset: any) => ({ id: asset.id, url: asset.url, provenance: asset.provenance })),
      png: canvas.toDataURL("image/png")
    };
    try { if (app) await app.disposeAsync(); }
    catch (error) {
      if (declaration.kind !== "blob") throw error;
      throw new Error(describeFailure(error), { cause: error });
    }
    if (blob) URL.revokeObjectURL(blob);
    canvas.remove();
    return result;
  }, { engineUrl, declaration });
}

function saveScreenshot(name: string, dataUrl: string): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(`${OUTPUT_DIR}/${name}.png`, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
}

test.describe("parity loading: model from a URL", () => {
  let server: ExampleDevServer;
  const fixture = triangleGlb([1, 0, 0, 1]);
  const fixtureSha256 = createHash("sha256").update(fixture).digest("hex");

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("model.unverifiedUrl renders a same-origin GLB that has no declared hash", async ({ page }) => {
    test.setTimeout(120_000);
    const path = "/fixtures/parity-loading/url-triangle.glb";
    let requests = 0;
    await page.route(`**${path}`, async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModel(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "unverified-url", url: path });
    saveScreenshot("model-url-same-origin", result.png);

    expect(result.ready).toBe("resolved");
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

  test("R187-557 draws an explicit-format blob preview and rejects invalid schemes before fetch", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    const messages: string[] = [];
    page.on("console", message => messages.push(`${message.type()}: ${message.text()}`));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });
    const engineUrl = `${server.origin}/packages/engine/src/public/index.ts`;
    const invalid = await page.evaluate(async (url) => {
      const { model } = await import(url);
      let requests = 0;
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (...args) => { requests += 1; return originalFetch(...args); };
      try {
        model.unverifiedUrl("file:///never-fetch.glb", { format: "glb" });
        return { requests, message: "" };
      } catch (error) {
        return { requests, message: String(error) };
      } finally {
        globalThis.fetch = originalFetch;
      }
    }, engineUrl);
    expect(invalid.requests).toBe(0);
    expect(invalid.message).toContain("only http(s), blob:, data: and relative URLs");
    const result = await renderModel(page, engineUrl, { kind: "blob", bytes: fixture.toString("base64") })
      .finally(() => testInfo.attach("blob-preview-console", { body: messages.join("\n"), contentType: "text/plain" }));
    await testInfo.attach("blob-preview", { body: Buffer.from(result.png.split(",")[1]!, "base64"), contentType: "image/png" });
    expect(result.ready).toBe("resolved");
    expect(result.errors).toEqual([]);
    expect(result.center[0]).toBeGreaterThan(80);
    expect(result.center[0]).toBeGreaterThan(2 * Math.max(result.center[1]!, result.center[2]!));
    expect(result.corner.slice(0, 3).every((channel) => channel < 16)).toBe(true);
    expect(result.redPixels).toBeGreaterThan(600);
    expect(result.assets).toEqual([expect.objectContaining({
      url: expect.stringMatching(/^blob:/),
      provenance: expect.objectContaining({ source: "unsafe-url", unverifiedOptIn: true })
    })]);
    expect(result.assets[0]!.provenance!.hash).toBeUndefined();
  });

  test("R187-590 samples the remaining texture after an idempotent peer release", async ({ page }) => {
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });
    const receipt = await page.evaluate(async (assetRoot) => {
      const { AssetManager } = await import(`${assetRoot}/AssetManager.ts`) as typeof import("../../packages/assets/src/AssetManager");
      const { ImageLoader } = await import(`${assetRoot}/ImageLoader.ts`) as typeof import("../../packages/assets/src/ImageLoader");
      const { TextureLoader } = await import(`${assetRoot}/TextureLoader.ts`) as typeof import("../../packages/assets/src/TextureLoader");
      const { TextureLoaderThreeCompat } = await import(`${assetRoot}/loaders/TextureLoader.ts`) as typeof import("../../packages/assets/src/loaders/TextureLoader");
      const surface = document.createElement("canvas");
      surface.width = surface.height = 1;
      const ctx = surface.getContext("2d")!;
      ctx.fillStyle = "rgb(17, 83, 151)";
      ctx.fillRect(0, 0, 1, 1);
      const url = surface.toDataURL();
      ctx.clearRect(0, 0, 1, 1);
      const manager = new AssetManager({ credentials: "omit" });
      manager.register(new ImageLoader());
      manager.register(new TextureLoader());
      const loader = new TextureLoaderThreeCompat(manager);
      let pixel: number[];
      let shared: boolean;
      try {
        const [a, b] = await Promise.all([loader.loadAsync(url), loader.loadAsync(url)]);
        shared = a.source === b.source;
        await a.release();
        await a.release();
        ctx.drawImage(b.source, 0, 0);
        pixel = [...ctx.getImageData(0, 0, 1, 1).data];
      } finally {
        await loader.dispose();
      }
      return { pixel, shared, entries: manager.cache.snapshot().totalEntries };
    }, `${server.origin}/packages/assets/src`);
    expect(receipt).toEqual({ pixel: [17, 83, 151, 255], shared: true, entries: 0 });
  });

  test("model.unverifiedUrl renders a GLB from another origin", async ({ page }) => {
    test.setTimeout(120_000);
    const url = "http://assets.parity-loading.test/models/url-triangle.glb?rev=7";
    let requests = 0;
    await page.route("http://assets.parity-loading.test/**", async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", headers: { "access-control-allow-origin": "*" }, body: fixture });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModel(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "unverified-url", url });
    saveScreenshot("model-url-cross-origin", result.png);

    expect(result.ready).toBe("resolved");
    expect(requests).toBeGreaterThan(0);
    expect(result.center[0]).toBeGreaterThan(80);
    expect(result.center[0]).toBeGreaterThan(2 * result.center[1]!);
    expect(result.redPixels).toBeGreaterThan(600);
    expect(result.errors).toEqual([]);
    expect(result.assets[0]!.provenance).toMatchObject({ source: "unsafe-url", unverifiedOptIn: true });
    expect(pageErrors).toEqual([]);
  });

  test("model.unverifiedUrl loads a .gltf and resolves its external buffer against the document URL", async ({ page }) => {
    test.setTimeout(120_000);
    const { gltf, bin } = triangleGltfWithExternalBuffer("buffers/url-triangle.bin");
    const requested: string[] = [];
    await page.route("**/fixtures/parity-loading/external/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      requested.push(pathname);
      if (pathname.endsWith("/scene.gltf")) await route.fulfill({ status: 200, contentType: "model/gltf+json", body: gltf });
      else if (pathname.endsWith("/buffers/url-triangle.bin")) await route.fulfill({ status: 200, contentType: "application/octet-stream", body: bin });
      else await route.fulfill({ status: 404, body: "not found" });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModel(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "unverified-url", url: "/fixtures/parity-loading/external/scene.gltf" });
    saveScreenshot("model-url-gltf-external-buffer", result.png);

    expect(result.ready).toBe("resolved");
    expect(requested).toContain("/fixtures/parity-loading/external/scene.gltf");
    expect(requested).toContain("/fixtures/parity-loading/external/buffers/url-triangle.bin");
    expect(result.center[0]).toBeGreaterThan(80);
    expect(result.center[0]).toBeGreaterThan(2 * result.center[1]!);
    expect(result.redPixels).toBeGreaterThan(600);
    expect(result.errors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("the typed path still verifies the SHA-256: the right digest renders, a wrong digest draws nothing", async ({ page }) => {
    test.setTimeout(180_000);
    const path = "/fixtures/parity-loading/typed-triangle.glb";
    await page.route(`**${path}`, async (route) => {
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });
    const engineUrl = `${server.origin}/packages/engine/src/public/index.ts`;

    const verified = await renderModel(page, engineUrl, { kind: "typed", url: path, sha256: fixtureSha256 });
    saveScreenshot("model-typed-right-digest", verified.png);
    expect(verified.ready).toBe("resolved");
    expect(verified.redPixels).toBeGreaterThan(600);
    expect(verified.assets[0]!.provenance).toMatchObject({ source: "typed-aura-assets-manifest", hash: `sha256-${fixtureSha256}` });
    expect(verified.assets[0]!.provenance!.unverifiedOptIn).toBeUndefined();

    const tampered = await renderModel(page, engineUrl, { kind: "typed", url: path, sha256: "0".repeat(64) });
    saveScreenshot("model-typed-wrong-digest", tampered.png);
    expect(tampered.redPixels).toBe(0);
    expect(`${tampered.ready}\n${tampered.errors.join("\n")}`).toMatch(/integrity|digest|sha-?256|hash/i);
  });

  test("a model that did not opt in is still rejected by the renderer", async ({ page }) => {
    test.setTimeout(120_000);
    const path = "/fixtures/parity-loading/inline-triangle.glb";
    let requests = 0;
    await page.route(`**${path}`, async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModel(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "inline", url: path });
    saveScreenshot("model-inline-rejected", result.png);

    expect(result.redPixels).toBe(0);
    expect(requests).toBe(0);
    expect(`${result.ready}\n${result.errors.join("\n")}\n${result.warnings.join("\n")}`).toContain("inline model definitions without manifest hashes are blocked");
  });
});
