/**
 * horizon.ts — GU47 phase 4 + 6.4 visual rebuild (environment_world):
 * - `HORIZON_SPECS`, `crestHeight`, `horizonRing`: preserved pure contracts (unit tested in horizon.test.ts), now
 *   enriched with geological vertex colors.
 * - `buildLayeredHorizonBackdrop`: multi-octave sculpted coastal headland & cliff strata + distant misty range
 *   (dark rocky cliff outcrops, mossy heather slopes, sunlit dune crests — never a flat beige mound!).
 * - `buildCoastalSeaGeometry` + `coastalHorizonSeaSpec`: paired GLSL ES 3.00 + WGSL sparkling distant coastal sea
 *   horizon plane behind St. Auroras' outer dunes, blending seamlessly into cool coastal aerial haze.
 * - `horizonRidgeTreeSpots`: deterministic placements for distant silhouetted pine / autumn woodland stands perched
 *   along the upper dune & valley ridges.
 */
import {
  WGSL_CLIP,
  WGSL_ENVIRONMENT_FOG,
  WGSL_MATH,
  WGSL_NOISE,
  wgslStage
} from "../../../showcase-port-shared/wgsl-twins";
import type { CourseId, HoleTerrain } from "./types";

export interface HorizonSpec {
  readonly color: string;
  readonly roughness: number;
  /** crest height range above the hole's lowest point, metres */
  readonly minHeight: number;
  readonly maxHeight: number;
  /** extra distance beyond the bounds' half diagonal, metres */
  readonly margin: number;
  /** sine octaves of the crest line (count of bumps around the ring) */
  readonly lobes: readonly number[];
}

export const HORIZON_SPECS: Readonly<Partial<Record<CourseId, HorizonSpec>>> = {
  stAuroras: { color: "#687a5a", roughness: 0.94, minHeight: 7, maxHeight: 22, margin: 72, lobes: [5, 13, 29, 47] },
  mapleHollow: { color: "#3d553c", roughness: 0.94, minHeight: 10, maxHeight: 26, margin: 72, lobes: [5, 13, 37, 53] },
  cinderRim: { color: "#2c2522", roughness: 0.92, minHeight: 18, maxHeight: 48, margin: 90, lobes: [3, 9, 23, 41] },
  mareCourse: { color: "#5c5e63", roughness: 0.97, minHeight: 10, maxHeight: 30, margin: 110, lobes: [4, 11, 27, 43] }
};

export interface HorizonGeometry {
  readonly kind: "aura-custom-geometry";
  readonly positions: [number, number, number][];
  readonly normals: [number, number, number][];
  readonly uvs: [number, number][];
  readonly colors?: Float32Array;
  readonly indices: number[];
}

export interface HorizonRidgeTreeSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly yaw: number;
  readonly variant: number;
}

type Rgb = readonly [number, number, number];

function hexLinear(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [0.22, 0.28, 0.2];
  const n = parseInt(m[1]!, 16);
  const toLin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return [toLin((n >> 16) & 255), toLin((n >> 8) & 255), toLin(n & 255)];
}

function mixRgb(a: Rgb, b: Rgb, t: number): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function fbmAngle(a: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 3;
  for (let o = 0; o < 5; o += 1) {
    const p = a * freq + seed * (1.37 + o * 0.91);
    sum += amp * (0.5 + 0.5 * Math.sin(p + Math.cos(p * 0.53 + seed) * 0.65));
    freq *= 2;
    amp *= 0.52;
  }
  return sum;
}

/** crest height at angle `a` (radians) for a spec: deterministic sum of sines between minHeight and maxHeight */
export function crestHeight(spec: HorizonSpec, a: number): number {
  let v = 0;
  let w = 0;
  spec.lobes.forEach((k, i) => {
    const amp = 1 / (i + 1);
    v += amp * Math.sin(k * a + i * 1.7);
    w += amp;
  });
  const t = 0.5 + 0.5 * (v / w);
  return spec.minHeight + (spec.maxHeight - spec.minHeight) * t;
}

/**
 * The base ring: a front face (base well below the outer ground so no gap shows) up to the crest, and a back slope down
 * behind it, `segments` around. Preserves the exact 3-vertex-per-column layout (`segments * 12` indices) verified by
 * tests/unit/aura-links-3d/horizon.test.ts while carrying stratified vertex colors.
 */
