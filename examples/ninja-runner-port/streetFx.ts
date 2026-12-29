/**
 * What the runner does to the ground in the evening look: water thrown from rain puddles on the flat streets, roof tiles
 * that break loose, slide down the slope and drop off the eaves, and dust and bark chips on the forest floor.
 *
 * Computed motion, not a simulation: free-fall arcs (../shared/liquid-splash.ts, ../shared/ground-fx.ts) and pieces that
 * fall, bounce once or twice and slide. It reads the run and never writes it; its random numbers are its own. The runner
 * covers about 25 m a second, so everything thrown keeps part of that speed or the camera would pass it at once.
 */
import { geometry, instances, material, type AuraApp, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import { PuffPool, puffGeometry, puffSpec } from "../shared/ground-fx";
import { SPLASH_BUDGETS, WATER_STYLE, createSplashRuntime, detectSplashTier, type SplashBudget, type SplashRuntime, type SplashTier } from "../shared/liquid-splash";
import { COURSE_LENGTH, biomeAt, crossSection, gapAt, groundFrame, groundHeight, pathWidth, routeFrame } from "./course";
import { puddleSpec } from "./materials";
import { hexLinear, type Rgb } from "./palette";
import type { SimEvent, SimState } from "./sim";

export const PUDDLES_ID = "street-puddles", PIECES_ID = "street-pieces", DUST_ID = "street-dust", SPLASH_ID = "street-splash";

export const STREET_BUDGETS: Readonly<Record<SplashTier, { readonly splash: SplashBudget; readonly pieces: number; readonly puffs: number }>> = {
  full: { splash: { ...SPLASH_BUDGETS.full, sheets: 4, drops: 160 }, pieces: 72, puffs: 28 },
  small: { splash: { ...SPLASH_BUDGETS.small, sheets: 2 }, pieces: 32, puffs: 12 },
  minimal: { splash: SPLASH_BUDGETS.minimal, pieces: 0, puffs: 0 }
};

type Ground = "roof" | "forest" | "street";
export function groundKind(s: number): Ground {
  const biome = biomeAt(s);
  return biome === "rooftops" ? "roof" : biome.startsWith("forest") ? "forest" : "street";
}

/** Terracotta undersides and a pale glaze: tiles as blue as the roof could not be seen on it. */
const ROOF: readonly Rgb[] = [hexLinear("#b9704c"), hexLinear("#c99468"), hexLinear("#93a3c6")];
const BARK: readonly Rgb[] = [hexLinear("#5b4430"), hexLinear("#7a5a38"), hexLinear("#6f7a3a")];
const DUST: Readonly<Record<Ground, Rgb>> = { roof: [0.36, 0.27, 0.26], forest: [0.2, 0.17, 0.1], street: [0.33, 0.27, 0.22] };

/* ---- the course without allocations ---- */

/** Route position and direction every metre. */
const ROUTE = (() => {
  const table = new Float32Array((COURSE_LENGTH + 41) * 4);
  for (let i = 0; i < table.length / 4; i++) { const f = routeFrame(i); table.set([f.x, f.z, f.dx, f.dz], i * 4); }
  return table;
})();
/** x, z, dx, dz at a distance, into `out`. */
function routeInto(out: Float32Array, s: number): void {
  const at = Math.max(0, Math.min(ROUTE.length / 4 - 1.001, s)), i = Math.floor(at), t = at - i;
  for (let k = 0; k < 4; k++) out[k] = ROUTE[i * 4 + k]! * (1 - t) + ROUTE[i * 4 + 4 + k]! * t;
}
const pathY = (s: number, lat: number): number => groundHeight(s) + crossSection(s, lat);
/** Height of what a piece can land on, or NaN in a gap and past the eaves. */
function floorAt(s: number, lat: number): number {
  const edge = pathWidth(s) / 2;
  if (gapAt(s) || (groundKind(s) === "roof" && Math.abs(lat) > edge)) return NaN;
  return pathY(s, Math.max(-edge, Math.min(edge, lat)));
}

/* ---- puddles ---- */

export interface Puddle { readonly s: number; readonly lat: number; readonly along: number; readonly across: number; readonly turn: number }

const noise = (n: number): number => { const v = Math.sin(n * 91.7 + 3.1) * 43758.5453; return v - Math.floor(v); };

/** At least 13 m apart, so no more than two pass a second, and only where the street is level. */
export const PUDDLES: readonly Puddle[] = (() => {
  const list: Puddle[] = [];
  for (let s = 24, i = 0; s < COURSE_LENGTH - 60; i++) {
    const width = pathWidth(s), level = Math.abs(groundHeight(s + 3) - groundHeight(s - 3)) < 0.12;
    if (groundKind(s) === "street" && biomeAt(s) !== "bridge" && level) {
      list.push({ s, lat: (i % 2 ? 1 : -1) * width * (0.08 + 0.08 * noise(i)), along: 2.1 + 1.4 * noise(i + 40), across: width * (0.27 + 0.05 * noise(i + 80)), turn: noise(i + 120) * 6.28 });
    }
    s += 13 + 9 * noise(i + 160);
  }
  return list;
})();

/** The puddle under a point of the street, or -1. */
export function puddleAt(s: number, lat: number): number {
  let lo = 0, hi = PUDDLES.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (PUDDLES[mid]!.s + 4 < s) lo = mid + 1; else hi = mid; }
  const p = PUDDLES[lo];
  return p && Math.hypot((s - p.s) / p.along, (lat - p.lat) / p.across) < 0.85 ? lo : -1;
}

