// Patrol Wing world scene: the archipelago terrain, sea, forest, sea stacks,
// landmarks and cloud layers. Built once, shared headless and in the browser.
//
// Terrain: the play area is nine by six 192 m tiles. Each tile is a distance
// LOD group: within 700 m the full 4 m grid (the exact triangles the flight
// model crashes on, gameplay/terrain.ts), beyond it every 4th vertex (16 m).
// Tiles entirely under the sea are skipped (the ocean covers them). The far
// islands outside the play area are one coarse 24 m mesh each, faded by the
// aerial-perspective fog toward the sky colour.
import { geometry, groups, instances, material, model, primitives, world, type AuraCustomGeometrySpec, type AuraMaterialSpec, type AuraNodeInput } from "@aura3d/engine";
import { createFbm2D, seededRandom } from "@aura3d/engine/procedural";
import { CORE, CORE_MAX_X, CORE_MAX_Z, coreGrid, ISLANDS, worldHeight, worldHeightAnalytic } from "./gameplay/terrain";
import { LIGHTHOUSE, PINES, RADAR_SITE, VILLAGE_HOUSES } from "./gameplay/course-data";
import { SEA_STACKS, VILLAGE } from "./gameplay/world-layout";
import { bakeStatic } from "./bake";
import { bridgeParts, harbourVillageParts, lighthouseParts, radarStationParts, roadParts, signalMastParts, windTurbineParts } from "./landmarks";
import { MESHY_ASSETS } from "./meshy-assets";

type V3 = [number, number, number];

/** Distance at which a terrain tile drops to its coarse mesh. */
export const TERRAIN_LOD_DISTANCE = 700;
/** Camera far plane for the chase rig: past the farthest island. */
export const WORLD_VIEW_FAR = 4200;

// ---- terrain tiles ---------------------------------------------------------------

/** Heightfield tile from the baked grid at `stride` cells per vertex, with grid-derived normals and a skirt. */
function terrainTile(tx: number, tz: number, stride: number): { readonly positions: V3[]; readonly normals: V3[]; readonly indices: number[] } | null {
  const { heights, cols } = coreGrid();
  const n = CORE.tileCells / stride;
  const c0 = tx * CORE.tileCells, r0 = tz * CORE.tileCells;
  const cx = CORE.minX + (c0 + CORE.tileCells / 2) * CORE.cell;
  const cz = CORE.minZ + (r0 + CORE.tileCells / 2) * CORE.cell;
  const positions: V3[] = [];
  const normals: V3[] = [];
  let above = false;
  const at = (c: number, r: number): number => heights[Math.min(coreGrid().rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))]!;
  for (let j = 0; j <= n; j += 1) {
    for (let i = 0; i <= n; i += 1) {
      const c = c0 + i * stride, r = r0 + j * stride;
      const h = at(c, r);
      if (h > -1.5) above = true;
      // Tile-local x/z: the LOD group sits at the tile centre (its LOD distance origin).
      positions.push([CORE.minX + c * CORE.cell - cx, h, CORE.minZ + r * CORE.cell - cz]);
      const s = stride;
      const nx = at(c - s, r) - at(c + s, r);
      const nz = at(c, r - s) - at(c, r + s);
      const e = 2 * s * CORE.cell;
      const l = Math.hypot(nx, e, nz) || 1;
      normals.push([nx / l, e / l, nz / l]);
    }
  }
  if (!above) return null;
  const indices: number[] = [];
  const row = n + 1;
  // Diagonal (i+1, j)-(i, j+1): the split worldHeight interpolates.
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = j * row + i;
      indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  // Skirt: a 6 m curtain down from every edge, so LOD seams never show sky.
  const edge: number[] = [];
  for (let i = 0; i <= n; i += 1) edge.push(i);
  for (let j = 1; j <= n; j += 1) edge.push(j * row + n);
  for (let i = n - 1; i >= 0; i -= 1) edge.push(n * row + i);
  for (let j = n - 1; j >= 1; j -= 1) edge.push(j * row);
  edge.push(0);
  const base = positions.length;
  for (const k of edge) {
    const p = positions[k]!;
    positions.push([p[0], p[1] - 6, p[2]]);
    normals.push(normals[k]!);
  }
  for (let k = 0; k < edge.length - 1; k += 1) {
    const a = edge[k]!, b = edge[k + 1]!, a2 = base + k, b2 = base + k + 1;
    indices.push(a, b, a2, b, b2, a2);
  }
  return { positions, normals, indices };
}

