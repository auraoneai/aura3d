/**
 * Saltwind Highway's edges: wind-blown sand along both sides of the road that tyres cut ruts into, the sand they throw, and
 * waves that burst against the rocks on the sea side.
 *
 * The sim holds the car inside the guardrail (|l| <= width - 1.15), so the sand lies on the outer strip of the road, where a
 * tyre can reach it, and here and there the wind has carried a thin tongue of it into the outer lane. The sand is a displaced height field in recycled 16 m pieces around the car; the thrown sand and the
 * wave bursts are ballistic puffs and lumps (../shared/ground-fx.ts). None of it is a physics solver: the car covers a
 * `physics.mpm` box in a tenth of a second, and the rocks stand 80 to 170 m away. Render only; the sim never reads it.
 */
import { geometry, instances, material, type AuraApp, type AuraCustomGeometrySpec } from "@aura3d/engine";
import { createFbm2D, seededRandom } from "@aura3d/engine/procedural";
import { GrainPool, PuffPool, lumpGeometry, puffGeometry, puffSpec, type GroundFxTier } from "../shared/ground-fx";
import { roadProfile, type Level } from "./course";
import type { Run } from "./sim";

export interface RoadsideBudget {
  /** Metres between rows, columns across the strip and 16 m pieces per side. */
  readonly rowStep: number;
  readonly columns: number;
  readonly pieces: number;
  readonly lumps: number;
  readonly dust: number;
  /** Puffs shared by all wave bursts. */
  readonly spray: number;
}
export const ROADSIDE_BUDGETS: Readonly<Record<Exclude<GroundFxTier, "off">, RoadsideBudget>> = {
  // 22 pieces of 33 x 41 vertices: 56,320 triangles
  full: { rowStep: 0.5, columns: 41, pieces: 11, lumps: 220, dust: 90, spray: 170 },
  // 18 pieces of 17 x 25 vertices: 13,824 triangles
  mobile: { rowStep: 1, columns: 25, pieces: 9, lumps: 90, dust: 40, spray: 72 },
  minimal: { rowStep: 1, columns: 25, pieces: 7, lumps: 0, dust: 0, spray: 0 }
};

export const PIECE = 16;
/** Metres of strip kept behind the car. */
const BEHIND = 16;
/** The strip runs from here to just inside the guardrail (offsets from the road's half width, 11 m). */
const INNER = -5.7, OUTER = 0.42;
const TYRE = { track: 0.78, half: 0.15, ridge: 0.44, front: 1.35 } as const;
const BARE = -0.06;

const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export type Rgb3 = readonly [number, number, number];

/** The sand strips: heights above the road, and one mesh for both sides. No engine calls beyond its geometry spec. */
export class SandShoulder {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  readonly rows: number;
  readonly perPiece: number;
  private readonly heights: Float32Array;
  private readonly rest: Float32Array;
  /** Route piece held by each slot; the left side's slots come first. */
  private readonly held: Int32Array;
  private readonly offsets: Float32Array;
  private readonly drift: (x: number, y: number) => number;
  private readonly grain: (x: number, y: number) => number;

  constructor(private readonly level: Level, private readonly budget: RoadsideBudget, private readonly sand: Rgb3) {
    this.rows = PIECE / budget.rowStep + 1;
    this.perPiece = this.rows * budget.columns;
    const n = this.perPiece * budget.pieces * 2;
    this.positions = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
    this.colors = new Float32Array(n * 4).fill(1);
    this.heights = new Float32Array(n);
    this.rest = new Float32Array(n);
    this.held = new Int32Array(budget.pieces * 2).fill(-1_000_000);
    this.offsets = Float32Array.from({ length: budget.columns }, (_, c) => level.width + mix(INNER, OUTER, c / (budget.columns - 1)));
    this.drift = createFbm2D(level.seed + 5, { octaves: 3, frequency: 0.045 });
    this.grain = createFbm2D(level.seed + 9, { octaves: 3, frequency: 0.9 });
  }

