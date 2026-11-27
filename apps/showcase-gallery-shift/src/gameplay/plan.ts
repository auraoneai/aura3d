/**
 * Gallery Shift heist planner (autopilot support, game code).
 *
 * Space-time A* over the navigator's occupancy grid. A node is (cell, time); the thief may wait in place (crouched)
 * or sneak to any of the 24 cells within two grid steps along a clear straight line, taking exactly distance /
 * sneak speed. A node is only admitted when the caller's `safe` predicate holds for that cell at that time, so the
 * plan is a schedule: crouch in cover while a light passes, move on the guard's back-turn. Deterministic: no
 * randomness, stable tie-breaking by insertion order.
 */
import type { NavGrid } from "./navigate";
import type { Vec2 } from "./floor";

export type PlanPosture = "sneak" | "crouch" | "stand";

export interface PlanNode {
  readonly x: number;
  readonly z: number;
  /** Seconds from the plan start at which the thief stands on this node. */
  readonly t: number;
  readonly wait: boolean;
  /** Detection meter and seconds-since-seen the schedule predicts on arrival (vision.ts meter rules). */
  readonly meter: number;
  readonly sinceSeen: number;
}

export interface PlanQuery {
  readonly grid: NavGrid;
  readonly walkableLine: (a: Vec2, b: Vec2) => boolean;
  readonly start: Vec2;
  readonly speed: number;
  /** Plan ends here when `goalReady` also holds. */
  readonly isGoal: (x: number, z: number) => boolean;
  /** Extra check at a goal node (for example a quiet, unseen lift window). */
  readonly goalReady?: (x: number, z: number, t: number) => boolean;
  /** Lower bound of seconds to the goal (admissible). */
  readonly heuristic: (x: number, z: number) => number;
  /**
   * Exposure at a cell and time: null when forbidden (contact or planning margin), otherwise the detection fill per
   * second the real vision rules would apply there (0 = hidden).
   */
  readonly exposure: (x: number, z: number, t: number, posture: PlanPosture) => number | null;
  /** Detection meter at plan start, and the cap the schedule must stay under (below the suspicious threshold). */
  readonly meter: number;
  readonly sinceSeen: number;
  readonly meterCap: number;
  /** Meter drain rules (vision.ts), so the plan's meter matches advanceDetection. */
  readonly sustainSeconds: number;
  readonly drainPerSecond: number;
  readonly horizon: number;
  readonly maxExpansions: number;
  /**
   * "goal" (default): A* on time-to-goal. "survive": the goal is not terminal; the search returns the first
   * schedule that stays safe for `horizon` seconds, which A* ordering makes the one ending closest to the goal.
   */
  readonly mode?: "goal" | "survive";
  /** The thief holds crouched in place until this plan time (s) while the search itself is still running. */
  readonly holdUntil?: number;
}

export interface PlanResult {
  readonly nodes: PlanNode[];
  readonly reachedGoal: boolean;
  readonly expansions: number;
}

const WAIT_SECONDS = 0.25;
/** Weighted A*: trades a little schedule length for far fewer expansions (plans stay safe; only timing varies). */
const HEURISTIC_WEIGHT = 1.6;
const TIME_BUCKET = 0.25;

const OFFSETS: readonly (readonly [number, number])[] = (() => {
  const out: [number, number][] = [];
  for (let dz = -2; dz <= 2; dz += 1) for (let dx = -2; dx <= 2; dx += 1) if (dx !== 0 || dz !== 0) out.push([dx, dz]);
  return out;
})();

interface OpenEntry {
  readonly id: number;
  readonly f: number;
  readonly order: number;
}

/** Minimal binary heap keyed by (f, order). */
class Heap {
  private readonly items: OpenEntry[] = [];
  get size(): number {
    return this.items.length;
  }
  push(entry: OpenEntry): void {
    const items = this.items;
    items.push(entry);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!less(items[i]!, items[parent]!)) break;
      [items[i], items[parent]] = [items[parent]!, items[i]!];
      i = parent;
    }
  }
  pop(): OpenEntry | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0 && last) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && less(items[l]!, items[m]!)) m = l;
        if (r < items.length && less(items[r]!, items[m]!)) m = r;
        if (m === i) break;
        [items[i], items[m]] = [items[m]!, items[i]!];
        i = m;
      }
    }
    return top;
  }
}

function less(a: OpenEntry, b: OpenEntry): boolean {
  return a.f < b.f || (a.f === b.f && a.order < b.order);
}

/** Plan a safe schedule from `start` toward the goal; when the goal is out of reach, the longest-surviving progress. */
export function planHeist(query: PlanQuery): PlanResult {
  const search = searchHeist(query, Number.POSITIVE_INFINITY);
  for (;;) {
    const next = search.next();
    if (next.done) return next.value;
  }
}

