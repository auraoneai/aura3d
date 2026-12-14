/** Small independent ESM roots, bundled one at a time. Never dispatch on a runtime flag:
 * that would charge all consumers for the union of their import graphs. */
export const profiles = ["cube", "pbr", "gltf", "hdr", "post", "physics", "compute"] as const;
export type Profile = typeof profiles[number];
export const base = "/wp04/";
export const solver = "@dimforge/rapier3d-compat";
export const solverVersion = "0.20.0";
export const meshoptModule = "aura-decoders/meshopt/meshopt_decoder.mjs";
export const geometry = "meshopt-spheres.glb";
export const geometrySha256 = "83369ae6a5bc7710f2ced5404e18dcc5347fff2b058541bdf1340769109f48d9";
export const environment = "studio_small_08_1k.hdr";

export function auraConsumer(profile: Profile): string {
  const gpu = profile === "compute";
  const camera = profile === "gltf" ? "[0, 0, 4]" : "[2, 2, 4]";
  const backend = gpu ? "webgpu" : "webgl2";
  const mesh = profile === "gltf"
    ? `model(defineModelAssets({ subject: { url: new URL("dist/${geometry}", location.href).href, sha256: "${geometrySha256}" } }, { license: "MIT, Aura3D test fixture" }).refs.subject, { name: "subject" })`
    : `primitives.box({ name: "subject", castShadow: ${profile === "pbr"}, material: material.${profile === "pbr" || profile === "hdr" ? 'pbr({ color: "#d86a3a", roughness: 0.45, metalness: 0.3 })' : 'basic({ color: "#d86a3a" })'} }).runtime({ id: "subject" })`;
  const setup = {
    cube: "world.add(environments.none());",
    pbr: `world.add(lights.directional({ name: "sun", position: [5, 8, 4], intensity: 2,
  shadow: { mapSize: 1024, filter: "pcf", fit: { center: [0, 0, 0], extent: 6, depth: 30 } } }))
  .add(primitives.plane({ size: [8, 1, 8], receiveShadow: true, material: material.pbr({ color: "#888888" }) }).position(0, -0.5, 0));`,
    gltf: 'world.add(lights.ambient({ intensity: 2 }));',
    hdr: `world.add(environments.hdri({ url: new URL("dist/${environment}", location.href).href, intensity: 1, background: false }));`,
    post: 'world.add(effects.bloom({ intensity: 0.35, threshold: 0.2, radius: 0.6 }));',
    physics: `await preloadPhysics();
const simulation = physics.world({ gravity: [0, -9.81, 0], fixedDelta: 1 / 60 });
const body = simulation.createBody({ type: "dynamic", shape: physics.box(0.5, 0.5, 0.5), position: [0, 1, 0] });
for (let i = 0; i < 24; i++) simulation.step(1 / 60);
if (!(body.position[1] > 0 && body.position[1] < 0.5)) throw Error("Physics integration failed");`,
    compute: ""
  }[profile];
  const check = {
    cube: "",
    pbr: 'if (!app.diagnostics().renderer.shadows?.mapSampled) throw Error("No active shadow map");',
    gltf: "", // the browser verifies orange subject pixels and the real decoder request
    hdr: `for (let n = 0; n < 240 && app.diagnostics().renderer.environment.hdriStatus === "pending"; n++) {
  await new Promise(requestAnimationFrame);
  await app.stepAsync(1 / 60);
}
const env = app.diagnostics().renderer.environment;
if (env.hdriStatus !== "ready" || !env.iblPixelBacked) throw Error("HDRI fallback");`,
    post: 'if (!app.diagnostics().renderer.bloom.rendered) throw Error("No bloom pass");',
    physics: "app.nodes.require('subject').setPosition(...body.position);",
    compute: `if (!app.compute.available) throw Error("Missing compute");
const pipeline = app.compute.pipeline({
  wgsl: "@group(0) @binding(0) var<storage, read_write> values: array<u32>; @compute @workgroup_size(1) fn main() { values[0] = 37u; }",
  bindings: [{ binding: 0, type: "storage" }], workgroupSize: [1]
});
const output = app.compute.buffer({ size: 4 });
app.compute.dispatch({ pipeline, bindings: { 0: output }, workgroups: [1] });
await app.compute.idle();
if (new Uint32Array(await output.read())[0] !== 37) throw Error("Bad compute readback");`
  }[profile];
  return `import { camera, createAuraApp, defineModelAssets, effects, environments, lights, material, model, physics, preloadPhysics, primitives, scene } from "@aura3d/engine";
const world = scene().background("#000000")
  .camera(camera.perspective({ position: ${camera}, target: [0, 0, 0], fov: 45 }))
  .add(${mesh});
${setup}
const app = createAuraApp("#app", { scene: world, renderer: { backend: "${backend}", allowFallback: false },
  autoStart: false, effects: false, pixelRatio: 1 });
await app.ready();
${profile === "physics" ? check : ""}
await app.stepAsync(1 / 60);
${profile === "physics" ? "" : check}
if (app.diagnostics().errors.length) throw Error(JSON.stringify(app.diagnostics().errors));
document.documentElement.dataset.r187CubeReady = app.backend;
`;
}
