/**
 * Craterline GP's loose ground: two worn wheel ruts along the orbit, fresh ruts behind the player and the rider ahead, and
 * regolith thrown on low-gravity arcs. There is no air here, so nothing billows: grains fly, fall and lie still.
 *
 * Presentation only and not a solver. A rut is a flat see-through ribbon that only shades the road under it (dark in the
 * trough and on the slope away from the sun, a little lighter on the slope towards it), so the road's own paint shows
 * through and nothing sticks out of it. Nothing on it repeats along the way: a pattern there would flash at speed. The
 * grains are ballistic, each falling along the "up" of the piece of track it left (the course rolls over).
 */
import { geometry, instances, material, type AuraApp } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { COURSE_LENGTH, OPAL, SPLIT } from "../../../../examples/strange-orbit-port/course";
import { mainFrame } from "../../../../examples/strange-orbit-port/track";
import { lumpGeometry, pageGroundFxTier } from "../../../../examples/shared/ground-fx";
import { regolithSpec } from "../materials";

export const REGOLITH_BUDGETS = {
  full: { lines: 2, step: 1.45, samples: 72, grains: 240 },
  low: { lines: 2, step: 2.1, samples: 32, grains: 64 }
} as const;
export const MOON_GRAVITY = 1.62;
export const RUT_RIDERS = 6;
/** Fresh ruts drawn at once: the player's and the nearest rider's ahead. */
export const RUT_STRIPS = 2;
const HALF_WIDTH = 0.95, LIFT = 0.06, SPACING = 1.5, TAIL = 6, HEAD = 1.8, LOG = 11;
const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export interface Axis { readonly x: number; readonly y: number; readonly z: number }
interface Ribbon { readonly positions: Float32Array; readonly normals: Float32Array; readonly uvs: Float32Array; readonly indices: Uint32Array }

const ribbon = (strips: number, rows: number): Ribbon => {
  const vertices = strips * rows * 2, indices = new Uint32Array(strips * (rows - 1) * 6);
  for (let s = 0, k = 0; s < strips; s++) for (let r = 0; r < rows - 1; r++) {
    const a = (s * rows + r) * 2;
    for (const v of [a, a + 1, a + 2, a + 1, a + 3, a + 2]) indices[k++] = v;
  }
  return { positions: new Float32Array(vertices * 3), normals: new Float32Array(vertices * 3), uvs: new Float32Array(vertices * 2), indices };
};

/** Writes one cross-section. The normal is the road's up times the rut's strength (0 = not there). */
function writeRow(out: Ribbon, row: number, p: Axis, up: Axis, side: Axis, along: number, strength: number): void {
  for (let c = 0; c < 2; c++) {
    const v = row * 2 + c, o = v * 3, l = c === 0 ? -HALF_WIDTH : HALF_WIDTH;
    out.positions[o] = p.x + side.x * l + up.x * LIFT; out.positions[o + 1] = p.y + side.y * l + up.y * LIFT; out.positions[o + 2] = p.z + side.z * l + up.z * LIFT;
    out.normals[o] = up.x * strength; out.normals[o + 1] = up.y * strength; out.normals[o + 2] = up.z * strength;
    out.uvs[v * 2] = c * 2 - 1; out.uvs[v * 2 + 1] = along;
  }
}

/** Lane (m) of worn line `i` at distance `s`: wanders between the centre stripe and the rails, narrows through the split. */
export function wornLane(i: number, s: number): number {
  const a = (s / COURSE_LENGTH) * Math.PI * 2, home = [-3.4, 3.7][i]!;
  const open = home + 0.85 * Math.sin(a * 7 + i * 1.9) + 0.5 * Math.sin(a * 17 + i * 3.7);
  const split = smooth(SPLIT.start - 45, SPLIT.start - 5, s) * (1 - smooth(SPLIT.end + 5, SPLIT.end + 45, s));
  return open * (1 - split) + Math.sign(home) * 1.5 * split;
}
/** Worn ruts end before the opal steps, where the main road is missing, and start again after them. */
const wornSize = (s: number): number => Math.max(1 - smooth(OPAL.start - 26, OPAL.start - 6, s), smooth(OPAL.end + 6, OPAL.end + 26, s));

