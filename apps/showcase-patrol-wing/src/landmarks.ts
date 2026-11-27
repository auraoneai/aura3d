// Patrol Wing landmarks: the procedural set pieces that give the island a
// sense of place. Every one is multi-part and multi-material (PRD §7.8 item
// 8), stands on the shared world height, and is baked to one draw per
// material by src/bake.ts; repeated pieces (houses, turbines, posts) are
// generated per instance and merged. The solid ones the plane can reach
// (lighthouse, radar, mast, turbine towers, bridge) are colliders in
// gameplay/course-data.ts OBSTACLES.
import { geometry, material, primitives, type AuraNodeInput } from "@aura3d/engine";
import { latheGeometry } from "@aura3d/engine/procedural";
import { BRIDGE, LIGHTHOUSE, RADAR_SITE, ROADS, SIGNAL_MAST, TURBINE_BLADE, TURBINE_HUB, TURBINES, VILLAGE_HOUSES } from "./gameplay/course-data";
import { VILLAGE } from "./gameplay/world-layout";
import { worldHeight } from "./gameplay/terrain";
import { unitRoof } from "./bake";

type V3 = readonly [number, number, number];

const STONE = material.pbr({ name: "lighthouse stone", color: "#d9d2c3", roughness: 0.82, metalness: 0 });
const BAND_RED = material.pbr({ name: "lighthouse band red", color: "#a8301f", roughness: 0.6, metalness: 0.05 });
const GALLERY_IRON = material.pbr({ name: "gallery iron", color: "#2a2d30", roughness: 0.45, metalness: 0.75 });
const LANTERN_GLASS = material.pbr({ name: "lantern glass", color: "#3d4a52", roughness: 0.06, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 });
const LANTERN_LAMP = material.emissive({ name: "lighthouse lamp", color: "#ffe9b0", emissive: "#ffd27a", emissiveIntensity: 2.4 });
const KEEPER_WALL = material.pbr({ name: "cottage whitewash", color: "#e7e0d2", roughness: 0.88, metalness: 0 });
const ROOF_SLATE = material.pbr({ name: "roof slate", color: "#3c4046", roughness: 0.72, metalness: 0.05 });
const ROOF_TERRACOTTA = material.pbr({ name: "roof terracotta", color: "#a65a3a", roughness: 0.74, metalness: 0 });
const WALL_OCHRE = material.pbr({ name: "house wall ochre", color: "#d8b582", roughness: 0.9, metalness: 0 });
const WALL_WHITE = material.pbr({ name: "house wall white", color: "#ece6da", roughness: 0.9, metalness: 0 });
const WALL_BLUE = material.pbr({ name: "house wall pale blue", color: "#a9bfc8", roughness: 0.9, metalness: 0 });
const WINDOW = material.pbr({ name: "house window", color: "#2b3138", roughness: 0.2, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.1 });
const DOOR_WOOD = material.pbr({ name: "door wood", color: "#5a3b26", roughness: 0.8, metalness: 0 });
const CHIMNEY = material.pbr({ name: "chimney brick", color: "#8a5a44", roughness: 0.9, metalness: 0 });
const QUAY = material.pbr({ name: "quay stone", color: "#8f877a", roughness: 0.93, metalness: 0 });
const TIMBER = material.pbr({ name: "jetty timber", color: "#6b5440", roughness: 0.9, metalness: 0 });
const HULL_WHITE = material.pbr({ name: "boat hull white", color: "#e8e4dc", roughness: 0.5, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2 });
const HULL_RED = material.pbr({ name: "boat hull red", color: "#9c3324", roughness: 0.5, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2 });
const HULL_BLUE = material.pbr({ name: "boat hull blue", color: "#2f5878", roughness: 0.5, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2 });
const CONCRETE = material.pbr({ name: "landmark concrete", color: "#9a948a", roughness: 0.9, metalness: 0 });
const STEEL = material.pbr({ name: "landmark steel", color: "#55595d", roughness: 0.45, metalness: 0.7 });
const STEEL_RED = material.pbr({ name: "bridge steel red", color: "#9b3a25", roughness: 0.55, metalness: 0.35 });
const ASPHALT = material.pbr({ name: "road asphalt", color: "#3f3d3a", roughness: 0.95, metalness: 0 });
const TURBINE_WHITE = material.pbr({ name: "turbine white", color: "#ecebe7", roughness: 0.4, metalness: 0.05, clearcoat: 0.4, clearcoatRoughness: 0.25 });
const RADOME = material.pbr({ name: "radome white", color: "#e9e7e1", roughness: 0.5, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.3 });
const DISH = material.pbr({ name: "radar dish aluminium", color: "#c9cdd0", roughness: 0.32, metalness: 0.85, doubleSided: true });
const TOWER_RED = material.pbr({ name: "tower paint signal red", color: "#b3321f", roughness: 0.55, metalness: 0.15 });
const TOWER_WHITE = material.pbr({ name: "tower paint white", color: "#e8e2d6", roughness: 0.55, metalness: 0.1 });
const LAMP_RED = material.emissive({ name: "aviation lamp red", color: "#ff3b26", emissive: "#ff3b26", emissiveIntensity: 2.2 });
const LAMP_WARM = material.emissive({ name: "harbour lamp warm", color: "#ffcf8a", emissive: "#ffb35a", emissiveIntensity: 1.5 });

