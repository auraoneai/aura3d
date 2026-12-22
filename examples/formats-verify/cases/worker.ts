/**
 * AUDIT row 41: worker texture snapshots. `createAuraApp(canvas, { worker: { createWorker } })` renders in a dedicated
 * module worker (the canvas is transferred with transferControlToOffscreen). The scene carries two live CPU-backed
 * texture handles made on the page; the host copies their pixels into the scene request and the worker recreates them.
 *   worker          left box: 8x8 rgba8 checkerboard (red / blue, 2-texel squares);
 *                   right box: 16x1 rgba16f horizontal gradient (black -> HDR 2.0 white, linear).
 *   worker-update   as `worker`, then 1.5 s after the first presented frame the page repaints the checkerboard to
 *                   green / magenta and calls setScene with the same handle: the worker must show the new pixels.
 * `ready` resolves after the worker's first presented frame (app.readiness({ stage: "first-frame" })), and for
 * worker-update after the update's first presented frame.
 */
import { camera, createAuraApp, lights, material, primitives, scene, texture } from "@aura3d/engine";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";
import type { FormatsVerifyMount } from "./types";

function checkerPixels(a: readonly number[], b: readonly number[]): Uint8Array {
  const size = 8, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data.set(((x >> 1) + (y >> 1)) % 2 === 0 ? a : b, (y * size + x) * 4);
  return data;
}

/** IEEE half-float bits for a finite non-negative value (enough for the 0..2 gradient). */
function half(value: number): number {
  if (value === 0) return 0;
  const f32 = new Float32Array([value]), bits = new Uint32Array(f32.buffer)[0]!;
  const exponent = ((bits >> 23) & 0xff) - 127 + 15, mantissa = (bits >> 13) & 0x3ff;
  return exponent <= 0 ? 0 : exponent >= 31 ? 0x7c00 : (exponent << 10) | mantissa;
}

function gradientPixels(): Uint16Array {
  const width = 16, data = new Uint16Array(width * 4);
  for (let x = 0; x < width; x++) {
    const v = half((x / (width - 1)) * 2);
    data.set([v, v, v, half(1)], x * 4);
  }
  return data;
}

function build(checker: ReturnType<typeof texture.data>, gradient: ReturnType<typeof texture.data>) {
  return scene().background("#101418")
    .add(lights.sun({ elevationDeg: 55, azimuthDeg: 25, intensity: 2 }))
    .add(lights.ambient({ intensity: 0.6 }))
    .add(primitives.box({ name: "checker-box", size: [1.4, 1.4, 1.4], position: [-1, 0, 0], rotation: [0.35, 0.6, 0], material: material.pbr({ texture: checker, roughness: 0.7 }) }))
    .add(primitives.box({ name: "gradient-box", size: [1.4, 1.4, 1.4], position: [1, 0, 0], rotation: [0.35, -0.6, 0], material: material.pbr({ texture: gradient, roughness: 0.7 }) }))
    .camera(camera.perspective({ position: [0, 0.6, 4.2], target: [0, 0, 0], fov: 45 }));
}

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const id = q.get("case") ?? "worker";
  const checkerData = checkerPixels([235, 35, 30, 255], [25, 40, 230, 255]);
  const checker = texture.data({ width: 8, height: 8, data: checkerData, colorSpace: "srgb" });
  checker.minFilter = "nearest"; checker.magFilter = "nearest";
  const gradient = texture.data({ width: 16, height: 1, data: gradientPixels(), format: "rgba16f", colorSpace: "linear" });
  const app = createAuraApp(canvas, {
    scene: build(checker, gradient),
    renderer: { backend, allowFallback: false },
    // No silent main-thread fallback: a browser that cannot run the worker renderer fails the case.
    worker: { createWorker: createWorkerRendererWorker, fallback: "error" }
  } as never) as unknown as {
    execution?: { active?: string }; backend?: string; setScene(s: unknown): void;
    readiness(o: { stage: "first-frame" }): Promise<{ state: string; message?: string }>;
    diagnostics(): Record<string, unknown>; onFrame(cb: () => void): void;
  };
  let presented = 0, updated = false;
  app.onFrame(() => { presented++; });
  const firstFrame = async (): Promise<void> => {
    const outcome = await app.readiness({ stage: "first-frame" });
    if (outcome.state !== "ready") throw new Error(`worker first frame: ${outcome.state} ${outcome.message ?? ""}`);
  };
  const ready = (async () => {
    await firstFrame();
    // Known once the renderer has mounted: the app returned by createAuraApp loads it on demand.
    if (app.execution?.active !== "worker") throw new Error(`worker execution required; active: ${String(app.execution?.active)}`);
    if (id === "worker-update") {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      checkerData.set(checkerPixels([30, 220, 60, 255], [220, 40, 220, 255]));
      checker.needsUpdate = true;
      app.setScene(build(checker, gradient));
      await firstFrame();
      updated = true;
    }
  })();
  return {
    app,
    ready,
    diag: () => {
      const d = app.diagnostics();
      return { execution: app.execution?.active ?? null, backend: app.backend ?? d.backend, presented, updated, drawCalls: d.drawCalls, errors: d.errors, warnings: d.warnings };
    }
  };
};
