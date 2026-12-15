import { construct, op, toNode, tslError, type TslInput, type TslNode } from "./ir.js";

function checked(value: TslInput, type: "vec2" | "vec3" | "float"): TslNode {
  const node = toNode(value);
  if (node.type !== type) tslError("tsl-type-mismatch", `expected a ${type} procedural input, got ${node.type}`);
  return node;
}

/** Ordered dither threshold (rank + 0.5) / size². Integer seeds translate the tile in row-major order. */
function bayer(pixel: TslInput, size: 2 | 4 | 8 | 16 = 4, seed: TslInput = 0): TslNode {
  if (![2, 4, 8, 16].includes(size)) tslError("invalid-tsl-graph", "bayer size must be 2, 4, 8 or 16");
  const shift = op("floor", checked(seed, "float"));
  const point = op("floor", checked(pixel, "vec2")).add(construct("vec2", [shift, op("floor", shift.div(size))]));
  let rank = toNode(0);
  for (let bit = 1; bit < size; bit *= 2) {
    const pair = op("floor", point.div(bit)).mod(2);
    // Low coordinate bits select the most significant Bayer digits: [0,2;3,1].
    rank = rank.mul(4).add(op("abs", pair.x.sub(pair.y)).mul(2)).add(pair.y);
  }
  return rank.add(0.5).div(size * size);
}

/** Curl of a seeded vector potential built from plane waves. No screen-space derivatives or normalization. */
function curlNoise(position: TslInput, seed: TslInput = 0): TslNode {
  const point = checked(position, "vec3");
  const phase = checked(seed, "float");
  // For A = a sin(k·p + phase), curl A = (k × a) cos(k·p + phase).
  const wave = (k: readonly [number, number, number], a: readonly [number, number, number], offset: number): TslNode =>
    toNode(k).cross(a).mul(op("cos", point.dot(k).add(phase.mul(offset)).add(offset)));
  return wave([1, 2, -1], [0, 0, 1], 0.73)
    .add(wave([-2, 1, 3], [0, 1, 0], 1.37))
    .add(wave([3, -2, 2], [1, 0, 0], 2.17))
    .add(wave([1.5, 3, 2.5], [1, -1, 1], 3.41)).mul(0.125);
}

/** Euclidean distance in x, integer nearest-cell coordinates in yz. Ties favor lower y then lower x. */
function voronoiNoise(position: TslInput, seed: TslInput = 0): TslNode {
  const point = checked(position, "vec2");
  const base = op("floor", point);
  const salt = construct("vec2", [op("floor", checked(seed, "float")).mod(256)]);
  const period = toNode([256, 256]);
  const wrap = (n: TslNode) => op("fract", n.div(period)).mul(period);
  const weightsX = toNode([17, 73]);
  const weightsY = toNode([61, 29]);
  const twice = toNode([2, 2]);
  const one = toNode([1, 1]);
  const half = toNode([0.5, 0.5]);
  const quarter = toNode([0.25, 0.25]);
  const candidates: { distance: TslNode; id: TslNode }[] = [];
  // Sites lie in the middle half of each cell. The home site is at most 0.75√2 away,
  // while cells outside this 3x3 neighborhood are at least 1.25 away.
  for (let y = -1; y <= 1; y++) {
    for (let x = -1; x <= 1; x++) {
      const cell = base.add([x, y]);
      // A quadratic permutation per axis with dyadic scaling for identical float32 lattice offsets.
      const v = wrap(cell);
      const key = wrap(construct("vec2", [v.dot(weightsX), v.dot(weightsY)]).add(salt));
      const jitter = op("fract", key.mul(key.mul(twice).add(one)).div(period)).mul(half).add(quarter);
      const delta = cell.sub(point).add(jitter);
      candidates.push({ distance: op("length", delta), id: cell });
    }
  }
  // Reduce distance separately so backends that inline expressions do not duplicate nested selects.
  function nearest(start: number, end: number): (typeof candidates)[number] {
    if (end - start === 1) return candidates[start]!;
    const mid = (start + end) >> 1;
    const a = nearest(start, mid);
    const b = nearest(mid, end);
    return { distance: op("min", a.distance, b.distance), id: op("select", b.distance.lessThan(a.distance), b.id, a.id) };
  }
  const best = nearest(0, candidates.length);
  return construct("vec3", [best.distance, best.id]);
}

export const proceduralMath = { bayer, curlNoise, voronoiNoise };
