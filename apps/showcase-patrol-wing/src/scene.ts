// Patrol Wing — fresh single-path scene builder (B5 port).
//
// One pure builder, shared headless and in the browser: island terrain is
// triangulated fresh from the extracted `islandHeight` data (no legacy sky
// builder), the pad and ring gates sit at the extracted course constants,
// and every moving part (plane, ghost, drones, orbs, next-ring beacon) is a
// runtime node the frame loop re-poses from salvaged sim state. The scene
// is built once; progress only re-poses, re-colors, and re-hides nodes.
import {
  camera,
  game,
  geometry,
  lights,
  looks,
  material,
  model,
  primitives,
  scene,
  type AuraCameraPose,
  type AuraCameraRig,
  type AuraCameraRigContext,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { HERO_TARGET_MAX_DIMENSION } from "./pose";
import {
  ISLAND_RADIUS,
  islandHeight,
  PAD_CENTER,
  PAD_HEADING_YAW,
  PAD_RADIUS,
  PAD_Y,
  RING_GATES
} from "./gameplay/course-data";

export const LOOK_ID = "golden-hour" as const;
export const LOOK_CATEGORY = "outdoor" as const;

/** Visual pools: 15 covers three overlapping 5-drone waves; 8 matches the
 *  salvaged arena orb pool. Sim state is never capped by these counts. */
export const DRONE_NODE_COUNT = 15;
export const ORB_NODE_COUNT = 8;
/** Drawn cannon rounds (matches gameplay/rounds.ts ROUND_POOL) and impact flashes. */
export const ROUND_NODE_COUNT = 12;
export const IMPACT_NODE_COUNT = 6;

export const RING_QUEUED = material.emissive({ name: "ring queued", color: "#274b63", emissive: "#2f7fb8", emissiveIntensity: 0.7 });
export const RING_ACTIVE = material.emissive({ name: "ring active", color: "#ffb14d", emissive: "#ff9a1f", emissiveIntensity: 1.6 });
export const RING_PASSED = material.emissive({ name: "ring passed", color: "#39d7a8", emissive: "#1fae82", emissiveIntensity: 1.2 });

const ISLAND_TURF = material.felt({ name: "island coastal turf", color: "#2d5a27", roughness: 0.86 });
const CLIFF_ROCK = material.planet("rocky", { name: "archipelago cliff rock", color: "#8c583a", roughness: 0.75 });
// Golden-hour sea: a deep, low-metal water with a soft sheen (no mirror chrome).
const OCEAN = material.pbr({ name: "archipelago ocean", color: "#123f5c", roughness: 0.22, metalness: 0.05, clearcoat: 0.6, clearcoatRoughness: 0.12 });
const SHORE_FOAM = material.felt({ name: "shoreline surf", color: "#c9dfe0", roughness: 0.7 });
// Runway: weathered concrete with darker asphalt shoulders and painted markings.
const RUNWAY_CONCRETE = material.pbr({ name: "runway concrete", color: "#9c968a", roughness: 0.88, metalness: 0 });
const RUNWAY_SHOULDER = material.pbr({ name: "runway asphalt shoulder", color: "#4a4741", roughness: 0.94, metalness: 0 });
const RUNWAY_PAINT = material.pbr({ name: "runway paint white", color: "#ece6d6", roughness: 0.6, metalness: 0 });
const RUNWAY_PAINT_AMBER = material.pbr({ name: "runway paint amber", color: "#e3a43a", roughness: 0.6, metalness: 0 });
const PAD_CONCRETE = material.pbr({ name: "helipad concrete", color: "#8a8478", roughness: 0.9, metalness: 0 });
// Hangar: painted corrugated sheet (cream walls, oxide-red roof) on a concrete plinth.
const HANGAR_WALL = material.pbr({ name: "hangar painted sheet", color: "#d8cdb4", roughness: 0.72, metalness: 0.12 });
const HANGAR_ROOF = material.pbr({ name: "hangar oxide roof", color: "#9a4b32", roughness: 0.66, metalness: 0.2 });
const HANGAR_DOOR = material.pbr({ name: "hangar door dark", color: "#2f3236", roughness: 0.6, metalness: 0.35 });
const HANGAR_TRIM = material.pbr({ name: "hangar trim", color: "#6d6a63", roughness: 0.7, metalness: 0.25 });
// Outer islets: ochre canyon rock with darker strata and a scrub cap.
const STACK_ROCK = material.planet("rocky", { name: "islet ochre rock", color: "#a96a3c", roughness: 0.86 });
const SCRUB = material.felt({ name: "islet scrub", color: "#4f6b2c", roughness: 0.9 });
// Coastal pines: bark trunk, two-tier needle canopy.
const PINE_BARK = material.pbr({ name: "pine bark", color: "#5b3c26", roughness: 0.92, metalness: 0 });
const PINE_NEEDLES = material.felt({ name: "pine needles", color: "#2f5a2a", roughness: 0.86 });
const PINE_NEEDLES_LIGHT = material.felt({ name: "pine needles sunlit", color: "#3f7334", roughness: 0.84 });
const BEACON = material.emissive({ name: "next ring beacon", color: "#59d7ff", emissive: "#59d7ff", emissiveIntensity: 1.1 });
const RUNWAY_LIGHT = material.emissive({ name: "runway edge light", color: "#ff9a1f", emissive: "#ff9a1f", emissiveIntensity: 1.35 });
const CONTRAIL_MAT = material.emissive({ name: "wingtip contrail", color: "#d8f3ff", emissive: "#7cd8ff", emissiveIntensity: 0.9 });
const AFTERBURNER_MAT = material.emissive({ name: "engine afterburner", color: "#ffb14d", emissive: "#ff7b1f", emissiveIntensity: 1.7 });
const TRACER_MAT = material.emissive({ name: "cannon tracer", color: "#fff08a", emissive: "#ffae2b", emissiveIntensity: 2.1 });
const MUZZLE_MAT = material.emissive({ name: "muzzle flash", color: "#fff3c4", emissive: "#ffc94d", emissiveIntensity: 2.6, opacity: 0.85 });
const IMPACT_MAT = material.emissive({ name: "round impact flash", color: "#ffe2a8", emissive: "#ff7b1f", emissiveIntensity: 2.4, opacity: 0.8 });
const PROP_DISC_MAT = material.pbr({ name: "propeller blur disc", color: "#2a2622", roughness: 0.6, metalness: 0.2, opacity: 0.28 });
const PROP_BLADE_MAT = material.pbr({ name: "propeller blade", color: "#1c1a18", roughness: 0.45, metalness: 0.35 });
const ORB = material.emissive({ name: "return fire orb", color: "#ff5d4d", emissive: "#ff3b26", emissiveIntensity: 1.8 });
// S5 art-direction compliance: non-practical materials must keep emissiveIntensity <= 0.1.
const GHOST = material.pbr({
  name: "ghost airframe shell",
  color: "#9fd8ff",
  roughness: 0.35,
  metalness: 0.15,
  emissive: "#9fd8ff",
  emissiveIntensity: 0.08
});

/**
 * Fresh island triangulation from the extracted height data: a regular XZ
 * grid sampled through `islandHeight`, cells outside the island radius
 * omitted so the ocean meets a real shoreline, with smooth accumulated
 * normals. Pure data in, buffers out — asserted headless.
 */
export function buildTerrainGeometry(resolution = 48, extent = 30): {
  readonly positions: readonly (readonly [number, number, number])[];
  readonly normals: readonly (readonly [number, number, number])[];
  readonly indices: readonly number[];
} {
  const count = resolution + 1;
  const step = (extent * 2) / resolution;
  const positions: [number, number, number][] = [];
  for (let iz = 0; iz < count; iz += 1) {
    for (let ix = 0; ix < count; ix += 1) {
      const x = -extent + ix * step;
      const z = -extent + iz * step;
      positions.push([x, islandHeight(x, z), z]);
    }
  }
  const indices: number[] = [];
  for (let iz = 0; iz < resolution; iz += 1) {
    for (let ix = 0; ix < resolution; ix += 1) {
      const cx = -extent + (ix + 0.5) * step;
      const cz = -extent + (iz + 0.5) * step;
      if (Math.hypot(cx, cz) > ISLAND_RADIUS) continue;
      const a = iz * count + ix;
      indices.push(a, a + count, a + 1, a + 1, a + count, a + count + 1);
    }
  }
  const normals: [number, number, number][] = positions.map(() => [0, 0, 0]);
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t]!;
    const ib = indices[t + 1]!;
    const ic = indices[t + 2]!;
    const a = positions[ia]!;
    const b = positions[ib]!;
    const c = positions[ic]!;
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const v of [ia, ib, ic]) {
      normals[v]![0] += nx;
      normals[v]![1] += ny;
      normals[v]![2] += nz;
    }
  }
  for (const n of normals) {
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= len;
    n[1] /= len;
    n[2] /= len;
  }
  return { positions, normals, indices };
}

