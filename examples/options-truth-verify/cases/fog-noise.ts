// Options-truth GPU verification: `atmosphere.volumetric.noise` (audit row 31 c). Needs a froxel tier
// (`renderer.quality: "high"` or "ultra"), so the case returns app options with it.
import { camera, effects, lights, primitives, scene, type AuraSceneBuilder } from "@aura3d/engine";

export function buildFogNoiseCase(caseId: string): { readonly scene: AuraSceneBuilder; readonly appOptions: Record<string, unknown> } {
  if (caseId !== "fog-noise" && caseId !== "fog-noise-off") throw new Error(`unknown fog case ${caseId}`);
  const noise = caseId === "fog-noise" ? { scale: 0.35, strength: 0.95, speed: 0 } : undefined;
  const world = scene().background("#0a0c10")
    .camera(camera.perspective({ position: [0, 2, 14], target: [0, 1.5, 0], fov: 55, near: 0.1, far: 80 }))
    .add(lights.directional({ name: "key", position: [4, 10, 6], target: [0, 0, 0], intensity: 2.5, color: "#fff2dc" }))
    .add(primitives.plane({ name: "floor", size: [60, 60], material: { color: "#30343a" } as never }))
    .add(primitives.box({ name: "pillar", size: [1, 6, 1], position: [0, 3, -8] }))
    // Dense height fog: the medium the noise modulates.
    .add(effects.fog({ mode: "height", density: 0.05, heightDensity: 0.12, heightFalloff: 0.25, color: "#9fb0c8", ...(noise ? { noise } : {}) }));
  return { scene: world, appOptions: { renderer: { quality: "ultra" } } };
}
