/**
 * Tidebound: Echo Lagoon — shared mechanics contract.
 *
 * This is an independent game. The reference was used only to observe mechanics,
 * timing, controls, and state transitions; all names, art, copy, and presentation
 * here are original.
 */

export const FIXED_DT = 1 / 60;
export const DEFAULT_SEED = 441958622;

export const TUNING = {
  footSpeed: 3.7,
  footSprintMultiplier: 1.55,
  footAcceleration: 16,
  footDeceleration: 20,
  groundSmoothing: 18,
  boardDuration: 0.7,
  disembarkDuration: 0.8,
  disembarkRange: 8,
  boatAcceleration: 2.9,
  boatMaxSpeed: 5.4,
  boatMaxReverse: -1.4,
  boatSteerSmoothing: 10,
  boatThrottleUp: 4.5,
  boatThrottleDown: 6,
  boatTurnSmoothing: 9,
  boatSlipDecay: 11,
  castQueueSlowdown: 2.4,
  castSpeedLimit: 0.95,
  castWindup: 0.56,
  castFlightEnd: 1.25,
  castArcHeight: 3.2,
  approachDelay: 0.7,
  approachInitialSpeed: 0.35,
  approachInitialTime: 0.6,
  approachMinSpeed: 1.6,
  approachMaxSpeed: 4.4,
  approachRadius: 0.75,
  nibbleDuration: 2,
  biteWindow: 3.5,
  hookSettle: 0.25,
  reelDurations: [2.5, 1.9, 1.4] as const,
  reelDecay: 0.03,
  jumpAt: 0.58,
  jumpDuration: 0.95,
  jumpHeight: 1.55,
  landingDuration: 2.4,
  missDuration: 1.1,
  noticeDuration: 3.2,
  waitingHintDelay: 11,
  startingBait: 5,
  startingCoolerSize: 6,
  coolerUpgradeStep: 4,
  baitPackSize: 5,
  baitPackPrice: 5,
  fishAwayDuration: 4,
  fishFleeDuration: 2.6,
  fishFleeSpeed: 2.8,
  fishReturnDuration: 6,
  fishRouteDuration: 26,
  fishFlashMin: 3.5,
  fishFlashMax: 6.5,
  fishFlashDecay: 2.2,
  bumpCooldown: 0.9
} as const;

export type GameMode = "foot" | "boarding" | "boat" | "disembarking";
export type FishingPhase = "free" | "casting" | "waiting" | "nibble" | "bite" | "hooked" | "jump" | "landing" | "miss";
export type FishState = "route" | "approach" | "nibble" | "hooked" | "jump" | "caught" | "flee" | "return" | "away";
export type UpgradeId = "cooler" | "line" | "lure";

export interface Vec2 {
  readonly x: number;
  readonly z: number;
}

export interface PlayerState {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly vx: number;
  readonly vz: number;
}

export interface BoatState {
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly speed: number;
  readonly slip: number;
  readonly throttle: number;
  readonly steer: number;
  readonly turn: number;
}

export interface BobberState {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly visible: boolean;
  readonly dip: number;
}

export interface FishVisualState {
  readonly state: FishState;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly heading: number;
  readonly pitch: number;
  readonly roll: number;
  readonly flash: number;
  readonly visible: boolean;
}

export interface CatchRecord {
  readonly number: number;
  readonly species: string;
  readonly speciesId: string;
  readonly weight: number;
  readonly length: number;
  readonly value: number;
}

export interface ShopItem {
  readonly key: string;
  readonly id: "bait" | UpgradeId;
  readonly name: string;
  readonly note: string;
  readonly price: number | null;
  readonly owned: string;
}

export interface ShopState {
  readonly open: boolean;
  readonly receipt: string | null;
  readonly items: readonly ShopItem[];
}

export interface PromptState {
  readonly key: string;
  readonly text: string;
  readonly urgent: boolean;
}

export interface SimInput {
  readonly moveX: number;
  readonly moveZ: number;
  readonly run: boolean;
  readonly interact: boolean;
  readonly cast: boolean;
  readonly castHeld: boolean;
  readonly reset: boolean;
  readonly buyKey: string | null;
}

export const EMPTY_INPUT: SimInput = {
  moveX: 0,
  moveZ: 0,
  run: false,
  interact: false,
  cast: false,
  castHeld: false,
  reset: false,
  buyKey: null
};

export type SimEvent =
  | "board"
  | "disembark"
  | "bump"
  | "cast"
  | "splash"
  | "notice"
  | "tap"
  | "dip"
  | "hook"
  | "reel"
  | "jump"
  | "jump-land"
  | "catch"
  | "stow"
  | "sell"
  | "buy"
  | "deny"
  | "shop"
  | "miss"
  | "restart";

export interface SimState {
  readonly mode: GameMode;
  readonly phase: FishingPhase;
  readonly time: number;
  readonly phaseTime: number;
  readonly player: PlayerState;
  readonly boat: BoatState;
  readonly bobber: BobberState;
  readonly fish: FishVisualState;
  readonly catches: number;
  readonly coins: number;
  readonly bait: number;
  readonly cooler: readonly CatchRecord[];
  readonly coolerValue: number;
  readonly coolerSize: number;
  readonly upgrades: Readonly<Record<UpgradeId, number>>;
  readonly shop: ShopState;
  readonly reel: number;
  readonly tension: number;
  readonly lastCatch: CatchRecord | null;
  readonly notice: string | null;
  readonly noticeTime: number;
  readonly inLagoon: boolean;
  readonly docked: boolean;
  readonly castQueued: boolean;
  readonly prompt: PromptState | null;
  readonly objective: string;
  readonly casts: number;
  readonly misses: number;
  readonly distanceTravelled: number;
  readonly rngDraws: number;
}