/**
 * Faceted coastal cliff ring & rocky escarpments framing the island shoreline
 * where the turf plateau meets the sea.
 */
function buildCliffRingGeometry(segments = 48): {
  readonly positions: readonly (readonly [number, number, number])[];
  readonly normals: readonly (readonly [number, number, number])[];
  readonly indices: readonly number[];
} {
  const positions: [number, number, number][] = [];
  const indices: number[] = [];
  const rings = [
    { rBase: 14.5, yScale: 0.96, crag: 1.15 },
    { rBase: 19.2, yScale: 0.62, crag: 1.65 },
    { rBase: 24.4, yScale: 0.18, crag: 1.25 },
    { rBase: 27.6, yScale: 0.0, crag: 0.45 }
  ];
  const stride = segments + 1;
  for (let ir = 0; ir < rings.length; ir += 1) {
    const ring = rings[ir]!;
    for (let is = 0; is <= segments; is += 1) {
      const theta = (is / segments) * Math.PI * 2;
      const harmonic =
        Math.sin(theta * 5 + 0.4) * 0.6 +
        Math.cos(theta * 9 - 0.8) * 0.4 +
        Math.sin(theta * 13 + 1.1) * 0.25;
      const r = ring.rBase + harmonic * ring.crag;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      const baseH = islandHeight(x, z);
      const ridgeLift = ir < 2 ? Math.max(0, Math.sin(theta * 7 + ir) * 1.15) : 0;
      const y = ir === rings.length - 1 ? -0.25 : baseH * ring.yScale + ridgeLift;
      positions.push([x, y, z]);
    }
  }
  for (let ir = 0; ir < rings.length - 1; ir += 1) {
    for (let is = 0; is < segments; is += 1) {
      const a = ir * stride + is;
      const b = a + stride;
      const c = a + 1;
      const d = b + 1;
      indices.push(a, b, c, c, b, d);
    }
  }
  const normals: [number, number, number][] = positions.map(() => [0, 0, 0]);
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t]!;
    const ib = indices[t + 1]!;
    const ic = indices[t + 2]!;
    const a = positions[ia]!;
    const b = positions[ib]!;
    const c = positions[ic]!;
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const v of [ia, ib, ic]) {
      normals[v]![0] += nx;
      normals[v]![1] += ny;
      normals[v]![2] += nz;
    }
  }
  for (const n of normals) {
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= len;
    n[1] /= len;
    n[2] /= len;
  }
  return { positions, normals, indices };
}