const gy = (x: number, z: number): number => worldHeight(x, z);

/** Thin box from `a` to `b` (a strut), `t` thick (local +Y along the strut, engine ZYX order). */
function strut(name: string, a: V3, b: V3, t: number, mat = STEEL, castShadow = true): AuraNodeInput {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  const yaw = Math.atan2(dx, dz);
  const pitch = Math.acos(Math.max(-1, Math.min(1, dy / (len || 1))));
  return primitives.box({ name, material: mat, castShadow, receiveShadow: false })
    .position((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
    .rotate(pitch, yaw, 0)
    .scale([t, len, t]);
}

/** Lowest and highest ground under a disc. */
function groundRange(x: number, z: number, r: number): { readonly min: number; readonly max: number } {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const h = gy(x + Math.cos(a) * r, z + Math.sin(a) * r);
    min = Math.min(min, h);
    max = Math.max(max, h);
  }
  const c = gy(x, z);
  return { min: Math.min(min, c), max: Math.max(max, c) };
}

// ---------------------------------------------------------------- lighthouse --

const TOWER_PROFILE = latheGeometry({ profile: [[2.3, 0], [2.15, 6], [1.95, 12], [1.75, 18], [1.6, 24]], segments: 28 });
const DOME_PROFILE = latheGeometry({ profile: [[1.35, 0], [1.25, 0.5], [0.95, 0.95], [0.5, 1.25], [0.08, 1.4], [0, 1.42]], segments: 24 });

/**
 * Lighthouse on the west headland: a tapered stone tower with red bands, an
 * iron gallery with a rail, a glazed lantern room with a lit lamp and a
 * domed cap, plus a keeper's cottage with a slate roof and a boundary wall.
 */
export function lighthouseParts(): AuraNodeInput[] {
  const { x, z, height } = LIGHTHOUSE;
  const g = groundRange(x, z, 3);
  const y0 = g.max;
  const nodes: AuraNodeInput[] = [
    primitives.cylinder({ name: "lighthouse-plinth", material: CONCRETE, castShadow: true }).position(x, (y0 + g.min - 1) / 2 + 0.2, z).scale([6.2, y0 - g.min + 1.4, 6.2]),
    geometry.custom(TOWER_PROFILE, { name: "lighthouse-tower", material: STONE, castShadow: true, receiveShadow: true }).position(x, y0 + 0.2, z)
  ];
  for (const [i, at] of [7, 14, 20].entries()) {
    const r = 2.15 - (at / 24) * 0.55;
    nodes.push(primitives.cylinder({ name: `lighthouse-band-${i}`, material: BAND_RED, castShadow: false }).position(x, y0 + 0.2 + at, z).scale([r * 2 + 0.06, 2.2, r * 2 + 0.06]));
  }
  const top = y0 + 0.2 + height;
  nodes.push(
    primitives.cylinder({ name: "lighthouse-gallery", material: GALLERY_IRON, castShadow: true }).position(x, top + 0.15, z).scale([4.6, 0.3, 4.6]),
    primitives.torus({ name: "lighthouse-rail", material: GALLERY_IRON, castShadow: false, params: { tube: 0.04 } }).position(x, top + 1.1, z).rotate(Math.PI / 2, 0, 0).scale([5.1, 5.1, 1]),
    primitives.cylinder({ name: "lighthouse-lantern-base", material: BAND_RED, castShadow: true }).position(x, top + 0.75, z).scale([2.8, 0.9, 2.8]),
    primitives.cylinder({ name: "lighthouse-lantern-glass", material: LANTERN_GLASS, castShadow: false, params: { radialSegments: 12 } }).position(x, top + 2.25, z).scale([2.5, 2.1, 2.5]),
    primitives.sphere({ name: "lighthouse-lamp", material: LANTERN_LAMP, castShadow: false }).position(x, top + 2.2, z).scale(1.1),
    geometry.custom(DOME_PROFILE, { name: "lighthouse-dome", material: BAND_RED, castShadow: true }).position(x, top + 3.3, z),
    primitives.cylinder({ name: "lighthouse-finial", material: GALLERY_IRON }).position(x, top + 5.0, z).scale([0.12, 0.8, 0.12])
  );
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * Math.PI * 2;
    nodes.push(primitives.box({ name: `lighthouse-mullion-${i}`, material: GALLERY_IRON, castShadow: false }).position(x + Math.cos(a) * 1.26, top + 2.25, z + Math.sin(a) * 1.26).rotate(0, -a, 0).scale([0.08, 2.1, 0.08]));
    nodes.push(strut(`lighthouse-baluster-${i}`, [x + Math.cos(a) * 2.5, top + 0.3, z + Math.sin(a) * 2.5], [x + Math.cos(a) * 2.5, top + 1.1, z + Math.sin(a) * 2.5], 0.05, GALLERY_IRON, false));
  }
  // Keeper's cottage inland of the tower.
  const cx = x + 13, cz = z + 4;
  const cg = groundRange(cx, cz, 4);
  nodes.push(...houseParts("keeper-cottage", cx, cz, cg.max, 0.25, 7, 4.4, 3, KEEPER_WALL, ROOF_SLATE, cg.min));
  // Low boundary wall around the yard.
  for (let i = 0; i < 14; i += 1) {
    const a0 = (i / 14) * Math.PI * 2, a1 = ((i + 1) / 14) * Math.PI * 2;
    const ax = x + 5 + Math.cos(a0) * 13, az = z + 2 + Math.sin(a0) * 9;
    const bx = x + 5 + Math.cos(a1) * 13, bz = z + 2 + Math.sin(a1) * 9;
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    const h = gy(mx, mz);
    if (h < 0.5) continue;
    nodes.push(primitives.box({ name: `lighthouse-wall-${i}`, material: QUAY, castShadow: true }).position(mx, h + 0.35, mz).rotate(0, Math.atan2(bx - ax, bz - az), 0).scale([0.5, 1.3, Math.hypot(bx - ax, bz - az) + 0.2]));
  }
  return nodes;
}

