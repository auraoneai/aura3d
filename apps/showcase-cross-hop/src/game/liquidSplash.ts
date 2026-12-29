/**
 * One splash system for Cross Hop's river, Tidebound's lagoon and the ponds and bunkers of Aura Links.
 *
 * This is computed motion, not a fluid or granular solver: a thrown sheet whose every row is a free-fall path, ballistic
 * drops, and rings and foam patches that ride on the surface. `physics.fluidSurface` was measured first and needs 9.5 ms
 * per surface rebuild at 120 particles, far over a game's 2 ms budget. All storage is allocated once and reused; when
 * nothing moves the nodes are hidden and a step returns at once. The motion is seeded, so a replay throws the same water.
 */
import { geometry, instances, material, type AuraApp, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";

export type SplashTier = "full" | "small" | "minimal";

export interface SplashBudget {
  /** Sheets in the air at once, and their columns and rows. */
  readonly sheets: number;
  readonly columns: number;
  readonly rows: number;
  readonly drops: number;
  readonly rings: number;
  readonly foam: number;
}

export const SPLASH_BUDGETS: Readonly<Record<SplashTier, SplashBudget>> = {
  full: { sheets: 2, columns: 40, rows: 8, drops: 120, rings: 14, foam: 64 },
  small: { sheets: 1, columns: 24, rows: 6, drops: 52, rings: 8, foam: 28 },
  // Low quality and reduced motion: nothing flies, a ring and a little foam still mark the spot.
  minimal: { sheets: 0, columns: 0, rows: 0, drops: 0, rings: 3, foam: 8 }
};

export function splashTierFor(options: { readonly webgpu: boolean; readonly coarse: boolean; readonly low: boolean; readonly reducedMotion: boolean }): SplashTier {
  if (options.low || options.reducedMotion) return "minimal";
  return options.webgpu && !options.coarse ? "full" : "small";
}

/** The tier of this page: `?aura3d-quality=low`, `?backend=webgl2`, a coarse pointer and reduced motion all lower it. */
export function detectSplashTier(reducedMotion: boolean): SplashTier {
  if (typeof window === "undefined" || typeof location === "undefined") return splashTierFor({ webgpu: false, coarse: false, low: false, reducedMotion });
  const params = new URLSearchParams(location.search);
  return splashTierFor({
    webgpu: "gpu" in navigator && params.get("backend") !== "webgl2",
    coarse: window.matchMedia?.("(pointer: coarse)")?.matches ?? false,
    low: params.get("aura3d-quality") === "low",
    reducedMotion
  });
}

type Rgb = readonly [number, number, number];

export interface SplashStyle {
  /** Linear colours. */
  readonly sheet: Rgb;
  readonly drop: Rgb;
  readonly foam: Rgb;
  readonly sheetAlpha: number;
  readonly roughness: number;
  /** Drop diameter range in metres. */
  readonly dropSize: readonly [number, number];
  readonly gravity: number;
  /** Seconds drops lie where they land (sand); 0 lets the surface swallow them (water). */
  readonly restSeconds: number;
}

export const WATER_STYLE: SplashStyle = {
  sheet: [0.62, 0.87, 0.96], drop: [0.78, 0.94, 1], foam: [0.92, 0.98, 1], sheetAlpha: 0.72, roughness: 0.14,
  dropSize: [0.045, 0.12], gravity: 9.81, restSeconds: 0
};

export interface SplashThrow {
  readonly x: number;
  /** Height of the surface that was hit. */
  readonly y: number;
  readonly z: number;
  /** 1 throws the rim about a metre up. */
  readonly strength: number;
  /** Radius the sheet leaves the surface at. */
  readonly radius?: number;
  /** Momentum carried into the splash, m/s. */
  readonly pushX?: number;
  readonly pushZ?: number;
  /** Current that carries rings and foam, m/s. */
  readonly flowX?: number;
  readonly flowZ?: number;
  /** Angle the sheet spans, centred on the push direction. Default: all the way round. */
  readonly arc?: number;
  /** `false` throws drops only. */
  readonly sheet?: boolean;
  /** `false` leaves no rings or foam. */
  readonly surface?: boolean;
}

/** The sheet leaves the surface over this long, rim first. */
const FEED_SECONDS = 0.16;
const PARKED_Y = -999;
/** A long frame must not carry a drop through its whole flight. */
const MAX_STEP = 0.05;
const TAU = Math.PI * 2;

// Strides of the pools below.
const DROP = 11; // x y z vx vy vz size age floor flowX flowZ
const RING = 9; // x y z flowX flowZ from to age life
const FOAM = 10; // x y z vx vz flowX flowZ size age life
const SHEET = 12; // x y z rise out radius pushX pushZ heading arc age phase

export class SplashField {
  readonly drops: Float32Array;
  readonly rings: Float32Array;
  readonly foam: Float32Array;
  readonly sheets: Float32Array;
  readonly dropMatrices: Float32Array;
  readonly ringMatrices: Float32Array;
  readonly ringColors: Float32Array;
  readonly foamMatrices: Float32Array;
  readonly foamColors: Float32Array;
  readonly meshes: readonly { readonly positions: Float32Array; readonly normals: Float32Array; readonly colors: Float32Array }[];
  liveDrops = 0;
  liveRings = 0;
  liveFoam = 0;
  liveSheets = 0;
  private nextDrop = 0;
  private nextRing = 0;
  private nextFoam = 0;
  private nextSheet = 0;
  private seed: number;

  constructor(
    readonly budget: SplashBudget,
    readonly style: SplashStyle = WATER_STYLE,
    /** Surface height under a point, for water that moves and ground that is not level. Default: the height of the throw. */
    private readonly heightAt?: (x: number, z: number) => number,
    private readonly firstSeed = 20261228
  ) {
    this.seed = firstSeed;
    this.drops = new Float32Array(budget.drops * DROP);
    this.rings = new Float32Array(budget.rings * RING);
    this.foam = new Float32Array(budget.foam * FOAM);
    this.sheets = new Float32Array(budget.sheets * SHEET);
    this.dropMatrices = new Float32Array(budget.drops * 16);
    this.ringMatrices = new Float32Array(budget.rings * 16);
    this.ringColors = new Float32Array(budget.rings * 4);
    this.foamMatrices = new Float32Array(budget.foam * 16);
    this.foamColors = new Float32Array(budget.foam * 4);
    const vertices = (budget.columns + 1) * budget.rows;
    this.meshes = Array.from({ length: budget.sheets }, () => ({
      positions: new Float32Array(vertices * 3), normals: new Float32Array(vertices * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), colors: new Float32Array(vertices * 4)
    }));
    this.clear();
  }

  get active(): boolean { return this.liveDrops + this.liveRings + this.liveFoam + this.liveSheets > 0; }

  /** Take everything off the surface and rewind the seed (restart, new scene). */
  clear(): void {
    for (let i = 0; i < this.budget.drops; i++) { this.drops[i * DROP + 7] = Infinity; park(this.dropMatrices, i); }
    for (let i = 0; i < this.budget.rings; i++) { this.rings[i * RING + 7] = Infinity; park(this.ringMatrices, i); }
    for (let i = 0; i < this.budget.foam; i++) { this.foam[i * FOAM + 8] = Infinity; park(this.foamMatrices, i); }
    for (let i = 0; i < this.budget.sheets; i++) { this.sheets[i * SHEET + 10] = Infinity; this.meshes[i]!.colors.fill(0); }
    this.liveDrops = this.liveRings = this.liveFoam = this.liveSheets = 0;
    this.nextDrop = this.nextRing = this.nextFoam = this.nextSheet = 0;
    this.seed = this.firstSeed;
  }

  private random(): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  throwUp(at: SplashThrow): void {
    const { budget, style } = this, strength = Math.max(0.1, Math.min(2.2, at.strength));
    const radius = at.radius ?? 0.22 + 0.1 * strength, pushX = at.pushX ?? 0, pushZ = at.pushZ ?? 0;
    const flowX = at.flowX ?? 0, flowZ = at.flowZ ?? 0, arc = at.arc ?? TAU, heading = Math.atan2(pushZ, pushX);
    // The same heights in any gravity: speeds scale with its square root.
    const pull = Math.sqrt(style.gravity / 9.81);
    const rise = 4.4 * Math.sqrt(strength) * pull, out = (0.85 + 0.45 * strength) * pull;
    const phase = this.random() * TAU;

    if (at.sheet !== false && budget.sheets > 0) {
      const o = this.nextSheet * SHEET;
      this.nextSheet = (this.nextSheet + 1) % budget.sheets;
      this.sheets.set([at.x, at.y, at.z, rise, out, radius, pushX, pushZ, heading, arc, 0, phase], o); // one small literal per event, not per frame
    }
    const count = Math.min(budget.drops, Math.round(budget.drops * Math.min(0.62, 0.42 * strength + 0.06)));
    for (let i = 0; i < count; i++) {
      // One drop in seven belongs to the jet that rebounds from the middle once the hole closes.
      const jet = arc === TAU && at.sheet !== false && i % 7 === 6;
      const angle = heading + ((i + this.random()) / count - 0.5) * arc, reach = jet ? 0.12 : 0.75 + 0.7 * this.random();
      const lift = jet ? 0.85 + 0.35 * this.random() : 0.55 + 0.62 * this.random();
      const from = jet ? 0.05 : radius;
      this.addDrop(
        at.x + Math.cos(angle) * from, at.y + 0.02, at.z + Math.sin(angle) * from,
        Math.cos(angle) * out * reach + pushX * 0.8, rise * lift, Math.sin(angle) * out * reach + pushZ * 0.8,
        (style.dropSize[0] + (style.dropSize[1] - style.dropSize[0]) * this.random() ** 2) * (0.75 + 0.25 * strength),
        jet ? -0.24 / pull : -0.05 * this.random(), at.y, flowX, flowZ
      );
    }
    if (at.surface === false) return;
    for (let i = 0; i < 2 && i < budget.rings; i++) this.addRing(at.x, at.y, at.z, radius * (1 + i * 0.2), radius + (1.35 - i * 0.5) * strength, 1.25 + i * 0.35, flowX, flowZ, -0.14 * i);
    const patches = Math.ceil(budget.foam * Math.min(0.34, 0.2 * strength + 0.04));
    for (let i = 0; i < patches; i++) {
      const angle = (i / patches) * TAU + phase, spread = 0.35 + 0.65 * this.random();
      this.addFoam(at.x + Math.cos(angle) * radius, at.y, at.z + Math.sin(angle) * radius, Math.cos(angle) * spread * strength, Math.sin(angle) * spread * strength, 0.13 + 0.13 * this.random(), 2.2 + 1.6 * this.random(), flowX, flowZ);
    }
  }

  addDrop(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, age: number, floor: number, flowX = 0, flowZ = 0): void {
    if (this.budget.drops === 0) return;
    const d = this.drops, o = this.nextDrop * DROP;
    this.nextDrop = (this.nextDrop + 1) % this.budget.drops;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz; d[o + 6] = size; d[o + 7] = age; d[o + 8] = floor; d[o + 9] = flowX; d[o + 10] = flowZ;
    this.liveDrops = Math.max(1, this.liveDrops);
  }

  addRing(x: number, y: number, z: number, from: number, to: number, life: number, flowX = 0, flowZ = 0, age = 0): void {
    if (this.budget.rings === 0) return;
    const r = this.rings, o = this.nextRing * RING;
    this.nextRing = (this.nextRing + 1) % this.budget.rings;
    r[o] = x; r[o + 1] = y; r[o + 2] = z; r[o + 3] = flowX; r[o + 4] = flowZ; r[o + 5] = from; r[o + 6] = to; r[o + 7] = age; r[o + 8] = life;
    this.liveRings = Math.max(1, this.liveRings);
  }

  /** One foam patch; `vx`, `vz` die away while the current keeps carrying it. */
  addFoam(x: number, y: number, z: number, vx: number, vz: number, size: number, life: number, flowX = 0, flowZ = 0): void {
    if (this.budget.foam === 0) return;
    const f = this.foam, o = this.nextFoam * FOAM;
    this.nextFoam = (this.nextFoam + 1) % this.budget.foam;
    f[o] = x; f[o + 1] = y; f[o + 2] = z; f[o + 3] = vx; f[o + 4] = vz; f[o + 5] = flowX; f[o + 6] = flowZ; f[o + 7] = size; f[o + 8] = 0; f[o + 9] = life;
    this.liveFoam = Math.max(1, this.liveFoam);
  }

  step(elapsed: number): void {
    if (!this.active) return;
    const dt = Math.max(0, Math.min(MAX_STEP, elapsed));
    // Drops first: the ones that land feed the rings and the foam of this same step.
    this.stepDrops(dt);
    this.stepRings(dt);
    this.stepFoam(dt);
    this.stepSheets(dt);
  }

  private stepDrops(dt: number): void {
    const d = this.drops, m = this.dropMatrices, { gravity, restSeconds } = this.style;
    let live = 0;
    for (let i = 0; i < this.budget.drops; i++) {
      const o = i * DROP;
      if (d[o + 7] === Infinity) continue;
      live++;
      const resting = d[o + 6]! < 0; // a grain that lies still stores its size negated and counts its age from the landing
      const age = (d[o + 7] = d[o + 7]! + dt);
      if (age < 0) { park(m, i); continue; }
      if (resting) {
        if (age >= restSeconds) { d[o + 7] = Infinity; park(m, i); live--; continue; }
        const size = -d[o + 6]! * Math.min(1, (restSeconds - age) * 2);
        flat(m, i, d[o]!, d[o + 1]!, d[o + 2]!, size, size * 0.7, i);
        continue;
      }
      d[o + 4] = d[o + 4]! - gravity * dt;
      const x = (d[o] = d[o]! + d[o + 3]! * dt), y = (d[o + 1] = d[o + 1]! + d[o + 4]! * dt), z = (d[o + 2] = d[o + 2]! + d[o + 5]! * dt);
      if (d[o + 4]! < 0) {
        const floor = this.heightAt ? this.heightAt(x, z) : d[o + 8]!;
        if (y <= floor) {
          if (restSeconds > 0) {
            d[o + 1] = floor; d[o + 6] = -d[o + 6]!; d[o + 7] = 0;
            flat(m, i, x, floor, z, -d[o + 6]!, -d[o + 6]! * 0.7, i);
          } else {
            d[o + 7] = Infinity;
            park(m, i);
            live--;
            if (i % 5 === 0) this.addRing(x, floor, z, 0.04, 0.34, 0.6, d[o + 9]!, d[o + 10]!);
            if (i % 3 === 0) this.addFoam(x, floor, z, 0, 0, d[o + 6]! * 1.1, 1.3, d[o + 9]!, d[o + 10]!);
          }
          continue;
        }
      }
      stretched(m, i, x, y, z, d[o + 3]!, d[o + 4]!, d[o + 5]!, d[o + 6]!);
    }
    this.liveDrops = live;
  }

  private stepRings(dt: number): void {
    const r = this.rings, m = this.ringMatrices, c = this.ringColors, foam = this.style.foam;
    let live = 0;
    for (let i = 0; i < this.budget.rings; i++) {
      const o = i * RING;
      if (r[o + 7] === Infinity) continue;
      const age = (r[o + 7] = r[o + 7]! + dt), t = age / r[o + 8]!;
      if (t >= 1) { r[o + 7] = Infinity; park(m, i); continue; }
      live++;
      if (t < 0) { park(m, i); continue; }
      const x = (r[o] = r[o]! + r[o + 3]! * dt), z = (r[o + 2] = r[o + 2]! + r[o + 4]! * dt);
      const size = r[o + 5]! + (r[o + 6]! - r[o + 5]!) * (1 - (1 - t) * (1 - t));
      flat(m, i, x, (this.heightAt ? this.heightAt(x, z) : r[o + 1]!) + 0.018, z, size, Math.min(0.5, size) * (1 - t), 0);
      tint(c, i, foam, 0.8 * (1 - t) ** 1.4);
    }
    this.liveRings = live;
  }

  private stepFoam(dt: number): void {
    const f = this.foam, m = this.foamMatrices, c = this.foamColors, foam = this.style.foam, slow = Math.exp(-2.6 * dt);
    let live = 0;
    for (let i = 0; i < this.budget.foam; i++) {
      const o = i * FOAM;
      if (f[o + 8] === Infinity) continue;
      const age = (f[o + 8] = f[o + 8]! + dt), t = age / f[o + 9]!;
      if (t >= 1) { f[o + 8] = Infinity; park(m, i); continue; }
      live++;
      f[o + 3] = f[o + 3]! * slow;
      f[o + 4] = f[o + 4]! * slow;
      const x = (f[o] = f[o]! + (f[o + 3]! + f[o + 5]!) * dt), z = (f[o + 2] = f[o + 2]! + (f[o + 4]! + f[o + 6]!) * dt);
      const size = f[o + 7]! * (0.55 + 0.9 * Math.sqrt(t));
      flat(m, i, x, (this.heightAt ? this.heightAt(x, z) : f[o + 1]!) + 0.026 + (i % 5) * 0.0015, z, size, size * 0.4, i * 2.4 + t);
      tint(c, i, foam, 0.88 * Math.min(1, age * 9) * Math.min(1, (1 - t) * 1.7));
    }
    this.liveFoam = live;
  }

  /** Every row left the surface at its own moment and falls freely; a row that has come down stays where it landed. */
  private stepSheets(dt: number): void {
    const { columns, rows } = this.budget, { gravity, sheet, foam, sheetAlpha } = this.style, s = this.sheets;
    let live = 0;
    for (let k = 0; k < this.budget.sheets; k++) {
      const o = k * SHEET;
      if (s[o + 10] === Infinity) continue;
      const age = (s[o + 10] = s[o + 10]! + dt), rise = s[o + 3]!, mesh = this.meshes[k]!;
      const duration = (2.5 * rise) / gravity, closed = s[o + 9]! >= TAU - 1e-4;
      if (age >= duration) { s[o + 10] = Infinity; mesh.colors.fill(0); continue; }
      live++;
      const fade = Math.min(1, (duration - age) / (duration * 0.55));
      for (let c = 0; c <= columns; c++) {
        // The seam repeats the first column of a closed sheet.
        const u = c / columns, angle = s[o + 8]! + (u - 0.5) * s[o + 9]!, cos = Math.cos(angle), sin = Math.sin(angle);
        const around = (closed && c === columns ? 0 : u) * TAU, phase = s[o + 11]!;
        // Few, wide lobes: more of them than the mesh has columns for turn into sharp shards.
        const finger = 0.5 + 0.5 * Math.cos(around * 5 + phase) * Math.cos(around * 2 + phase * 2.1);
        // A partial sheet is lower at its two ends.
        const edge = closed ? 1 : Math.sin(Math.PI * Math.min(1, Math.max(0, 0.08 + 0.84 * u)));
        for (let row = 0; row < rows; row++) {
          const v = row / (rows - 1), rim = (1 - v) * (1 - v);
          const up = rise * (1 - 0.68 * v) * (0.76 + 0.36 * finger * rim) * edge, land = (2 * up) / gravity;
          const flown = Math.min(land, Math.max(0, age - v * FEED_SECONDS));
          const reach = s[o + 5]! + s[o + 4]! * (0.82 + 0.25 * finger * rim) * flown;
          const i = c * rows + row, p = i * 3, q = i * 4;
          mesh.positions[p] = cos * reach + s[o + 6]! * flown;
          mesh.positions[p + 1] = Math.max(0, up * flown - 0.5 * gravity * flown * flown);
          mesh.positions[p + 2] = sin * reach + s[o + 7]! * flown;
          // Clear at the foot, white where the sheet thins and tears.
          const white = rim * 0.75 + 0.25 * (age / duration);
          for (let a = 0; a < 3; a++) mesh.colors[q + a] = sheet[a]! + (foam[a]! - sheet[a]!) * white;
          mesh.colors[q + 3] = flown >= land && row > 0 ? 0 : sheetAlpha * fade * (0.5 + 0.5 * rim) * (row === 0 ? 0.35 + 0.65 * finger : 1);
        }
        this.columnNormals(mesh, c, cos, sin);
      }
    }
    this.liveSheets = live;
  }

  /** Normals lie across the sheet's own slope, pointing outwards. */
  private columnNormals(mesh: SplashField["meshes"][number], column: number, cos: number, sin: number): void {
    const { rows } = this.budget, { positions, normals } = mesh;
    for (let row = 0; row < rows; row++) {
      const a = (column * rows + Math.max(0, row - 1)) * 3, b = (column * rows + Math.min(rows - 1, row + 1)) * 3, o = (column * rows + row) * 3;
      const height = positions[a + 1]! - positions[b + 1]!;
      const reach = (positions[a]! - positions[b]!) * cos + (positions[a + 2]! - positions[b + 2]!) * sin;
      const length = Math.hypot(height, reach);
      const out = length > 1e-5 ? height / length : 0, up = length > 1e-5 ? -reach / length : 1;
      normals[o] = cos * out;
      normals[o + 1] = up;
      normals[o + 2] = sin * out;
    }
  }
}

/** A dead instance: too small to cover a pixel and far below the world. */
function park(m: Float32Array, i: number): void {
  const o = i * 16;
  m.fill(0, o, o + 16);
  m[o] = m[o + 5] = m[o + 10] = 1e-4;
  m[o + 13] = PARKED_Y;
  m[o + 15] = 1;
}

/** Turned about the vertical axis, `size` across and `height` high. */
function flat(m: Float32Array, i: number, x: number, y: number, z: number, size: number, height: number, turn: number): void {
  const o = i * 16, c = Math.cos(turn) * size, s = Math.sin(turn) * size;
  m[o] = c; m[o + 1] = 0; m[o + 2] = -s; m[o + 3] = 0;
  m[o + 4] = 0; m[o + 5] = Math.max(1e-4, height); m[o + 6] = 0; m[o + 7] = 0;
  m[o + 8] = s; m[o + 9] = 0; m[o + 10] = c; m[o + 11] = 0;
  m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
}

/** A drop drawn out along its flight. */
function stretched(m: Float32Array, i: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
  const speed = Math.hypot(vx, vy, vz) || 1, ax = vx / speed, ay = vy / speed, az = vz / speed;
  // Any axis across the flight; near-vertical flight takes X.
  const flatLength = Math.hypot(ax, az), bx = flatLength > 1e-3 ? az / flatLength : 1, bz = flatLength > 1e-3 ? -ax / flatLength : 0;
  const long = size * (1 + Math.min(1.4, speed * 0.2)), o = i * 16;
  m[o] = bx * size; m[o + 1] = 0; m[o + 2] = bz * size; m[o + 3] = 0;
  m[o + 4] = ax * long; m[o + 5] = ay * long; m[o + 6] = az * long; m[o + 7] = 0;
  m[o + 8] = -ay * bz * size; m[o + 9] = (ax * bz - az * bx) * size; m[o + 10] = ay * bx * size; m[o + 11] = 0;
  m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
}

function tint(colors: Float32Array, i: number, rgb: Rgb, alpha: number): void {
  const o = i * 4;
  colors[o] = rgb[0]; colors[o + 1] = rgb[1]; colors[o + 2] = rgb[2]; colors[o + 3] = alpha;
}

/* ---------- drawing ---------- */

/** Unit ring with a raised crest, so it catches the light instead of reading as a painted circle. */
function ringSpec() {
  const positions: number[] = [], indices: number[] = [], segments = 40;
  const profile = [[0.86, 0], [0.94, 0.09], [1, 0]] as const;
  for (let s = 0; s < segments; s++) for (const [r, y] of profile) positions.push(Math.cos((s / segments) * TAU) * r, y, Math.sin((s / segments) * TAU) * r);
  for (let s = 0; s < segments; s++) for (let k = 0; k < 2; k++) {
    const a = s * 3 + k, b = ((s + 1) % segments) * 3 + k;
    indices.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const base = geometry.define({ positions, indices });
  return geometry.define({ positions, indices, normals: geometry.computeNormals(base) });
}

/** A cluster of flat bubbles about one unit across; gaps between them keep the foam lacy. */
function foamSpec() {
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  const bubbles = [[0, 0, 0.3], [0.46, 0.1, 0.22], [-0.4, 0.24, 0.24], [0.12, -0.48, 0.2], [-0.3, -0.36, 0.16], [0.22, 0.5, 0.17], [-0.7, -0.08, 0.12], [0.62, -0.32, 0.11]] as const;
  for (const [x, z, r] of bubbles) {
    const centre = positions.length / 3;
    positions.push(x, 0.12, z);
    normals.push(0, 1, 0);
    for (let s = 0; s < 9; s++) {
      const a = (s / 9) * TAU;
      positions.push(x + Math.cos(a) * r, 0, z + Math.sin(a) * r);
      normals.push(Math.cos(a) * 0.4, 0.917, Math.sin(a) * 0.4);
      indices.push(centre, centre + 1 + ((s + 1) % 9), centre + 1 + s);
    }
  }
  return geometry.define({ positions, normals, indices });
}

export interface SplashRuntime {
  readonly field: SplashField;
  readonly tier: SplashTier;
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  readonly ids: readonly string[];
  /** Move everything by one display frame and write it to the mounted nodes. */
  frame(nodes: Pick<AuraApp["nodes"], "get">, dt: number): void;
}

export interface SplashRuntimeOptions {
  readonly id: string;
  readonly tier: SplashTier;
  readonly style?: SplashStyle;
  readonly heightAt?: (x: number, z: number) => number;
  /** Changes to the tier's pools, for example no rings on sand. */
  readonly budget?: Partial<SplashBudget>;
}

/** Frames the idle nodes stay drawn after a mount, so their programs compile behind the loading screen. */
const WARM_FRAMES = 3;

export function createSplashRuntime({ id, tier, style = WATER_STYLE, heightAt, budget: changes }: SplashRuntimeOptions): SplashRuntime {
  const budget = { ...SPLASH_BUDGETS[tier], ...changes }, field = new SplashField(budget, style, heightAt);
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [], ids: string[] = [];
  const parked = (count: number) => Array.from({ length: count }, () => ({ position: [0, PARKED_Y, 0] as [number, number, number], scale: 1e-4 }));
  const shared = { castShadow: false, receiveShadow: false, frustumCulled: false } as const;
  const surface = material.pbr({ color: "#ffffff", roughness: 0.55, metalness: 0, alphaMode: "blend", opacity: 0.99, depthWrite: false });
  const add = (suffix: string, node: AuraNodeBuilder<AuraSceneNode>): void => {
    ids.push(`${id}-${suffix}`);
    nodes.push(node.runtime({ id: `${id}-${suffix}`, mutable: true }));
  };
  if (budget.rings > 0) add("rings", instances.custom(ringSpec(), { ...shared, name: `${id} rings`, material: surface, transforms: parked(budget.rings), colors: Array<string>(budget.rings).fill("#ffffff") }));
  if (budget.foam > 0) add("lace", instances.custom(foamSpec(), { ...shared, name: `${id} lace`, material: surface, transforms: parked(budget.foam), colors: Array<string>(budget.foam).fill("#ffffff") }));
  field.meshes.forEach((mesh, k) => {
    const indices: number[] = [], { columns, rows } = budget;
    for (let c = 0; c < columns; c++) for (let r = 0; r + 1 < rows; r++) {
      const a = c * rows + r, b = a + rows;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
    add(`sheet-${k}`, geometry.custom(geometry.dynamic({ positions: mesh.positions, normals: mesh.normals, colors: mesh.colors, indices: Uint16Array.from(indices) }), {
      ...shared, name: `${id} sheet ${k + 1}`,
      material: material.pbr({ color: "#ffffff", vertexColors: "on", roughness: style.roughness, metalness: 0, alphaMode: "blend", opacity: 0.99, depthWrite: false, doubleSided: true })
    }).position(0, PARKED_Y, 0));
  });
  if (budget.drops > 0) {
    const [r, g, b] = style.drop.map((v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0"));
    add("beads", instances.sphere({
      ...shared, name: `${id} beads`, size: 1, params: { widthSegments: 8, heightSegments: 5 },
      material: material.pbr({ color: `#${r}${g}${b}`, roughness: style.roughness, metalness: 0 }), transforms: parked(budget.drops)
    }));
  }

  let shown: unknown, visible = true, warm = WARM_FRAMES;
  const show = (target: Pick<AuraApp["nodes"], "get">, on: boolean): void => {
    visible = on;
    for (const node of ids) target.get(node)?.setVisible(on);
  };
  const write = (target: Pick<AuraApp["nodes"], "get">): void => {
    // Always the full capacity: a changing count would reallocate the engine's instance store.
    target.get(`${id}-rings`)?.setInstanceMatrices(field.ringMatrices, budget.rings, field.ringColors);
    target.get(`${id}-lace`)?.setInstanceMatrices(field.foamMatrices, budget.foam, field.foamColors);
    target.get(`${id}-beads`)?.setInstanceMatrices(field.dropMatrices, budget.drops);
    for (let k = 0; k < budget.sheets; k++) {
      const o = k * SHEET, sheet = target.get(`${id}-sheet-${k}`), mesh = field.meshes[k]!;
      if (!sheet) continue;
      if (field.sheets[o + 10] === Infinity) { sheet.setPosition(0, PARKED_Y, 0); continue; }
      sheet.setPosition(field.sheets[o]!, field.sheets[o + 1]!, field.sheets[o + 2]!);
      sheet.updateAttribute?.("position", { array: mesh.positions, skipBoundsRefresh: true });
      sheet.updateAttribute?.("normal", { array: mesh.normals, skipBoundsRefresh: true });
      sheet.updateAttribute?.("color", { array: mesh.colors, skipBoundsRefresh: true });
    }
  };
  return {
    field, tier, nodes, ids,
    frame(target, dt) {
      const mounted = ids.length > 0 ? target.get(ids[0]!) : undefined;
      if (!mounted) return;
      // A remounted scene brings new, visible nodes.
      if (mounted !== shown) { shown = mounted; visible = true; warm = WARM_FRAMES; }
      if (!field.active) {
        if (warm > 0) { warm--; write(target); }
        else if (visible) show(target, false);
        return;
      }
      field.step(dt);
      if (!visible) show(target, true);
      write(target);
    }
  };
}
