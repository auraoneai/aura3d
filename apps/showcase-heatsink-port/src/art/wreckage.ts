/**
 * Wreckage of a shot-down target or an exploded barrel: hull pieces and glowing splinters that fly on, fall onto the road,
 * bounce and lie there while the craft passes over them. Ballistic pieces, not a solver; they touch nothing in the race.
 * Pooled, seeded, silent when nothing is alive.
 */
import { material, type AuraApp, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import { SettlingDebris, settlingDebrisNode } from "../../../showcase-port-shared/settlingDebris";
import type { SplashTier } from "../../../../examples/shared/liquid-splash";
import type { Track } from "../../../../examples/heatsink-port/track";

export const WRECK_BUDGETS: Readonly<Record<SplashTier, { readonly pieces: number; readonly splinters: number }>> = {
  full: { pieces: 72, splinters: 60 },
  small: { pieces: 30, splinters: 24 },
  minimal: { pieces: 0, splinters: 0 }
};
/** Pieces per wreck at the full tier, and the seconds before the next wreck may glow again (three-flash limit). */
const PER_WRECK = { sentry: 16, heavy: 26, barrel: 12 } as const;
export const WRECK_REARM = 0.5;
/**
 * The wreck stands out on the blue deck by its size and its orange paint, not by brightness: pale pieces flashed 9 times a
 * second where three barrels go up together (WCAG 2.3.1), and the first small dark ones were lost.
 */
const HULL = [0.2, 0.21, 0.25] as const, PAINT = { sentry: [0.5, 0.15, 0.03], heavy: [0.5, 0.21, 0.03], barrel: [0.5, 0.17, 0.03] } as const;
/** Longest side of the few big hull chunks and of the panels around them, metres. A chunk lies well under the craft's 4.3 m hover. */
export const WRECK_SIZE = { sentry: { chunk: [2.2, 3.2], panel: [0.9, 1.9] }, heavy: { chunk: [2.6, 3.7], panel: [1.1, 2.3] }, barrel: { chunk: [1.4, 2.1], panel: [0.7, 1.4] } } as const;
const PIECES_ID = "wreck-pieces", SPLINTERS_ID = "wreck-splinters";

export type WreckKind = keyof typeof PER_WRECK;
export interface Wreckage {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  readonly live: number;
  /** `forward`: unit direction the craft flies along; `speed` its speed, part of which the pieces keep. */
  wreck(kind: WreckKind, at: { readonly x: number; readonly y: number; readonly z: number }, s: number, forward: readonly [number, number], speed: number): void;
  step(dt: number): void;
  clear(): void;
  dispose(): void;
}

export function createWreckage(track: Track, tier: SplashTier, nodesOf: () => Pick<AuraApp["nodes"], "get"> | undefined, reducedMotion: () => boolean = () => false): Wreckage {
  const budget = WRECK_BUDGETS[tier], share = budget.pieces / WRECK_BUDGETS.full.pieces, on = budget.pieces > 0;
  let floor = Infinity;
  for (let i = 0; i < track.n; i++) floor = Math.min(floor, track.py[i]!);

  // Road height under a point: walk the centre line from the nearest recent wreck.
  const anchors = Array.from({ length: 4 }, () => ({ x: 0, z: 0, s: Number.NaN }));
  let nextAnchor = 0;
  const frame = {};
  const groundAt = (x: number, z: number): number | null => {
    let best: (typeof anchors)[number] | undefined, near = Infinity;
    for (const a of anchors) {
      const d = (a.x - x) ** 2 + (a.z - z) ** 2;
      if (!Number.isNaN(a.s) && d < near) { near = d; best = a; }
    }
    if (!best) return null;
    let s = best.s, across = 0, half = 0;
    for (let k = 0; k < 3; k++) {
      const f = track.frame(s, frame), dx = x - f.x, dz = z - f.z;
      s += dx * f.tx + dz * f.tz;
      across = dx * f.rx + dz * f.rz;
      half = f.hw;
    }
    return Math.abs(across) > half ? null : track.smoothGroundY(s, across) + 0.02;
  };
  const pool = (capacity: number, id: string, seed: number) => new SettlingDebris({
    capacity: Math.max(1, capacity), limit: () => capacity, resolve: () => nodesOf()?.get(id), groundAt, lostBelow: floor - 40, seed, reducedMotion
  });
  const pieces = pool(budget.pieces, PIECES_ID, 7411), splinters = pool(budget.splinters, SPLINTERS_ID, 7417);
  pieces.gravity = splinters.gravity = 26;
  let rest = 0;

  return {
    nodes: on ? [
      settlingDebrisNode(PIECES_ID, budget.pieces, material.pbr({ color: "#ffffff", roughness: 0.5, metalness: 0.3 }), false).runtime({ id: PIECES_ID, mutable: true }),
      settlingDebrisNode(SPLINTERS_ID, budget.splinters, material.emissive({ color: "#ffb45c", emissive: "#ff8a2e", emissiveIntensity: 2.2 }), false).runtime({ id: SPLINTERS_ID, mutable: true })
    ] : [],
    get live() { return pieces.live + splinters.live; },
    wreck(kind, at, s, [fx, fz], speed) {
      if (!on) return;
      const anchor = anchors[nextAnchor]!;
      nextAnchor = (nextAnchor + 1) % anchors.length;
      anchor.x = at.x; anchor.z = at.z; anchor.s = s;
      // Barrels go up in threes: a wreck right after another throws a third, or the pile flashes as the craft passes over it.
      const count = Math.max(4, Math.round(PER_WRECK[kind] * share * (rest > 0 ? 1 / 3 : 1))), carry = Math.max(14, speed);
      const point = [at.x, at.y, at.z] as const, direction = [fx, 0.02, fz] as const;
      // Thrown on at most of the craft's own speed: left behind, a wreck would pass the camera while still in the air.
      const fan = (metresPerSecond: number): number => Math.min(0.6, metresPerSecond / carry);
      const { chunk, panel } = WRECK_SIZE[kind], chunks = Math.max(1, Math.round(count * 0.25)), plain = Math.round(count * 0.5);
      pieces.burst({ at: point, count: chunks, direction, speed: [carry * 0.84, carry * 0.96], spread: fan(4), size: chunk, shape: [1, 0.44, 0.62], color: PAINT[kind], seconds: 6 });
      pieces.burst({ at: point, count: plain, direction, speed: [carry * 0.76, carry * 1.0], spread: fan(7), size: panel, shape: [1, 0.3, 0.62], color: HULL, seconds: 6 });
      pieces.burst({ at: point, count: count - chunks - plain, direction, speed: [carry * 0.72, carry * 1.02], spread: fan(8), size: panel, shape: [1, 0.3, 0.7], color: PAINT[kind], seconds: 6 });
      if (rest > 0) return;
      rest = WRECK_REARM;
      splinters.burst({ at: point, count: Math.round(count * 1.2), direction, speed: [carry * 0.7, carry * 1.1], spread: fan(14), size: [0.25, 0.6], shape: [1, 0.16, 0.16], color: [1, 0.8, 0.55], seconds: 1.5 });
    },
    step(dt) {
      if (!on) return;
      rest = Math.max(0, rest - dt);
      pieces.step(dt);
      splinters.step(dt);
    },
    clear() {
      pieces.clear();
      splinters.clear();
      for (const a of anchors) a.s = Number.NaN;
      rest = 0;
    },
    dispose() {
      pieces.dispose();
      splinters.dispose();
    }
  };
}
