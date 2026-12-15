import { camera, createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";

const size = 256;
const columns = [100, 130, 160, 190];
const filters = {
  hard: { filter: "hard" },
  fixed: { filter: "pcf" },
  balanced: { filter: "pcss", filterQuality: "balanced", lightSize: 0.12 },
  quality: { filter: "pcss", filterQuality: "quality", lightSize: 0.12 }
} as const;
export type Tier = keyof typeof filters;
type Backend = "webgl2" | "webgpu";
type App = ReturnType<typeof createAuraApp>;

function percentiles(values: number[]) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return { samples: values.length, p50: values[Math.ceil(values.length / 2) - 1]!, p95: values[Math.ceil(values.length * 0.95) - 1]! };
}

// Match the S09 wall sweep. Local lights contribute only blue so the red
// channel always measures the same sun, including under four-light load.
async function capture(app: App) {
  const blob = await app.capture?.({ type: "png-blob" });
  if (!(blob instanceof Blob)) throw new Error("Missing F3 capture");
  const bitmap = await createImageBitmap(blob);
  const ctx = new OffscreenCanvas(size, size).getContext("2d");
  if (!ctx || bitmap.width !== size || bitmap.height !== size) throw new Error("Expected 256 px square capture");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const rgba = ctx.getImageData(0, 0, size, size).data;
  const profiles = columns.map(x => {
    const red = Array.from({ length: size / 2 }, (_, y) => rgba[4 * (y * size + x)]!);
    const low = Math.min(...red);
    const range = Math.max(...red) - low;
    if (range < 32) throw new Error(`Missing wall shadow at column ${x}`);
    const values = red.map(value => (value - low) / range);
    const width = values.filter(value => value > 0.1 && value < 0.9).length;
    // Fractional edge position by integrated coverage, in screen pixels.
    return { width, edge: values.reduce((sum, v) => sum + v, 0) };
  });
  return { profiles, blob };
}

async function run(backend: Backend, count: number, tier: Tier) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  document.body.append(canvas);
  const white = () => material.pbr({ color: "#ffffff", roughness: 1, metalness: 0 });
  let builder = scene().background("#000000")
    .camera(camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 4 }))
    .add(lights.directional({ name: "sun", position: [-6, 6, 0], target: [0, 0, 0], intensity: 2,
      shadow: { mapSize: 1024, fit: { center: [0, 0, 0], extent: 8, depth: 40 }, ...filters[tier] } }))
    .add(primitives.plane({ name: "floor", size: [16, 1, 16], material: white(), receiveShadow: true, castShadow: false }))
    .add(primitives.box({ name: "wall", size: [0.2, 6, 2.4], material: white(), castShadow: true, receiveShadow: false }).position(-3, 3, 0));
  for (let i = 0; i < count - 1; ++i) {
    builder = builder.add(lights.spot({ name: `local-${i}`, color: "#0000ff", position: [-16, 16, 0], target: [0, 0, 0],
      intensity: 1024, distance: 100, angle: Math.atan(8 / Math.hypot(16, 16)), penumbra: 0,
      shadow: { mapSize: 256, filter: "pcf", filterQuality: "economy", softness: 1 } }));
  }
  const app = createAuraApp(canvas, {
    autoStart: false, resize: false, pixelRatio: 1, strict: true,
    renderer: { qualityProfile: "production", backend, allowFallback: false, shaderFailures: "throw" },
    output: { toneMapping: "none", dither: false },
    lighting: { maxShadowedLights: 4 }, scene: builder
  });
  try {
    await app.ready();
    if (app.backend !== backend) throw new Error(`Requested ${backend}, got ${app.backend}`);
    const gl = backend === "webgl2" ? canvas.getContext("webgl2") : null;
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    const renderer = gl?.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) as string | undefined;
    for (let i = 0; i < 10; ++i) await app.stepAsync!(1 / 60);
    const wallMs: number[] = [], cpuMs: number[] = [], gpuMs: number[] = [];
    // GPU queries may resolve several frames late. Never count the same
    // inspection twice, or use a JS step duration as a GPU measurement.
    const seen = new Set<number>();
    const warm = app.diagnostics().renderer?.frameTiming;
    if (warm) seen.add(warm.frameNumber);
    let reason = warm?.gpuReason;
    for (let i = 0; i < 40; ++i) {
      const start = performance.now();
      await app.stepAsync!(1 / 60);
      wallMs.push(performance.now() - start);
      const timing = app.diagnostics().renderer?.frameTiming;
      if (timing && timing.frameNumber > 10 && !seen.has(timing.frameNumber)) {
        seen.add(timing.frameNumber);
        if (timing.cpuMs !== null) cpuMs.push(timing.cpuMs);
        if (timing.gpuMs !== null) gpuMs.push(timing.gpuMs);
        reason = timing.gpuReason;
      }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    const diagnostics = app.diagnostics();
    const lighting = app.lighting!.diagnostics();
    const first = await capture(app);
    let temporalEdgeErrorPx = 0;
    for (let i = 0; i < 3; ++i) {
      await app.stepAsync!(1 / 60);
      const next = await capture(app);
      for (const [j, profile] of next.profiles.entries()) {
        temporalEdgeErrorPx = Math.max(temporalEdgeErrorPx, Math.abs(first.profiles[j]!.edge - profile.edge));
      }
    }
    const bytes = new Uint8Array(await first.blob.arrayBuffer());
    const png = btoa(Array.from(bytes, b => String.fromCharCode(b)).join(""));
    return {
      backend: app.backend, renderer, count, tier, columns, png,
      widths: first.profiles.map(p => p.width), edges: first.profiles.map(p => p.edge), temporalEdgeErrorPx,
      cpuMs: percentiles(cpuMs), gpuMs: percentiles(gpuMs), stepMs: percentiles(wallMs),
      gpuReason: gpuMs.length ? null : reason ?? "Device returned no resolved frame timings",
      drawCalls: diagnostics.drawCalls, textureBytes: diagnostics.textureBytes, errors: diagnostics.errors,
      localShadowLights: lighting.localShadowLights, dropped: lighting.droppedFeatures,
      shadows: lighting.shadows.map(({ light, filter, taps, blockerTaps = 0, sampled }) => ({ light, filter, taps, blockerTaps, sampled }))
    };
  } finally {
    await app.disposeAsync();
    canvas.remove();
  }
}

declare global {
  interface Window { __field3: typeof run }
}
window.__field3 = run;