// ------------------------------------------------------------------- houses --

/**
 * One house: walls, gable roof with eaves overhang, chimney, a door and
 * windows on both long faces, on a plinth reaching below the lowest ground.
 */
function houseParts(name: string, x: number, z: number, floor: number, yaw: number, w: number, d: number, h: number, wall: typeof WALL_WHITE, roof: typeof ROOF_SLATE, low = floor): AuraNodeInput[] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // Local (lx along the ridge, lz across) to world; engine yaw turns local +Z toward +X by `yaw`.
  const at = (lx: number, ly: number, lz: number): [number, number, number] => [x + lx * c + lz * s, floor + ly, z - lx * s + lz * c];
  const nodes: AuraNodeInput[] = [
    primitives.box({ name: `${name}-plinth`, material: QUAY, castShadow: true }).position(x, (floor + low) / 2 - 0.4, z).rotate(0, yaw, 0).scale([w + 0.4, floor - low + 0.9, d + 0.4]),
    primitives.box({ name: `${name}-walls`, material: wall, castShadow: true }).position(...at(0, h / 2, 0)).rotate(0, yaw, 0).scale([w, h, d]),
    geometry.custom(unitRoof(), { name: `${name}-roof`, material: roof, castShadow: true }).position(...at(0, h, 0)).rotate(0, yaw, 0).scale([w + 0.5, d * 0.42, d + 0.6]),
    primitives.box({ name: `${name}-chimney`, material: CHIMNEY, castShadow: true }).position(...at(w * 0.3, h + d * 0.36, d * 0.12)).rotate(0, yaw, 0).scale([0.5, d * 0.5, 0.5]),
    primitives.box({ name: `${name}-door`, material: DOOR_WOOD, castShadow: false }).position(...at(-w * 0.18, 0.95, d / 2 + 0.02)).rotate(0, yaw, 0).scale([0.9, 1.9, 0.06])
  ];
  const windows = Math.max(1, Math.round(w / 2.6));
  for (let i = 0; i < windows; i += 1) {
    const lx = -w / 2 + ((i + 0.5) / windows) * w;
    for (const side of [1, -1]) {
      if (side === 1 && Math.abs(lx + w * 0.18) < 0.9) continue;
      nodes.push(primitives.box({ name: `${name}-window-${i}-${side}`, material: WINDOW, castShadow: false }).position(...at(lx, h * 0.6, (d / 2 + 0.02) * side)).rotate(0, yaw, 0).scale([0.8, 0.9, 0.05]));
    }
  }
  return nodes;
}

