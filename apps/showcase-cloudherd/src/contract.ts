/** Cloudherd mechanics only: no renderer, DOM, remote assets, or engine animation. */
export const FIXED_DT = 1 / 60;
export const DEFAULT_SEED = 726413;
export const WORLD_WIDTH = 24;
export const WORLD_DEPTH = 16;
export const MIN_ACTIVE = 6;

export type Species = "zephyr" | "mote" | "nimbus";
export type VentKind = "breeze" | "eddy" | "lift";
export type SimStatus = "playing" | "won" | "lost";
export type Point = Readonly<{ x: number; z: number }>;
export type Hazard = Point & Readonly<{ radius: number }>;
export type Placement = Readonly<{ x: number; z: number; kind: VentKind; direction: number }>;
export type InputAction =
  | Readonly<{ type: "place"; x: number; z: number; kind: VentKind }>
  | Readonly<{ type: "rotate"; index: number }>
  | Readonly<{ type: "recall"; index: number }>
  | Readonly<{ type: "roster"; index: number }>
  | Readonly<{ type: "next" }>;
export type SimEvent =
  | Readonly<{ type: "placed"; x: number; z: number; kind: VentKind }>
  | Readonly<{ type: "rotated" | "recalled"; x: number; z: number }>
  | Readonly<{ type: "dew"; x: number; z: number; id: number }>
  | Readonly<{ type: "hazard"; x: number; z: number }>
  | Readonly<{ type: "safe"; x: number; z: number; species: Species }>
  | Readonly<{ type: "stray" | "gust"; x: number; z: number }>
  | Readonly<{ type: "won" | "lost"; score: number }>
  | Readonly<{ type: "roster"; active: boolean; species: Species }>;

export interface Scenario {
  readonly name: string;
  readonly subtitle: string;
  readonly duration: number;
  readonly flockSize: number;
  readonly dewRequired: number;
  readonly capacity: number;
  readonly dew: readonly Point[];
  readonly hazards: readonly Hazard[];
  readonly blueprint: readonly Placement[];
}

export interface Creature {
  readonly id: number;
  readonly species: Species;
  active: boolean;
  x: number;
  z: number;
  vx: number;
  vz: number;
  heading: number;
  phase: number;
  altitude: number;
  scatter: number;
  safeTime: number;
  strayTime: number;
}

export interface WindZone {
  x: number;
  z: number;
  kind: VentKind;
  direction: number;
}

export interface SimState {
  readonly seed: number;
  tick: number;
  elapsed: number;
  status: SimStatus;
  reason: string | null;
  stage: number;
  score: number;
  stageScore: number;
  dewCollected: number;
  dewProgress: number;
  courage: number;
  gustTimer: number;
  gustNumber: number;
  roostProgress: number;
  roster: Creature[];
  winds: WindZone[];
  collected: boolean[];
  placements: number;
  rotations: number;
  recalls: number;
  rosterEdits: number;
  strays: number;
  hazardTicks: number;
}

export interface Sim {
  readonly state: SimState;
  readonly scenario: Scenario;
  step(actions?: Iterable<InputAction>): readonly SimEvent[];
  drainEvents(): readonly SimEvent[];
  digest(): string;
}

export function isVentKind(value: string): value is VentKind {
  return value === "breeze" || value === "eddy" || value === "lift";
}

export function isPointInside(x: number, z: number, margin = 0): boolean {
  return (x / (11 - margin)) ** 2 + (z / (6.8 - margin)) ** 2 < 1;
}

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
