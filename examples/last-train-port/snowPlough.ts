/**
 * Snow at the Drowned Observatory: the tram ploughs its track. A height field along the last and first 72 m of track holds
 * fresh snow over the rails; as the nose passes, a V-shaped bow wave rises at the front, the track is cleared to the
 * sleepers and the snow ends up in banks on both sides. Slabs slide off the platform canopy, and roofs and pines near the
 * line shed powder when the tram goes by.
 *
 * This is a displaced height field plus ballistic lumps and puffs (../shared/ground-fx.ts), not a snow solver: the tram
 * covers 144 m here, far more than a fixed `physics.mpm` box can follow. Render only: it reads the tram's place on the
 * route and never writes the sim. Everything is a function of the tram's path and seeded noise.
 *
 * Nodes exist only within `MOUNT_RANGE` of the town, and the snow has fallen again when the tram comes round next time.
 */
import { geometry, instances, material, type AuraApp, type AuraCustomGeometrySpec } from "@aura3d/engine";
import { bevelAuraMesh } from "@aura3d/engine/geometry-tools";
import { createFbm2D, seededRandom } from "@aura3d/engine/procedural";
import { GrainPool, PuffPool, lumpGeometry, puffGeometry, puffSpec, type GroundFxTier } from "../shared/ground-fx";
import { sampleRoute, type SimData } from "./sim";

export interface PloughBudget {
  /** Metres between rows of the snow field along the track. */
  readonly rowStep: number;
  /** Column offsets from the track centre on one side (m). */
  readonly columns: readonly number[];
  readonly lumps: number;
  readonly puffs: number;
}

const COARSE = [0, 0.7, 1.3, 1.55, 1.8, 2.05, 2.3, 2.7, 3.2, 3.9, 5.5, 9, 14] as const;
export const PLOUGH_BUDGETS: Readonly<Record<Exclude<GroundFxTier, "off">, PloughBudget>> = {
  // 481 x 41 vertices, 38,400 triangles
  full: { rowStep: 0.3, columns: [0, 0.5, 0.85, 1.2, 1.4, 1.55, 1.7, 1.85, 2, 2.15, 2.3, 2.5, 2.75, 3, 3.3, 3.7, 4.3, 5.5, 7.5, 10, 14], lumps: 340, puffs: 120 },
  // 289 x 25 vertices, 13,824 triangles
  mobile: { rowStep: 0.5, columns: COARSE, lumps: 150, puffs: 56 },
  minimal: { rowStep: 0.5, columns: COARSE, lumps: 0, puffs: 0 }
};

/** The snow field reaches this far either side of the stop (m of track). */
export const FIELD_HALF = 72;
const MOUNT_RANGE = 300;
/** Nose of the car ahead of its centre (m). */
const NOSE = 5.1;
/** Rows this far ahead of and behind the nose still change. */
const AHEAD = 2.2, BEHIND = 6;
/** Ground level under the snow and top of the platform, from the track height. */
const PLAZA = -0.26;
const PLATFORM = { half: 15.2, inner: 2.35 } as const;
const CANOPY = { edge: 2.9, half: 12, centre: 5.6, top: 5.05, slabs: 12 } as const;
const GRAVITY = 9.8;

const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Snow-laden roof edges and trees that drop their load as the tram passes, in world space. */
export interface SnowLoad { readonly along: number; readonly lateral: number; readonly x: number; readonly y: number; readonly z: number; readonly width: number }

/** The ploughed strip: fresh and cleared heights, and the live mesh between them. No engine calls. */
export class SnowField {
  readonly rows: number;
  readonly cols: number;
  readonly lateral: Float32Array;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  /** Rows [from, to) rewritten by the last `plough` call; empty when nothing changed. */
  dirtyFrom = 0;
  dirtyTo = 0;
  private readonly fresh: Float32Array;
  private readonly cleared: Float32Array;
  private readonly height: Float32Array;
  /** Per row: centre x, track y, centre z, side x, side z. */
  private readonly frame: Float32Array;
  private prepared = 0;
  private reach = -Infinity;
  private swell = 0;
  private readonly broad = createFbm2D(61, { octaves: 3, frequency: 0.22 });
  private readonly clump = createFbm2D(83, { octaves: 3, frequency: 1.5 });

