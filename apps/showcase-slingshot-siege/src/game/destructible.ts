/**
 * Slingshot Siege — AVBD Structural Destruction Companion (`world.destructible`).
 *
 * Mirrors each level's fortress masonry/timber layout into Aura3D's deterministic
 * Augmented Vertex Block Descent (`world.destructible({ material: "timber" | "brick", ... })`)
 * breakable weld solver. When projectiles smash fortress towers, impact & blast impulses
 * propagate along load-bearing welds and emit secondary fracture shatter events without
 * disturbing Rapier's existing sim scoring or level stability invariants.
 */
import { world, type AuraVec3 } from "@aura3d/engine";
import type { LevelSpec } from "./levels";

export interface DestructibleFractureFeedback {
  readonly anchor: readonly [number, number, number];
  readonly material: "timber" | "brick";
  readonly stressRatio: number;
}

type DestructibleBuilder = ReturnType<typeof world.destructible>;

function mapBlockMaterial(materialId: string): "timber" | "brick" {
  return materialId === "stone" || materialId === "obsidian" ? "brick" : "timber";
}

function yawQuat(yaw = 0): [number, number, number, number] {
  const half = yaw * 0.5;
  return [0, Math.sin(half), 0, Math.cos(half)];
}

export class SiegeDestructibleStructure {
  private builder: DestructibleBuilder | null = null;
  private dominantMaterial: "timber" | "brick" = "timber";
  private seenFractures = 0;

  constructor(level: LevelSpec) {
    this.rebuild(level);
  }

  /** Rebuild the AVBD breakable-weld structure for the active fortress level. */
  rebuild(level: LevelSpec): void {
    this.seenFractures = 0;
    const pieces = level.pieces.slice(0, 32);
    if (pieces.length === 0) {
      this.builder = null;
      return;
    }

    let brickCount = 0;
    const blocks = pieces.map((piece, i) => {
      const mat = mapBlockMaterial(piece.material);
      if (mat === "brick") brickCount += 1;
      const isFoundation = piece.y - piece.hy <= 0.12;
      return {
        id: `siege-avbd-${level.id}-${i}`,
        position: [piece.x, Math.max(piece.hy, piece.y), piece.z] as AuraVec3,
        halfExtents: [Math.max(0.08, piece.hx), Math.max(0.08, piece.hy), Math.max(0.08, piece.hz)] as AuraVec3,
        rotation: yawQuat(piece.yaw ?? 0),
        static: isFoundation,
        material: mat
      };
    });

    this.dominantMaterial = brickCount * 2 >= pieces.length ? "brick" : "timber";
    this.builder = world.destructible({
      name: `siege-fortress-avbd-L${level.id}`,
      material: this.dominantMaterial,
      blocks,
      breakThreshold: 0.85,
      gravity: level.gravity ? [level.gravity[0], level.gravity[1], level.gravity[2]] : [0, -9.81, 0],
      groundY: 0,
      iterations: 6,
      substeps: 1
    });
  }

  /** Drive structural collapse shockwaves into the AVBD weld graph on projectile/blast impacts. */
  applyImpact(at: readonly [number, number, number], strength = 950, radius = 3.2): void {
    const b = this.builder;
    if (!b) return;
    const center: AuraVec3 = [at[0], at[1], at[2]];
    b.applyExplosion(center, radius, strength);
    // Direct localized shear impulse on the nearest dynamic load-bearing block
    let bestIdx = -1;
    let bestDistSq = radius * radius;
    const bodies = b.solver.bodies;
    for (let i = 0; i < bodies.length; i += 1) {
      const body = bodies[i]!;
      if (body.isStatic) continue;
      const dx = body.position[0] - center[0];
      const dy = body.position[1] - center[1];
      const dz = body.position[2] - center[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) {
      b.applyImpulse(bestIdx, [strength * 0.45, strength * 0.12, 0], center);
    }
  }

  /** Advance the AVBD solver and return newly snapped load-bearing weld fracture points. */
  step(dt: number): readonly DestructibleFractureFeedback[] {
    const b = this.builder;
    if (!b || !Number.isFinite(dt) || dt <= 0) return [];
    const stats = b.step(Math.min(dt, 1 / 30));
    if (stats.fracturedThisStep <= 0) return [];

    const events = b.solver.fractureEvents;
    const out: DestructibleFractureFeedback[] = [];
    for (let i = this.seenFractures; i < events.length; i += 1) {
      const ev = events[i]!;
      const bodyMat = b.solver.bodies[ev.bodyA]?.material;
      out.push({
        anchor: [ev.anchorWorld[0], ev.anchorWorld[1], ev.anchorWorld[2]],
        material: bodyMat === "brick" ? "brick" : bodyMat === "timber" ? "timber" : this.dominantMaterial,
        stressRatio: ev.stressRatio
      });
    }
    this.seenFractures = events.length;
    return out;
  }

  get activeWelds(): number {
    return this.builder?.solver.activeWeldCount ?? 0;
  }

  get brokenWelds(): number {
    return this.builder?.solver.brokenWeldCount ?? 0;
  }
}
