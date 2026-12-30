/**
 * White water and footprints. Low stones break the meadow stream into riffles with foam and spray, the keeper's steps
 * throw water where she wades, rings run out from the jetty, and her boots leave prints in the ground.
 *
 * Computed motion, not a fluid simulation (../shared/liquid-splash.ts). The prints are one mesh drawn with the ground's
 * own program and colours, so they are the same earth, pressed. It reads the walk and never writes it; its random
 * numbers are its own.
 */
import { geometry, type AuraApp, type AuraMaterialSpec, type AuraNodeBuilder, type AuraSceneNode } from "@aura3d/engine";
import { SPLASH_BUDGETS, WATER_STYLE, createSplashRuntime, detectSplashTier, type SplashBudget, type SplashRuntime, type SplashTier } from "../shared/liquid-splash";
import { BRIDGE_SPOT, JETTY_LANTERN } from "./decor-layout";
import { KIND, addBlob, lin, type Mesh } from "./meshkit";
import { RIFFLES } from "./whiteWater";
import { SEA_LEVEL, lehmer, streamInfo, streamRibbon, terrainHeight, type StreamSample, type TerrainMesh } from "./terrain";

export const PRINTS_ID = "keeper-prints", WATER_ID = "stream-throw";

export const TRAIL_BUDGETS: Readonly<Record<SplashTier, { readonly splash: SplashBudget; readonly prints: number }>> = {
  full: { splash: { ...SPLASH_BUDGETS.full, sheets: 3, drops: 160, foam: 260 }, prints: 40 },
  small: { splash: { ...SPLASH_BUDGETS.small, foam: 110 }, prints: 24 },
  minimal: { splash: SPLASH_BUDGETS.minimal, prints: 12 }
};

const STONES_PER_RIFFLE = 5;
/** As fast as the drawn pattern of the stream moves. */
const FLOW = 0.68;
/** Water further than this from the keeper is out of the frame. */
const REACH = 17;
/** Foam patches a second and spray a second over all riffles in reach. */
const FOAM_RATE = 60, SPRAY_RATE = 5;

export interface StreamStone { readonly x: number; readonly z: number; readonly y: number; readonly r: number; readonly at: StreamSample }

const RIBBON = streamRibbon();
const LENGTH = RIBBON[RIBBON.length - 1]!.run, CELL = 0.25;
/** The ribbon by length, so a foam patch finds its height without a search. */
const BY_LENGTH = Array.from({ length: Math.ceil(LENGTH / CELL) + 1 }, (_, i) => {
  const run = i * CELL;
  let k = 0;
  while (k < RIBBON.length - 2 && RIBBON[k + 1]!.run < run) k++;
  const a = RIBBON[k]!, b = RIBBON[k + 1]!, t = Math.min(1, Math.max(0, (run - a.run) / (b.run - a.run || 1)));
  return { ...a, run, x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t, halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * t };
});
const sampleAt = (run: number): StreamSample => BY_LENGTH[Math.max(0, Math.min(BY_LENGTH.length - 1, Math.round(run / CELL)))]!;

/** Height of the water at a point: the stream where there is one, else the lake. */
export function waterHeight(x: number, z: number): number {
  const { dist, along } = streamInfo(x, z);
  return dist < 2.4 ? Math.max(SEA_LEVEL, sampleAt(along).y) : SEA_LEVEL;
}

/** Stones low enough to step over, so they need no collider (scenery.ts blocks from 0.5 m). */
export const STREAM_STONES: readonly StreamStone[] = (() => {
  const rand = lehmer(6117);
  return RIFFLES.flatMap((run) => Array.from({ length: STONES_PER_RIFFLE }, (_, i) => {
    const at = sampleAt(run + (rand() - 0.5) * 1.5), across = ((i + 0.5) / STONES_PER_RIFFLE - 0.5) * 1.5 + (rand() - 0.5) * 0.2, r = 0.2 + 0.17 * rand();
    return { x: at.x - at.dz * across * at.halfWidth, z: at.z + at.dx * across * at.halfWidth, y: at.y, r, at };
  }));
})();

/** Adds the stones to the merged scenery: no extra draw. */
export function addStreamStones(props: Mesh): void {
  const rand = lehmer(6118);
  for (const { x, y, z, r } of STREAM_STONES) {
    addBlob(props, { x, y: y - 0.04, z, rx: r * 1.25, ry: r * 0.85, rz: r, rings: 5, seg: 8, bump: 0.16, kind: KIND.stone, color: lin("#5f6058"), colorTop: lin("#a3a08f"), rand, upNormal: 0.2 });
  }
}