/** Coarse mesh for an island outside the play area, sampled from the analytic height. */
function farIslandMesh(cx: number, cz: number, half: number, step: number): { readonly positions: V3[]; readonly normals: V3[]; readonly indices: number[] } {
  const n = Math.ceil((half * 2) / step);
  const positions: V3[] = [];
  const normals: V3[] = [];
  for (let j = 0; j <= n; j += 1) {
    for (let i = 0; i <= n; i += 1) {
      const x = cx - half + i * step, z = cz - half + j * step;
      const h = Math.max(-12, worldHeightAnalytic(x, z));
      positions.push([x, h, z]);
      const nx = worldHeightAnalytic(x - step, z) - worldHeightAnalytic(x + step, z);
      const nz = worldHeightAnalytic(x, z - step) - worldHeightAnalytic(x, z + step);
      const l = Math.hypot(nx, 2 * step, nz) || 1;
      normals.push([nx / l, (2 * step) / l, nz / l]);
    }
  }
  const indices: number[] = [];
  const row = n + 1;
  for (let j = 0; j < n; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = j * row + i;
      if (positions[a]![1] < -6 && positions[a + 1]![1] < -6 && positions[a + row]![1] < -6 && positions[a + row + 1]![1] < -6) continue;
      indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  return { positions, normals, indices };
}

export function terrainNodes(ground: ReturnType<typeof material.pbr>): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  const tile = CORE.cell * CORE.tileCells;
  for (let tz = 0; tz < CORE.tilesZ; tz += 1) {
    for (let tx = 0; tx < CORE.tilesX; tx += 1) {
      const fine = terrainTile(tx, tz, 1);
      if (!fine) continue;
      const coarse = terrainTile(tx, tz, 4)!;
      const name = `terrain-${tx}-${tz}`;
      nodes.push(
        groups.lod({
          name,
          position: [0, 0, 0],
          levels: [
            { name: "near", maxDistance: TERRAIN_LOD_DISTANCE, children: [geometry.custom(geometry.define(fine), { name: `${name}-near`, material: ground, castShadow: true, receiveShadow: true })] },
            { name: "far", children: [geometry.custom(geometry.define(coarse), { name: `${name}-far`, material: ground, castShadow: false, receiveShadow: true })] }
          ],
          hysteresis: 40
        }).position(CORE.minX + (tx + 0.5) * tile, 0, CORE.minZ + (tz + 0.5) * tile)
      );
    }
  }
  // Islands outside the play area.
  for (const island of ISLANDS) {
    const half = island.rx * 1.35 + 40;
    const inside = island.x - half >= CORE.minX && island.x + half <= CORE_MAX_X && island.z - half >= CORE.minZ && island.z + half <= CORE_MAX_Z;
    if (inside) continue;
    const mesh = farIslandMesh(island.x, island.z, half, 16);
    if (mesh.indices.length === 0) continue;
    nodes.push(geometry.custom(geometry.define(mesh), { name: `far-${island.name.replace(/\s+/g, "-")}`, material: ground, castShadow: false, receiveShadow: true }));
  }
  return nodes;
}

// ---- sea stacks ---------------------------------------------------------------

/**
 * Weathered sandstone stack: a lathe-like column displaced by noise per ring
 * and angle, rooted 12 m below the water, with a scrub-topped crown.
 */
