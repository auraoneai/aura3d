// Drawn parts of the procedural club circuit (src/circuit.ts). Road bands are
// strips of the one station grid the surface query is built from
// (src/track-surface.ts), so the asphalt, kerbs and verge a car sits on are the
// triangles it is drawn on. The rest is original procedural set dressing:
// painted edge lines, a chequered start line, a curved grandstand on the outside
// of the first bend, pit boxes behind the pit apron, tyre walls of turboWheel
// instances on the outside of each bend, and low golden-hour hills and poplars
// in the distance. Multi-part and multi-material (PRD §7.8); no text, no brands.
import { geometry, instances, material, primitives, group, type AuraNodeInput, type AuraTransformSpec } from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import {
  ASPHALT_HALF,
  COLUMN,
  PAINT_LIFT,
  SMOOTH_CURVATURE,
  STATION_COUNT,
  STATION_SPACING,
  VERGE_HALF,
  gridStrip,
  isBendStation,
  pitApronGeometry,
  centrelineAt,
  type StripGeometry
} from "./circuit";
import { sampleTrackAt } from "./track-surface";

/** §6.1 palette for the circuit surfaces. */
export const CIRCUIT_COLOURS = {
  asphalt: "#5a6573",
  edgeLine: "#ece6da",
  kerbRed: "#b8362b",
  kerbWhite: "#efe9df",
  shoulder: "#4a5360",
  verge: "#c7a676",
  gravel: "#ae9572",
  apron: "#8e897f",
  ground: "#b39064"
} as const;

function mesh(strip: StripGeometry) {
  return geometry.define({ positions: strip.positions, indices: strip.indices, normals: geometry.computeNormals(strip) });
}

function merge(...strips: StripGeometry[]): StripGeometry {
  const total = strips.reduce((n, s) => n + s.positions.length, 0);
  const positions = new Float32Array(total);
  const indices: number[] = [];
  let at = 0;
  for (const s of strips) {
    positions.set(s.positions, at);
    const offset = at / 3;
    for (const index of s.indices) indices.push(index + offset);
    at += s.positions.length;
  }
  return { positions, indices: new Uint32Array(indices) };
}

const bendSpan = (span: number) => isBendStation(span) || isBendStation(span + 1);
/** Kerb blocks alternate colour every two stations (about 1 m). */
const kerbRed = (span: number) => bendSpan(span) && Math.floor(span / 2) % 2 === 0;
const kerbWhite = (span: number) => bendSpan(span) && Math.floor(span / 2) % 2 === 1;
const straightSpan = (span: number) => !bendSpan(span);

/** The asphalt between the two painted-line outer edges: the strip the centreline surface test compares against. */
export function asphaltStrip(): StripGeometry {
  return gridStrip(COLUMN.asphaltRight, COLUMN.asphaltLeft);
}