  constructor(private readonly data: SimData, private readonly town: number, private readonly budget: PloughBudget) {
    this.rows = Math.round((2 * FIELD_HALF) / budget.rowStep) + 1;
    this.lateral = Float32Array.from([...budget.columns.slice(1).reverse().map((v) => -v), ...budget.columns]);
    this.cols = this.lateral.length;
    const n = this.rows * this.cols;
    this.positions = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
    this.colors = new Float32Array(n * 4).fill(1);
    this.fresh = new Float32Array(n);
    this.cleared = new Float32Array(n);
    this.height = new Float32Array(n);
    this.frame = new Float32Array(this.rows * 5);
  }

  get ready(): boolean { return this.prepared >= this.rows; }
  /** Track distance of the furthest point the nose has cleared, from the stop. */
  get cut(): number { return this.reach; }

  /** Track distance of row `r` from the stop. */
  along(r: number): number { return -FIELD_HALF + r * this.budget.rowStep; }

  /** Centre line and side vector (toward the platform) at `u` metres from the stop. */
  centre(u: number, out: Float32Array | number[], at = 0): void {
    const point = (d: number) => {
      const before = (this.town + this.data.route.legs.length - 1) % this.data.route.legs.length;
      return d < 0 ? sampleRoute(this.data.route, before, this.data.route.legs[before]!.length + d) : sampleRoute(this.data.route, this.town, d);
    };
    const p = point(u), a = point(u - 1), b = point(u + 1), l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    out[at] = p.x; out[at + 1] = p.y; out[at + 2] = p.z;
    out[at + 3] = (b.z - a.z) / l; out[at + 4] = -(b.x - a.x) / l;
  }

  /** Works out the snow for up to `rows` more rows, so mounting never costs a frame. Returns true once all are done. */
  prepare(rows: number): boolean {
    const end = Math.min(this.rows, this.prepared + rows);
    for (let r = this.prepared; r < end; r++) {
      const u = this.along(r);
      this.centre(u, this.frame, r * 5);
      const amount = 1 - smooth(FIELD_HALF - 14, FIELD_HALF - 1, Math.abs(u));
      for (let c = 0; c < this.cols; c++) {
        const l = this.lateral[c]!, al = Math.abs(l), k = r * this.cols + c, broad = this.broad(u, l), clump = this.clump(u, l);
        const onTrack = 0.36 + 0.09 * broad + 0.025 * clump;
        const plaza = PLAZA + 0.17 + 0.09 * broad + 0.02 * clump - 0.42 * smooth(9, 14, al);
        const fresh = mix(-0.34, mix(onTrack, plaza, smooth(2.3, 4.4, al)), amount);
        const platform = l > 0 && Math.abs(u) < PLATFORM.half;
        const peak = platform ? 1.98 : 2.2 + 0.18 * broad;
        const top = platform ? 0.5 + 0.08 * clump : 0.78 + 0.2 * broad + 0.13 * clump;
        const floor = 0.15 + 0.035 * clump;
        const bank = al < peak ? mix(floor, top, smooth(1.5, peak, al)) : mix(top, fresh, smooth(peak, peak + 1.7, al));
        this.fresh[k] = this.height[k] = fresh;
        this.cleared[k] = mix(-0.34, Math.max(al < peak ? -1 : fresh, bank), amount);
      }
    }
    this.prepared = end;
    if (end < this.rows) return false;
    this.writeRows(0, this.rows);
    return true;
  }

  /** Fresh snow over the whole strip. */
  refill(): void {
    this.reach = -Infinity;
    this.swell = 0;
    if (!this.ready) return;
    this.height.set(this.fresh);
    this.writeRows(0, this.rows);
  }

