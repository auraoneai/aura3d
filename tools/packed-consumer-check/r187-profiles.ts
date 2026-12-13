const mount = `
const app = createAuraApp("#app", {
  scene: world, autoStart: false, renderer: { backend, allowFallback: false }
});
await app.ready();
await app.stepAsync(1 / 60);
`;

const scene = `
const world = scene().background("#000000")
  .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] }));
`;

const box = `world.add(primitives.box({ material: material.pbr({ color: "#d86a3a", roughness: 0.5 }) }));`;

export const wp04Profiles = {
  "pbr-shadows": {
    source: `
import { camera, createAuraApp, environments, lights, material, primitives, scene } from "@aura3d/engine";
const backend = "webgl2";
${scene}
${box}
world.add(environments.none())
  .add(lights.directional({ position: [2, 4, 3], intensity: 2, shadow: true }))
  .add(primitives.box({ size: [4, 0.2, 4], material: material.pbr({ color: "#aaaaaa" }) }).position(0, -0.7, 0));
${mount}`,
    assets: [],
  },
  "gltf-decoder": {
    source: `
import { camera, createAuraApp, model, scene } from "@aura3d/engine";
const backend = "webgl2";
${scene}
world.add(model(model.unverifiedUrl("/fixtures/draco-spheres.glb")));
${mount}`,
    assets: [
      "tests/fixtures/gltf/draco-spheres.glb",
      "packages/assets/vendor/draco/draco_decoder.js",
      "packages/assets/vendor/draco/draco_decoder.wasm",
    ],
  },
  "hdr-environment": {
    source: `
import { camera, createAuraApp, environments, material, primitives, scene } from "@aura3d/engine";
const backend = "webgl2";
${scene}
${box}
world.add(environments.hdri({ url: "/hdri/kloppenheim_02_1k.hdr", background: false }));
${mount}`,
    assets: ["public/hdri/kloppenheim_02_1k.hdr"],
  },
  postprocessing: {
    source: `
import { camera, createAuraApp, effects, lights, material, primitives, scene } from "@aura3d/engine";
const backend = "webgl2";
${scene}
${box}
world.add(lights.directional({ position: [2, 4, 3], intensity: 4 }))
  .add(effects.bloom({ intensity: 0.5, threshold: 0.5 }));
${mount}`,
    assets: [],
  },
  "physics-game": {
    source: `
import { camera, createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";
import { PhysicsWorld, Shape, ensurePhysics } from "@aura3d/engine/physics";
const backend = "webgl2";
await ensurePhysics();
const physics = new PhysicsWorld({ gravity: [0, -9.81, 0] });
const body = physics.createRigidBody({ position: [0, 0.5, 0] });
physics.createCollider(body, { shape: Shape.box(0.5, 0.5, 0.5) });
physics.step(1 / 60);
${scene}
world.add(primitives.box({ material: material.pbr({ color: "#d86a3a" }) }).position(...body.position))
  .add(lights.directional({ position: [2, 4, 3], intensity: 2 }));
${mount}`,
    assets: [],
  },
  "webgpu-compute": {
    source: `
import { camera, createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";
const backend = "webgpu";
${scene}
${box}
world.add(lights.directional({ position: [2, 4, 3], intensity: 2 }));
${mount}
const pipeline = app.compute.pipeline({
  wgsl: "@group(0) @binding(0) var<storage, read_write> values: array<u32>; @compute @workgroup_size(1) fn main() { values[0] = 37u; }",
  bindings: [{ binding: 0, type: "storage" }], workgroupSize: [1]
});
const buffer = app.compute.buffer({ size: 4 });
app.compute.dispatch({ pipeline, bindings: { 0: buffer }, workgroups: [1] });
await app.compute.idle();
if (new Uint32Array(await buffer.read())[0] !== 37) throw new Error("Compute verification failed");
`,
    assets: [],
  },
};
