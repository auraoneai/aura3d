/**
 * Path-trace sampler cases: is `sampler: "sobol"` closer to a converged image than `"random"` after the same number
 * of samples? Three scenes (a diffuse room, a glossy product, an area-lit set), `denoise: "none"`:
 *   ?case=pt-sampler-diffuse-room | pt-sampler-glossy-product | pt-sampler-area-lit
 *   &sampler=random|sobol   (default random)
 *   &spp=16|64|256          stop at exactly this many samples per pixel (default 64)
 *   &seeds=1..8             independent runs to average (default 4)
 *   &reference=1            one 16,384-sample run with the random sampler instead (ignores sampler, spp and seeds)
 *
 * What is compared: the presented frame (`app.screenshotAsync()`, after ACES tone mapping, sRGB, 8 bits, no dither, no
 * anti-aliasing and no default post effects) of a test run against the presented frame of the reference run of the same
 * scene on the same backend. The page captures; the runner (`tools/real-gpu/verify-features.mjs`) computes the RMS
 * error over all pixels and RGB channels, as display values in [0, 1] and decoded to linear light.
 *
 * How a run stops exactly: `maxSamples` is the stop count, and a converged tracer returns its last image unchanged, so the
 * re-render inside `screenshotAsync` adds no samples. Each frame traces 4 samples (16 for the reference).
 *
 * Seeds: the tracer seeds its sequence from how often its accumulation was reset (`resets * 7919 + 17`); there is no
 * seed option. Moving the camera resets it, so run `s` starts at reset 12 + 2 s and the reference at reset 28, which no
 * test run reaches. The first 12 leave room for resets while textures and the environment load.
 *
 * Frame time: `msPerFrame` is the wall time from the first accumulation frame until its pixels were read back, minus the
 * same readback with nothing left to trace, per frame. Reading the pixels waits for the GPU, so it includes GPU time.
 */
import { camera, createAuraApp, environments, lights, material, primitives, renderer, scene } from "@aura3d/engine";

type Vec3 = [number, number, number];
type Backend = "webgl2" | "webgpu";
type Sampler = "random" | "sobol";
type Tracer = ReturnType<typeof renderer.pathTrace>;
type Pose = { readonly position: Vec3; readonly target: Vec3 };

interface SamplerScene { readonly build: (tracer: Tracer) => ReturnType<typeof scene>; readonly pose: Pose; readonly fov: number }

const pbr = (color: string, extra: Record<string, unknown> = {}) => material.pbr({ color, roughness: 0.85, ...extra });
const REFERENCE_SAMPLES = 16_384;
const REFERENCE_SEED_INDEX = 8;
const MAX_SEEDS = 8;
const FIRST_RESET = 12;

