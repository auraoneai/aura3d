/**
 * Shared G1-continuous SDF limb chains (shoulder -> elbow -> wrist -> mitten hand, hip -> knee -> ankle).
 *
 * Each limb is ONE implicit surface: tapered capsules smooth-unioned (`sminPoly`) at every joint, so there is no
 * socket sphere, no capped-tube crease, and no gap at shoulders, elbows, hips, or knees. Hands are sculpted mittens
 * (palm + curled finger mitt + opposed thumb) in a local wrist frame instead of scaled icospheres. `tagAt` reports the
 * nearest sub-part so callers can vertex-paint or split the single surface into material regions.
 *
 * Meshes are built once per assembly (callers memoize); nothing here runs per frame.
 */
import {
  paintMeshColors,
  sculptOrganicSdfMesh,
  sdfTaperedCapsule,
  sminPoly,
  srgbHexToLinearRgba,
  type RawMesh,
  type V3
} from "./proceduralKernel.js";

/**
 * One bone of an SDF limb chain: a tapered segment from `a` to `b`. Consecutive segments usually share an end
 * point, and the chain's `blend` rounds the joint between them.
 */
export interface SdfLimbCapsule {
  /** Start point of the segment, in mesh units. */
  readonly a: V3;
  /** End point of the segment, in mesh units. */
  readonly b: V3;
  /** Radius at `a`. */
  readonly ra: number;
  /** Radius at `b`. */
  readonly rb: number;
  /** Caller-chosen number naming this part (for example `0` sleeve, `1` skin), reported by `limbChainTagger`. */
  readonly tag: number;
}

/**
 * A mitten-shaped hand added to the end of a limb chain: a palm, a curled block of fingers and a thumb. It
 * is sized from the wrist `radius` and reaches about 2.4 radii beyond the wrist along `dir`.
 */
export interface SdfMittenHand {
  /** Wrist position, normally the end point of the last forearm segment. */
  readonly wrist: V3;
  /** Direction the hand extends (usually elbow -> wrist). */
  readonly dir: V3;
  /** Approximate palm-facing direction (orthogonalised against `dir`). */
  readonly palm: V3;
  /** Wrist radius; the hand is proportioned from it. */
  readonly radius: number;
  /** Which local side (+/- along `dir x palm`) the thumb sits on. */
  readonly thumbSide: 1 | -1;
  /** Caller-chosen number naming the hand, reported by `limbChainTagger`. */
  readonly tag: number;
}

/**
 * A whole limb described as tapered segments plus optional mitten hands, sculpted as one closed surface by
 * `sculptSdfLimbChainMesh`. Coordinates are in the mesh's local units.
 *
 * @example
 * import { sculptSdfLimbChainMesh, type SdfLimbChain } from "@aura3d/engine/sculpt";
 *
 * // Upper arm (tag 0), forearm (tag 1) and a hand (tag 2).
 * const arm: SdfLimbChain = {
 *   capsules: [
 *     { a: [0, 1.4, 0], b: [0.05, 1.12, 0.02], ra: 0.07, rb: 0.055, tag: 0 },
 *     { a: [0.05, 1.12, 0.02], b: [0.08, 0.86, 0.08], ra: 0.055, rb: 0.042, tag: 1 }
 *   ],
 *   hands: [{ wrist: [0.08, 0.86, 0.08], dir: [0.1, -1, 0.2], palm: [-1, 0, 0], radius: 0.042, thumbSide: 1, tag: 2 }],
 *   blend: 0.03,
 *   cell: 0.02
 * };
 * const mesh = sculptSdfLimbChainMesh(arm);
 */
