/**
 * Craterline GP's loose ground: worn wheel ruts with raised edges along the whole orbit, fresh ruts behind every rider, and
 * regolith thrown on low-gravity arcs. There is no air here, so nothing billows: grains fly, fall and lie still.
 *
 * Presentation only and not a solver: the ruts are extruded ribbons and the grains are ballistic, each falling along the "up"
 * of the piece of track it left (the course rolls over). The chase camera sees at most 1.5 m behind the player's wheel, so
 * the marks to look at are the worn ruts and those of the riders ahead. Ruts run along the direction of travel on purpose:
 * they slide under the camera without flashing.
 */
import { geometry, instances, material, type AuraApp } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { COURSE_LENGTH, OPAL, SPLIT } from "../../../../examples/strange-orbit-port/course";
import { mainFrame } from "../../../../examples/strange-orbit-port/track";
import { lumpGeometry, pageGroundFxTier } from "../../../../examples/shared/ground-fx";
import { regolithSpec } from "../materials";

export const REGOLITH_BUDGETS = {
  full: { lines: 4, step: 1.45, samples: 96, grains: 320 },
  low: { lines: 2, step: 2.9, samples: 40, grains: 80 }
} as const;
export const MOON_GRAVITY = 1.62;
export const RUT_RIDERS = 6;
/** Rut cross-section: share of the half width, share of the ridge height, normal tilt. The rim dips under the road. */
const PROFILE = [[-1, -0.25, -0.75], [-0.64, 1, -0.1], [-0.3, 0.16, 0.7], [0.3, 0.16, -0.7], [0.64, 1, 0.1], [1, -0.25, 0.75]] as const;
export const RUT_COLUMNS = PROFILE.length;
const HALF_WIDTH = 0.62, RIDGE = 0.15, SPACING = 1.5, TAPER = 6;
const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export interface Axis { readonly x: number; readonly y: number; readonly z: number }
interface Ribbon { readonly positions: Float32Array; readonly normals: Float32Array; readonly uvs: Float32Array; readonly indices: Uint32Array }

const ribbon = (strips: number, rows: number): Ribbon => {
  const vertices = strips * rows * RUT_COLUMNS, indices = new Uint32Array(strips * (rows - 1) * (RUT_COLUMNS - 1) * 6);
  for (let s = 0, k = 0; s < strips; s++) for (let r = 0; r < rows - 1; r++) for (let c = 0; c < RUT_COLUMNS - 1; c++) {
    const a = (s * rows + r) * RUT_COLUMNS + c, b = a + RUT_COLUMNS;
    for (const v of [a, a + 1, b, a + 1, b + 1, b]) indices[k++] = v;
  }
  return { positions: new Float32Array(vertices * 3), normals: new Float32Array(vertices * 3), uvs: new Float32Array(vertices * 2), indices };
};

/** Writes one cross-section; `size` 0 folds it into a point under the road. */
function writeRow(out: Ribbon, row: number, p: Axis, up: Axis, side: Axis, along: number, size: number): void {
  for (let c = 0; c < RUT_COLUMNS; c++) {
    const [across, high, tilt] = PROFILE[c]!, v = row * RUT_COLUMNS + c, o = v * 3;
    const uneven = high === 1 ? 0.72 + 0.28 * Math.sin(along * 0.83 + c * 2.1) + 0.2 * Math.sin(along * 2.9 + c) : 1;
    const l = across * HALF_WIDTH * size, h = size > 0 ? high * uneven * RIDGE * size : -0.2, n = 1 / Math.hypot(1, tilt);
    out.positions[o] = p.x + side.x * l + up.x * h; out.positions[o + 1] = p.y + side.y * l + up.y * h; out.positions[o + 2] = p.z + side.z * l + up.z * h;
    out.normals[o] = (up.x + side.x * tilt) * n; out.normals[o + 1] = (up.y + side.y * tilt) * n; out.normals[o + 2] = (up.z + side.z * tilt) * n;
    out.uvs[v * 2] = across; out.uvs[v * 2 + 1] = along;
  }
}

