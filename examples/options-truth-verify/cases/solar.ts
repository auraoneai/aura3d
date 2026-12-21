/**
 * Row 26 verification cases (options-truth lane): the solar shader family and practical-light scaling.
 *
 *   solar-sun        a `material.solarSun` sphere inside a `material.solarCorona` shell plus a raw
 *                    `material.pbr({ shader: "solar-sun", coreColor, rimColor, noiseStrength, falloff })` sphere,
 *                    on a dark background.
 *   solar-practical  two identical emissive cubes, the left `practical: true`, the right not, under a night
 *                    time-of-day (hour 23) with `world.biome("night-city", { practicalScale })`. Needs the
 *                    biome lane flag, which `buildSolarCase` returns in `qualityRebuildFlags`.
 *
 * `buildSolarCase(id)` returns the scene plus the `createAuraApp` options the case needs; the route's main.ts mounts it.
 */
import { camera, lights, material, primitives, scene, world } from "@aura3d/engine";

export interface SolarCase {
  readonly scene: ReturnType<typeof scene>;
  /** Extra `qualityRebuild.flags` the case needs (empty when the defaults suffice). */
  readonly qualityRebuildFlags: readonly string[];
}

export const SOLAR_CASE_IDS = ["solar-sun", "solar-practical"] as const;

export function buildSolarCase(caseId: string): SolarCase {
  if (caseId === "solar-sun") {
    const s = scene()
      .background("#03040a")
      .camera(camera.perspective({ position: [0, 0.4, 6.2], target: [0, 0, 0], fov: 40 }))
      .add(primitives.sphere({ name: "sun core", position: [-1.3, 0, 0], size: 1.6, material: material.solarSun({ emissiveIntensity: 2.6 }) }))
      .add(primitives.sphere({ name: "sun corona", position: [-1.3, 0, 0], size: 2.5, material: material.solarCorona({ opacity: 0.4, falloff: 2.4 }) }))
      .add(primitives.sphere({
        name: "raw pbr solar tag",
        position: [1.6, 0, 0],
        size: 1.3,
        material: material.pbr({ shader: "solar-sun", coreColor: "#ffffff", rimColor: "#c81e00", noiseStrength: 0.45, falloff: 1.1, emissiveIntensity: 2 })
      }));
    return { scene: s, qualityRebuildFlags: [] };
  }
  if (caseId === "solar-practical") {
    const lamp = (name: string, x: number, practical: boolean) => primitives.box({
      name,
      position: [x, 0.6, 0],
      size: 1,
      material: material.pbr({ color: "#202028", emissive: "#ffb347", emissiveIntensity: 1.2, practical })
    });
    const s = scene()
      .background("#05060c")
      .camera(camera.perspective({ position: [0, 1.6, 5.5], target: [0, 0.5, 0], fov: 42 }))
      .add(world.biome("night-city", { practicalScale: 2 }))
      .add(world.timeOfDay({ hour: 23 }))
      .add(lights.ambient({ intensity: 0.15 }))
      .add(primitives.plane({ name: "floor", size: [10, 10], material: material.pbr({ color: "#15161c", roughness: 0.9 }) }))
      .add(lamp("practical lamp", -1.2, true))
      .add(lamp("plain lamp", 1.2, false));
    return { scene: s, qualityRebuildFlags: ["A3D_QR_WORLD_BIOME"] };
  }
  throw new Error(`unknown solar case "${caseId}" (expected ${SOLAR_CASE_IDS.join(" | ")})`);
}