/** A puddle on the street: its middle, and the street's direction there. */
export interface PuddleSpot { readonly x: number; readonly y: number; readonly z: number; readonly dx: number; readonly dz: number; readonly along: number; readonly across: number }

/** The nearest puddle still in the chase camera's view, whose lower edge meets the street about 5 m ahead of `eye`. */
export function puddleInView(s: number, eye: { readonly x: number; readonly z: number }): PuddleSpot | null {
  for (const p of PUDDLES) {
    if (p.s < s - 12) continue;
    if (p.s > s + 24) return null;
    const { x, y, z, dx, dz } = groundFrame(p.s, p.lat, 0.025);
    if ((x - eye.x) * dx + (z - eye.z) * dz + p.along * 1.25 > 4.6) return { x, y, z, dx, dz, along: p.along, across: p.across };
  }
  return null;
}

function puddleGeometry() {
  const RIM = 22, positions: number[] = [], uvs: number[] = [], indices: number[] = [], f = new Float32Array(4);
  for (const p of PUDDLES) {
    const base = positions.length / 3;
    for (let ring = 0; ring <= 2; ring++) {
      for (let i = 0; i < (ring === 0 ? 1 : RIM); i++) {
        const a = (i / RIM) * Math.PI * 2, uneven = 1 + 0.16 * Math.sin(a * 2 + p.turn) + 0.09 * Math.sin(a * 5 + p.turn * 2), r = (ring / 2) * uneven;
        const s = p.s + Math.cos(a) * p.along * r, edge = pathWidth(s) / 2 - 0.1, lat = Math.max(-edge, Math.min(edge, p.lat + Math.sin(a) * p.across * r));
        routeInto(f, s);
        positions.push(f[0]! - f[3]! * lat, pathY(s, lat) + 0.025, f[1]! + f[2]! * lat);
        uvs.push(ring === 2 ? 0 : 1, (Math.sin(a) * ring) / 2);
      }
    }
    for (let i = 0; i < RIM; i++) {
      const j = (i + 1) % RIM, a = base + 1 + i, b = base + 1 + j;
      indices.push(base, b, a, a, b, a + RIM, b, b + RIM, a + RIM);
    }
  }
  return geometry.define({
    positions: Float32Array.from(positions), normals: Float32Array.from(positions, (_, i) => (i % 3 === 1 ? 1 : 0)),
    uvs: Float32Array.from(uvs), indices: Uint32Array.from(indices)
  });
}