  /** Clears the track up to `nose` and shapes the bow wave (0..1). Returns whether any row changed. */
  plough(nose: number, bow: number): boolean {
    this.dirtyFrom = this.dirtyTo = 0;
    const from = this.reach, reach = Math.max(from, nose);
    if (!this.ready || (reach - from < 1e-3 && Math.abs(bow - this.swell) < 4e-3)) return false;
    this.reach = reach;
    this.swell = bow;
    const step = this.budget.rowStep;
    const first = Math.max(0, Math.floor((Math.max(-FIELD_HALF, from) - BEHIND + FIELD_HALF) / step));
    const last = Math.min(this.rows, Math.ceil((reach + AHEAD + FIELD_HALF) / step) + 1);
    if (first >= last) return false;
    const width = Math.max(0.5, step * 1.5);
    for (let r = first; r < last; r++) {
      const u = this.along(r), fade = 1 - smooth(FIELD_HALF - 14, FIELD_HALF - 1, Math.abs(u)), platform = Math.abs(u) < PLATFORM.half;
      for (let c = 0; c < this.cols; c++) {
        const l = this.lateral[c]!, al = Math.abs(l), k = r * this.cols + c;
        // The blade is a V: snow further out meets it later.
        const behind = reach - u - al * 0.85;
        const passed = smooth(-0.35, 0.9, behind);
        const outer = l > 0 && platform ? 1 - smooth(1.9, PLATFORM.inner, al) : 1 - smooth(2.5, 3.7, al);
        const wave = bow * fade * outer * (0.4 + 0.6 * smooth(0.2, 1.5, al)) * Math.exp(-(((behind - 0.15) / width) ** 2));
        this.height[k] = mix(this.fresh[k]!, this.cleared[k]!, passed) + wave;
      }
    }
    this.dirtyFrom = Math.max(0, first - 1);
    this.dirtyTo = Math.min(this.rows, last + 1);
    this.writeRows(this.dirtyFrom, this.dirtyTo);
    return true;
  }

  /** Height (from the track) of the snow at a place on the strip. */
  heightAt(u: number, l: number): number {
    const r = Math.max(0, Math.min(this.rows - 1, Math.round((u + FIELD_HALF) / this.budget.rowStep)));
    let c = 0;
    while (c < this.cols - 1 && this.lateral[c + 1]! <= l) c++;
    if (c < this.cols - 1 && l - this.lateral[c]! > this.lateral[c + 1]! - l) c++;
    return this.height[r * this.cols + c]!;
  }

  geometry(): AuraCustomGeometrySpec {
    const { rows, cols } = this, uvs = new Float32Array(rows * cols * 2), indices = new Uint32Array((rows - 1) * (cols - 1) * 6);
    let at = 0;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const v = r * cols + c;
      uvs[v * 2] = this.lateral[c]! * 0.5;
      uvs[v * 2 + 1] = this.along(r) * 0.5;
      if (r + 1 < rows && c + 1 < cols) { indices.set([v, v + cols, v + 1, v + 1, v + cols, v + cols + 1], at); at += 6; }
    }
    return geometry.dynamic({ positions: this.positions, normals: this.normals, uvs, colors: this.colors, indices });
  }

  private writeRows(from: number, to: number): void {
    const { cols, height, frame, lateral } = this;
    for (let r = from; r < to; r++) {
      const f = r * 5, sx = frame[f + 3]!, sz = frame[f + 4]!, up = Math.min(this.rows - 1, r + 1), down = Math.max(0, r - 1);
      const run = (up - down) * this.budget.rowStep, climb = frame[up * 5 + 1]! - frame[down * 5 + 1]!;
      for (let c = 0; c < cols; c++) {
        const k = r * cols + c, l = lateral[c]!, h = height[k]!, o = k * 3;
        this.positions[o] = frame[f]! + sx * l;
        this.positions[o + 1] = frame[f + 1]! + h;
        this.positions[o + 2] = frame[f + 2]! + sz * l;
        const left = Math.max(0, c - 1), right = Math.min(cols - 1, c + 1);
        const across = (height[r * cols + right]! - height[r * cols + left]!) / (lateral[right]! - lateral[left]!);
        const ahead = (height[up * cols + c]! - height[down * cols + c]! + climb) / run;
        // forward is (-sz, sx) when side is (sx, sz)
        const nx = -across * sx + ahead * sz, nz = -across * sz - ahead * sx, n = 1 / Math.hypot(nx, 1, nz);
        this.normals[o] = nx * n; this.normals[o + 1] = n; this.normals[o + 2] = nz * n;
        // Hollows and the scraped track are bluer and darker, crests bright; ballast shows through on the track.
        const lit = smooth(0.1, 0.62, h), scraped = this.reach > this.along(r) && Math.abs(l) < 1.5 ? 0.16 : 0;
        this.colors[k * 4] = mix(0.55, 0.86, lit) - scraped;
        this.colors[k * 4 + 1] = mix(0.62, 0.9, lit) - scraped * 1.05;
        this.colors[k * 4 + 2] = mix(0.74, 0.95, lit) - scraped * 1.15;
      }
    }
  }
}

