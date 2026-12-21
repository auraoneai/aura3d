/**
 * `renderer.pathTrace` scene integration: binned-SAH bounding volume hierarchy over axis-aligned boxes.
 *
 * One builder serves both levels of the path tracer's acceleration structure: the bottom level (one tree per mesh over
 * its object-space triangles) and the top level (one tree over every drawn instance's world box). Children of an
 * interior node are stored next to each other (`right = left + 1`), which is the layout the GLSL and WGSL traversal
 * loops read. `refitBvh` recomputes the boxes of an existing tree bottom-up when primitives move but the topology is
 * the same (skinned and morphed meshes), so a deforming mesh does not pay for a rebuild every frame.
 */

/** Flat node record: 8 floats per node, `min.xyz, leftOrFirst, max.xyz, count` (count 0 = interior). */
export interface AabbBvh {
  readonly nodes: Float32Array;
  readonly nodeCount: number;
  /** Primitive indices in leaf order: leaf `first..first+count` covers `order[first..]`. */
  readonly order: Uint32Array;
  readonly maxDepth: number;
}

const BINS = 12;
const MAX_DEPTH = 40;

/**
 * Builds a binned SAH BVH. `boxes` packs `minX, minY, minZ, maxX, maxY, maxZ` per primitive; centroids are the box
 * centres. Returns nodes with leaves referencing ranges of `order`.
 */
