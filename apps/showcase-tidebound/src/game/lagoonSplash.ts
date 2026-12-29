/**
 * What moving things do to the lagoon: thrown water where something lands, a foam wake behind the skiff and behind a
 * hooked fish, and kicked-up wash where the angler runs along the water's edge. Computed motion, not a fluid solver; see
 * examples/shared/liquid-splash.ts. Reads the state only.
 */
import { SPLASH_BUDGETS, WATER_STYLE, createSplashRuntime, type SplashBudget, type SplashField, type SplashRuntime, type SplashTier } from "../../../../examples/shared/liquid-splash.js";
import { DEFAULT_SEED, WORLD, type SimEvent, type SimState } from "./contract.js";

export const LAGOON_SPLASH_ID = "lagoon-throw";

/** The camera hangs 34 m away, so drops are larger than life; the wake needs more foam than one splash. */
const FOAM: Readonly<Record<SplashTier, number>> = { full: 120, small: 48, minimal: SPLASH_BUDGETS.minimal.foam };
export const lagoonBudget = (tier: SplashTier): SplashBudget => ({ ...SPLASH_BUDGETS[tier], foam: FOAM[tier] });

/**
 * The water, or the home island's beach where that is higher, so wash on the sand is not drawn under it. The beach
 * follows `islandGeometry` in art.ts: 0.21 m up at 0.95 of the radius, 0.055 m at 1.04, with the same uneven outline.
 */
export function wetSurface(waterAt: (x: number, z: number) => number): (x: number, z: number) => number {
  const { home } = WORLD;
  return (x, z) => {
    const water = waterAt(x, z), ex = (x - home.x) / home.rx, ez = (z - home.z) / home.rz, out = Math.hypot(ex, ez);
    if (out > 1.12) return water;
    const angle = Math.atan2(ez, ex), uneven = 1 + Math.sin(angle * 3 + DEFAULT_SEED) * 0.035 + Math.sin(angle * 7 + DEFAULT_SEED * 0.7) * 0.02;
    const slope = Math.max(0, out / uneven - 0.95) / 0.09;
    return slope > 1 ? water : Math.max(water, 0.21 - 0.155 * slope);
  };
}

export function createLagoonSplash(tier: SplashTier, waterAt: (x: number, z: number) => number): SplashRuntime {
  return createSplashRuntime({ id: LAGOON_SPLASH_ID, tier, budget: { foam: FOAM[tier] }, style: { ...WATER_STYLE, sheetAlpha: 0.8, dropSize: [0.09, 0.22] }, heightAt: waterAt });
}

/** How hard each event hits the water; events that are not listed do not. */
const STRENGTH: Partial<Record<SimEvent, number>> = {
  splash: 0.7, dip: 0.25, tap: 0.25, hook: 1.1, miss: 0.4, jump: 1.3, "jump-land": 2, catch: 1.6, bump: 1.2, board: 0.5, disembark: 0.5
};

export function eventStrength(event: SimEvent): number { return STRENGTH[event] ?? 0; }

/** Metres between two pairs of foam patches in a wake. */
const WAKE_SPACING = 0.42;
const BOW = 1.6;
/** Share of the island's radius from which waves run up over the angler's feet. The sim lets nobody go further out than 0.975. */
const WASH = 0.93;
const STRIDE = 0.85;

/** Continuous marks. One instance per rig; `reset` with the run. */
export class LagoonWake {
  private boat = 0;
  private fish = 0;
  private steps = 0;
  private side = 1;
  private lastX = NaN;
  private lastZ = NaN;

  constructor(private readonly field: SplashField, private readonly waterAt: (x: number, z: number) => number) {}

  reset(): void {
    this.boat = this.fish = this.steps = 0;
    this.side = 1;
    this.lastX = this.lastZ = NaN;
  }

  update(state: SimState, dt: number): void {
    // The lowest tier keeps to the splashes themselves.
    if (this.field.budget.sheets === 0 || dt <= 0) return;
    this.skiff(state, dt);
    this.hooked(state);
    this.shore(state, dt);
  }

