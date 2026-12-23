export const FIXED_DT = 1 / 60;
export const SIM_VERSION = 1;
export const SEED_DEFAULT = 41729;
export const ROUTE = "/showcase/abyssal-greenhouse/";
export const MAX_SECONDS = 330;

export type Vec2 = { x: number; z: number };
export type Tool = "repair" | "flow" | "cutting" | "quiet";
export type HabitatStatus = "unlocked" | "locked" | "restored";
export interface Input {
  moveX: number;
  moveY: number;
  interact: boolean;
  tool: Tool | null;
  pause: boolean;
  restart: boolean;
  autoplay: boolean;
}
export interface Pump {
  readonly chamber: number;
  readonly position: Vec2;
  repair: number;
  online: boolean;
}
export interface Bed {
  readonly chamber: number;
  readonly position: Vec2;
  planted: boolean;
  growth: number;
  health: number;
}
export interface Chamber {
  readonly name: string;
  readonly pump: Vec2;
  readonly valve: Vec2;
  readonly canister: Vec2;
  readonly beds: readonly Vec2[];
  pressure: number;
  habitat: number;
  status: HabitatStatus;
  quietFor: number;
  quietCooldown: number;
  canisterUsed: boolean;
}
export type Species = "ribbonfish" | "glass-grazer" | "thorn-eel";
export interface Fauna {
  readonly id: number;
  readonly chamber: number;
  readonly species: Species;
  position: Vec2;
  velocity: Vec2;
  heading: number;
  state: "graze" | "meal" | "curious" | "flee" | "investigate" | "stressed";
  phase: number;
  biteCooldown: number;
}
export interface Impact {
  readonly id: number;
  readonly kind: "repair" | "cutting" | "growth" | "flow" | "quiet" | "bite" | "unlock" | "canister" | "win" | "fail" | "ping";
  readonly x: number;
  readonly z: number;
  readonly chamber: number;
  readonly message: string;
}
export interface GameState {
  version: number;
  seed: number;
  tick: number;
  status: "ready" | "playing" | "won" | "lost";
  failure: "oxygen" | "habitat" | null;
  player: { x: number; z: number; vx: number; vz: number; heading: number };
  chambers: Chamber[];
  pumps: Pump[];
  beds: Bed[];
  fauna: Fauna[];
  oxygen: number;
  cuttings: number;
  noise: number[];
  allocation: number[];
  unlocked: number;
  biodiversity: number;
  finishedBeds: number;
  elapsed: number;
  lastFlowTick: number;
  quietProgress: number;
  score: number;
  bot: boolean;
  tool: Tool;
  banner: string;
  impacts: Impact[];
  nextImpact: number;
  scoreBreakdown: { restoration: number; biodiversity: number; time: number };
}
export interface Snapshot {
  tick: number;
  state: string;
  failure: string | null;
  seconds: number;
  position: [number, number];
  oxygen: number;
  cuttings: number;
  chambers: { name: string; status: HabitatStatus; pressure: number; habitat: number; noise: number; allocation: number }[];
  pumps: { repair: number; online: boolean }[];
  beds: { planted: boolean; growth: number; health: number }[];
  fauna: { species: Species; state: string; position: [number, number] }[];
  biodiversity: number;
  score: number;
  bot: boolean;
  tool: Tool;
  banner: string;
}
export type CaptureInput = "title" | "playing" | "won" | "help" | string;
export interface Evidence {
  readonly route: string;
  readonly state: CaptureInput;
  readonly commit: string | null;
  readonly renderer: string;
  readonly visualVerified: boolean;
  readonly gpuVerified: boolean;
  readonly claimedSystems: readonly string[];
  readonly boundaries: readonly string[];
}
export type Recording = { version: number; seed: number; inputs: Array<{ tick: number; input: Input }> };
export const EMPTY_INPUT: Input = { moveX: 0, moveY: 0, interact: false, tool: null, pause: false, restart: false, autoplay: false };
export const CHAMBER_DATA = [
  { name: "01 / SEA FERN NURSERY", pump: { x: -10, z: -5 }, valve: { x: -6, z: 5.5 }, canister: { x: -11, z: 6 }, beds: [{ x: -11, z: 0 }, { x: -6.5, z: -0.5 }] },
  { name: "02 / ORCHID GALLERY", pump: { x: 0, z: -5 }, valve: { x: 3, z: 5.5 }, canister: { x: 1.5, z: 7 }, beds: [{ x: -2, z: 0 }, { x: 2, z: 0 }] },
  { name: "03 / CORAL VAULT", pump: { x: 10, z: -5 }, valve: { x: 13, z: 5.5 }, canister: { x: 11, z: 7 }, beds: [{ x: 7, z: 0 }, { x: 12, z: 0 }] },
] as const;
export const TOOL_LABELS: Record<Tool, string> = { repair: "01 REPAIR", flow: "02 O₂ FLOW", cutting: "03 CUTTINGS", quiet: "04 SOFT PING" };
export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.z - b.z);
export const chamberAt = (x: number): number => x < -4 ? 0 : x < 4 ? 1 : 2;
export const round = (v: number): number => Math.round(v * 1000) / 1000;
export function copyInput(value: Partial<Input> = {}): Input {
  return { ...EMPTY_INPUT, ...value, moveX: clamp(Number.isFinite(value.moveX) ? value.moveX ?? 0 : 0, -1, 1), moveY: clamp(Number.isFinite(value.moveY) ? value.moveY ?? 0 : 0, -1, 1) };
}
export function snapshot(state: GameState): Snapshot {
  return { tick: state.tick, state: state.status, failure: state.failure, seconds: round(state.elapsed), position: [round(state.player.x), round(state.player.z)], oxygen: round(state.oxygen), cuttings: state.cuttings,
    chambers: state.chambers.map((room, i) => ({ name: room.name, status: room.status, pressure: round(room.pressure), habitat: round(room.habitat), noise: round(state.noise[i]), allocation: state.allocation[i] })),
    pumps: state.pumps.map((pump) => ({ repair: round(pump.repair), online: pump.online })), beds: state.beds.map((bed) => ({ planted: bed.planted, growth: round(bed.growth), health: round(bed.health) })),
    fauna: state.fauna.map((animal) => ({ species: animal.species, state: animal.state, position: [round(animal.position.x), round(animal.position.z)] })), biodiversity: round(state.biodiversity), score: state.score, bot: state.bot, tool: state.tool, banner: state.banner };
}
export function fingerprint(state: GameState): string {
  const text = JSON.stringify(snapshot(state)); let hash = 2166136261;
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 16777619) >>> 0; }
  return hash.toString(16).padStart(8, "0");
}
export function invariantErrors(state: GameState): string[] {
  const errors: string[] = [];
  if (state.version !== SIM_VERSION) errors.push("simulation-version");
  if (state.tick < 0 || state.elapsed < 0) errors.push("negative-time");
  if (state.oxygen < 0 || state.oxygen > 100 || state.allocation.reduce((a, b) => a + b, 0) !== 100) errors.push("oxygen-budget");
  if (!Number.isFinite(state.player.x + state.player.z)) errors.push("non-finite-player");
  for (const room of state.chambers) if (room.pressure < 0 || room.pressure > 100 || room.habitat < 0 || room.habitat > 100) errors.push("habitat-range");
  for (const bed of state.beds) if (bed.growth < 0 || bed.growth > 1) errors.push("growth-range");
  return errors;
}
export const assertInvariants = (state: GameState): true => {
  const errors = invariantErrors(state); if (errors.length) throw new Error(errors.join(", ")); return true;
};