/** What the puffs look like in each band's light (linear RGB; the puffs are unlit). */
const PUFF_TINT: Readonly<Record<string, readonly [number, number, number]>> = {
  A: [0.9, 0.88, 0.86], B: [0.82, 0.73, 0.68], C: [0.52, 0.51, 0.6], D: [0.3, 0.34, 0.5], E: [0.17, 0.2, 0.34]
};
export const PLOUGH_NODE_IDS = ["snow-plough-field", "snow-plough-lumps", "snow-plough-puffs", "snow-plough-slabs", "snow-plough-canopy"] as const;

/** A canopy slab: a rounded block about 0.6 x 0.34 x 1.9 m. */
function slabGeometry(): AuraCustomGeometrySpec {
  const [x, y, z] = [0.3, 0.17, 0.95], positions: number[] = [], uvs: number[] = [];
  for (const sz of [z, -z]) for (const [px, py] of [[-x, -y], [x, -y], [x, y], [-x, y]] as const) { positions.push(px, py, sz); uvs.push(px + sz, py); }
  const box = geometry.define({
    positions: Float32Array.from(positions), uvs: Float32Array.from(uvs),
    indices: Uint32Array.from([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0])
  });
  return bevelAuraMesh(box, { width: 0.1, segments: 3 }).geometry;
}

/** The snow lying on the platform canopy, in the station frame (x toward the platform, z along the track). */
function canopySnow(): AuraCustomGeometrySpec {
  const nx = 13, nz = 49, lumps = createFbm2D(29, { octaves: 3, frequency: 0.8 });
  const w = 5.3, d = 24.2, positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  const y = (x: number, z: number): number => 0.3 * Math.min(1, (1 - Math.abs(x) / (w / 2)) * 9, (1 - Math.abs(z) / (d / 2)) * 24) ** 0.5 * (0.85 + 0.2 * lumps(x, z)) - 0.01;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = (i / (nx - 1) - 0.5) * w, z = (j / (nz - 1) - 0.5) * d, e = 0.08, inX = Math.min(w / 2 - e, Math.max(e - w / 2, x)), inZ = Math.min(d / 2 - e, Math.max(e - d / 2, z));
    const gx = (y(inX + e, inZ) - y(inX - e, inZ)) / (2 * e), gz = (y(inX, inZ + e) - y(inX, inZ - e)) / (2 * e), n = 1 / Math.hypot(gx, 1, gz);
    positions.push(x, y(x, z), z); normals.push(-gx * n, n, -gz * n); uvs.push(x * 0.5, z * 0.5);
    if (i + 1 < nx && j + 1 < nz) { const v = j * nx + i; indices.push(v, v + nx, v + 1, v + 1, v + nx, v + nx + 1); }
  }
  return geometry.define({ positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices) });
}

type Nodes = Pick<AuraApp["nodes"], "has"> & { add?: NonNullable<AuraApp["nodes"]["add"]>; remove?: AuraApp["nodes"]["remove"] };
type Handle = ReturnType<NonNullable<AuraApp["nodes"]["add"]>>;

export interface PloughFrame { readonly leg: number; readonly distance: number; readonly speed: number; readonly dt: number; readonly reducedMotion: boolean }

export class SnowPlough {
  readonly field: SnowField;
  readonly lumps: GrainPool;
  readonly puffs: PuffPool;
  /** Canopy slabs and loads that have dropped since the snow last fell. */
  dropped = 0;
  private readonly budget: PloughBudget;
  private readonly random = seededRandom(733);
  private readonly slabs = new Float32Array(CANOPY.slabs * 16);
  /** Seconds since each slab let go: -1 still on the canopy, Infinity gone. */
  private readonly slabAge = new Float32Array(CANOPY.slabs).fill(-1);
  private readonly shed: Uint8Array;
  private readonly station = [0, 0, 0, 0, 0];
  private readonly row = [0, 0, 0, 0, 0];
  private handles: Partial<Record<(typeof PLOUGH_NODE_IDS)[number], Handle>> | null = null;
  private mounted = false;
  private skip = false;
  private due = 0;
  private bow = 0;
  private lastNose = -Infinity;

  constructor(private readonly nodes: Nodes, private readonly data: SimData, private readonly town: number, tier: Exclude<GroundFxTier, "off">, private readonly loads: readonly SnowLoad[]) {
    this.budget = PLOUGH_BUDGETS[tier];
    this.field = new SnowField(data, town, this.budget);
    this.lumps = new GrainPool(this.budget.lumps, GRAVITY, 0.3);
    this.puffs = new PuffPool(this.budget.puffs);
    this.shed = new Uint8Array(loads.length);
    this.field.centre(0, this.station);
  }