/** Height, normal and colour of the drawn ground (its triangles, not the smooth field), so prints lie on it exactly. */
export function groundSampler(terrain: TerrainMesh): (x: number, z: number, out: Float32Array) => void {
  const { positions: p, normals: n, tint } = terrain, x0 = p[0]!, z0 = p[2]!, step = p[3]! - x0;
  let columns = 1;
  while (p[columns * 3 + 2] === z0) columns++;
  const rows = p.length / 3 / columns;
  return (x, z, out) => {
    const gx = Math.max(0, Math.min(columns - 1.001, (x - x0) / step)), gz = Math.max(0, Math.min(rows - 1.001, (z - z0) / step));
    const i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j, a = j * columns + i, b = a + 1, c = a + columns, d = c + 1;
    // Each cell is split from its (x1, z0) to its (x0, z1) corner.
    const lower = u + v <= 1, wa = lower ? 1 - u - v : 0, wb = lower ? u : 1 - v, wc = lower ? v : 1 - u, wd = lower ? 0 : u + v - 1;
    const mix = (of: Float32Array, k: number): number => of[a * 3 + k]! * wa + of[b * 3 + k]! * wb + of[c * 3 + k]! * wc + of[d * 3 + k]! * wd;
    out[0] = mix(p, 1);
    for (let k = 0; k < 3; k++) { out[1 + k] = mix(n, k); out[4 + k] = mix(tint, k); }
  };
}

/* ---- prints ---- */

const RIM = 14, PRINT_VERTICES = RIM * 3 + 1;
/** Outline of a boot sole, 1 long: half width along it, waisted between ball and heel. */
const SOLE = Array.from({ length: RIM }, (_, i) => {
  const a = (i / RIM) * Math.PI * 2, along = Math.cos(a) * 0.5;
  return [along, Math.sin(a) * (0.2 + 0.05 * along - 0.045 * Math.exp(-((along + 0.1) ** 2) / 0.012))] as const;
});
const PRINT_LENGTH = 0.8;
/** A soft print from its outer edge to its middle: no step, only a gentle hollow. */
const SOFT_SHADE = [1, 0.93, 0.82, 0.74] as const;

/** The pressed prints of the last steps: a dark sole inside a pushed-up rim. */
export class PrintTrail {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly tint: Float32Array;
  readonly indices: Uint32Array;
  count = 0;
  /** Shallow prints without a rim, close to the turf's colour, for the calm lawn of a portrait frame (phoneView.ts). */
  private soft = false;
  private next = 0;
  private readonly steps: Float32Array;
  private readonly ground = new Float32Array(7);

  constructor(readonly capacity: number, private readonly sample: ReturnType<typeof groundSampler>) {
    const vertices = capacity * PRINT_VERTICES * 3;
    this.positions = new Float32Array(vertices);
    this.normals = new Float32Array(vertices);
    this.tint = new Float32Array(vertices);
    this.steps = new Float32Array(capacity * 3);
    this.indices = new Uint32Array(capacity * RIM * 15);
    for (let k = 0, q = 0; k < capacity; k++) {
      const o = k * PRINT_VERTICES;
      for (let i = 0; i < RIM; i++) {
        const j = (i + 1) % RIM;
        for (const ring of [0, RIM]) for (const v of [ring + i, ring + j, ring + RIM + i, ring + j, ring + RIM + j, ring + RIM + i]) this.indices[q++] = o + v;
        for (const v of [RIM * 2 + i, RIM * 2 + j, RIM * 3]) this.indices[q++] = o + v;
      }
    }
    this.clear();
  }

  press(x: number, z: number, heading: number): void {
    const o = this.next * 3;
    this.steps[o] = x; this.steps[o + 1] = z; this.steps[o + 2] = heading;
    this.next = (this.next + 1) % this.capacity;
    this.count = Math.min(this.capacity, this.count + 1);
    this.redraw();
  }

  setSoft(soft: boolean): void {
    this.soft = soft;
    this.redraw();
  }

  private redraw(): void {
    for (let age = 0; age < this.count; age++) this.write((this.next - 1 - age + this.capacity * 2) % this.capacity, Math.min(1, (this.capacity - age) / (this.capacity * 0.4)));
  }

  clear(): void {
    this.count = this.next = 0;
    this.positions.fill(0);
    for (let i = 1; i < this.positions.length; i += 3) this.positions[i] = -60;
    for (let i = 0; i < this.normals.length; i++) this.normals[i] = i % 3 === 1 ? 1 : 0;
  }

