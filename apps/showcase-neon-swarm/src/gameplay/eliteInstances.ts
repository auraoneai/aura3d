/**
 * Elite drone presentation: the 96-slot elite pool is drawn by the three generated enemy variants
 * (swarmEnemyBulwark / swarmEnemyNeedle / swarmEnemySplitter), one `instances.model` batch per variant,
 * written every frame through `setInstanceMatrices`. Pure module (no engine import) so the slot
 * assignment and matrices are unit-testable. The simulation and outcome hash never read it.
 *
 * Measured facts (derived GLBs in public/aura-assets, 2026-11-26):
 * - Native size: bulwark 1.00 x 0.82 x 1.00 m, needle 0.72 x 0.23 x 0.57 m, splitter 0.75 x 0.35 x 0.82 m; all
 *   grounded at y = 0 and centred on X/Z.
 * - Forward axis: the needle's nose is its -X tip (cross-section 0.003 m^2 at -X against 0.072 at +X, length along X);
 *   bulwark and splitter are near-symmetric front to back and are declared +Z.
 */
import { ELITE_POOL_CAPACITY, eliteVariantForSlot, ELITE_VARIANTS, type EliteVariant, type PoolTransform } from "./swarm";

export interface EliteVariantSpec {
  /** Uniform world scale on the native GLB so every elite reads about 1.9 m across at the top-down camera. */
  readonly scale: number;
  /** Yaw added to the sim yaw (sim yaw 0 faces +Z) so the model's measured forward axis leads. */
  readonly forwardYaw: number;
  /** Height of the grounded model's base above the floor while hovering. */
  readonly hover: number;
}

export const ELITE_VARIANT_SPECS: Readonly<Record<EliteVariant, EliteVariantSpec>> = {
  bulwark: { scale: 1.9, forwardYaw: 0, hover: 0.3 },
  needle: { scale: 2.6, forwardYaw: Math.PI / 2, hover: 0.55 },
  splitter: { scale: 2.3, forwardYaw: 0, hover: 0.45 }
};

/** Slots per variant batch: slot % 3 picks the variant, so each batch holds a third of the pool. */
export const ELITE_VARIANT_CAPACITY = Math.ceil(ELITE_POOL_CAPACITY / ELITE_VARIANTS.length);

/** Sim elite transforms sit their box centre at y = 0.92; the drawn model keeps the sim's bob on top of its hover. */
const SIM_ELITE_CENTRE_Y = 0.92;
const PARKED_Y = -50;

export interface EliteVariantBatch {
  readonly variant: EliteVariant;
  readonly matrices: Float32Array;
  readonly rgba: Float32Array;
  /** Live instances written this frame (always at least 1: an empty batch draws one parked, zero-size instance). */
  count: number;
}

export function createEliteVariantBatches(): Readonly<Record<EliteVariant, EliteVariantBatch>> {
  const make = (variant: EliteVariant): EliteVariantBatch => ({
    variant,
    matrices: new Float32Array(ELITE_VARIANT_CAPACITY * 16),
    rgba: new Float32Array(ELITE_VARIANT_CAPACITY * 4),
    count: 0
  });
  return { bulwark: make("bulwark"), needle: make("needle"), splitter: make("splitter") };
}

/** Parse `#rrggbb` into linear-ish 0..1 floats (the instance colour path takes sRGB-authored factors). */
export function hexToRgb(hex: string): readonly [number, number, number] {
  const v = Number.parseInt(hex.slice(1, 7), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

function writePose(batch: EliteVariantBatch, x: number, y: number, z: number, yaw: number, s: number, rgb: readonly [number, number, number]): void {
  const i = batch.count;
  const o = i * 16;
  const m = batch.matrices;
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  // Column-major T * Ry(yaw) * S.
  m[o] = c * s; m[o + 1] = 0; m[o + 2] = -sn * s; m[o + 3] = 0;
  m[o + 4] = 0; m[o + 5] = s; m[o + 6] = 0; m[o + 7] = 0;
  m[o + 8] = sn * s; m[o + 9] = 0; m[o + 10] = c * s; m[o + 11] = 0;
  m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
  const r = i * 4;
  batch.rgba[r] = rgb[0]; batch.rgba[r + 1] = rgb[1]; batch.rgba[r + 2] = rgb[2]; batch.rgba[r + 3] = 1;
  batch.count += 1;
}

/**
 * Fill the three batches from the live elite pool. Hidden slots (scale 0, the sim's dead marker) are skipped.
 * `colors` is the sim's per-slot colour (role hue, hit flash or burst telegraph).
 */
export function writeEliteVariantBatches(
  batches: Readonly<Record<EliteVariant, EliteVariantBatch>>,
  transforms: readonly PoolTransform[],
  colors: readonly string[]
): void {
  for (const variant of ELITE_VARIANTS) batches[variant].count = 0;
  for (let slot = 0; slot < transforms.length; slot += 1) {
    const t = transforms[slot]!;
    if (t.scale[0] <= 0) continue;
    const variant = eliteVariantForSlot(slot);
    const batch = batches[variant];
    if (batch.count >= ELITE_VARIANT_CAPACITY) continue;
    const spec = ELITE_VARIANT_SPECS[variant];
    // The sim scales an elite up on hit flash (1.18) and burst (1.14); keep that pulse relative to the base box scale.
    const pulse = t.scale[1] / (1.16 * 0.88);
    const bob = t.position[1] - SIM_ELITE_CENTRE_Y;
    writePose(batch, t.position[0], spec.hover + bob, t.position[2], t.rotation[1] + spec.forwardYaw, spec.scale * Math.max(0.6, pulse), hexToRgb(colors[slot] ?? "#ffffff"));
  }
  for (const variant of ELITE_VARIANTS) {
    const batch = batches[variant];
    if (batch.count === 0) writePose(batch, 0, PARKED_Y, 0, 0, 0.0001, [0, 0, 0]);
  }
}

/** Authored (build-time) parked transforms that size each batch to its capacity. */
export function parkedEliteTransforms(): { position: [number, number, number]; scale: [number, number, number] }[] {
  return Array.from({ length: ELITE_VARIANT_CAPACITY }, () => ({
    position: [0, PARKED_Y, 0] as [number, number, number],
    scale: [0.0001, 0.0001, 0.0001] as [number, number, number]
  }));
}
