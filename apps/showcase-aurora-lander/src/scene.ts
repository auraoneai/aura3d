// Aurora Lander scene builder: pure, shared by the app and the art-direction
// audit test. The app re-poses runtime nodes; this only authors the stage.
import {
  game,
  geometry,
  lights,
  looks,
  material,
  model,
  primitives,
  type AuraMaterialSpec,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { ASTRONAUT_HEIGHT } from "./gameplay/crew";
import { SITES, type LanderSite } from "./gameplay/sites";
import { createTerrainField, sampleGridHeight, type TerrainField } from "./gameplay/terrain";

const fields = new Map<number, TerrainField>(SITES.map((site) => [site.id, createTerrainField({ site })]));
const fieldAt = (index: number): TerrainField => fields.get(SITES[Math.max(0, Math.min(SITES.length - 1, index))]!.id)!;

/** Rigged expedition astronaut (derived GLB keeps its skin and the five HY-Motion clips). */
export const astronautAsset = assets.auroraAstronautA;

function terrainGeometry(field: TerrainField) {
  return {
    kind: "aura-custom-geometry" as const,
    positions: new Float32Array(field.geometryPositions.flat()),
    normals: new Float32Array(field.geometryNormals.flat()),
    indices: new Uint32Array(field.geometryIndices)
  };
}

function ribbonGeometry(seed: number, width: number, height: number, waves: number) {
  const columns = 42;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < columns; i += 1) {
    const u = i / (columns - 1);
    const x = (u - 0.5) * width;
    const arch = Math.cos((u - 0.5) * Math.PI) * 3.2;
    const wave = Math.sin(u * Math.PI * waves + seed) * 1.7;
    positions.push(x, arch - height / 2, wave, x, arch + height / 2, -wave);
    if (i + 1 < columns) {
      const a = i * 2;
      indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  return {
    kind: "aura-custom-geometry" as const,
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices)
  };
}

const terrainMat = (color: string): AuraMaterialSpec => material.strata({
  colors: [color, "#9fd8ff", "#263448"],
  noise: 0.36,
  noiseScale: 0.16,
  roughness: 0.92
});
const padMetal = material.brushedMetal({ name: "pad brushed titanium", color: "#7f96aa", roughness: 0.36, anisotropy: 0.65 });
const padGlow = material.emissive({ name: "pad cyan guidance", color: "#38bdf8", emissive: "#38bdf8", emissiveIntensity: 2.4 });
const padGreen = material.emissive({ name: "pad emerald guidance", color: "#46e0a0", emissive: "#46e0a0", emissiveIntensity: 2.1 });
const ghostMaterial = material.emissive({ name: "ghost cyan hologram", color: "#38bdf8", emissive: "#38bdf8", emissiveIntensity: 1.5, opacity: 0.34 });
const predictionMaterial = material.emissive({ name: "prediction marker", color: "#59d7ff", emissive: "#59d7ff", emissiveIntensity: 2.2, opacity: 0.76 });
const exhaustMaterial = material.emissive({ name: "main exhaust", color: "#7dd3fc", emissive: "#38bdf8", emissiveIntensity: 3.2, opacity: 0.72 });

function siteNodes(site: LanderSite, index: number): AuraNodeInput[] {
  const field = fieldAt(index);
  const pad = site.pads[0]!;
  const padY = field.padHeights[0] ?? sampleGridHeight(field, pad.x, pad.z);
  const terrain = geometry.custom(terrainGeometry(field), {
    name: `terrain-site-${site.id}`,
    material: terrainMat(site.terrainColor),
    castShadow: false,
    receiveShadow: true
  })
    .runtime(game.runtimeNode(`terrain-site-${site.id}`, { tags: ["terrain", `site-${site.id}`] }))
    .toJSON();
  const beaconAngles = [-2.45, -0.7, 0.7, 2.45];
  const beaconNodes = beaconAngles.map((angle, beaconIndex) =>
    model(assets.auroraBeacon, {
      name: `site-${site.id}-beacon-${beaconIndex}`,
      role: "setDressing",
      targetMaxDimension: 1.35,
      castShadow: true,
      receiveShadow: true
    })
      .position(
        pad.x + Math.cos(angle) * pad.radius * 0.86,
        padY + 0.02,
        pad.z + Math.sin(angle) * pad.radius * 0.86
      )
      .rotate(0, -angle, 0)
      .runtime(game.runtimeNode(`site-${site.id}-beacon-${beaconIndex}`, { tags: ["beacon", `site-${site.id}`] }))
      .toJSON()
  );
  const spires = Array.from({ length: 6 }, (_, spireIndex) => {
    const side = spireIndex % 2 === 0 ? -1 : 1;
    const x = pad.x + side * (15 + spireIndex * 3.8);
    const z = pad.z - 14 - spireIndex * 2.5;
    const h = 9 + ((spireIndex * 37 + site.id * 11) % 11);
    const y = sampleGridHeight(field, x, z);
    return primitives.cone({
      name: `site-${site.id}-glacial-spire-${spireIndex}`,
      material: material.pbr({ name: "blue slate spire", color: spireIndex % 2 ? "#64748b" : "#475569", roughness: 0.7, metallic: 0.18 }),
      castShadow: true,
      receiveShadow: true
    })
      .position(x, y + h * 0.44, z)
      .rotate(0, spireIndex * 0.73, 0)
      .scale([4.2, h, 4.2])
      .runtime(game.runtimeNode(`site-${site.id}-spire-${spireIndex}`, { tags: ["set-dressing", `site-${site.id}`] }))
      .toJSON();
  });
  const moduleX = pad.x + 12.5;
  const moduleZ = pad.z + 10.5;
  const moduleY = sampleGridHeight(field, moduleX, moduleZ);
  const crateBaseX = pad.x - 9.5;
  const crateBaseZ = pad.z + 7.5;
  const habitatNodes = [
    model(assets.auroraResearchModule, {
      name: `site-${site.id}-research-module`,
      role: "setDressing",
      targetMaxDimension: 4.5,
      castShadow: true,
      receiveShadow: true
    })
      .position(moduleX, moduleY + 0.02, moduleZ)
      .rotate(0, -0.55 + site.id * 0.3, 0)
      .runtime(game.runtimeNode(`site-${site.id}-research-module`, { tags: ["set-dressing", `site-${site.id}`] }))
      .toJSON(),
    ...[0, 1].map((crateIndex) => {
      const x = crateBaseX + crateIndex * 1.35;
      const z = crateBaseZ + crateIndex * 0.55;
      return model(assets.auroraCargoCrate, {
        name: `site-${site.id}-cargo-crate-${crateIndex}`,
        role: "setDressing",
        targetMaxDimension: 1,
        castShadow: true,
        receiveShadow: true
      })
        .position(x, sampleGridHeight(field, x, z) + 0.02, z)
        .rotate(0, 0.45 + crateIndex * 0.8, 0)
        .runtime(game.runtimeNode(`site-${site.id}-cargo-crate-${crateIndex}`, { tags: ["set-dressing", `site-${site.id}`] }))
        .toJSON();
    })
  ];
  return [
    terrain,
    primitives.cylinder({ name: `site-${site.id}-landing-deck`, material: padMetal, castShadow: false, receiveShadow: true })
      .position(pad.x, padY - 0.08, pad.z)
      .scale([pad.radius * 0.96, 0.18, pad.radius * 0.96])
      .runtime(game.runtimeNode(`site-${site.id}-landing-deck`, { tags: ["pad", `site-${site.id}`] }))
      .toJSON(),
    primitives.torus({ name: `site-${site.id}-outer-pad-ring`, material: padGreen, castShadow: false, receiveShadow: false })
      .position(pad.x, padY + 0.08, pad.z)
      .rotate(Math.PI / 2, 0, 0)
      .scale([pad.radius * 0.82, pad.radius * 0.82, 0.12])
      .runtime(game.runtimeNode(`site-${site.id}-outer-pad-ring`, { tags: ["pad", `site-${site.id}`] }))
      .toJSON(),
    primitives.torus({ name: `site-${site.id}-inner-pad-ring`, material: padGlow, castShadow: false, receiveShadow: false })
      .position(pad.x, padY + 0.1, pad.z)
      .rotate(Math.PI / 2, 0, 0)
      .scale([pad.radius * 0.48, pad.radius * 0.48, 0.1])
      .runtime(game.runtimeNode(`site-${site.id}-inner-pad-ring`, { tags: ["pad", `site-${site.id}`] }))
      .toJSON(),
    ...beaconNodes,
    ...spires,
    ...habitatNodes
  ];
}

export function buildScene(landerStart: { readonly x: number; readonly y: number; readonly z: number }): AuraNodeInput[] {
  const ribbonRows = [
    { y: 25, z: -34, h: 11, color: "#46e0a0", seed: 0.4 },
    { y: 32, z: -39, h: 13, color: "#38bdf8", seed: 1.8 },
    { y: 39, z: -44, h: 10, color: "#a78bfa", seed: 3.1 }
  ];
  return [
    // The polar-night look owns the single shadowed key; it is retuned to a
    // cold moonlit key with a soft edge and a shadow box pinned over the
    // landing fields so lander and crew shadows neither swim nor vanish.
    looks.preset("polar-night", {
      exposureEv: -0.2,
      fogDensityScale: 0.75,
      key: { color: "#d9edff", intensity: 1.7, shadow: { softness: 2, fit: { center: [0, 0, 0], extent: 34, depth: 90 } } }
    }),
    lights.point({ name: "pad practical left", position: [-5, 4, 6], color: "#46e0a0", intensity: 1.8, distance: 24 }),
    lights.point({ name: "pad practical right", position: [8, 4, -4], color: "#38bdf8", intensity: 1.5, distance: 24 }),
    ...ribbonRows.map((ribbon, index) =>
      geometry.custom(ribbonGeometry(ribbon.seed, 150, ribbon.h, 4 + index), {
        name: `aurora-ribbon-${index}`,
        material: material.emissive({
          name: `aurora ribbon ${index}`,
          color: ribbon.color,
          emissive: ribbon.color,
          emissiveIntensity: 1.35,
          opacity: 0.28 - index * 0.04
        }),
        castShadow: false,
        receiveShadow: false
      })
        .position(0, ribbon.y, ribbon.z)
        .rotate(0.12, 0, 0)
        .toJSON()
    ),
    ...SITES.flatMap((site, index) => siteNodes(site, index)),
    // Hero lander: auroraLanderB, picked over A (tall mast and dish crown that
    // breaks the silhouette at chase distance) and C (front-heavy cabin with a
    // glyph-like decal on the side pods) for its clean symmetric hull, solar
    // panels that catch the aurora, and four evenly splayed legs.
    model(assets.auroraLanderB, {
      name: "aurora lander hero",
      role: "primaryVehicle",
      targetMaxDimension: 2.9,
      castShadow: true,
      receiveShadow: true
    })
      .position(landerStart.x, landerStart.y, landerStart.z)
      .runtime(game.runtimeNode("lander", { tags: ["player", "vehicle", "typed-asset"] }))
      .toJSON(),
    // Expedition astronaut waiting at the pad: rigged auroraAstronautA driven by
    // the paid HY-Motion clips (idle, walk, float, plantBeacon, celebrate)
    // through createHumanoidAnimator. Native rig height 1 m, scaled to 1.82 m.
    model(astronautAsset, {
      name: "aurora expedition astronaut",
      scaleMode: "world",
      scale: [ASTRONAUT_HEIGHT, ASTRONAUT_HEIGHT, ASTRONAUT_HEIGHT],
      castShadow: true,
      receiveShadow: true
    })
      .position(0, -40, 0)
      .runtime(game.runtimeNode("astronaut", { tags: ["character", "crew", "typed-asset"] }))
      .toJSON(),
    primitives.cone({ name: "ghost lander hologram", material: ghostMaterial, castShadow: false, receiveShadow: false })
      .scale([1.15, 2.1, 1.15])
      .runtime(game.runtimeNode("ghost-lander", { tags: ["ghost", "replay"] }))
      .toJSON(),
    primitives.cone({ name: "main exhaust plume", material: exhaustMaterial, castShadow: false, receiveShadow: false })
      .scale([0.55, 2.3, 0.55])
      .rotate(Math.PI, 0, 0)
      .runtime(game.runtimeNode("exhaust-plume", { tags: ["vfx", "thrust"] }))
      .toJSON(),
    primitives.torus({ name: "prediction landing marker", material: predictionMaterial, castShadow: false, receiveShadow: false })
      .rotate(Math.PI / 2, 0, 0)
      .scale([1.4, 1.4, 0.08])
      .runtime(game.runtimeNode("prediction-marker", { tags: ["prediction", "accessibility"] }))
      .toJSON(),
    primitives.torus({ name: "pad touchdown ring", material: padGreen, castShadow: false, receiveShadow: false })
      .rotate(Math.PI / 2, 0, 0)
      .scale([2.6, 2.6, 0.08])
      .runtime(game.runtimeNode("touch-ring", { tags: ["touch", "feedback"] }))
      .toJSON()
  ];
}
