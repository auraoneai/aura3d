/*
 * Pure, route-local laboratory specifications. Coordinates are world metres;
 * Y also supplies the hydraulic elevation in the deterministic flow model.
 * No MPM, particle fluid, or renderer-owned volume is implied here.
 */
export const GAME_SEED = 240519;
export const FIXED_STEP = 1 / 60;
export const MAX_SIM_SECONDS = 120;

/** Port bits are mutually exclusive at a junction. No crossing is inferred. */
export const N = 1, E = 2, S = 4, W = 8;
export type Point = readonly [number, number, number];
export type Shape = "elbow" | "straight" | "tee" | "cross";
export type Phase = "title" | "ready" | "running" | "paused" | "won" | "lost";
export type Direction = "forward" | "reverse";
export type Tool = "rotate" | "valve" | "pump";

export interface NodeSpec {
  id: string;
  position: Point;
  w?: number; d?: number; height?: number;
  shape?: Exclude<Shape, "cross">;
  prefill?: number;
  label?: string;
}
export interface SocketSpec {
  id: string;
  position: Point;
  /** Zero-rotation ports. Rotation adds this many clockwise quarter turns. */
  ports: number;
  shape: Shape | readonly Shape[];
  rotation: number;
  solution: number;
  label: string;
  solutionShape?: Shape;
  rotationsEnabled?: boolean;
}
export interface EdgeSpec {
  id: string; from: string; to: string; friction?: number;
  recommended?: "valve" | "pump";
}
export interface SourceSpec extends NodeSpec {
  accept: "blue" | "amber"; flowRate: number; head: number;
  stock: number; temperature: number;
  thermal?: "hot" | "cold";
}
export interface ReceiverSpec extends NodeSpec {
  accept: "blue" | "amber" | "mixed"; target: number;
  capacity: number; pressureLimit: number;
  initial?: number;
}
export interface GoalSpec {
  title: string;
  temperature?: readonly [number, number];
  purity?: number;
  requiredValves?: number;
  requiredPumps?: number;
  requireTemperatureHold?: boolean;
}
export interface Commission {
  id: number;
  title: string; code: string; client: string; subtitle: string;
  learn: string; hint: string;
  budget: number; valveBudget: number; pumpBudget: number;
  timeLimit: number;
  sockets: readonly SocketSpec[];
  sources: readonly SourceSpec[];
  receivers: readonly ReceiverSpec[];
  /** Every terminal and every node has exactly one inlet/outlet pair per edge. */
  other?: readonly NodeSpec[];
  edges: readonly EdgeSpec[];
  goal: GoalSpec;
  initialFittings?: Readonly<Record<string, { kind: "valve" | "pump"; direction: Direction; level?: 1 | 2 | 3 }>>;
  solution: Readonly<Record<string, { rotation?: number; shape?: Shape } | { kind: "valve" | "pump"; direction?: Direction; level?: 1 | 2 | 3 }>>;
}

const straight = W | E;
const elbow = W | N;
const tee = W | E | N;
const cross = N | E | S | W;
const standardBudget = 1;

const blue = "#3b9dc4";
const amber = "#e4a24c";
export const TINTS = { blue, amber, mixed: "#83afa8" } as const;