export interface SdfLimbChain {
  /** The limb's segments, in order from the body outward. */
  readonly capsules: readonly SdfLimbCapsule[];
  /** Mitten hands blended onto the chain. Default: none. */
  readonly hands?: readonly SdfMittenHand[];
  /** Smooth-union radius at joints, in mesh units. Larger values give fatter, rounder joints. */
  readonly blend: number;
  /**
   * Target grid cell size in mesh units. Each axis uses between 10 and 56 cells, so a long chain is sampled
   * more coarsely than `cell` asks for.
   */
  readonly cell: number;
  /** Smoothing passes applied to the extracted surface. Default `6`; values below `7` behave as `7`. */
  readonly taubinIterations?: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

interface HandFrame {
  readonly o: V3;
  readonly u: V3;
  readonly n: V3;
  readonly s: V3;
  readonly r: number;
  readonly side: number;
}

function handFrame(h: SdfMittenHand): HandFrame {
  const u = norm(h.dir);
  const n0 = sub(h.palm, [u[0] * dot(h.palm, u), u[1] * dot(h.palm, u), u[2] * dot(h.palm, u)]);
  const n = norm(Math.hypot(n0[0], n0[1], n0[2]) < 1e-6 ? cross(u, [1, 0, 0]) : n0);
  return { o: h.wrist, u, n, s: norm(cross(u, n)), r: h.radius, side: h.thumbSide };
}

const FLAT = 0.68;

function mittenDistance(p: V3, f: HandFrame): number {
  const d = sub(p, f.o);
  const r = f.r;
  // Local coords: x across knuckles, y along the hand, z through the palm (flattened back-to-palm).
  const q: V3 = [dot(d, f.s), dot(d, f.u), dot(d, f.n) / FLAT];
  const palm = sdfTaperedCapsule(q, [0, 0.2 * r, 0], [0, 1.25 * r, 0.05 * r], 1.0 * r, 0.95 * r);
  const mitt = sdfTaperedCapsule(q, [0, 1.3 * r, 0.08 * r], [0, 2.15 * r, 0.55 * r], 0.86 * r, 0.6 * r);
  const qt: V3 = [q[0], q[1], q[2] * FLAT];
  const thumb = sdfTaperedCapsule(
    qt,
    [f.side * 0.62 * r, 0.55 * r, 0.32 * r],
    [f.side * 1.12 * r, 1.42 * r, 0.62 * r],
    0.36 * r,
    0.26 * r
  );
  return sminPoly(sminPoly(palm, mitt, 0.32 * r) * FLAT, thumb, 0.22 * r);
}

function chainEval(chain: SdfLimbChain, frames: readonly HandFrame[], p: V3): { d: number; tag: number } {
  let d = Number.POSITIVE_INFINITY;
  let best = Number.POSITIVE_INFINITY;
  let tag = chain.capsules[0]?.tag ?? 0;
  for (const c of chain.capsules) {
    const di = sdfTaperedCapsule(p, c.a, c.b, c.ra, c.rb);
    d = d === Number.POSITIVE_INFINITY ? di : sminPoly(d, di, chain.blend);
    if (di < best) {
      best = di;
      tag = c.tag;
    }
  }
  const hands = chain.hands ?? [];
  for (let i = 0; i < hands.length; i += 1) {
    const di = mittenDistance(p, frames[i]!);
    d = d === Number.POSITIVE_INFINITY ? di : sminPoly(d, di, Math.min(chain.blend, frames[i]!.r * 0.4));
    if (di < best) {
      best = di;
      tag = hands[i]!.tag;
    }
  }
  return { d, tag };
}

function chainBounds(chain: SdfLimbChain): { min: V3; max: V3 } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const grow = (p: V3, r: number): void => {
    for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k]!, p[k]! - r);
      max[k] = Math.max(max[k]!, p[k]! + r);
    }
  };
  for (const c of chain.capsules) {
    grow(c.a, c.ra + chain.blend);
    grow(c.b, c.rb + chain.blend);
  }
  for (const h of chain.hands ?? []) grow(h.wrist, h.radius * 2.9);
  return { min: [min[0]!, min[1]!, min[2]!], max: [max[0]!, max[1]!, max[2]!] };
}

/**
 * Sculpts a limb chain as one closed, smooth surface: its segments and hands are blended into a single
 * implicit shape, so joints have no seam or gap. The grid is sized from the chain's extent and `cell`, and
 * the work is done once per call, so cache the result. A chain with no segments and no hands returns an
 * empty mesh.
 *
 * @example
 * import { mergeRawMeshes, sculptSdfLimbChainMesh } from "@aura3d/engine/sculpt";
 *
 * // A leg: thigh then shin, sharing the knee point.
 * const leg = sculptSdfLimbChainMesh({
 *   capsules: [
 *     { a: [0.1, 0.9, 0], b: [0.1, 0.5, 0.03], ra: 0.09, rb: 0.065, tag: 0 },
 *     { a: [0.1, 0.5, 0.03], b: [0.1, 0.08, 0], ra: 0.065, rb: 0.045, tag: 1 }
 *   ],
 *   blend: 0.04,
 *   cell: 0.025
 * });
 * const legGeometry = mergeRawMeshes([leg]);
 */
