import { camera, createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";

type Backend = "webgl2" | "webgpu";
type Position = [number, number, number];

async function run(backend: Backend, positions: Position[]) {
  const canvas = document.querySelector<HTMLCanvasElement>("#stage")!;
  const white = () => material.pbr({ color: "#ffffff", roughness: 1, metalness: 0 });
  const app = createAuraApp(canvas, {
    autoStart: false, pixelRatio: 1, resize: false,
    renderer: { backend, allowFallback: false, qualityProfile: "production", shaderFailures: "throw",
      output: { toneMapping: "none", dither: false } },
    lighting: { maxShadowedLights: 1, autoSunShadow: false },
    scene: scene().background("#000000")
      .camera(camera.orthographic({ position: [0, 20, 0.001], target: [0, 0, 0], orthographicSize: 16 }))
      .add(lights.ambient({ intensity: 0 }))
      .add(lights.point({ name: "lamp", position: [0, 0, 0], intensity: 160, distance: 10,
        shadow: { mapSize: 256, filter: "hard" } }))
      .add(primitives.plane({ name: "floor", size: [16, 1, 16], material: white(), castShadow: false,
        receiveShadow: true }).position(0, -5, 0))
      .add(primitives.box({ name: "caster", size: [0.6, 0.6, 0.6], material: white(), castShadow: true,
        receiveShadow: false }).position(1, 2, 3).runtime({ id: "caster" }))
  });
  try {
    await app.ready();
    if (app.backend !== backend) throw new Error("Wrong renderer " + app.backend);
    for (let i = 0; i < 3; ++i) await app.stepAsync(1 / 60);
    const gl = backend === "webgl2" ? canvas.getContext("webgl2") : null;
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    const renderer = gl && debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : undefined;
    const caster = app.nodes.require("caster");
    const step = async () => {
      await app.stepAsync(1 / 60);
      const stats = app.lighting!.diagnostics();
      const local = stats.shadows.find(row => row.light === "local-0");
      const faces = local?.faceDrawCounts;
      if (!local?.sampled || !faces || !stats.shadowUpdates?.autoUpdate) throw new Error(JSON.stringify(stats));
      const { drawCalls, errors } = app.diagnostics();
      if (errors.length || stats.droppedFeatures.length) throw new Error(JSON.stringify([errors, stats.droppedFeatures]));
      return { faces, drawCalls, reused: local.reused, reuses: stats.shadowUpdates.reuses };
    };
    const frames = [];
    for (const position of positions) {
      caster.setPosition!(...position);
      frames.push({ position, dirty: await step(), clean: await step() });
    }
    return { backend: app.backend, renderer, frames };
  } finally { await app.disposeAsync(); }
}

declare global {
  interface Window { __field4: typeof run }
}
window.__field4 = run;
