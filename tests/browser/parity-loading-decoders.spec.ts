import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, loading step: compressed glTF decoders.
 *
 * The fixtures are the repository's own sphere files (tests/fixtures/gltf, built by build-fixtures.mjs): two UV
 * spheres with base colour (0.8, 0.4, 0.2). They are served by route interception; nothing is downloaded.
 * Renderer: software WebGL2 (SwiftShader). This is not evidence for a real GPU or for WebGPU.
 */
const OUTPUT_DIR = "/tmp/parity-s05-loading";
const HARNESS = "/tests/browser/rendering-webgpu-harness.html";

interface RenderResult {
  readonly ready: string;
  readonly center: readonly number[];
  readonly corner: readonly number[];
  readonly subjectPixels: number;
  readonly errors: readonly string[];
  readonly png: string;
}

/** Mount one model on a 96x96 canvas with default app options, step until it draws, and read the pixels back. */
async function renderFixture(page: Page, engineUrl: string, url: string): Promise<RenderResult> {
  return await page.evaluate(async ({ engineUrl, url }) => {
    const { camera, createAuraApp, model, scene } = await import(engineUrl);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    document.body.append(canvas);
    const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL2 context was not created");
    const pixels = new Uint8Array(96 * 96 * 4);
    // The spheres are orange: red clearly above blue. The default floor and the black background are not.
    const isSubject = (offset: number) => pixels[offset]! > 60 && pixels[offset]! > 1.5 * pixels[offset + 2]!;
    const count = () => {
      gl.readPixels(0, 0, 96, 96, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let found = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) if (isSubject(offset)) found += 1;
      return found;
    };
    let app: any;
    let ready = "resolved";
    try {
      // No `assets` option: decoders are resolved the way a default app resolves them.
      app = createAuraApp(canvas, {
        scene: scene().background("#000000")
          .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 45 }))
          .add(model(model.unverifiedUrl(url), { name: "compressed-subject" })),
        autoStart: false, resize: false, pixelRatio: 1, quality: "production"
      });
      await app.ready();
    } catch (error) {
      ready = `rejected: ${error instanceof Error ? error.message : String(error)}`;
    }
    let subjectPixels = 0;
    if (app && ready === "resolved") {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        app.step(1 / 60);
        subjectPixels = count();
        if (subjectPixels > 400) break;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
    }
    const at = (x: number, y: number) => Array.from(pixels.subarray((y * 96 + x) * 4, (y * 96 + x) * 4 + 4));
    const result = {
      ready,
      center: at(48, 48),
      corner: at(2, 93),
      subjectPixels,
      errors: app ? [...app.diagnostics().errors] : [],
      png: canvas.toDataURL("image/png")
    };
    if (app) await app.disposeAsync();
    canvas.remove();
    return result;
  }, { engineUrl, url });
}

function saveScreenshot(name: string, dataUrl: string): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(`${OUTPUT_DIR}/${name}.png`, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
}

test.describe("parity loading: compressed glTF decoders", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("a Meshopt-compressed GLB renders when no decoder file is deployed", async ({ page }) => {
    test.setTimeout(180_000);
    const fixture = readFileSync("tests/fixtures/gltf/meshopt-spheres.glb");
    const path = "/fixtures/parity-loading/meshopt-spheres.glb";
    await page.route(`**${path}`, async (route) => {
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    // An app that never deployed the decoder directory: every request under it is a 404.
    const blocked: string[] = [];
    await page.route("**/aura-decoders/**", async (route) => {
      blocked.push(new URL(route.request().url()).pathname);
      await route.fulfill({ status: 404, contentType: "text/plain", body: "not deployed" });
    });
    const bundled: string[] = [];
    page.on("request", (request) => {
      const pathname = new URL(request.url()).pathname;
      if (pathname.endsWith("/meshoptimizer/meshopt_decoder.mjs")) bundled.push(pathname);
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderFixture(page, `${server.origin}/packages/engine/src/public/index.ts`, path);
    saveScreenshot("decoders-meshopt-not-deployed", result.png);

    expect(result.ready).toBe("resolved");
    expect(result.errors).toEqual([]);
    expect(blocked).toContain("/aura-decoders/meshopt/meshopt_decoder.mjs");
    expect(bundled.length).toBeGreaterThan(0);
    expect(result.subjectPixels).toBeGreaterThan(400);
    expect(result.center[0]).toBeGreaterThan(60);
    expect(result.center[0]).toBeGreaterThan(1.5 * result.center[2]!);
    expect(result.corner.slice(0, 3).every((channel) => channel < 16)).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test("a Draco-compressed GLB without a deployed decoder fails with a named error and draws nothing", async ({ page }) => {
    test.setTimeout(180_000);
    const fixture = readFileSync("tests/fixtures/gltf/draco-spheres.glb");
    const path = "/fixtures/parity-loading/draco-spheres.glb";
    await page.route(`**${path}`, async (route) => {
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    await page.route("**/aura-decoders/**", async (route) => {
      await route.fulfill({ status: 404, contentType: "text/plain", body: "not deployed" });
    });
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderFixture(page, `${server.origin}/packages/engine/src/public/index.ts`, path);
    saveScreenshot("decoders-draco-not-deployed", result.png);

    expect(result.subjectPixels).toBe(0);
    expect(`${result.ready}\n${result.errors.join("\n")}`).toContain("AssetDecoderUnavailable:draco:/aura-decoders/draco/draco_decoder.js");
  });

  test("Draco and KTX2 GLBs render when the decoder directory is deployed", async ({ page }) => {
    test.setTimeout(240_000);
    for (const name of ["draco-spheres", "ktx2-spheres"]) {
      const fixture = readFileSync(`tests/fixtures/gltf/${name}.glb`);
      await page.route(`**/fixtures/parity-loading/${name}.glb`, async (route) => {
        await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
      });
    }
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    for (const name of ["draco-spheres", "ktx2-spheres"]) {
      const result = await renderFixture(page, `${server.origin}/packages/engine/src/public/index.ts`, `/fixtures/parity-loading/${name}.glb`);
      saveScreenshot(`decoders-${name}-deployed`, result.png);
      expect(result.ready, name).toBe("resolved");
      expect(result.errors, name).toEqual([]);
      expect(result.subjectPixels, name).toBeGreaterThan(400);
    }
    expect(pageErrors).toEqual([]);
  });
});
