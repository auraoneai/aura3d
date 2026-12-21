/**
 * Cross Hop — Aura3D 6.4.0 Living Worlds & Urban Neon Signage integration:
 *   - `world.flock`      — 18 soaring birds crossing the skyline above the lanes (1 draw call)
 *   - `world.leaves`     — 48 drifting woodland leaves across outdoor themes (1 draw call)
 *   - `world.fireflies`  — 48 Kuramoto phase-synchronized twilight fireflies on Riverbend, Emberline & Neon (1 draw call)
 *   - `prefabs.neonSign` — glowing extruded glass-tube "NEON" roadside arcade sign on the Neon District theme
 */
import {
  game,
  geometry,
  group,
  instances,
  material,
  prefabs,
  world,
  type AuraColor,
  type AuraCustomGeometrySpec,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { THEMES } from "./themes";

export interface CrossHopLivingRuntime {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  step(
    dt: number,
    timeSec: number,
    px: number,
    pz: number,
    themeIdx: number,
    nodes: { get(id: string): any },
    reducedMotion: boolean
  ): void;
}

const FLOCK_ID = "ch-living-flock";
const LEAVES_ID = "ch-living-leaves";
const FIREFLIES_ID = "ch-living-fireflies";
const NEON_GROUP_ID = "ch-neon-sign-group";
const NEON_TUBES_ID = "ch-neon-sign-tubes";

let cachedLeafGeo: AuraCustomGeometrySpec | null = null;
function leafQuadGeometry(): AuraCustomGeometrySpec {
  if (cachedLeafGeo) return cachedLeafGeo;
  cachedLeafGeo = geometry.define({
    positions: new Float32Array([
      0, 0, -0.46,
      0.3, 0.05, 0,
      0, 0.02, 0.46,
      -0.3, 0.05, 0
    ]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array([0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3])
  });
  return cachedLeafGeo;
}

export function createCrossHopLiving(): CrossHopLivingRuntime {
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];

  // 1. world.flock — 18 soaring birds overhead
  const birdCount = 18;
  const flock = world.flock({
    preset: "birds",
    count: birdCount,
    bounds: {
      min: [-14, 5.2, -16],
      max: [14, 10.6, 8]
    },
    wingFlapSpeed: 5.8,
    maxSpeed: 7.4,
    minSpeed: 3.8,
    neighborRadius: 6.5,
    separationRadius: 1.8,
    seed: 64208
  });
  const birdMesh = flock.handle.mesh;
  const birdGeo = geometry.define({
    positions: birdMesh.positions,
    normals: birdMesh.normals,
    uvs: birdMesh.uvs,
    indices: birdMesh.indices
  });
  const birdPalette: readonly AuraColor[] = ["#f2f5f8", "#dbe4ec", "#f6dfc2"];
  const birdTransforms: AuraTransformSpec[] = new Array(birdCount);
  const birdColors: AuraColor[] = Array.from({ length: birdCount }, (_, i) => birdPalette[i % birdPalette.length]!);
  const packBirds = (az: number) => {
    const sys = flock.system;
    for (let i = 0; i < sys.count; i += 1) {
      const i3 = i * 3;
      const vx = sys.velocities[i3]!;
      const vy = sys.velocities[i3 + 1]!;
      const vz = sys.velocities[i3 + 2]!;
      const horiz = Math.hypot(vx, vz) || 1;
      const flap = Math.sin(sys.wingPhases[i]!);
      birdTransforms[i] = {
        position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]! + az],
        rotation: [-Math.atan2(vy, horiz) * 0.4, Math.atan2(vx, vz), flap * 0.24],
        scale: [0.48, 0.48 * (1 + flap * 0.25), 0.48]
      };
    }
  };
  packBirds(0);
  nodes.push(
    instances
      .custom(birdGeo, {
        name: FLOCK_ID,
        transforms: birdTransforms,
        colors: birdColors,
        material: material.pbr({ color: "#ffffff", roughness: 0.72, doubleSided: true }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode(FLOCK_ID))
  );

  // 2. world.leaves — 48 drifting woodland leaves
  const leafCount = 48;
  const leaves = world.leaves({
    preset: "autumn",
    count: leafCount,
    windTurbulence: 1.1,
    swirlRadius: 12.5,
    height: 6.5,
    windDirection: [0.8, -0.05, 0.4],
    seed: 64231
  });
  const leafPalette: readonly AuraColor[] = ["#68b24c", "#c88a34", "#d86432", "#8ec45a"];
  const leafTransforms: AuraTransformSpec[] = new Array(leafCount);
  const leafColors: AuraColor[] = Array.from(
    { length: leafCount },
    (_, i) => leafPalette[leaves.field.paletteIndices[i]! % leafPalette.length]!
  );
  const packLeaves = (ax: number, az: number) => {
    const f = leaves.field;
    for (let i = 0; i < f.count; i += 1) {
      const i3 = i * 3;
      const sz = f.sizes[i]! * 0.85;
      leafTransforms[i] = {
        position: [ax + f.positions[i3]!, 0.3 + f.positions[i3 + 1]!, az - 4 + f.positions[i3 + 2]!],
        rotation: [f.rotations[i3]!, f.rotations[i3 + 1]!, f.rotations[i3 + 2]!],
        scale: [sz, sz, sz]
      };
    }
  };
  packLeaves(0, 0);
  nodes.push(
    instances
      .custom(leafQuadGeometry(), {
        name: LEAVES_ID,
        transforms: leafTransforms,
        colors: leafColors,
        material: material.pbr({ color: "#ffffff", roughness: 0.72, doubleSided: true }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode(LEAVES_ID))
  );

  // 3. world.fireflies — 48 Kuramoto twilight fireflies (shown on twilight/night themes: riverbend, emberline, neon)
  const ffCount = 48;
  const fireflies = world.fireflies({
    count: ffCount,
    color: "#e2ff78",
    syncPulse: 1.85,
    area: [18, 3.6, 18],
    baseFrequency: 1.9,
    frequencySpread: 0.35,
    pulseSharpness: 2.8,
    seed: 64277
  });
  const ffTransforms: AuraTransformSpec[] = new Array(ffCount);
  const packFireflies = (ax: number, az: number) => {
    const f = fireflies.field;
    for (let i = 0; i < f.count; i += 1) {
      const i3 = i * 3;
      const r = f.sizes[i]! * 0.48 * (0.28 + 1.15 * f.intensities[i]!);
      ffTransforms[i] = {
        position: [ax + f.positions[i3]!, 0.35 + f.positions[i3 + 1]!, az - 5 + f.positions[i3 + 2]!],
        scale: [r, r, r]
      };
    }
  };
  packFireflies(0, 0);
  nodes.push(
    instances
      .sphere({
        name: FIREFLIES_ID,
        transforms: ffTransforms,
        material: material.pbr({
          color: "#e8ff92",
          emissive: "#d8ff68",
          emissiveIntensity: 3.0,
          // self-lit fireflies are light sources (art direction: emissive > 0.1 must be a practical, not fill)
          practical: true,
          opacity: 0.9,
          transparent: true,
          depthWrite: false,
          roughness: 0.2
        }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode(FIREFLIES_ID))
  );

  // 4. prefabs.neonSign — extruded glass-tube "NEON" city arcade sign shown on the Neon District theme
  const neonColor = "#37f5ff";
  const neonSign = prefabs.neonSign({
    text: "NEON",
    color: neonColor,
    flicker: "buzz",
    emissive: 4.2,
    tubeRadius: 0.022,
    letterHeight: 0.64,
    backingFrame: true,
    seed: 64299
  });
  const neonChildren: AuraNodeBuilder<AuraSceneNode>[] = [];
  if (neonSign.spec.backingGeometry) {
    const bg = neonSign.spec.backingGeometry;
    neonChildren.push(
      geometry.custom(
        geometry.define({ positions: bg.positions, normals: bg.normals, uvs: bg.uvs, indices: bg.indices }),
        {
          name: "ch-neon-sign-backing",
          material: material.pbr({ color: "#141024", roughness: 0.45, metalness: 0.6 }),
          castShadow: false,
          receiveShadow: false
        }
      )
    );
  }
  const tg = neonSign.spec.tubeGeometry;
  neonChildren.push(
    geometry
      .custom(
        geometry.define({ positions: tg.positions, normals: tg.normals, uvs: tg.uvs, indices: tg.indices }),
        {
          name: NEON_TUBES_ID,
          material: material.pbr({ color: neonColor, emissive: neonColor, emissiveIntensity: 4.2, roughness: 0.14, practical: true }),
          castShadow: false,
          receiveShadow: false
        }
      )
      .runtime(game.runtimeNode(NEON_TUBES_ID))
  );
  nodes.push(
    group(NEON_GROUP_ID, neonChildren, {
      position: [8.2, 2.8, -10],
      rotation: [0, -0.45, 0]
    }).runtime(game.runtimeNode(NEON_GROUP_ID))
  );

  let smoothX = 0;
  let smoothZ = 0;

  return {
    nodes,
    step(dt, timeSec, px, pz, themeIdx, nodeLookup, reducedMotion): void {
      const themeId = THEMES[themeIdx]?.id ?? "meadow";
      const isTwilight = themeId === "riverbend" || themeId === "emberline" || themeId === "neon";
      const isNeon = themeId === "neon";
      const showLeaves = themeId === "meadow" || themeId === "riverbend" || themeId === "downtown" || themeId === "crittercore";

      const stepDt = Math.min(Math.max(dt, 0), 0.05);
      const follow = 1 - Math.exp(-Math.max(stepDt, 0.016) * 1.8);
      smoothX += (px - smoothX) * follow;
      smoothZ += (pz - smoothZ) * follow;

      const flockH = nodeLookup.get(FLOCK_ID);
      if (flockH) {
        flockH.setVisible?.(true);
        if (!reducedMotion && stepDt > 0) {
          flock.step(stepDt);
          packBirds(smoothZ);
          flockH.setInstances?.(birdTransforms, birdColors);
        }
      }

      const leavesH = nodeLookup.get(LEAVES_ID);
      if (leavesH) {
        leavesH.setVisible?.(showLeaves);
        if (showLeaves && !reducedMotion && stepDt > 0) {
          leaves.step(stepDt);
          packLeaves(smoothX, smoothZ);
          leavesH.setInstances?.(leafTransforms, leafColors);
        }
      }

      const ffH = nodeLookup.get(FIREFLIES_ID);
      if (ffH) {
        ffH.setVisible?.(isTwilight);
        if (isTwilight && !reducedMotion && stepDt > 0) {
          fireflies.step(stepDt);
          packFireflies(smoothX, smoothZ);
          ffH.setInstances?.(ffTransforms);
        }
      }

      const neonGroupH = nodeLookup.get(NEON_GROUP_ID);
      const neonTubesH = nodeLookup.get(NEON_TUBES_ID);
      if (neonGroupH) {
        neonGroupH.setVisible?.(isNeon);
        if (isNeon) {
          neonGroupH.setPosition?.(8.4, 2.9, smoothZ - 11.5);
          if (neonTubesH && !reducedMotion) {
            const flick = neonSign.handle.sampleFlicker(timeSec);
            neonTubesH.setEmissive?.(neonColor, flick.effectiveEmissive);
          }
        }
      }
    }
  };
}