/** Harbour village on the bay's north shore: houses stepped up the slope, a quay, a jetty, moored boats and lamps. */
export function harbourVillageParts(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  const walls = [WALL_WHITE, WALL_OCHRE, WALL_BLUE, WALL_WHITE];
  const roofs = [ROOF_TERRACOTTA, ROOF_TERRACOTTA, ROOF_SLATE];
  for (const house of VILLAGE_HOUSES) {
    nodes.push(...houseParts(`village-house-${house.style}`, house.x, house.z, house.floor, house.yaw, house.w, house.d, house.h, walls[house.style % walls.length]!, roofs[house.style % roofs.length]!, house.low));
  }
  // Quay along the shore and a timber jetty out into the bay.
  const quayZ = -30;
  for (let i = 0; i < 12; i += 1) {
    const qx = VILLAGE.x - 66 + i * 11;
    const shore = gy(qx, quayZ);
    nodes.push(primitives.box({ name: `quay-${i}`, material: QUAY, castShadow: true, receiveShadow: true }).position(qx, Math.min(shore, 1.2) / 2 - 1.2, quayZ).scale([11.2, Math.max(4, 4 + Math.min(shore, 1.2)), 6]));
  }
  for (let i = 0; i < 10; i += 1) {
    const jz = quayZ + 4 + i * 3.4;
    nodes.push(primitives.box({ name: `jetty-deck-${i}`, material: TIMBER, castShadow: true }).position(VILLAGE.x + 4, 1.15, jz).scale([3, 0.22, 3.3]));
    for (const side of [-1, 1]) nodes.push(primitives.cylinder({ name: `jetty-pile-${i}-${side}`, material: TIMBER, castShadow: true, params: { radialSegments: 8 } }).position(VILLAGE.x + 4 + side * 1.4, -0.9, jz).scale([0.3, 4.2, 0.3]));
  }
  // Moored boats: hull, deck house, mast.
  const boats: readonly [number, number, number, typeof HULL_WHITE][] = [
    [VILLAGE.x + 9, quayZ + 12, 0.1, HULL_WHITE], [VILLAGE.x - 1, quayZ + 20, -0.08, HULL_RED], [VILLAGE.x + 9.5, quayZ + 26, 0.05, HULL_BLUE],
    [VILLAGE.x - 34, quayZ + 9, 1.5, HULL_RED], [VILLAGE.x + 38, quayZ + 10, 1.7, HULL_WHITE], [VILLAGE.x - 60, 2, 0.9, HULL_BLUE]
  ];
  boats.forEach(([bx, bz, yaw, hull], i) => {
    nodes.push(
      primitives.capsule({ name: `boat-${i}-hull`, material: hull, castShadow: true }).position(bx, 0.25, bz).rotate(Math.PI / 2, yaw, 0).scale([1.9, 6.4, 1.1]),
      primitives.box({ name: `boat-${i}-cabin`, material: WALL_WHITE, castShadow: true }).position(bx - Math.sin(yaw) * 0.6, 1.05, bz - Math.cos(yaw) * 0.6).rotate(0, yaw, 0).scale([1.3, 0.9, 1.8]),
      primitives.cylinder({ name: `boat-${i}-mast`, material: TIMBER, castShadow: false, params: { radialSegments: 6 } }).position(bx + Math.sin(yaw) * 0.8, 3.2, bz + Math.cos(yaw) * 0.8).scale([0.1, 5, 0.1])
    );
  });
  // Harbour lamps along the quay.
  for (let i = 0; i < 6; i += 1) {
    const lx = VILLAGE.x - 55 + i * 22;
    nodes.push(
      primitives.cylinder({ name: `quay-lamp-post-${i}`, material: GALLERY_IRON, castShadow: false, params: { radialSegments: 6 } }).position(lx, 2.6, quayZ - 2.2).scale([0.14, 3.2, 0.14]),
      primitives.sphere({ name: `quay-lamp-${i}`, material: LAMP_WARM, castShadow: false }).position(lx, 4.3, quayZ - 2.2).scale(0.42)
    );
  }
  return nodes;
}

