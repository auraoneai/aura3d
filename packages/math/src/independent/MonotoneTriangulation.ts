/**
 * Sweep-line triangulation for large polygons with many holes: a top-down
 * sweep inserts diagonals that split the domain into y-monotone faces (the
 * classic split/merge vertex construction), then each face is triangulated
 * with the linear stack walk. Work is O(n log n) predicates plus O(n * k)
 * array moves for k simultaneously active edges.
 *
 * Callers pass rings already validated as simple and disjoint, with the outer
 * ring counterclockwise and every hole clockwise, so the interior lies to the
 * left of each directed edge. Vertex positions must be distinct. `orient`
 * returns the exact sign of the turn a -> b -> c and `spend` charges one unit
 * of the caller's operation budget. The sweep order is y descending, then x
 * ascending, which acts as an infinitesimal rotation so horizontal edges need
 * no special case. Degenerate (zero-area) triangles from straight angles at
 * diagonal endpoints are omitted; they cover no area.
 */

export interface SweepVertex {
  readonly ix: bigint;
  readonly iy: bigint;
  readonly index: number;
}

type Orient<V> = (a: V, b: V, c: V) => number;

interface SweepNode<V> {
  readonly v: V;
  readonly id: number;
  prev: SweepNode<V>;
  next: SweepNode<V>;
  kind: "start" | "end" | "split" | "merge" | "regular";
  neighbors: SweepNode<V>[];
}

interface SweepEdge<V> {
  readonly top: SweepNode<V>;
  readonly bottom: SweepNode<V>;
  helper: SweepNode<V>;
}

function above<V extends SweepVertex>(a: SweepNode<V>, b: SweepNode<V>): boolean {
  return a.v.iy > b.v.iy || (a.v.iy === b.v.iy && a.v.ix < b.v.ix);
}