/* ---- tiles and chips ---- */

/** A curved roof tile about 1 across and 1.2 long, 36 triangles with flat faces. */
function tileGeometry() {
  const positions: number[] = [], normals: number[] = [], indices: number[] = [], SEG = 4;
  const quad = (a: Rgb, b: Rgb, c: Rgb, d: Rgb): void => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as const;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const, l = Math.hypot(...n) || 1, o = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    for (let k = 0; k < 4; k++) normals.push(n[0] / l, n[1] / l, n[2] / l);
    indices.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  const point = (i: number, r: number, z: number): Rgb => { const a = (i / SEG - 0.5) * 2; return [Math.sin(a) * r, Math.cos(a) * r - 0.52, z]; };
  for (let i = 0; i < SEG; i++) {
    quad(point(i, 0.6, 0.6), point(i + 1, 0.6, 0.6), point(i + 1, 0.6, -0.6), point(i, 0.6, -0.6));
    quad(point(i, 0.48, -0.6), point(i + 1, 0.48, -0.6), point(i + 1, 0.48, 0.6), point(i, 0.48, 0.6));
    quad(point(i, 0.48, 0.6), point(i + 1, 0.48, 0.6), point(i + 1, 0.6, 0.6), point(i, 0.6, 0.6));
    quad(point(i + 1, 0.48, -0.6), point(i, 0.48, -0.6), point(i, 0.6, -0.6), point(i + 1, 0.6, -0.6));
  }
  quad(point(0, 0.48, -0.6), point(0, 0.48, 0.6), point(0, 0.6, 0.6), point(0, 0.6, -0.6));
  quad(point(SEG, 0.48, 0.6), point(SEG, 0.48, -0.6), point(SEG, 0.6, -0.6), point(SEG, 0.6, 0.6));
  return geometry.define({ positions: Float32Array.from(positions), normals: Float32Array.from(normals), uvs: new Float32Array((positions.length / 3) * 2), indices: Uint32Array.from(indices) });
}

const GRAVITY = 15, FADE = 0.3;
// Strides: s lat y vs vlat vy yaw tumble spin size life
const PIECE = 11;

/** Loose pieces in course coordinates: they land on the path, slide down a roof's slope and fall past its eaves. */
export class LoosePieces {
  readonly matrices: Float32Array;
  readonly colors: Float32Array;
  live = 0;
  private readonly p: Float32Array;
  private readonly at = new Float32Array(4);
  private next = 0;

  constructor(readonly capacity: number) {
    this.p = new Float32Array(capacity * PIECE);
    this.matrices = new Float32Array(capacity * 16);
    this.colors = new Float32Array(capacity * 4).fill(1);
    this.clear();
  }

  throw(s: number, lat: number, y: number, vs: number, vlat: number, vy: number, yaw: number, spin: number, size: number, life: number, color: Rgb): void {
    if (this.capacity === 0) return;
    const i = this.next, o = i * PIECE, p = this.p;
    this.next = (i + 1) % this.capacity;
    if (p[o + 10]! <= 0) this.live++;
    p[o] = s; p[o + 1] = lat; p[o + 2] = y; p[o + 3] = vs; p[o + 4] = vlat; p[o + 5] = vy;
    p[o + 6] = yaw; p[o + 7] = yaw; p[o + 8] = spin; p[o + 9] = size; p[o + 10] = life;
    for (let c = 0; c < 3; c++) this.colors[i * 4 + c] = color[c]!;
  }