function seaStackGeometry(seed: number, radius: number, height: number) {
  const n = createFbm2D(seed, { octaves: 4, frequency: 1.4 });
  const rings = 22;
  const segs = 26;
  const positions: V3[] = [];
  const indices: number[] = [];
  const base = -12;
  for (let j = 0; j <= rings; j += 1) {
    const t = j / rings;
    const y = base + (height - base) * t;
    // Wide wave-cut foot, undercut notch at the waterline, tapering to a ragged crown.
    const notch = Math.exp(-(((y - 1.5) / 3) ** 2)) * 0.12;
    const profile = 1.15 - 0.5 * t - notch + 0.07 * Math.sin(t * 7 + seed) - (t > 0.93 ? (t - 0.93) * 5 : 0);
    for (let i = 0; i <= segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      const wobble = 1 + n(Math.cos(a) * 1.1 + seed, Math.sin(a) * 1.1 + t * 2.2) * 0.38 + n(a * 2.1, y * 0.12) * 0.12;
      const rr = radius * Math.max(0.25, profile * wobble);
      positions.push([Math.cos(a) * rr, y, Math.sin(a) * rr]);
    }
  }
  const stride = segs + 1;
  for (let j = 0; j < rings; j += 1) {
    for (let i = 0; i < segs; i += 1) {
      const a = j * stride + i;
      indices.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
    }
  }
  const top = positions.length;
  positions.push([0, height + 1.6, 0]);
  for (let i = 0; i < segs; i += 1) indices.push(top, rings * stride + i + 1, rings * stride + i);
  const base0 = geometry.define({ positions, indices });
  return geometry.define({ positions, indices, normals: geometry.computeNormals(base0) });
}

const STACK_ROCK = material.strata({
  colors: ["#7f6d5c", "#8a7864", "#746455", "#86735f", "#6d5e50"],
  heightRange: [-4, 42],
  bands: 11,
  noise: 0.9,
  noiseScale: 0.9,
  seam: 0.04,
  variation: 0.1,
  slope: { angle: 38, blend: 16, flatColor: "#55603a" }
});

export function seaStackNodes(): AuraNodeInput[] {
  return SEA_STACKS.map((stack, idx) =>
    geometry.custom(seaStackGeometry(stack.seed, stack.r, stack.h), { name: `sea-stack-${idx}`, material: STACK_ROCK, castShadow: true, receiveShadow: true })
      .position(stack.x, 0, stack.z).rotate(0, stack.yaw, 0)
  );
}

// ---- forest ---------------------------------------------------------------------

type T = { position: V3; rotation?: V3; scale: V3 };

interface CachedMaritimePine {
  readonly trunk: AuraCustomGeometrySpec;
  readonly leaves: AuraCustomGeometrySpec;
  readonly barkMaterial: AuraMaterialSpec;
  readonly leafMaterial: AuraMaterialSpec;
  readonly nativeHeight: number;
}

const MARITIME_PINE_CACHE = new Map<number, CachedMaritimePine>();

function cachedMaritimePine(seed: number, age = 1.08): CachedMaritimePine {
  let cached = MARITIME_PINE_CACHE.get(seed);
  if (!cached) {
    const built = world.tree({
      species: "pine",
      season: "summer",
      age,
      wind: true,
      seed,
      castShadow: true,
      materialOptions: {
        sunDirection: [-0.91, 0.24, -0.33],
        sunColor: [1.28, 1.02, 0.72],
        skyColor: [0.38, 0.68, 1.06],
        windDirection: [0.82, 0.56],
        windStrength: 0.34,
        translucency: 0.52,
        mossStrength: 0.42,
        barkGrooveDepth: 1.08,
        castShadow: true
      }
    });
    const { trunk, leaves } = built.geometry;
    let maxY = 1;
    for (let i = 1; i < leaves.positions.length; i += 3) {
      if (leaves.positions[i]! > maxY) maxY = leaves.positions[i]!;
    }
    for (let i = 1; i < trunk.positions.length; i += 3) {
      if (trunk.positions[i]! > maxY) maxY = trunk.positions[i]!;
    }
    cached = {
      trunk: geometry.define({
        positions: trunk.positions,
        normals: trunk.normals,
        uvs: trunk.uvs,
        colors: trunk.colors,
        indices: trunk.indices
      }),
      leaves: geometry.define({
        positions: leaves.positions,
        normals: leaves.normals,
        uvs: leaves.uvs,
        colors: leaves.colors,
        indices: leaves.indices
      }),
      barkMaterial: built.materials.bark,
      leafMaterial: built.materials.leaves,
      nativeHeight: Math.max(2.5, maxY)
    };
    MARITIME_PINE_CACHE.set(seed, cached);
  }
  return cached;
}

/**
 * Coastal maritime pine forest across the archipelago: botanical `world.tree`
 * maritime pines (`built.materials.{bark,leaves}`, alpha-cutout sprays + grooved
 * bark casting dappled shadows) blended with the collidable `PINES` roster.
 */