/**
 * The same search, resumable: each `next()` runs at most `slice` expansions, so a long leg can be planned a few
 * hundred expansions per frame in the background. Deterministic for a fixed slice size.
 */
export function* searchHeist(query: PlanQuery, slice: number): Generator<void, PlanResult, void> {
  const { grid, speed, horizon } = query;
  const survive = query.mode === "survive";
  /** Both modes are A* on schedule cost plus weighted time-to-goal; survive mode ends at the first node past the horizon. */
  const priority = (t: number, h: number): number => t + HEURISTIC_WEIGHT * h;
  const cellCenter = (cx: number, cz: number): Vec2 => ({ x: grid.minX + (cx + 0.5) * grid.cell, z: grid.minZ + (cz + 0.5) * grid.cell });
  const cellOf = (x: number, z: number): [number, number] => [
    Math.max(0, Math.min(grid.cols - 1, Math.floor((x - grid.minX) / grid.cell))),
    Math.max(0, Math.min(grid.rows - 1, Math.floor((z - grid.minZ) / grid.cell)))
  ];
  const buckets = Math.ceil(horizon / TIME_BUCKET) + 2;
  const lineCache = new Map<number, boolean>();

  // Node storage (struct of arrays).
  const nx: number[] = [];
  const nz: number[] = [];
  const nt: number[] = [];
  const ncell: number[] = [];
  const nwait: boolean[] = [];
  const nparent: number[] = [];
  const nmeter: number[] = [];
  const nsince: number[] = [];
  const ncost: number[] = [];
  const add = (x: number, z: number, t: number, cell: number, wait: boolean, parent: number, meter: number, since: number, cost: number): number => {
    nx.push(x);
    nz.push(z);
    nt.push(t);
    ncell.push(cell);
    nwait.push(wait);
    nparent.push(parent);
    nmeter.push(meter);
    nsince.push(since);
    ncost.push(cost);
    return nx.length - 1;
  };
  /** Meter after `dt` seconds at fill rate `fill` (advanceDetection, integrated over the edge). */
  const advance = (meter: number, since: number, fill: number, dt: number): [number, number] => {
    if (fill > 0) return [meter + fill * dt, 0];
    const drainFor = Math.max(0, since + dt - Math.max(since, query.sustainSeconds));
    return [Math.max(0, meter - query.drainPerSecond * drainFor), since + dt];
  };
  /** Exposed seconds weigh into the cost so hidden schedules win whenever they exist. */
  const EXPOSURE_COST = 25;

  const heap = new Heap();
  let order = 0;
  const [scx, scz] = cellOf(query.start.x, query.start.z);
  const root = add(query.start.x, query.start.z, 0, scz * grid.cols + scx, true, -1, query.meter, query.sinceSeen, 0);
  heap.push({ id: root, f: priority(0, query.heuristic(query.start.x, query.start.z)), order: order++ });

  let best = root;
  let bestKey = [-1, Number.POSITIVE_INFINITY];
  let goal = -1;
  let expansions = 0;
  const meterBuckets = 3;
  const meterBucket = (m: number): number => Math.min(meterBuckets - 1, Math.floor((m / Math.max(1e-6, query.meterCap)) * meterBuckets));
  const closed = new Uint8Array(grid.cols * grid.rows * buckets * meterBuckets);
  const stateKey = (cell: number, t: number, meter: number): number => (cell * buckets + Math.round(t / TIME_BUCKET)) * meterBuckets + meterBucket(meter);

  const tryChild = (id: number, x: number, z: number, cell: number, t1: number, wait: boolean, mid: { x: number; z: number } | null): void => {
    const posture: PlanPosture = wait ? "crouch" : "sneak";
    const fill = query.exposure(x, z, t1, posture);
    if (fill === null) return;
    let fillMid = 0;
    if (mid) {
      const m = query.exposure(mid.x, mid.z, (nt[id]! + t1) / 2, "sneak");
      if (m === null) return;
      fillMid = m;
    }
    const dt = t1 - nt[id]!;
    const rate = Math.max(fill, fillMid);
    const [meter, since] = advance(nmeter[id]!, nsince[id]!, rate, dt);
    if (meter >= query.meterCap) return;
    if (closed[stateKey(cell, t1, meter)]) return;
    const cost = ncost[id]! + dt + (rate > 0 ? EXPOSURE_COST * dt : 0);
    const child = add(x, z, t1, cell, wait, id, meter, since, cost);
    const h = query.heuristic(x, z);
    heap.push({ id: child, f: cost + HEURISTIC_WEIGHT * h, order: order++ });
  };

  // The start cell may itself be blocked by inflation (thief hugging a solid): moves out of it use the real start.
  while (heap.size > 0 && expansions < query.maxExpansions) {
    if (expansions > 0 && expansions % slice === 0) yield;
    const entry = heap.pop()!;
    const id = entry.id;
    const t = nt[id]!;
    const cell = ncell[id]!;
    if (id !== root) {
      const key = stateKey(cell, t, nmeter[id]!);
      if (closed[key]) continue;
      closed[key] = 1;
    }
    expansions += 1;
    const x = nx[id]!;
    const z = nz[id]!;
    if (!survive && id !== root && query.isGoal(x, z) && (!query.goalReady || query.goalReady(x, z, t))) {
      goal = id;
      break;
    }
    const h = query.heuristic(x, z);
    if (survive && t >= horizon) {
      goal = id;
      break;
    }
    const survived = Math.min(t, horizon);
    if (survived > bestKey[0]! + 1e-9 || (Math.abs(survived - bestKey[0]!) <= 1e-9 && h < bestKey[1]!)) {
      best = id;
      bestKey = [survived, h];
    }
    if (t >= horizon) continue;

    const cx = cell % grid.cols;
    const cz = Math.floor(cell / grid.cols);
    tryChild(id, x, z, cell, t + WAIT_SECONDS, true, null);
    if (t < (query.holdUntil ?? 0) - 1e-9) continue;
    for (const [dx, dz] of OFFSETS) {
      const mx = cx + dx;
      const mz = cz + dz;
      if (mx < 0 || mz < 0 || mx >= grid.cols || mz >= grid.rows) continue;
      const mcell = mz * grid.cols + mx;
      if (grid.blocked[mcell]) continue;
      const to = cellCenter(mx, mz);
      const from = { x, z };
      let clear: boolean;
      if (id === root) clear = query.walkableLine(from, to);
      else {
        const lineKey = cell * 25 + (dz + 2) * 5 + (dx + 2);
        const cached = lineCache.get(lineKey);
        clear = cached ?? query.walkableLine(from, to);
        if (cached === undefined) lineCache.set(lineKey, clear);
      }
      if (!clear) continue;
      const distance = Math.hypot(to.x - x, to.z - z);
      const t1 = t + distance / speed;
      tryChild(id, to.x, to.z, mcell, t1, false, distance > grid.cell * 1.5 ? { x: (x + to.x) / 2, z: (z + to.z) / 2 } : null);
    }
  }

  const end = goal >= 0 ? goal : best;
  const nodes: PlanNode[] = [];
  for (let id = end; id !== -1 && id !== root; id = nparent[id]!) nodes.push({ x: nx[id]!, z: nz[id]!, t: nt[id]!, wait: nwait[id]!, meter: nmeter[id]!, sinceSeen: nsince[id]! });
  nodes.reverse();
  return { nodes, reachedGoal: goal >= 0, expansions };
}