  step(dt: number): void {
    const p = this.p;
    for (let i = 0; i < this.capacity; i++) {
      const o = i * PIECE;
      if (p[o + 10]! <= 0) continue;
      p[o + 10] = p[o + 10]! - dt;
      p[o + 5] = p[o + 5]! - GRAVITY * dt;
      p[o] = p[o]! + p[o + 3]! * dt;
      p[o + 1] = p[o + 1]! + p[o + 4]! * dt;
      p[o + 2] = p[o + 2]! + p[o + 5]! * dt;
      p[o + 7] = p[o + 7]! + p[o + 8]! * dt;
      const lat = p[o + 1]!, floor = floorAt(p[o]!, lat);
      let slope = 0;
      // A piece already well below the path is falling past its edge.
      if (p[o + 2]! <= floor + 0.04 && p[o + 2]! > floor - 0.8) {
        p[o + 2] = floor + 0.04;
        p[o + 5] = p[o + 5]! < -2.2 ? p[o + 5]! * -0.32 : 0;
        slope = (pathY(p[o]!, lat + 0.2) - pathY(p[o]!, lat - 0.2)) / 0.4;
        const grip = Math.exp(-1.3 * dt);
        p[o + 3] = p[o + 3]! * grip;
        p[o + 4] = p[o + 4]! * grip - slope * GRAVITY * dt;
        p[o + 8] = p[o + 8]! * Math.exp(-9 * dt);
        p[o + 7] = p[o + 7]! + (Math.round(p[o + 7]! / Math.PI) * Math.PI - p[o + 7]!) * Math.min(1, 12 * dt);
      }
      if (p[o + 2]! < groundHeight(p[o]!) - 14) p[o + 10] = 0;
      if (p[o + 10]! <= 0) { p[o + 10] = 0; this.live--; this.write(i, 0, 0); } else this.write(i, slope, p[o + 9]! * Math.min(1, p[o + 10]! / FADE));
    }
  }

  clear(): void {
    this.live = this.next = 0;
    this.p.fill(0);
    for (let i = 0; i < this.capacity; i++) this.write(i, 0, 0);
  }

  /** Turned about the vertical and tumbling about its width. */
  private write(i: number, slope: number, size: number): void {
    const o = i * PIECE, p = this.p, m = this.matrices, k = i * 16, f = this.at;
    routeInto(f, p[o]!);
    const lat = p[o + 1]!, s = Math.max(size, 1e-4), heading = Math.atan2(f[2]!, f[3]!) + p[o + 6]!;
    const cy = Math.cos(heading) * s, sy = Math.sin(heading) * s, cx = Math.cos(p[o + 7]!), sx = Math.sin(p[o + 7]!);
    // Ry(heading) * Rx(tumble); on the ground its width and length also rise with the slope across the path.
    const riseX = -f[3]! * slope, riseZ = f[2]! * slope;
    m[k] = cy; m[k + 1] = cy * riseX - sy * riseZ; m[k + 2] = -sy; m[k + 3] = 0;
    m[k + 4] = sy * sx; m[k + 5] = cx * s; m[k + 6] = cy * sx; m[k + 7] = 0;
    m[k + 8] = sy * cx; m[k + 9] = -sx * s + sy * cx * riseX + cy * cx * riseZ; m[k + 10] = cy * cx; m[k + 11] = 0;
    m[k + 12] = f[0]! - f[3]! * lat; m[k + 13] = size === 0 ? -900 : p[o + 2]!; m[k + 14] = f[1]! + f[2]! * lat; m[k + 15] = 1;
  }
}

/* ---- in the game ---- */

export interface StreetFx {
  readonly nodes: readonly (AuraNodeBuilder<AuraSceneNode> | AuraSceneNode)[];
  readonly pieces: LoosePieces;
  readonly dust: PuffPool;
  readonly water: SplashRuntime;
  /** `zenith`, `horizon` and `cloud` are the district's sky, which the puddles mirror. */
  update(nodes: Pick<AuraApp["nodes"], "get">, state: SimState, events: readonly SimEvent[], dt: number, time: number, zenith: Rgb, horizon: Rgb, cloud: Rgb): void;
  reset(): void;
}

/** Metres between two footfalls that throw something. */
const STRIDE = 2.4;