/** Lane (m) of worn line `i` at distance `s`: wanders between the centre stripe and the rails, narrows through the split. */
export function wornLane(i: number, s: number): number {
  const a = (s / COURSE_LENGTH) * Math.PI * 2, home = [-3.1, 3.4, -6.9, 7][i]!;
  const open = home + 0.85 * Math.sin(a * 7 + i * 1.9) + 0.5 * Math.sin(a * 17 + i * 3.7);
  const split = smooth(SPLIT.start - 45, SPLIT.start - 5, s) * (1 - smooth(SPLIT.end + 5, SPLIT.end + 45, s));
  return open * (1 - split) + Math.sign(home) * (i < 2 ? 1.2 : 2.9) * split;
}
/** Worn ruts end before the opal steps, where the main road is missing, and start again after them. */
const wornSize = (s: number): number => Math.max(1 - smooth(OPAL.start - 26, OPAL.start - 6, s), smooth(OPAL.end + 6, OPAL.end + 26, s));

export function wornRuts(lines: number, step: number): Ribbon {
  const rows = Math.ceil(COURSE_LENGTH / step) + 1, out = ribbon(lines, rows);
  for (let r = 0; r < rows; r++) {
    const s = (COURSE_LENGTH * r) / (rows - 1), f = mainFrame(s), size = wornSize(s);
    for (let i = 0; i < lines; i++) writeRow(out, i * rows + r, f.p.clone().addScaledVector(f.side, wornLane(i, s)), f.up, f.side, s + i * 211, size * 0.9);
  }
  return out;
}

/** The last `samples` cross-sections behind each rider, one ribbon per rider; a jump or a teleport starts a new piece. */
export class LiveRuts {
  readonly mesh: Ribbon;
  private readonly rows: number;
  /** Per sample: point, up, side, distance, size. */
  private readonly log: Float32Array;
  private readonly count = new Uint16Array(RUT_RIDERS);
  private readonly last = new Float32Array(RUT_RIDERS * 3).fill(NaN);
  private readonly run = new Float32Array(RUT_RIDERS);
  private readonly p = { x: 0, y: 0, z: 0 };
  private readonly u = { x: 0, y: 0, z: 0 };
  private readonly s = { x: 0, y: 0, z: 0 };
  dirty = false;

  constructor(readonly samples: number) {
    this.rows = samples;
    this.mesh = ribbon(RUT_RIDERS, samples);
    this.log = new Float32Array(RUT_RIDERS * samples * 11);
  }
  get active(): boolean { return this.count.some((n) => n > 1); }

  /** The rider left the ground: the next sample does not join the last one. */
  lift(rider: number): void { this.last[rider * 3] = NaN; }

  add(rider: number, p: Axis, up: Axis, forward: Axis): void {
    const o = rider * 3, d = Math.hypot(p.x - this.last[o]!, p.y - this.last[o + 1]!, p.z - this.last[o + 2]!), joined = d < 14;
    if (joined && d < SPACING) return;
    if (joined) this.run[rider] = this.run[rider]! + d;
    else { this.push(rider, p, up, forward, 0); this.run[rider] = this.run[rider]! + SPACING; }
    this.push(rider, p, up, forward, joined ? 1 : 0.4);
    this.last[o] = p.x; this.last[o + 1] = p.y; this.last[o + 2] = p.z;
    this.redraw(rider);
  }

  clear(): void {
    this.count.fill(0); this.run.fill(0); this.last.fill(NaN);
    this.mesh.positions.fill(0);
    this.dirty = true;
  }

  private push(rider: number, p: Axis, up: Axis, f: Axis, size: number): void {
    const from = rider * this.samples * 11, n = this.count[rider]!;
    if (n === this.samples) this.log.copyWithin(from, from + 11, from + this.samples * 11);
    else this.count[rider] = n + 1;
    const o = from + (this.count[rider]! - 1) * 11, L = this.log;
    let x = f.y * up.z - f.z * up.y, y = f.z * up.x - f.x * up.z, z = f.x * up.y - f.y * up.x;
    const k = 1 / (Math.hypot(x, y, z) || 1); x *= k; y *= k; z *= k;
    L[o] = p.x; L[o + 1] = p.y; L[o + 2] = p.z; L[o + 3] = up.x; L[o + 4] = up.y; L[o + 5] = up.z;
    L[o + 6] = x; L[o + 7] = y; L[o + 8] = z; L[o + 9] = this.run[rider]!; L[o + 10] = size;
  }

  private redraw(rider: number): void {
    const n = this.count[rider]!, L = this.log, { p, u, s } = this;
    for (let r = 0; r < this.rows; r++) {
      const i = Math.min(r, n - 1), o = (rider * this.samples + i) * 11;
      p.x = L[o]!; p.y = L[o + 1]!; p.z = L[o + 2]!; u.x = L[o + 3]!; u.y = L[o + 4]!; u.z = L[o + 5]!; s.x = L[o + 6]!; s.y = L[o + 7]!; s.z = L[o + 8]!;
      // the oldest metres sink back into the road instead of popping away
      writeRow(this.mesh, rider * this.rows + r, p, u, s, L[o + 9]!, L[o + 10]! * Math.min(1, i / TAPER));
    }
    this.dirty = true;
  }
}