  /** Undisturbed sand above the road at (s, l); below zero where the road is bare. */
  restAt(s: number, l: number): number {
    const { level } = this, al = Math.abs(l), edge = level.width;
    if (s < 0 || s > level.length + 70 || al < edge + INNER) return BARE;
    let cover = 1 - smooth(0.12, 0.3, Math.abs(roadProfile(level, s).bank));
    for (const [a, b] of level.gaps) cover = Math.min(cover, smooth(0, 8, Math.max(a - s, s - b)));
    for (const [a, b] of level.ramps) cover = Math.min(cover, smooth(0, 8, Math.max(a - s, s - b)));
    for (const { kicker: k } of level.lineups) if (s > k.s - 3 && s < k.s + k.len + 3 && al < k.w + 0.5) return -0.5;
    if (cover <= 0) return -0.5;
    const side = Math.sign(l) * 37, tongue = smooth(-0.05, 0.5, this.drift(s, side)), g = this.grain(s, l), blown = this.blown(s, side), inner = Math.max(edge + INNER + 0.35, edge - 0.9 - 1.1 * tongue - 4.4 * blown + 0.35 * g);
    const ripple = 0.016 * Math.sin(s * 2.7 + al * 1.5 + 3 * this.drift(s * 2, side));
    // Thin in the lane, so a tyre never looks buried; deep at the edge.
    const body = 0.052 + 0.075 * smooth(edge - 3, edge - 1, al) + 0.02 * g + ripple;
    const bank = 0.24 * smooth(edge - 0.35, edge + 0.35, al) * (0.75 + 0.5 * tongue + 0.25 * g);
    return mix(BARE, body + bank, smooth(inner - 0.3, inner + 0.45, al) * cover);
  }

  /** Where the wind has carried sand into the outer lane: about 60 m of every 140 m, staggered between the two sides and placed where the racing line runs wide. */
  private blown(s: number, side: number): number {
    const at = ((s + 120 + (side > 0 ? 70 : 0) + 24 * this.drift(s * 0.25, side + 90)) % 140 + 140) % 140;
    return smooth(0, 20, 36 - Math.abs(at - 70));
  }

  /** Moves pieces the car has left behind to the front. Calls `changed(offset, count)` with the vertices to upload. */
  follow(s: number, most: number, changed: (offset: number, count: number) => void): void {
    const { pieces } = this.budget, first = Math.floor((s - BEHIND) / PIECE);
    let built = 0;
    for (let k = 0; k < pieces; k++) for (const side of [0, 1] as const) {
      const piece = first + k, slot = side * pieces + (((piece % pieces) + pieces) % pieces);
      if (this.held[slot] === piece) continue;
      if (built++ >= most) return;
      this.held[slot] = piece;
      const base = slot * this.perPiece, { columns, rowStep } = this.budget;
      for (let r = 0; r < this.rows; r++) for (let c = 0; c < columns; c++) {
        const v = base + r * columns + c;
        this.rest[v] = this.heights[v] = Math.abs(this.lateral(side, c)) > this.level.width + OUTER - 0.05 ? -0.4 : this.restAt(piece * PIECE + r * rowStep, this.lateral(side, c));
      }
      this.write(slot, 0, this.rows);
      changed(base, this.perPiece);
    }
  }

  /** Forgets every rut. */
  reset(): void { this.held.fill(-1_000_000); }

