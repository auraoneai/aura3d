/**
 * Bunker sand that keeps the marks of play: a displaced height field, not a simulation. Each bunker is a disc of rings
 * around a centre. A mark moves that centre to the hit, so the fine rings are always where the newest crater is, and the
 * heights of all the bunker's marks are written into the same vertices. Drawing only: the ball still plays off
 * `terrain.height`. (`physics.mpm` on the CPU cost 0.95 ms a step for 600 particles and 2.8 ms for 1,500, too few grains
 * and too much time for a bunker.)
 */
import { SPLASH_BUDGETS, type SplashBudget, type SplashStyle, type SplashTier } from "../../../showcase-cross-hop/src/game/liquidSplash";
import type { HoleTerrain, Vec2 } from "./types";

/** Height of the drawn sand above `terrain.height`, which is where the ball's underside rests. */
export const SAND_LIFT = 0.105;

export interface SandMark {
  /** The mark is a trough from `a` to `b`; a crater has both at one point. */
  readonly a: Vec2;
  readonly b: Vec2;
  readonly radius: number;
  readonly depth: number;
  /** Height of the sand pushed up around it. */
  readonly rim: number;
}

export const landingCrater = (x: number, z: number, first: boolean): SandMark =>
  first ? { a: [x, z], b: [x, z], radius: 0.46, depth: 0.15, rim: 0.085 } : { a: [x, z], b: [x, z], radius: 0.24, depth: 0.08, rim: 0.035 };
/** Track of a ball that runs on through the sand. */
export const ballFurrow = (from: Vec2, to: Vec2): SandMark => ({ a: from, b: to, radius: 0.15, depth: 0.075, rim: 0.03 });
/** The dish the ball stops in; its floor is `terrain.height`, so the whole ball shows. */
export const ballDish = (x: number, z: number): SandMark => ({ a: [x, z], b: [x, z], radius: 0.3, depth: SAND_LIFT, rim: 0.045 });
/** The scoop a club takes under the ball, along the shot. */
export const clubScoop = (x: number, z: number, yaw: number): SandMark => ({
  a: [x - Math.sin(yaw) * 0.22, z - Math.cos(yaw) * 0.22], b: [x + Math.sin(yaw) * 0.38, z + Math.cos(yaw) * 0.38], radius: 0.3, depth: 0.14, rim: 0.07
});

/** Rings and segments of one bunker. The Low tier and phones draw fewer. */
const GRIDS: Readonly<Record<SplashTier, { readonly segments: number; readonly fine: number; readonly coarse: number }>> = {
  full: { segments: 64, fine: 17, coarse: 6 },
  small: { segments: 44, fine: 12, coarse: 5 },
  minimal: { segments: 36, fine: 9, coarse: 4 }
};
/** Reach of the fine rings around the newest mark. */
const FINE_RADIUS = 1.3;
const MAX_MARKS = 8;
/** Marks fade out over this distance at the bunker's edge, where the sand meets the lip. */
const EDGE_FADE = 0.35;

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

interface Bunker { readonly center: Vec2; readonly radius: number; readonly marks: SandMark[]; focus: Vec2 }

export class BunkerSand {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  readonly verticesPerBunker: number;
  private readonly bunkers: Bunker[];
  private readonly segments: number;
  private readonly rings: number;
  private readonly fine: number;

  constructor(private readonly terrain: Pick<HoleTerrain, "height">, bunkers: readonly { readonly center: Vec2; readonly radius: number }[], tier: SplashTier) {
    const { segments, fine, coarse } = GRIDS[tier];
    this.segments = segments;
    this.fine = fine;
    this.rings = 1 + fine + coarse;
    const stride = segments + 1, per = (this.verticesPerBunker = stride * this.rings);
    this.bunkers = bunkers.map(({ center, radius }) => ({ center, radius, marks: [], focus: center }));
    const count = per * bunkers.length;
    this.positions = new Float32Array(count * 3);
    this.normals = new Float32Array(count * 3);
    this.uvs = new Float32Array(count * 2);
    this.colors = new Float32Array(count * 4);
    this.indices = new Uint32Array(bunkers.length * (this.rings - 1) * segments * 6);
    let at = 0;
    for (let b = 0; b < bunkers.length; b++) for (let r = 0; r + 1 < this.rings; r++) for (let s = 0; s < segments; s++) {
      const a = b * per + r * stride + s, c = a + stride;
      this.indices[at++] = a; this.indices[at++] = a + 1; this.indices[at++] = c;
      this.indices[at++] = a + 1; this.indices[at++] = c + 1; this.indices[at++] = c;
    }
    this.bunkers.forEach((_, i) => this.rebuild(i));
  }