export interface Sim {
  state(): SimState;
  step(input: SimInput): readonly SimEvent[];
  reset(seed?: number): void;
  placeBoat(x: number, z: number, heading: number): void;
  beginDemo(): void;
}

export interface Ellipse {
  readonly x: number;
  readonly z: number;
  readonly rx: number;
  readonly rz: number;
}

export const WORLD = {
  bounds: { minX: -44, maxX: 60, minZ: -44, maxZ: 30 },
  groundY: 0.35,
  dockY: 0.82,
  home: { x: -25, z: -18, rx: 16, rz: 13 } as Ellipse,
  mangroves: [
    { x: 2, z: -28, rx: 10, rz: 7 },
    { x: 18, z: -2, rx: 9, rz: 8 },
    { x: 29, z: -31, rx: 7, rz: 5 },
    { x: 31, z: -2, rx: 6, rz: 3.5 },
    { x: 54, z: -6, rx: 6, rz: 3.5 },
    { x: 56, z: -26, rx: 5, rz: 4 },
    { x: 29, z: -8, rx: 4.5, rz: 2.8 },
    { x: 53, z: -9, rx: 4.5, rz: 2.8 }
  ] as readonly Ellipse[],
  lagoon: { x: 39, z: -16, rx: 14, rz: 11 } as Ellipse,
  dock: {
    a: { x: -16, z: -11 },
    b: { x: -5, z: -4 },
    width: 2.5
  },
  shop: { x: -22, z: -15, reach: 3 },
  playerSpawn: { x: -20, z: -14, heading: Math.PI * 0.25 },
  boatSpawn: { x: -2.2, z: -1.5, heading: Math.PI * 0.18 },
  demoBoat: { x: 35, z: -16.8, heading: 0 }
} as const;

export const SPECIES = [
  { id: "glassfin", name: "Glassfin Mullet", odds: 60, weight: [2.1, 3.4], length: [54, 66], coinsPerKilo: 4 },
  { id: "cinder", name: "Cinder Snapper", odds: 28, weight: [1.2, 2.4], length: [38, 50], coinsPerKilo: 8 },
  { id: "sunscale", name: "Sunscale Trevally", odds: 12, weight: [3.6, 5.8], length: [68, 86], coinsPerKilo: 9 }
] as const;

export const UPGRADE_PRICES: Readonly<Record<UpgradeId, readonly [number, number]>> = {
  cooler: [20, 45],
  line: [15, 35],
  lure: [25, 50]
};

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function damp(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export function dampAngle(current: number, target: number, rate: number, dt: number): number {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + delta * (1 - Math.exp(-rate * dt));
}

export function smoothstep(value: number): number {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

export function ellipseValue(point: Vec2, ellipse: Ellipse): number {
  const dx = (point.x - ellipse.x) / ellipse.rx;
  const dz = (point.z - ellipse.z) / ellipse.rz;
  return dx * dx + dz * dz;
}

export function inEllipse(point: Vec2, ellipse: Ellipse, margin = 0): boolean {
  const rx = ellipse.rx + margin;
  const rz = ellipse.rz + margin;
  const dx = (point.x - ellipse.x) / rx;
  const dz = (point.z - ellipse.z) / rz;
  return dx * dx + dz * dz <= 1;
}

export function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 0 ? clamp(((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq, 0, 1) : 0;
  return Math.hypot(point.x - (a.x + dx * t), point.z - (a.z + dz * t));
}

export function isOnDock(point: Vec2, padding = 0): boolean {
  return distanceToSegment(point, WORLD.dock.a, WORLD.dock.b) <= WORLD.dock.width / 2 + padding;
}

export function isWalkable(point: Vec2): boolean {
  const onLand = inEllipse(point, WORLD.home, -0.4) || isOnDock(point, 0.05);
  if (!onLand) return false;
  const heading = Math.atan2(WORLD.dock.a.z - WORLD.shop.z, WORLD.dock.a.x - WORLD.shop.x);
  const dx = point.x - WORLD.shop.x;
  const dz = point.z - WORLD.shop.z;
  const localX = dx * Math.cos(heading) + dz * Math.sin(heading);
  const localZ = -dx * Math.sin(heading) + dz * Math.cos(heading);
  const insideShack = Math.abs(localX) < 2.02 && Math.abs(localZ) < 1.72;
  return !insideShack;
}

export function groundHeight(point: Vec2): number {
  return isOnDock(point, 0.05) ? WORLD.dockY : WORLD.groundY;
}

export function isInLagoon(point: Vec2): boolean {
  return inEllipse(point, WORLD.lagoon, -0.5);
}

export function boatLandEllipses(): readonly Ellipse[] {
  return [WORLD.home, ...WORLD.mangroves];
}

export function isBoatBlocked(point: Vec2, padding = 1.1): boolean {
  if (boatLandEllipses().some((ellipse) => inEllipse(point, ellipse, padding))) return true;
  return distanceToSegment(point, WORLD.dock.a, WORLD.dock.b) < WORLD.dock.width / 2 + padding;
}

export function rodTip(state: SimState): { x: number; y: number; z: number } {
  const heading = state.mode === "boat" || state.mode === "boarding" ? state.boat.heading : state.player.heading;
  return {
    x: state.player.x + Math.cos(heading) * 0.9,
    y: state.player.y + 1.25,
    z: state.player.z + Math.sin(heading) * 0.9
  };
}

export function seatPosition(boat: BoatState): PlayerState {
  return {
    x: boat.x - Math.cos(boat.heading) * 0.2,
    y: 0.82,
    z: boat.z - Math.sin(boat.heading) * 0.2,
    heading: boat.heading,
    vx: 0,
    vz: 0
  };
}