  /**
   * One tyre rolls from s0 to s1 at lateral l0..l1: it presses the sand to the road and heaps it up on both sides of the rut.
   * Returns the mean depth of sand it cut through.
   */
  roll(s0: number, s1: number, l0: number, l1: number, changed: (offset: number, count: number) => void): number {
    const { columns, pieces, rowStep } = this.budget, side = l1 > 0 ? 1 : 0;
    if (Math.max(Math.abs(l0), Math.abs(l1)) < this.level.width + INNER - TYRE.ridge || s1 <= s0) return 0;
    let depth = 0, seen = 0;
    for (let piece = Math.floor(s0 / PIECE); piece <= Math.floor(s1 / PIECE); piece++) {
      const slot = side * pieces + (((piece % pieces) + pieces) % pieces), base = slot * this.perPiece;
      if (this.held[slot] !== piece) continue;
      const from = Math.max(0, Math.floor((s0 - piece * PIECE) / rowStep) + 1), to = Math.min(this.rows - 1, Math.floor((s1 - piece * PIECE) / rowStep));
      if (from > to) continue;
      for (let r = from; r <= to; r++) {
        const l = mix(l0, l1, (piece * PIECE + r * rowStep - s0) / (s1 - s0));
        // At least one column wide on the coarse tiers.
        const half = Math.max(TYRE.half, ((OUTER - INNER) / (columns - 1)) * 0.55);
        let cut = 0, under = 0;
        for (let c = 0; c < columns; c++) {
          const v = base + r * columns + c;
          if (Math.abs(this.lateral(side, c) - l) > half) continue;
          under++;
          if (this.heights[v]! > 0.012) { cut += this.heights[v]! - 0.012; this.heights[v] = 0.012; }
        }
        const mean = under > 0 ? cut / under : 0;
        depth += mean;
        seen++;
        if (mean < 0.004) continue;
        const heap = Math.min(0.13, 0.035 + mean * 1.1);
        for (let c = 0; c < columns; c++) {
          const v = base + r * columns + c, d = Math.abs(this.lateral(side, c) - l);
          if (d <= half || d >= TYRE.ridge + half - TYRE.half || this.heights[v]! < -0.3) continue;
          const w = Math.sin(((d - half) / (TYRE.ridge - TYRE.half)) * Math.PI);
          this.heights[v] = Math.min(this.rest[v]! + 0.16, Math.max(0, this.heights[v]!) + heap * w * (0.8 + 0.4 * this.grain(piece * PIECE + r * 1.7, c * 1.3)));
        }
      }
      const first = Math.max(0, from - 1), last = Math.min(this.rows, to + 2);
      this.write(slot, first, last);
      changed(base + first * columns, (last - first) * columns);
    }
    return seen > 0 ? depth / seen : 0;
  }

  /** Drawn height above the road at the vertex nearest to (s, l). */
  heightAt(s: number, l: number): number {
    const { columns, pieces, rowStep } = this.budget, side = l > 0 ? 1 : 0, piece = Math.floor(s / PIECE), slot = side * pieces + (((piece % pieces) + pieces) % pieces);
    const across = (Math.abs(l) - this.level.width - INNER) / (OUTER - INNER);
    if (this.held[slot] !== piece || across < 0 || across > 1) return BARE;
    const k = Math.round(across * (columns - 1));
    return this.heights[slot * this.perPiece + Math.round((s - piece * PIECE) / rowStep) * columns + (side ? k : columns - 1 - k)]!;
  }

  geometry(): AuraCustomGeometrySpec {
    const { columns, pieces, rowStep } = this.budget, count = pieces * 2, uvs = new Float32Array(this.perPiece * count * 2), indices = new Uint32Array(count * (this.rows - 1) * (columns - 1) * 6);
    let at = 0;
    for (let p = 0; p < count; p++) for (let r = 0; r < this.rows; r++) for (let c = 0; c < columns; c++) {
      const v = p * this.perPiece + r * columns + c;
      uvs[v * 2] = c * 0.09;
      uvs[v * 2 + 1] = r * rowStep * 0.7;
      if (r + 1 < this.rows && c + 1 < columns) { indices.set([v, v + 1, v + columns, v + 1, v + columns + 1, v + columns], at); at += 6; }
    }
    return geometry.dynamic({ positions: this.positions, normals: this.normals, uvs, colors: this.colors, indices });
  }

  /** Lateral of column `c`, rising with `c` on both sides. */
  private lateral(side: 0 | 1 | number, c: number): number { return side ? this.offsets[c]! : -this.offsets[this.budget.columns - 1 - c]!; }