export function forestNodes(): AuraNodeInput[] {
  const pineBotanicalA = cachedMaritimePine(607, 1.12);
  const pineBotanicalB = cachedMaritimePine(643, 0.96);
  const botATf: T[] = [];
  const botBTf: T[] = [];
  const meshyPines: T[] = [];
  const meshyCypresses: T[] = [];

  for (const [i, p] of PINES.entries()) {
    const lean = (((i * 37) % 11) / 11 - 0.5) * 0.05;
    const yaw = (p.x * 1.7 + p.z * 0.9) % (Math.PI * 2);
    const mod = i % 5;
    if (mod === 0 || mod === 1) {
      const s = (p.h / pineBotanicalA.nativeHeight) * (0.94 + ((i * 13) % 7) * 0.03);
      botATf.push({ position: [p.x, p.y - 0.25, p.z], rotation: [lean, yaw, -lean], scale: [s, s, s] });
    } else if (mod === 2 || mod === 3) {
      const s = (p.h / pineBotanicalB.nativeHeight) * (0.94 + ((i * 17) % 7) * 0.03);
      botBTf.push({ position: [p.x, p.y - 0.25, p.z], rotation: [lean, yaw, -lean], scale: [s, s, s] });
    } else {
      const s = (p.h / 1.85) * (0.92 + ((i * 13) % 7) * 0.03);
      const t: T = { position: [p.x, p.y - 0.35, p.z], rotation: [lean, yaw, -lean], scale: [s, s, s] };
      if (i % 10 === 4) meshyCypresses.push(t);
      else meshyPines.push(t);
    }
  }

  // Extra scenic maritime pines crowning coastal headlands & ridge saddles visible in flight
  const rand = seededRandom(5151);
  for (let attempt = 0; attempt < 420 && botATf.length + botBTf.length < PINES.length + 110; attempt += 1) {
    const x = -960 + rand() * 980;
    const z = -260 + rand() * 440;
    const y = worldHeight(x, z);
    if (y < 6 || y > 78) continue;
    const slope = Math.hypot(worldHeight(x + 3, z) - worldHeight(x - 3, z), worldHeight(x, z + 3) - worldHeight(x, z - 3)) / 6;
    if (slope > 0.62) continue;
    // Stay well clear of airfield plateau, hangar, runway, pad & village center
    if (x > -135 && x < 55 && z > -35 && z < 65) continue;
    if (Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < 78) continue;
    const h = 6.5 + rand() * 5.8;
    const yaw = rand() * Math.PI * 2;
    const lean = (rand() - 0.5) * 0.07;
    if (attempt % 2 === 0) {
      const s = h / pineBotanicalA.nativeHeight;
      botATf.push({ position: [x, y - 0.3, z], rotation: [lean, yaw, -lean], scale: [s, s, s] });
    } else {
      const s = h / pineBotanicalB.nativeHeight;
      botBTf.push({ position: [x, y - 0.3, z], rotation: [lean, yaw, -lean], scale: [s, s, s] });
    }
  }

  const out: AuraNodeInput[] = [];
  if (botATf.length) {
    out.push(
      instances.custom(pineBotanicalA.trunk, { name: "maritime-pine-a-bark", transforms: botATf, material: pineBotanicalA.barkMaterial, castShadow: true, receiveShadow: true }) as unknown as AuraNodeInput,
      instances.custom(pineBotanicalA.leaves, { name: "maritime-pine-a-leaves", transforms: botATf, material: pineBotanicalA.leafMaterial, castShadow: true, receiveShadow: true }) as unknown as AuraNodeInput
    );
  }
  if (botBTf.length) {
    out.push(
      instances.custom(pineBotanicalB.trunk, { name: "maritime-pine-b-bark", transforms: botBTf, material: pineBotanicalB.barkMaterial, castShadow: true, receiveShadow: true }) as unknown as AuraNodeInput,
      instances.custom(pineBotanicalB.leaves, { name: "maritime-pine-b-leaves", transforms: botBTf, material: pineBotanicalB.leafMaterial, castShadow: true, receiveShadow: true }) as unknown as AuraNodeInput
    );
  }
  if (meshyPines.length) {
    out.push(instances.model(MESHY_ASSETS.pwPineTree, { name: "meshy-pine-forest", scaleMode: "world", role: "setDressing", castShadow: true, receiveShadow: true, transforms: meshyPines }) as unknown as AuraNodeInput);
  }
  if (meshyCypresses.length) {
    out.push(instances.model(MESHY_ASSETS.pwCypressTree, { name: "meshy-cypress-forest", scaleMode: "world", role: "setDressing", castShadow: true, receiveShadow: true, transforms: meshyCypresses }) as unknown as AuraNodeInput);
  }
  return out;
}

