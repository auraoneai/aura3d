/**
 * Pip's Big Leap — Aura3D 6.4.0 Living Worlds Storybook Meadow integration:
 *   - `world.flock`        — 20 fluttering storybook meadow butterflies/birds (1 draw call)
 *   - `world.flowerMeadow` — ~280 blooming wildflowers rooted cleanly on mossy platform tops (1 draw call)
 *   - `world.leaves`       — 52 drifting storybook blossom petals (1 draw call)
 *   - `world.fireflies`    — 54 Kuramoto phase-synchronized warm twilight fireflies (1 draw call)
 */
import {
  game,
  geometry,
  instances,
  material,
  world,
  type AuraColor,
  type AuraCustomGeometrySpec,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import type { WorldSpec } from "./types.js";

export interface PblLivingMeadowRuntime {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  readonly flockNodeId: string;
  readonly leavesNodeId: string;
  readonly firefliesNodeId: string;
  step(
    dt: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    handles: {
      readonly flock: any;
      readonly leaves: any;
      readonly fireflies: any;
    }
  ): void;
}

function rgbToHex(r: number, g: number, b: number): AuraColor {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

let cachedPetalGeo: AuraCustomGeometrySpec | null = null;
function petalQuadGeometry(): AuraCustomGeometrySpec {
  if (cachedPetalGeo) return cachedPetalGeo;
  cachedPetalGeo = geometry.define({
    positions: new Float32Array([
      0, 0, -0.45,
      0.32, 0.05, 0,
      0, 0.02, 0.45,
      -0.32, 0.05, 0
    ]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array([0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3])
  });
  return cachedPetalGeo;
}

let cachedBlossomGeo: AuraCustomGeometrySpec | null = null;
function storybookFlowerGeometry(): AuraCustomGeometrySpec {
  if (cachedBlossomGeo) return cachedBlossomGeo;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let p = 0; p < 4; p += 1) {
    const ang = (p / 4) * Math.PI * 2 + 0.4;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const px = -s * 0.12;
    const pz = c * 0.12;
    const base = positions.length / 3;
    positions.push(
      -px * 0.5, 0, -pz * 0.5,
      px * 0.5, 0, pz * 0.5,
      c * 0.28 + px * 1.35, 0.9, s * 0.28 + pz * 1.35,
      c * 0.28 - px * 1.35, 0.9, s * 0.28 - pz * 1.35
    );
    normals.push(
      c * 0.3, 0.95, s * 0.3,
      c * 0.3, 0.95, s * 0.3,
      c * 0.3, 0.95, s * 0.3,
      c * 0.3, 0.95, s * 0.3
    );
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  cachedBlossomGeo = geometry.define({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint16Array.from(indices)
  });
  return cachedBlossomGeo;
}

export function createPblLivingMeadow(spec: WorldSpec, motionScale: number): PblLivingMeadowRuntime {
  const seed = 9400 + spec.order * 73;
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];
  const reduced = motionScale < 0.5;
  const isNightOrTwilight = spec.id === "w6" || spec.id === "w2" || spec.id === "w5" || spec.id === "w4";

  // Helper to find solid grassy/woodland platform top surface under (x, z)
  const bloomPlatforms = spec.platforms.filter(
    (p) => !p.mover && !p.timed && (p.kind === undefined || p.kind === "grass" || p.kind === "earth" || p.kind === "wood" || p.kind === "starlight")
  );
  const surfaceAt = (x: number, z: number): number | null => {
    let best: number | null = null;
    for (const p of bloomPlatforms) {
      const hx = Math.max(0.2, p.w * 0.5 - 0.25);
      const hz = Math.max(0.2, p.d * 0.5 - 0.25);
      if (Math.abs(x - p.x) <= hx && Math.abs(z - p.z) <= hz) {
        if (best === null || p.y > best) best = p.y;
      }
    }
    return best;
  };

  // 1. world.flock — 20 fluttering storybook meadow butterflies/birds
  const flockCount = 20;
  const flockPreset = spec.id === "w4" ? "birds" : "butterflies";
  const flock = world.flock({
    preset: flockPreset,
    count: flockCount,
    bounds: {
      min: [-9.5, 0.9, -14],
      max: [9.5, 6.2, 8]
    },
    wingFlapSpeed: reduced ? 0 : 8.5,
    maxSpeed: flockPreset === "butterflies" ? 3.2 : 6.2,
    minSpeed: 1.4,
    neighborRadius: 4.5,
    separationRadius: 1.2,
    seed: seed + 11
  });
  const mesh = flock.handle.mesh;
  const flockGeo = geometry.define({
    positions: mesh.positions,
    normals: mesh.normals,
    uvs: mesh.uvs,
    indices: mesh.indices
  });
  const flockPalette: readonly AuraColor[] =
    spec.id === "w6"
      ? ["#8ce6ff", "#b8a2ff", "#7af0c8", "#e8c4ff"]
      : ["#f296b4", "#74b8f8", "#f4d898", "#c89af2", "#f6a878"];
  const flockTransforms: AuraTransformSpec[] = new Array(flockCount);
  const flockColors: AuraColor[] = Array.from({ length: flockCount }, (_, i) => flockPalette[i % flockPalette.length]!);
  const flockNodeId = "pbl-living-flock";
  const flockBaseScale = flockPreset === "butterflies" ? 0.26 : 0.45;
  const packFlock = (anchorZ: number) => {
    const sys = flock.system;
    for (let i = 0; i < sys.count; i += 1) {
      const i3 = i * 3;
      const vx = sys.velocities[i3]!;
      const vy = sys.velocities[i3 + 1]!;
      const vz = sys.velocities[i3 + 2]!;
      const horiz = Math.hypot(vx, vz) || 1;
      const flap = Math.sin(sys.wingPhases[i]!);
      flockTransforms[i] = {
        position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]! + anchorZ],
        rotation: [-Math.atan2(vy, horiz) * 0.4, Math.atan2(vx, vz), flap * 0.28],
        scale: [flockBaseScale, flockBaseScale * (1 + flap * 0.3), flockBaseScale]
      };
    }
  };
  packFlock(spec.spawn[2]);
  nodes.push(
    instances
      .custom(flockGeo, {
        name: flockNodeId,
        transforms: flockTransforms,
        colors: flockColors,
        material: material.pbr({
          color: "#ffffff",
          roughness: 0.45,
          emissive: spec.id === "w6" ? "#6ec8ff" : "#fff0d8",
          // PBL-M2: daytime wings get at most a 0.1 lift (no emissive fill); w6's bioluminescent
          // night swarm glows as a practical light source.
          emissiveIntensity: spec.id === "w6" ? 0.65 : 0.1,
          ...(spec.id === "w6" ? { practical: true } : {}),
          doubleSided: true
        }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode(flockNodeId))
  );

  // 2. world.flowerMeadow — ~280 blooming wildflowers rooted cleanly on mossy platform tops
  if (bloomPlatforms.length > 0 && spec.id !== "w4") {
    const meadow = world.flowerMeadow({
      budget: 1024,
      species: 5,
      worldExtent: 92,
      originX: 0,
      originZ: -32,
      windStrength: reduced ? 0 : 0.6,
      heightAt: (x, z) => surfaceAt(x, z) ?? 0,
      seed: seed + 29
    });
    const flowerTransforms: AuraTransformSpec[] = [];
    const flowerColors: AuraColor[] = [];
    // Storybook meadow tints (reserving sun-seed gold #ffc23d strictly for collectible seeds)
    const petalTints: readonly AuraColor[] =
      spec.id === "w6"
        ? ["#8cc4ff", "#c494ff", "#78e0c8", "#f0a4d8", "#e8eef8"]
        : ["#f6f1e0", "#ec7298", "#6aa6f0", "#b882e8", "#f2a47c"];
    const targetFlowers = 280;
    for (let pIdx = 0; pIdx < bloomPlatforms.length && flowerTransforms.length < targetFlowers; pIdx += 1) {
      const p = bloomPlatforms[pIdx]!;
      const perPlat = Math.max(4, Math.min(22, Math.round((p.w * p.d) * 0.45)));
      for (let k = 0; k < perPlat && flowerTransforms.length < targetFlowers; k += 1) {
        const sample = meadow.handle.sampleFlower((pIdx * 5 + k) % 32, (pIdx * 3 + k * 7) % 32, k, 0);
        // Project deterministic sample hash cleanly into this platform's grassy rim footprint
        const hx = Math.max(0.25, p.w * 0.5 - 0.32);
        const hz = Math.max(0.25, p.d * 0.5 - 0.32);
        const u = ((sample.worldX * 0.37) % 1 + 1) % 1;
        const v = ((sample.worldZ * 0.37) % 1 + 1) % 1;
        const fx = p.x + (u * 2 - 1) * hx;
        const fz = p.z + (v * 2 - 1) * hz;
        // Keep spawn spot clear so Pip's feet read cleanly
        if (Math.hypot(fx - spec.spawn[0], fz - spec.spawn[2]) < 1.35) continue;
        const sc = 0.22 + (sample.height - 0.12) * 0.42;
        flowerTransforms.push({
          position: [fx, p.y - 0.01, fz],
          rotation: [sample.windBendZ * 0.2, sample.yawRad, -sample.windBendX * 0.2],
          scale: [sc, sc * 1.1, sc]
        });
        flowerColors.push(petalTints[sample.speciesIndex % petalTints.length]!);
      }
    }
    if (flowerTransforms.length > 0) {
      nodes.push(
        instances.custom(storybookFlowerGeometry(), {
          name: "pbl-flower-meadow",
          transforms: flowerTransforms,
          colors: flowerColors,
          material: material.pbr({
            color: "#ffffff",
            roughness: 0.72,
            emissive: spec.id === "w6" ? "#6898ff" : "#000000",
            emissiveIntensity: spec.id === "w6" ? 0.32 : 0,
            // w6's glowing night blooms are practicals (PBL-M2), not fill.
            ...(spec.id === "w6" ? { practical: true } : {}),
            doubleSided: true
          }),
          castShadow: false,
          receiveShadow: true
        })
      );
    }
  }

  // 3. world.leaves — 52 drifting storybook blossom petals / woodland leaves
  const leavesCount = 52;
  const leaves = world.leaves({
    preset: spec.id === "w5" ? "autumn" : "sakura",
    count: leavesCount,
    windTurbulence: reduced ? 0 : 1.0,
    swirlRadius: 13.5,
    height: 8.5,
    windDirection: [0.65, -0.06, -0.45],
    seed: seed + 61
  });
  const leafPalette: readonly AuraColor[] =
    spec.id === "w4"
      ? ["#ff8a48", "#d45a2a", "#ffa862"]
      : spec.id === "w5"
        ? ["#e2943a", "#c8582c", "#e8b44c"]
        : spec.id === "w6"
          ? ["#a8d8ff", "#d4b2ff", "#88f0d8"]
          : ["#f8cad8", "#f4dce6", "#fde8c8", "#e8b4cf"];
  const leafTransforms: AuraTransformSpec[] = new Array(leavesCount);
  const leafColors: AuraColor[] = Array.from(
    { length: leavesCount },
    (_, i) => leafPalette[leaves.field.paletteIndices[i]! % leafPalette.length]!
  );
  const leavesNodeId = "pbl-living-leaves";
  const packLeaves = (ax: number, ay: number, az: number) => {
    const f = leaves.field;
    for (let i = 0; i < f.count; i += 1) {
      const i3 = i * 3;
      const sz = f.sizes[i]! * 0.92;
      leafTransforms[i] = {
        position: [ax + f.positions[i3]!, ay - 1.2 + f.positions[i3 + 1]!, az - 4 + f.positions[i3 + 2]!],
        rotation: [f.rotations[i3]!, f.rotations[i3 + 1]!, f.rotations[i3 + 2]!],
        scale: [sz, sz, sz]
      };
    }
  };
  packLeaves(spec.spawn[0], spec.spawn[1], spec.spawn[2]);
  nodes.push(
    instances
      .custom(petalQuadGeometry(), {
        name: leavesNodeId,
        transforms: leafTransforms,
        colors: leafColors,
        material: material.pbr({ color: "#ffffff", roughness: 0.65, doubleSided: true }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode(leavesNodeId))
  );

  // 4. world.fireflies — 54 Kuramoto phase-synchronized warm twilight fireflies
  const fireflyCount = 54;
  const fireflyColor: AuraColor = spec.id === "w6" ? "#d4ff78" : "#ffe28a";
  const fireflies = world.fireflies({
    count: fireflyCount,
    color: fireflyColor,
    syncPulse: isNightOrTwilight ? 1.9 : 1.1,
    area: [16, 4.8, 18],
    baseFrequency: 1.85,
    frequencySpread: 0.35,
    pulseSharpness: 2.8,
    seed: seed + 101
  });
  const ffTransforms: AuraTransformSpec[] = new Array(fireflyCount);
  const firefliesNodeId = "pbl-living-fireflies";
  const ffSizeMul = isNightOrTwilight ? 0.55 : 0.32;
  const packFireflies = (ax: number, ay: number, az: number) => {
    const f = fireflies.field;
    for (let i = 0; i < f.count; i += 1) {
      const i3 = i * 3;
      const r = f.sizes[i]! * ffSizeMul * (0.3 + 1.15 * f.intensities[i]!);
      ffTransforms[i] = {
        position: [ax + f.positions[i3]!, ay - 0.5 + f.positions[i3 + 1]!, az - 5 + f.positions[i3 + 2]!],
        scale: [r, r, r]
      };
    }
  };
  packFireflies(spec.spawn[0], spec.spawn[1], spec.spawn[2]);
  nodes.push(
    instances
      .sphere({
        name: firefliesNodeId,
        transforms: ffTransforms,
        material: material.pbr({
          color: fireflyColor,
          emissive: fireflyColor,
          emissiveIntensity: isNightOrTwilight ? 3.2 : 1.4,
          opacity: isNightOrTwilight ? 0.92 : 0.58,
          transparent: true,
          depthWrite: false,
          roughness: 0.2,
          // Fireflies are light sources (PBL-M2 practicals).
          practical: true
        }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode(firefliesNodeId))
  );

  let smoothX = spec.spawn[0];
  let smoothY = spec.spawn[1];
  let smoothZ = spec.spawn[2];

  return {
    nodes,
    flockNodeId,
    leavesNodeId,
    firefliesNodeId,
    step(dt, playerX, playerY, playerZ, handles): void {
      if (reduced || dt <= 0) return;
      const stepDt = Math.min(dt, 0.05);
      const follow = 1 - Math.exp(-stepDt * 1.4);
      smoothX += (playerX - smoothX) * follow;
      smoothY += (playerY - smoothY) * follow;
      smoothZ += (playerZ - smoothZ) * follow;

      if (handles.flock) {
        flock.step(stepDt);
        packFlock(smoothZ);
        handles.flock.setInstances?.(flockTransforms, flockColors);
      }
      if (handles.leaves) {
        leaves.step(stepDt);
        packLeaves(smoothX, smoothY, smoothZ);
        handles.leaves.setInstances?.(leafTransforms, leafColors);
      }
      if (handles.fireflies) {
        fireflies.step(stepDt);
        packFireflies(smoothX, smoothY, smoothZ);
        handles.fireflies.setInstances?.(ffTransforms);
      }
    }
  };
}