/** Ballistic grains without air: constant gravity along the "up" they were thrown from, rest on that plane, then vanish. */
export class MoonGrains {
  readonly matrices: Float32Array;
  /** Per grain: position, velocity, up, height over its plane, size, rest left, spin. */
  private readonly g: Float32Array;
  private next = 0;
  private alive = 0;
  private stale = false;
  constructor(readonly capacity: number) {
    this.matrices = new Float32Array(capacity * 16);
    this.g = new Float32Array(capacity * 13);
    for (let i = 0; i < capacity; i++) this.matrices[i * 16 + 15] = 1;
  }
  get active(): boolean { return this.alive > 0; }
  get count(): number { return this.alive; }

  emit(p: Axis, up: Axis, vx: number, vy: number, vz: number, size: number, rest: number): void {
    const i = this.next, o = i * 13, g = this.g;
    this.next = (i + 1) % this.capacity;
    if (g[o + 11]! <= 0) this.alive++;
    g[o] = p.x + up.x * 0.12; g[o + 1] = p.y + up.y * 0.12; g[o + 2] = p.z + up.z * 0.12;
    g[o + 3] = vx; g[o + 4] = vy; g[o + 5] = vz; g[o + 6] = up.x; g[o + 7] = up.y; g[o + 8] = up.z;
    g[o + 9] = 0.12; g[o + 10] = size; g[o + 11] = rest; g[o + 12] = i * 1.7;
  }

  step(dt: number): boolean {
    if (this.alive === 0) { const last = this.stale; this.stale = false; return last; }
    this.stale = true;
    const g = this.g;
    for (let i = 0; i < this.capacity; i++) {
      const o = i * 13;
      if (g[o + 11]! <= 0) continue;
      if (g[o + 9]! > 0) {
        const fall = MOON_GRAVITY * dt;
        for (let c = 0; c < 3; c++) { g[o + 3 + c] = g[o + 3 + c]! - g[o + 6 + c]! * fall; g[o + c] = g[o + c]! + g[o + 3 + c]! * dt; }
        g[o + 9] = g[o + 9]! + (g[o + 3]! * g[o + 6]! + g[o + 4]! * g[o + 7]! + g[o + 5]! * g[o + 8]!) * dt;
        g[o + 12] = g[o + 12]! + 2.4 * dt;
      } else g[o + 11] = g[o + 11]! - dt;
      if (g[o + 11]! <= 0) this.alive--;
      this.write(i, g[o + 11]! <= 0 ? 0 : g[o + 10]! * Math.min(1, g[o + 11]! * 3));
    }
    return true;
  }

  clear(): void {
    this.stale ||= this.alive > 0;
    this.g.fill(0); this.alive = 0; this.next = 0;
    for (let i = 0; i < this.capacity; i++) this.write(i, 0);
  }

  private write(i: number, s: number): void {
    const o = i * 13, m = i * 16, M = this.matrices, a = this.g[o + 12]!, c = Math.cos(a) * s, n = Math.sin(a) * s;
    M[m] = c; M[m + 1] = n; M[m + 2] = 0; M[m + 4] = -n; M[m + 5] = c; M[m + 6] = 0; M[m + 8] = 0; M[m + 9] = 0; M[m + 10] = s;
    M[m + 12] = this.g[o]!; M[m + 13] = this.g[o + 1]!; M[m + 14] = this.g[o + 2]!;
  }
}

export interface RegolithRider { readonly at: Axis; readonly up: Axis; readonly forward: Axis; readonly grounded: boolean; readonly speed: number; readonly lean: number; readonly boosting: boolean }

const IDS = { worn: "regolith-worn-ruts", live: "regolith-live-ruts", grains: "regolith-grains" } as const;