  /** `depth` runs out on the oldest prints, which the ground takes back. */
  private write(k: number, depth: number): void {
    const [x, z, heading] = [this.steps[k * 3]!, this.steps[k * 3 + 1]!, this.steps[k * 3 + 2]!], sin = Math.sin(heading), cos = Math.cos(heading);
    // Outer foot of the rim, its crest, the edge of the sole, the middle.
    for (let i = 0; i < PRINT_VERTICES; i++) {
      const ring = Math.floor(i / RIM), edge = i < RIM * 3 ? SOLE[i % RIM]! : [0, 0] as const, wide = ring === 0 ? 1.34 : ring === 1 ? 1.12 : 0.9;
      const along = edge[0] * PRINT_LENGTH * (ring === 0 ? 1.16 : ring === 1 ? 1.06 : 0.95), side = edge[1] * PRINT_LENGTH * wide * (ring === 0 ? 1.2 : 1);
      const px = x + sin * along + cos * side, pz = z + cos * along - sin * side, o = (k * PRINT_VERTICES + i) * 3, g = this.ground;
      this.sample(px, pz, g);
      this.positions[o] = px;
      // Soft prints lie a little higher, or the lawn shows through them in dots.
      this.positions[o + 1] = g[0]! + (this.soft ? 0.03 : ring === 0 ? 0.004 : ring === 1 ? 0.05 * depth + 0.006 : 0.012);
      this.positions[o + 2] = pz;
      const lean = this.soft ? 0 : ring === 0 ? 0.5 : ring === 2 ? -0.75 : 0, length = Math.hypot(edge[0], edge[1]) || 1;
      this.normals[o] = g[1]! + ((sin * edge[0] + cos * edge[1]) / length) * lean * depth;
      this.normals[o + 1] = g[2]!;
      this.normals[o + 2] = g[3]! + ((cos * edge[0] - sin * edge[1]) / length) * lean * depth;
      const shade = 1 + ((this.soft ? SOFT_SHADE[ring]! : ring === 1 ? 1.3 : ring >= 2 ? 0.26 : 1) - 1) * depth;
      for (let c = 0; c < 3; c++) this.tint[o + c] = g[4 + c]! * shade;
    }
  }
}

/* ---- the trail in the game ---- */

/** The node drawn after the blended stream and lake, except the opaque drops. */
function overWater(node: AuraNodeBuilder<AuraSceneNode>): AuraNodeBuilder<AuraSceneNode> | AuraSceneNode {
  const spec = node.toJSON() as AuraSceneNode & { readonly runtime?: { readonly id?: string } };
  return spec.runtime?.id?.endsWith("-beads") ? node : ({ ...spec, renderOrder: 2 } as AuraSceneNode);
}

export interface WaterTrail {
  readonly nodes: readonly (AuraNodeBuilder<AuraSceneNode> | AuraSceneNode)[];
  readonly prints: PrintTrail;
  readonly water: SplashRuntime;
  /** A foot plants while she walks. `heading` is her way, 0 facing the camera. */
  step(x: number, z: number, heading: number): void;
  land(x: number, z: number): void;
  frame(nodes: Pick<AuraApp["nodes"], "get">, x: number, z: number, dt: number): void;
  /** Soft prints for a portrait frame. */
  setPhone(on: boolean): void;
  reset(): void;
}

const wadeDepth = (x: number, z: number): number => waterHeight(x, z) - terrainHeight(x, z);

function onBridge(x: number, z: number): boolean {
  return Math.abs(x - BRIDGE_SPOT.x) < BRIDGE_SPOT.width / 2 + 0.3 && Math.abs(z - BRIDGE_SPOT.z) < BRIDGE_SPOT.length / 2 + 0.3;
}

