import {
  camera, effects, environments, game, geometry, lights, material, model, scene, surfaces, type AuraVec3
} from "@aura3d/engine";
import { assets } from "./aura-assets";

// An automotive photo stage with an uninterrupted floor-to-wall sweep.
// Broad bounce light reveals the pigment. The two diffusers shape the roof and flank.
export const lightSetups = {
  daylight: {
    key: { position: [2.2, 9.0, 1.4] as AuraVec3, color: "#f6f9ff", intensity: 1.26 },
    rim: { position: [-3.4, 5.2, -3.4] as AuraVec3, color: "#cfe3ff", intensity: 0.98 },
    side: { position: [4.8, 4.6, 1.2] as AuraVec3, color: "#f0f5fc", intensity: 1.02 },
    bounce: { skyColor: "#d6e2f2", groundColor: "#463c46", intensity: 0.6 },
    wash: { color: "#8faad0", intensity: 1.65 },
    kicker: { color: "#eef3fa", intensity: 2.75 }
  },
  tungsten: {
    key: { position: [1.6, 8.2, 1.6] as AuraVec3, color: "#ffb164", intensity: 1.34 },
    rim: { position: [-3.0, 5.1, -3.5] as AuraVec3, color: "#ffd396", intensity: 1.04 },
    side: { position: [4.6, 4.5, 0.6] as AuraVec3, color: "#f79f54", intensity: 1.05 },
    bounce: { skyColor: "#f0c592", groundColor: "#4c3224", intensity: 0.62 },
    wash: { color: "#d49052", intensity: 1.7 },
    kicker: { color: "#ffca8a", intensity: 2.85 }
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
    name: "seamless graphite cyclorama", material: material.pbr({ color: "#181d26", roughness: 0.31, metalness: 0.04, clearcoat: 0.22, clearcoatRoughness: 0.34, envMapIntensity: 0.34 }),
    receiveShadow: true, castShadow: false
  });
}

// Paint, glazing, optical ruby prism tail-lamps and alloy: the GLB carries clearcoat and the
// canopy's transmission + volume (thickness, attenuation, IOR). These overrides keep studio
// exposure (1.04) at 0% clipped white while sharpening wet-lacquer depth and jewel tail-lenses.
const coupeMaterials = [
  { target: "Oxblood | clearcoated gloss paint", roughness: 0.24, metallic: 0.1, clearcoat: 1, clearcoatRoughness: 0.044, envMapIntensity: 0.94 },
  { target: "Wheel alloy | polished machined aluminum", roughness: 0.16, metallic: 0.92, envMapIntensity: 0.9 },
  { target: "Canopy | smoked laminated glass", color: "#151b26", colorMode: "replace" as const, roughness: 0.04, clearcoat: 0.95, clearcoatRoughness: 0.045, transmission: 0.2, envMapIntensity: 0.68 },
  { target: "Taillamp | ruby lens", color: "#b8121c", colorMode: "replace" as const, emissive: "#d91624", emissiveIntensity: 1.18, roughness: 0.07, clearcoat: 1, clearcoatRoughness: 0.032, envMapIntensity: 1.05 },
  { target: "Headlamp | amber LED lens", roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.03, emissive: "#ffae42", emissiveIntensity: 0.85, envMapIntensity: 1.05 }
];

/** Optional dual GLSL/WGSL optical lens, wet-lacquer, and calibrated studio anamorphic specs (0% clipped white). */
export function createVesperStudioShaderSpecs() {
  return {
    tailLens: surfaces.prismLens({ color: "#d91624", emissiveIntensity: 1.25, facetScale: 34 }),
    wetLacquer: surfaces.wetCarPaint({ color: "#6e1118", rainBeads: 0.0, roadSpray: 0.0, flakes: true, clearcoat: 1.0 }),
    anamorphic: effects.anamorphicFlare({ threshold: 1.55, intensity: 0.18, streakLength: 0.36, antiFirefly: true })
  };
}

export function buildStudio(position: AuraVec3) {
  const target = views.body.target;
  const wheel = views.wheel.target;
  return scene().background("#12171e")
    .camera(camera.perspective({ position, target, fov, near: 0.035, far: 75 }))
    .add(environments.hdri({ name: "photography studio", texture: assets.studio, intensity: 0.44, rotation: 1.12, background: false }))
    .add(lights.hemisphere({ name: "studio bounce", ...lightSetups.daylight.bounce }).runtime(game.runtimeNode("bounce")))
    .add(studioSweep())
    .add(lights.key({ name: "studio key", target, shadow: { filter: "pcss", lightSize: 0.46, softness: 1.4, bias: 0.0012, intensity: 0.98, contactHardening: true }, ...lightSetups.daylight.key }).runtime(game.runtimeNode("key")))
    .add(lights.rectArea({ name: "rear diffusion panel", width: 5.8, height: 1.8, target, ...lightSetups.daylight.rim }).runtime(game.runtimeNode("rim")))
    .add(lights.rectArea({ name: "long side softbox", target, width: 7.0, height: 2.0,
      ...lightSetups.daylight.side }).runtime(game.runtimeNode("side")))
    .add(lights.spot({ name: "backdrop wash", position: [-1.4, 3.6, -2.0], target: [-4.8, 1.8, -5.8],
      angle: 1.15, penumbra: 1, distance: 13, ...lightSetups.daylight.wash }).runtime(game.runtimeNode("wash")))
    // A low, tight kicker into the front wheel well: rim spokes, lip and brake disc read in the wheel view.
    .add(lights.spot({ name: "wheel inspection kicker", position: [2.5, 0.58, 2.5], target: wheel,
      angle: 0.28, penumbra: 0.88, distance: 4.5, ...lightSetups.daylight.kicker, shadow: false }).runtime(game.runtimeNode("kicker")))
    .add(model(assets.coupe, { name: "Vesper GT", scaleMode: "world", castShadow: true, receiveShadow: true, materialOverrides: coupeMaterials }))
    .add(effects.contactShadows({ length: 0.24, thickness: 0.07, intensity: 0.96, steps: 12 }))
    .add(effects.ambientOcclusion({ name: "underbody and arch occlusion", intensity: 1.16, radius: 0.52, density: 0.88, falloff: 0.76 }))
    .add(effects.screenSpaceReflections({ name: "epoxy floor reflections", intensity: 0.68, roughness: 0.18, maxDistance: 6.5, thickness: 0.18 }))
    .add(effects.bloom({ name: "clearcoat highlight bloom", intensity: 0.12, threshold: 1.55, knee: 0.35, scatter: 0.55, antiBlowout: true }))
    .add(effects.colorGrade({ name: "filmic studio grade", contrast: 1.07, saturation: 1.12, vibrance: 0.16, shadows: [0.96, 0.97, 1.02], highlights: [1.0, 1.0, 0.99] }))
    .add(effects.vignette({ intensity: 0.22, smoothness: 0.65 }))
    .add(effects.antiAlias({ mode: "fxaa" }));
}
