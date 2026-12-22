/**
 * GPU verification route for the materials lane (gap rows 14-17).
 *
 *   ?case=<id>&backend=webgl2|webgpu
 *
 * Each physical-extension case is a row of spheres under the studio HDRI (`hdri/studio_small_08_1k.hdr`, copied next to
 * the page by vite.config.ts) with one key light, in front of a black-and-white striped backdrop so refraction is
 * readable. The leftmost sphere is the control (same material without the extension); the others sweep the extension's
 * main parameter left to right. TSL cases come from ./tslCases.ts.
 *
 * This module holds the scene builders only (no DOM), so tests can mount every case on recording devices.
 */
import { camera, effects, environments, lights, material, primitives, scene, texture, type AuraApp } from "@aura3d/engine";

export type SceneBuilder = ReturnType<typeof scene>;
type PbrOptions = Parameters<typeof material.pbr>[0];

export interface VerifyCase {
  readonly id: string;
  readonly note: string;
  readonly build: () => SceneBuilder;
  /** Extra renderer options (the deferred cases select the native deferred drawing path). */
  readonly renderer?: Record<string, unknown>;
  /** Runtime setup after `app.ready()` (caller-owned GPU data such as a light-probe grid); returns its disposer. */
  readonly setup?: (app: AuraApp) => () => void;
}

const SPACING = 1.15;

/** Studio HDRI, key light, camera and a striped backdrop 1.6 units behind the sphere row. */
function stage(): SceneBuilder {
  let built = scene()
    .add(environments.hdri({ url: "hdri/studio_small_08_1k.hdr", intensity: 1, background: false }))
    .add(lights.directional({ name: "key", position: [3, 4, 5], target: [0, 0, 0], intensity: 2.2 }))
    .camera(camera.perspective({ position: [0, 0.35, 6.2], target: [0, 0.1, 0], fov: 42 }));
  built = built.add(primitives.box({ name: "backdrop", size: [9, 4.4, 0.05], position: [0, 0.5, -1.6], material: material.pbr({ color: "#f2f2f2", roughness: 0.9 }) }));
  for (let stripe = 0; stripe < 24; stripe += 1) {
    built = built.add(primitives.box({ name: `stripe-${stripe}`, size: [0.16, 4.4, 0.02], position: [-4.3 + stripe * 0.38, 0.5, -1.56], material: material.pbr({ color: "#0b0b0b", roughness: 0.9 }) }));
  }
  return built.add(primitives.box({ name: "floor", size: [9, 0.05, 4], position: [0, -0.62, 0], material: material.pbr({ color: "#5b6270", roughness: 0.7 }) }));
}

/** `stage()` plus one sphere per material, left to right, centred on x = 0. */
function row(materials: readonly PbrOptions[], names: readonly string[] = []): SceneBuilder {
  let built = stage();
  const start = -((materials.length - 1) * SPACING) / 2;
  materials.forEach((options, index) => {
    built = built.add(primitives.sphere({ name: names[index] ?? `sphere-${index}`, position: [start + index * SPACING, 0, 0], material: material.pbr(options) }));
  });
  return built;
}

/**
 * The deferred drawing path refuses temporal postprocessing (the default 6.x TAA), so the deferred cases turn
 * anti-aliasing off; the native deferred pass then serves the opaque draws.
 */
const deferred = (built: SceneBuilder): SceneBuilder => built.add(effects.antiAlias({ mode: "off" }));

/** A 64 x 64 RGBA8 texture filled by `texel(u, v)` (u, v in 0..1). */
function pattern(texel: (u: number, v: number) => readonly [number, number, number, number]) {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) data.set(texel(x / (size - 1), y / (size - 1)), (y * size + x) * 4);
  return texture.data({ width: size, height: size, data });
}
/** Eight vertical bands alternating 255 / 0 in every channel. */
const bands = () => pattern((u) => { const on = Math.floor(u * 8) % 2 === 0 ? 255 : 0; return [on, on, on, on]; });

