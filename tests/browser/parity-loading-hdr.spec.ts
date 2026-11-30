import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, loading step: an HDR image from a URL, as a texture (`texture.load`) and as the scene
 * environment (`environments.hdri({ url })`).
 *
 * The Radiance file is authored in memory and served by route interception; nothing is downloaded.
 * Renderer: software WebGL2 (SwiftShader). This is not evidence for a real GPU or for WebGPU.
 */
function rgbe(r: number, g: number, b: number): [number, number, number, number] {
  const peak = Math.max(r, g, b);
  if (peak <= 0) return [0, 0, 0, 0];
  const exponent = Math.ceil(Math.log2(peak) + 1e-12);
  const scale = 256 / 2 ** exponent;
  return [Math.min(255, Math.floor(r * scale)), Math.min(255, Math.floor(g * scale)), Math.min(255, Math.floor(b * scale)), exponent + 128];
}

/** A flat Radiance equirectangular image of one colour, 16x8. */
function uniformRadiance(color: readonly [number, number, number]): Buffer {
  const width = 16;
  const height = 8;
  const header = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`, "ascii");
  const pixels = Buffer.alloc(width * height * 4);
  const encoded = rgbe(color[0], color[1], color[2]);
  for (let index = 0; index < width * height; index += 1) pixels.set(encoded, index * 4);
  return Buffer.concat([header, pixels]);
}

const OUTPUT_DIR = "/tmp/parity-s05-loading";
const HARNESS = "/tests/browser/rendering-webgpu-harness.html";

interface SphereResult {
  readonly ready: string;
  readonly center: readonly number[];
  readonly hdriStatus: string;
  readonly iblPixelBacked: boolean;
  readonly errors: readonly string[];
  readonly png: string;
}

/** A white rough sphere lit only by the environment: its colour is the environment's colour. */
async function renderSphere(page: Page, engineUrl: string, hdriUrl: string | null): Promise<SphereResult> {
  return await page.evaluate(async ({ engineUrl, hdriUrl }) => {
    const { camera, createAuraApp, environments, material, primitives, scene } = await import(engineUrl);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    document.body.append(canvas);
    const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL2 context was not created");
    let built = scene().background("#000000")
      .camera(camera.perspective({ position: [0, 0, 3], target: [0, 0, 0], fov: 45 }))
      .add(primitives.sphere({ name: "probe", size: [1.6, 1.6, 1.6], material: material.pbr({ color: "#ffffff", roughness: 1, metalness: 0 }) }));
    if (hdriUrl) built = built.add(environments.hdri({ url: hdriUrl, intensity: 1, background: false }));
    const app = createAuraApp(canvas, { scene: built, autoStart: false, resize: false, pixelRatio: 1, quality: "production", plainLook: false });
    let ready = "resolved";
    try { await app.ready(); } catch (error) { ready = `rejected: ${error instanceof Error ? error.message : String(error)}`; }
    const pixel = new Uint8Array(4);
    let environment = app.diagnostics().renderer.environment;
    for (let attempt = 0; attempt < 240 && ready === "resolved"; attempt += 1) {
      app.step(1 / 60);
      environment = app.diagnostics().renderer.environment;
      if (!hdriUrl ? attempt > 20 : environment.hdriStatus === "ready" && attempt > 20) break;
      if (environment.hdriStatus === "fallback") break;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    app.step(1 / 60);
    gl.readPixels(48, 48, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const result = {
      ready,
      center: Array.from(pixel),
      hdriStatus: String(environment.hdriStatus),
      iblPixelBacked: Boolean(environment.iblPixelBacked),
      errors: [...app.diagnostics().errors],
      png: canvas.toDataURL("image/png")
    };
    await app.disposeAsync();
    canvas.remove();
    return result;
  }, { engineUrl, hdriUrl });
}

function saveScreenshot(name: string, dataUrl: string): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(`${OUTPUT_DIR}/${name}.png`, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
}

test.describe("parity loading: HDR from a URL", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("texture.load decodes a .hdr URL into a float texture that keeps values above 1", async ({ page }) => {
    test.setTimeout(120_000);
    let requests = 0;
    await page.route("**/fixtures/parity-loading/hdr/bright.hdr", async (route) => {
      requests += 1;
      await route.fulfill({ status: 200, contentType: "image/vnd.radiance", body: uniformRadiance([4, 2, 1]) });
    });
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });

    const result = await page.evaluate(async (engineUrl) => {
      const { texture } = await import(engineUrl);
      const handle = await texture.load("/fixtures/parity-loading/hdr/bright.hdr");
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) throw new Error("WebGL2 context was not created");
      // Upload the decoded pixels as RGBA16F and read them back through a float framebuffer.
      const floatTargets = gl.getExtension("EXT_color_buffer_float");
      const target = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, handle.texture.width, handle.texture.height, 0, gl.RGBA, gl.HALF_FLOAT, handle.texture.data);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      const pixel = new Float32Array(4);
      if (complete) gl.readPixels(3, 3, 1, 1, gl.RGBA, gl.FLOAT, pixel);
      const summary = {
        format: handle.texture.format, width: handle.texture.width, height: handle.texture.height,
        colorSpace: handle.texture.colorSpace, mipmaps: handle.texture.generateMipmaps,
        floatTargets: Boolean(floatTargets), complete, pixel: Array.from(pixel), glError: gl.getError()
      };
      handle.dispose();
      return summary;
    }, `${server.origin}/packages/engine/src/public/index.ts`);

    expect(requests).toBe(1);
    expect(result).toMatchObject({ format: "rgba16f", width: 16, height: 8, colorSpace: "linear", mipmaps: false, glError: 0 });
    expect(result.floatTargets && result.complete).toBe(true);
    expect(result.pixel).toEqual([4, 2, 1, 1]);
  });

  test("environments.hdri({ url }) lights a white sphere with the colour of the HDR image", async ({ page }) => {
    test.setTimeout(240_000);
    const requested: string[] = [];
    await page.route("**/fixtures/parity-loading/hdr/*.hdr", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      requested.push(pathname);
      const color: [number, number, number] = pathname.endsWith("/red.hdr") ? [1, 0.05, 0.05] : [0.05, 0.05, 1];
      await route.fulfill({ status: 200, contentType: "image/vnd.radiance", body: uniformRadiance(color) });
    });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });
    const engineUrl = `${server.origin}/packages/engine/src/public/index.ts`;

    const red = await renderSphere(page, engineUrl, "/fixtures/parity-loading/hdr/red.hdr");
    const blue = await renderSphere(page, engineUrl, "/fixtures/parity-loading/hdr/blue.hdr");
    saveScreenshot("hdr-environment-red", red.png);
    saveScreenshot("hdr-environment-blue", blue.png);

    expect(requested).toContain("/fixtures/parity-loading/hdr/red.hdr");
    expect(requested).toContain("/fixtures/parity-loading/hdr/blue.hdr");
    for (const result of [red, blue]) {
      expect(result.ready).toBe("resolved");
      expect(result.errors).toEqual([]);
      expect(result.hdriStatus).toBe("ready");
      expect(result.iblPixelBacked).toBe(true);
    }
    // The same white sphere takes the dominant channel of whichever image lights it.
    expect(red.center[0]).toBeGreaterThan(60);
    expect(red.center[0]).toBeGreaterThan(2 * red.center[2]!);
    expect(blue.center[2]).toBeGreaterThan(60);
    expect(blue.center[2]).toBeGreaterThan(2 * blue.center[0]!);
    expect(pageErrors).toEqual([]);
  });
});
