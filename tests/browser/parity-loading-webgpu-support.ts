import { mkdirSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";

/**
 * three.js r187 parity, loading step: shared helpers for the specs that repeat a loading check on the WebGPU backend.
 *
 * Launch flags: headless Chrome on a machine without a GPU hands out a software WebGPU adapter, but presenting a WebGPU
 * canvas destroys the device unless the compositor also runs on software Vulkan. The two Vulkan flags are the only
 * addition to the project's default launch flags. Every result these helpers return is therefore software WebGPU
 * (SwiftShader): evidence that the path compiles and draws the expected pixels, not evidence for a real GPU.
 */
export const WEBGPU_LAUNCH_ARGS: readonly string[] = [
  "--enable-unsafe-webgpu",
  "--ignore-gpu-blocklist",
  "--enable-unsafe-swiftshader",
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-features=Vulkan",
  "--use-vulkan=swiftshader"
];

export const WEBGPU_OUTPUT_DIR = "/tmp/parity-s05c-loading";
export const WEBGPU_HARNESS = "/tests/browser/rendering-webgpu-harness.html";
export const SIZE = 96;

export type ModelDeclaration =
  | { readonly kind: "unverified-url"; readonly url: string }
  | { readonly kind: "typed"; readonly url: string; readonly sha256: string }
  | { readonly kind: "inline"; readonly url: string };

export interface WebGpuRenderResult {
  /** `"resolved"`, or `"rejected: <message>"` when mounting or `app.ready()` failed. */
  readonly ready: string;
  /** The backend the app reports after it mounted; `"none"` when it never mounted. */
  readonly backend: string;
  /** RGBA of pixel (48, 48) in `gl.readPixels` row order, the pixel the WebGL2 specs call the centre. */
  readonly center: readonly number[];
  /** RGBA of pixel (2, 93) in `gl.readPixels` row order: the top-left corner, which neither subject nor the default floor covers. */
  readonly corner: readonly number[];
  /** Pixels that are clearly red: red above 80 and more than twice green and blue. */
  readonly redPixels: number;
  /** Pixels that are clearly orange: red above 60 and more than 1.5 times blue. */
  readonly orangePixels: number;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly assets: readonly { readonly id: string; readonly url: string; readonly provenance?: { readonly source: string; readonly unverifiedOptIn?: boolean; readonly hash?: string } }[];
  readonly png: string;
}

/**
 * Mount one model on a 96x96 canvas on the WebGPU backend with fallback refused, step until the wanted colour appears
 * (or the frame budget runs out), and read the frame back through `app.capture`.
 */
export async function renderModelOnWebGpu(
  page: Page,
  engineUrl: string,
  declaration: ModelDeclaration,
  options: { readonly cameraDistance: number; readonly waitFor: "red-center" | "orange-area" }
): Promise<WebGpuRenderResult> {
  return await page.evaluate(async ({ engineUrl, declaration, options, size }) => {
    const engine = await import(engineUrl);
    const { camera, createAuraApp, defineAuraAssets, defineModelAssets, model, scene } = engine;
    const ref = declaration.kind === "unverified-url"
      ? model.unverifiedUrl(declaration.url)
      : declaration.kind === "typed"
        ? defineModelAssets({ subject: { url: declaration.url, sha256: declaration.sha256 } }, { license: "MIT" }).refs.subject
        : defineAuraAssets({ subject: { type: "model", format: "glb", url: declaration.url } }).subject;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    document.body.append(canvas);
    const isRed = (pixels: Uint8ClampedArray, offset: number) => pixels[offset]! > 80 && pixels[offset]! > 2 * pixels[offset + 1]! && pixels[offset]! > 2 * pixels[offset + 2]!;
    const isOrange = (pixels: Uint8ClampedArray, offset: number) => pixels[offset]! > 60 && pixels[offset]! > 1.5 * pixels[offset + 2]!;
    const count = (pixels: Uint8ClampedArray, test: (pixels: Uint8ClampedArray, offset: number) => boolean) => {
      let found = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) if (test(pixels, offset)) found += 1;
      return found;
    };
    let app: any;
    let ready = "resolved";
    try {
      app = createAuraApp(canvas, {
        scene: scene().background("#000000")
          .camera(camera.perspective({ position: [0, 0, options.cameraDistance], target: [0, 0, 0], fov: 45 }))
          .add(model(ref, { name: "webgpu-subject" })),
        autoStart: false, resize: false, pixelRatio: 1, quality: "production",
        renderer: { backend: "webgpu", allowFallback: false }
      });
      await app.ready();
    } catch (error) {
      ready = `rejected: ${error instanceof Error ? error.message : String(error)}`;
    }
    let pixels = new Uint8ClampedArray(size * size * 4);
    let png = "";
    const capture = async () => {
      await app.stepAsync(1 / 60);
      const blob = await app.capture({ type: "png-blob" });
      const bitmap = await createImageBitmap(blob);
      const surface = new OffscreenCanvas(size, size);
      const context = surface.getContext("2d")!;
      context.drawImage(bitmap, 0, 0, size, size);
      bitmap.close();
      pixels = context.getImageData(0, 0, size, size).data;
      png = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    };
    // `app.capture` returns rows top-down; `gl.readPixels`, which the WebGL2 specs use, returns them bottom-up. Coordinates
    // here follow `readPixels`, so (48, 48) and (2, 93) are the same physical pixels the WebGL2 specs assert on.
    const offsetOf = (x: number, y: number) => ((size - 1 - y) * size + x) * 4;
    const centerOffset = offsetOf(size / 2, size / 2);
    if (app && ready === "resolved") {
      try {
        for (let attempt = 0; attempt < 90; attempt += 1) {
          await capture();
          if (options.waitFor === "red-center" ? isRed(pixels, centerOffset) : count(pixels, isOrange) > 400) break;
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
      } catch (error) {
        ready = `rejected while drawing: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    const at = (x: number, y: number) => Array.from(pixels.subarray(offsetOf(x, y), offsetOf(x, y) + 4));
    const diagnostics = app ? app.diagnostics() : { errors: [], warnings: [], assets: [] };
    const result = {
      ready,
      backend: app ? String(app.backend) : "none",
      center: at(size / 2, size / 2),
      corner: at(2, size - 3),
      redPixels: count(pixels, isRed),
      orangePixels: count(pixels, isOrange),
      errors: [...diagnostics.errors].map(String),
      warnings: [...diagnostics.warnings].map(String),
      assets: diagnostics.assets.map((asset: any) => ({ id: asset.id, url: asset.url, provenance: asset.provenance })),
      png
    };
    if (app) await app.disposeAsync();
    canvas.remove();
    return result;
  }, { engineUrl, declaration, options, size: SIZE });
}

export function saveWebGpuScreenshot(name: string, dataUrl: string): void {
  if (!dataUrl) return;
  mkdirSync(WEBGPU_OUTPUT_DIR, { recursive: true });
  writeFileSync(`${WEBGPU_OUTPUT_DIR}/${name}.png`, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
}