export function horizonRing(terrain: HoleTerrain, spec: HorizonSpec, segments = 128): HorizonGeometry {
  const { minX, maxX, minZ, maxZ } = terrain.bounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const rx = (maxX - minX) / 2 + spec.margin;
  const rz = (maxZ - minZ) / 2 + spec.margin * 0.3;
  const y0 = Math.min(terrain.tee[1], terrain.cup[1]) - 8;
  const baseCol = hexLinear(spec.color);
  const footCol: Rgb = [baseCol[0] * 0.42, baseCol[1] * 0.46, baseCol[2] * 0.52];
  const crestCol: Rgb = [Math.min(1, baseCol[0] * 1.24), Math.min(1, baseCol[1] * 1.18), Math.min(1, baseCol[2] * 0.96)];

  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    const h = crestHeight(spec, a);
    const run = h * 1.6;
    const radius = Math.hypot(dx * rx, dz * rz);
    const pts: [number, number, number][] = [
      [cx + dx * (radius - run), y0, cz + dz * (radius - run)],
      [cx + dx * radius, y0 + 8 + h, cz + dz * radius],
      [cx + dx * (radius + run), y0, cz + dz * (radius + run)]
    ];
    const slope = Math.hypot(run, h + 8) || 1;
    const nIn: [number, number, number] = [(-dx * (h + 8)) / slope, run / slope, (-dz * (h + 8)) / slope];
    const nUp: [number, number, number] = [0, 1, 0];
    const nOut: [number, number, number] = [(dx * (h + 8)) / slope, run / slope, (dz * (h + 8)) / slope];
    positions.push(...pts);
    normals.push(nIn, nUp, nOut);
    colors.push(...footCol, ...crestCol, ...footCol);
    const u = i / segments;
    uvs.push([u * 24, 0], [u * 24, 1], [u * 24, 0]);
    if (i > 0) {
      const b = (i - 1) * 3;
      const c = i * 3;
      indices.push(b, b + 1, c, c, b + 1, c + 1);
      indices.push(b + 1, b + 2, c + 1, c + 1, b + 2, c + 2);
    }
  }
  return { kind: "aura-custom-geometry", positions, normals, uvs, colors: Float32Array.from(colors), indices };
}

interface HorizonStrataPalette {
  readonly baseFoot: Rgb;
  readonly cliffRock: Rgb;
  readonly midSlope: Rgb;
  readonly heatherAccent: Rgb;
  readonly crestGrass: Rgb;
  readonly farMist: Rgb;
}

const HORIZON_PALETTES: Readonly<Record<CourseId, HorizonStrataPalette>> = {
  stAuroras: {
    baseFoot: hexLinear("#3f5b37"),
    cliffRock: hexLinear("#586168"),
    midSlope: hexLinear("#4e7441"),
    heatherAccent: hexLinear("#7a6372"),
    crestGrass: hexLinear("#b4b06b"),
    farMist: hexLinear("#8eb6dd")
  },
  mapleHollow: {
    baseFoot: hexLinear("#243923"),
    cliffRock: hexLinear("#46423d"),
    midSlope: hexLinear("#3a5934"),
    heatherAccent: hexLinear("#9e552d"),
    crestGrass: hexLinear("#b8823c"),
    farMist: hexLinear("#6a7d78")
  },
  cinderRim: {
    baseFoot: hexLinear("#1b1716"),
    cliffRock: hexLinear("#302826"),
    midSlope: hexLinear("#45352d"),
    heatherAccent: hexLinear("#7a3a1e"),
    crestGrass: hexLinear("#5e4d41"),
    farMist: hexLinear("#4c3932")
  },
  mareCourse: {
    baseFoot: hexLinear("#3e4046"),
    cliffRock: hexLinear("#575960"),
    midSlope: hexLinear("#6b6e76"),
    heatherAccent: hexLinear("#4a4c52"),
    crestGrass: hexLinear("#8a8d96"),
    farMist: hexLinear("#55575f")
  },
  cloudTerrace: {
    baseFoot: hexLinear("#35483a"),
    cliffRock: hexLinear("#55606e"),
    midSlope: hexLinear("#586e56"),
    heatherAccent: hexLinear("#8ea0b2"),
    crestGrass: hexLinear("#dce6f0"),
    farMist: hexLinear("#7c9bc0")
  },
  neonBay: {
    baseFoot: hexLinear("#111b30"),
    cliffRock: hexLinear("#1e2d48"),
    midSlope: hexLinear("#1b3a44"),
    heatherAccent: hexLinear("#2c4a64"),
    crestGrass: hexLinear("#285058"),
    farMist: hexLinear("#142446")
  }
};