const glass = (extra: PbrOptions = {}): PbrOptions => ({ color: "#ffffff", roughness: 0.02, transmission: 1, thickness: 0.8, ior: 1.5, ...extra });

/** The physical-extension cases (gap rows 14 and 15) and the WebGPU deferred-path cases. */
export const EXTENSION_CASES: readonly VerifyCase[] = [
  // Row 14: KHR_materials_transmission / _volume / _dispersion.
  { id: "transmission", note: "transmission roughness 0, 0.2, 0.45, 0.7 (+ opaque control at left)",
    build: () => row([{ color: "#ffffff", roughness: 0.02 }, glass(), glass({ roughness: 0.2 }), glass({ roughness: 0.45 }), glass({ roughness: 0.7 })]) },
  { id: "volume", note: "clear glass control, then attenuationColor #ff5a1c at attenuationDistance 2, 0.8, 0.3 (thickness 1)",
    build: () => row([glass(), ...[2, 0.8, 0.3].map((attenuationDistance) => glass({ thickness: 1, attenuationColor: "#ff5a1c", attenuationDistance }))]) },
  { id: "dispersion", note: "dispersion 0, 2, 6, 12 (ior 1.6, thickness 1.2)",
    build: () => row([0, 2, 6, 12].map((dispersion) => glass({ ior: 1.6, thickness: 1.2, dispersion }))) },
  { id: "transmission-maps", note: "transmissionMap and thicknessMap with 8 vertical bands (left: transmissionMap, right: thicknessMap with red attenuation)",
    build: () => row([glass({ transmissionMap: bands() }), glass({ thickness: 1, attenuationColor: "#ff2020", attenuationDistance: 0.3, thicknessMap: bands() })]) },
  { id: "diffuse-transmission-volume", note: "backlit leaves: diffuseTransmission 1 (control, no volume), then into a volume with attenuationColor #2a8a1c at thickness 0.2, 0.6, 1.5",
    build: () => row([
      { color: "#7bc45a", roughness: 0.7, diffuseTransmission: 1, diffuseTransmissionColor: [1, 1, 1] as const },
      ...[0.2, 0.6, 1.5].map((thickness) => ({ color: "#7bc45a", roughness: 0.7, diffuseTransmission: 1, diffuseTransmissionColor: [1, 1, 1] as const, thickness, attenuationColor: "#2a8a1c", attenuationDistance: 0.4 }))
    ]).add(lights.directional({ name: "back", position: [0, 1, -6], target: [0, 0, 0], intensity: 3 })) },
  // Row 15: coat extensions.
  { id: "clearcoat", note: "rough red base: clearcoat 0 (control), then 1 at clearcoatRoughness 0.02, 0.25, 0.6",
    build: () => row([{ color: "#a01818", roughness: 0.75 }, ...[0.02, 0.25, 0.6].map((clearcoatRoughness) => ({ color: "#a01818", roughness: 0.75, clearcoat: 1, clearcoatRoughness }))]) },
  { id: "sheen", note: "dark blue rough base: sheen 0 (control), then sheenColor #ffd0f0 at sheenRoughness 0.2, 0.5, 0.9",
    build: () => row([{ color: "#0e1430", roughness: 0.9 }, ...[0.2, 0.5, 0.9].map((sheenRoughness) => ({ color: "#0e1430", roughness: 0.9, sheen: 1, sheenColor: "#ffd0f0", sheenRoughness }))]) },
  { id: "iridescence", note: "grey metal: iridescence 0 (control), then film thickness 250, 450, 650 nm (ior 1.3)",
    build: () => row([{ color: "#b0b0b0", metalness: 1, roughness: 0.2 }, ...[250, 450, 650].map((t) => ({ color: "#b0b0b0", metalness: 1, roughness: 0.2, iridescence: 1, iridescenceIOR: 1.3, iridescenceThicknessRange: [t, t] as [number, number] }))]) },
  { id: "anisotropy", note: "brushed metal: anisotropy 0 (control), 0.9 at rotation 0, 0.9 at rotation 90 degrees",
    build: () => row([{ color: "#c8c8c8", metalness: 1, roughness: 0.3 }, { color: "#c8c8c8", metalness: 1, roughness: 0.3, anisotropy: 0.9, anisotropyRotation: 0 }, { color: "#c8c8c8", metalness: 1, roughness: 0.3, anisotropy: 0.9, anisotropyRotation: Math.PI / 2 }]) },
  { id: "specular", note: "black dielectric: default (control), specularIntensity 0, specularColor #ff2020, ior 2.4",
    build: () => row([{ color: "#060606", roughness: 0.18 }, { color: "#060606", roughness: 0.18, specularIntensity: 0 }, { color: "#060606", roughness: 0.18, specularColor: "#ff2020" }, { color: "#060606", roughness: 0.18, ior: 2.4 }]) },
  { id: "diffuse-roughness", note: "orange clay: diffuseRoughness 0 (Lambert control), 0.5, 1 (energy-preserving Oren-Nayar)",
    build: () => row([0, 0.5, 1].map((diffuseRoughness) => ({ color: "#d07a3a", roughness: 1, diffuseRoughness }))) },
  { id: "coat-maps", note: "8-band masks: clearcoatMap, clearcoatRoughnessMap, sheenColorMap, sheenRoughnessMap",
    build: () => row([
      { color: "#a01818", roughness: 0.75, clearcoat: 1, clearcoatRoughness: 0.02, clearcoatMap: bands() },
      { color: "#a01818", roughness: 0.75, clearcoat: 1, clearcoatRoughness: 1, clearcoatRoughnessMap: pattern((u) => { const on = Math.floor(u * 8) % 2 === 0 ? 0 : 255; return [on, on, on, 255]; }) },
      { color: "#0e1430", roughness: 0.9, sheen: 1, sheenColor: "#ffd0f0", sheenRoughness: 0.4, sheenColorMap: bands() },
      { color: "#0e1430", roughness: 0.9, sheen: 1, sheenColor: "#ffd0f0", sheenRoughness: 1, sheenRoughnessMap: bands() }
    ]) },
  { id: "film-aniso-specular-maps", note: "8-band masks: iridescenceMap, iridescenceThicknessMap, anisotropyMap (rotation from RG), specularIntensityMap, specularColorMap",
    build: () => row([
      { color: "#b0b0b0", metalness: 1, roughness: 0.2, iridescence: 1, iridescenceIOR: 1.3, iridescenceThicknessRange: [400, 400], iridescenceMap: bands() },
      { color: "#b0b0b0", metalness: 1, roughness: 0.2, iridescence: 1, iridescenceIOR: 1.3, iridescenceThicknessRange: [150, 650], iridescenceThicknessMap: pattern((u) => { const g = Math.round(u * 255); return [0, g, 0, 255]; }) },
      // RG (1, 0.5) is direction +x, (0.5, 1) is +y: left half streaks one way, right half the other; B = strength 1.
      { color: "#c8c8c8", metalness: 1, roughness: 0.3, anisotropy: 1, anisotropyMap: pattern((u) => u < 0.5 ? [255, 128, 255, 255] : [128, 255, 255, 255]) },
      { color: "#060606", roughness: 0.18, specularIntensityMap: bands() },
      { color: "#060606", roughness: 0.18, specularColor: "#ffffff", specularColorMap: pattern((u) => Math.floor(u * 8) % 2 === 0 ? [255, 32, 32, 255] : [32, 32, 255, 255]) }
    ]) },
  { id: "packed-lobe-maps", note: "every material.pbr map at once (7 core + 12 extension maps, all distinct textures): over the WebGL2 16-unit budget, so the extension maps draw through GPU-packed lobe texture arrays; control at left uses clearcoatMap only",
    build: () => {
      const heavy = (): PbrOptions => ({
        color: "#d08040", roughness: 0.5, metalness: 0.2, diffuseRoughness: 0.5,
        clearcoat: 1, clearcoatRoughness: 0.1, sheen: 1, sheenColor: "#ffd0f0", sheenRoughness: 0.5,
        iridescence: 1, iridescenceIOR: 1.3, iridescenceThicknessRange: [200, 600], anisotropy: 0.6,
        specularColor: "#ffffff", transmission: 0.5, thickness: 0.5,
        texture: pattern((u, v) => [200 + Math.round(55 * u), 140, 90 + Math.round(100 * v), 255]),
        normal: pattern(() => [128, 128, 255, 255]), roughnessMap: bands(), metalnessMap: bands(), occlusionMap: pattern(() => [255, 255, 255, 255]),
        emissiveMap: pattern(() => [0, 0, 0, 255]), diffuseRoughnessMap: bands(),
        clearcoatMap: bands(), clearcoatRoughnessMap: bands(), clearcoatNormalMap: pattern(() => [128, 128, 255, 255]),
        sheenColorMap: bands(), sheenRoughnessMap: bands(), iridescenceMap: bands(), iridescenceThicknessMap: bands(),
        anisotropyMap: pattern(() => [255, 128, 255, 255]), specularIntensityMap: bands(), specularColorMap: bands(),
        transmissionMap: bands(), thicknessMap: bands()
      });
      return row([{ color: "#d08040", roughness: 0.5, clearcoat: 1, clearcoatRoughness: 0.1, clearcoatMap: bands() }, heavy(), heavy()]);
    } },
  // WebGPU native deferred path (the deferred lane commit): factor iridescence, glass over a deferred opaque pass, diffuse roughness.
  { id: "deferred-iridescence", note: "WebGPU deferred: iridescence 0 (control) and 1 at 250-650 nm (metal)",
    renderer: { drawingPath: { mode: "deferred", allowFallback: false } },
    build: () => deferred(row([{ color: "#b0b0b0", metalness: 1, roughness: 0.25 }, { color: "#b0b0b0", metalness: 1, roughness: 0.25, iridescence: 1, iridescenceIOR: 1.3, iridescenceThicknessRange: [100, 400] }])) },
  { id: "deferred-glass", note: "WebGPU deferred opaque pass + forward glass (transmission 1, roughness 0.05, thickness 0.5)",
    renderer: { drawingPath: { mode: "deferred", allowFallback: false } },
    build: () => deferred(row([{ color: "#ffffff", roughness: 0.05 }, glass({ roughness: 0.05, thickness: 0.5 })])) },
  { id: "deferred-hybrid-lobes", note: "WebGPU deferred hybrid: plain, clearcoat, anisotropic and sheen spheres in one deferred frame",
    renderer: { drawingPath: { mode: "deferred", allowFallback: false } },
    build: () => deferred(row([{ color: "#a01818", roughness: 0.75 }, { color: "#a01818", roughness: 0.75, clearcoat: 1, clearcoatRoughness: 0.03 },
      { color: "#c8c8c8", metalness: 1, roughness: 0.3, anisotropy: 0.9 }, { color: "#0e1430", roughness: 0.9, sheen: 1, sheenColor: "#ffd0f0", sheenRoughness: 0.4 }])) },
  { id: "deferred-taa", note: "WebGPU deferred with TAA: a row of spheres and a rotating box",
    renderer: { drawingPath: { mode: "deferred", allowFallback: false } },
    build: () => row([{ color: "#d07a3a", roughness: 0.6 }, { color: "#b0b0b0", metalness: 1, roughness: 0.3 }])
      .add(primitives.box({ name: "spinner", size: [0.6, 0.6, 0.6], position: [0, 1.15, 0], material: material.pbr({ color: "#3a7ad0", roughness: 0.4 }) }).animate({ clip: "spin", speed: 1 }))
      .add(effects.antiAlias({ mode: "taa" })) },
  { id: "deferred-diffuse-roughness", note: "WebGPU deferred: diffuseRoughness 0 and 1, translated spheres",
    renderer: { drawingPath: { mode: "deferred", allowFallback: false } },
    build: () => deferred(row([0, 1].map((diffuseRoughness) => ({ color: "#d07a3a", roughness: 1, diffuseRoughness })))) },
];