/** Road surface bands, each a strip of the station grid. */
function roadBands(): AuraNodeInput[] {
  const surface = (name: string, strip: StripGeometry, mat: ReturnType<typeof material.pbr>) =>
    geometry.custom(mesh(strip), { name, material: mat, castShadow: false, receiveShadow: true });
  const shoulders = (keep: (span: number) => boolean) => merge(
    gridStrip(COLUMN.roadRight, COLUMN.asphaltRight, keep),
    gridStrip(COLUMN.asphaltLeft, COLUMN.roadLeft, keep)
  );
  // Outside of a bend (the side away from the turn) carries the gravel run-off; the inside and straights are verge.
  const outside = (side: 1 | -1) => (span: number) => bendSpan(span) && Math.sign(SMOOTH_CURVATURE[span]!) === -side;
  const vergeRight = gridStrip(COLUMN.vergeRightOuter, COLUMN.roadRight, (s) => !outside(-1)(s));
  const vergeLeft = gridStrip(COLUMN.roadLeft, COLUMN.vergeLeftOuter, (s) => !outside(1)(s));
  const gravel = merge(
    gridStrip(COLUMN.vergeRightOuter, COLUMN.roadRight, outside(-1)),
    gridStrip(COLUMN.roadLeft, COLUMN.vergeLeftOuter, outside(1))
  );
  const lines = merge(
    gridStrip(COLUMN.lineRightOuter, COLUMN.lineRightInner, () => true, PAINT_LIFT),
    gridStrip(COLUMN.lineLeftInner, COLUMN.lineLeftOuter, () => true, PAINT_LIFT)
  );
  return [
    surface("circuit asphalt", asphaltStrip(), material.pbr({ name: "circuit asphalt blue-grey", color: CIRCUIT_COLOURS.asphalt, roughness: 0.86, metallic: 0 })),
    surface("circuit painted edge lines", lines, material.pbr({ name: "circuit edge line paint", color: CIRCUIT_COLOURS.edgeLine, roughness: 0.6, metallic: 0 })),
    surface("circuit kerbs red", shoulders(kerbRed), material.clearcoatPaint({ name: "circuit kerb red", color: CIRCUIT_COLOURS.kerbRed })),
    surface("circuit kerbs white", shoulders(kerbWhite), material.clearcoatPaint({ name: "circuit kerb white", color: CIRCUIT_COLOURS.kerbWhite })),
    surface("circuit straight shoulders", shoulders(straightSpan), material.pbr({ name: "circuit shoulder asphalt", color: CIRCUIT_COLOURS.shoulder, roughness: 0.9, metallic: 0 })),
    surface("circuit dusty verge", merge(vergeRight, vergeLeft), material.matteClay({ name: "circuit dusty tan verge", color: CIRCUIT_COLOURS.verge })),
    surface("circuit gravel run-off", gravel, material.matteClay({ name: "circuit gravel run-off", color: CIRCUIT_COLOURS.gravel, roughness: 1 })),
    surface("circuit pit apron", pitApronGeometry(), material.matteClay({ name: "circuit pit apron concrete", color: CIRCUIT_COLOURS.apron }))
  ];
}

/** Chequered start line across the asphalt `distance` metres from the start: two rows of squares. */
function startChequer(distance: number): AuraNodeInput[] {
  const p = centrelineAt(distance);
  const tx = Math.cos(p.heading);
  const tz = Math.sin(p.heading);
  const nx = -Math.sin(p.heading);
  const nz = Math.cos(p.heading);
  const columns = 10;
  const size = (ASPHALT_HALF * 2) / columns;
  const strips: [StripGeometry, StripGeometry] = [{ positions: new Float32Array(), indices: new Uint32Array() }, { positions: new Float32Array(), indices: new Uint32Array() }];
  const quads: [number[], number[]] = [[], []];
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const colour = (row + col) % 2;
      const l0 = -ASPHALT_HALF + col * size;
      const f0 = (row - 1) * size;
      for (const [f, l] of [[f0, l0], [f0, l0 + size], [f0 + size, l0], [f0 + size, l0 + size]] as const) {
        const x = p.x + tx * f + nx * l;
        const z = p.y + tz * f + nz * l;
        quads[colour].push(x, sampleTrackAt(x, z).height + PAINT_LIFT * 1.5, z);
      }
    }
  }
  for (const colour of [0, 1] as const) {
    const indices: number[] = [];
    for (let q = 0; q < quads[colour].length / 12; q += 1) {
      const a = q * 4;
      // a: (f0,l0), a+1: (f0,l0+), a+2: (f0+,l0), a+3: (f0+,l0+): same up-facing winding as the grid.
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    strips[colour] = { positions: new Float32Array(quads[colour]), indices: new Uint32Array(indices) };
  }
  return [
    geometry.custom(mesh(strips[0]), { name: "start line chequer dark", material: material.pbr({ name: "start chequer dark paint", color: "#1d222b", roughness: 0.7, metallic: 0 }), castShadow: false, receiveShadow: true }),
    geometry.custom(mesh(strips[1]), { name: "start line chequer light", material: material.pbr({ name: "start chequer light paint", color: "#f1ece2", roughness: 0.6, metallic: 0 }), castShadow: false, receiveShadow: true })
  ];
}

/** Grid vertex positions (x, z) at a station and lateral offset (m, + = left). */
function along(station: number, lateral: number): { x: number; z: number; heading: number } {
  const p = centrelineAt(station * STATION_SPACING);
  return { x: p.x - Math.sin(p.heading) * lateral, z: p.y + Math.cos(p.heading) * lateral, heading: p.heading };
}

