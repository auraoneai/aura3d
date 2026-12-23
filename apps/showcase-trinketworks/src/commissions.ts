/** Original commission designs. No external character, asset or mascot references. */
export const STEP_SECONDS = 1 / 60;
export const DEFAULT_SEED = 0x7a31c9;
export const GEAR_STOCK = [8, 12, 16, 24, 32] as const;
export type GearTeeth = (typeof GEAR_STOCK)[number];
export type FinishId = "celadon-enamel" | "copper-enamel" | "sage-enamel" | "moss-felt" | "indigo-felt" | "rose-felt" | "honey-wood" | "walnut-wood";
export type ToolId = "brush" | "mallet" | "file";
export type Fault = keyof typeof FAULT_RULES;
export type MotionKind = "hop" | "wheel" | "crawl";

export const FAULT_RULES = {
  grime: { tool: "brush", verb: "brush clean", label: "Grime", symbol: "≈" },
  dent: { tool: "mallet", verb: "tap back into shape", label: "Dent", symbol: "⌒" },
  burr: { tool: "file", verb: "file smooth", label: "Burr", symbol: "⌁" }
} as const;

export interface FinishSpec {
  readonly id: FinishId;
  readonly name: string;
  readonly color: string;
  readonly note: string;
  readonly drag: number;
  readonly resilience: number;
}

export const FINISHES: readonly FinishSpec[] = [
  { id: "celadon-enamel", name: "Celadon enamel", color: "#74aaa0", note: "Glazed ceramic · light & lively", drag: 0, resilience: 1 },
  { id: "copper-enamel", name: "Copper enamel", color: "#c87954", note: "Glazed ceramic · light & lively", drag: 0, resilience: 1 },
  { id: "sage-enamel", name: "Sage enamel", color: "#91a17a", note: "Glazed ceramic · light & lively", drag: 0, resilience: 1 },
  { id: "moss-felt", name: "Moss felt", color: "#688879", note: "Wool felt · soft, a little drag", drag: 0.16, resilience: 0.9 },
  { id: "indigo-felt", name: "Indigo felt", color: "#6977a1", note: "Wool felt · soft, a little drag", drag: 0.16, resilience: 0.9 },
  { id: "rose-felt", name: "Dusty rose felt", color: "#c3939b", note: "Wool felt · soft, a little drag", drag: 0.16, resilience: 0.9 },
  { id: "honey-wood", name: "Honey wood", color: "#bd9162", note: "Painted wood · sturdy, absorbent", drag: 0.09, resilience: 0.7 },
  { id: "walnut-wood", name: "Walnut wood", color: "#866452", note: "Painted wood · sturdy, absorbent", drag: 0.09, resilience: 0.7 }
];

export interface PartDesign {
  readonly id: string;
  readonly label: string;
  readonly shape: string;
  /** Initial actual damage. Values 0..1, not merely cosmetic labels. */
  readonly damage: readonly [grime: number, dent: number, burr: number];
  /** Mechanical load transmitted through this piece; 0 means cosmetic. */
  readonly load: number;
}

export interface CommissionSpec {
  readonly id: "sparrow" | "mouse" | "tortoise";
  readonly order: string;
  readonly title: string;
  readonly toyName: string;
  readonly customer: string;
  readonly specification: string;
  readonly slip: string;
  readonly motion: MotionKind;
  readonly motionLabel: string;
  readonly finish: FinishId;
  readonly finishHint: string;
  readonly gearCount: 2 | 3;
  readonly stock: readonly GearTeeth[];
  readonly solution: readonly GearTeeth[];
  readonly speed: readonly [number, number];
  readonly torque: readonly [number, number];
  readonly load: number;
  readonly direction: 1 | -1 | 0;
  readonly directionLabel: string;
  readonly allowedSeconds: number;
  readonly constraint: string;
  readonly parts: readonly PartDesign[];
}