const scenes: Record<string, SamplerScene> = {
  /** Diffuse only: colour bleeding and soft indirect light from one ceiling panel. */
  "pt-sampler-diffuse-room": {
    pose: { position: [0, 2, 7.2], target: [0, 1.9, 0] }, fov: 42,
    build: (tracer) => scene()
      .add(primitives.box({ name: "floor", size: [4, 0.1, 4], position: [0, -0.05, 0], material: pbr("#d8d8d8") }))
      .add(primitives.box({ name: "ceiling", size: [4, 0.1, 4], position: [0, 4.05, 0], material: pbr("#d8d8d8") }))
      .add(primitives.box({ name: "back", size: [4, 4, 0.1], position: [0, 2, -2.05], material: pbr("#d8d8d8") }))
      .add(primitives.box({ name: "left-red", size: [0.1, 4, 4], position: [-2.05, 2, 0], material: pbr("#c0281e") }))
      .add(primitives.box({ name: "right-green", size: [0.1, 4, 4], position: [2.05, 2, 0], material: pbr("#2a9a3a") }))
      .add(primitives.box({ name: "lamp", size: [1, 0.02, 1], position: [0, 3.99, 0], material: pbr("#ffffff", { emissive: "#ffffff", emissiveIntensity: 12 }) }))
      .add(primitives.box({ name: "tall", size: [1.1, 2.2, 1.1], position: [-0.75, 1.1, -0.6], rotation: [0, 0.35, 0], material: pbr("#e6e6e6") }))
      .add(primitives.box({ name: "short", size: [1.1, 1.1, 1.1], position: [0.8, 0.55, 0.55], rotation: [0, -0.3, 0], material: pbr("#e6e6e6") }))
      .add(lights.ambient({ intensity: 0 }))
      .add(tracer)
  },
  /** Glossy metal and coated plastic in a studio environment: rough reflections are the hard part. */
  "pt-sampler-glossy-product": {
    pose: { position: [0, 1.4, 4.6], target: [0, 0.65, 0] }, fov: 40,
    build: (tracer) => scene()
      .add(environments.studio({ background: false }))
      .add(primitives.plane({ name: "sweep", size: [10, 1, 10], material: pbr("#9a9da3", { roughness: 0.55 }) }))
      .add(primitives.sphere({ name: "brushed", size: [1.1, 1.1, 1.1], position: [-0.8, 0.55, 0], material: pbr("#d4a060", { metallic: 1, roughness: 0.3 }) }))
      .add(primitives.torusKnot({ name: "coated", size: [0.9, 0.9, 0.9], position: [0.75, 0.62, 0.1], material: pbr("#1f5fbf", { roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 }) }))
      .add(lights.ambient({ intensity: 0 }))
      .add(tracer)
  },
  /** One rect area light, no environment: soft shadows and penumbrae from sampling positions on the light. */
  "pt-sampler-area-lit": {
    pose: { position: [0, 3, 6.2], target: [0, 0.5, 0] }, fov: 45,
    build: (tracer) => scene()
      .add(primitives.plane({ name: "floor", size: [14, 1, 14], material: pbr("#a0a0a0") }))
      .add(primitives.box({ name: "wall", size: [8, 4, 0.1], position: [0, 2, -2.5], material: pbr("#b8b0a4") }))
      .add(primitives.sphere({ name: "ball", size: [1, 1, 1], position: [-0.9, 0.5, 0], material: pbr("#e0e0e0", { roughness: 0.5 }) }))
      .add(primitives.box({ name: "block", size: [0.7, 1.4, 0.7], position: [0.9, 0.7, -0.4], rotation: [0, 0.5, 0], material: pbr("#c8a070") }))
      .add(lights.rect({ position: [0.6, 3.2, 1.5], target: [0, 0, 0], width: 2.2, height: 1.2, intensity: 10, color: "#ffffff" }))
      .add(lights.ambient({ intensity: 0 }))
      .add(tracer)
  }
};

export const samplerCaseIds = Object.keys(scenes);

function summary(values: readonly number[]): { median: number; p95: number; samples: number } | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => Number(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!.toFixed(3));
  return { median: at(0.5), p95: at(0.95), samples: sorted.length };
}

/** RGBA8 bytes of a PNG data URL, base64 encoded, read through a 2D canvas (the presented sRGB values). */
async function pngPixels(dataUrl: string): Promise<{ width: number; height: number; base64: string }> {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0);
  const bytes = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { width: bitmap.width, height: bitmap.height, base64: btoa(binary) };
}

