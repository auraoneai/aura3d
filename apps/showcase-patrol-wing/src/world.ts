// Patrol Wing world scene: the archipelago terrain, sea, forest, sea stacks,
// landmarks and cloud layers. Built once, shared headless and in the browser.
//
// Terrain: the play area is nine by six 192 m tiles. Each tile is a distance
// LOD group: within 700 m the full 4 m grid (the exact triangles the flight
// model crashes on, gameplay/terrain.ts), beyond it every 4th vertex (16 m).
// Tiles entirely under the sea are skipped (the ocean covers them). The far
// islands outside the play area are one coarse 24 m mesh each, faded by the
// aerial-perspective fog toward the sky colour.
import { geometry, groups, instances, material, primitives, type AuraNodeInput } from "@aura3d/engine";
import { createFbm2D, seededRandom } from "@aura3d/engine/procedural";
import { CORE, CORE_MAX_X, CORE_MAX_Z, coreGrid, ISLANDS, worldHeightAnalytic } from "./gameplay/terrain";
import { PINES } from "./gameplay/course-data";
import { SEA_STACKS } from "./gameplay/world-layout";
import { bakeStatic } from "./bake";
import { bridgeParts, harbourVillageParts, lighthouseParts, radarStationParts, roadParts, signalMastParts, windTurbineParts } from "./landmarks";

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

const PINE_BARK = material.pbr({ name: "pine bark", color: "#5b3c26", roughness: 0.92, metalness: 0 });
const PINE_NEEDLES = material.felt({ name: "pine needles shade", color: "#223a26", roughness: 0.9 });
const PINE_NEEDLES_LIGHT = material.felt({ name: "pine needles sunlit", color: "#46622f", roughness: 0.88 });

type T = { position: V3; rotation?: V3; scale: V3 };

/**
 * Coastal pines from the shared layout (gameplay/world-layout.ts; each is
 * also a collider): a tapering trunk and three stacked needle tiers in two
 * greens, three instanced draws for the whole forest.
 */
export function forestNodes(): AuraNodeInput[] {
  const trunks: T[] = [];
  const dark: T[] = [];
  const light: T[] = [];
  const TIERS = [
    { at: 0.34, w: 0.5, hgt: 0.42, dark: true },
    { at: 0.56, w: 0.4, hgt: 0.38, dark: true },
    { at: 0.78, w: 0.27, hgt: 0.34, dark: false }
  ] as const;
  for (const [i, p] of PINES.entries()) {
    const lean = (((i * 37) % 11) / 11 - 0.5) * 0.06;
    trunks.push({ position: [p.x, p.y + p.h * 0.2, p.z], rotation: [lean, 0, -lean], scale: [0.22 + p.h * 0.025, p.h * 0.45, 0.22 + p.h * 0.025] });
    TIERS.forEach((tier, k) => {
      const jitter = ((i * 13 + k * 7) % 9) / 9;
      const tw = p.h * tier.w * (0.9 + jitter * 0.2);
      (tier.dark ? dark : light).push({
        position: [p.x, p.y + p.h * tier.at, p.z],
        rotation: [lean * 0.6, p.x * 1.7 + k * 0.9, -lean * 0.6],
        scale: [tw, p.h * tier.hgt, tw * (0.86 + jitter * 0.2)]
      });
    });
  }
  return [
    instances.cylinder({ name: "pine-trunks", material: PINE_BARK, castShadow: false, receiveShadow: true, transforms: trunks, params: { radiusTop: 0.35, radialSegments: 5 } }),
    instances.cone({ name: "pine-tiers-dark", material: PINE_NEEDLES, castShadow: true, receiveShadow: true, transforms: dark, params: { radius: 1, radialSegments: 7 } }),
    instances.cone({ name: "pine-tiers-light", material: PINE_NEEDLES_LIGHT, castShadow: true, receiveShadow: true, transforms: light, params: { radius: 1, radialSegments: 7 } })
  ];
}

// ---- landmarks ------------------------------------------------------------------

/** Every landmark assembly, baked to one draw per material. */
export function landmarkNodes(): AuraNodeInput[] {
  return bakeStatic("landmarks", [
    ...lighthouseParts(),
    ...harbourVillageParts(),
    ...radarStationParts(),
    ...signalMastParts(),
    ...windTurbineParts(),
    ...bridgeParts(),
    ...roadParts()
  ]);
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