export function wornRuts(lines: number, step: number): Ribbon {
  const rows = Math.ceil(COURSE_LENGTH / step) + 1, out = ribbon(lines, rows);
  for (let r = 0; r < rows; r++) {
    const s = (COURSE_LENGTH * r) / (rows - 1), f = mainFrame(s), size = wornSize(s);
    for (let i = 0; i < lines; i++) writeRow(out, i * rows + r, f.p.clone().addScaledVector(f.side, wornLane(i, s)), f.up, f.side, s + i * 211, size);
  }
  return out;
}

/** The way every rider took lately; `draw` turns one of them into a strip that fades out at both ends. */
export class LiveRuts {
  readonly mesh: Ribbon;
  /** Per sample: point, up, side, distance, strength. */
  private readonly log: Float32Array;
  private readonly count = new Uint16Array(RUT_RIDERS);
  private readonly run = new Float32Array(RUT_RIDERS);
  /** The rider's present cross-section, and whether it joins the last sample. */
  private readonly now = new Float32Array(RUT_RIDERS * LOG);
  private readonly joined = new Uint8Array(RUT_RIDERS);
  private readonly p = { x: 0, y: 0, z: 0 };
  private readonly u = { x: 0, y: 0, z: 0 };
  private readonly s = { x: 0, y: 0, z: 0 };

  constructor(readonly samples: number) {
    this.mesh = ribbon(RUT_STRIPS, samples + 1);
    this.log = new Float32Array(RUT_RIDERS * samples * LOG);
  }

  /** The rider left the ground: the next piece does not join this one. */
  lift(rider: number): void { this.joined[rider] = 0; }

  add(rider: number, p: Axis, up: Axis, f: Axis): void {
    const N = this.now, o = rider * LOG, n = this.count[rider]!, l = (rider * this.samples + n - 1) * LOG, L = this.log;
    let gap = n > 0 ? Math.hypot(p.x - L[l]!, p.y - L[l + 1]!, p.z - L[l + 2]!) : 0;
    const fresh = this.joined[rider] === 0 || gap > 14;
    if (fresh) {
      // close the old piece where it ended, open the new one here; both sides at zero strength
      if (n > 0) this.push(rider, l, 0);
      gap = SPACING;
      this.run[rider] = this.run[rider]! + SPACING;
      this.joined[rider] = 1;
    }
    let x = f.y * up.z - f.z * up.y, y = f.z * up.x - f.x * up.z, z = f.x * up.y - f.y * up.x;
    const k = 1 / (Math.hypot(x, y, z) || 1); x *= k; y *= k; z *= k;
    N[o] = p.x; N[o + 1] = p.y; N[o + 2] = p.z; N[o + 3] = up.x; N[o + 4] = up.y; N[o + 5] = up.z; N[o + 6] = x; N[o + 7] = y; N[o + 8] = z;
    N[o + 9] = this.run[rider]! + (fresh ? 0 : gap); N[o + 10] = fresh ? 0 : 1;
    if (gap >= SPACING) { this.run[rider] = N[o + 9]!; this.push(rider, -1, N[o + 10]!); }
  }

  /** Rewrites strip `strip` from the way of `rider` (-1 empties it). */
  draw(strip: number, rider: number, strength: number): void {
    const rows = this.samples + 1, n = rider < 0 ? 0 : this.count[rider]!, { p, u, s } = this;
    if (n < 2 || strength <= 0) { this.mesh.normals.fill(0, strip * rows * 6, (strip + 1) * rows * 6); return; }
    const head = this.now[rider * LOG + 9]!;
    for (let r = 0; r < rows; r++) {
      const from = r < n ? this.log : this.now, o = r < n ? (rider * this.samples + r) * LOG : rider * LOG;
      p.x = from[o]!; p.y = from[o + 1]!; p.z = from[o + 2]!; u.x = from[o + 3]!; u.y = from[o + 4]!; u.z = from[o + 5]!; s.x = from[o + 6]!; s.y = from[o + 7]!; s.z = from[o + 8]!;
      const along = from[o + 9]!;
      writeRow(this.mesh, strip * rows + r, p, u, s, along, strength * from[o + 10]! * smooth(0, TAIL, r) * smooth(0, HEAD, head - along));
    }
  }