export function buildAabbBvh(boxes: Float32Array | readonly number[], count: number, maxLeaf = 4): AabbBvh {
  if (!Number.isInteger(count) || count < 0) throw new RangeError("buildAabbBvh: count must be a non-negative integer.");
  if (boxes.length < count * 6) throw new RangeError("buildAabbBvh: boxes holds fewer than count * 6 floats.");
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i += 1) order[i] = i;
  const centroid = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    centroid[i * 3] = (boxes[i * 6]! + boxes[i * 6 + 3]!) * 0.5;
    centroid[i * 3 + 1] = (boxes[i * 6 + 1]! + boxes[i * 6 + 4]!) * 0.5;
    centroid[i * 3 + 2] = (boxes[i * 6 + 2]! + boxes[i * 6 + 5]!) * 0.5;
  }
  // A tree over n primitives with leaves >= 1 has at most 2n - 1 nodes.
  let nodes = new Float32Array(Math.max(1, 2 * count - 1) * 8);
  let nodeCount = 0;
  let maxDepth = 1;
  const binCount = new Int32Array(BINS);
  const binBox = new Float64Array(BINS * 6);
  const leftArea = new Float64Array(BINS);
  const leftCount = new Int32Array(BINS);

  const area = (b: Float64Array | number[], o: number): number => {
    const dx = Math.max(0, b[o + 3]! - b[o]!), dy = Math.max(0, b[o + 4]! - b[o + 1]!), dz = Math.max(0, b[o + 5]! - b[o + 2]!);
    return 2 * (dx * dy + dy * dz + dz * dx);
  };
  const writeBounds = (node: number, start: number, n: number): void => {
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = start; i < start + n; i += 1) {
      const o = order[i]! * 6;
      if (boxes[o]! < minX) minX = boxes[o]!;
      if (boxes[o + 1]! < minY) minY = boxes[o + 1]!;
      if (boxes[o + 2]! < minZ) minZ = boxes[o + 2]!;
      if (boxes[o + 3]! > maxX) maxX = boxes[o + 3]!;
      if (boxes[o + 4]! > maxY) maxY = boxes[o + 4]!;
      if (boxes[o + 5]! > maxZ) maxZ = boxes[o + 5]!;
    }
    const b = node * 8;
    nodes[b] = minX; nodes[b + 1] = minY; nodes[b + 2] = minZ;
    nodes[b + 4] = maxX; nodes[b + 5] = maxY; nodes[b + 6] = maxZ;
  };
  const allocate = (): number => {
    if ((nodeCount + 1) * 8 > nodes.length) {
      const grown = new Float32Array(nodes.length * 2);
      grown.set(nodes);
      nodes = grown;
    }
    return nodeCount++;
  };

  if (count === 0) {
    // An empty tree: one leaf with an inverted box that no ray can hit.
    nodes.set([1, 1, 1, 0, -1, -1, -1, 0], 0);
    return { nodes: nodes.subarray(0, 8), nodeCount: 1, order, maxDepth: 1 };
  }

  // Explicit stack: [node, start, count, depth].
  const stack: number[] = [];
  const root = allocate();
  stack.push(root, 0, count, 1);
  while (stack.length > 0) {
    const depth = stack.pop()!;
    const n = stack.pop()!;
    const start = stack.pop()!;
    const node = stack.pop()!;
    if (depth > maxDepth) maxDepth = depth;
    writeBounds(node, start, n);
    const b = node * 8;
    const makeLeaf = (): void => { nodes[b + 3] = start; nodes[b + 7] = n; };
    if (n <= maxLeaf || depth >= MAX_DEPTH) { makeLeaf(); continue; }
    let cMin = [Infinity, Infinity, Infinity], cMax = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < start + n; i += 1) {
      const o = order[i]! * 3;
      for (let a = 0; a < 3; a += 1) {
        const c = centroid[o + a]!;
        if (c < cMin[a]!) cMin[a] = c;
        if (c > cMax[a]!) cMax[a] = c;
      }
    }
    const parentArea = Math.max(1e-12, area([nodes[b]!, nodes[b + 1]!, nodes[b + 2]!, nodes[b + 4]!, nodes[b + 5]!, nodes[b + 6]!], 0));
    let bestCost = n;
    let bestAxis = -1;
    let bestSplit = 0;
    for (let axis = 0; axis < 3; axis += 1) {
      const extent = cMax[axis]! - cMin[axis]!;
      if (extent <= 1e-9) continue;
      binCount.fill(0);
      for (let k = 0; k < BINS; k += 1) {
        binBox[k * 6] = Infinity; binBox[k * 6 + 1] = Infinity; binBox[k * 6 + 2] = Infinity;
        binBox[k * 6 + 3] = -Infinity; binBox[k * 6 + 4] = -Infinity; binBox[k * 6 + 5] = -Infinity;
      }
      const scale = BINS / extent;
      for (let i = start; i < start + n; i += 1) {
        const p = order[i]!;
        const k = Math.min(BINS - 1, Math.max(0, Math.floor((centroid[p * 3 + axis]! - cMin[axis]!) * scale)));
        binCount[k] = binCount[k]! + 1;
        for (let c = 0; c < 3; c += 1) {
          if (boxes[p * 6 + c]! < binBox[k * 6 + c]!) binBox[k * 6 + c] = boxes[p * 6 + c]!;
          if (boxes[p * 6 + 3 + c]! > binBox[k * 6 + 3 + c]!) binBox[k * 6 + 3 + c] = boxes[p * 6 + 3 + c]!;
        }
      }
      const acc = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      let accCount = 0;
      for (let k = 0; k < BINS - 1; k += 1) {
        if (binCount[k]! > 0) {
          accCount += binCount[k]!;
          for (let c = 0; c < 3; c += 1) {
            acc[c] = Math.min(acc[c]!, binBox[k * 6 + c]!);
            acc[3 + c] = Math.max(acc[3 + c]!, binBox[k * 6 + 3 + c]!);
          }
        }
        leftCount[k] = accCount;
        leftArea[k] = accCount > 0 ? area(acc, 0) : 0;
      }
      const racc = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      let rCount = 0;
      for (let k = BINS - 1; k >= 1; k -= 1) {
        if (binCount[k]! > 0) {
          rCount += binCount[k]!;
          for (let c = 0; c < 3; c += 1) {
            racc[c] = Math.min(racc[c]!, binBox[k * 6 + c]!);
            racc[3 + c] = Math.max(racc[3 + c]!, binBox[k * 6 + 3 + c]!);
          }
        }
        const lc = leftCount[k - 1]!;
        if (lc === 0 || rCount === 0) continue;
        const cost = 0.5 + (lc * leftArea[k - 1]! + rCount * area(racc, 0)) / parentArea;
        if (cost < bestCost) {
          bestCost = cost;
          bestAxis = axis;
          bestSplit = cMin[axis]! + (k / BINS) * extent;
        }
      }
    }
    if (bestAxis < 0) {
      // No SAH win: split at the median of the widest centroid axis so a large flat leaf never forms.
      if (n > maxLeaf * 4) {
        let axis = 0;
        for (let a = 1; a < 3; a += 1) if (cMax[a]! - cMin[a]! > cMax[axis]! - cMin[axis]!) axis = a;
        const slice = Array.from(order.subarray(start, start + n)).sort((p, q) => centroid[p * 3 + axis]! - centroid[q * 3 + axis]!);
        order.set(slice, start);
        const half = n >> 1;
        const left = allocate();
        const right = allocate();
        nodes[b + 3] = left; nodes[b + 7] = 0;
        stack.push(right, start + half, n - half, depth + 1, left, start, half, depth + 1);
        continue;
      }
      makeLeaf();
      continue;
    }
    let lo = start;
    let hi = start + n - 1;
    while (lo <= hi) {
      if (centroid[order[lo]! * 3 + bestAxis]! < bestSplit) lo += 1;
      else {
        const t = order[lo]!;
        order[lo] = order[hi]!;
        order[hi] = t;
        hi -= 1;
      }
    }
    const leftN = lo - start;
    if (leftN === 0 || leftN === n) { makeLeaf(); continue; }
    const left = allocate();
    const right = allocate();
    nodes[b + 3] = left;
    nodes[b + 7] = 0;
    stack.push(right, lo, n - leftN, depth + 1, left, start, leftN, depth + 1);
  }
  return { nodes: nodes.subarray(0, nodeCount * 8), nodeCount, order, maxDepth };
}

