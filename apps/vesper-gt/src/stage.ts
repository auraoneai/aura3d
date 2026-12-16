import {
  camera, effects, environments, game, geometry, lights, material, model, scene, type AuraVec3
} from "@aura3d/engine";
import { assets } from "./aura-assets";

// An automotive photo stage with an uninterrupted floor-to-wall sweep.
// Broad bounce light reveals the pigment. The two diffusers shape the roof and flank.
export const lightSetups = {
  daylight: {
    key: { position: [1.8, 8.6, 0.4] as AuraVec3, color: "#fff5e8", intensity: 1.32 },
    rim: { position: [-3.4, 3.8, -3.5] as AuraVec3, color: "#d6e9ff", intensity: 2.05 },
    side: { position: [4.2, 2.75, 0.35] as AuraVec3, color: "#f6efe8", intensity: 1.95 }
  },
  tungsten: {
    key: { position: [-2.4, 7.2, 1.4] as AuraVec3, color: "#ffb878", intensity: 1.48 },
    rim: { position: [3.8, 3.9, -3.4] as AuraVec3, color: "#ffe0b5", intensity: 2.05 },
    side: { position: [3.6, 2.9, -1.1] as AuraVec3, color: "#f5a468", intensity: 1.8 }
  }
};
export const views = {
  body: { yaw: 1.13, pitch: 0.105, target: [0, 0.56, 0] as AuraVec3, width: 5.1 },
  wheel: { yaw: 1.39, pitch: 0.11, target: [0.96, 0.38, 1.375] as AuraVec3, width: 1.65 }
};
export const fov = 25;
export function eye(yaw: number, pitch: number, distance: number, target: AuraVec3): AuraVec3 {
  const span = distance * Math.cos(pitch);
  return [target[0] + Math.sin(yaw) * span, target[1] + Math.sin(pitch) * distance, target[2] + Math.cos(yaw) * span];
}

// A single concave mesh avoids the visible joint between separate floor and wall planes.
function studioSweep() {
  const rings = [[0.001, -0.006, 0], [5, -0.006, 0]];
  for (let step = 1; step <= 20; step++) {
    const angle = step * Math.PI / 40;
    rings.push([5 + 3 * Math.sin(angle), 3 * (1 - Math.cos(angle)) - 0.006, angle]);
  }
  rings.push([8, 9, Math.PI / 2]);
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  const segments = 96;
  rings.forEach(([radius, height, slope], ring) => {
    for (let i = 0; i <= segments; i++) {
      const a = 2 * Math.PI * i / segments;
      const x = Math.sin(a), z = Math.cos(a);
      positions.push(radius * x, height, radius * z);
      normals.push(-Math.sin(slope) * x, Math.cos(slope), -Math.sin(slope) * z);
      if (ring && i) {
        const p = ring * (segments + 1) + i;
        indices.push(p - segments - 2, p - 1, p, p - segments - 2, p, p - segments - 1);
      }
    }
  });
  return geometry.custom(geometry.define({ positions: Float32Array.from(positions), normals: Float32Array.from(normals),
    indices: Uint16Array.from(indices) }), {
    name: "seamless graphite cyclorama", material: material.pbr({ color: "#111419", roughness: 0.24, metalness: 0.04, clearcoat: 0.32, clearcoatRoughness: 0.24, envMapIntensity: 0.45 }),
    receiveShadow: true, castShadow: false
  });
}

// Paint, glazing and alloy: the GLB carries clearcoat and the canopy's transmission + volume
// (thickness, attenuation, IOR). These overrides tune the reflectance for the studio.
const coupeMaterials = [
  { target: "Oxblood | clearcoated gloss paint", roughness: 0.21, metallic: 0.24, clearcoat: 1, clearcoatRoughness: 0.014, envMapIntensity: 1.85 },
  { target: "Wheel alloy | polished machined aluminum", roughness: 0.08, metallic: 0.96, envMapIntensity: 1.85 },
  { target: "Canopy | smoked laminated glass", roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.018, envMapIntensity: 1.75 }
];

export function buildStudio(position: AuraVec3) {
  const target = views.body.target;
  const wheel = views.wheel.target;
  return scene().background("#12171e")
    .camera(camera.perspective({ position, target, fov, near: 0.035, far: 75 }))
    .add(environments.hdri({ name: "photography studio", texture: assets.studio, intensity: 0.52, rotation: 1.12, background: false }))
    .add(lights.hemisphere({ name: "studio bounce", skyColor: "#d0d8e4", groundColor: "#2e2830", intensity: 0.48 }))
    .add(studioSweep())
    .add(lights.key({ name: "studio key", target, shadow: { filter: "pcss", lightSize: 0.46, softness: 1.4, bias: 0.0012, intensity: 0.98, contactHardening: true }, ...lightSetups.daylight.key }).runtime(game.runtimeNode("key")))
    .add(lights.rectArea({ name: "rear diffusion panel", width: 6.2, height: 2.1, target, ...lightSetups.daylight.rim }).runtime(game.runtimeNode("rim")))
    .add(lights.rectArea({ name: "long side softbox", target, width: 7.2, height: 2.4,
      ...lightSetups.daylight.side }).runtime(game.runtimeNode("side")))
    .add(lights.spot({ name: "backdrop wash", position: [-1.8, 3.2, -2.6], target: [-4.8, 1.2, -5.8],
      angle: 0.98, penumbra: 0.98, distance: 12, color: "#9eb4cf", intensity: 4.8 }))
    // A low, tight kicker into the front wheel well: rim spokes, lip and brake disc read in the wheel view.
    .add(lights.spot({ name: "wheel inspection kicker", position: [2.7, 0.55, 2.9], target: wheel,
      angle: 0.32, penumbra: 0.7, distance: 4.5, color: "#f6efe8", intensity: 9.8, shadow: false }))
    .add(model(assets.coupe, { name: "Vesper GT", scaleMode: "world", castShadow: true, receiveShadow: true, materialOverrides: coupeMaterials }))
    .add(effects.contactShadows({ length: 0.24, thickness: 0.07, intensity: 0.96, steps: 12 }))
    .add(effects.ambientOcclusion({ name: "underbody and arch occlusion", intensity: 1.22, radius: 0.52, density: 0.88, falloff: 0.76 }))
    .add(effects.screenSpaceReflections({ name: "epoxy floor reflections", intensity: 1, roughness: 0.14, maxDistance: 6.5, thickness: 0.18 }))
    .add(effects.bloom({ name: "clearcoat highlight bloom", intensity: 0.26, threshold: 1.18, knee: 0.35, scatter: 0.62, antiBlowout: true }))
    .add(effects.colorGrade({ name: "filmic studio grade", contrast: 1.16, saturation: 1.1, vibrance: 0.15, shadows: [0.95, 0.97, 1.04], highlights: [1.03, 1.01, 0.97] }))
    .add(effects.vignette({ intensity: 0.22, smoothness: 0.65 }))
    .add(effects.antiAlias({ mode: "fxaa" }));
}
