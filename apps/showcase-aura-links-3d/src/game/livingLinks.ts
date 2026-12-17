/**
 * Aura Links 3D — Aura3D 6.4.0 Living Worlds integration:
 *   - `world.flock`        — 22 soaring coastal birds gliding over the fairways
 *   - `world.flowerMeadow` — ~320 botanical wildflower clusters near tees & clubhouse rough
 *   - `world.leaves`       — 52 windblown leaves drifting across fairway corridors
 *   - `world.understory`   — ~160 botanical ferns nestled around corridor trees
 *
 * All counts stay strictly lightweight for locked 60 FPS WebGPU rendering.
 */
import {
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
import { TEE_COVER_CLEAR_M } from "./groundCover";
import type { CourseTreeSpot } from "./treeSpots";
import type { CourseSpec, HoleSpec, HoleTerrain } from "./types";

export interface LinksLivingWorldRuntime {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  readonly flockNodeId: string | null;
  readonly leavesNodeId: string | null;
  step(dt: number, flockHandle: any, leavesHandle: any): void;
}

function rgbToHex(r: number, g: number, b: number): AuraColor {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

let cachedLeafGeo: AuraCustomGeometrySpec | null = null;
function leafQuadGeometry(): AuraCustomGeometrySpec {
  if (cachedLeafGeo) return cachedLeafGeo;
  cachedLeafGeo = geometry.define({
    positions: new Float32Array([
      0.0, 0.0, -0.55,
      0.34, 0.06, 0.0,
      0.0, 0.02, 0.55,
      -0.34, 0.06, 0.0
    ]),
    normals: new Float32Array([
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0
    ]),
    uvs: new Float32Array([0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3])
  });
  return cachedLeafGeo;
}

let cachedFlowerGeo: AuraCustomGeometrySpec | null = null;
function wildflowerBlossomGeometry(): AuraCustomGeometrySpec {
  if (cachedFlowerGeo) return cachedFlowerGeo;
  // Crossed stem + star blossom crown (6 triangles, crisp non-spherical silhouette so it never reads as a golf ball)
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const addQuad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, nx: number, ny: number, nz: number) => {
    const base = positions.length / 3;
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  // 3 tilted petal blades radiating at 120 deg at the crown (y = 0.72..1.0)
  for (let p = 0; p < 3; p += 1) {
    const ang = (p / 3) * Math.PI * 2;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const rx = -s * 0.14;
    const rz = c * 0.14;
    addQuad(
      -rx, 0.0, -rz,
      rx, 0.0, rz,
      c * 0.34 + rx * 1.4, 0.92, s * 0.34 + rz * 1.4,
      c * 0.34 - rx * 1.4, 0.92, s * 0.34 - rz * 1.4,
      c * 0.4, 0.9, s * 0.4
    );
  }
  cachedFlowerGeo = geometry.define({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint16Array.from(indices)
  });
  return cachedFlowerGeo;
}

let cachedFernGeo: AuraCustomGeometrySpec | null = null;
function fernRosetteGeometry(): AuraCustomGeometrySpec {
  if (cachedFernGeo) return cachedFernGeo;
  // 5 arching botanical fern fronds radiating from the crown
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const frondCount = 5;
  for (let f = 0; f < frondCount; f += 1) {
    const ang = (f / frondCount) * Math.PI * 2 + 0.23;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const px = -sa;
    const pz = ca;
    const base = positions.length / 3;
    const midR = 0.42;
    const tipR = 0.88;
    const midY = 0.46;
    const tipY = 0.22;
    const wMid = 0.19;
    positions.push(
      0, 0.03, 0,
      ca * midR - px * wMid, midY, sa * midR - pz * wMid,
      ca * midR + px * wMid, midY, sa * midR + pz * wMid,
      ca * tipR, tipY, sa * tipR
    );
    normals.push(
      0, 1, 0,
      ca * 0.25, 0.94, sa * 0.25,
      ca * 0.25, 0.94, sa * 0.25,
      ca * 0.35, 0.9, sa * 0.35
    );
    uvs.push(0.5, 0, 0, 0.55, 1, 0.55, 0.5, 1);
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  cachedFernGeo = geometry.define({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint16Array.from(indices)
  });
  return cachedFernGeo;
}

export function createLinksLivingWorld(
  course: CourseSpec,
  hole: HoleSpec,
  terrain: HoleTerrain,
  treeSpots: readonly CourseTreeSpot[],
  clubSpot: { readonly x: number; readonly z: number } | null,
  reducedMotion: boolean
): LinksLivingWorldRuntime | null {
  const theme = course.dressing.theme;
  if (theme === "lunar") return null;

  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];
  const { minX, maxX, minZ, maxZ } = terrain.bounds;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const baseY = Math.max(terrain.tee[1], terrain.cup[1]);
  const seedBase = hole.number * 409 + course.id.length * 97;

  // 1. world.flock — 22 soaring coastal birds gliding across the fairways
  let flockNodeId: string | null = null;
  let flockBuilder: ReturnType<typeof world.flock> | null = null;
  let flockTransforms: AuraTransformSpec[] = [];
  let flockColors: AuraColor[] = [];
  if (theme !== "volcanic") {
    const birdCount = 22;
    const spanX = Math.max(36, (maxX - minX) * 0.45);
    const spanZ = Math.max(36, (maxZ - minZ) * 0.45);
    flockBuilder = world.flock({
      preset: "birds",
      count: birdCount,
      bounds: {
        min: [cx - spanX, baseY + 13, cz - spanZ],
        max: [cx + spanX, baseY + 28, cz + spanZ]
      },
      wingFlapSpeed: reducedMotion ? 0 : 5.4,
      maxSpeed: 10.5,
      minSpeed: 5.2,
      neighborRadius: 8.5,
      separationRadius: 2.4,
      seed: seedBase + 11
    });
    const mesh = flockBuilder.handle.mesh;
    const birdGeo = geometry.define({
      positions: mesh.positions,
      normals: mesh.normals,
      uvs: mesh.uvs,
      indices: mesh.indices
    });
    const sys = flockBuilder.system;
    flockTransforms = new Array<AuraTransformSpec>(birdCount);
    const palette: readonly AuraColor[] =
      theme === "dunes"
        ? ["#f2f5f8", "#dce4ec", "#c6d2de"]
        : theme === "nightCity"
          ? ["#9cb4d0", "#b6cce4", "#7e98b6"]
          : ["#ece8df", "#d4ccb8", "#b9ae98"];
    flockColors = Array.from({ length: birdCount }, (_, i) => palette[i % palette.length]!);
    for (let i = 0; i < birdCount; i += 1) {
      const i3 = i * 3;
      const vx = sys.velocities[i3]!;
      const vy = sys.velocities[i3 + 1]!;
      const vz = sys.velocities[i3 + 2]!;
      const horiz = Math.hypot(vx, vz) || 1;
      flockTransforms[i] = {
        position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]!],
        rotation: [-Math.atan2(vy, horiz) * 0.5, Math.atan2(vx, vz), 0],
        scale: [1.15, 1.15, 1.15]
      };
    }
    flockNodeId = "links-living-flock";
    nodes.push(
      instances
        .custom(birdGeo, {
          name: "links-coastal-flock",
          transforms: flockTransforms,
          colors: flockColors,
          material: material.pbr({ color: "#ffffff", roughness: 0.72, metalness: 0.04, doubleSided: true }),
          castShadow: false,
          receiveShadow: false
        })
        .runtime({ id: flockNodeId })
    );
  }

  // 2. world.flowerMeadow — ~320 saturated botanical wildflower clusters near tees & clubhouse rough
  if (theme === "dunes" || theme === "parkland" || theme === "alpine") {
    const extent = Math.max(96, Math.min(220, Math.max(maxX - minX, maxZ - minZ)));
    const meadowOriginX = clubSpot ? (terrain.tee[0] * 0.65 + clubSpot.x * 0.35) : terrain.tee[0];
    const meadowOriginZ = clubSpot ? (terrain.tee[2] * 0.65 + clubSpot.z * 0.35) : terrain.tee[2];
    const meadow = world.flowerMeadow({
      budget: 1024,
      species: 5,
      worldExtent: extent,
      originX: meadowOriginX,
      originZ: meadowOriginZ,
      windStrength: reducedMotion ? 0 : 0.65,
      heightAt: (x, z) => terrain.height(x, z),
      seed: seedBase + 37
    });
    const targetFlowers = 320;
    const flowerTransforms: AuraTransformSpec[] = [];
    const flowerColors: AuraColor[] = [];
    // Saturated meadow palette so no flower ever resembles a white golf ball
    const themeFlowerTints: readonly AuraColor[] =
      theme === "parkland"
        ? ["#e8b838", "#d96b38", "#c24b72", "#9e66c8", "#e5962e"]
        : theme === "alpine"
          ? ["#6b96e0", "#c878d4", "#e8c848", "#d8769a", "#5ca8d8"]
          : ["#e5c43e", "#d49830", "#a664c4", "#cf6e8a", "#5c92d4"];
    const teeX = terrain.tee[0];
    const teeZ = terrain.tee[2];
    for (let attempt = 0; attempt < 2600 && flowerTransforms.length < targetFlowers; attempt += 1) {
      const tx = (attempt * 7) % 32;
      const tz = Math.floor((attempt * 13) / 32) % 32;
      const localIdx = Math.floor(attempt / 32);
      const sample = meadow.handle.sampleFlower(tx, tz, localIdx, 0);
      const x = sample.worldX;
      const z = sample.worldZ;
      if (x < minX + 2 || x > maxX - 2 || z < minZ + 2 || z > maxZ - 2) continue;
      if (terrain.zone(x, z) !== "rough") continue;
      const distTee = Math.hypot(x - teeX, z - teeZ);
      if (distTee < TEE_COVER_CLEAR_M + 0.8) continue;
      const distClub = clubSpot ? Math.hypot(x - clubSpot.x, z - clubSpot.z) : Infinity;
      // Bias strongly toward scenic tee rough & clubhouse rough borders
      if (distTee > 56 && distClub > 38) continue;
      const sc = Math.max(0.32, Math.min(0.68, sample.height * 0.95));
      flowerTransforms.push({
        position: [x, sample.worldY - 0.02, z],
        rotation: [sample.windBendZ * 0.25, sample.yawRad, -sample.windBendX * 0.25],
        scale: [sc, sc * 1.05, sc]
      });
      flowerColors.push(themeFlowerTints[sample.speciesIndex % themeFlowerTints.length]!);
    }
    if (flowerTransforms.length > 0) {
      nodes.push(
        instances.custom(wildflowerBlossomGeometry(), {
          name: "links-flower-meadow",
          transforms: flowerTransforms,
          colors: flowerColors,
          material: material.pbr({ color: "#ffffff", roughness: 0.78, doubleSided: true }),
          castShadow: false,
          receiveShadow: true
        })
      );
    }
  }

  // 3. world.leaves — 52 windblown leaves drifting across the fairway corridor
  let leavesNodeId: string | null = null;
  let leavesBuilder: ReturnType<typeof world.leaves> | null = null;
  let leafTransforms: AuraTransformSpec[] = [];
  let leafColors: AuraColor[] = [];
  let leavesAnchor: readonly [number, number, number] = [cx, baseY, cz];
  if (theme !== "volcanic") {
    const leafCount = 52;
    const leafPreset = theme === "parkland" ? "autumn" : "sakura";
    leavesAnchor = [
      terrain.tee[0] * 0.65 + terrain.cup[0] * 0.35,
      terrain.tee[1] + 0.4,
      terrain.tee[2] * 0.65 + terrain.cup[2] * 0.35
    ];
    leavesBuilder = world.leaves({
      preset: leafPreset,
      count: leafCount,
      windTurbulence: reducedMotion ? 0 : 1.15,
      swirlRadius: 24,
      height: 10.5,
      windDirection: [0.82, -0.08, 0.56],
      seed: seedBase + 71
    });
    const field = leavesBuilder.field;
    const palette = field.config.palette;
    const customPalette: readonly AuraColor[] =
      theme === "parkland"
        ? ["#c84d22", "#e08724", "#a92e1f", "#d8ab2b"]
        : theme === "dunes"
          ? ["#90a85c", "#b8b062", "#75924c", "#c8bc72"]
          : palette.map((c) => rgbToHex(c[0], c[1], c[2]));
    leafTransforms = new Array<AuraTransformSpec>(leafCount);
    leafColors = Array.from({ length: leafCount }, (_, i) => customPalette[field.paletteIndices[i]! % customPalette.length]!);
    for (let i = 0; i < leafCount; i += 1) {
      const i3 = i * 3;
      const sz = field.sizes[i]! * 1.45;
      leafTransforms[i] = {
        position: [
          leavesAnchor[0] + field.positions[i3]!,
          leavesAnchor[1] + field.positions[i3 + 1]!,
          leavesAnchor[2] + field.positions[i3 + 2]!
        ],
        rotation: [field.rotations[i3]!, field.rotations[i3 + 1]!, field.rotations[i3 + 2]!],
        scale: [sz, sz, sz]
      };
    }
    leavesNodeId = "links-living-leaves";
    nodes.push(
      instances
        .custom(leafQuadGeometry(), {
          name: "links-windblown-leaves",
          transforms: leafTransforms,
          colors: leafColors,
          material: material.pbr({ color: "#ffffff", roughness: 0.74, doubleSided: true }),
          castShadow: false,
          receiveShadow: false
        })
        .runtime({ id: leavesNodeId })
    );
  }

  // 4. world.understory — ~160 botanical ferns clustered around corridor trees
  if (treeSpots.length > 0 && (theme === "dunes" || theme === "parkland" || theme === "alpine" || theme === "nightCity")) {
    const understory = world.understory({
      ferns: 165,
      shrubs: 0,
      hangingIvy: false,
      area: [Math.max(24, maxX - minX), Math.max(24, maxZ - minZ)],
      heightAt: (x, z) => terrain.height(x, z),
      seed: seedBase + 109
    });
    const fernTransforms: AuraTransformSpec[] = [];
    const fernColors: AuraColor[] = [];
    const teeX = terrain.tee[0];
    const teeZ = terrain.tee[2];
    const ferns = understory.field.ferns;
    for (let i = 0; i < ferns.length; i += 1) {
      const f = ferns[i]!;
      const tree = treeSpots[i % treeSpots.length]!;
      // Anchor each understory fern rosette right around an actual corridor tree trunk
      const ang = f.yaw + (i * 2.39996);
      const dist = 1.15 + (i % 5) * 0.52;
      const x = tree.x + Math.cos(ang) * dist;
      const z = tree.z + Math.sin(ang) * dist;
      if (terrain.zone(x, z) !== "rough") continue;
      if (Math.hypot(x - teeX, z - teeZ) < TEE_COVER_CLEAR_M) continue;
      const y = terrain.height(x, z) - 0.03;
      const s = 0.62 + (f.scale - 0.65) * 0.65;
      fernTransforms.push({
        position: [x, y, z],
        rotation: [0, f.yaw, 0],
        scale: [s, s * 0.9, s]
      });
      fernColors.push(rgbToHex(f.tint[0], f.tint[1], f.tint[2]));
    }
    if (fernTransforms.length > 0) {
      nodes.push(
        instances.custom(fernRosetteGeometry(), {
          name: "links-tree-understory-ferns",
          transforms: fernTransforms,
          colors: fernColors,
          material: material.pbr({ color: "#ffffff", roughness: 0.86, doubleSided: true }),
          castShadow: false,
          receiveShadow: true
        })
      );
    }
  }

  return {
    nodes,
    flockNodeId,
    leavesNodeId,
    step(dt: number, flockHandle: any, leavesHandle: any): void {
      if (reducedMotion || dt <= 0) return;
      const stepDt = Math.min(dt, 0.05);
      if (flockBuilder && flockHandle) {
        flockBuilder.step(stepDt);
        const sys = flockBuilder.system;
        for (let i = 0; i < sys.count; i += 1) {
          const i3 = i * 3;
          const vx = sys.velocities[i3]!;
          const vy = sys.velocities[i3 + 1]!;
          const vz = sys.velocities[i3 + 2]!;
          const horiz = Math.hypot(vx, vz) || 1;
          const bank = Math.sin(sys.wingPhases[i]!) * 0.24;
          flockTransforms[i] = {
            position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]!],
            rotation: [-Math.atan2(vy, horiz) * 0.45, Math.atan2(vx, vz), bank],
            scale: [1.15, 1.15 + Math.sin(sys.wingPhases[i]!) * 0.22, 1.15]
          };
        }
        flockHandle.setInstances(flockTransforms, flockColors);
      }
      if (leavesBuilder && leavesHandle) {
        leavesBuilder.step(stepDt);
        const field = leavesBuilder.field;
        for (let i = 0; i < field.count; i += 1) {
          const i3 = i * 3;
          const sz = field.sizes[i]! * 1.45;
          leafTransforms[i] = {
            position: [
              leavesAnchor[0] + field.positions[i3]!,
              leavesAnchor[1] + field.positions[i3 + 1]!,
              leavesAnchor[2] + field.positions[i3 + 2]!
            ],
            rotation: [field.rotations[i3]!, field.rotations[i3 + 1]!, field.rotations[i3 + 2]!],
            scale: [sz, sz, sz]
          };
        }
        leavesHandle.setInstances(leafTransforms, leafColors);
      }
    }
  };
}