  private write(slot: number, from: number, to: number): void {
    const { columns, pieces, rowStep } = this.budget, side = slot >= pieces ? 1 : 0, piece = this.held[slot]!, base = slot * this.perPiece, { heights, rest, sand } = this;
    const gap = (OUTER - INNER) / (columns - 1);
    for (let r = from; r < to; r++) {
      const s = piece * PIECE + r * rowStep, p = roadProfile(this.level, s), a = Math.sqrt(1 + p.dx * p.dx), ch = Math.cos(p.heading), sh = Math.sin(p.heading), cb = Math.cos(p.bank), sb = Math.sin(p.bank);
      const ax = cb / a, az = (cb * p.dx) / a, ux = -sb * ch, uz = -sb * sh, up = Math.min(this.rows - 1, r + 1), down = Math.max(0, r - 1);
      for (let c = 0; c < columns; c++) {
        const v = base + r * columns + c, l = this.lateral(side, c), h = heights[v]!, right = Math.min(columns - 1, c + 1), left = Math.max(0, c - 1);
        this.positions[v * 3] = p.x + l * ax + h * ux;
        this.positions[v * 3 + 1] = p.y + l * sb + h * cb;
        this.positions[v * 3 + 2] = p.z + l * az + h * uz;
        const across = (heights[base + r * columns + right]! - heights[base + r * columns + left]!) / ((right - left) * gap);
        const along = (heights[base + up * columns + c]! - heights[base + down * columns + c]!) / ((up - down) * rowStep);
        // right = (ch, 0, sh), forward = (sh, 0, -ch)
        const nx = ux - across * ch - along * sh, ny = cb, nz = uz - across * sh + along * ch, k = 1 / Math.hypot(nx, ny, nz);
        this.normals[v * 3] = nx * k; this.normals[v * 3 + 1] = ny * k; this.normals[v * 3 + 2] = nz * k;
        // Fresh sand from below is damp and dark in the rut; the heaps beside it are loose and pale.
        const change = h - rest[v]!, shade = (change < 0 ? mix(1, 0.5, smooth(0.01, 0.07, -change)) : mix(1, 1.18, smooth(0.01, 0.07, change))) * mix(0.82, 1, smooth(0, 0.08, h));
        for (let i = 0; i < 3; i++) this.colors[v * 4 + i] = sand[i]! * shade;
      }
    }
  }
}

/** A rock the sea breaks on: `height` is how high its bursts reach above the water. */
export interface WaveSite { readonly s: number; readonly x: number; readonly z: number; readonly radius: number; readonly height: number; /** Unit vector toward the road. */ readonly inland: readonly [number, number]; readonly cliff: boolean }

/** Seconds between two bursts on one rock, and how far ahead of the car a rock starts to burst. */
const WAVE = { every: 5.2, ahead: { cliff: 175, rock: 330 }, behind: 25 } as const;

/** Which rocks burst now. A rock's clock starts when the car comes into range, so a fast car always meets a wave. */
export class WaveBursts {
  readonly next: Float64Array;
  constructor(readonly sites: readonly WaveSite[]) { this.next = new Float64Array(sites.length).fill(-1); }
  reset(): void { this.next.fill(-1); }
  due(s: number, time: number, fire: (site: WaveSite) => void): void {
    for (let i = 0; i < this.sites.length; i++) {
      const site = this.sites[i]!, ahead = site.s - s;
      if (ahead < -WAVE.behind || ahead > (site.cliff ? WAVE.ahead.cliff : WAVE.ahead.rock)) { this.next[i] = -1; continue; }
      if (this.next[i]! < 0) this.next[i] = time + (site.cliff ? 0 : (i * 0.37) % 1);
      if (time < this.next[i]!) continue;
      this.next[i] = time + WAVE.every + ((i * 1.7) % 2);
      fire(site);
    }
  }
}

export const ROADSIDE_NODE_IDS = ["roadside-sand", "roadside-lumps", "roadside-dust", "roadside-waves"] as const;
type NodeId = (typeof ROADSIDE_NODE_IDS)[number];
type Handle = ReturnType<NonNullable<AuraApp["nodes"]["add"]>>;
export interface RoadsideLook { readonly sand: Rgb3 | null; readonly sites: readonly WaveSite[] }
export type RoadsideRun = Pick<Run, "s" | "l" | "h" | "v" | "theta" | "grounded">;

export class Roadside {
  readonly shoulder: SandShoulder | null;
  readonly lumps: GrainPool;
  readonly dust: PuffPool;
  readonly spray: PuffPool;
  readonly waves: WaveBursts;
  reducedMotion = false;
  private readonly budget: RoadsideBudget;
  private readonly random = seededRandom(4517);
  private readonly handles = new Map<NodeId, Handle>();
  private mounted = false;
  private front: number | null = null;
  private readonly wheels = [0, 0];
  private due = 0;
  private clock = -1;

  constructor(private readonly nodes: Pick<AuraApp["nodes"], "add">, private readonly level: Level, tier: Exclude<GroundFxTier, "off">, private readonly look: RoadsideLook) {
    this.budget = ROADSIDE_BUDGETS[tier];
    this.shoulder = look.sand ? new SandShoulder(level, this.budget, look.sand) : null;
    this.lumps = new GrainPool(look.sand ? this.budget.lumps : 0, 9.8, 0.5);
    this.dust = new PuffPool(look.sand ? this.budget.dust : 0, 1.2, 1.1);
    this.waves = new WaveBursts(look.sites);
    this.spray = new PuffPool(look.sites.length > 0 ? this.budget.spray : 0, 9, 0.1);
  }

