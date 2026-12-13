import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, loading step: an HDR image from a URL, as a texture (`texture.load`) and as the scene
 * environment (`environments.hdri({ url })`).
 *
 * The Radiance file is authored in memory and served by route interception; nothing is downloaded.
 * Runs the URL loader on software WebGL2 and the background-control sweep on WebGL2 and WebGPU.
 */
function rgbe(r: number, g: number, b: number): [number, number, number, number] {
  const peak = Math.max(r, g, b);
  if (peak <= 0) return [0, 0, 0, 0];
  const exponent = Math.ceil(Math.log2(peak) + 1e-12);
  const scale = 256 / 2 ** exponent;
  return [Math.min(255, Math.floor(r * scale)), Math.min(255, Math.floor(g * scale)), Math.min(255, Math.floor(b * scale)), exponent + 128];
}

function radianceImage(colorAt: (column: number) => readonly [number, number, number]): Buffer {
  const width = 16;
  const height = 8;
  const header = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`, "ascii");
  const pixels = Buffer.alloc(width * height * 4);
  const row = Array.from({ length: width }, (_, column) => rgbe(...colorAt(column)));
  for (let index = 0; index < width * height; index += 1) pixels.set(row[index % width]!, index * 4);
  return Buffer.concat([header, pixels]);
}

function uniformRadiance(color: readonly [number, number, number]): Buffer {
  return radianceImage(() => color);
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

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(`${backend} separates HDRI background controls from sphere lighting`, async ({ page }, testInfo) => {
      test.setTimeout(240_000);
      const url = "/fixtures/parity-loading/hdr/hemispheres.hdr";
      await page.route(`**${url}`, (route) => route.fulfill({
        contentType: "image/vnd.radiance",
        body: radianceImage((column) => column < 8 ? [1, 0.04, 0.04] : [0.04, 0.04, 1])
      }));
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${server.origin}${HARNESS}?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });

      const result = await page.evaluate(async ({ url, backend }) => {
        const enginePath = "/packages/engine/src/public/index.ts";
        const { camera, createAuraApp, environments, material, primitives, scene } =
          await import(enginePath) as typeof import("../../packages/engine/src/public/index.js");
        const render = async (background: { intensity: number; rotation: number; blurriness: number }) => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 96;
          document.body.append(canvas);
          const app = createAuraApp(canvas, {
            scene: scene()
              .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 55 }))
              .add(primitives.sphere({ size: 1, material: material.pbr({ color: "#fff", roughness: 1 }) }))
              .add(environments.hdri({ url, rotation: Math.PI / 2, background })),
            autoStart: false, resize: false, pixelRatio: 1, strict: true,
            renderer: { backend, allowFallback: false },
            qualityRebuild: { flags: { A3D_QR_COMPILER: true, A3D_QR_LIGHTING: true }, allowUrlFlags: false }
          });
          try {
            await app.readyStrict({ signal: AbortSignal.timeout(30_000) });
            const deadline = performance.now() + 45_000;
            do {
              await app.stepAsync(1 / 60);
              if (app.diagnostics().renderer?.environment.hdriStatus === "ready") break;
              await new Promise((resolve) => setTimeout(resolve, 50));
            } while (performance.now() < deadline);
            const bitmap = await app.capture!({ type: "image-bitmap" }) as ImageBitmap;
            const image = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
            image.drawImage(bitmap, 0, 0);
            bitmap.close();
            const pixel = (x: number, y: number) => Array.from(image.getImageData(x, y, 1, 1).data).slice(0, 3);
            const diagnostics = app.diagnostics();
            return {
              status: diagnostics.renderer?.environment.hdriStatus,
              backend: app.backend, errors: diagnostics.errors,
              left: pixel(12, 48), right: pixel(84, 48), sphere: pixel(48, 48)
            };
          } finally {
            await app.disposeAsync();
            canvas.remove();
          }
        };
        // Put the hemisphere boundary through the center of the camera's field of view.
        const base = { intensity: 1, rotation: Math.PI / 2, blurriness: 0 };
        return {
          base: await render(base),
          rotated: await render({ ...base, rotation: base.rotation + Math.PI }),
          dark: await render({ ...base, intensity: 0 }),
          blurred: await render({ ...base, blurriness: 1 })
        };
      }, { url, backend });

      console.log(`HDRI_BACKGROUND_CONTROLS ${JSON.stringify(result)}`);
      await testInfo.attach("hdri-background-controls", { body: JSON.stringify(result), contentType: "application/json" });
      expect(errors).toEqual([]);
      for (const sample of Object.values(result)) {
        expect(sample.status).toBe("ready");
        expect(sample.backend).toBe(backend);
        expect(sample.errors).toEqual([]);
        sample.sphere.forEach((value, channel) => expect(Math.abs(value - result.base.sphere[channel]!)).toBeLessThanOrEqual(2));
      }
      expect(Math.max(...result.base.sphere)).toBeGreaterThan(30);
      expect(Math.max(...result.dark.left, ...result.dark.right)).toBeLessThan(5);
      const redMinusBlue = (rgb: readonly number[]) => rgb[0]! - rgb[2]!;
      const contrast = (sample: typeof result.base) => redMinusBlue(sample.left) - redMinusBlue(sample.right);
      expect(Math.abs(contrast(result.base))).toBeGreaterThan(50);
      expect(contrast(result.base) * contrast(result.rotated)).toBeLessThan(-2500);
      expect(Math.abs(contrast(result.blurred))).toBeLessThan(Math.abs(contrast(result.base)) * 0.9);
    });
  }
});