// ---- airfield layout (measured against islandHeight; see tests) -------------

/** Runway: level concrete at PAD_Y from the pad west to the departure threshold. */
export const RUNWAY = { westX: -12, eastX: PAD_CENTER[0] + PAD_RADIUS + 0.6, width: 4.6, get length() { return this.eastX - this.westX; }, get centerX() { return (this.eastX + this.westX) / 2; } } as const;
/** Hangar on the plateau north of the runway, doors facing the strip. */
export const HANGAR = { x: -4.2, z: 12.2, get groundY() { return islandHeight(this.x, this.z); }, width: 5.4, depth: 3.6, height: 2.3 } as const;
/** Radar station on the ridge north-east of the pad. */
export const RADAR = { x: 5.4, z: 12.6, get groundY() { return islandHeight(this.x, this.z); } } as const;
/** Maintenance deck (the generated platform) on the slope east of the pad. */
export const SERVICE_DECK = { x: 7.6, z: 15.4, get groundY() { return islandHeight(this.x, this.z); } } as const;

const RETAINING_WALL = material.pbr({ name: "runway retaining wall", color: "#7d6a55", roughness: 0.92, metalness: 0 });

/** Multi-part hangar: plinth, painted walls, oxide barrel roof, gables, door bay, trim. */
function hangarParts(x: number, z: number, groundY: number): AuraNodeInput[] {
  const { width: w, depth: d, height: h } = HANGAR;
  const plinth = 0.25;
  const base = groundY + plinth;
  return [
    primitives.box({ name: "hangar-plinth", material: RETAINING_WALL, castShadow: true, receiveShadow: true })
      .position(x, groundY + plinth / 2 - 0.2, z).scale([w + 0.8, plinth + 0.4, d + 0.8]),
    primitives.box({ name: "hangar-walls", material: HANGAR_WALL, castShadow: true, receiveShadow: true })
      .position(x, base + h / 2, z).scale([w, h, d]),
    primitives.cylinder({ name: "hangar-roof", material: HANGAR_ROOF, castShadow: true, receiveShadow: true })
      // Barrel roof: axis along the hangar's length (local Y -> world X after
      // the Z turn); a 1.0 m rise over the 3.6 m span, half sunk into the walls.
      .position(x, base + h - 0.05, z).rotate(0, 0, Math.PI / 2).scale([1.0, w * 1.04, d * 1.04]),
    ...[-1, 1].map((side) =>
      primitives.box({ name: `hangar-trim-${side < 0 ? "w" : "e"}`, material: HANGAR_TRIM, castShadow: true })
        .position(x + side * (w / 2 + 0.04), base + h / 2, z).scale([0.1, h + 0.1, d + 0.1])
    ),
    primitives.box({ name: "hangar-door-bay", material: HANGAR_DOOR, receiveShadow: true })
      .position(x, base + h * 0.42, z + d / 2 + 0.02).scale([w * 0.7, h * 0.84, 0.06]),
    ...Array.from({ length: 4 }, (_, i) =>
      primitives.box({ name: `hangar-door-seam-${i}`, material: HANGAR_TRIM })
        .position(x - w * 0.35 + (i + 1) * (w * 0.7) / 5, base + h * 0.42, z + d / 2 + 0.06).scale([0.04, h * 0.82, 0.03])
    ),
    // Apron slab from the doors to the runway shoulder.
    primitives.box({ name: "hangar-apron", material: RUNWAY_SHOULDER, receiveShadow: true })
      .position(x, Math.max(groundY, PAD_Y) + 0.0, (z + d / 2 + PAD_CENTER[2] - RUNWAY.width / 2) / 2)
      .scale([w * 0.9, 0.14, PAD_CENTER[2] - RUNWAY.width / 2 - (z + d / 2) + 0.2])
  ];
}

