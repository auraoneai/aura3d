/**
 * Water thrown up by tyres on a wet street: a fan of water, drops, rings and foam where a front tyre runs into a puddle,
 * and a low mist that hangs behind the rear tyres. Used by Grid Dispatch and Gridlock Courier.
 *
 * Computed motion, not a fluid solver: the fan and drops are free-fall paths (examples/shared/liquid-splash.ts), the mist
 * is ballistic puffs with drag (examples/shared/ground-fx.ts). It reads vehicle poses and writes nothing back, and has its
 * own seed. All storage is allocated once; on a dry road or with nothing in the air a frame returns at once.
 */
import { geometry, material, type AuraApp, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { PuffPool, puffGeometry, puffSpec } from "../../../examples/shared/ground-fx";
import { createWaterFan, fanTint, type WaterFan } from "./waterFan";
import { createSplashRuntime, WATER_STYLE, type SplashBudget, type SplashStyle, type SplashTier } from "../../../examples/shared/liquid-splash";

type Nodes = Pick<AuraApp["nodes"], "get">;
type Handle = NonNullable<ReturnType<Nodes["get"]>>;

/** Mist puffs and splash pools per tier. `minimal` (Low quality, reduced motion) keeps two rings and a little foam. */
export const SPRAY_BUDGETS: Readonly<Record<SplashTier, { readonly puffs: number; readonly splash: Partial<SplashBudget> }>> = {
  full: { puffs: 84, splash: { sheets: 4, columns: 24, rows: 6, drops: 150, rings: 12, foam: 48 } },
  small: { puffs: 40, splash: { sheets: 2, columns: 18, rows: 5, drops: 60, rings: 8, foam: 24 } },
  minimal: { puffs: 0, splash: { rings: 2, foam: 8 } }
};

/** Speeds in m/s: mist starts at `mist`, a puddle is only thrown up from `splash`. */
export const SPRAY_SPEED = { mist: 5, splash: 4 } as const;
/** Share of the vehicle's speed built into a splash; anything above it (`splashCarry`) moves the thrown sheet as a whole. */
const SPLASH_CARRY = 0.3;
/** Where a sheet of `SplashField.sheets` keeps its origin, push and heading (liquid-splash.ts). */
const SHEET = { x: 0, z: 2, pushX: 6, pushZ: 7, heading: 8 } as const;
/** Puffs a second behind one vehicle at full mist. */
const PUFFS_PER_SECOND = 34;
/** A vehicle that moved further than this in a frame was placed, not driven. */
const JUMP_METRES = 8;

export interface RoadSprayOptions {
  readonly id: string;
  readonly tier: SplashTier;
  /** Vehicle slots: the most vehicles passed to `vehicle` in a frame. */
  readonly vehicles: number;
  /** True where a point of the street (world metres) lies in standing water. */
  readonly inPuddle: (x: number, z: number) => boolean;
  /** Linear colour of the mist in the scene's light. */
  readonly mist: readonly [number, number, number];
  /** Share of the vehicle's speed the mist keeps, on top of the usual 0.22 to 0.38. A fast car needs more, or its mist streams straight at the chase camera. Default 0. */
  readonly drag?: number;
  /** Seconds before the same vehicle can throw another puddle. Default 0.3. */
  readonly rearm?: number;
  /** Size and density of the mist, height of a splash, and how much more mist rises while a tyre is in a puddle. Default 1 each. */
  readonly mistSize?: number;
  readonly mistDensity?: number;
  readonly splashSize?: number;
  readonly puddleMist?: number;
  /** Share of the vehicle's speed a splash keeps. Default 0.3. More keeps it beside the car instead of sweeping past the camera. */
  readonly splashCarry?: number;
  /** Draws the water fan as soft, see-through streaks and drops (waterFan.ts) instead of the splash system's lit sheet. Default false. */
  readonly thinFan?: boolean;
  readonly style?: Partial<SplashStyle>;
  readonly seed?: number;
}

export interface RoadSpray {
  readonly tier: SplashTier;
  /** The nodes to add to every scene that shows a wet road. */
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  readonly ids: readonly string[];
  /** Splashes thrown since the start or the last `clear`, for tests. */
  readonly splashes: number;
  readonly active: boolean;
  /** One vehicle this frame. (fx, fz) is the unit vector it drives along; `amount` scales it (0 leaves it out). */
  vehicle(slot: number, dt: number, x: number, z: number, fx: number, fz: number, speed: number, width: number, length: number, amount?: number): void;
  /** Moves everything on and writes it. The offset maps world metres to the drawn scene (a game that scrolls the street). */
  frame(nodes: Nodes, dt: number, offsetX?: number, offsetY?: number, offsetZ?: number): void;
  /** Another light: the colour of the mist, and of a thin fan with it. */
  setMist(nodes: Nodes, mist: readonly [number, number, number]): void;
  clear(): void;
}

export function createRoadSpray(options: RoadSprayOptions): RoadSpray {
  const { id, tier, vehicles, inPuddle, mistSize = 1, mistDensity = 1, splashSize = 1, puddleMist = 1, splashCarry = SPLASH_CARRY, thinFan = false } = options, budget = SPRAY_BUDGETS[tier];
  const splash = createSplashRuntime({ id: `${id}-splash`, tier, budget: budget.splash, style: { ...WATER_STYLE, sheetAlpha: 0.6, dropSize: [0.03, 0.085], ...options.style } });
  const puffs = new PuffPool(budget.puffs, 1.4, 2.1);
  const puffId = `${id}-mist`;
  const { columns, rows, sheets: fanCount } = splash.field.budget, sheetAlpha = splash.field.style.sheetAlpha;
  const fans = new Map<string, WaterFan>();
  if (thinFan) for (let k = 0; k < fanCount; k++) fans.set(`${id}-splash-sheet-${k}`, createWaterFan(`${id}-splash-sheet-${k}`, k, columns, rows, options.mist));
  const nodes = splash.nodes.map((node, i) => fans.get(splash.ids[i]!)?.node ?? node);
  if (budget.puffs > 0) nodes.push(geometry.custom(puffGeometry(puffs), { name: puffId, material: material.custom(puffSpec(options.mist)), castShadow: false, receiveShadow: false, frustumCulled: false }).runtime({ id: puffId, mutable: true }));

  let random = seededRandom(options.seed ?? 20261229);
  const lastX = new Float64Array(vehicles).fill(Number.NaN), lastZ = new Float64Array(vehicles);
  const wet = new Uint8Array(vehicles * 2), rearm = new Float32Array(vehicles), owed = new Float32Array(vehicles);
  const { sheets, budget: pools } = splash.field, stride = pools.sheets > 0 ? sheets.length / pools.sheets : 0, drift = new Float32Array(pools.sheets * 2);
  let nextSheet = 0;
  let splashes = 0, shownMist: Handle | undefined, mistVisible = true;

  // The splash pools live in world metres. A game that scrolls its street draws them shifted.
  const offset = [0, 0, 0] as [number, number, number];
  const views = new WeakMap<Handle, Handle>();
  let source: Nodes | undefined;
  const shifted: Nodes = {
    get(nodeId: string) {
      const handle = source?.get(nodeId);
      if (!handle) return undefined;
      let view = views.get(handle);
      if (!view) {
        let scratch = new Float32Array(0);
        view = {
          setVisible: (on: boolean) => handle.setVisible(on),
          setPosition: (x: number, y: number, z: number) => handle.setPosition(x + offset[0], y + offset[1], z + offset[2]),
          setInstanceMatrices: (matrices: Float32Array, count: number, colors?: Float32Array) => {
            if (scratch.length !== matrices.length) scratch = new Float32Array(matrices.length);
            scratch.set(matrices);
            for (let o = 12; o < scratch.length; o += 16) for (let a = 0; a < 3; a++) scratch[o + a] = scratch[o + a]! + offset[a]!;
            return handle.setInstanceMatrices(scratch, count, colors);
          },
          updateAttribute: (name: string, update: { readonly array: Float32Array }) => {
            const fan = fans.get(nodeId);
            if (!fan) return handle.updateAttribute?.(name, update as never);
            if (name === "position") {
              fan.follow(update.array);
              handle.updateAttribute?.("position", { array: fan.centres, skipBoundsRefresh: true });
              return handle.updateAttribute?.("normal", { array: fan.axes, skipBoundsRefresh: true });
            }
            if (name !== "color") return undefined;
            // Only the fade of the whole sheet: row by row it also switches off what has landed, which the shader does softly.
            let fade = 0;
            for (let v = 0; v * 4 < update.array.length; v++) { const up = 1 - (v % rows) / (rows - 1); fade = Math.max(fade, update.array[v * 4 + 3]! / (sheetAlpha * (0.5 + 0.5 * up * up))); }
            return handle.setUniform?.("fanFade", Math.min(1, fade));
          }
        } as unknown as Handle;
        views.set(handle, view);
      }
      return view;
    }
  } as Nodes;

  const throwPuddle = (x: number, z: number, side: number, rx: number, rz: number, fx: number, fz: number, speed: number, amount: number): void => {
    const strength = Math.min(1.35, 0.35 + speed / 22) * amount * splashSize;
    // The tyre pushes the water out sideways and drags a share of it along.
    const outX = rx * side * (1.6 + speed * 0.09), outZ = rz * side * (1.6 + speed * 0.09);
    splash.field.throwUp({ x, y: 0, z, strength, radius: 0.24, arc: 2.3, pushX: outX + fx * speed * splashCarry, pushZ: outZ + fz * speed * splashCarry });
    if (stride === 0) return;
    const k = nextSheet, o = k * stride;
    nextSheet = (nextSheet + 1) % pools.sheets;
    drift[k * 2] = fx * speed * (splashCarry - SPLASH_CARRY);
    drift[k * 2 + 1] = fz * speed * (splashCarry - SPLASH_CARRY);
    if (splashCarry === SPLASH_CARRY) return;
    // The rows of a sheet leave the road one after the other, so a fast push would pull it into long shards. It keeps the
    // usual push and shape; its origin takes the rest of the speed (`frame`).
    sheets[o + SHEET.pushX] = outX + fx * speed * SPLASH_CARRY;
    sheets[o + SHEET.pushZ] = outZ + fz * speed * SPLASH_CARRY;
    sheets[o + SHEET.heading] = Math.atan2(sheets[o + SHEET.pushZ]!, sheets[o + SHEET.pushX]!);
  };

  return {
    tier, nodes, ids: [...splash.ids, ...(budget.puffs > 0 ? [puffId] : [])],
    get splashes() { return splashes; },
    get active() { return splash.field.active || puffs.active; },
    vehicle(slot, dt, x, z, fx, fz, speed, width, length, amount = 1) {
      const moved = Math.hypot(x - lastX[slot]!, z - lastZ[slot]!);
      const placed = !(moved < JUMP_METRES);
      lastX[slot] = x;
      lastZ[slot] = z;
      rearm[slot] = Math.max(0, rearm[slot]! - dt);
      const pace = Math.abs(speed), way = speed < 0 ? -1 : 1;
      if (amount <= 0 || placed || dt <= 0) { wet[slot * 2] = wet[slot * 2 + 1] = 1; owed[slot] = 0; return; }
      const rx = -fz, rz = fx, half = width * 0.42, axle = length * 0.32 * way;
      let threw = false;
      for (let k = 0; k < 2; k++) {
        const side = k === 0 ? -1 : 1, tx = x + fx * axle + rx * half * side, tz = z + fz * axle + rz * half * side;
        const now = inPuddle(tx, tz), before = wet[slot * 2 + k] === 1;
        wet[slot * 2 + k] = now ? 1 : 0;
        if (!now || before || pace < SPRAY_SPEED.splash || (rearm[slot]! > 0 && !threw)) continue;
        throwPuddle(tx, tz, side, rx, rz, fx * way, fz * way, pace, amount);
        threw = true;
      }
      if (threw) { rearm[slot] = options.rearm ?? 0.3; splashes++; }
      if (budget.puffs === 0 || pace < SPRAY_SPEED.mist) { owed[slot] = 0; return; }
      const mist = Math.min(1, (pace - SPRAY_SPEED.mist) / 12) * amount;
      owed[slot] = Math.min(4, owed[slot]! + PUFFS_PER_SECOND * (budget.puffs / SPRAY_BUDGETS.full.puffs) * mist * (wet[slot * 2] || wet[slot * 2 + 1] ? puddleMist : 1) * Math.min(dt, 0.05));
      while (owed[slot]! >= 1) {
        owed[slot] = owed[slot]! - 1;
        const side = random() < 0.5 ? -1 : 1, back = length * 0.36 * way + random() * pace * dt * way;
        const carry = 0.22 + (options.drag ?? 0) + 0.16 * random();
        puffs.emit(
          x - fx * back + rx * half * side, 0.16 + 0.1 * random(), z - fz * back + rz * half * side,
          fx * speed * carry + rx * side * (0.5 + 0.9 * random()), 1.1 + 1.3 * random(), fz * speed * carry + rz * side * (0.5 + 0.9 * random()),
          0.3 * mistSize, (1.25 + 0.75 * random()) * mistSize, 0.55 + 0.35 * random(), Math.min(0.85, (0.2 + 0.2 * mist) * (0.7 + 0.3 * random()) * mistDensity)
        );
      }
    },
    frame(target, dt, offsetX = 0, offsetY = 0, offsetZ = 0) {
      offset[0] = offsetX; offset[1] = offsetY; offset[2] = offsetZ;
      source = target;
      if (splashCarry !== SPLASH_CARRY && splash.field.liveSheets > 0) for (let k = 0; k < pools.sheets; k++) {
        sheets[k * stride + SHEET.x] = sheets[k * stride + SHEET.x]! + drift[k * 2]! * Math.min(0.05, Math.max(0, dt));
        sheets[k * stride + SHEET.z] = sheets[k * stride + SHEET.z]! + drift[k * 2 + 1]! * Math.min(0.05, Math.max(0, dt));
      }
      splash.frame(shifted, dt);
      if (budget.puffs === 0) return;
      const node = target.get(puffId);
      if (!node) return;
      // A remounted scene brings a new, visible node.
      if (node !== shownMist) { shownMist = node; mistVisible = true; }
      if (puffs.step(Math.min(0.05, Math.max(0, dt)))) {
        node.setPosition(offsetX, offsetY, offsetZ);
        node.updateAttribute?.("position", { array: puffs.positions, skipBoundsRefresh: true });
        node.updateAttribute?.("normal", { array: puffs.normals, skipBoundsRefresh: true });
      }
      if (puffs.active !== mistVisible) node.setVisible(mistVisible = puffs.active);
    },
    setMist(target, mist) {
      target.get(puffId)?.setUniform?.("puffTint", [...mist]);
      for (const fan of fans.keys()) target.get(fan)?.setUniform?.("fanColor", fanTint(mist));
    },
    clear() {
      splash.field.clear();
      puffs.clear();
      lastX.fill(Number.NaN);
      wet.fill(0); rearm.fill(0); owed.fill(0);
      splashes = nextSheet = 0;
      drift.fill(0);
      random = seededRandom(options.seed ?? 20261229);
    }
  };
}
