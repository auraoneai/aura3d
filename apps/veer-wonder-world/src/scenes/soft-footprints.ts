// Footprints in the soft cloud floors (Lumi Learning Cloud and Starlight Cloud). Each footfall leaves a shallow hollow
// with a puffy raised edge that stays a while, then plumps back up and fades. The prints are pooled meshes laid on the
// floor, not simulated snow: one draw, no mesh rebuilds, no work while nobody has walked. No clock and no chance.

import { geometry, instances, material, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import type { WorldId } from "../types.js";
import type { StagePose, Vec3 } from "./motion.js";

export type FootprintTier = "full" | "mobile" | "off";

export const FOOTPRINT_BUDGETS: Readonly<Record<FootprintTier, { readonly prints: number; readonly segments: number }>> = {
  full: { prints: 72, segments: 28 },
  mobile: { prints: 32, segments: 18 },
  off: { prints: 0, segments: 0 }
};

export function footprintTier(options: { readonly reducedMotion: boolean; readonly mobile: boolean }): FootprintTier {
  if (options.reducedMotion) return "off";
  return options.mobile ? "mobile" : "full";
}

export const FOOTPRINT_ID = "ww-soft-footprints";
export const PRINT_GROW_SEC = 0.35;
export const PRINT_FADE_SEC = 4;
export const PRINT_LIFE_SEC = 16;
/** Tallest point of a print. The tap-target rings lie 0.02 m up and must stay on top. */
export const PRINT_HEIGHT_M = 0.014;
/** Prints stay where the island is flat; further out its mesh starts to swell. */
export const PRINT_REACH_M = 2.6;
/** A foot that comes down this close to its last print does not leave another (dancing on the spot). */
const SAME_PLACE_M = 0.12;

/** Print tint in linear RGB: a deeper shade of each floor. */
const FLOOR_TINT: Partial<Readonly<Record<WorldId, readonly [number, number, number]>>> = {
  "learning-cloud": [0.5, 0.64, 1],
  "starlight-cloud": [0.55, 0.42, 0.84]
};

export function hasSoftFloor(world: WorldId): boolean {
  return FLOOR_TINT[world] !== undefined;
}

export interface FootprintHandle {
  setInstanceMatrices(matrices: Float32Array, count: number, rgba?: Float32Array): unknown;
  setVisible(visible: boolean): unknown;
}

interface Foot {
  readonly x: number;
  readonly z: number;
  readonly halfWidth: number;
  readonly halfLength: number;
  /** Diagonal pairs step together; a two-legged walker alternates. */
  readonly group: 0 | 1;
  lastX: number;
  lastZ: number;
}

interface Walker {
  readonly feet: readonly Foot[];
  y: number;
  falling: boolean;
  next: 0 | 1;
}

export interface WalkerPiece {
  readonly part: string;
  readonly anchorM: Vec3;
}

const ease = (v: number): number => {
  const t = Math.min(1, Math.max(0, v));
  return t * t * (3 - 2 * t);
};

export class SoftFootprints {
  readonly matrices: Float32Array;
  readonly colors: Float32Array;
  private readonly ages: Float32Array;
  private readonly walkers = new Map<string, Walker>();
  private readonly tint: readonly [number, number, number];
  private live = 0;
  private dirty = false;
  private shown = true;

  constructor(readonly tier: FootprintTier, world: WorldId) {
    const { prints } = FOOTPRINT_BUDGETS[tier];
    this.tint = FLOOR_TINT[world] ?? [1, 1, 1];
    this.ages = new Float32Array(prints).fill(Infinity);
    this.matrices = new Float32Array(prints * 16);
    this.colors = new Float32Array(prints * 4);
    for (let i = 0; i < prints; i += 1) this.hide(i);
  }

  get count(): number {
    return this.live;
  }

  /** Registers a character that has feet; anything else is ignored. */
  addWalker(id: string, pieces: readonly WalkerPiece[], heightM: number): void {
    const feet: Foot[] = [];
    const seen = new Set<string>();
    for (const { part, anchorM } of pieces) {
      const paw = part.startsWith("leg");
      if ((!paw && !part.startsWith("foot")) || seen.has(part)) continue;
      seen.add(part);
      feet.push({
        x: anchorM[0],
        z: anchorM[2] + (paw ? 0.014 : 0.055) * heightM,
        halfWidth: (paw ? 0.074 : 0.082) * heightM,
        halfLength: (paw ? 0.08 : 0.118) * heightM,
        group: part === "footL" || part === "legFL" || part === "legBR" ? 0 : 1,
        lastX: Infinity,
        lastZ: Infinity
      });
    }
    if (feet.length > 0) this.walkers.set(id, { feet, y: 0, falling: false, next: 0 });
  }

  /**
   * Reads the pose just drawn. A walk bobs once a step and a hop lands once a hop, so the moment the body stops coming
   * down is a footfall: one foot (or diagonal pair) for a step, every foot for a hop.
   */
  track(id: string, pose: StagePose, hopping: boolean): void {
    const walker = this.walkers.get(id);
    if (!walker) return;
    const y = pose.base[1];
    if (y < walker.y - 1e-4) walker.falling = true;
    else if (walker.falling) {
      walker.falling = false;
      if (Math.min(y, walker.y) < 0.06) {
        this.stamp(walker, pose, hopping);
        walker.next = walker.next === 0 ? 1 : 0;
      }
    }
    walker.y = y;
  }

  /** Grows, holds and fades the prints. Returns at once when there are none. */
  frame(resolve: (id: string) => FootprintHandle | undefined, dt: number): void {
    if (this.live === 0 && !this.dirty) {
      // The scene's first frame (dt 0) draws the parked node once, so its shader compiles behind the veil.
      if (this.shown && dt > 0) this.show(resolve, false);
      return;
    }
    for (let i = 0; i < this.ages.length; i += 1) {
      const before = this.ages[i]!;
      if (before === Infinity) continue;
      const age = (this.ages[i] = before + dt);
      if (age >= PRINT_LIFE_SEC) {
        this.hide(i);
        this.live -= 1;
        this.dirty = true;
      } else if (before < PRINT_GROW_SEC || age > PRINT_LIFE_SEC - PRINT_FADE_SEC) {
        const level = Math.min(ease(age / PRINT_GROW_SEC), ease((PRINT_LIFE_SEC - age) / PRINT_FADE_SEC));
        this.matrices[i * 16 + 5] = Math.max(1e-4, PRINT_HEIGHT_M * level);
        this.colors[i * 4 + 3] = level;
        this.dirty = true;
      }
    }
    if (!this.dirty) return;
    if (!this.shown) this.show(resolve, true);
    resolve(FOOTPRINT_ID)?.setInstanceMatrices(this.matrices, this.ages.length, this.colors);
    this.dirty = false;
  }

  /** Every print gone at once (reduced motion switched on). */
  clear(): void {
    for (let i = 0; i < this.ages.length; i += 1) this.hide(i);
    this.live = 0;
    this.dirty = false;
    this.shown = true;
  }

  private stamp(walker: Walker, pose: StagePose, every: boolean): void {
    const yaw = pose.rotation[1];
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    for (const foot of walker.feet) {
      if (!every && foot.group !== walker.next) continue;
      const x = pose.base[0] + foot.x * cos + foot.z * sin;
      const z = pose.base[2] - foot.x * sin + foot.z * cos;
      if (Math.hypot(x, z) > PRINT_REACH_M || Math.hypot(x - foot.lastX, z - foot.lastZ) < SAME_PLACE_M) continue;
      const i = this.ages.indexOf(Infinity);
      // Full: skip this one, so an older print never blinks out to make room.
      if (i < 0) return;
      foot.lastX = x;
      foot.lastZ = z;
      const o = i * 16;
      const m = this.matrices;
      m[o] = cos * foot.halfWidth; m[o + 1] = 0; m[o + 2] = -sin * foot.halfWidth; m[o + 3] = 0;
      m[o + 4] = 0; m[o + 5] = 1e-4; m[o + 6] = 0; m[o + 7] = 0;
      m[o + 8] = sin * foot.halfLength; m[o + 9] = 0; m[o + 10] = cos * foot.halfLength; m[o + 11] = 0;
      m[o + 12] = x; m[o + 13] = 0.002; m[o + 14] = z; m[o + 15] = 1;
      this.colors.set(this.tint, i * 4);
      this.colors[i * 4 + 3] = 0;
      this.ages[i] = 0;
      this.live += 1;
      this.dirty = true;
    }
  }

  private hide(i: number): void {
    const o = i * 16;
    this.ages[i] = Infinity;
    this.matrices.fill(0, o, o + 16);
    this.matrices[o] = this.matrices[o + 5] = this.matrices[o + 10] = 1e-4;
    this.matrices[o + 13] = -10;
    this.matrices[o + 15] = 1;
    this.colors.fill(0, i * 4, i * 4 + 4);
  }

  private show(resolve: (id: string) => FootprintHandle | undefined, on: boolean): void {
    this.shown = on;
    const node = resolve(FOOTPRINT_ID);
    if (!on) node?.setInstanceMatrices(this.matrices, this.ages.length, this.colors);
    node?.setVisible(on);
  }
}

/**
 * One print, radius 1 and height 1: a hollow, a round puffy edge and a skirt that runs out flat on the floor. The
 * hollow is shaded and the edge light, so it reads as pressed in although the floor under it is solid.
 */
function printGeometry(segments: number) {
  // radius, height, shade, alpha
  const profile = [[0.34, 0.12, 0.62, 0.8], [0.6, 0.2, 0.7, 0.8], [0.74, 0.8, 0.98, 0.8], [0.82, 1, 1.15, 0.75], [0.9, 0.7, 1.1, 0.5], [1, 0, 1, 0]] as const;
  const positions: number[] = [0, 0.1, 0];
  const colors: number[] = [0.6, 0.6, 0.6, 0.8];
  const indices: number[] = [];
  profile.forEach(([radius, height, shade, alpha], ring) => {
    for (let s = 0; s < segments; s += 1) {
      const a = (s / segments) * Math.PI * 2;
      const next = (s + 1) % segments;
      positions.push(Math.cos(a) * radius, height, Math.sin(a) * radius);
      colors.push(shade, shade, shade, alpha);
      if (ring === 0) indices.push(0, 1 + next, 1 + s);
      else {
        const inner = 1 + (ring - 1) * segments;
        const outer = inner + segments;
        indices.push(inner + s, inner + next, outer + s, inner + next, outer + next, outer + s);
      }
    }
  });
  // Lit as if the edge were as deep as it looks: the mesh is squashed flat, its slopes are not.
  const normals: number[] = [0, 1, 0];
  profile.forEach(([radius, height], ring) => {
    const [r0, h0] = ring === 0 ? [0, 0.1] : profile[ring - 1]!;
    const [r1, h1] = profile[ring + 1] ?? [radius + 0.1, height];
    const slope = (0.3 * (h1 - h0)) / (r1 - r0);
    const length = Math.hypot(slope, 1);
    for (let s = 0; s < segments; s += 1) {
      const a = (s / segments) * Math.PI * 2;
      normals.push((-slope * Math.cos(a)) / length, 1 / length, (-slope * Math.sin(a)) / length);
    }
  });
  return geometry.define({ positions, normals, colors, indices });
}

export function buildFootprintNodes(tier: FootprintTier): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const { prints, segments } = FOOTPRINT_BUDGETS[tier];
  if (prints === 0) return [];
  return [
    instances
      .custom(printGeometry(segments), {
        name: FOOTPRINT_ID,
        material: material.pbr({ color: "#FFFFFF", vertexColors: "on", roughness: 0.86, metallic: 0, alphaMode: "blend", opacity: 0.99, depthWrite: false }),
        transforms: Array.from({ length: prints }, () => ({ position: [0, -10, 0] as const, scale: 1e-4 })),
        colors: Array.from({ length: prints }, () => "#FFFFFF"),
        castShadow: false,
        receiveShadow: true,
        frustumCulled: false
      })
      .runtime({ id: FOOTPRINT_ID, tags: ["footprints"], mutable: true })
  ];
}