/** Retaining wall under the level runway where the plateau falls away west. */
function runwayEmbankment(): AuraNodeInput[] {
  const parts: AuraNodeInput[] = [];
  const segments = 6;
  const seg = RUNWAY.length / segments;
  for (let i = 0; i < segments; i += 1) {
    const cx = RUNWAY.westX + seg * (i + 0.5);
    const low = Math.min(islandHeight(cx, PAD_CENTER[2]), islandHeight(cx, PAD_CENTER[2] - RUNWAY.width / 2), islandHeight(cx, PAD_CENTER[2] + RUNWAY.width / 2));
    const drop = PAD_Y - low;
    if (drop < 0.15) continue;
    parts.push(
      primitives.box({ name: `runway-embankment-${i}`, material: RETAINING_WALL, castShadow: true, receiveShadow: true })
        .position(cx, low + drop / 2 - 0.3, PAD_CENTER[2]).scale([seg + 0.02, drop + 0.6, RUNWAY.width + 1.6])
    );
  }
  return parts;
}

export function buildPatrolScene() {
  const terrain = buildTerrainGeometry();
  const cliffs = buildCliffRingGeometry();
  const initialPose = patrolPoseFor({
    position: [PAD_CENTER[0], PAD_Y + 0.42, PAD_CENTER[2]],
    forward: [-1, 0, 0],
    up: [0, 1, 0]
  });

  // Sea stacks and outer archipelago rocky islets around the ring course so the
  // horizon and water surface have rich parallax from every camera heading.
  const seaStacks: readonly { readonly pos: readonly [number, number, number]; readonly scale: readonly [number, number, number]; readonly yaw: number }[] = [
    { pos: [-34, 2.6, -14], scale: [6.8, 6.2, 5.4], yaw: 0.4 },
    { pos: [-38, 1.8, 16], scale: [5.5, 4.4, 6.2], yaw: 1.1 },
    { pos: [-16, 3.1, -34], scale: [7.4, 7.0, 5.8], yaw: 2.1 },
    { pos: [26, 2.8, -32], scale: [6.4, 5.8, 5.2], yaw: 0.8 },
    { pos: [38, 2.4, 4], scale: [6.0, 5.2, 6.8], yaw: 1.7 },
    { pos: [24, 2.1, 32], scale: [5.6, 4.5, 5.0], yaw: 2.6 },
    { pos: [-18, 2.2, 32], scale: [6.2, 4.8, 5.4], yaw: 0.3 }
  ];

  // Coastal pine/foliage ridge clusters framing the central peak and runway.
  const foliageClusters: readonly { readonly x: number; readonly z: number; readonly r: number; readonly h: number }[] = [
    { x: 3.5, z: -4.0, r: 2.8, h: 3.6 },
    { x: 6.2, z: -1.5, r: 2.4, h: 3.2 },
    { x: -1.8, z: -6.8, r: 3.0, h: 3.8 },
    { x: -8.5, z: -5.2, r: 2.5, h: 3.1 },
    { x: 8.4, z: 5.5, r: 2.6, h: 3.3 },
    { x: 4.0, z: 10.5, r: 2.7, h: 3.0 },
    { x: -12.5, z: 11.2, r: 2.3, h: 2.8 },
    { x: 11.0, z: -7.5, r: 2.5, h: 3.1 }
  ];

  const nodes: AuraNodeInput[] = [
    geometry.custom(
      geometry.define({
        positions: terrain.positions,
        normals: terrain.normals,
        indices: terrain.indices
      }),
      { name: "island-terrain", material: ISLAND_TURF, receiveShadow: true }
    ),
    geometry.custom(
      geometry.define({
        positions: cliffs.positions,
        normals: cliffs.normals,
        indices: cliffs.indices
      }),
      { name: "island-cliff-skirt", material: CLIFF_ROCK, castShadow: true, receiveShadow: true }
    ),
    // Reflective ocean surface + shoreline surf collar + golden-hour specular lanes.
    primitives
      .plane({ name: "ocean", material: OCEAN, receiveShadow: true })
      .rotate(-Math.PI / 2, 0, 0)
      .scale([240, 240, 1]),
    primitives
      .cylinder({ name: "shoreline-foam-ring", material: SHORE_FOAM })
      .position(0, 0.04, 0)
      .scale([ISLAND_RADIUS * 2.06, 0.08, ISLAND_RADIUS * 2.06]),
    // Outer islets: multi-part ochre rock stacks (tapered base, broken
    // shoulder, scrub cap) grounded on the sea floor and rising out of the sea.
    ...seaStacks.flatMap((stack, idx) => {
      const [x, , z] = stack.pos;
      const h = stack.scale[1] * 1.6;
      const r = Math.max(stack.scale[0], stack.scale[2]) * 0.5;
      return [
        primitives
          .cylinder({ name: `sea-stack-${idx}-base`, material: STACK_ROCK, castShadow: true, receiveShadow: true })
          .position(x, -0.6 + h * 0.3, z)
          .rotate(0, stack.yaw, 0)
          .scale([r * 2.4, h * 0.6, r * 2.0]),
        primitives
          .cylinder({ name: `sea-stack-${idx}-shoulder`, material: STACK_ROCK, castShadow: true, receiveShadow: true })
          .position(x + r * 0.3, -0.6 + h * 0.55, z - r * 0.2)
          .rotate(0.06, stack.yaw + 0.7, -0.05)
          .scale([r * 1.5, h * 0.5, r * 1.3]),
        primitives
          .sphere({ name: `sea-stack-${idx}-scrub`, material: SCRUB, castShadow: true, receiveShadow: true })
          .position(x + r * 0.3, -0.6 + h * 0.8, z - r * 0.2)
          .scale([r * 1.35, r * 0.22, r * 1.15])
      ];
    }),

    // Coastal pines on the island slopes: bark trunk + two needle tiers,
    // each rooted on the authored height field.
    ...foliageClusters.flatMap((cluster, idx) => {
      const groundY = islandHeight(cluster.x, cluster.z);
      const h = cluster.h * 1.1;
      const w = cluster.r * 0.55;
      return [
        primitives
          .cylinder({ name: `pine-${idx}-trunk`, material: PINE_BARK, castShadow: true, receiveShadow: true })
          .position(cluster.x, groundY + h * 0.22, cluster.z)
          .scale([0.22, h * 0.44, 0.22]),
        primitives
          .cone({ name: `pine-${idx}-lower`, material: PINE_NEEDLES, castShadow: true, receiveShadow: true })
          .position(cluster.x, groundY + h * 0.52, cluster.z)
          .scale([w * 2, h * 0.62, w * 2]),
        primitives
          .cone({ name: `pine-${idx}-upper`, material: PINE_NEEDLES_LIGHT, castShadow: true, receiveShadow: true })
          .position(cluster.x, groundY + h * 0.86, cluster.z)
          .scale([w * 1.3, h * 0.48, w * 1.3])
      ];
    }),

    ...runwayEmbankment(),
    // Runway: concrete strip on asphalt shoulders running west from the
    // touchdown pad, with edge lines, centreline dashes and threshold bars.
    primitives
      .box({ name: "runway-shoulder", material: RUNWAY_SHOULDER, receiveShadow: true })
      .position(RUNWAY.centerX, PAD_Y + 0.01, PAD_CENTER[2])
      .scale([RUNWAY.length + 1.2, 0.12, RUNWAY.width + 1.4]),
    primitives
      .box({ name: "runway-concrete", material: RUNWAY_CONCRETE, receiveShadow: true })
      .position(RUNWAY.centerX, PAD_Y + 0.03, PAD_CENTER[2])
      .scale([RUNWAY.length, 0.12, RUNWAY.width]),
    ...[-1, 1].map((side) =>
      primitives
        .box({ name: `runway-edge-${side < 0 ? "n" : "s"}`, material: RUNWAY_PAINT, receiveShadow: true })
        .position(RUNWAY.centerX, PAD_Y + 0.095, PAD_CENTER[2] + side * (RUNWAY.width / 2 - 0.22))
        .scale([RUNWAY.length - 0.6, 0.012, 0.16])
    ),
    ...Array.from({ length: 6 }, (_, idx) =>
      primitives
        .box({ name: `runway-centreline-${idx}`, material: RUNWAY_PAINT, receiveShadow: true })
        .position(RUNWAY.westX + 3.2 + idx * 2.2, PAD_Y + 0.095, PAD_CENTER[2])
        .scale([1.1, 0.012, 0.16])
    ),
    ...Array.from({ length: 6 }, (_, idx) =>
      primitives
        .box({ name: `runway-threshold-${idx}`, material: RUNWAY_PAINT, receiveShadow: true })
        .position(RUNWAY.westX + 1.1, PAD_Y + 0.095, PAD_CENTER[2] - RUNWAY.width / 2 + 0.75 + idx * ((RUNWAY.width - 1.5) / 5))
        .scale([1.5, 0.012, 0.24])
    ),
    // Touchdown pad: a flush concrete disc at the sim's PAD_CENTER (the exact
    // disc the flight model lands on, radius PAD_RADIUS) with an amber ring
    // and an H, so the drawn deck and the touchdown rule are the same place.
    primitives
      .cylinder({ name: "touchdown-pad", material: PAD_CONCRETE, receiveShadow: true })
      .position(PAD_CENTER[0], PAD_Y + 0.05, PAD_CENTER[2])
      .scale([PAD_RADIUS * 2, 0.1, PAD_RADIUS * 2]),
    primitives
      .torus({ name: "touchdown-pad-ring", material: RUNWAY_PAINT_AMBER, receiveShadow: true })
      .position(PAD_CENTER[0], PAD_Y + 0.105, PAD_CENTER[2])
      .rotate(Math.PI / 2, 0, 0)
      .scale([PAD_RADIUS * 1.8, PAD_RADIUS * 1.8, 0.05]),
    ...[-1, 1].map((side) =>
      primitives
        .box({ name: `touchdown-pad-h-${side < 0 ? "w" : "e"}`, material: RUNWAY_PAINT, receiveShadow: true })
        .position(PAD_CENTER[0] + side * 0.6, PAD_Y + 0.11, PAD_CENTER[2])
        .scale([0.22, 0.012, 1.7])
    ),
    primitives
      .box({ name: "touchdown-pad-h-bar", material: RUNWAY_PAINT, receiveShadow: true })
      .position(PAD_CENTER[0], PAD_Y + 0.11, PAD_CENTER[2])
      .scale([1.2, 0.012, 0.22]),
    // Amber runway edge lights (small emissive practicals, not a fill).
    ...Array.from({ length: 6 }, (_, idx) =>
      primitives
        .sphere({ name: `runway-light-n-${idx}`, material: RUNWAY_LIGHT })
        .position(RUNWAY.westX + 0.6 + idx * (RUNWAY.length / 5.4), PAD_Y + 0.16, PAD_CENTER[2] - RUNWAY.width / 2 - 0.45)
        .scale(0.16)
    ),
    ...Array.from({ length: 6 }, (_, idx) =>
      primitives
        .sphere({ name: `runway-light-s-${idx}`, material: RUNWAY_LIGHT })
        .position(RUNWAY.westX + 0.6 + idx * (RUNWAY.length / 5.4), PAD_Y + 0.16, PAD_CENTER[2] + RUNWAY.width / 2 + 0.45)
        .scale(0.16)
    ),

    // Hangar: concrete plinth, painted sheet walls, oxide barrel roof with end
    // gables, a dark door bay and trim, set back south of the runway.
    ...hangarParts(HANGAR.x, HANGAR.z, HANGAR.groundY),

    // Radar station: the generated patrolRadarTower, grounded on the slope
    // north of the runway (replaces the chrome pylon and torus dish).
    model(assets.patrolRadarTower, {
      name: "generated-radar-tower",
      role: "setDressing",
      scaleMode: "fit",
      targetHeight: 5.8,
      castShadow: true,
      receiveShadow: true
    })
      .position(RADAR.x, RADAR.groundY, RADAR.z)
      .rotate(0, -2.4, 0),
    primitives
      .sphere({ name: "radar-tower-beacon", material: BEACON })
      .position(RADAR.x, RADAR.groundY + 6.05, RADAR.z)
      .scale(0.22),
    // Fuel service cart beside the apron, on the runway shoulder.
    model(assets.patrolFuelProp, {
      name: "apron-fuel-service-prop",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 1.05,
      castShadow: true,
      receiveShadow: true
    })
      .position(PAD_CENTER[0] - 2.6, PAD_Y + 0.08, PAD_CENTER[2] + RUNWAY.width / 2 + 0.9)
      .rotate(0, PAD_HEADING_YAW + 0.3, 0),
    // The generated landing platform is the maintenance deck beside the
    // runway (its deck is 2.2 m up on legs, so it cannot be the flush
    // touchdown disc); it stands on the plateau east of the pad.
    model(assets.patrolLandingPad, {
      name: "maintenance-platform",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 4.2,
      castShadow: true,
      receiveShadow: true
    })
      .position(SERVICE_DECK.x, SERVICE_DECK.groundY, SERVICE_DECK.z)
      .rotate(0, PAD_HEADING_YAW + 0.5, 0),
    // Departure threshold beacon at the western end of the runway.
    model(assets.patrolWingPadBeacon, {
      name: "departure-threshold-beacon",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 2.4,
      receiveShadow: true
    })
      .position(RUNWAY.westX - 1.4, islandHeight(RUNWAY.westX - 1.4, PAD_CENTER[2]) + 0.04, PAD_CENTER[2])
      .rotate(0, PAD_HEADING_YAW, 0),
    // Parked wingman on the apron beside the hangar.
    model(assets.patrolPlaneA, {
      name: "apron-wingman-plane",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 3.2,
      castShadow: true,
      receiveShadow: true
    })
      .position(HANGAR.x + 4.6, HANGAR.groundY + 0.02, HANGAR.z - 1.4)
      .rotate(0, -0.6, 0),

    // Six ordered ring gates at the extracted course positions. The torus
    // ring lies in local XY; yaw turns its aperture across the flight path.
    ...RING_GATES.map((gate) =>
      primitives
        .torus({ name: `ring-${gate.index}`, material: gate.index === 0 ? RING_ACTIVE : RING_QUEUED })
        .position(gate.position[0], gate.position[1], gate.position[2])
        .rotate(0, gate.yaw, 0)
        .scale([gate.radius * 2, gate.radius * 2, gate.radius * 0.9])
        .runtime(game.runtimeNode(`ring-${gate.index}`, { tags: ["ring-gate"] }))
    ),
    // Objective beacon shaft over the next unflown gate.
    primitives
      .cylinder({ name: "next-ring-beacon", material: BEACON })
      .position(RING_GATES[0]!.position[0], RING_GATES[0]!.position[1] + 6, RING_GATES[0]!.position[2])
      .scale([0.35, 12, 0.35])
      .runtime(game.runtimeNode("next-ring-beacon", { tags: ["objective-beacon"] })),
    // Player airframe (+X forward, matching the salvaged flight axes) and
    // the non-scoring ghost airframe in a pale shell.
    // Hero: patrolPlaneB, chosen over A/C because its measured axes are
    // clean (nose +Z, wings along X, PCA yaw -89 deg) with one centred
    // propeller disc on the nose face; A and C are modelled at a 17-40 deg
    // diagonal, so they bank and yaw off the flight path when posed.
    model(assets.patrolPlaneB, {
      name: "patrol-plane",
      role: "primaryVehicle",
      scaleMode: "fit",
      targetMaxDimension: HERO_TARGET_MAX_DIMENSION,
      castShadow: true
    })
      .position(PAD_CENTER[0], PAD_Y + 0.42, PAD_CENTER[2])
      .rotate(0, PAD_HEADING_YAW, 0)
      .runtime(game.runtimeNode("patrol-plane", { tags: ["typed-asset", "player"] })),
    // Dynamic engine afterburner cone and wingtip contrails attached in world space each frame.
    primitives
      .capsule({ name: "plane-afterburner", material: AFTERBURNER_MAT })
      .position(PAD_CENTER[0] + 1.7, PAD_Y + 0.42, PAD_CENTER[2])
      .scale([0.28, 0.95, 0.28])
      .runtime(game.runtimeNode("plane-afterburner", { tags: ["player-fx"] })),
    primitives
      .cylinder({ name: "contrail-left", material: CONTRAIL_MAT })
      .position(0, -65, 0)
      .scale([0.08, 3.2, 0.08])
      .runtime(game.runtimeNode("contrail-left", { tags: ["player-fx"] })),
    primitives
      .cylinder({ name: "contrail-right", material: CONTRAIL_MAT })
      .position(0, -65, 0)
      .scale([0.08, 3.2, 0.08])
      .runtime(game.runtimeNode("contrail-right", { tags: ["player-fx"] })),
    // Cannon rounds: one stretched emissive capsule per live round in the
    // sim pool (gameplay/rounds.ts), re-posed along its velocity each frame.
    ...Array.from({ length: ROUND_NODE_COUNT }, (_, index) =>
      primitives
        .capsule({ name: `cannon-round-${index}`, material: TRACER_MAT })
        .position(0, -65 - index, 0)
        .scale([0.09, 2.6, 0.09])
        .runtime(game.runtimeNode(`cannon-round-${index}`, { tags: ["player-fx", "cannon-round"] }))
    ),
    // Muzzle flash at the nose, shown for the frames right after a shot.
    primitives
      .sphere({ name: "muzzle-flash", material: MUZZLE_MAT })
      .position(0, -66, 0)
      .scale([0.42, 0.42, 0.42])
      .runtime(game.runtimeNode("muzzle-flash", { tags: ["player-fx"] })),
    // Impact flashes where a round meets a drone (hit consequence in-world).
    ...Array.from({ length: IMPACT_NODE_COUNT }, (_, index) =>
      primitives
        .sphere({ name: `round-impact-${index}`, material: IMPACT_MAT })
        .position(0, -80 - index, 0)
        .scale(0.6)
        .runtime(game.runtimeNode(`round-impact-${index}`, { tags: ["impact"] }))
    ),
    // Propeller: a translucent blur disc plus two blades, both centred on the
    // measured hub of the hero GLB (src/pose.ts HERO_HUB_NATIVE) and spun
    // about the nose axis with a capped drawn rate (M20).
    primitives
      .cylinder({ name: "prop-disc", material: PROP_DISC_MAT })
      .position(0, -67, 0)
      .scale([1.2, 0.02, 1.2])
      .runtime(game.runtimeNode("prop-disc", { tags: ["player-fx", "propeller"] })),
    primitives
      .box({ name: "prop-blades", material: PROP_BLADE_MAT })
      .position(0, -68, 0)
      .scale([1.15, 0.06, 0.035])
      .runtime(game.runtimeNode("prop-blades", { tags: ["player-fx", "propeller"] })),
    model(assets.patrolPlaneB, {
      name: "patrol-ghost",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: HERO_TARGET_MAX_DIMENSION,
      material: GHOST
    })
      .position(0, -60, 0)
      .runtime(game.runtimeNode("patrol-ghost", { tags: ["typed-asset", "ghost"] })),
    // Drone pool alternating the two typed variants, parked below the sea.
    ...Array.from({ length: DRONE_NODE_COUNT }, (_, index) =>
      model(index % 2 === 0 ? assets.patrolDroneA : assets.patrolDroneB, {
        name: `drone-${index}`,
        role: "setDressing",
        scaleMode: "fit",
        targetMaxDimension: 1.95,
        castShadow: true
      })
        .position(0, -60 - index, 0)
        .runtime(game.runtimeNode(`drone-${index}`, { tags: ["typed-asset", "drone"] }))
    ),
    // Return-fire orb pool.
    ...Array.from({ length: ORB_NODE_COUNT }, (_, index) =>
      primitives
        .sphere({ name: `orb-${index}`, material: ORB })
        .position(0, -70 - index, 0)
        .scale(0.5)
        .runtime(game.runtimeNode(`orb-${index}`, { tags: ["orb"] }))
    ),
    // Warm sunset rim key over the island; shadow is disabled here because
    // looks.preset("golden-hour") already mounts the single shadowed key
    // light permitted by the flight art-direction contract (S5).
    lights
      .directional({
        name: "evening sun key",
        color: "#ffd9a8",
        intensity: 1.45,
        position: [-40, 28, -30],
        target: [0, 2, 0],
        shadow: false
      })
      .toJSON()
  ];
  return scene()
    .background("#1b2f47")
    .add(looks.preset(LOOK_ID))
    .addMany(nodes)
    .camera(
      camera.perspective({
        position: [initialPose.position[0], initialPose.position[1], initialPose.position[2]],
        target: [initialPose.target[0], initialPose.target[1], initialPose.target[2]],
        fov: initialPose.fov
      })
    );
}

