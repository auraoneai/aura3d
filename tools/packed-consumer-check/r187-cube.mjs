import { camera, createAuraApp, environments, material, primitives, scene } from "@aura3d/engine";

const world = scene()
  .background("#000000")
  .camera(camera.perspective({ position: [2, 2, 4], target: [0, 0, 0] }))
  .add(environments.none())
  .add(primitives.box({ material: material.basic({ color: "#d86a3a" }) }));
const app = createAuraApp("#app", {
  scene: world,
  renderer: { backend: "webgl2", allowFallback: false },
  autoStart: false
});
await app.ready();
await app.stepAsync(1 / 60);
document.documentElement.dataset.r187CubeReady = app.backend;
