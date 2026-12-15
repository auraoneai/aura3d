import {
  camera, effects, environments, game, geometry, lights, material, model, scene, type AuraVec3
} from "@aura3d/engine";
import { assets } from "./aura-assets";

// An automotive photo stage with an uninterrupted floor-to-wall sweep.
// Broad bounce light reveals the pigment. The two diffusers shape the roof and flank.
export const lightSetups = {
  daylight: {
    key: { position: [2.5, 7, 4] as AuraVec3, color: "#f4ece2", intensity: 0.95 },
    rim: { position: [-3.4, 4.3, -3.5] as AuraVec3, color: "#cbdcec", intensity: 1.1 },
    side: { position: [3.8, 3.4, 0.15] as AuraVec3, color: "#f2e8de", intensity: 1.75 }
  },
  tungsten: {
    key: { position: [-3.2, 4.8, 3.9] as AuraVec3, color: "#ffb576", intensity: 1.25 },
    rim: { position: [3.9, 3.7, -3.2] as AuraVec3, color: "#ffd7a8", intensity: 1.2 },
    side: { position: [3.35, 3.5, -1.2] as AuraVec3, color: "#f4a56f", intensity: 1.5 }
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
    name: "seamless graphite cyclorama", material: material.pbr({ color: "#1a1c20", roughness: 0.32, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.2, envMapIntensity: 0.55 }),
    receiveShadow: true, castShadow: false
  });
}

// Paint, glazing and alloy: the GLB carries clearcoat and the canopy's transmission + volume
// (thickness, attenuation, IOR). These overrides tune the reflectance for the studio.
const coupeMaterials = [
  { target: "Oxblood | clearcoated gloss paint", roughness: 0.3, metallic: 0.12, clearcoat: 1, clearcoatRoughness: 0.025, envMapIntensity: 1.45 },
  { target: "Wheel alloy | polished machined aluminum", roughness: 0.14, envMapIntensity: 1.6 },
  { target: "Canopy | smoked laminated glass", envMapIntensity: 1.5 }
];

export function buildStudio(position: AuraVec3) {
  const target = views.body.target;
  const wheel = views.wheel.target;
  return scene().background("#1d252d")
    .camera(camera.perspective({ position, target, fov, near: 0.035, far: 75 }))
    .add(environments.hdri({ name: "photography studio", texture: assets.studio, intensity: 0.5, rotation: 1.12, background: false }))
    .add(lights.hemisphere({ name: "studio bounce", skyColor: "#ded9d4", groundColor: "#6a5c60", intensity: 0.78 }))
    .add(studioSweep())
    .add(lights.key({ name: "studio key", target, shadow: { filter: "pcss", lightSize: 0.82, softness: 2, bias: 0.002, intensity: 0.92, contactHardening: true }, ...lightSetups.daylight.key }).runtime(game.runtimeNode("key")))
    .add(lights.rectArea({ name: "rear diffusion panel", width: 5.8, height: 2.2, target, ...lightSetups.daylight.rim }).runtime(game.runtimeNode("rim")))
    .add(lights.rectArea({ name: "long side softbox", target, width: 6.8, height: 2.7,
      ...lightSetups.daylight.side }).runtime(game.runtimeNode("side")))
    .add(lights.spot({ name: "backdrop wash", position: [-2, 3, -2.5], target: [-4.8, 1, -5.5],
      angle: 0.95, penumbra: 0.95, distance: 11, color: "#bbc4d0", intensity: 7 }))
    // A low, tight kicker into the front wheel well: rim spokes, lip and brake disc read in the wheel view.
    .add(lights.spot({ name: "wheel inspection kicker", position: [2.7, 0.55, 2.9], target: wheel,
      angle: 0.32, penumbra: 0.7, distance: 4.5, color: "#f3ece4", intensity: 9, shadow: false }))
    .add(model(assets.coupe, { name: "Vesper GT", scaleMode: "world", castShadow: true, receiveShadow: true, materialOverrides: coupeMaterials }))
    .add(effects.contactShadows({ length: 0.3, intensity: 0.92, steps: 12 }))
    .add(effects.ambientOcclusion({ name: "underbody and arch occlusion", intensity: 1.1, radius: 0.55, density: 0.85, falloff: 0.75 }))
    .add(effects.screenSpaceReflections({ name: "epoxy floor reflections", intensity: 1, roughness: 0.18, maxDistance: 6, thickness: 0.2 }))
    .add(effects.bloom({ name: "clearcoat highlight bloom", intensity: 0.34, threshold: 1.05, knee: 0.4, scatter: 0.65 }))
    .add(effects.colorGrade({ name: "filmic studio grade", contrast: 1.12, saturation: 1.06, vibrance: 0.12, shadows: [0.98, 0.99, 1.03], highlights: [1.02, 1.0, 0.98] }))
    .add(effects.vignette({ intensity: 0.2, smoothness: 0.6 }))
    .add(effects.antiAlias({ mode: "fxaa" }));
}