// ---- chase rig -----------------------------------------------------------------

export interface PatrolRigState {
  position: [number, number, number];
  forward: [number, number, number];
  up: [number, number, number];
}

const RIG_BACK = 8.4;
const RIG_UP_WORLD = 2.35;
const RIG_UP_BODY = 0.75;
const RIG_LOOK_AHEAD = 8.5;
const RIG_LOOK_DROP = 0.35;
const RIG_FOV = 66;

/** Desired chase pose for an aircraft state: trailing behind and above the
 *  nose along its forward axis, aimed ahead so the ring corridor reads. */
export function patrolPoseFor(state: {
  readonly position: readonly [number, number, number];
  readonly forward: readonly [number, number, number];
  readonly up: readonly [number, number, number];
}): AuraCameraPose {
  const f = state.forward;
  const u = state.up;
  return {
    position: [
      state.position[0] - f[0] * RIG_BACK + u[0] * RIG_UP_BODY,
      state.position[1] - f[1] * RIG_BACK + RIG_UP_WORLD + u[1] * RIG_UP_BODY,
      state.position[2] - f[2] * RIG_BACK + u[2] * RIG_UP_BODY
    ],
    target: [
      state.position[0] + f[0] * RIG_LOOK_AHEAD,
      state.position[1] + f[1] * RIG_LOOK_AHEAD - RIG_LOOK_DROP,
      state.position[2] + f[2] * RIG_LOOK_AHEAD
    ],
    up: [0, 1, 0],
    roll: 0,
    fov: RIG_FOV,
    near: 0.05,
    far: 260
  };
}