// -------------------------------------------------------------- radar ridge --

/**
 * Radar station on the north ridge summit: a fenced concrete pad, an
 * operations block with a window band, a white radome on a drum, a rotating-
 * style search dish on a lattice tripod and a red-banded mast with a lamp.
 */
export function radarStationParts(): AuraNodeInput[] {
  const { x, z } = RADAR_SITE;
  const g = groundRange(x, z, 12);
  const y0 = g.max + 0.3;
  const nodes: AuraNodeInput[] = [
    primitives.box({ name: "radar-pad", material: CONCRETE, castShadow: true, receiveShadow: true }).position(x, (y0 + g.min - 2) / 2, z).rotate(0, 0.4, 0).scale([26, y0 - g.min + 2, 20]),
    primitives.box({ name: "radar-block", material: WALL_WHITE, castShadow: true }).position(x - 6, y0 + 1.8, z + 4).rotate(0, 0.4, 0).scale([9, 3.6, 5]),
    primitives.box({ name: "radar-block-windows", material: WINDOW, castShadow: false }).position(x - 6 + Math.sin(0.4) * 2.53, y0 + 2.3, z + 4 + Math.cos(0.4) * 2.53).rotate(0, 0.4, 0).scale([7.5, 0.8, 0.06]),
    primitives.box({ name: "radar-block-roof", material: STEEL, castShadow: true }).position(x - 6, y0 + 3.7, z + 4).rotate(0, 0.4, 0).scale([9.4, 0.25, 5.4]),
    primitives.cylinder({ name: "radar-drum", material: CONCRETE, castShadow: true }).position(x + 4, y0 + 2.5, z - 2).scale([6, 5, 6]),
    primitives.sphere({ name: "radar-radome", material: RADOME, castShadow: true }).position(x + 4, y0 + 7.2, z - 2).scale([7.6, 7.2, 7.6]),
    primitives.cylinder({ name: "radar-dish-turntable", material: STEEL, castShadow: true }).position(x - 2, y0 + 8.2, z - 6).scale([1.4, 0.5, 1.4])
  ];
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2 + 0.3;
    nodes.push(strut(`radar-tripod-${i}`, [x - 2 + Math.cos(a) * 2.4, y0, z - 6 + Math.sin(a) * 2.4], [x - 2, y0 + 8, z - 6], 0.22, STEEL));
  }
  // Search antenna: a wide curved reflector bar on the turntable.
  const dish = latheGeometry({ profile: [[0, 0], [0.4, 0.05], [0.8, 0.2], [1.0, 0.32], [1.02, 0.36]], segments: 28 });
  nodes.push(geometry.custom(dish, { name: "radar-search-dish", material: DISH, castShadow: true }).position(x - 2, y0 + 10.2, z - 6).rotate(Math.PI / 2 - 0.35, 1.1, 0).scale([3.6, 1.4, 1.6]));
  for (let i = 0; i < 5; i += 1) {
    nodes.push(primitives.cylinder({ name: `radar-mast-band-${i}`, material: i % 2 === 0 ? TOWER_RED : TOWER_WHITE, castShadow: true, params: { radialSegments: 10 } }).position(x - 10, y0 + 1.3 + i * 2.6, z - 5).scale([0.5, 2.6, 0.5]));
  }
  nodes.push(primitives.sphere({ name: "radar-mast-lamp", material: LAMP_RED, castShadow: false }).position(x - 10, y0 + 14.2, z - 5).scale(0.6));
  // Perimeter fence posts.
  for (let i = 0; i < 20; i += 1) {
    const a = (i / 20) * Math.PI * 2;
    const fx = x + Math.cos(a) * 15, fz = z + Math.sin(a) * 12;
    nodes.push(primitives.box({ name: `radar-fence-${i}`, material: STEEL, castShadow: false }).position(fx, gy(fx, fz) + 0.9, fz).scale([0.12, 1.8, 0.12]));
  }
  return nodes;
}