export function runSamplerCase(which: string, backend: Backend, q: URLSearchParams): void {
  const w = window as unknown as Record<string, unknown>;
  const reference = q.get("reference") === "1";
  const sampler: Sampler = reference || q.get("sampler") !== "sobol" ? "random" : "sobol";
  const spp = reference ? REFERENCE_SAMPLES : Number(q.get("spp") ?? 64);
  const seeds = reference ? 1 : Math.min(MAX_SEEDS, Math.max(1, Math.floor(Number(q.get("seeds") ?? 4))));
  if (![16, 64, 256, REFERENCE_SAMPLES].includes(spp)) throw new RangeError(`spp must be 16, 64 or 256 (got ${q.get("spp")})`);
  const perFrame = reference ? 16 : 4;
  const setup = scenes[which]!;
  const tracer = renderer.pathTrace({ name: which, denoise: "none", sampler, maxBounces: 6, samplesPerFrame: perFrame, maxSamples: spp, resolutionScale: 1 });
  const app = createAuraApp("#app", {
    scene: setup.build(tracer).camera(camera.perspective({ ...setup.pose, fov: setup.fov, near: 0.05, far: 200 })),
    autoStart: false, pixelRatio: 1, effects: false,
    output: { toneMapping: "aces", exposure: 1, dither: false },
    renderer: { backend, allowFallback: false, quality: "high", msaa: 1, resolution: { dynamic: false } }
  });
  w.__app = app;
  const cam = (app as unknown as { camera?: { setPose?(pose: Pose, options?: { cut?: boolean }): void } }).camera;
  const beside = (offset: number): Pose => ({ position: [setup.pose.position[0] + offset, setup.pose.position[1], setup.pose.position[2]], target: setup.pose.target });
  const away = [beside(0.25), beside(-0.25)] as const;
  const compared = `presented frame (ACES, sRGB, 8 bits) of ${sampler} at ${spp} samples vs the ${REFERENCE_SAMPLES}-sample random reference of the same scene and backend; RMS over all pixels and RGB channels, computed by the runner`;
  const runs: Record<string, unknown>[] = [];
  const captures: { seedIndex: number; resets: number; samples: number; width: number; height: number; base64: string }[] = [];
  let done = false, failure: string | null = null;
  w.__diag = () => {
    const d = app.diagnostics();
    return { case: which, backend: d.backend, backendSelection: d.renderer?.backendSelection ?? null, done, error: failure, errors: d.errors, warnings: d.warnings, sampler, samplesPerPixel: spp, seeds, reference, compared, pathTrace: tracer.stats(), runs };
  };
  /** One captured run at a time: a frame is several megabytes. */
  w.__ptPixels = (index: number) => captures[index] ?? null;

  const step = () => app.stepAsync(1 / 60);
  const capture = async () => {
    const from = performance.now();
    const shot = await app.screenshotAsync!();
    return { dataUrl: shot.dataUrl, ms: performance.now() - from };
  };
  void app.ready().then(async () => {
    w.__v = { ...(w.__v as object), status: "ready" };
    if (!cam?.setPose) throw new Error("app.camera.setPose is unavailable, so the accumulation cannot be reseeded");
    // Let textures, the environment and geometry land: any of them resets the accumulation when it arrives.
    let quiet = 0, lastResets = -1;
    for (let i = 0; i < 1200 && quiet < 30; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await step();
      const stats = tracer.stats();
      if (stats.status === "unavailable") throw new Error(`path tracer unavailable: ${stats.warnings.join("; ")}`);
      quiet = stats.samples > 0 && stats.pendingTextures === 0 && stats.pendingGeometry === 0 && stats.resets === lastResets ? quiet + 1 : 0;
      lastResets = stats.resets;
    }
    if (quiet < 30) throw new Error("the scene did not settle: textures or geometry are still pending, or the accumulation keeps resetting");
    const unusable = app.diagnostics().warnings.filter((warning) => warning.startsWith("PATH_TRACE_"));
    if (unusable.length > 0) throw new Error(unusable.join("; "));

    const first = reference ? REFERENCE_SEED_INDEX : 0;
    for (let seedIndex = first; seedIndex < first + seeds; seedIndex++) {
      const target = FIRST_RESET + seedIndex * 2;
      if (tracer.stats().resets > target - 2) throw new Error(`already at reset ${tracer.stats().resets}; run ${seedIndex} starts at ${target}`);
      for (let i = 0; tracer.stats().resets < target - 1; i++) {
        if (i > target * 2) throw new Error("moving the camera does not reset the accumulation");
        cam.setPose(away[i % 2]!, { cut: true });
        await step();
      }
      await capture(); // waits for the GPU, so earlier frames are not charged to this run
      cam.setPose(setup.pose, { cut: true });
      const began = performance.now();
      const cpuMs: number[] = [];
      do {
        // The long reference run waits for animation frames so it cannot queue minutes of GPU work; it is not timed.
        if (reference) await new Promise((resolve) => requestAnimationFrame(resolve));
        await step();
        cpuMs.push(tracer.stats().lastFrameMs);
        // The untimed reference may lose a frame that did not trace; a timed run may not, or its time per frame is wrong.
        if (cpuMs.length > spp / perFrame + (reference ? 64 : 0)) throw new Error("the tracer did not stop at maxSamples");
      } while (tracer.stats().status !== "converged");
      const shot = await capture();
      const totalMs = performance.now() - began;
      const again = await capture();
      const stats = tracer.stats();
      // A late reset only gives the reference another seed no run uses; a timed run must hold exactly the seed it names.
      if (stats.samples !== spp || (reference ? stats.resets < target : stats.resets !== target)) throw new Error(`the capture holds ${stats.samples} samples after ${stats.resets} resets, expected ${spp} after ${target}`);
      captures.push({ seedIndex, resets: stats.resets, samples: stats.samples, ...await pngPixels(shot.dataUrl) });
      runs.push({
        seedIndex, resets: stats.resets, samples: stats.samples, frames: cpuMs.length, samplesPerFrame: perFrame, width: stats.width, height: stats.height,
        msPerFrame: reference ? null : Number(((totalMs - again.ms) / cpuMs.length).toFixed(3)), totalMs: Number(totalMs.toFixed(1)), readbackMs: Number(again.ms.toFixed(1)),
        tracerCpuMs: summary(cpuMs), imageStableAfterStop: shot.dataUrl === again.dataUrl
      });
    }
    done = true;
    document.body.setAttribute("data-aura3d-ready", "true");
  }).catch((error: unknown) => {
    failure = String((error as Error)?.stack ?? error);
    done = true;
    w.__v = { ...(w.__v as object), status: "case-error", error: failure };
    document.body.setAttribute("data-aura3d-ready", "error");
  });
}