export function sculptSdfLimbChainMesh(chain: SdfLimbChain): RawMesh {
  const frames = (chain.hands ?? []).map(handFrame);
  const { min, max } = chainBounds(chain);
  const res = [0, 1, 2].map((k) => Math.max(10, Math.min(56, Math.ceil((max[k]! - min[k]!) / chain.cell) + 4))) as [
    number,
    number,
    number
  ];
  return sculptOrganicSdfMesh({
    boundsMin: min,
    boundsMax: max,
    resolution: res,
    taubinIterations: chain.taubinIterations ?? 6,
    projectToIso: 0.94,
    evaluate: (x, y, z) => chainEval(chain, frames, [x, y, z]).d
  });
}

/**
 * Returns a function that maps a point to the `tag` of the chain part nearest to it. Use it to paint or split
 * a mesh made from the same chain. With no segments and no hands it always returns `0`.
 *
 * @example
 * import { limbChainTagger, paintMeshColors, sculptSdfLimbChainMesh, type SdfLimbChain } from "@aura3d/engine/sculpt";
 *
 * const leg: SdfLimbChain = {
 *   capsules: [
 *     { a: [0, 0.9, 0], b: [0, 0.5, 0], ra: 0.09, rb: 0.065, tag: 0 },
 *     { a: [0, 0.5, 0], b: [0, 0.08, 0], ra: 0.065, rb: 0.045, tag: 1 }
 *   ],
 *   blend: 0.04,
 *   cell: 0.025
 * };
 * const tagAt = limbChainTagger(leg);
 * // Shorts on the thigh (tag 0), skin on the shin (tag 1).
 * const painted = paintMeshColors(sculptSdfLimbChainMesh(leg), (pos) => (tagAt(pos) === 0 ? [0.1, 0.2, 0.5] : [0.85, 0.63, 0.5]));
 */
export function limbChainTagger(chain: SdfLimbChain): (p: V3) => number {
  const frames = (chain.hands ?? []).map(handFrame);
  return (p) => chainEval(chain, frames, p).tag;
}

/**
 * Splits a mesh into one sub-mesh per tag, so each can take its own material. Each triangle goes to the tag
 * that `tagAt` returns for its centroid. Sub-meshes keep the original positions, normals and UVs, so shading
 * stays continuous across the cut; vertex colours are not copied.
 *
 * @example
 * import { limbChainTagger, sculptSdfLimbChainMesh, splitMeshByTag, type MultiMatSlot, type SdfLimbChain } from "@aura3d/engine/sculpt";
 *
 * const arm: SdfLimbChain = {
 *   capsules: [
 *     { a: [0, 1.4, 0], b: [0.05, 1.12, 0.02], ra: 0.07, rb: 0.055, tag: 0 },
 *     { a: [0.05, 1.12, 0.02], b: [0.08, 0.86, 0.08], ra: 0.055, rb: 0.042, tag: 1 }
 *   ],
 *   blend: 0.03,
 *   cell: 0.02
 * };
 * const parts = splitMeshByTag(sculptSdfLimbChainMesh(arm), limbChainTagger(arm));
 * // Use each tag as the material index: 0 sleeve, 1 skin.
 * const slots: MultiMatSlot[] = [...parts].map(([tag, mesh]) => ({ mesh, materialIndex: tag }));
 */
export function splitMeshByTag(mesh: RawMesh, tagAt: (p: V3) => number): Map<number, RawMesh> {
  const buckets = new Map<number, { positions: number[]; normals: number[]; uvs: number[]; indices: number[]; remap: Map<number, number> }>();
  const P = mesh.positions;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const ia = mesh.indices[t]!;
    const ib = mesh.indices[t + 1]!;
    const ic = mesh.indices[t + 2]!;
    const cx = (P[ia * 3]! + P[ib * 3]! + P[ic * 3]!) / 3;
    const cy = (P[ia * 3 + 1]! + P[ib * 3 + 1]! + P[ic * 3 + 1]!) / 3;
    const cz = (P[ia * 3 + 2]! + P[ib * 3 + 2]! + P[ic * 3 + 2]!) / 3;
    const tag = tagAt([cx, cy, cz]);
    let b = buckets.get(tag);
    if (!b) {
      b = { positions: [], normals: [], uvs: [], indices: [], remap: new Map() };
      buckets.set(tag, b);
    }
    for (const vi of [ia, ib, ic]) {
      let ni = b.remap.get(vi);
      if (ni === undefined) {
        ni = b.positions.length / 3;
        b.remap.set(vi, ni);
        b.positions.push(P[vi * 3]!, P[vi * 3 + 1]!, P[vi * 3 + 2]!);
        b.normals.push(mesh.normals[vi * 3] ?? 0, mesh.normals[vi * 3 + 1] ?? 1, mesh.normals[vi * 3 + 2] ?? 0);
        b.uvs.push(mesh.uvs[vi * 2] ?? 0, mesh.uvs[vi * 2 + 1] ?? 0);
      }
      b.indices.push(ni);
    }
  }
  const out = new Map<number, RawMesh>();
  for (const [tag, b] of buckets) {
    out.set(tag, {
      positions: b.positions,
      normals: b.normals,
      uvs: b.uvs,
      indices: b.indices,
      ...(mesh.analyticNormals ? { analyticNormals: true } : {})
    });
  }
  return out;
}