export const COMMISSIONS: readonly Commission[] = [
  {
    id: 0, title: "Two at a time", code: "01 / CALIBRATION", client: "ATELIER No. 7",
    subtitle: "One inlet. Two measured reservoirs.",
    learn: "1  Select a ceramic socket and rotate it until its collars meet the glass.\n2  Mount the arrow valve and lift pump, then open the supply.\n3  The float valves stop each reservoir at its lower target. Match both.",
    hint: "Open both outward paths from the splitter. The raised line still needs a pump. Copper collars must touch: no diagonal connections.",
    budget: 38, valveBudget: 1, pumpBudget: 1, timeLimit: 105,
    sockets: [
      { id: "a", position: [-2.3, 0.98, 0.05], ports: tee, shape: "tee", rotation: 0, solution: 0, label: "Feed splitter" },
      { id: "b", position: [0, 0.98, 0.05], ports: straight, shape: "straight", rotation: 0, solution: 0, label: "Lower feed" },
      { id: "c", position: [-2.3, 1.72, -1.85], ports: elbow, shape: "elbow", rotation: 0, solution: 2, label: "Raised corner" },
      { id: "d", position: [0, 1.72, -1.85], ports: straight, shape: "straight", rotation: 0, solution: 0, label: "Lift line" }
    ],
    sources: [{ id: "supply", position: [-4.15, 1.02, 0.05], accept: "blue", flowRate: 3.5, head: 45, stock: 108, temperature: 21, label: "Aqua feed" }],
    receivers: [
      { id: "cold", position: [3.55, 1.02, 0.05], accept: "blue", target: 34, w: 0.82, height: 1.55, capacity: 45, pressureLimit: 78 },
      { id: "wash", position: [3.55, 1.72, -1.85], accept: "blue", target: 44, w: 0.82, height: 1.55, capacity: 54, pressureLimit: 82 }
    ],
    other: [{ id: "outA", position: [2.05, .98, .05] }, { id: "outB", position: [2.05,1.72,-1.85] }],
    edges: [
      { id: "in", from: "supply", to: "a" }, { id: "lower", from: "a", to: "b" },
      { id: "lowerOut", from: "b", to: "outA" }, { id: "outAtank", from: "outA", to: "cold" },
      { id: "rise", from: "a", to: "c", recommended: "valve" }, { id: "raised", from: "c", to: "d", recommended: "pump" },
      { id: "raisedOut", from: "d", to: "outB" }, { id: "outBtank", from: "outB", to: "wash" }
    ],
    goal: { title: "Both reservoir levels within tolerance", requiredValves: standardBudget, requiredPumps: standardBudget },
    solution: {
      a: { rotation: 0 }, b: { rotation: 0 }, c: { rotation: 2 }, d: { rotation: 0 },
      rise: { kind: "valve", direction: "forward" }, raised: { kind: "pump", direction: "forward", level: 1 }
    }
  },
  {
    id: 1, title: "Keep the colours", code: "02 / CHROMATOGRAPHY", client: "VERDIGRIS LAB",
    subtitle: "Two tints. One crossing. No contamination.",
    learn: "Use the isolated crossover, not a mixing tee. Optional shaped sockets have a Conversion button; it spends material. Protect both inlet lines with the limited one-way valves.",
    hint: "The blue path folds down and then right. The amber line runs straight through the crossover's separate bore. Valves belong on the source feeds.",
    budget: 54, valveBudget: 2, pumpBudget: 0, timeLimit: 125,
    sockets: [
      { id: "a", position: [-2.2,1.52,-1.5], ports: straight, shape: "straight", rotation: 0, solution: 0, label: "Blue inlet" },
      { id: "b", position: [0,1.52,-1.5], ports: elbow, shape: "elbow", rotation: 0, solution: 3, label: "Blue drop" },
      { id: "c", position: [-2.2,.93,0], ports: straight, shape: "straight", rotation: 0, solution: 0, label: "Amber inlet" },
      { id: "j", position: [0,.93,0], ports: cross, shape: ["elbow", "tee", "cross"], rotation: 0, solution: 0, solutionShape: "cross", label: "Isolated crossover" },
      { id: "d", position: [2.2,.93,0], ports: straight, shape: "straight", rotation: 0, solution: 0, label: "Amber outlet" },
      { id: "f", position: [0,.98,1.5], ports: elbow, shape: "elbow", rotation: 1, solution: 1, label: "Blue turn" },
      { id: "g", position: [2.2,.98,1.5], ports: straight, shape: "straight", rotation: 0, solution: 0, label: "Blue outlet" }
    ],
    sources: [
      { id: "blueSupply", position: [-4.15,1.52,-1.5], accept: "blue", flowRate: 2.5, head: 42, stock: 62, temperature: 18, label: "Azure feed" },
      { id: "amberSupply", position: [-4.15,.93,0], accept: "amber", flowRate: 2.1, head: 40, stock: 60, temperature: 23, label: "Amber feed" }
    ],
    receivers: [
      { id: "azure", position: [3.75,.98,1.5], accept: "blue", target: 36, w: .82, height: 1.55, capacity: 48, pressureLimit: 80 },
      { id: "honey", position: [3.75,.93,0], accept: "amber", target: 30, w: .82, height:1.55, capacity:44, pressureLimit:80 }
    ],
    edges: [
      { id: "blueIn", from: "blueSupply", to: "a", recommended: "valve" }, { id: "blueRise", from: "a", to: "b" },
      { id: "blueDown", from: "b", to: "j" }, { id: "blueCross", from: "j", to: "f" },
      { id: "amberIn", from: "amberSupply", to: "c", recommended: "valve" }, { id: "amberLead", from: "c", to: "j" },
      { id: "amberOut", from: "j", to: "d" }, { id: "amberTank", from: "d", to: "honey" },
      { id: "blueTurn", from: "f", to: "g" }, { id: "blueTank", from: "g", to: "azure" }
    ],
    goal: { title: "Both receiver purity readings ≥ 98%", purity: .98, requiredValves: 2 },
    solution: {
      a: { rotation: 0 }, b: { rotation: 3 }, c: { rotation: 0 },
      j: { rotation: 0, shape: "cross" }, d: { rotation: 0 }, f: { rotation: 1 }, g: { rotation: 0 },
      blueIn: { kind: "valve", direction: "forward" }, amberIn: { kind: "valve", direction: "forward" }
    }
  },
  {
    id: 2, title: "The gentle reaction", code: "03 / THERMAL CONTROL", client: "SALON DE CHIMIE",
    subtitle: "Balance hot and cold. Guard the glass.",
    learn: "Two streams may blend only in the central reactor. Turn both supply valves toward the reactor, then tune the cold pump. Hold the product below 44 °C while its pressure remains below the red band.",
    hint: "Both elbows turn into the reactor. Set the cold lift to II. The heated source needs no boost: excessive pump head can crack a receiver.",
    budget: 44, valveBudget: 2, pumpBudget: 2, timeLimit: 145,
    sockets: [
      { id: "a", position: [-2.25,1.88,-1.55], ports: straight, shape: "straight", rotation: 0, solution: 0, label: "Hot inlet" },
      { id: "b", position: [-.25,1.88,-1.55], ports: elbow, shape: "elbow", rotation: 0, solution: 3, label: "Hot corner" },
      { id: "m", position: [-.25,1.1,0], ports: tee, shape: "tee", rotation: 0, solution: 1, label: "Tempering reactor" },
      { id: "c", position: [-2.25,.78,1.55], ports: straight, shape: "straight", rotation: 0, solution: 0, label: "Cold inlet" },
      { id: "d", position: [-.25,.78,1.55], ports: elbow, shape: "elbow", rotation: 1, solution: 0, label: "Cold corner" },
      { id: "e", position: [2.15,1.1,0], ports: straight, shape: "straight", rotation: 0, solution: 0, label: "Product line" }
    ],
    sources: [
      { id: "hot", position: [-4.15,1.88,-1.55], accept: "amber", flowRate: 1.45, head: 47, stock: 58, temperature: 78, label: "Heated feed · 78 °C", thermal: "hot" },
      { id: "cold", position: [-4.15,.78,1.55], accept: "blue", flowRate: 1.4, head: 41, stock: 70, temperature: 16, label: "Coolant · 16 °C", thermal: "cold" }
    ],
    receivers: [{ id: "product", position: [3.85,1.1,0], target: 35, w: .95, height:1.8, capacity:43, pressureLimit:84, initial:0, accept:"mixed" }],
    edges: [
      { id: "hotIn", from: "hot", to: "a", recommended: "valve" }, { id: "hotLead", from: "a", to: "b" },
      { id: "hotMix", from: "b", to: "m" }, { id: "coldIn", from: "cold", to: "c", recommended: "valve" },
      { id: "coldLift", from: "c", to: "d", recommended: "pump" }, { id: "coldMix", from: "d", to: "m" },
      { id: "productOut", from: "m", to: "e" }, { id: "productTank", from: "e", to: "product" }
    ],
    goal: { title: "35 L of product at 36–44 °C", temperature: [36,44], purity: .96, requiredValves: 2, requireTemperatureHold:true },
    solution: {
      a: { rotation: 0 }, b: { rotation: 3 }, m: { rotation: 1 },
      c: { rotation: 0 }, d: { rotation: 0 }, e: { rotation: 0 },
      hotIn: { kind: "valve", direction: "forward" }, coldIn: { kind: "valve", direction: "forward" },
      coldLift: { kind: "pump", direction: "forward", level: 2 }
    }
  }
];

export function normaliseRotation(rotation: number, ports: number): number {
  // 180°-symmetric pieces have exactly two distinct states, not four identical hits.
  return ((rotation % 4) + 4) % 4 & (ports === straight ? 1 : 3);
}
export function rotatePorts(ports: number, rotation: number): number {
  let result = ports;
  for (let i = 0; i < normaliseRotation(rotation, ports); i++) {
    result = ((result << 1) & 15) | ((result >> 3) & 1);
  }
  return result;
}
export function opposite(port: number): number { return rotatePorts(port, 2); }
export function portBetween(a: Point, b: Point): number {
  const dx = b[0] - a[0], dz = b[2] - a[2];
  if (Math.abs(dx) >= Math.abs(dz)) return dx > 0 ? E : W;
  return dz > 0 ? S : N;
}
export function formatTemperature(value: number): string { return `${value.toFixed(1)} °C`; }