  get active(): boolean { return this.handles !== null; }

  /** The scene was replaced: the old handles are retired, so the next update adds the nodes to the new one. */
  rebind(): void { this.handles = null; this.skip = true; }

  /** Takes the nodes out and lets the snow fall again. */
  dispose(): void {
    if (this.handles) for (const id of PLOUGH_NODE_IDS) if (this.nodes.has(id)) this.nodes.remove?.(id);
    this.handles = null;
    if (!this.mounted) return;
    this.mounted = false;
    this.field.refill();
    this.lumps.clear();
    this.puffs.clear();
    this.slabAge.fill(-1);
    this.shed.fill(0);
    this.dropped = 0;
    this.due = this.bow = 0;
    this.lastNose = -Infinity;
  }

  update(frame: PloughFrame, band: string): void {
    if (!this.nodes.add) return;
    if (this.skip) { this.skip = false; return; }
    const legs = this.data.route.legs, before = (this.town + legs.length - 1) % legs.length;
    const u = frame.leg === this.town ? frame.distance : frame.leg === before ? frame.distance - legs[before]!.length : Infinity;
    if (Math.abs(u) > MOUNT_RANGE) { this.dispose(); return; }
    // Spread over frames on the way in; at once when the tram is already here.
    if (!this.field.ready && !this.field.prepare(Math.abs(u) > FIELD_HALF + 20 ? 12 : this.field.rows)) return;
    if (!this.handles) this.mount(band);
    const h = this.handles!, dt = Math.max(0, Math.min(0.05, frame.dt)), nose = u + NOSE;
    const speed = Math.abs(frame.speed);
    const inside = Math.abs(nose) < FIELD_HALF - 6;
    this.bow += ((inside ? Math.min(1, speed / 7.5) * (frame.reducedMotion ? 0.45 : 0.8) : 0) - this.bow) * Math.min(1, dt * 6);
    if (this.bow < 0.002) this.bow = 0;
    if (nose > -FIELD_HALF - AHEAD && this.field.plough(Math.min(nose, FIELD_HALF + BEHIND), this.bow)) {
      const { dirtyFrom, dirtyTo, cols, positions, normals, colors } = this.field, offset = dirtyFrom * cols, end = dirtyTo * cols, mesh = h["snow-plough-field"];
      mesh?.updateAttribute?.("position", { array: positions.subarray(offset * 3, end * 3), offset, skipBoundsRefresh: true });
      mesh?.updateAttribute?.("normal", { array: normals.subarray(offset * 3, end * 3), offset, skipBoundsRefresh: true });
      mesh?.updateAttribute?.("color", { array: colors.subarray(offset * 4, end * 4), offset, skipBoundsRefresh: true });
    }
    const share = frame.reducedMotion ? 0.4 : 1;
    if (dt > 0 && inside && speed > 0.8) this.throwSnow(nose, speed, dt, share);
    this.dropLoads(nose, share);
    this.lastNose = nose;
    this.moveSlabs(dt, h["snow-plough-slabs"], share);
    if (dt === 0) return;
    if (this.lumps.step(dt, this.floor)) h["snow-plough-lumps"]?.setInstanceMatrices(this.lumps.matrices, this.lumps.capacity);
    if (this.puffs.step(dt)) {
      const puffs = h["snow-plough-puffs"];
      puffs?.updateAttribute?.("position", { array: this.puffs.positions, skipBoundsRefresh: true });
      puffs?.updateAttribute?.("normal", { array: this.puffs.normals, skipBoundsRefresh: true });
    }
  }

  /** World height of whatever snow lies at a point: the strip near the track, the plaza further out. */
  private readonly floor = (x: number, z: number): number => {
    const [cx, cy, cz, sx, sz] = this.station as [number, number, number, number, number];
    const l = (x - cx) * sx + (z - cz) * sz, u = -(x - cx) * sz + (z - cz) * sx;
    if (Math.abs(u) > FIELD_HALF || Math.abs(l) > 14) return cy + PLAZA;
    if (l > PLATFORM.inner && l < 6.9 && Math.abs(u) < PLATFORM.half) return cy + 0.75;
    return cy + this.field.heightAt(u, l);
  };

