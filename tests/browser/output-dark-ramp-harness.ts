import { camera, createAuraApp, effects, material, primitives, scene } from "@aura3d/engine";

/**
 * Dark-ramp harness: one full-view quad whose custom fragment shader writes a constant linear colour per vertical band,
 * so one frame carries the whole ramp. Query:
 *   backend=webgl2|webgpu   profile=production|none   quality=auto|production|safe-basic|none   output=none|default
 * `output=none` authors `{ toneMapping: "none", dither: false }`: the canvas byte of a band is then the sRGB encode of
 * its linear value and nothing else. Read back two ways: the canvas itself (WebGL2 `readPixels` in the task that drew)
 * and `app.capture()`.
 */
export const DARK_RAMP_LINEAR = [0.0002, 0.0005, 0.001, 0.00174, 0.0025, 0.006, 0.01, 0.02, 0.05, 0.1, 0.25, 0.5] as const;
/** `ramp=bright`: values up to and past 1.0, to check that the top of the range is unchanged (an 8-bit target clamped at 1). */
export const BRIGHT_RAMP_LINEAR = [0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95, 1.0, 1.5, 4.0] as const;
const WIDTH = 240;
const HEIGHT = 60;
const BAND = WIDTH / DARK_RAMP_LINEAR.length;
const RAMP: readonly number[] = new URLSearchParams(location.search).get("ramp") === "bright" ? BRIGHT_RAMP_LINEAR : DARK_RAMP_LINEAR;

interface DarkRampResult {
  readonly ready: boolean;
  readonly errors: readonly string[];
  readonly backend: string;
  readonly renderPath: unknown;
  readonly linear: readonly number[];
  /** Red byte at the centre of each band, from the canvas (WebGL2 only; empty on WebGPU). */
  readonly canvasBytes: readonly number[];
  /** Red byte at the centre of each band, from `app.capture()`. */
  readonly captureBytes: readonly number[];
}
declare global { interface Window { __DARK_RAMP__?: DarkRampResult } }

async function main(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const backend = params.get("backend") ?? "webgl2";
  const profile = params.get("profile") ?? "production";
  const quality = params.get("quality") ?? "none";
  const output = params.get("output") ?? "none";
  const errors: string[] = [];
  window.addEventListener("error", (event) => errors.push(String(event.message)));
  window.addEventListener("unhandledrejection", (event) => errors.push(String((event.reason as Error)?.message ?? event.reason)));
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  canvas.style.cssText = `width:${WIDTH}px;height:${HEIGHT}px`;
  document.body.appendChild(canvas);
  try {
    const values = RAMP.map((v) => v.toFixed(6)).join(", ");
    const fragment = `out vec4 outColor;
const float RAMP[${DARK_RAMP_LINEAR.length}] = float[${DARK_RAMP_LINEAR.length}](${values});
void main() {
  int band = clamp(int(gl_FragCoord.x / ${BAND.toFixed(1)}), 0, ${DARK_RAMP_LINEAR.length - 1});
  outColor = vec4(vec3(RAMP[band]), 1.0);
}`;
    // The WGSL twin. Its vertex stage remaps clip depth to WebGPU's 0..1 itself, as the shipped custom shaders do.
    const wgsl = {
      vertex: `override a3dZeroToOneProjection: bool = false;
@vertex fn vs_main(@location(0) position: vec3<f32>) -> @builtin(position) vec4<f32> {
  let clip = aura.u_modelViewProjection * vec4<f32>(position, 1.0);
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}`,
      fragment: `@fragment fn fs_main(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  var ramp = array<f32, ${DARK_RAMP_LINEAR.length}>(${values});
  let band = clamp(i32(at.x / ${BAND.toFixed(1)}), 0, ${DARK_RAMP_LINEAR.length - 1});
  return vec4<f32>(vec3<f32>(ramp[band]), 1.0);
}`
    };
    const surface = material.custom({ glsl: { fragment }, wgsl, side: "double" });
    const stage = scene().background("#000000")
      .camera(camera.perspective({ position: [0, 0, 3], target: [0, 0, 0], fov: 40 }))
      .add(primitives.plane({ name: "quad", size: [24, 1, 24], material: surface }).rotate(Math.PI / 2, 0, 0));
    // `post=grade|fxaa|vignette`: a post effect in the chain (the frame then runs the effect chain, not the bare output).
    const post = params.get("post");
    if (post === "grade") stage.add(effects.colorGrade({ name: "grade" }));
    if (post === "fxaa") stage.add(effects.antiAlias({ name: "aa", mode: "fxaa" }));
    if (post === "vignette") stage.add(effects.vignette({ name: "vignette", intensity: 0, smoothness: 0.7 }));
    const app = createAuraApp(canvas, {
      autoStart: false,
      pixelRatio: 1,
      resize: false,
      renderer: {
        ...(profile === "production" ? { mode: "production", qualityProfile: "production" } : {}),
        ...(backend === "webgpu" ? { backend: "webgpu" } : {})
      } as never,
      ...(quality === "none" ? {} : { quality: quality as "auto" }),
      ...(output === "none" ? { output: { toneMapping: "none", dither: false } as never } : {}),
      scene: stage
    });
    await app.ready();
    for (let i = 0; i < 6; i += 1) app.step(1 / 60);
    const centres = RAMP.map((_, index) => Math.floor(index * BAND + BAND / 2));
    const canvasBytes: number[] = [];
    if (backend !== "webgpu") {
      // Same task as the last draw, so the drawing buffer is still populated.
      const gl = canvas.getContext("webgl2") as WebGL2RenderingContext | null;
      if (gl) {
        const row = new Uint8Array(WIDTH * 4);
        gl.readPixels(0, HEIGHT >> 1, WIDTH, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
        for (const x of centres) canvasBytes.push(row[x * 4]!);
      }
    }
    const blob = (await app.capture?.({ type: "png-blob" })) as Blob;
    const bitmap = await createImageBitmap(blob);
    const scratch = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = scratch.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const captured = ctx.getImageData(0, bitmap.height >> 1, bitmap.width, 1).data;
    const captureBytes = centres.map((x) => captured[Math.floor((x * bitmap.width) / WIDTH) * 4]!);
    const diagnostics = app.diagnostics();
    for (const error of diagnostics.errors ?? []) errors.push(String(error));
    window.__DARK_RAMP__ = { ready: true, errors, backend, renderPath: (diagnostics as { renderPath?: unknown }).renderPath, linear: [...RAMP], canvasBytes, captureBytes };
  } catch (error) {
    errors.push(`start failed: ${(error as Error)?.stack ?? error}`);
    window.__DARK_RAMP__ = { ready: false, errors, backend, renderPath: null, linear: [...RAMP], canvasBytes: [], captureBytes: [] };
  }
}

void main();