  get marked(): boolean { return this.bunkers.some((bunker) => bunker.marks.length > 0); }

  bunkerAt(x: number, z: number): number {
    return this.bunkers.findIndex(({ center, radius }) => Math.hypot(x - center[0], z - center[1]) <= radius);
  }

  /** Press marks into the bunker that holds the end of the last one. Returns the bunker whose vertices changed, or -1. */
  mark(...marks: readonly [SandMark, ...SandMark[]]): number {
    const mark = marks[marks.length - 1]!, index = this.bunkerAt(mark.b[0], mark.b[1]), bunker = this.bunkers[index];
    if (!bunker) return -1;
    bunker.marks.push(...marks);
    if (bunker.marks.length > MAX_MARKS) bunker.marks.splice(0, bunker.marks.length - MAX_MARKS);
    bunker.focus = [(mark.a[0] + mark.b[0]) / 2, (mark.a[1] + mark.b[1]) / 2];
    // The rings reach out from the focus, so it has to lie inside.
    if (Math.hypot(bunker.focus[0] - bunker.center[0], bunker.focus[1] - bunker.center[1]) > bunker.radius * 0.97) bunker.focus = mark.b;
    this.rebuild(index);
    return index;
  }

  /** Rake every bunker smooth. */
  rake(): void {
    this.bunkers.forEach((bunker, i) => {
      if (bunker.marks.length === 0) return;
      bunker.marks.length = 0;
      bunker.focus = bunker.center;
      this.rebuild(i);
    });
  }

  /** Height the sand is drawn at; the turf's height outside a bunker. */
  surfaceAt(x: number, z: number): number {
    const bunker = this.bunkers[this.bunkerAt(x, z)];
    return this.terrain.height(x, z) + (bunker ? SAND_LIFT + this.relief(bunker, x, z) : 0.06);
  }