/**
 * Blurs vertex colours across the surface: each pass (default `2`) replaces a vertex colour with half itself
 * and half the average of the vertices it shares a triangle with. This softens the jagged edge left by
 * painting each vertex one of two colours. Geometry is untouched and its arrays are shared with the input;
 * a mesh without colours, or `passes` of `0`, is returned as is.
 *
 * @example
 * import { icosphereSmoothMesh, paintMeshColors, smoothVertexColors } from "@aura3d/engine/sculpt";
 *
 * // A two-tone ball: red above the equator, blue below, with a soft band between.
 * const twoTone = paintMeshColors(icosphereSmoothMesh(0.5, 2, 0), (pos) => (pos[1] > 0 ? [0.8, 0.1, 0.1] : [0.1, 0.2, 0.8]));
 * const blended = smoothVertexColors(twoTone, 3);
 */
export function smoothVertexColors(mesh: RawMesh, passes = 2): RawMesh {
  if (!mesh.colors || passes <= 0) return mesh;
  const vCount = Math.floor(mesh.positions.length / 3);
  const adj: number[][] = Array.from({ length: vCount }, () => []);
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = mesh.indices[t]!;
    const b = mesh.indices[t + 1]!;
    const c = mesh.indices[t + 2]!;
    adj[a]!.push(b, c);
    adj[b]!.push(a, c);
    adj[c]!.push(a, b);
  }
  let cur = mesh.colors.slice();
  for (let pass = 0; pass < passes; pass += 1) {
    const next = cur.slice();
    for (let v = 0; v < vCount; v += 1) {
      const nb = adj[v]!;
      if (nb.length === 0) continue;
      for (let k = 0; k < 4; k += 1) {
        let sum = 0;
        for (const n of nb) sum += cur[n * 4 + k]!;
        next[v * 4 + k] = 0.5 * cur[v * 4 + k]! + 0.5 * (sum / nb.length);
      }
    }
    cur = next;
  }
  return { ...mesh, colors: cur };
}

/**
 * Sculpts a limb chain and paints each part with the hex colour listed for its tag, then softens the colour
 * seams with `seamPasses` passes (default `2`) of `smoothVertexColors`. A tag missing from `hexByTag` takes
 * the colour of the first segment's tag, or mid grey when that is missing too. Draw the result with a white
 * material so the painted colours are not tinted.
 *
 * @example
 * import { geometry, material } from "@aura3d/engine";
 * import { mergeRawMeshes, sculptPaintedLimbChain } from "@aura3d/engine/sculpt";
 *
 * const arm = sculptPaintedLimbChain({
 *   capsules: [
 *     { a: [0, 1.4, 0], b: [0.05, 1.12, 0.02], ra: 0.07, rb: 0.055, tag: 0 },
 *     { a: [0.05, 1.12, 0.02], b: [0.08, 0.86, 0.08], ra: 0.055, rb: 0.042, tag: 1 }
 *   ],
 *   blend: 0.03,
 *   cell: 0.02
 * }, { 0: "#3060a0", 1: "#d8a080" });
 * const node = geometry.custom(mergeRawMeshes([arm]), { material: material.pbr({ color: "#ffffff", roughness: 0.7 }) });
 */
export function sculptPaintedLimbChain(
  chain: SdfLimbChain,
  hexByTag: Readonly<Record<number, string>>,
  seamPasses = 2
): RawMesh {
  const mesh = sculptSdfLimbChainMesh(chain);
  const tagAt = limbChainTagger(chain);
  const fallback = hexByTag[chain.capsules[0]?.tag ?? 0] ?? "#808080";
  const rgbaByTag = new Map<number, ReturnType<typeof srgbHexToLinearRgba>>();
  for (const [k, hex] of Object.entries(hexByTag)) rgbaByTag.set(Number(k), srgbHexToLinearRgba(hex));
  const fallbackRgba = srgbHexToLinearRgba(fallback);
  return smoothVertexColors(
    paintMeshColors(mesh, (pos) => rgbaByTag.get(tagAt(pos)) ?? fallbackRgba),
    seamPasses
  );
}