/**
 * Recomputes every node box of `bvh` from new primitive `boxes` without changing the tree. Children always follow
 * their parent in the node array, so a reverse sweep visits children before parents.
 */
export function refitBvh(bvh: AabbBvh, boxes: Float32Array | readonly number[]): void {
  const nodes = bvh.nodes;
  for (let node = bvh.nodeCount - 1; node >= 0; node -= 1) {
    const b = node * 8;
    const count = nodes[b + 7]!;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    if (count > 0) {
      const first = nodes[b + 3]!;
      for (let i = first; i < first + count; i += 1) {
        const o = bvh.order[i]! * 6;
        minX = Math.min(minX, boxes[o]!); minY = Math.min(minY, boxes[o + 1]!); minZ = Math.min(minZ, boxes[o + 2]!);
        maxX = Math.max(maxX, boxes[o + 3]!); maxY = Math.max(maxY, boxes[o + 4]!); maxZ = Math.max(maxZ, boxes[o + 5]!);
      }
    } else {
      for (const child of [nodes[b + 3]!, nodes[b + 3]! + 1]) {
        const c = child * 8;
        minX = Math.min(minX, nodes[c]!); minY = Math.min(minY, nodes[c + 1]!); minZ = Math.min(minZ, nodes[c + 2]!);
        maxX = Math.max(maxX, nodes[c + 4]!); maxY = Math.max(maxY, nodes[c + 5]!); maxZ = Math.max(maxZ, nodes[c + 6]!);
      }
    }
    nodes[b] = minX; nodes[b + 1] = minY; nodes[b + 2] = minZ;
    nodes[b + 4] = maxX; nodes[b + 5] = maxY; nodes[b + 6] = maxZ;
  }
}