/** True when `point` sits inside the rig pose's forward cone. */
export function pointInRigFrame(
  pose: AuraCameraPose,
  point: readonly [number, number, number],
  margin = 0.92
): boolean {
  const fx = pose.target[0] - pose.position[0];
  const fy = pose.target[1] - pose.position[1];
  const fz = pose.target[2] - pose.position[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const dx = point[0] - pose.position[0];
  const dy = point[1] - pose.position[1];
  const dz = point[2] - pose.position[2];
  const dl = Math.hypot(dx, dy, dz) || 1;
  const cos = (fx * dx + fy * dy + fz * dz) / (fl * dl);
  const halfAngleRad = ((pose.fov / 2) * Math.PI) / 180;
  return cos >= Math.cos(halfAngleRad * margin);
}

/** Smoothed chase rig reading a live aircraft state object each frame. */
export function createPatrolRig(state: {
  readonly position: readonly [number, number, number];
  readonly forward: readonly [number, number, number];
  readonly up: readonly [number, number, number];
}): AuraCameraRig & { readonly eye: readonly [number, number, number] } {
  const eye: [number, number, number] = [0, 0, 0];
  const target: [number, number, number] = [0, 0, 0];
  const snap = (): void => {
    const want = patrolPoseFor(state);
    for (let i = 0; i < 3; i += 1) {
      eye[i] = want.position[i]!;
      target[i] = want.target[i]!;
    }
  };
  snap();
  return {
    id: "patrol-wing.flight",
    eye,
    continuous: true,
    reset: snap,
    update: (ctx: AuraCameraRigContext): AuraCameraPose => {
      const dt = Math.min(Math.max(ctx.dt, 0.001), 0.1);
      const k = Math.min(1, dt / 0.18);
      const want = patrolPoseFor(state);
      for (let i = 0; i < 3; i += 1) {
        eye[i] += (want.position[i]! - eye[i]) * k;
        target[i] += (want.target[i]! - target[i]) * k;
      }
      return {
        position: [eye[0], eye[1], eye[2]],
        target: [target[0], target[1], target[2]],
        up: [0, 1, 0],
        roll: 0,
        fov: RIG_FOV,
        near: 0.05,
        far: 260
      };
    }
  };
}