  /** A new run or a respawn: fresh sand, nothing in the air. */
  reset(): void {
    this.shoulder?.reset();
    this.lumps.clear();
    this.dust.clear();
    this.waves.reset();
    this.front = null;
    this.due = 0;
  }

  update(run: RoadsideRun, time: number): void {
    if (!this.mounted) this.mount();
    // Its own clock, so frames rendered by hand (dt 0) move it too.
    const dt = this.clock < 0 ? 0 : Math.max(0, Math.min(0.05, time - this.clock));
    this.clock = time;
    if (this.shoulder) this.drive(this.shoulder, run);
    if (this.budget.spray > 0) this.waves.due(run.s, time, this.burst);
    if (this.lumps.step(dt, this.floor)) this.handles.get("roadside-lumps")?.setInstanceMatrices(this.lumps.matrices, this.lumps.capacity);
    if (this.dust.step(dt)) this.puffs("roadside-dust", this.dust);
    if (this.spray.step(dt)) this.puffs("roadside-waves", this.spray);
  }

  private roadY = 0;
  private readonly floor = (): number => this.roadY;

  private drive(shoulder: SandShoulder, run: RoadsideRun): void {
    const front = run.s + TYRE.front, last = this.front, jumped = last === null || front < last - 1 || front > last + 14;
    shoulder.follow(run.s, jumped ? Infinity : 1, this.uploadSand);
    this.front = front;
    const lean = Math.tan(Math.max(-1, Math.min(1, run.theta))) * TYRE.front;
    let depth = 0, wheel = 0;
    for (const i of [0, 1] as const) {
      const l = run.l + lean + (i === 0 ? -TYRE.track : TYRE.track);
      if (!jumped && run.grounded && run.h < 0.2) {
        const cut = shoulder.roll(last!, front, this.wheels[i]!, l, this.uploadSand);
        if (cut > depth) { depth = cut; wheel = i === 0 ? -1 : 1; }
      }
      this.wheels[i] = l;
    }
    if (jumped || depth < 0.012 || run.v < 3) { this.due = 0; return; }
    this.throwSand(run, front - last!, depth, wheel);
  }

  /** Sand leaves the tyre outward and up, and keeps part of the car's speed, so it stays in view beside the car. */
  private throwSand(run: RoadsideRun, moved: number, depth: number, wheel: number): void {
    const { random, level } = this, p = roadProfile(level, run.s - 1.2), a = Math.sqrt(1 + p.dx * p.dx), share = this.reducedMotion ? 0.35 : 1, pace = Math.min(1, run.v / 45), out = Math.sign(run.l) || 1;
    const rx = 1 / a, rz = p.dx / a, fx = p.dx / a, fz = -1 / a;
    this.roadY = p.y + run.l * Math.sin(p.bank) + 0.03;
    this.due = Math.min(26, this.due + moved * 5 * share * Math.min(1.4, depth / 0.07) * Math.min(1, this.budget.lumps / 160));
    while (this.due >= 1) {
      this.due -= 1;
      const back = random() * 2.4, l = run.l + (random() < 0.75 ? wheel : -wheel) * (TYRE.track + 0.15 * random()), carry = run.v * (0.5 + 0.38 * random()), side = out * (0.8 + 3.8 * random()) * (0.4 + 0.6 * pace), up = (1.6 + 3.6 * random()) * (0.45 + 0.55 * pace);
      const x = p.x + l * rx - fx * back, z = p.z + l * rz - fz * back, y = this.roadY + 0.12;
      this.lumps.emit(x, y, z, fx * carry + rx * side, up, fz * carry + rz * side, 0.035 + 0.1 * random() ** 2, 0.25);
      if (random() < 0.4) this.dust.emit(x, y + 0.1, z, fx * carry * 0.95 + rx * side * 1.2, up * 0.6, fz * carry * 0.95 + rz * side * 1.2, 0.4, 1.4 + 1.5 * pace * random(), 0.5 + 0.5 * random(), 0.5);
    }
  }