/**
 * Seconds-to-goal field on the grid (Dijkstra, the planner's move set without waits), seeded at every free cell
 * that satisfies `isGoal`. An admissible, wall-aware heuristic for planHeist.
 */
export function goalField(grid: NavGrid, isGoal: (x: number, z: number) => boolean, speed: number): Float64Array {
  const n = grid.cols * grid.rows;
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const heap = new Heap();
  let order = 0;
  for (let cell = 0; cell < n; cell += 1) {
    if (grid.blocked[cell]) continue;
    const x = grid.minX + ((cell % grid.cols) + 0.5) * grid.cell;
    const z = grid.minZ + (Math.floor(cell / grid.cols) + 0.5) * grid.cell;
    if (isGoal(x, z)) {
      dist[cell] = 0;
      heap.push({ id: cell, f: 0, order: order++ });
    }
  }
  const done = new Uint8Array(n);
  while (heap.size > 0) {
    const { id, f } = heap.pop()!;
    if (done[id]) continue;
    done[id] = 1;
    const cx = id % grid.cols;
    const cz = Math.floor(id / grid.cols);
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dz === 0) continue;
        const mx = cx + dx;
        const mz = cz + dz;
        if (mx < 0 || mz < 0 || mx >= grid.cols || mz >= grid.rows) continue;
        const m = mz * grid.cols + mx;
        if (grid.blocked[m]) continue;
        const d = f + (Math.hypot(dx, dz) * grid.cell) / speed;
        if (d < dist[m]!) {
          dist[m] = d;
          heap.push({ id: m, f: d, order: order++ });
        }
      }
    }
  }
  return dist;
}