/** Tyre walls: one instanced turboWheel row on the outside of every bend, standing on the gravel. */
export function tyreWallTransforms(): AuraTransformSpec[] {
  const transforms: AuraTransformSpec[] = [];
  for (let i = 0; i < STATION_COUNT; i += 3) {
    if (!isBendStation(i)) continue;
    const outsideSide = -Math.sign(SMOOTH_CURVATURE[i]!);
    const at = along(i, outsideSide * (VERGE_HALF - 0.35));
    const ground = sampleTrackAt(at.x, at.z);
    transforms.push({
      position: [at.x, ground.height, at.z],
      rotation: [0, -at.heading + (i % 2 === 0 ? 0 : Math.PI), 0],
      scale: 0.85
    });
  }
  return transforms;
}

function tyreWalls(): AuraNodeInput {
  return instances.model(assets.turboWheel, {
    name: "bend tyre walls",
    role: "setDressing",
    scaleMode: "world",
    transforms: tyreWallTransforms(),
    castShadow: true,
    receiveShadow: true
  });
}

/** Instance transform for a box at a station and lateral offset, yawed to the road, standing on height `y`. */
function trackBox(station: number, lateral: number, y: number, size: readonly [number, number, number]): AuraTransformSpec {
  const at = along(station, lateral);
  return { position: [at.x, y + size[1] / 2, at.z], rotation: [0, -at.heading, 0], scale: [size[0], size[1], size[2]] };
}

function boxes(name: string, mat: ReturnType<typeof material.pbr>, transforms: AuraTransformSpec[], colors?: string[]): AuraNodeInput {
  return instances.box({ name, material: mat, transforms, ...(colors ? { colors } : {}), castShadow: true, receiveShadow: true });
}

/** A three-tier grandstand curving around the outside of the first bend, with a canopy on steel posts. */
function grandstand(): AuraNodeInput {
  const tiers: AuraTransformSpec[] = [];
  const seats: AuraTransformSpec[] = [];
  const seatColours: string[] = [];
  const posts: AuraTransformSpec[] = [];
  const canopy: AuraTransformSpec[] = [];
  const first = 25;
  const last = 41;
  for (let i = first; i <= last; i += 2) {
    for (let tier = 0; tier < 3; tier += 1) {
      const lateral = -(VERGE_HALF + 2.0 + tier * 1.1);
      const height = 0.5 + tier * 0.55;
      tiers.push(trackBox(i, lateral, 0, [1.25, height, 1.1]));
      seats.push(trackBox(i, lateral + 0.3, height, [1.2, 0.16, 0.45]));
      seatColours.push((i + tier) % 4 === 0 ? "#d7b57a" : "#3f5f7f");
    }
    if ((i - first) % 4 === 0) posts.push(trackBox(i, -(VERGE_HALF + 4.6), 0, [0.16, 3.6, 0.16]));
    canopy.push(trackBox(i, -(VERGE_HALF + 3.2), 3.6, [1.3, 0.08, 3.6]));
  }
  return group("first bend grandstand", [
    boxes("grandstand concrete tiers", material.matteClay({ name: "grandstand concrete tiers", color: "#9a9184" }), tiers),
    boxes("grandstand seat rows", material.clearcoatPaint({ name: "grandstand seat rows", color: "#ffffff" }), seats, seatColours),
    boxes("grandstand steel posts", material.brushedMetal({ name: "grandstand steel posts", color: "#7d848c", roughness: 0.45, metallic: 0.8 }), posts),
    boxes("grandstand canopy", material.pbr({ name: "grandstand canopy sheet", color: "#e6dfd2", roughness: 0.7, metallic: 0.05 }), canopy)
  ]);
}