export function createRegolith(options: { readonly high: boolean; readonly reducedMotion: boolean }) {
  const budget = options.high ? REGOLITH_BUDGETS.full : REGOLITH_BUDGETS.low;
  const worn = wornRuts(budget.lines, budget.step), live = new LiveRuts(budget.samples), grains = new MoonGrains(budget.grains);
  const still = { castShadow: false, receiveShadow: true } as const;
  const nodes = [
    geometry.custom(geometry.dynamic(worn), { name: IDS.worn, material: material.custom(regolithSpec(0)), ...still }).runtime({ id: IDS.worn }),
    geometry.custom(geometry.dynamic(live.mesh), { name: IDS.live, material: material.custom(regolithSpec(1)), frustumCulled: false, ...still }).runtime({ id: IDS.live, mutable: true }),
    instances.custom(lumpGeometry(29), {
      name: IDS.grains, material: material.pbr({ color: "#a8968c", roughness: 1 }), frustumCulled: false, ...still,
      transforms: Array.from({ length: budget.grains }, () => ({ position: [0, -500, 0] as [number, number, number], scale: 0.0001 }))
    }).runtime({ id: IDS.grains })
  ];
  let random = seededRandom(1969), share: number | undefined;
  const owed = new Float32Array(RUT_RIDERS), shown = new Map<string, boolean>();
  const show = (app: AuraApp, id: string, on: boolean) => {
    const node = app.nodes.get?.(id);
    if (node && shown.get(id) !== on) { node.setVisible(on); shown.set(id, on); }
    return node;
  };
  const fling = (r: RegolithRider, out: number, rise: number, along: number, size: number): void => {
    const { forward: f, up: u } = r, sx = f.y * u.z - f.z * u.y, sy = f.z * u.x - f.x * u.z, sz = f.x * u.y - f.y * u.x;
    grains.emit(r.at, u, f.x * along + sx * out + u.x * rise, f.y * along + sy * out + u.y * rise, f.z * along + sz * out + u.z * rise, size, 0.8 + random());
  };
  return {
    nodes, live, grains,
    reset(): void { live.clear(); grains.clear(); owed.fill(0); random = seededRandom(1969); },
    /** A landing throws a ring of regolith outwards. */
    land(r: RegolithRider): void {
      const count = Math.round((options.high ? 46 : 16) * (share ?? 0));
      for (let i = 0; i < count; i++) { const a = i * 2.39996, v = 2 + 2.5 * random(); fling(r, Math.cos(a) * v, 1.4 + 1.6 * random(), Math.sin(a) * v + r.speed * 0.8, 0.09 + 0.12 * random()); }
    },
    /** `riders[0]` is the player. `racing` false (menu, results) freezes the marks. */
    update(app: AuraApp, riders: readonly RegolithRider[], racing: boolean, dtIn: number): void {
      const dt = Math.max(0, Math.min(0.1, dtIn)), tier = share === undefined ? pageGroundFxTier(app.backend) : undefined;
      if (tier) { share = ({ full: 1, mobile: 0.5, minimal: 0, off: 0 })[tier] * (options.reducedMotion ? 0.35 : 1); if (tier === "off") show(app, IDS.worn, false); }
      if (racing && dt > 0) for (let i = 0; i < riders.length && i < RUT_RIDERS; i++) {
        const r = riders[i]!;
        if (!r.grounded || r.speed < 3) { live.lift(i); continue; }
        live.add(i, r.at, r.up, r.forward);
        const turn = smooth(0.1, 0.22, Math.abs(r.lean)), pace = Math.min(1, r.speed / 30);
        owed[i] = Math.min(8, owed[i]! + dt * pace * share! * (i === 0 ? 34 + 60 * turn : 20 + 24 * turn + (r.boosting ? 16 : 0)));
        while (owed[i]! >= 1) {
          owed[i] = owed[i]! - 1;
          const way = random() < 0.5 + 0.5 * turn * Math.sign(r.lean) ? -1 : 1;
          // the player's grains keep up with the bike (seen beside it); a rival's fall back towards the camera
          fling(r, way * (0.9 + 2.2 * random() * (0.5 + turn)), 1 + 2 * random(), r.speed * (i === 0 ? 0.78 + 0.2 * random() : 0.35 + 0.35 * random()), 0.06 + 0.11 * random());
        }
      }
      const liveNode = show(app, IDS.live, live.active && share !== 0), grainNode = show(app, IDS.grains, grains.active);
      if (live.dirty && share !== 0) {
        live.dirty = false;
        liveNode?.updateAttribute?.("position", { array: live.mesh.positions, skipBoundsRefresh: true });
        liveNode?.updateAttribute?.("normal", { array: live.mesh.normals, skipBoundsRefresh: true });
        liveNode?.updateAttribute?.("uv", { array: live.mesh.uvs, skipBoundsRefresh: true });
      }
      if (grains.step(dt)) grainNode?.setInstanceMatrices(grains.matrices, grains.capacity);
    }
  };
}
export type Regolith = ReturnType<typeof createRegolith>;