// ------------------------------------------------------------- signal mast --

/** Guyed signal mast on the south ridge: banded lattice-free pole, guy wires, a lamp. */
export function signalMastParts(): AuraNodeInput[] {
  const { x, z, height } = SIGNAL_MAST;
  const g = groundRange(x, z, 2);
  const y0 = g.max + 0.2;
  const nodes: AuraNodeInput[] = [primitives.box({ name: "mast-footing", material: CONCRETE, castShadow: true }).position(x, (y0 + g.min - 1) / 2, z).scale([3, y0 - g.min + 1, 3])];
  const bands = 8;
  for (let i = 0; i < bands; i += 1) {
    const r = 0.9 - (i / bands) * 0.45;
    nodes.push(primitives.cylinder({ name: `mast-band-${i}`, material: i % 2 === 0 ? TOWER_RED : TOWER_WHITE, castShadow: true, params: { radialSegments: 10 } }).position(x, y0 + (i + 0.5) * (height / bands), z).scale([r, height / bands, r]));
  }
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI * 2 + 0.5;
    const gx = x + Math.cos(a) * height * 0.5, gz = z + Math.sin(a) * height * 0.5;
    nodes.push(strut(`mast-guy-${i}`, [x, y0 + height * 0.82, z], [gx, gy(gx, gz) + 0.1, gz], 0.06, STEEL, false));
    nodes.push(primitives.box({ name: `mast-anchor-${i}`, material: CONCRETE, castShadow: true }).position(gx, gy(gx, gz) + 0.2, gz).scale([1, 0.8, 1]));
  }
  nodes.push(primitives.sphere({ name: "mast-lamp", material: LAMP_RED, castShadow: false }).position(x, y0 + height + 0.5, z).scale(0.7));
  return nodes;
}

// ------------------------------------------------------------ wind turbines --

/** Three-blade turbines on the valley's north slope: tapered tower, nacelle, hub, blades (static, feathered). */
export function windTurbineParts(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  TURBINES.forEach((t, i) => {
    const g = groundRange(t.x, t.z, 3);
    const y0 = g.max;
    const hub: V3 = [t.x + Math.sin(t.yaw) * 1.6, y0 + TURBINE_HUB, t.z + Math.cos(t.yaw) * 1.6];
    nodes.push(
      primitives.cylinder({ name: `turbine-${i}-footing`, material: CONCRETE, castShadow: true }).position(t.x, (y0 + g.min - 1) / 2, t.z).scale([6, y0 - g.min + 1.2, 6]),
      primitives.cylinder({ name: `turbine-${i}-tower`, material: TURBINE_WHITE, castShadow: true, params: { radialSegments: 14, radiusTop: 0.32, radiusBottom: 0.5 } }).position(t.x, y0 + TURBINE_HUB / 2, t.z).scale([2.6, TURBINE_HUB, 2.6]),
      primitives.capsule({ name: `turbine-${i}-nacelle`, material: TURBINE_WHITE, castShadow: true }).position(t.x - Math.sin(t.yaw) * 0.6, y0 + TURBINE_HUB + 0.6, t.z - Math.cos(t.yaw) * 0.6).rotate(Math.PI / 2, t.yaw, 0).scale([1.8, 5.4, 1.8]),
      primitives.sphere({ name: `turbine-${i}-hub`, material: TURBINE_WHITE, castShadow: true }).position(...hub).scale(1.5)
    );
    for (let k = 0; k < 3; k += 1) {
      const a = (k / 3) * Math.PI * 2 + i * 0.7;
      // Blade in the rotor plane (perpendicular to the yaw axis).
      const px = Math.cos(t.yaw), pz = -Math.sin(t.yaw);
      const tip: V3 = [hub[0] + px * Math.cos(a) * TURBINE_BLADE, hub[1] + Math.sin(a) * TURBINE_BLADE, hub[2] + pz * Math.cos(a) * TURBINE_BLADE];
      nodes.push(strut(`turbine-${i}-blade-${k}`, hub, tip, 0.55, TURBINE_WHITE));
    }
    nodes.push(primitives.sphere({ name: `turbine-${i}-lamp`, material: LAMP_RED, castShadow: false }).position(t.x - Math.sin(t.yaw) * 2.8, y0 + TURBINE_HUB + 1.7, t.z - Math.cos(t.yaw) * 2.8).scale(0.35));
  });
  return nodes;
}