  clear(): void {
    this.count.fill(0); this.run.fill(0); this.joined.fill(0);
    this.mesh.normals.fill(0);
  }

  /** Appends sample `from` of the log, or the present cross-section for -1. */
  private push(rider: number, from: number, strength: number): void {
    const first = rider * this.samples * LOG, L = this.log;
    let n = this.count[rider]!;
    if (n === this.samples) { L.copyWithin(first, first + LOG, first + n * LOG); if (from >= 0) from -= LOG; n--; }
    const to = first + n * LOG;
    if (from >= 0) L.copyWithin(to, from, from + LOG); else for (let i = 0; i < LOG; i++) L[to + i] = this.now[rider * LOG + i]!;
    L[to + LOG - 1] = strength;
    this.count[rider] = n + 1;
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
      name: IDS.grains, material: material.pbr({ color: "#8d8088", roughness: 1 }), frustumCulled: false, ...still,
      transforms: Array.from({ length: budget.grains }, () => ({ position: [0, -500, 0] as [number, number, number], scale: 0.0001 }))
    }).runtime({ id: IDS.grains })
  ];
  let random = seededRandom(1969), share: number | undefined;
  const owed = new Float32Array(RUT_RIDERS), picked = [-1, -1], level = [0, 0], shown = new Map<string, boolean>();
  const show = (app: AuraApp, id: string, on: boolean) => {
    const node = app.nodes.get?.(id);
    if (node && shown.get(id) !== on) { node.setVisible(on); shown.set(id, on); }
    return node;
  };
  const fling = (r: RegolithRider, out: number, rise: number, along: number, size: number): void => {
    const { forward: f, up: u } = r, sx = f.y * u.z - f.z * u.y, sy = f.z * u.x - f.x * u.z, sz = f.x * u.y - f.y * u.x;
    grains.emit(r.at, u, f.x * along + sx * out + u.x * rise, f.y * along + sy * out + u.y * rise, f.z * along + sz * out + u.z * rise, size * 0.7, 0.8 + random());
  };
  /** The nearest rider 4 to 70 m ahead of the player, or -1. */
  const ahead = (riders: readonly RegolithRider[]): number => {
    const me = riders[0];
    let best = -1, near = 70;
    for (let i = 1; me && i < riders.length && i < RUT_RIDERS; i++) {
      const r = riders[i]!, d = (r.at.x - me.at.x) * me.forward.x + (r.at.y - me.at.y) * me.forward.y + (r.at.z - me.at.z) * me.forward.z;
      if (r.speed >= 3 && d > 4 && d < near) { near = d; best = i; }
    }
    return best;
  };
  return {
    nodes, live, grains,
    reset(): void { live.clear(); grains.clear(); owed.fill(0); picked.fill(-1); level.fill(0); random = seededRandom(1969); },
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
      let any = false;
      if (racing && share !== 0) for (let strip = 0; strip < RUT_STRIPS; strip++) {
        // another rider takes the strip over only after it has faded out
        const want = strip === 0 ? 0 : ahead(riders), same = picked[strip] === want;
        level[strip] = Math.max(0, Math.min(1, level[strip]! + (same && want >= 0 ? 2.5 : -2.5) * dt));
        if (!same && level[strip] === 0) picked[strip] = want;
        live.draw(strip, picked[strip]!, level[strip]!);
        any ||= level[strip]! > 0;
      }
      const drawn = racing ? any : shown.get(IDS.live) === true && level.some((l) => l > 0);
      const liveNode = show(app, IDS.live, drawn), grainNode = show(app, IDS.grains, grains.active);
      if (racing && any) {
        liveNode?.updateAttribute?.("position", { array: live.mesh.positions, skipBoundsRefresh: true });
        liveNode?.updateAttribute?.("normal", { array: live.mesh.normals, skipBoundsRefresh: true });
        liveNode?.updateAttribute?.("uv", { array: live.mesh.uvs, skipBoundsRefresh: true });
      }
      if (grains.step(dt)) grainNode?.setInstanceMatrices(grains.matrices, grains.capacity);
    }
  };
}
export type Regolith = ReturnType<typeof createRegolith>;
