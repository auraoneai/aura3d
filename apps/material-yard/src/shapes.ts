// Procedural props. Hard-edged solids go through bevelAuraMesh so their edges catch the sun.
import { geometry, type AuraCustomGeometrySpec } from "@aura3d/engine";
import { bevelAuraMesh } from "@aura3d/engine/geometry-tools";
import { composeGeometry, createFbm2D, heightfieldGeometry, latheGeometry, seededRandom, type ProceduralColor } from "@aura3d/engine/procedural";
import { BED_SIZE, beds } from "./layout";

type Vec2 = readonly [number, number];

/** Closed prism: a convex, counter-clockwise profile in XY extruded along Z and centred on it. */
export function prism(profile: readonly Vec2[], depth: number): AuraCustomGeometrySpec {
  const n = profile.length, positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (const z of [depth / 2, -depth / 2]) for (const [x, y] of profile) {
    positions.push(x, y, z);
    uvs.push(x + z, y);
  }
  for (let i = 1; i + 1 < n; i++) indices.push(0, i, i + 1, n, n + i + 1, n + i);
  for (let a = 0; a < n; a++) {
    const b = (a + 1) % n;
    indices.push(a, n + a, n + b, a, n + b, b);
  }
  return geometry.define({ positions: Float32Array.from(positions), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices) });
}

export function beveledPrism(profile: readonly Vec2[], depth: number, width: number, segments = 2): AuraCustomGeometrySpec {
  return bevelAuraMesh(prism(profile, depth), { width, segments, creaseAngle: Math.PI / 9 }).geometry;
}

export function beveledBox(size: readonly [number, number, number], width: number, segments = 2): AuraCustomGeometrySpec {
  const [x, y] = [size[0] / 2, size[1] / 2];
  return beveledPrism([[-x, -y], [x, -y], [x, y], [-x, y]], size[2], width, segments);
}

/** Turned solid with rounded rims. The profile starts and ends on the axis, bottom to top. */
export function beveledLathe(profile: readonly Vec2[], width: number, segments = 28): AuraCustomGeometrySpec {
  return bevelAuraMesh(latheGeometry({ profile, segments }), { width, segments: 2, creaseAngle: Math.PI / 5 }).geometry;
}

export const compose = composeGeometry;
/** Side view (forward, up) extruded across the dozer: composeGeometry rotation that points the profile's X along +Z. */
export const SIDEWAYS = [0, -Math.PI / 2, 0] as const;

const noise = createFbm2D(41, { octaves: 2, frequency: 0.1 });
const grime = createFbm2D(97, { octaves: 3, frequency: 0.9 });
const YARD = { minX: -4.7, maxX: 6.7, minZ: -3.9, maxZ: 4.2 } as const;
const smooth = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Flat inside the yard; banks and hills behind it, and low ground on the camera's side. */
export function groundHeight(x: number, z: number): number {
  const outside = Math.hypot(Math.max(0, YARD.minX - x, x - YARD.maxX), Math.max(0, YARD.minZ - z, z - YARD.maxZ));
  if (outside === 0) return 0;
  const back = smooth(9, -7, z);
  const bank = smooth(1.6, 6, outside) * (0.5 + 0.5 * noise(x, z)) * 1.5;
  const hills = smooth(8, 34, outside) * (4.6 + 3.4 * noise(x * 0.35 + 9, z * 0.35));
  return (bank + hills) * back + 0.05 * grime(x, z) * smooth(0, 1.4, outside);
}

function axis(min: number, max: number, fineMin: number, fineMax: number, cuts: readonly number[]): readonly number[] {
  const values = new Set<number>(cuts);
  for (let v = fineMin; v < fineMax; v += 0.24) if (!cuts.some((cut) => Math.abs(cut - v) < 0.12)) values.add(v);
  for (let v = fineMin, step = 0.4; v > min; step *= 1.16) values.add(v = Math.max(min, v - step));
  for (let v = fineMax, step = 0.4; v < max; step *= 1.16) values.add(v = Math.min(max, v + step));
  return [...values].sort((a, b) => a - b);
}