export function createStreetFx(options: { readonly low: boolean; readonly reducedMotion: boolean; readonly tier?: SplashTier }): StreetFx {
  const tier = options.tier ?? (options.low ? "minimal" : detectSplashTier(options.reducedMotion)), budget = STREET_BUDGETS[tier];
  const pieces = new LoosePieces(budget.pieces), dust = new PuffPool(budget.puffs, 0.4, 1.6);
  const water = createSplashRuntime({
    id: SPLASH_ID, tier, budget: budget.splash,
    // As bright as the stones behind them, not white: a splash lands in the lower middle of the view.
    style: { ...WATER_STYLE, sheet: [0.36, 0.32, 0.36], foam: [0.46, 0.4, 0.42], drop: [0.5, 0.44, 0.48], sheetAlpha: 0.42 }
  });
  const plain = { castShadow: false, frustumCulled: false } as const;
  const nodes: (AuraNodeBuilder<AuraSceneNode> | AuraSceneNode)[] = [
    geometry.custom(puddleGeometry(), { ...plain, name: "street puddles", material: material.custom(puddleSpec()) }).runtime({ id: PUDDLES_ID }),
    // Rings, foam and sheets are drawn after the blended puddles; the drops are opaque.
    ...water.nodes.map((node) => {
      const spec = node.toJSON() as AuraSceneNode & { readonly runtime?: { readonly id?: string } };
      return spec.runtime?.id?.endsWith("-beads") ? node : ({ ...spec, renderOrder: 2 } as AuraSceneNode);
    })
  ];
  if (budget.pieces > 0) {
    nodes.push(instances.custom(tileGeometry(), {
      ...plain, name: "loose tiles", material: material.pbr({ color: "#ffffff", roughness: 0.55, metalness: 0 }), castShadow: tier === "full", receiveShadow: true,
      transforms: Array.from({ length: budget.pieces }, () => ({ position: [0, -900, 0] as const, scale: 1e-4 })), colors: Array<string>(budget.pieces).fill("#ffffff")
    }).runtime({ id: PIECES_ID, mutable: true }));
    nodes.push(geometry.custom(puffGeometry(dust), { ...plain, name: "street dust", material: material.custom(puffSpec(DUST.street)), receiveShadow: false, renderOrder: 2 }).runtime({ id: DUST_ID, mutable: true }));
  }

  // Drawn for the first frames even while empty, so their programs compile before the run.
  let warm = 3;
  let seed = 11, travelled = 0, lastS = NaN, side = 1, piecesShown = true, dustShown = true, tinted: Ground = "street";
  const random = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const f = new Float32Array(4), street: [number, number] = [0, -1];

  /** `count` pieces and `puffs` puffs from the ground at the runner's feet, thrown on ahead. */
  const kick = (state: SimState, kind: Ground, count: number, puffs: number, force: number): void => {
    const colors = kind === "roof" ? ROOF : BARK, half = pathWidth(state.s) / 2;
    if (kind !== "street") {
      for (let i = 0; i < Math.round((count * budget.pieces) / STREET_BUDGETS.full.pieces + 0.3); i++) {
        const out = random() < 0.5 ? -1 : 1, s = state.s + 0.6 + random() * 1.4, lat = Math.max(-half, Math.min(half, state.x + out * (0.2 + random() * 0.5)));
        pieces.throw(s, lat, pathY(s, lat) + 0.12, state.speed * (0.72 + 0.32 * random()), out * (0.8 + 2.6 * random()) * force, (2.2 + 2.6 * random()) * force,
          random() * 6.28, (random() - 0.5) * 22, kind === "roof" ? 0.4 + 0.2 * random() : 0.12 + 0.12 * random(), 1.5 + 0.9 * random(), colors[Math.floor(random() * colors.length)]!);
      }
    }
    routeInto(f, state.s + 0.5);
    for (let i = 0; i < puffs; i++) {
      const across = (random() - 0.5) * 2.2 * force, lat = state.x + across * 0.4, along = state.speed * (0.6 + 0.2 * random());
      dust.emit(f[0]! - f[3]! * lat, pathY(state.s, lat) + 0.2, f[1]! + f[2]! * lat, f[2]! * along - f[3]! * across, 0.5 + random() * 0.8 * force, f[3]! * along + f[2]! * across, 0.35, 0.9 + 0.7 * force, 0.5 + 0.3 * random(), 0.34);
    }
  };
  /** A footfall throws drops and a ring; only a landing throws a sheet, which would otherwise stand in front of the runner. */
  const splash = (state: SimState, lat: number, strength: number, sheet: boolean): void => {
    routeInto(f, state.s + 0.7);
    const along = state.speed * 0.72;
    water.field.throwUp({
      x: f[0]! - f[3]! * lat, y: pathY(state.s, lat) + 0.03, z: f[1]! + f[2]! * lat, strength, radius: 0.24, pushX: f[2]! * along, pushZ: f[3]! * along, arc: 4.4, sheet
    });
  };

  return {
    nodes, pieces, dust, water,
    update(app, state, events, dt, time, zenith, horizon, cloud) {
      const kind = groundKind(state.s), h = Math.min(0.05, Math.max(0, dt)), running = state.phase === "running";
      if (running && !state.falling && dt > 0) {
        for (const event of events) {
          if (event.type === "land") {
            if (puddleAt(state.s, state.x) >= 0) splash(state, state.x, 1.1, true);
            else kick(state, kind, kind === "roof" ? 18 : 14, 6, 1.35);
          } else if (event.type === "jump") kick(state, kind, 7, 2, 1);
        }
        const moved = Number.isNaN(lastS) ? 0 : state.s - lastS;
        if (state.y <= 0.05 && moved > 0 && moved < 5) {
          travelled += moved;
          if (travelled >= STRIDE) {
            travelled %= STRIDE;
            side = -side;
            const lat = state.x + side * 0.16;
            if (puddleAt(state.s + 0.7, lat) >= 0) splash(state, lat, 0.75, false);
            else kick(state, kind, 2, kind === "street" ? (side > 0 ? 1 : 0) : 1, 0.75);
          }
        } else travelled = STRIDE;
      }
      lastS = state.s;
      const puddles = app.get(PUDDLES_ID);
      puddles?.setUniform?.("puddleTime", time);
      puddles?.setUniform?.("puddleZenith", zenith);
      puddles?.setUniform?.("puddleHorizon", horizon);
      puddles?.setUniform?.("puddleCloud", cloud);
      routeInto(f, state.s + 8);
      street[0] = f[2]!; street[1] = f[3]!;
      puddles?.setUniform?.("puddleStreet", street);
      water.frame(app, h);
      if (budget.pieces === 0) return;
      if (warm > 0) { warm--; return; }

      if (pieces.live > 0 || piecesShown) {
        const node = app.get(PIECES_ID);
        pieces.step(h);
        node?.setInstanceMatrices(pieces.matrices, budget.pieces, pieces.colors);
        if (node && piecesShown !== pieces.live > 0) node.setVisible(piecesShown = pieces.live > 0);
      }
      const wrote = dust.step(h);
      if (!wrote && dustShown === dust.active) return;
      const node = app.get(DUST_ID);
      if (!node) return;
      if (kind !== tinted) { tinted = kind; node.setUniform?.("puffTint", DUST[kind]); }
      if (wrote) {
        node.updateAttribute?.("position", { array: dust.positions, skipBoundsRefresh: true });
        node.updateAttribute?.("normal", { array: dust.normals, skipBoundsRefresh: true });
      }
      if (dustShown !== dust.active) node.setVisible(dustShown = dust.active);
    },
    reset() {
      pieces.clear();
      dust.clear();
      water.field.clear();
      piecesShown = true;
      travelled = 0;
      lastS = NaN;
    }
  };
}
