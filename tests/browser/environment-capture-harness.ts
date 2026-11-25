import {
  camera,
  createAuraApp,
  environments,
  lights,
  material,
  primitives,
  scene
} from "@aura3d/engine";

declare global {
  interface Window {
    __AURA3D_ENV_CAPTURE_TEST__?: {
      status: "ready" | "error";
      error?: string;
      drawCalls?: number;
      environment?: unknown;
      backend?: string;
      nonBlackPixels?: number;
      colorBuckets?: number;
    };
  }
}

void run().catch((error: unknown) => {
  window.__AURA3D_ENV_CAPTURE_TEST__ = {
    status: "error",
    error: error instanceof Error ? error.stack ?? error.message : String(error)
  };
});

async function run(): Promise<void> {
  const canvas = document.getElementById("stage");
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error("missing #stage canvas");
  const subject = material.pbr({ color: "#c7d2df", metallic: 0.85, roughness: 0.22 });
  const red = material.pbr({ color: "#c93c25", roughness: 0.55 });
  const blue = material.pbr({ color: "#245bc9", roughness: 0.55 });
  const app = createAuraApp(canvas, {
    pixelRatio: 1,
    resize: false,
    strict: true,
    renderer: { backend: "webgl2", allowFallback: false },
    scene: scene()
      .background("#070b12")
      .camera(camera.perspective({ position: [0, 1.3, 4.2], target: [0, 0.65, 0], fov: 42, near: 0.1, far: 40 }))
      .add(environments.capture({
        name: "browser-capture-proof",
        include: "all",
        position: [0, 0.8, 0],
        resolution: 128,
        near: 0.1,
        far: 30,
        update: "once",
        intensity: 1.1,
        background: false
      }))
      .add(lights.directional({ position: [3, 5, 4], intensity: 0.35 }))
      .add(primitives.sphere({ name: "reflective-subject", size: 0.62, material: subject }).position(0, 0.68, 0))
      .add(primitives.box({ name: "capture-red-west", size: [0.7, 1.6, 0.7], material: red }).position(-2.0, 0.8, 0))
      .add(primitives.box({ name: "capture-blue-east", size: [0.7, 1.6, 0.7], material: blue }).position(2.0, 0.8, 0))
      .add(primitives.box({ name: "capture-floor", size: [5, 0.12, 5], material: material.pbr({ color: "#43503d", roughness: 0.9 }) }).position(0, -0.06, 0))
  });
  await app.ready();
  const started = performance.now();
  while (app.diagnostics().drawCalls === 0 && performance.now() - started < 10_000) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const diagnostics = app.diagnostics();
  const pixels = readPixels(canvas);
  window.__AURA3D_ENV_CAPTURE_TEST__ = {
    status: "ready",
    drawCalls: diagnostics.drawCalls,
    environment: diagnostics.renderer?.environment,
    backend: diagnostics.renderer?.runtime.backend,
    ...pixels
  };
}

function readPixels(canvas: HTMLCanvasElement): { nonBlackPixels: number; colorBuckets: number } {
  const gl = canvas.getContext("webgl2");
  if (!gl) throw new Error("WebGL2 context unavailable for capture pixel proof");
  const data = new Uint8Array(canvas.width * canvas.height * 4);
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
  let nonBlackPixels = 0;
  const buckets = new Set<number>();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    if (r + g + b > 18) nonBlackPixels += 1;
    buckets.add((r >> 4) << 8 | (g >> 4) << 4 | (b >> 4));
  }
  return { nonBlackPixels, colorBuckets: buckets.size };
}