// ---- landmarks ------------------------------------------------------------------

/** Every landmark assembly: baked static infrastructure + Meshy-6 3D village cottages, boats, lighthouse, and radar bunker. */
export function landmarkNodes(): AuraNodeInput[] {
  const baked = bakeStatic("landmarks", [
    ...harbourVillageParts(),
    ...signalMastParts(),
    ...windTurbineParts(),
    ...bridgeParts(),
    ...roadParts()
  ]);

  // 3D Meshy coastal cottages for every village house
  const cottagePools: [T[], T[], T[]] = [[], [], []];
  for (const house of VILLAGE_HOUSES) {
    const idx = Math.abs(house.style) % 3;
    const sx = house.w / 1.5;
    const sy = (house.h * 1.35) / 1.85;
    const sz = house.d / 1.5;
    cottagePools[idx]!.push({
      position: [house.x, house.floor - 0.05, house.z],
      rotation: [0, house.yaw, 0],
      scale: [sx, sy, sz]
    });
  }
  const cottageAssets = [MESHY_ASSETS.pwCottageA, MESHY_ASSETS.pwCottageB, MESHY_ASSETS.pwCottageC] as const;
  const meshyNodes: AuraNodeInput[] = [];
  cottagePools.forEach((transforms, idx) => {
    if (transforms.length > 0) {
      meshyNodes.push(
        instances.model(cottageAssets[idx]!, { name: `meshy-village-cottages-${idx}`, scaleMode: "world", role: "setDressing", castShadow: true, receiveShadow: true, transforms }) as unknown as AuraNodeInput
      );
    }
  });

  // 3D Meshy moored harbor boats
  const quayZ = -30;
  const boats: readonly [number, number, number, boolean][] = [
    [VILLAGE.x + 9, quayZ + 12, 0.1, true],
    [VILLAGE.x - 1, quayZ + 20, -0.08, false],
    [VILLAGE.x + 9.5, quayZ + 26, 0.05, true],
    [VILLAGE.x - 34, quayZ + 9, 1.5, false],
    [VILLAGE.x + 38, quayZ + 10, 1.7, true],
    [VILLAGE.x - 60, 2, 0.9, false]
  ];
  boats.forEach(([bx, bz, yaw, trawler], i) => {
    meshyNodes.push(
      model(trawler ? MESHY_ASSETS.pwFishingBoat : MESHY_ASSETS.pwSailboat, {
        name: `meshy-boat-${i}`,
        targetMaxDimension: trawler ? 8.5 : 7.2,
        role: "setDressing",
        castShadow: true,
        receiveShadow: true
      }).position(bx, 0.05, bz).rotate(0, yaw, 0) as unknown as AuraNodeInput
    );
  });

  // 3D Meshy coastal lighthouse & hilltop radar fortress
  const lhY = worldHeight(LIGHTHOUSE.x, LIGHTHOUSE.z);
  meshyNodes.push(
    model(MESHY_ASSETS.pwLighthouse, {
      name: "meshy-lighthouse",
      targetHeight: LIGHTHOUSE.height + 5,
      role: "setDressing",
      castShadow: true,
      receiveShadow: true
    }).position(LIGHTHOUSE.x, lhY - 0.5, LIGHTHOUSE.z) as unknown as AuraNodeInput
  );
  const rdY = worldHeight(RADAR_SITE.x, RADAR_SITE.z);
  meshyNodes.push(
    model(MESHY_ASSETS.pwRadarBunker, {
      name: "meshy-radar-bunker",
      targetHeight: 15,
      role: "setDressing",
      castShadow: true,
      receiveShadow: true
    }).position(RADAR_SITE.x, rdY - 0.6, RADAR_SITE.z).rotate(0, 0.4, 0) as unknown as AuraNodeInput
  );

  return [...baked, ...meshyNodes];
}

