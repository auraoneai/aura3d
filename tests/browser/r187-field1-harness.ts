import { camera, createAuraApp, defineAuraAssets, environments, lights, material, primitives, scene } from "@aura3d/engine";
import { BZ_HDRI_GAIN, BZ_HDRI_URL, BZ_LOOK, BZ_OUTPUT_EXPOSURE } from "../../apps/showcase-bunker-zero/src/art/look";
import { HDRI_BY_ID } from "../../apps/showcase-heatsink/src/aura-assets";
import { CIRCUIT_LOOKS, sunPosition } from "../../apps/showcase-heatsink/src/look";
// @ts-ignore The production benchmark reader is a JS module with no declaration file.
import { readGL, readGPU } from "../../tools/bench-vs-threejs/harness/device-gpu.mjs";

interface Options {
  backend: "webgl2" | "webgpu";
  game: "bunker-zero" | "heatsink";
  source: "url" | "typed";
  key: boolean;
}
const bunker = BZ_LOOK[0]!;
const heat = CIRCUIT_LOOKS.grand;
const hangar = defineAuraAssets({
  hangar: { type: "texture", format: "hdr", url: BZ_HDRI_URL, hash: "sha256-7746637511161f1c30938c0fc5c8ea14f887866e97f4504bd3c5161335888b74" }
}).hangar;

function malformed() {
  return [{ url: " " }, { texture: {} }, { url: BZ_HDRI_URL, texture: hangar },
    { texture: hangar, reflectionUrl: BZ_HDRI_URL }, { url: BZ_HDRI_URL, reflectionUrl: "" }].map(input => {
    try { environments.hdri(input as never); }
    catch (error) { return (error as { code?: string }).code; }
    return "accepted";
  });
}

function pack(data: Uint32Array | Float32Array) {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(raw);
}

async function run({ backend, game, source, key }: Options) {
  const canvas = document.querySelector<HTMLCanvasElement>("#stage")!;
  const isBunker = game === "bunker-zero";
  const texture = isBunker ? hangar : HDRI_BY_ID[heat.hdri];
  const settings = {
    background: false as const,
    intensity: isBunker ? bunker.environmentIntensity * BZ_HDRI_GAIN : heat.environmentIntensity,
    rotation: isBunker ? 0 : heat.environmentRotationDeg * Math.PI / 180
  };
  const exposure = isBunker ? BZ_OUTPUT_EXPOSURE : 2 ** heat.exposureEv;
  const rig = scene().background("#000000")
    .camera(camera.perspective({ position: [0, 2, 5], target: [0, 0, 0], fov: 45, near: 0.1, far: 20 }))
    .add(lights.ambient({ intensity: 0 }))
    .add(source === "typed" ? environments.hdri({ ...settings, texture }) : environments.hdri({ ...settings, url: texture.url }))
    .add(primitives.box({ name: "grey", size: [1.6, 1.6, 1.6], material: material.pbr({
      color: "#808080", roughness: 1, metallic: 0
    }) }).position(-1, 0, 0).runtime({ id: "grey" }))
    .add(primitives.sphere({ name: "chrome", material: material.pbr({
      color: "#ffffff", roughness: 0.1, metallic: 1
    }) }).position(1, 0, 0).scale(0.8).runtime({ id: "chrome" }));
  // Recenter each game's key on the common cards. Heatsink's sun is behind
  // the cards, so the lit top face of the grey block matters here.
  if (key) rig.add(isBunker ? lights.spot({
    position: [0, 2, 3], target: [0, 0, 0], color: bunker.lamp.color, intensity: bunker.key.intensity,
    distance: bunker.key.distance, angle: bunker.key.angleDeg * Math.PI / 180, penumbra: bunker.key.penumbra, decay: 2
  }) : lights.directional({
    position: sunPosition(heat.key.elevationDeg, heat.key.azimuthDeg), target: [0, 0, 0],
    color: heat.key.color, intensity: heat.key.intensity
  }));
  const app = createAuraApp(canvas, {
    scene: rig, autoStart: false, pixelRatio: 1, resize: false,
    renderer: { backend, allowFallback: false, qualityProfile: "production",
      output: { toneMapping: "aces", exposure, dither: false } }
  });
  try {
    await app.ready();
    if (app.backend !== backend) throw new Error("Unexpected backend " + app.backend);
    const deadline = performance.now() + 30000;
    for (;;) {
      const report = app.diagnostics();
      const environment = report.renderer?.environment;
      if (environment?.iblPixelBacked) break;
      if (environment?.hdriStatus === "fallback" || performance.now() > deadline) {
        throw new Error("F1 HDRI unavailable " + JSON.stringify({ backend, game, source, key,
          environment: environment ?? null, rendererKeys: Object.keys(report.renderer ?? {}),
          errors: report.errors, warnings: report.renderer?.runtime?.warnings?.slice(0, 3) }));
      }
      await app.stepAsync(1 / 60);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    for (let i = 0; i < 3; i++) await app.stepAsync(1 / 60);
    const { width, height } = canvas;
    const frame = { width, height };
    app.requestFrameCapture!(frame, new Map([["grey", 1], ["chrome", 2], ["$background", 0]]));
    await app.stepAsync(1 / 60);
    const targets = app.getFrameCapture!(frame);
    if (targets.frame !== frame) throw new Error("Stale F1 capture");
    const planes: { ids: Uint32Array; radiance: Float32Array } = backend === "webgl2"
      ? readGL(targets.gpu, targets, width, height)
      : await readGPU(targets.gpu, targets, width, height);
    const gl = backend === "webgl2" ? canvas.getContext("webgl2") : null;
    const debug = gl?.getExtension("WEBGL_debug_renderer_info");
    if (gl && gl !== targets.gpu) throw new Error("Unexpected WebGL context");
    const adapter = gl && debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : "";
    const diag = app.diagnostics();
    return { width, height, adapter, url: texture.url, settings, exposure, errors: diag.errors.map(String),
      backed: diag.renderer?.environment?.iblPixelBacked, malformed: malformed(),
      ids: pack(planes.ids), rgb: pack(planes.radiance) };
  } finally { await app.disposeAsync(); }
}

declare global {
  interface Window { __field1?: typeof run }
}
window.__field1 = run;