export const COMMISSIONS: readonly CommissionSpec[] = [
  {
    id: "sparrow", order: "001", title: "A little morning chorus", toyName: "Pip, the sunroom sparrow", customer: "Juniper, the florist",
    specification: "My old sparrow used to hop between the flowerpots. Please match its celadon glaze and give it a light, lively hop — not a frantic flutter.",
    slip: "Glaze: celadon · 3–6 steady hops · forward winding",
    motion: "hop", motionLabel: "gentle forward hops", finish: "celadon-enamel", finishHint: "a pale green ceramic glaze",
    gearCount: 2, stock: [8, 12, 16, 24], solution: [16, 16], speed: [1.35, 2.35], torque: [1.1, 2.7], load: 0.78, direction: -1,
    directionLabel: "opposite to the winding wheel", allowedSeconds: 85,
    constraint: "Twin gears · moderate speed, enough lift to hop",
    parts: [
      { id: "body", label: "Painted breast", shape: "body", damage: [0.8, 0.15, 0], load: 0 },
      { id: "head", label: "Tilted head", shape: "head", damage: [0.16, 0.55, 0.45], load: 0 },
      { id: "wing-left", label: "Left wing", shape: "wing-left", damage: [0.25, 0.5, 0.65], load: 0.15 },
      { id: "leg-right", label: "Spring leg", shape: "leg-right", damage: [0.35, 0.75, 0.55], load: 1 }
    ]
  },
  {
    id: "mouse", order: "002", title: "The last parcel home", toyName: "Tuppence, the parcel mouse", customer: "Otto, the bookbinder",
    specification: "Tuppence must pull a tiny parcel through the shop without spilling it. Indigo felt, of course. It runs backwards and too jerkily since the wheels jammed.",
    slip: "Finish: indigo felt · pull the parcel · leftward, smooth travel",
    motion: "wheel", motionLabel: "a steady leftward pull", finish: "indigo-felt", finishHint: "deep indigo wool felt",
    gearCount: 2, stock: [12, 16, 24, 32], solution: [16, 24], speed: [0.65, 1.45], torque: [1.8, 3.4], load: 1.75, direction: -1,
    directionLabel: "same as the winding wheel", allowedSeconds: 90,
    constraint: "Reduction drive · torque with controlled wheel speed",
    parts: [
      { id: "body", label: "Felt waistcoat", shape: "body", damage: [0.7, 0.45, 0.1], load: 0 },
      { id: "head", label: "Snout & ears", shape: "head", damage: [0.15, 0.35, 0.6], load: 0 },
      { id: "wheel-left", label: "Left drive wheel", shape: "wheel-left", damage: [0.25, 0.45, 0.8], load: 1 },
      { id: "wheel-right", label: "Right drive wheel", shape: "wheel-right", damage: [0.35, 0.3, 0.75], load: 1 },
      { id: "axle", label: "Parcel axle", shape: "axle", damage: [0.5, 0.3, 0.55], load: 0.65 }
    ]
  },
  {
    id: "tortoise", order: "003", title: "A lantern for the evening", toyName: "Bramble, the lantern tortoise", customer: "Mara, the lighthouse keeper",
    specification: "Heavy footsteps are fine for Bramble; rushing is not. Restore the honey-painted shell and its high-torque crawl. It should face the winding wheel, and the lantern must stay alight.",
    slip: "Finish: honey wood · crawl forward · keep the lantern lit",
    motion: "crawl", motionLabel: "a deliberate lantern-lit crawl", finish: "honey-wood", finishHint: "warm honey-painted wood",
    gearCount: 3, stock: [8, 12, 16, 24, 32], solution: [8, 24, 24], speed: [0.25, 0.95], torque: [2.8, 6.4], load: 1.55, direction: 1,
    directionLabel: "same as the winding wheel", allowedSeconds: 105,
    constraint: "Three-gear reduction · even reversals, low-speed torque",
    parts: [
      { id: "shell", label: "Lantern shell", shape: "shell", damage: [0.65, 0.4, 0.35], load: 0 },
      { id: "head", label: "Carved head", shape: "head", damage: [0.25, 0.65, 0.35], load: 0 },
      { id: "leg-left", label: "Front left cam", shape: "leg-left", damage: [0.3, 0.4, 0.65], load: 1 },
      { id: "leg-right", label: "Front right cam", shape: "leg-right", damage: [0.45, 0.5, 0.6], load: 1 },
      { id: "lantern", label: "Lantern bracket", shape: "lantern", damage: [0.3, 0.35, 0.5], load: 0.3 }
    ]
  }
] as const;

export function finishOf(id: FinishId): FinishSpec {
  return FINISHES.find((finish) => finish.id === id) ?? FINISHES[0]!;
}

export function faultOf(damage: readonly number[]): Fault | null {
  const order: readonly Fault[] = ["grime", "dent", "burr"];
  return order.find((fault, index) => (damage[index] ?? 0) > 0.07) ?? null;
}