/** Four pit boxes behind the pit apron on the start straight: walls, roof, shutter and a trim strip each. */
function pitBoxes(): AuraNodeInput {
  const walls: AuraTransformSpec[] = [];
  const roofs: AuraTransformSpec[] = [];
  const shutters: AuraTransformSpec[] = [];
  const trims: AuraTransformSpec[] = [];
  const lateral = -11.4;
  for (let box = 0; box < 4; box += 1) {
    const station = 3 + box * 5;
    walls.push(trackBox(station, lateral - 1.4, 0, [2.4, 2.6, 0.3]), trackBox(station + 2.3, lateral - 0.2, 0, [0.25, 2.6, 2.6]));
    roofs.push(trackBox(station + 0.4, lateral - 0.2, 2.6, [2.9, 0.22, 2.9]));
    shutters.push(trackBox(station, lateral + 1.05, 1.5, [2.1, 1.1, 0.08]));
    trims.push(trackBox(station + 0.4, lateral + 1.12, 2.45, [2.9, 0.16, 0.1]));
  }
  return group("pit boxes", [
    boxes("pit box rendered walls", material.matteClay({ name: "pit box rendered walls", color: "#d8cdbb" }), walls),
    boxes("pit box roof slabs", material.pbr({ name: "pit box roof slab", color: "#6f747a", roughness: 0.7, metallic: 0.1 }), roofs),
    boxes("pit box roller shutters", material.brushedMetal({ name: "pit box roller shutter", color: "#a7adb4", roughness: 0.42, metallic: 0.75 }), shutters),
    boxes("pit box cobalt trim", material.clearcoatPaint({ name: "pit box cobalt trim", color: "#2f4f86" }), trims)
  ]);
}

/** Low hazy hills and poplar rows outside the circuit, fogged by the look's dusk haze. */
function distantScenery(): AuraNodeInput[] {
  const hills = [
    [-70, -40, 38, 9], [-20, -78, 44, 12], [45, -70, 36, 8], [85, -15, 40, 10],
    [70, 55, 46, 13], [10, 85, 38, 9], [-55, 62, 42, 11], [-92, 10, 34, 8]
  ] as const;
  const nodes: AuraNodeInput[] = [
    instances.sphere({
      name: "distant hills",
      material: material.matteClay({ name: "distant hills", color: "#ffffff" }),
      transforms: hills.map(([x, z, r, h]) => ({ position: [x, -h * 0.35, z] as const, scale: [r, h, r * 0.7] as const })),
      colors: hills.map((_, i) => (i % 2 === 0 ? "#a5825a" : "#8a7468")),
      castShadow: false,
      receiveShadow: false
    })
  ];
  const trunks: AuraTransformSpec[] = [];
  const crowns: AuraTransformSpec[] = [];
  for (let i = 0; i < 36; i += 1) {
    const angle = (i / 36) * Math.PI * 2 + 0.07 * Math.sin(i * 3.1);
    const radius = 24 + 5 * ((i * 7) % 5);
    const x = Math.cos(angle) * radius * 1.25;
    const z = Math.sin(angle) * radius;
    const h = 4.5 + ((i * 13) % 7) * 0.4;
    trunks.push({ position: [x, 0.6, z], scale: [0.25, 1.2, 0.25] });
    crowns.push({ position: [x, 1.2 + h / 2, z], scale: [1.3, h, 1.3] });
  }
  nodes.push(
    instances.cylinder({ name: "poplar trunks", material: material.pbr({ name: "poplar bark", color: "#4f3b2a", roughness: 0.95, metallic: 0 }), transforms: trunks, castShadow: false, receiveShadow: false }),
    instances.sphere({ name: "poplar crowns", material: material.pbr({ name: "poplar leaves late sun", color: "#5d6b3a", roughness: 0.9, metallic: 0 }), transforms: crowns, castShadow: false, receiveShadow: false })
  );
  return nodes;
}

/** The whole drawn circuit: road bands from the surface grid, start chequer, dressing and scenery. */
export function circuitNodes(startLineDistance: number): AuraNodeInput[] {
  return [
    primitives.plane({ name: "plain under the circuit", size: [420, 420], material: material.matteClay({ name: "sunburnt plain", color: CIRCUIT_COLOURS.ground }), castShadow: false, receiveShadow: true })
      .position(0, -0.03, 0),
    ...roadBands(),
    ...startChequer(startLineDistance),
    tyreWalls(),
    grandstand(),
    pitBoxes(),
    ...distantScenery()
  ];
}