function computeSmoothNormals(positions: readonly [number, number, number][], indices: readonly number[]): [number, number, number][] {
  const acc = new Float32Array(positions.length * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t]!;
    const ib = indices[t + 1]!;
    const ic = indices[t + 2]!;
    const a = positions[ia]!;
    const b = positions[ib]!;
    const c = positions[ic]!;
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const idx of [ia, ib, ic]) {
      acc[idx * 3] = acc[idx * 3]! + nx;
      acc[idx * 3 + 1] = acc[idx * 3 + 1]! + ny;
      acc[idx * 3 + 2] = acc[idx * 3 + 2]! + nz;
    }
  }
  const out: [number, number, number][] = [];
  for (let i = 0; i < positions.length; i += 1) {
    const x = acc[i * 3]!;
    const y = acc[i * 3 + 1]!;
    const z = acc[i * 3 + 2]!;
    const len = Math.hypot(x, y, z) || 1;
    out.push([x / len, y / len, z / len]);
  }
  return out;
}

/** Shared coastal cove / bay opening envelope (0..1) so Layer 1 headlands and ridge pine stands align identically. */
function coastalHeadlandEnvelope(a: number): number {
  // Sculpted Scottish coastal cliff headland crowning left-to-center behind Hole 1's green, lighthouse & clubhouse
  // (a ≈ -0.60..+0.08), dipping gracefully into a sparkling North Sea bay inlet on the forward-right sightline
  // (a ≈ +0.28, ~16 deg right of center so it sits squarely inside the tee camera FOV!) plus a second cove behind
  // the tee (a ≈ -2.35) visible during opening green orbit & flyover.
  const wrapDelta = (target: number) => ((a - target + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  const bayForwardRight = Math.exp(-Math.pow(wrapDelta(0.28), 2) / 0.035);
  const bayBackLeft = Math.exp(-Math.pow(wrapDelta(-2.35), 2) / 0.11);
  const clubhouseHeadland = 1.0 + 0.34 * Math.exp(-Math.pow(wrapDelta(-0.18), 2) / 0.18);
  const ridgeWave = 0.86 + 0.14 * Math.cos(a * 2.0 + 0.35);
  return Math.max(0.05, ridgeWave * clubhouseHeadland * (1.0 - 0.94 * Math.max(bayForwardRight, bayBackLeft)));
}

/**
 * Multi-octave geological headland & coastal cliff backdrop (replaces the barren smooth beige mound & flat horizon bar).
 * Builds:
 * 1. Inner stratified headland ring hugging the course perimeter (`rx = halfW + 22`, `rz = halfD + 16`) rising 26–58 m
 *    with rocky cliff outcrops, sunlit emerald/heather slopes, golden marram crests, and open sparkling sea-bay coves.
 * 2. Distant misty Highland headland range rising 58–110 m behind Layer 1, fading cleanly into cool coastal aerial haze.
 */
export function buildLayeredHorizonBackdrop(
  courseId: CourseId,
  terrain: HoleTerrain,
  spec: HorizonSpec,
  segments = 192
): HorizonGeometry {
  const { minX, maxX, minZ, maxZ } = terrain.bounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const halfW = (maxX - minX) / 2;
  const halfD = (maxZ - minZ) / 2;
  const isCoastal = courseId === "stAuroras";
  const rx = isCoastal ? halfW + 22 : halfW + spec.margin * 0.62;
  const rz = isCoastal ? halfD + 16 : halfD + spec.margin * 0.28;
  const baseLevel = Math.min(terrain.tee[1], terrain.cup[1]);
  const y0 = baseLevel - 10;
  const pal = HORIZON_PALETTES[courseId] ?? HORIZON_PALETTES.stAuroras;

  const positions: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  // Layer 1: Sculpted coastal headland cliffs & rolling dune ridges (6 elevation bands)
  const bands = 6;
  const bandFrac = [-1.0, -0.62, -0.32, -0.04, 0.26, 1.0];
  const bandElev = [0.0, 0.26, 0.68, 1.0, 0.72, 0.0];

  for (let i = 0; i <= segments; i += 1) {
    const u = i / segments;
    const a = u * Math.PI * 2;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    const baseH = crestHeight(spec, a);
    const crag = fbmAngle(a, 1.7 + courseId.length);
    const strata = fbmAngle(a * 1.6, 9.3);
    const coveEnv = isCoastal ? coastalHeadlandEnvelope(a) : 0.85 + 0.25 * Math.sin(a * 2 + 0.4);
    const scaleBoost = isCoastal ? 2.05 : 1.55;
    const rawH = (baseH * scaleBoost * (0.74 + 0.44 * crag) + Math.pow(strata, 1.9) * 11.0) * coveEnv;
    const peakH = isCoastal && coveEnv < 0.18 ? 0.5 : Math.max(6.0, rawH);
    const radius = Math.hypot(dx * rx, dz * rz) + (crag - 0.5) * 14;
    const run = Math.max(18, peakH * 1.28 + 14);

    for (let b = 0; b < bands; b += 1) {
      const bf = bandFrac[b]!;
      const rockStep = b === 1 ? (strata - 0.45) * 4.2 : b === 2 ? (crag - 0.4) * 5.8 : 0;
      const radialOff = bf * run + (b === 2 ? (strata - 0.5) * 7 : 0);
      const r = radius + radialOff;
      const y = b === 0 || b === bands - 1
        ? y0
        : baseLevel - 2.2 + peakH * bandElev[b]! + rockStep * Math.min(1, peakH / 18);

      positions.push([cx + dx * r, y, cz + dz * r]);
      uvs.push([u * 48, b / (bands - 1)]);

      const rockExposure = Math.max(0, Math.min(1, (strata - 0.34) * 2.2));
      const heatherPatch = Math.max(0, Math.min(1, (Math.sin(a * 11 + crag * 4.2) * 0.5 + 0.5) * 0.72));
      let col: [number, number, number];
      if (b === 0 || b === bands - 1) {
        col = [...pal.baseFoot];
      } else if (b === 1) {
        col = mixRgb(pal.baseFoot, pal.cliffRock, 0.46 + rockExposure * 0.48);
      } else if (b === 2) {
        const slopeCol = mixRgb(pal.midSlope, pal.heatherAccent, heatherPatch * 0.62);
        col = mixRgb(slopeCol, pal.cliffRock, rockExposure * 0.68);
      } else if (b === 3) {
        const crestMix = mixRgb(pal.midSlope, pal.crestGrass, 0.62 + crag * 0.34);
        col = mixRgb(crestMix, pal.cliffRock, rockExposure * 0.22);
      } else {
        col = mixRgb(pal.midSlope, pal.farMist, 0.45);
      }
      const shadeMod = 0.9 + 0.22 * crag;
      colors.push(col[0] * shadeMod, col[1] * shadeMod, col[2] * shadeMod);
    }

    if (i > 0) {
      const prevCol = (i - 1) * bands;
      const curCol = i * bands;
      for (let b = 0; b < bands - 1; b += 1) {
        const p0 = prevCol + b;
        const p1 = prevCol + b + 1;
        const c0 = curCol + b;
        const c1 = curCol + b + 1;
        indices.push(p0, p1, c0, c0, p1, c1);
      }
    }
  }

  // Layer 2: Majestic distant misty Highland headland range rising clearly above Layer 1 into the morning sky
  const farOffset = positions.length;
  const farSegs = 112;
  const farBands = 3;
  const farRx = rx * 1.48 + 55;
  const farRz = rz * 1.34 + 62;
  for (let i = 0; i <= farSegs; i += 1) {
    const u = i / farSegs;
    const a = u * Math.PI * 2;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    const ridgeNoise = fbmAngle(a, 14.2 + courseId.length);
    const coveEnv = isCoastal ? coastalHeadlandEnvelope(a + 0.24) : 0.78 + 0.22 * Math.sin(a * 3 + 0.7);
    const farH = isCoastal
      ? (34 + 38 * ridgeNoise) * Math.max(0.22, coveEnv)
      : (spec.maxHeight * (1.85 + 1.35 * ridgeNoise)) * coveEnv;
    const farR = Math.hypot(dx * farRx, dz * farRz) + (ridgeNoise - 0.5) * 28;
    const farRun = farH * 1.7 + 44;

    const footCol = mixRgb(pal.cliffRock, pal.farMist, 0.58);
    const peakCol = mixRgb(pal.crestGrass, pal.farMist, 0.68);

    positions.push(
      [cx + dx * (farR - farRun), y0 - 4, cz + dz * (farR - farRun)],
      [cx + dx * farR, baseLevel - 2 + farH, cz + dz * farR],
      [cx + dx * (farR + farRun), y0 - 4, cz + dz * (farR + farRun)]
    );
    uvs.push([u * 24, 0], [u * 24, 1], [u * 24, 0]);
    colors.push(...footCol, ...peakCol, ...footCol);

    if (i > 0) {
      const p = farOffset + (i - 1) * farBands;
      const c = farOffset + i * farBands;
      indices.push(p, p + 1, c, c, p + 1, c + 1);
      indices.push(p + 1, p + 2, c + 1, c + 1, p + 2, c + 2);
    }
  }

  const normals = computeSmoothNormals(positions, indices);
  return {
    kind: "aura-custom-geometry",
    positions,
    normals,
    uvs,
    colors: Float32Array.from(colors),
    indices
  };
}

/**
 * Deterministic tree placements along the scenic upper coastal headland / wooded horizon ridges.
 * Perched boldly along Layer 1 crests so silhouetted pine & woodland crowns break the skyline from both tee and green.
 */
export function horizonRidgeTreeSpots(
  courseId: CourseId,
  terrain: HoleTerrain,
  spec: HorizonSpec,
  count = 64
): readonly HorizonRidgeTreeSpot[] {
  if (courseId !== "stAuroras" && courseId !== "mapleHollow") return [];
  const { minX, maxX, minZ, maxZ } = terrain.bounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const halfW = (maxX - minX) / 2;
  const halfD = (maxZ - minZ) / 2;
  const isCoastal = courseId === "stAuroras";
  const rx = isCoastal ? halfW + 22 : halfW + spec.margin * 0.62;
  const rz = isCoastal ? halfD + 16 : halfD + spec.margin * 0.28;
  const baseLevel = Math.min(terrain.tee[1], terrain.cup[1]);

  const spots: HorizonRidgeTreeSpot[] = [];
  for (let i = 0; i < count; i += 1) {
    const cluster = Math.floor(i / 4);
    const inCluster = i % 4;
    const baseAngle = (cluster / (count / 4)) * Math.PI * 2 + hash1(cluster * 19 + 3) * 0.22;
    const a = baseAngle + (inCluster - 1.5) * 0.036 + (hash1(i * 11 + 7) - 0.5) * 0.014;
    const dx = Math.sin(a);
    const dz = Math.cos(a);

    const baseH = crestHeight(spec, a);
    const crag = fbmAngle(a, 1.7 + courseId.length);
    const strata = fbmAngle(a * 1.6, 9.3);
    const coveEnv = isCoastal ? coastalHeadlandEnvelope(a) : 0.85 + 0.25 * Math.sin(a * 2 + 0.4);
    // Keep open coastal sea-bay coves clear of trees so ocean vistas shine cleanly
    if (isCoastal && coveEnv < 0.42) continue;

    const scaleBoost = isCoastal ? 2.05 : 1.55;
    const peakH = Math.max(6.0, (baseH * scaleBoost * (0.74 + 0.44 * crag) + Math.pow(strata, 1.9) * 11.0) * coveEnv);
    const radius = Math.hypot(dx * rx, dz * rz) + (crag - 0.5) * 14;
    const run = Math.max(18, peakH * 1.28 + 14);
    const r = radius - run * (0.04 + hash1(i * 23 + 5) * 0.08);
    const y = baseLevel - 2.2 + peakH * 0.94 - 0.6;
    const sc = 1.65 + hash1(i * 29 + 13) * 0.95;
    spots.push({
      x: cx + dx * r,
      y,
      z: cz + dz * r,
      scale: sc,
      yaw: hash1(i * 31 + 17) * Math.PI * 2,
      variant: i % 3
    });
  }
  return spots;
}

/* ---------- Distant Sparkling Coastal Sea Horizon Plane (St. Auroras) ---------- */

export function buildCoastalSeaGeometry(terrain: HoleTerrain, _spec: HorizonSpec): HorizonGeometry {
  const { minX, maxX, minZ, maxZ } = terrain.bounds;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const innerRx = (maxX - minX) / 2 - 1;
  const innerRz = (maxZ - minZ) / 2 - 1;
  const seaY = Math.min(terrain.tee[1], terrain.cup[1]) - 2.1;

  const segs = 96;
  const rings = 9;
  const positions: [number, number, number][] = [];
  const normals: [number, number, number][] = [];
  const uvs: [number, number][] = [];
  const indices: number[] = [];

  for (let rIdx = 0; rIdx <= rings; rIdx += 1) {
    const frac = rIdx / rings;
    const reach = frac * frac * 920;
    const rx = innerRx + reach;
    const rz = innerRz + reach;
    for (let s = 0; s <= segs; s += 1) {
      const a = (s / segs) * Math.PI * 2;
      const x = cx + Math.sin(a) * rx;
      const z = cz + Math.cos(a) * rz;
      positions.push([x, seaY, z]);
      normals.push([0, 1, 0]);
      uvs.push([s / segs, frac]);
    }
  }
  const stride = segs + 1;
  for (let rIdx = 0; rIdx < rings; rIdx += 1) {
    const rowA = rIdx * stride;
    const rowB = (rIdx + 1) * stride;
    for (let s = 0; s < segs; s += 1) {
      indices.push(rowA + s, rowB + s, rowA + s + 1, rowA + s + 1, rowB + s, rowB + s + 1);
    }
  }
  return { kind: "aura-custom-geometry", positions, normals, uvs, indices };
}

const SEA_VERTEX_GLSL = /* glsl */ `
out vec3 vW;
out vec2 vUv;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vUv = uv;
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const SEA_FRAGMENT_GLSL = /* glsl */ `
in vec3 vW;
in vec2 vUv;
out vec4 outColor;

float sHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(sHash(i), sHash(i + vec2(1.0, 0.0)), u.x),
    mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  float t = uTime * seaFlow;
  vec2 wp = vW.xz * 0.065;
  float n1 = sNoise(wp + vec2(t * 0.14, -t * 0.09));
  float n2 = sNoise(wp * 2.4 - vec2(t * 0.22, t * 0.15) + vec2(7.1, 4.3));
  float n3 = sNoise(wp * 5.8 + vec2(t * 0.34, -t * 0.26) + vec2(2.7, 9.8));

  float swellA = sin(wp.x * 2.2 + wp.y * 1.4 + t * 0.9 + n1 * 2.5);
  float swellB = cos(wp.x * 3.1 - wp.y * 2.8 - t * 0.75 + n2 * 2.0);
  vec3 N = normalize(vec3(
    (swellA * 0.45 + (n2 - 0.5) * 0.9 + (n3 - 0.5) * 0.55) * 0.16,
    1.0,
    (swellB * 0.45 + (n3 - 0.5) * 0.9 - (n2 - 0.5) * 0.45) * 0.16
  ));

  vec3 V = normalize(cameraPosition - vW);
  float ndotv = max(dot(N, V), 0.0);
  float fresnel = 0.05 + 0.95 * pow(clamp(1.0 - ndotv, 0.0, 1.0), 4.2);

  float coastT = smoothstep(0.0, 0.38, vUv.y);
  vec3 body = mix(seaShallow, seaDeep, coastT);
  body *= mix(0.86, 1.16, clamp((swellA * 0.5 + swellB * 0.5) * 0.5 + 0.5, 0.0, 1.0));

  vec3 R = reflect(-V, N);
  vec3 skyRefl = mix(seaHorizon, seaZenith, clamp(R.y * 1.15 + 0.08, 0.0, 1.0));
  vec3 col = mix(body, skyRefl, clamp(fresnel * 0.76 + 0.12, 0.0, 0.86));

  vec3 L = normalize(seaSunDir);
  vec3 H = normalize(L + V);
  float ndoth = max(dot(N, H), 0.0);
  float broadGlint = pow(ndoth, 42.0) * 0.42;
  float sparkle = pow(ndoth, 220.0) * 2.8 * smoothstep(0.32, 0.85, n3);
  col += vec3(1.0, 0.88, 0.66) * (broadGlint + sparkle);

  // Smooth cool coastal aerial-perspective fade into horizon haze
  float farFade = smoothstep(0.36, 0.96, vUv.y);
  col = mix(col, seaHorizon, farFade * 0.88);
  outColor = vec4(col, 1.0);
}`;

const SEA_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct SeaVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vW: vec3<f32>,
  @location(1) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SeaVarying {
  var out: SeaVarying;
  out.vW = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

const SEA_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vW: vec3<f32>,
  @location(1) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let t = aura.u_time * aura.u_seaFlow;
  let wp = vW.xz * 0.065;
  let n1 = a3dValueNoise2(wp + vec2<f32>(t * 0.14, -t * 0.09));
  let n2 = a3dValueNoise2(wp * 2.4 - vec2<f32>(t * 0.22, t * 0.15) + vec2<f32>(7.1, 4.3));
  let n3 = a3dValueNoise2(wp * 5.8 + vec2<f32>(t * 0.34, -t * 0.26) + vec2<f32>(2.7, 9.8));

  let swellA = sin(wp.x * 2.2 + wp.y * 1.4 + t * 0.9 + n1 * 2.5);
  let swellB = cos(wp.x * 3.1 - wp.y * 2.8 - t * 0.75 + n2 * 2.0);
  let N = normalize(vec3<f32>(
    (swellA * 0.45 + (n2 - 0.5) * 0.9 + (n3 - 0.5) * 0.55) * 0.16,
    1.0,
    (swellB * 0.45 + (n3 - 0.5) * 0.9 - (n2 - 0.5) * 0.45) * 0.16
  ));

  let V = a3dSafeNormalize3(aura.u_cameraPosition - vW, vec3<f32>(0.0, 1.0, 0.0));
  let ndotv = max(dot(N, V), 0.0);
  let fresnel = 0.05 + 0.95 * a3dPow(clamp(1.0 - ndotv, 0.0, 1.0), 4.2);

  let coastT = smoothstep(0.0, 0.38, vUv.y);
  var body = mix(aura.u_seaShallow, aura.u_seaDeep, coastT);
  body = body * mix(0.86, 1.16, clamp((swellA * 0.5 + swellB * 0.5) * 0.5 + 0.5, 0.0, 1.0));

  let R = reflect(-V, N);
  let skyRefl = mix(aura.u_seaHorizon, aura.u_seaZenith, clamp(R.y * 1.15 + 0.08, 0.0, 1.0));
  var col = mix(body, skyRefl, clamp(fresnel * 0.76 + 0.12, 0.0, 0.86));

  let L = a3dSafeNormalize3(aura.u_seaSunDir, vec3<f32>(0.9, 0.2, 0.1));
  let H = a3dSafeNormalize3(L + V, vec3<f32>(0.0, 1.0, 0.0));
  let ndoth = max(dot(N, H), 0.0);
  let broadGlint = a3dPow(ndoth, 42.0) * 0.42;
  let sparkle = a3dPow(ndoth, 220.0) * 2.8 * smoothstep(0.32, 0.85, n3);
  col = col + vec3<f32>(1.0, 0.88, 0.66) * (broadGlint + sparkle);

  let farFade = smoothstep(0.36, 0.96, vUv.y);
  col = mix(col, aura.u_seaHorizon, farFade * 0.88);
  let fogged = a3dApplyEnvironmentFog(col, vW, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

export function coastalHorizonSeaSpec(options: {
  readonly sunDir: readonly [number, number, number];
  readonly reducedMotion: boolean;
}) {
  return {
    glsl: { vertex: SEA_VERTEX_GLSL, fragment: SEA_FRAGMENT_GLSL },
    wgsl: { vertex: SEA_VERTEX_WGSL, fragment: SEA_FRAGMENT_WGSL },
    uniforms: {
      seaShallow: { type: "vec3" as const, value: [0.09, 0.36, 0.5] },
      seaDeep: { type: "vec3" as const, value: [0.03, 0.16, 0.36] },
      seaHorizon: { type: "vec3" as const, value: [0.58, 0.8, 0.96] },
      seaZenith: { type: "vec3" as const, value: [0.14, 0.42, 0.84] },
      seaSunDir: { type: "vec3" as const, value: [...options.sunDir] },
      seaFlow: { type: "f32" as const, value: options.reducedMotion ? 0 : 1 }
    },
    fog: true as const,
    castShadow: false as const
  };
}