// ---- clouds ---------------------------------------------------------------------

const CLOUD_LIT = material.pbr({ name: "cloud lit", color: "#fff1df", roughness: 1, metalness: 0, emissive: "#ffd9b0", emissiveIntensity: 0.08 });
const CLOUD_SHADE = material.pbr({ name: "cloud base shade", color: "#c9c1c4", roughness: 1, metalness: 0, emissive: "#b5a7a8", emissiveIntensity: 0.06 });

/** Cumulus layers the course flies past: clusters of overlapping flattened puffs at 110, 170 and 260 m. */
export function cloudNodes(): AuraNodeInput[] {
  const rand = seededRandom(6161);
  const lit: T[] = [];
  const shade: T[] = [];
  const layers = [
    { y: 110, count: 9, spread: [-1100, 450, -760, 380] as const, size: 34 },
    { y: 170, count: 11, spread: [-1700, 1100, -1300, 900] as const, size: 52 },
    { y: 260, count: 9, spread: [-2400, 1800, -1900, 1500] as const, size: 80 }
  ];
  for (const layer of layers) {
    for (let c = 0; c < layer.count; c += 1) {
      const cx = layer.spread[0] + rand() * (layer.spread[1] - layer.spread[0]);
      const cz = layer.spread[2] + rand() * (layer.spread[3] - layer.spread[2]);
      const s = layer.size * (0.7 + rand() * 0.6);
      const puffs = 6 + Math.floor(rand() * 5);
      for (let k = 0; k < puffs; k += 1) {
        const a = rand() * Math.PI * 2;
        const r = rand() * s * 0.9;
        const ps = s * (0.45 + rand() * 0.45) * (1 - (r / s) * 0.35);
        const px = cx + Math.cos(a) * r * 1.3, pz = cz + Math.sin(a) * r * 0.8;
        const py = layer.y + rand() * s * 0.25 + ps * 0.12;
        lit.push({ position: [px, py + ps * 0.12, pz], rotation: [0, rand() * 3, 0], scale: [ps * 1.25, ps * 0.62, ps] });
        shade.push({ position: [px, py - ps * 0.12, pz], rotation: [0, rand() * 3, 0], scale: [ps * 1.15, ps * 0.4, ps * 0.92] });
      }
    }
  }
  return [
    instances.sphere({ name: "cloud-puffs-lit", material: CLOUD_LIT, castShadow: false, receiveShadow: false, transforms: lit, params: { widthSegments: 10, heightSegments: 7 } }),
    instances.sphere({ name: "cloud-puffs-base", material: CLOUD_SHADE, castShadow: false, receiveShadow: false, transforms: shade, params: { widthSegments: 10, heightSegments: 6 } })
  ];
}

/** Horizon cloud bank: a low ring of long flattened puffs out at 3 to 3.6 km, read through the fog. */
export function horizonBankNodes(): AuraNodeInput[] {
  const rand = seededRandom(7272);
  const puffs: T[] = [];
  for (let i = 0; i < 46; i += 1) {
    const a = (i / 46) * Math.PI * 2 + rand() * 0.1;
    const r = 3000 + rand() * 600;
    const s = 160 + rand() * 140;
    puffs.push({ position: [-300 + Math.cos(a) * r, 40 + rand() * 50, -150 + Math.sin(a) * r], rotation: [0, -a, 0], scale: [s * 0.8, s * 0.22, s * 2.4] });
  }
  return [instances.sphere({ name: "horizon-cloud-bank", material: CLOUD_LIT, castShadow: false, receiveShadow: false, transforms: puffs, params: { widthSegments: 12, heightSegments: 6 } })];
}

/** Sea floor plate under the archipelago, so shallow water reads over sand, never the sky. */
export function seaFloorNode(): AuraNodeInput {
  return primitives.box({ name: "sea-floor", material: material.pbr({ name: "sea floor", color: "#3d4a45", roughness: 1, metalness: 0 }), castShadow: false, receiveShadow: false })
    .position(-300, -31, -150).scale([9000, 1, 9000]);
}
