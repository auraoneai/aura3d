import { camera, createAuraApp, defineAuraAssets, defineModelAssets, effects, environments, interactions, lights, material, model, primitives, scene } from "@aura3d/engine";
import type { SceneHandle } from "../../shared/glue";
import { SHA256 } from "./assets.generated";

export async function start(canvas: HTMLCanvasElement): Promise<SceneHandle> {
  const assets = defineModelAssets({ truck: { url: "/model.glb", sha256: SHA256.truck } }, { license: "CC-BY 4.0, Cesium" });
  // Equal environment with the three.js arm: the HDRI has to be an asset ref. The earlier plain `{ type, format, url }` object (cast
  // with `as never`) is not one, so the engine never fetched env.hdr and lit the scene with its procedural studio fallback instead.
  const env = defineAuraAssets({ studio: { type: "texture", format: "hdr", url: "/env.hdr", metadata: { license: "CC0 1.0, Poly Haven studio_small_08 (1k)" } } });
  const app = createAuraApp(canvas, {
    autoStart: false,
    effects: false,
    resize: false,
    pixelRatio: 1,
    lighting: { shadowAutoUpdate: false },
    output: { toneMapping: "aces" },
    scene: scene()
      .background("#1a1d24")
      .camera(camera.orbit({ fov: 40, near: 0.1, far: 100, position: [4.5, 2.2, 5.5], target: [0, 0.8, 0] }))
      // Equal inputs with the three.js arm (scene.environmentIntensity 0.7, DirectionalLight 1.1, a 1024 shadow map over a box of half
      // side 6 and far plane 30, PCF, UnrealBloomPass threshold 1). The earlier values here (environment 1, sun 2.5, threshold 0.85,
      // `shadow: true`) were tuned by eye; any brightness gap that remains with equal inputs is a library difference and is reported.
      .add(environments.hdri({ name: "env", intensity: 0.7, background: false, texture: env.studio }))
      .add(lights.directional({ color: "#fff4e0", intensity: 1.1, position: [5, 8, 4], shadow: { mapSize: 1024, filter: "pcf", fit: { center: [0, 0, 0], extent: 6, depth: 30 } } }))
      .add(primitives.plane({ name: "ground", size: [30, 1, 30], material: material.pbr({ color: "#2b2f38", roughness: 0.9 }) }))
      .add(model(assets.refs.truck, { name: "truck", targetHeight: 2, castShadow: true }))
      .add(effects.bloom({ intensity: 0.35, threshold: 1, radius: 0.6 }))
      .add(interactions.orbit({ target: "truck" }))
  });
  await app.ready();
  return { frame(dt) { app.step(dt); } };
}
