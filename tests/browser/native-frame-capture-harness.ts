import { camera, createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";
// @ts-ignore The production benchmark reader is a JS module with no declaration file.
import { readGL, readGPU } from "../../tools/bench-vs-threejs/harness/device-gpu.mjs";

type Backend = "webgl2" | "webgpu";
type Planes = { ids: Uint32Array; radiance: Float32Array; normals: Float32Array };

function pixels({ ids, radiance, normals }: Planes, width: number, height: number) {
  if (normals?.length !== ids.length * 3 || !normals.every(Number.isFinite) || normals.slice(0, 3).some(n => n !== 0)) {
    throw new Error("Invalid world normal guide");
  }
  if (ids.length !== width * height || radiance.length !== ids.length * 3 || !radiance.every(Number.isFinite)) {
    throw new Error("Incomplete or nonfinite native readback");
  }
  const sample = (y: number) => {
    const pixel = Math.floor(y * height) * width + Math.floor(width / 2);
    return { id: ids[pixel], normal: Array.from(normals.slice(3 * pixel, 3 * pixel + 3)), linear: Array.from(radiance.slice(3 * pixel, 3 * pixel + 3)) };
  };
  const counts: Record<string, number> = {};
  for (const id of ids) counts[id] = (counts[id] ?? 0) + 1;
  return { upper: sample(0.30), lower: sample(0.70), corner: ids[0], counts };
}

async function run(backend: Backend, physical: boolean) {
  const canvas = document.querySelector<HTMLCanvasElement>("#stage")!;
  const box = (id: string, y: number, emissive: string, emissiveIntensity: number) =>
    primitives.box({ name: id, size: [1, 1, 1], material: material.pbr({
      color: "#000000", roughness: 1, metallic: 0, emissive, emissiveIntensity
    }) }).position(0, y, 0).rotation(0, y < 0 ? -Math.PI / 6 : 0, 0).runtime({ id });
  const app = createAuraApp(canvas, {
    scene: scene().background("#000000")
      .camera(camera.perspective({ position: [0, 0, 5], target: [0, 0, 0], fov: 45, near: 0.1, far: 20 }))
      // An explicitly dark ambient light suppresses the automatic studio floor.
      .add(lights.ambient({ intensity: 0 }))
      .add(box("top", 0.8, "#ff0000", 4))
      .add(box("bottom", -0.8, "#0000ff", 2)),
    autoStart: false, pixelRatio: 1, resize: false,
    renderer: { backend, allowFallback: false, qualityProfile: "production",
      output: { toneMapping: "aces", exposure: 0.5, dither: false } }
  });
  try {
    await app.ready();
    if (app.backend !== backend) throw new Error("Unexpected backend " + app.backend);
    for (let i = 0; i < 3; i++) await app.stepAsync(1 / 60);
    const { width, height } = canvas;
    const errors: string[] = [];
    let adapter = "";
    const frames = [];
    let prior: object | undefined;
    const assertExpired = (frame: object) => {
      try { app.getFrameCapture!(frame); } catch { return; }
      throw new Error("Previous frame remained readable");
    };
    for (const [top, bottom] of [[0xfedcba98, 0x12345678], [0x12345678, 0xfedcba98]] as const) {
      const frame = Object.freeze({ index: frames.length, width, height });
      app.requestFrameCapture!(frame, new Map([["top", top], ["bottom", bottom], ["$background", 7]]), { includeNormals: true });
      await app.stepAsync(1 / 60);
      if (prior) assertExpired(prior);
      const targets = app.getFrameCapture!(frame);
      if (targets.frame !== frame) throw new Error("Mismatched capture token");
      let planes: Planes;
      if (backend === "webgl2") {
        const gl = canvas.getContext("webgl2");
        if (!gl || gl !== targets.gpu) throw new Error("Wrong WebGL2 capture context");
        const debug = gl.getExtension("WEBGL_debug_renderer_info");
        if (!debug) throw new Error("Missing WebGL renderer identity");
        adapter = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
        planes = readGL(gl, targets, width, height);
      } else {
        const context = canvas.getContext("webgpu") as unknown as {
          getConfiguration(): { device: { adapterInfo: { vendor: string; architecture: string; description: string; isFallbackAdapter?: boolean } } };
        };
        const gpu = context?.getConfiguration()?.device;
        if (!gpu || gpu !== (targets.gpu as object) || (physical && gpu.adapterInfo.isFallbackAdapter)) throw new Error("Wrong WebGPU device");
        const { vendor, architecture, description } = gpu.adapterInfo;
        adapter = [vendor, architecture, description].join(" ");
        planes = await readGPU(gpu, targets, width, height);
      }
      frames.push(pixels(planes, width, height));
      errors.push(...app.diagnostics().errors.map(String));
      prior = frame;
    }
    await app.stepAsync(1 / 60);
    assertExpired(prior!);
    return { backend, adapter, width, height, frames, errors };
  } finally { await app.disposeAsync(); }
}

declare global {
  interface Window { __nativeFrameCapture?: typeof run }
}
window.__nativeFrameCapture = run;