export function triangulateMonotone<V extends SweepVertex>(rings: readonly (readonly V[])[], orient: Orient<V>, spend: () => void): [number, number, number][] {
  const nodes: SweepNode<V>[] = [];
  for (const ring of rings) {
    const first = nodes.length;
    for (const v of ring) nodes.push({ v, id: nodes.length, kind: "regular", neighbors: [] } as unknown as SweepNode<V>);
    for (let i = 0; i < ring.length; i++) {
      const node = nodes[first + i];
      node.prev = nodes[first + (i + ring.length - 1) % ring.length];
      node.next = nodes[first + (i + 1) % ring.length];
    }
  }
  for (const node of nodes) {
    const prevBelow = above(node, node.prev);
    const nextBelow = above(node, node.next);
    const convex = orient(node.prev.v, node.v, node.next.v) > 0;
    node.kind = prevBelow && nextBelow ? (convex ? "start" : "split") : !prevBelow && !nextBelow ? (convex ? "end" : "merge") : "regular";
  }
  const order = nodes.slice().sort((a, b) => {
    spend();
    return above(a, b) ? -1 : 1;
  });

  const status: SweepEdge<V>[] = [];
  const stored = new Map<SweepNode<V>, SweepEdge<V>>();
  const diagonals = new Set<number>();
  const count = nodes.length;
  const leftCount = (node: SweepNode<V>): number => {
    let lo = 0;
    let hi = status.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (orient(status[mid].top.v, status[mid].bottom.v, node.v) > 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const insert = (node: SweepNode<V>): void => {
    const edge = { top: node, bottom: node.next, helper: node };
    status.splice(leftCount(node), 0, edge);
    stored.set(node, edge);
  };
  const remove = (edge: SweepEdge<V>): void => {
    let position = leftCount(edge.bottom);
    while (position < status.length && status[position] !== edge) {
      spend();
      position++;
    }
    if (position === status.length) throw new RangeError("Polygon sweep lost an active edge");
    status.splice(position, 1);
    stored.delete(edge.top);
  };
  const leftOf = (node: SweepNode<V>): SweepEdge<V> => {
    const position = leftCount(node) - 1;
    if (position < 0) throw new RangeError("Polygon sweep found no boundary left of a vertex");
    return status[position];
  };
  const incoming = (node: SweepNode<V>): SweepEdge<V> => {
    const edge = stored.get(node.prev);
    if (!edge) throw new RangeError("Polygon sweep lost an active edge");
    return edge;
  };
  const diagonal = (a: SweepNode<V>, b: SweepNode<V>): void => {
    if (a === b || a.next === b || b.next === a) return;
    const key = a.id < b.id ? a.id * count + b.id : b.id * count + a.id;
    if (diagonals.has(key)) return;
    diagonals.add(key);
    a.neighbors.push(b);
    b.neighbors.push(a);
  };
  const fixMerge = (edge: SweepEdge<V>, node: SweepNode<V>): void => {
    if (edge.helper.kind === "merge") diagonal(node, edge.helper);
  };

  for (const node of order) {
    spend();
    switch (node.kind) {
      case "start":
        insert(node);
        break;
      case "end": {
        const edge = incoming(node);
        fixMerge(edge, node);
        remove(edge);
        break;
      }
      case "split": {
        const left = leftOf(node);
        diagonal(node, left.helper);
        left.helper = node;
        insert(node);
        break;
      }
      case "merge": {
        const edge = incoming(node);
        fixMerge(edge, node);
        remove(edge);
        const left = leftOf(node);
        fixMerge(left, node);
        left.helper = node;
        break;
      }
      default:
        if (above(node.prev, node)) {
          const edge = incoming(node);
          fixMerge(edge, node);
          remove(edge);
          insert(node);
        } else {
          const left = leftOf(node);
          fixMerge(left, node);
          left.helper = node;
        }
    }
  }

  for (const node of nodes) {
    node.neighbors.push(node.prev, node.next);
    if (node.neighbors.length > 2) sortAround(node, spend);
  }
  const used = new Set<number>();
  const triangles: [number, number, number][] = [];
  const walk = (from: SweepNode<V>, to: SweepNode<V>): void => {
    const face: SweepNode<V>[] = [];
    let a = from;
    let b = to;
    while (!used.has(a.id * count + b.id)) {
      spend();
      used.add(a.id * count + b.id);
      face.push(a);
      const around = b.neighbors;
      const at = around.indexOf(a);
      const c = around[(at + around.length - 1) % around.length];
      a = b;
      b = c;
    }
    if (a !== from || b !== to) throw new RangeError("Polygon sweep produced an open face");
    triangulateFace(face, orient, spend, triangles);
  };
  for (const node of nodes) {
    if (!used.has(node.id * count + node.next.id)) walk(node, node.next);
    for (const other of node.neighbors) {
      if (other !== node.prev && other !== node.next && !used.has(node.id * count + other.id)) walk(node, other);
    }
  }
  return triangles;
}

/** Sorts a vertex's neighbours counterclockwise by exact direction, starting at +x. */
function sortAround<V extends SweepVertex>(center: SweepNode<V>, spend: () => void): void {
  const half = (node: SweepNode<V>): number => {
    const dx = node.v.ix - center.v.ix;
    const dy = node.v.iy - center.v.iy;
    return dy > 0n || (dy === 0n && dx > 0n) ? 0 : 1;
  };
  center.neighbors.sort((p, q) => {
    spend();
    const hp = half(p);
    const hq = half(q);
    if (hp !== hq) return hp - hq;
    const cross = (p.v.ix - center.v.ix) * (q.v.iy - center.v.iy) - (p.v.iy - center.v.iy) * (q.v.ix - center.v.ix);
    return cross > 0n ? -1 : cross < 0n ? 1 : 0;
  });
}

/** Stack triangulation of one counterclockwise y-monotone face. */
function triangulateFace<V extends SweepVertex>(face: readonly SweepNode<V>[], orient: Orient<V>, spend: () => void, out: [number, number, number][]): void {
  const emit = (a: SweepNode<V>, b: SweepNode<V>, c: SweepNode<V>): void => {
    const turn = orient(a.v, b.v, c.v);
    if (turn > 0) out.push([a.v.index, b.v.index, c.v.index]);
    else if (turn < 0) out.push([a.v.index, c.v.index, b.v.index]);
  };
  const n = face.length;
  if (n < 3) throw new RangeError("Polygon sweep produced a degenerate face");
  let top = 0;
  let bottom = 0;
  for (let i = 1; i < n; i++) {
    if (above(face[i], face[top])) top = i;
    if (above(face[bottom], face[i])) bottom = i;
  }
  const left = new Set<SweepNode<V>>();
  for (let i = top; i !== bottom; i = (i + 1) % n) left.add(face[i]);
  const sorted = face.slice().sort((a, b) => {
    spend();
    return above(a, b) ? -1 : 1;
  });
  const convex = (s: SweepNode<V>, last: SweepNode<V>, u: SweepNode<V>): boolean => {
    const turn = orient(s.v, last.v, u.v);
    return left.has(u) ? turn > 0 : turn < 0;
  };
  const stack = [sorted[0], sorted[1]];
  for (let j = 2; j < n - 1; j++) {
    const u = sorted[j];
    if (left.has(u) !== left.has(stack[stack.length - 1])) {
      while (stack.length > 1) {
        const a = stack.pop()!;
        emit(u, a, stack[stack.length - 1]);
      }
      stack.pop();
      stack.push(sorted[j - 1], u);
    } else {
      let last = stack.pop()!;
      while (stack.length > 0 && convex(stack[stack.length - 1], last, u)) {
        emit(u, last, stack[stack.length - 1]);
        last = stack.pop()!;
      }
      stack.push(last, u);
    }
  }
  const end = sorted[n - 1];
  while (stack.length > 1) {
    const a = stack.pop()!;
    emit(end, a, stack[stack.length - 1]);
  }
}