  /** Metres the marks move the surface: negative in a crater, positive on the ridge around it. */
  private relief(bunker: Bunker, x: number, z: number): number {
    let dip = 0, ridge = 0;
    for (const { a, b, radius, depth, rim } of bunker.marks) {
      const dx = b[0] - a[0], dz = b[1] - a[1], length2 = dx * dx + dz * dz;
      const t = length2 > 0 ? clamp01(((x - a[0]) * dx + (z - a[1]) * dz) / length2) : 0;
      const u = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t) / radius;
      if (u > 2) continue;
      if (u < 1) dip = Math.max(dip, depth * (1 - u * u * u));
      // Thrown sand lies in uneven clods.
      const clods = 0.8 + 0.2 * Math.sin(x * 21 + z * 13) * Math.cos(z * 24 - x * 9);
      ridge = Math.max(ridge, rim * clods * Math.exp(-(((u - 1.14) / 0.27) ** 2)));
    }
    if (dip === 0 && ridge === 0) return 0;
    const inside = bunker.radius - Math.hypot(x - bunker.center[0], z - bunker.center[1]);
    return (ridge * (1 - clamp01(dip / 0.05)) - dip) * clamp01(inside / EDGE_FADE);
  }

  private rebuild(index: number): void {
    const bunker = this.bunkers[index]!, { center, radius, focus } = bunker, stride = this.segments + 1;
    const fx = focus[0] - center[0], fz = focus[1] - center[1], first = index * this.verticesPerBunker, p = this.positions, n = this.normals;
    for (let s = 0; s <= this.segments; s++) {
      const angle = ((s % this.segments) / this.segments) * Math.PI * 2, cos = Math.cos(angle), sin = Math.sin(angle);
      const along = fx * cos + fz * sin, edge = -along + Math.sqrt(Math.max(0, along * along + radius * radius - fx * fx - fz * fz));
      const near = Math.min(FINE_RADIUS, edge * 0.75);
      for (let r = 0; r < this.rings; r++) {
        const reach = r <= this.fine ? near * (r / this.fine) : near + (edge - near) * ((r - this.fine) / (this.rings - 1 - this.fine));
        const x = focus[0] + cos * reach, z = focus[1] + sin * reach, v = first + r * stride + s;
        const moved = bunker.marks.length > 0 ? this.relief(bunker, x, z) : 0;
        p[v * 3] = x;
        p[v * 3 + 1] = this.terrain.height(x, z) + moved + SAND_LIFT;
        p[v * 3 + 2] = z;
        this.uvs[v * 2] = x;
        this.uvs[v * 2 + 1] = z;
        // Damp sand comes up from below; the loose ridge is dry and pale.
        const shade = moved < 0 ? 1 + Math.max(-0.42, moved * 3.2) : 1 + moved * 1.1;
        this.colors[v * 4] = shade;
        this.colors[v * 4 + 1] = shade;
        this.colors[v * 4 + 2] = shade;
        this.colors[v * 4 + 3] = 1;
      }
    }
    // Normals across each vertex's neighbours; the centre ring is one point, so it reads across the ring around it.
    const { segments } = this, quarter = segments / 4;
    for (let s = 0; s <= segments; s++) for (let r = 0; r < this.rings; r++) {
      const at = s % segments, ring = (k: number, turn: number): number => (first + k * stride + ((at + turn + segments) % segments)) * 3;
      const inner = r === 0 ? ring(1, segments / 2) : ring(r - 1, 0), outer = r === 0 ? ring(1, 0) : ring(Math.min(r + 1, this.rings - 1), 0);
      const left = r === 0 ? ring(1, -quarter) : ring(r, -1), right = r === 0 ? ring(1, quarter) : ring(r, 1);
      const ax = p[outer]! - p[inner]!, ay = p[outer + 1]! - p[inner + 1]!, az = p[outer + 2]! - p[inner + 2]!;
      const bx = p[right]! - p[left]!, by = p[right + 1]! - p[left + 1]!, bz = p[right + 2]! - p[left + 2]!;
      const nx = by * az - bz * ay, ny = bz * ax - bx * az, nz = bx * ay - by * ax, k = 1 / (Math.hypot(nx, ny, nz) || 1), o = (first + r * stride + s) * 3;
      n[o] = nx * k;
      n[o + 1] = ny * k;
      n[o + 2] = nz * k;
    }
  }
}

/** The mounted bunker mesh, as far as this file writes to it. */
export interface SandNode {
  updateAttribute?(name: string, update: { readonly array: Float32Array; readonly offset?: number; readonly skipBoundsRefresh?: boolean }): unknown;
}

/** Send one bunker's vertices, or all of them, to the mounted node. */
export function writeSand(sand: BunkerSand, node: SandNode | null | undefined, bunker?: number): void {
  if (!node?.updateAttribute || bunker === -1) return;
  const offset = (bunker ?? 0) * sand.verticesPerBunker, end = bunker === undefined ? sand.positions.length / 3 : offset + sand.verticesPerBunker;
  for (const [name, array, width] of [["position", sand.positions, 3], ["normal", sand.normals, 3], ["uv", sand.uvs, 2], ["color", sand.colors, 4]] as const) {
    node.updateAttribute(name, { array: array.subarray(offset * width, end * width), offset, skipBoundsRefresh: true });
  }
}

type Rgb = readonly [number, number, number];
/** Sand thrown by a ball or a club: ballistic grains and a ragged sheet, no rings or foam. */
export function sandStyle(color: Rgb, gravity: number): SplashStyle {
  const pale = color.map((v) => Math.min(1, v * 1.15)) as unknown as Rgb;
  return { sheet: color, drop: color, foam: pale, sheetAlpha: 0.66, roughness: 0.96, dropSize: [0.018, 0.055], gravity, restSeconds: 2.4 };
}
export function sandBudget(tier: SplashTier): SplashBudget {
  return { ...SPLASH_BUDGETS[tier], drops: { full: 220, small: 90, minimal: 0 }[tier], rings: 0, foam: 0 };
}