  private throwSnow(nose: number, speed: number, dt: number, share: number): void {
    const pace = Math.min(1.3, speed / 7.5), { random } = this;
    this.field.centre(nose - 0.6, this.row);
    const [cx, cy, cz, sx, sz] = this.row as [number, number, number, number, number];
    this.due += dt * 95 * pace * share * Math.min(1, this.budget.lumps / 240);
    while (this.due >= 1) {
      this.due -= 1;
      const side = random() < 0.5 ? -1 : 1, platform = side > 0 && Math.abs(nose) < PLATFORM.half;
      const l = side * (1.15 + 0.75 * random()), out = side * (platform ? 0.4 + 0.5 * random() : 1.6 + 3 * random()) * pace, along = speed * (0.35 + 0.35 * random()), back = random() * 1.6;
      const x = cx + sx * l + sz * back, z = cz + sz * l - sx * back, y = cy + 0.55 + 0.4 * random();
      this.lumps.emit(x, y, z, sx * out - sz * along, (2.1 + 2.7 * random()) * pace, sz * out + sx * along, 0.07 + 0.2 * random() ** 2, 0.7 + 1.2 * random());
      if (random() < 0.42) this.puffs.emit(x, y + 0.15, z, sx * out * 1.5 - sz * along * 0.8, (1.7 + 1.9 * random()) * pace, sz * out * 1.5 + sx * along * 0.8, 0.5, 1.7 + 1.3 * random(), 0.8 + 0.7 * random(), 0.6);
    }
  }

  /** Roofs, trees and canopy slabs let go once the nose comes level (earlier for loads further from the line). */
  private dropLoads(nose: number, share: number): void {
    const { random } = this;
    for (let i = 0; i < CANOPY.slabs; i++) {
      const at = -CANOPY.half + (i + 0.5) * ((2 * CANOPY.half) / CANOPY.slabs) - 1.5 + ((i * 7) % 5) * 0.5;
      if (this.slabAge[i] === -1 && nose >= at && nose < at + 40) { this.slabAge[i] = 0; this.dropped++; }
    }
    for (let i = 0; i < this.loads.length; i++) {
      const load = this.loads[i]!, at = load.along - 3 - Math.abs(load.lateral) * 0.75;
      if (this.shed[i] || nose < at) continue;
      this.shed[i] = 1;
      // Passed while the tram was placed here at once (a restart, a capture jump): it is already down.
      if (this.lastNose < at - 20) continue;
      this.dropped++;
      // Toward the track, but never onto the tram's own roof.
      const sx = this.station[3]!, sz = this.station[4]!, toward = Math.sign(load.lateral) * (Math.abs(load.lateral) < 6 ? 1 : -1);
      for (let k = Math.round(20 * share * Math.min(1, this.budget.lumps / 240)); k > 0; k--) {
        const along = (random() - 0.5) * load.width, out = toward * (0.4 + 1.1 * random());
        this.lumps.emit(load.x - sz * along, load.y - random() * 0.5, load.z + sx * along, sx * out, -random() * 1.5, sz * out, 0.16 + 0.34 * random(), 0.8 + random());
        if (k % 2 === 0) this.puffs.emit(load.x - sz * along, load.y - 0.4 - random() * 1.6, load.z + sx * along, sx * out * 1.4, -1.4 - 2.4 * random(), sz * out * 1.4, 0.8, 2.6 + 1.6 * random(), 1.3 + 0.8 * random(), 0.5);
      }
    }
  }

  private moveSlabs(dt: number, node: Handle | undefined, share: number): void {
    let moved = false;
    const [cx, cy, cz, sx, sz] = this.station as [number, number, number, number, number];
    for (let i = 0; i < CANOPY.slabs; i++) {
      const age = this.slabAge[i]!;
      if (age < 0 || age === Infinity) continue;
      moved = true;
      const t = age + dt, slip = Math.min(1, t / 0.45) ** 2, fall = Math.max(0, t - 0.3);
      const l = CANOPY.edge - 0.05 - slip * 0.86, y = CANOPY.top + 0.14 - 0.5 * GRAVITY * fall * fall, u = this.slabAlong(i);
      this.slabAge[i] = t;
      if (y <= this.field.heightAt(u, l) + 0.1) {
        this.slabAge[i] = Infinity;
        this.slabs.fill(0, i * 16, i * 16 + 15);
        for (let k = Math.round(16 * share * Math.min(1, this.budget.lumps / 240)); k > 0; k--) {
          const r = this.random, along = (r() - 0.5) * 1.9, out = (r() - 0.6) * 1.6, x = cx + sx * l - sz * (u + along), z = cz + sz * l + sx * (u + along);
          this.lumps.emit(x, cy + 0.6, z, sx * out - sz * (r() - 0.5) * 2, 1 + 2.2 * r(), sz * out + sx * (r() - 0.5) * 2, 0.08 + 0.2 * r(), 1 + r());
          if (k % 3 === 0) this.puffs.emit(x, cy + 0.7, z, sx * out, 0.8 + r(), sz * out, 0.6, 1.9 + r(), 0.9 + 0.6 * r(), 0.5);
        }
      } else this.writeSlab(i, l, y, u, slip * 0.7 + fall * 1.4);
    }
    if (moved) node?.setInstanceMatrices(this.slabs, CANOPY.slabs);
  }