// ------------------------------------------------------------------- bridge --

/** Road bridge from the north coast to the north islet: deck, rails, piers, a red steel truss. */
export function bridgeParts(): AuraNodeInput[] {
  const { x, fromZ, toZ, deckY } = BRIDGE;
  const len = fromZ - toZ;
  const midZ = (fromZ + toZ) / 2;
  const nodes: AuraNodeInput[] = [
    primitives.box({ name: "bridge-deck", material: CONCRETE, castShadow: true, receiveShadow: true }).position(x, deckY, midZ).scale([8, 0.9, len]),
    primitives.box({ name: "bridge-road", material: ASPHALT, castShadow: false, receiveShadow: true }).position(x, deckY + 0.47, midZ).scale([6.4, 0.05, len])
  ];
  for (const side of [-1, 1]) {
    nodes.push(primitives.box({ name: `bridge-rail-${side}`, material: STEEL, castShadow: false }).position(x + side * 3.8, deckY + 1.3, midZ).scale([0.15, 0.15, len]));
    nodes.push(primitives.box({ name: `bridge-chord-${side}`, material: STEEL_RED, castShadow: true }).position(x + side * 4.2, deckY + 7, midZ).scale([0.5, 0.5, len * 0.9]));
  }
  for (let i = 0; i < 5; i += 1) {
    const pz = fromZ - (len * (i + 0.5)) / 5;
    const floor = Math.min(gy(x, pz), -2);
    nodes.push(primitives.box({ name: `bridge-pier-${i}`, material: CONCRETE, castShadow: true }).position(x, (deckY - 0.4 + floor - 2) / 2, pz).scale([5.6, deckY - 0.4 - floor + 2, 3.2]));
    for (const side of [-1, 1]) {
      nodes.push(strut(`bridge-post-${i}-${side}`, [x + side * 4.2, deckY + 0.4, pz], [x + side * 4.2, deckY + 7, pz], 0.45, STEEL_RED));
      if (i < 4) {
        const nz = fromZ - (len * (i + 1.5)) / 5;
        nodes.push(strut(`bridge-diag-${i}-${side}`, [x + side * 4.2, deckY + 0.4, pz], [x + side * 4.2, deckY + 7, nz], 0.3, STEEL_RED));
      }
    }
  }
  return nodes;
}

// -------------------------------------------------------------------- roads --

/**
 * Roads: asphalt ribbons draped on the ground (one quad strip per road,
 * vertices sampled every 6 m and lifted 0.25 m), with pale verges. Returned
 * as custom geometry nodes (one per material after baking).
 */
export function roadParts(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  ROADS.forEach((road, ri) => {
    const pts: [number, number][] = [];
    for (let i = 0; i < road.length - 1; i += 1) {
      const a = road[i]!, b = road[i + 1]!;
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6));
      for (let k = 0; k < n; k += 1) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    pts.push([road[road.length - 1]![0], road[road.length - 1]![1]]);
    for (const [mat, half, lift, label] of [[ASPHALT, 2.6, 0.3, "asphalt"], [QUAY, 3.4, 0.22, "verge"]] as const) {
      const positions: [number, number, number][] = [];
      const indices: number[] = [];
      pts.forEach((p, i) => {
        const q = pts[Math.min(pts.length - 1, i + 1)]!, o = pts[Math.max(0, i - 1)]!;
        const dx = q[0] - o[0], dz = q[1] - o[1];
        const l = Math.hypot(dx, dz) || 1;
        const nx = -dz / l, nz = dx / l;
        for (const s of [-1, 1]) {
          const x = p[0] + nx * half * s, z = p[1] + nz * half * s;
          positions.push([x, Math.max(gy(x, z), gy(p[0], p[1])) + lift, z]);
        }
        if (i > 0) {
          const b = (i - 1) * 2;
          indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
      });
      const base = geometry.define({ positions, indices });
      const g = geometry.define({ positions, indices, normals: geometry.computeNormals(base) });
      nodes.push(geometry.custom(g, { name: `road-${ri}-${label}`, material: mat, castShadow: false, receiveShadow: true }));
    }
  });
  return nodes;
}