  /** A wave climbs the rock: a sheet of spray thrown up its face, tallest in the middle, leaning toward the land. */
  private readonly burst = (site: WaveSite): void => {
    const { random } = this, [ix, iz] = site.inland, count = Math.round((site.cliff ? 30 : 26) * (this.reducedMotion ? 0.5 : 1) * Math.min(1, this.budget.spray / 120)), speed = Math.sqrt(2 * 9 * site.height) * 1.12;
    for (let k = 0; k < count; k++) {
      const across = (random() * 2 - 1) * site.radius, tall = 1 - 0.55 * Math.abs(across / site.radius), lean = site.cliff ? 0.3 : 1, v = speed * (0.45 + 0.55 * random()) * tall, drop = k % 3 === 0;
      const x = site.x - iz * across - ix * site.radius * 0.25, z = site.z + ix * across - iz * site.radius * 0.25;
      this.spray.emit(x, 0.3, z, ix * lean * (0.6 + 1.8 * random()) - iz * across * 0.12, v * (drop ? 1.08 : 1), iz * lean * (0.6 + 1.8 * random()) + ix * across * 0.12, drop ? 0.7 : 1.8, (drop ? 0.12 : site.cliff ? 0.24 : 0.36) * site.height * (0.7 + 0.6 * random()), (2 * v) / 9 + 0.5, drop ? 0.95 : 0.8);
    }
  };

  private readonly uploadSand = (offset: number, count: number): void => {
    const node = this.handles.get("roadside-sand"), s = this.shoulder!, end = offset + count;
    node?.updateAttribute?.("position", { array: s.positions.subarray(offset * 3, end * 3), offset, skipBoundsRefresh: true });
    node?.updateAttribute?.("normal", { array: s.normals.subarray(offset * 3, end * 3), offset, skipBoundsRefresh: true });
    node?.updateAttribute?.("color", { array: s.colors.subarray(offset * 4, end * 4), offset, skipBoundsRefresh: true });
  };

  private puffs(id: NodeId, pool: PuffPool): void {
    const node = this.handles.get(id);
    node?.updateAttribute?.("position", { array: pool.positions, skipBoundsRefresh: true });
    node?.updateAttribute?.("normal", { array: pool.normals, skipBoundsRefresh: true });
  }

  /** Added on the first frame, empty, so the loading screen's warm-up compiles the programs. */
  private mount(): void {
    this.mounted = true;
    const add = this.nodes.add?.bind(this.nodes), { sand } = this.look;
    if (!add) return;
    const put = (id: NodeId, node: { runtime(o: { id: string; mutable?: boolean }): unknown }): void => { this.handles.set(id, add(node.runtime({ id, mutable: true }) as Parameters<typeof add>[0])); };
    const flat = { castShadow: false, frustumCulled: false } as const;
    if (this.shoulder && sand) {
      const surface = { roughness: 0.96, normal: material.proceduralTextures.soil({ scale: 5, strength: 0.35 }) };
      put("roadside-sand", geometry.custom(this.shoulder.geometry(), { name: "roadside-sand", material: material.pbr({ color: "#ffffff", vertexColors: "on", ...surface }), receiveShadow: true, ...flat }));
      if (this.lumps.capacity > 0) {
        const still = Array.from({ length: this.lumps.capacity }, () => ({ position: [0, -400, 0] as const, scale: 0.0001 }));
        const srgb = sand.map((c) => Math.round(255 * Math.min(1, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0")).join("");
        put("roadside-lumps", instances.custom(lumpGeometry(31), { name: "roadside-lumps", material: material.pbr({ color: `#${srgb}`, roughness: 0.96 }), transforms: still, receiveShadow: true, ...flat }));
      }
      if (this.dust.capacity > 0) put("roadside-dust", geometry.custom(puffGeometry(this.dust), { name: "roadside-dust", material: material.custom(puffSpec([sand[0] * 1.25, sand[1] * 1.25, sand[2] * 1.25])), receiveShadow: false, ...flat }));
    }
    if (this.spray.capacity > 0) put("roadside-waves", geometry.custom(puffGeometry(this.spray), { name: "roadside-waves", material: material.custom(puffSpec([0.86, 0.91, 0.95])), receiveShadow: false, ...flat }));
  }
}
