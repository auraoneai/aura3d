/**
 * What the fight does to the ground: water thrown up by wading feet and by arrows that land in the river, foam that
 * drifts along the river's edge, and clods and dust where shots, landings and the fiend's slams hit earth.
 *
 * Computed motion, not a simulation: free-fall arcs, rings and foam patches (examples/shared/liquid-splash.ts), and
 * pieces that bounce and settle (settlingDebris.ts). Reads the game state and never writes it; its random numbers are
 * its own. One instance belongs to one act's scene and is dropped with it.
 */
import { geometry, material, type AuraApp, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import { PuffPool, puffGeometry, puffSpec } from "../../../../examples/shared/ground-fx";
import { SPLASH_BUDGETS, WATER_STYLE, createSplashRuntime, detectSplashTier, type SplashBudget, type SplashRuntime, type SplashTier } from "../../../../examples/shared/liquid-splash";
import { SettlingDebris, settlingDebrisNode } from "../../../showcase-port-shared/settlingDebris";
import type { EmberbowSim, SimEvent } from "../sim";
import { VALLEY_WATER_Y, terrainHeight, valleyHeight, valleyRiverCenterX, valleyRiverHalfWidth, type ActId } from "../terrain";

export const CLODS_ID = "ramayan-clods", DUST_ID = "ramayan-dust", RIVER_ID = "ramayan-river-throw";

export interface GroundFxBudget {
  readonly splash: SplashBudget;
  readonly clods: number;
  readonly puffs: number;
}

export const GROUND_FX_BUDGETS: Readonly<Record<SplashTier, GroundFxBudget>> = {
  full: { splash: { ...SPLASH_BUDGETS.full, sheets: 4, drops: 160, foam: 200 }, clods: 180, puffs: 40 },
  small: { splash: { ...SPLASH_BUDGETS.small, sheets: 2, foam: 80 }, clods: 72, puffs: 16 },
  minimal: { splash: SPLASH_BUDGETS.minimal, clods: 0, puffs: 0 }
};

type Rgb = readonly [number, number, number];
/** Linear colours: clods as the act's soil is painted, dust as it looks in the act's light. */
const SOIL: Readonly<Record<Exclude<ActId, "flight">, { readonly clod: Rgb; readonly dust: Rgb }>> = {
  valley: { clod: [0.27, 0.155, 0.066], dust: [0.5, 0.36, 0.2] },
  forest: { clod: [0.15, 0.105, 0.064], dust: [0.2, 0.19, 0.14] },
  crag: { clod: [0.3, 0.13, 0.13], dust: [0.5, 0.29, 0.27] }
};
const TURF: Rgb = [0.075, 0.2, 0.03];

/** The river is a blended surface: foam and sheets must be drawn after it, whatever their distance. */
const OVER_WATER = 2;
/** Rides on the swell of the drawn river (at most 0.043 m high). */
const SURFACE_Y = VALLEY_WATER_Y + 0.03;
/** The river's drift, as its foam pattern moves. */
const FLOW_Z = 0.72;
/** Metres between foam patches behind a wader, seconds between patches at the river's edge. */
const WAKE_SPACING = 0.32, EDGE_SECONDS = 0.1, EDGE_RANGE = 24;
/** Arrows, spears and boulders that can be in the air at once. */
const TRACKED = 48;

/** Water depth at a point of the valley; negative on land. */
export const riverDepth = (x: number, z: number): number => VALLEY_WATER_Y - valleyHeight(x, z);

/** Points in ankle-deep water along both banks, where foam gathers. */
export function riverEdge(): readonly (readonly [number, number])[] {
  const points: [number, number][] = [];
  for (let z = -40; z <= 40; z += 0.9) {
    const centre = valleyRiverCenterX(z), reach = valleyRiverHalfWidth(z) + 1;
    for (const side of [-1, 1]) {
      // From the bank inwards to the first wet spot.
      for (let d = reach; d > 0.5; d -= 0.15) {
        const depth = riverDepth(centre + side * d, z);
        if (depth < 0.03) continue;
        if (depth < 0.2) points.push([centre + side * d, z]);
        break;
      }
    }
  }
  return points;
}

/** The node drawn after blended water, except the opaque drops. */
function overWater(node: AuraNodeBuilder<AuraSceneNode>, order: number): AuraNodeBuilder<AuraSceneNode> | AuraSceneNode {
  const spec = node.toJSON() as AuraSceneNode & { readonly runtime?: { readonly id?: string } };
  return spec.runtime?.id?.endsWith("-beads") ? node : ({ ...spec, renderOrder: order } as AuraSceneNode);
}

/** Inside `clear` metres of the camera a clod shrinks, and at `gone` it is not drawn: a clod at the lens fills the view. */
export const LENS_CLEAR = { clear: 6, gone: 1.5 } as const;
type DebrisNode = { setInstanceMatrices(matrices: Float32Array, count: number, rgba?: Float32Array): unknown; setVisible(visible: boolean): unknown };

/** Passes the debris matrices on with the pieces near the camera made smaller. One buffer, filled in place. */
export class LensShrink implements DebrisNode {
  readonly matrices: Float32Array;
  readonly eye: [number, number, number] = [0, 0, 0];
  private node: DebrisNode | undefined;

  constructor(capacity: number, private readonly range: { readonly clear: number; readonly gone: number } = LENS_CLEAR) { this.matrices = new Float32Array(capacity * 16); }

  look(app: { readonly camera?: { presented?(): { readonly position: readonly number[] } } | null }): void {
    const at = app.camera?.presented?.().position;
    if (at) this.lookFrom(at);
  }
  lookFrom(at: readonly number[]): void { this.eye[0] = at[0]!; this.eye[1] = at[1]!; this.eye[2] = at[2]!; }

  wrap(node: DebrisNode | undefined): DebrisNode | undefined { this.node = node; return node ? this : undefined; }

  setInstanceMatrices(source: Float32Array, count: number, rgba?: Float32Array): unknown {
    const m = this.matrices, [ex, ey, ez] = this.eye;
    m.set(source.subarray(0, count * 16));
    for (let i = 0; i < count; i++) {
      const o = i * 16, away = Math.hypot(m[o + 12]! - ex, m[o + 13]! - ey, m[o + 14]! - ez);
      if (away >= this.range.clear) continue;
      const k = Math.max(1e-4, (away - this.range.gone) / (this.range.clear - this.range.gone));
      for (const j of [0, 1, 2, 4, 5, 6, 8, 9, 10]) m[o + j] = m[o + j]! * k;
    }
    return this.node?.setInstanceMatrices(m, count, rgba);
  }

  setVisible(visible: boolean): unknown { return this.node?.setVisible(visible); }
}

/**
 * The same for thrown water: the camera follows the hero through his own splashes. They rise about 5 m ahead of it, at full
 * size, and are gone before it reaches them.
 */
export const WATER_CLEAR = { clear: 5, gone: 3 } as const;
type WaterNode = DebrisNode & { setPosition(x: number, y: number, z: number): unknown; updateAttribute?(name: string, update: { readonly array: Float32Array; readonly skipBoundsRefresh?: boolean }): unknown };

/** One node of the splash runtime: its instances shrink near the camera, and a sheet turns clear where it comes near. */
class WaterAtLens implements WaterNode {
  readonly shrink: LensShrink;
  private readonly at: [number, number, number] = [0, 0, 0];
  private points: Float32Array | undefined;
  private colors: Float32Array | undefined;

  constructor(readonly node: WaterNode, capacity: number, private readonly eye: readonly number[]) {
    this.shrink = new LensShrink(capacity, WATER_CLEAR);
    this.shrink.wrap(node);
  }

  setInstanceMatrices(matrices: Float32Array, count: number, rgba?: Float32Array): unknown {
    this.shrink.lookFrom(this.eye);
    return this.shrink.setInstanceMatrices(matrices, count, rgba);
  }
  setVisible(visible: boolean): unknown { return this.node.setVisible(visible); }
  setPosition(x: number, y: number, z: number): unknown { this.at[0] = x; this.at[1] = y; this.at[2] = z; return this.node.setPosition(x, y, z); }

  /** The runtime sends a sheet's place and points before its colours (rgba). */
  updateAttribute(name: string, update: { readonly array: Float32Array; readonly skipBoundsRefresh?: boolean }): unknown {
    if (name === "position") this.points = update.array;
    if (name !== "color" || !this.points) return this.node.updateAttribute?.(name, update);
    const { points, at, eye } = this, out = this.colors ??= new Float32Array(update.array.length);
    out.set(update.array);
    for (let i = 0; i * 4 < out.length; i++) {
      const away = Math.hypot(at[0] + points[i * 3]! - eye[0]!, at[1] + points[i * 3 + 1]! - eye[1]!, at[2] + points[i * 3 + 2]! - eye[2]!);
      if (away < WATER_CLEAR.clear) out[i * 4 + 3] = out[i * 4 + 3]! * Math.max(0, (away - WATER_CLEAR.gone) / (WATER_CLEAR.clear - WATER_CLEAR.gone));
    }
    return this.node.updateAttribute?.(name, { ...update, array: out });
  }
}

export interface GroundFx {
  readonly nodes: readonly (AuraNodeBuilder<AuraSceneNode> | AuraSceneNode)[];
  readonly debris: SettlingDebris;
  readonly dust: PuffPool;
  readonly river: SplashRuntime | undefined;
  /** Events of one simulation step, while this act is still the mounted one. */
  events(app: AuraApp, sim: EmberbowSim, events: readonly SimEvent[]): void;
  frame(app: AuraApp, sim: EmberbowSim, dt: number): void;
  /** Clears the ground after a restart. */
  reset(): void;
}

export function createGroundFx(act: ActId, tier: SplashTier = detectSplashTier(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches)): GroundFx | undefined {
  // Nothing in the canyon flight touches the ground.
  if (act === "flight") return undefined;
  const budget = GROUND_FX_BUDGETS[tier], soil = SOIL[act], wet = act === "valley";
  const groundAt = (x: number, z: number): number => terrainHeight(act, x, z);
  let mounted: AuraApp | undefined;

  const lens = new LensShrink(budget.clods);
  const debris = new SettlingDebris({ capacity: budget.clods, resolve: () => lens.wrap(mounted?.nodes.get(CLODS_ID)), groundAt, seed: 64105 });
  debris.gravity = 14;
  const dust = new PuffPool(budget.puffs, 0.35, 2.2);
  const nodes: (AuraNodeBuilder<AuraSceneNode> | AuraSceneNode)[] = [];
  if (budget.clods > 0) {
    nodes.push(settlingDebrisNode(CLODS_ID, budget.clods, material.pbr({ name: "thrown earth", color: "#ffffff", roughness: 0.95, metalness: 0 }), tier === "full").runtime({ id: CLODS_ID, mutable: true }));
    nodes.push(geometry.custom(puffGeometry(dust), { name: "thrown dust", material: material.custom(puffSpec(soil.dust)), castShadow: false, receiveShadow: false, frustumCulled: false, renderOrder: OVER_WATER }).runtime({ id: DUST_ID, mutable: true }));
  }
  const river = wet ? createSplashRuntime({
    id: RIVER_ID, tier, budget: budget.splash, style: { ...WATER_STYLE, sheetAlpha: 0.78, dropSize: [0.05, 0.13] },
    heightAt: (x, z) => Math.max(SURFACE_Y, valleyHeight(x, z))
  }) : undefined;
  // The drops are opaque and sort themselves.
  for (const node of river?.nodes ?? []) nodes.push(overWater(node, OVER_WATER));
  const edge = river && tier !== "minimal" ? riverEdge() : [];
  // The splash runtime asks for its nodes here. A wrapper lives as long as its node, so a new scene is still noticed.
  const wrapped = new Map<string, WaterAtLens>(), most = Math.max(budget.splash.drops, budget.splash.foam, budget.splash.rings);
  const waterNodes = {
    get(id: string): WaterAtLens | undefined {
      const node = mounted?.nodes.get(id) as unknown as WaterNode | undefined, known = wrapped.get(id);
      if (!node || known?.node === node) return node ? known : undefined;
      const fresh = new WaterAtLens(node, id.includes("-sheet-") ? 0 : most, lens.eye);
      wrapped.set(id, fresh);
      return fresh;
    }
  } as unknown as Pick<AuraApp["nodes"], "get">;

  let seed = 1;
  const random = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const flying = new Int32Array(TRACKED);
  let airborne = 0, stride = 0, side = 1, wake = 0, edgeClock = 0, edgeNext = 0, fall = 0, grounded = true, dustShown = true;

  /** `power` 1 is an arrow, 3 the fiend's club. */
  const hitEarth = (x: number, z: number, power: number, dirX: number, dirZ: number): void => {
    if (budget.clods === 0) return;
    const y = groundAt(x, z) + 0.06, big = power > 1.5, count = Math.round((big ? 22 : 20) * power);
    debris.burst({ at: [x, y, z], count, direction: [dirX * 0.35, 1, dirZ * 0.35], speed: [2.2 + power * 0.7, 3.6 + power * 1.3], spread: big ? 1 : 0.62, size: [0.12 + power * 0.03, 0.24 + power * 0.07], shape: [1, 0.62, 0.8], color: soil.clod, seconds: 7 });
    if (wet) debris.burst({ at: [x, y, z], count: 6, direction: [dirX * 0.3, 1, dirZ * 0.3], speed: [2, 3.6], spread: 0.7, size: [0.16, 0.3], shape: [1, 0.3, 0.7], color: TURF, seconds: 7 });
    for (let i = 0, n = Math.round(3 + power * 3); i < n; i++) {
      const angle = (i / n) * Math.PI * 2 + random(), out = (0.5 + random()) * power * 0.8;
      dust.emit(x + Math.cos(angle) * 0.15 * power, y + 0.15, z + Math.sin(angle) * 0.15 * power, Math.cos(angle) * out, 0.9 + random() * 0.7, Math.sin(angle) * out, 0.55 * power, 1.3 + power * 0.6, 0.9 + random() * 0.5, 0.5);
    }
  };
  const hitWater = (x: number, z: number, strength: number, pushX = 0, pushZ = 0): void =>
    river?.field.throwUp({ x, y: SURFACE_Y, z, strength, pushX, pushZ, flowZ: FLOW_Z });
  const hit = (x: number, z: number, power: number, vx: number, vz: number): void => {
    const speed = Math.hypot(vx, vz) || 1;
    if (river && riverDepth(x, z) > 0) hitWater(x, z, 0.55 + 0.45 * power, (vx / speed) * 0.6, (vz / speed) * 0.6);
    // Earth jumps back towards the shooter.
    else hitEarth(x, z, power, -vx / speed, -vz / speed);
  };

  /** A projectile that stopped at ground height since the last frame has hit the ground. */
  const landings = (sim: EmberbowSim): void => {
    for (const shot of sim.projectiles) {
      if (shot.active || airborne === 0) continue;
      for (let i = 0; i < airborne; i++) {
        if (flying[i] !== shot.id) continue;
        // A fire arrow's blast comes as an event.
        if (shot.kind !== "fire" && shot.y <= groundAt(shot.x, shot.z) + 0.05) hit(shot.x, shot.z, shot.kind === "boulder" ? 2 : 1, shot.vx, shot.vz);
        break;
      }
    }
    airborne = 0;
    for (const shot of sim.projectiles) if (shot.active && airborne < TRACKED) flying[airborne++] = shot.id;
  };

  const feet = (sim: EmberbowSim, dt: number): void => {
    const p = sim.player, speed = p.speedPlanar, depth = wet ? riverDepth(p.x, p.z) : -1;
    const landed = p.grounded && !grounded && fall < -5;
    if (landed) {
      if (depth > 0) hitWater(p.x, p.z, 1.6, p.vx * 0.2, p.vz * 0.2);
      else hitEarth(p.x + Math.sin(p.yaw) * 0.5, p.z + Math.cos(p.yaw) * 0.5, 0.7, 0, 0);
    }
    grounded = p.grounded;
    fall = p.vy;
    const step = Math.floor(p.stridePhase / Math.PI), stepped = step !== stride;
    stride = step;
    if (!p.grounded || speed < 1.2) { wake = 0; return; }
    const dx = p.vx / speed, dz = p.vz / speed;
    if (depth > -0.06 && river) {
      const pace = Math.min(1, speed / 9);
      if (stepped) {
        side = -side;
        // Ahead of the leading foot, where the chase camera sees it past the hero.
        river.field.throwUp({
          x: p.x + dx * 0.55 - dz * side * 0.3, y: SURFACE_Y, z: p.z + dz * 0.55 + dx * side * 0.3, strength: 0.75 + 0.5 * pace, radius: 0.28,
          pushX: p.vx * 0.3 - dz * side * 0.9, pushZ: p.vz * 0.3 + dx * side * 0.9, arc: 3.6, flowZ: FLOW_Z
        });
      }
      wake += speed * dt;
      if (wake >= WAKE_SPACING) {
        wake %= WAKE_SPACING;
        for (let s = -1; s <= 1; s += 2) river.field.addFoam(p.x - dz * s * 0.35, SURFACE_Y, p.z + dx * s * 0.35, -dz * s * 1.1, dx * s * 1.1, 0.42 + 0.24 * random(), 3.2 + random(), 0, FLOW_Z);
      }
    } else if (stepped && speed > 6 && budget.puffs > 0) {
      dust.emit(p.x, groundAt(p.x, p.z) + 0.1, p.z, dx * 1.2 + random() - 0.5, 0.5, dz * 1.2 + random() - 0.5, 0.25, 0.95, 0.75, 0.3);
    }
  };

  const riverbank = ({ player }: EmberbowSim, dt: number): void => {
    if (!river || edge.length === 0) return;
    edgeClock += dt;
    if (edgeClock < EDGE_SECONDS) return;
    edgeClock = Math.min(edgeClock - EDGE_SECONDS, EDGE_SECONDS);
    // One patch at the next point near the hero; far from the river the search ends without one.
    for (let tries = 0; tries < edge.length; tries++) {
      edgeNext = (edgeNext + 7) % edge.length;
      const [x, z] = edge[edgeNext]!;
      if (Math.hypot(x - player.x, z - player.z) > EDGE_RANGE) continue;
      river.field.addFoam(x, SURFACE_Y, z, 0, 0, 0.26 + 0.24 * random(), 3 + 1.5 * random(), 0, FLOW_Z * 0.6);
      return;
    }
  };

  return {
    nodes, debris, dust, river,
    events(app, sim, events) {
      mounted = app;
      for (const event of events) {
        if (event.kind === "bossSlam") hitEarth(event.x, event.z, 3, 0, 0);
        else if (event.kind === "fireBlast" && event.y - groundAt(event.x, event.z) < 1.6) hit(event.x, event.z, 1.8, 0, 0);
      }
      landings(sim);
    },
    frame(app, sim, dt) {
      mounted = app;
      lens.look(app);
      if (dt > 0) { feet(sim, dt); riverbank(sim, dt); }
      debris.step(dt);
      river?.frame(waterNodes, dt);
      if (budget.puffs === 0) return;
      const moved = dust.step(Math.min(dt, 0.05)), node = moved || dustShown !== dust.active ? app.nodes.get(DUST_ID) : undefined;
      if (moved) {
        node?.updateAttribute?.("position", { array: dust.positions, skipBoundsRefresh: true });
        node?.updateAttribute?.("normal", { array: dust.normals, skipBoundsRefresh: true });
      }
      if (node && dustShown !== dust.active) node.setVisible(dustShown = dust.active);
    },
    reset() {
      debris.clear();
      dust.clear();
      river?.field.clear();
      airborne = stride = wake = edgeClock = edgeNext = fall = 0;
      side = 1;
      grounded = true;
    }
  };
}