/** One ground mesh with the four bed pits cut out of it. */
export function yardGround(): AuraCustomGeometrySpec {
  const xs = axis(-46, 46, -7, 9, beds.flatMap((bed) => [bed.x - BED_SIZE.x / 2, bed.x + BED_SIZE.x / 2]));
  const zs = axis(-52, 22, -6, 6.4, beds.flatMap((bed) => [bed.z - BED_SIZE.z / 2, bed.z + BED_SIZE.z / 2]));
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
  for (const z of zs) for (const x of xs) {
    const y = groundHeight(x, z), e = 0.12;
    const gx = (groundHeight(x + e, z) - groundHeight(x - e, z)) / (2 * e), gz = (groundHeight(x, z + e) - groundHeight(x, z - e)) / (2 * e);
    const k = 1 / Math.hypot(gx, 1, gz);
    positions.push(x, y, z);
    normals.push(-gx * k, k, -gz * k);
    uvs.push(x * 0.5, z * 0.5);
    const outside = Math.hypot(Math.max(0, YARD.minX - x, x - YARD.maxX), Math.max(0, YARD.minZ - z, z - YARD.maxZ));
    const grass = smooth(1.2, 4.5, outside + noise(x * 2, z * 2) * 1.4), stain = 0.82 + 0.3 * grime(x * 0.8, z * 0.8);
    const dry = 0.5 + 0.5 * noise(x + 30, z);
    const gravel = [0.17, 0.148, 0.12], turf = [0.085 + 0.055 * dry, 0.1 + 0.03 * dry, 0.034];
    colors.push(...gravel.map((v, c) => (v + (turf[c]! - v) * grass) * stain), 1);
  }
  for (let j = 0; j + 1 < zs.length; j++) for (let i = 0; i + 1 < xs.length; i++) {
    const cx = (xs[i]! + xs[i + 1]!) / 2, cz = (zs[j]! + zs[j + 1]!) / 2;
    if (beds.some((bed) => Math.abs(cx - bed.x) < BED_SIZE.x / 2 && Math.abs(cz - bed.z) < BED_SIZE.z / 2)) continue;
    const v = j * xs.length + i, below = v + xs.length;
    indices.push(v, below, v + 1, v + 1, below, below + 1);
  }
  return geometry.define({
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs),
    colors: Float32Array.from(colors), indices: Uint32Array.from(indices)
  });
}

/** Loose stockpile, highest in the middle, with slumped sides. */
export function stockpile(seed: number, radius: number, height: number, color: readonly [number, number, number]): AuraCustomGeometrySpec {
  const lumps = createFbm2D(seed, { octaves: 4, frequency: 1.5 });
  return heightfieldGeometry({
    size: radius * 2, segments: 44, uvRepeat: radius,
    heightAt: (x, z) => {
      const r = Math.hypot(x, z) / radius;
      return Math.max(0, 1 - r * (1 + 0.16 * lumps(x * 0.6, z * 0.6))) * height * (1 + 0.1 * lumps(x * 2, z * 2)) - 0.03;
    },
    colorAt: (x, z): ProceduralColor => {
      const k = 0.88 + 0.2 * lumps(x * 3, z * 3);
      return [color[0] * k, color[1] * k, color[2] * k, 1];
    }
  });
}

/** Spruce: tiers of drooping, uneven boughs. Colours run from dark at the trunk to fresh at the tips. */
export function conifer(): AuraCustomGeometrySpec {
  const random = seededRandom(17), tiers = 10, boughs = 11;
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = [];
  const vertex = (x: number, y: number, z: number, up: number, shade: number): number => {
    const flat = Math.hypot(x, z) || 1, k = 1 / Math.hypot(1, up);
    positions.push(x, y, z);
    normals.push((x / flat) * k, up * k, (z / flat) * k);
    uvs.push(x, y);
    colors.push(0.036 * shade, 0.068 * shade, 0.033 * shade, 1);
    return positions.length / 3 - 1;
  };
  for (let tier = 0; tier < tiers; tier++) {
    const t = tier / (tiers - 1), base = 0.42 + 2.25 * t, spread = 0.78 * (1 - t) ** 0.85 + 0.07, turn = random() * 6.28;
    const top = vertex(0.001, base + 0.34, 0, 1.5, 0.75), ring: number[] = [];
    for (let i = 0; i < boughs * 2; i++) {
      const tip = i % 2 === 0, a = turn + (i / (boughs * 2)) * Math.PI * 2;
      const r = spread * (tip ? 0.86 + 0.28 * random() : 0.5), y = base - (tip ? 0.1 + 0.1 * random() : -0.03);
      ring.push(vertex(Math.cos(a) * r, y, Math.sin(a) * r, 0.9, tip ? 1.35 + 0.3 * random() : 0.6));
    }
    ring.forEach((v, i) => indices.push(top, ring[(i + 1) % ring.length]!, v));
  }
  const crown = geometry.define({
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs),
    colors: Float32Array.from(colors), indices: Uint32Array.from(indices)
  });
  const trunk = latheGeometry({ profile: [[0, 0], [0.09, 0], [0.05, 1], [0, 1]], segments: 7 });
  return composeGeometry([{ geometry: trunk, color: [0.07, 0.045, 0.03, 1] }, { geometry: crown }]);
}