  private slabAlong(i: number): number { return -CANOPY.half + (i + 0.5) * ((2 * CANOPY.half) / CANOPY.slabs); }

  /** The slab's x points to the platform, z along the track, rolled by `tilt` over the canopy edge. */
  private writeSlab(i: number, l: number, y: number, u: number, tilt: number): void {
    const [cx, cy, cz, sx, sz] = this.station as [number, number, number, number, number], c = Math.cos(tilt), s = Math.sin(tilt), k = 0.92 + 0.16 * ((i * 5) % 4) / 3;
    this.slabs.set([sx * c * k, s * k, sz * c * k, 0, -sx * s, c, -sz * s, 0, -sz, 0, sx, 0, cx + sx * l - sz * u, cy + y, cz + sz * l + sx * u, 1], i * 16);
  }

  private mount(band: string): void {
    this.mounted = true;
    const tint = PUFF_TINT[band] ?? PUFF_TINT.C!, snow = (roughness: number, vertexColors: boolean) => material.pbr({
      color: vertexColors ? "#ffffff" : "#e9edf3", roughness, metalness: 0, ...(vertexColors ? { vertexColors: "on" as const } : {}),
      normal: material.proceduralTextures.soil({ scale: 4, strength: 0.3 })
    });
    const [cx, cy, cz, sx, sz] = this.station as [number, number, number, number, number];
    for (let i = 0; i < CANOPY.slabs; i++) if (this.slabAge[i] === -1) this.writeSlab(i, CANOPY.edge - 0.05, CANOPY.top + 0.14, this.slabAlong(i), 0);
    const still = (n: number) => Array.from({ length: n }, () => ({ position: [0, -400, 0] as const, scale: 0.0001 }));
    const loose = { castShadow: false, frustumCulled: false } as const, add = this.nodes.add!.bind(this.nodes), handles: NonNullable<SnowPlough["handles"]> = {};
    const put = (id: (typeof PLOUGH_NODE_IDS)[number], node: { runtime(o: { id: string; mutable?: boolean }): unknown }): Handle => {
      if (this.nodes.has(id)) this.nodes.remove?.(id);
      return (handles[id] = add(node.runtime({ id, mutable: true }) as Parameters<typeof add>[0]));
    };
    put("snow-plough-field", geometry.custom(this.field.geometry(), { name: "snow-plough-field", material: snow(0.78, true), castShadow: false, receiveShadow: true }));
    put("snow-plough-canopy", geometry.custom(canopySnow(), {
      name: "snow-plough-canopy", material: snow(0.74, false), position: [cx + sx * CANOPY.centre, cy + CANOPY.top, cz + sz * CANOPY.centre], rotation: [0, Math.atan2(-sz, sx), 0], castShadow: false, receiveShadow: true
    }));
    put("snow-plough-slabs", instances.custom(slabGeometry(), { name: "snow-plough-slabs", material: snow(0.74, false), transforms: still(CANOPY.slabs), receiveShadow: true, ...loose })).setInstanceMatrices(this.slabs, CANOPY.slabs);
    // Drawn from the start, empty, so their programs are compiled long before the tram gets here.
    if (this.budget.lumps > 0) put("snow-plough-lumps", instances.custom(lumpGeometry(5), { name: "snow-plough-lumps", material: snow(0.8, false), transforms: still(this.budget.lumps), receiveShadow: true, ...loose }));
    if (this.budget.puffs > 0) put("snow-plough-puffs", geometry.custom(puffGeometry(this.puffs), { name: "snow-plough-puffs", material: material.custom(puffSpec(tint)), receiveShadow: false, ...loose }));
    this.handles = handles;
  }
}