export function createWaterTrail(terrain: TerrainMesh, ground: AuraMaterialSpec, options: { readonly low: boolean; readonly reducedMotion: boolean; readonly tier?: SplashTier }): WaterTrail {
  const tier = options.tier ?? (options.low ? "minimal" : detectSplashTier(options.reducedMotion)), budget = TRAIL_BUDGETS[tier];
  const prints = new PrintTrail(budget.prints, groundSampler(terrain));
  const water = createSplashRuntime({
    id: WATER_ID, tier, budget: budget.splash, heightAt: waterHeight,
    style: { ...WATER_STYLE, sheet: [0.6, 0.82, 0.86], foam: [0.86, 0.92, 0.9], drop: [0.8, 0.92, 0.94], dropSize: [0.05, 0.12] }
  });
  const nodes: (AuraNodeBuilder<AuraSceneNode> | AuraSceneNode)[] = [
    geometry.custom(geometry.dynamic({ positions: prints.positions, normals: prints.normals, indices: prints.indices, attributes: { tint: { itemSize: 3, data: prints.tint } } }), {
      name: "keeper prints", material: ground, castShadow: false, frustumCulled: false
    }).runtime({ id: PRINTS_ID, mutable: true }),
    // Stream and lake are blended surfaces: foam, rings and sheets must be drawn after them. The drops are opaque.
    ...water.nodes.map((node) => overWater(node))
  ];
  let seed = 7, side = 1, foamClock = 0, sprayClock = 0, ringClock = 0, pressed = false;
  const random = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const nearStone = (x: number, z: number): StreamStone | undefined => {
    const from = Math.floor(random() * STREAM_STONES.length);
    for (let i = 0; i < STREAM_STONES.length; i++) {
      const stone = STREAM_STONES[(from + i * 7) % STREAM_STONES.length]!;
      if (Math.hypot(stone.x - x, stone.z - z) < REACH) return stone;
    }
    return undefined;
  };
  const splash = (x: number, z: number, strength: number, pushX: number, pushZ: number): void => {
    const { along, dist } = streamInfo(x, z), at = sampleAt(along), flow = dist < 2.4 ? FLOW : 0;
    water.field.throwUp({ x, y: waterHeight(x, z) + 0.01, z, strength, pushX, pushZ, flowX: at.dx * flow, flowZ: at.dz * flow });
  };
  return {
    nodes, prints, water,
    step(x, z, heading) {
      side = -side;
      const sin = Math.sin(heading), cos = Math.cos(heading), fx = x + cos * side * 0.17 + sin * 0.2, fz = z - sin * side * 0.17 + cos * 0.2;
      if (onBridge(fx, fz)) return;
      if (wadeDepth(fx, fz) > 0) { splash(fx, fz, 1, sin * 1.1, cos * 1.1); return; }
      prints.press(fx, fz, heading);
      pressed = true;
    },
    land(x, z) {
      if (!onBridge(x, z) && wadeDepth(x, z) > 0) splash(x, z, 1.6, 0, 0);
    },
    frame(app, x, z, dt) {
      const { field } = water;
      if (dt > 0 && tier !== "minimal") {
        const share = tier === "full" ? 1 : 0.45;
        foamClock = Math.min(foamClock + dt * FOAM_RATE * share, 4);
        for (; foamClock >= 1; foamClock--) {
          const stone = nearStone(x, z);
          if (!stone) continue;
          // Foam gathers on the upstream face and trails off behind both shoulders.
          const { at, r } = stone, shoulder = (random() * 2 - 1) * r * 1.6, back = (random() - 0.35) * r * 3;
          field.addFoam(stone.x - at.dz * shoulder + at.dx * back, at.y, stone.z + at.dx * shoulder + at.dz * back, 0, 0, 0.34 + 0.36 * random(), 2.6 + 1.8 * random(), at.dx * FLOW, at.dz * FLOW);
        }
        sprayClock = Math.min(sprayClock + dt * SPRAY_RATE * share, 2);
        for (; sprayClock >= 1; sprayClock--) {
          const stone = nearStone(x, z);
          if (stone) field.throwUp({ x: stone.x - stone.at.dx * stone.r, y: stone.at.y, z: stone.z - stone.at.dz * stone.r, strength: 0.45 + 0.35 * random(), radius: 0.22, pushX: stone.at.dx * 0.7, pushZ: stone.at.dz * 0.7, arc: 3.4, sheet: false, surface: false });
        }
        ringClock += dt;
        if (ringClock > 0.8) {
          ringClock = 0;
          const [jx, , jz] = JETTY_LANTERN;
          if (Math.abs(jx - x) < REACH * 1.6) {
            const px = jx + (random() < 0.5 ? -0.9 : 0.9), pz = jz + 3 * random();
            field.addRing(px, SEA_LEVEL + 0.02, pz, 0.2, 1.5, 2.4);
            field.addFoam(px + random() - 0.5, SEA_LEVEL + 0.02, pz + random() - 0.5, 0, 0, 0.3 + 0.2 * random(), 3, 0.12, 0.05);
          }
        }
      }
      water.frame(app, dt);
      if (!pressed) return;
      const mesh = app.get(PRINTS_ID);
      if (!mesh) return;
      pressed = false;
      mesh.updateAttribute?.("position", { array: prints.positions, skipBoundsRefresh: true });
      mesh.updateAttribute?.("normal", { array: prints.normals, skipBoundsRefresh: true });
      mesh.updateAttribute?.("tint", { array: prints.tint, skipBoundsRefresh: true });
    },
    setPhone(on) {
      prints.setSoft(on);
      pressed = true;
    },
    reset() {
      prints.clear();
      water.field.clear();
      pressed = true;
      side = 1;
      foamClock = sprayClock = ringClock = 0;
    }
  };
}