  private skiff({ boat }: SimState, dt: number): void {
    const speed = Math.abs(boat.speed);
    if (speed < 0.5) { this.boat = 0; return; }
    this.boat += speed * dt;
    if (this.boat < WAKE_SPACING) return;
    this.boat %= WAKE_SPACING;
    const sign = boat.speed < 0 ? -1 : 1, dx = Math.cos(boat.heading) * sign, dz = Math.sin(boat.heading) * sign, { field } = this;
    for (let side = -1; side <= 1; side += 2) {
      const sx = -dz * side, sz = dx * side, wx = boat.x - dx * BOW + sx * 0.45, wz = boat.z - dz * BOW + sz * 0.45;
      field.addFoam(wx, this.waterAt(wx, wz), wz, sx * 0.14 * speed, sz * 0.14 * speed, 0.16 + 0.03 * speed, 1.6 + 0.25 * speed);
      if (speed < 2.4) continue;
      const bx = boat.x + dx * BOW * 0.85 + sx * 0.4, bz = boat.z + dz * BOW * 0.85 + sz * 0.4, lift = 0.9 + 0.32 * speed;
      field.addDrop(bx, this.waterAt(bx, bz) + 0.05, bz, dx * speed * 0.5 + sx * 1.5, lift, dz * speed * 0.5 + sz * 1.5, 0.11, 0, 0);
      field.addDrop(bx, this.waterAt(bx, bz) + 0.05, bz, dx * speed * 0.35 + sx * 2.1, lift * 0.7, dz * speed * 0.35 + sz * 2.1, 0.08, 0, 0);
    }
  }

  /** A fish on the line drags foam and slaps the surface. */
  private hooked({ fish, phase }: SimState): void {
    if (phase !== "hooked" && phase !== "landing") { this.lastX = NaN; return; }
    if (Number.isNaN(this.lastX)) { this.lastX = fish.x; this.lastZ = fish.z; this.fish = 0; return; }
    const dx = fish.x - this.lastX, dz = fish.z - this.lastZ, moved = Math.hypot(dx, dz);
    if (moved < WAKE_SPACING * 0.7) return;
    this.lastX = fish.x;
    this.lastZ = fish.z;
    // A jump of the state (restart, new fish) is not a swim.
    if (moved > 3) return;
    const y = this.waterAt(fish.x, fish.z), { field } = this;
    this.side = -this.side;
    field.addFoam(fish.x, y, fish.z, (-dz / moved) * this.side * 0.5, (dx / moved) * this.side * 0.5, 0.2, 1.8);
    if (++this.fish % 4 === 0) field.throwUp({ x: fish.x, y, z: fish.z, strength: 0.4, radius: 0.18, pushX: (dx / moved) * 0.8, pushZ: (dz / moved) * 0.8, sheet: false });
  }

  private shore({ mode, player }: SimState, dt: number): void {
    const speed = Math.hypot(player.vx, player.vz), { home } = WORLD, ex = (player.x - home.x) / home.rx, ez = (player.z - home.z) / home.rz, out = Math.hypot(ex, ez);
    // The dock leads out over the water: its planks are higher than the beach.
    if (mode !== "foot" || speed < 0.6 || out < WASH || player.y > WORLD.groundY + 0.15) { this.steps = STRIDE; return; }
    this.steps += speed * dt;
    if (this.steps < STRIDE) return;
    this.steps %= STRIDE;
    this.side = -this.side;
    const x = player.x + (ex / out) * 0.35, z = player.z + (ez / out) * 0.35, y = this.waterAt(x, z);
    this.field.throwUp({ x, y, z, strength: 0.22 + 0.06 * speed, radius: 0.14, pushX: player.vx * 0.3 + (ex / out) * 0.5, pushZ: player.vz * 0.3 + (ez / out) * 0.5, arc: 2.6 });
  }
}
