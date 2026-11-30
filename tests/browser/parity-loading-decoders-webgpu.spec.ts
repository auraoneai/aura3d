import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { renderModelOnWebGpu, saveWebGpuScreenshot, WEBGPU_HARNESS, WEBGPU_LAUNCH_ARGS } from "./parity-loading-webgpu-support";

/**
 * three.js r187 parity, loading step: the compressed glTF decoder checks of `parity-loading-decoders.spec.ts`, repeated
 * on the WebGPU backend with fallback refused.
 *
 * The fixtures are the repository's own sphere files (tests/fixtures/gltf): two UV spheres with base colour
 * (0.8, 0.4, 0.2). They are served by route interception; nothing is downloaded.
 * Renderer: software WebGPU (SwiftShader). This is not evidence for a real GPU.
 */
test.use({ launchOptions: { args: [...WEBGPU_LAUNCH_ARGS] } });

test.describe("parity loading: compressed glTF decoders (webgpu)", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("a Meshopt-compressed GLB renders on WebGPU when no decoder file is deployed", async ({ page }) => {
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
    await page.goto(`${server.origin}${WEBGPU_HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModelOnWebGpu(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "unverified-url", url: path }, { cameraDistance: 4, waitFor: "orange-area" });
    saveWebGpuScreenshot("webgpu-decoders-meshopt-not-deployed", result.png);

    expect(result.ready).toBe("resolved");
    expect(result.backend).toBe("webgpu");
    expect(result.errors).toEqual([]);
    expect(blocked).toContain("/aura-decoders/meshopt/meshopt_decoder.mjs");
    expect(bundled.length).toBeGreaterThan(0);
    expect(result.orangePixels).toBeGreaterThan(400);
    expect(result.center[0]).toBeGreaterThan(60);
    expect(result.center[0]).toBeGreaterThan(1.5 * result.center[2]!);
    expect(result.corner.slice(0, 3).every((channel) => channel < 16)).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test("a Draco-compressed GLB without a deployed decoder fails on WebGPU with a named error and draws nothing", async ({ page }) => {
    test.setTimeout(180_000);
    const fixture = readFileSync("tests/fixtures/gltf/draco-spheres.glb");
    const path = "/fixtures/parity-loading/draco-spheres.glb";
    await page.route(`**${path}`, async (route) => {
      await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
    });
    await page.route("**/aura-decoders/**", async (route) => {
      await route.fulfill({ status: 404, contentType: "text/plain", body: "not deployed" });
    });
    await page.goto(`${server.origin}${WEBGPU_HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await renderModelOnWebGpu(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "unverified-url", url: path }, { cameraDistance: 4, waitFor: "orange-area" });
    saveWebGpuScreenshot("webgpu-decoders-draco-not-deployed", result.png);

    expect(result.orangePixels).toBe(0);
    expect(`${result.ready}\n${result.errors.join("\n")}`).toContain("AssetDecoderUnavailable:draco:/aura-decoders/draco/draco_decoder.js");
  });

  test("Draco and KTX2 GLBs render on WebGPU when the decoder directory is deployed", async ({ page }) => {
    test.setTimeout(240_000);
    for (const name of ["draco-spheres", "ktx2-spheres"]) {
      const fixture = readFileSync(`tests/fixtures/gltf/${name}.glb`);
      await page.route(`**/fixtures/parity-loading/${name}.glb`, async (route) => {
        await route.fulfill({ status: 200, contentType: "model/gltf-binary", body: fixture });
      });
    }
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${WEBGPU_HARNESS}`, { waitUntil: "domcontentloaded" });

    for (const name of ["draco-spheres", "ktx2-spheres"]) {
      const result = await renderModelOnWebGpu(page, `${server.origin}/packages/engine/src/public/index.ts`, { kind: "unverified-url", url: `/fixtures/parity-loading/${name}.glb` }, { cameraDistance: 4, waitFor: "orange-area" });
      saveWebGpuScreenshot(`webgpu-decoders-${name}-deployed`, result.png);
      expect(result.ready, name).toBe("resolved");
      expect(result.backend, name).toBe("webgpu");
      expect(result.errors, name).toEqual([]);
      expect(result.orangePixels, name).toBeGreaterThan(400);
    }
    expect(pageErrors).toEqual([]);
  });
});
