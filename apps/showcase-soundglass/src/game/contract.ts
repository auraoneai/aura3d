export const FIXED_DT = 1 / 60;
export const DEFAULT_SEED = 51731;

export type Vec2 = { x: number; z: number };
export type RoomId = "vestibule" | "fern" | "echo" | "archive" | "vault";
export type DoorId = "garden" | "gallery" | "chimes" | "resonance";
export type Phase = "playing" | "won" | "lost";
export type SoundKind = "footstep" | "hurry" | "bell" | "door" | "resonance";

export interface Rect { x: number; z: number; w: number; d: number }
export const ROOMS: Record<RoomId, { name: string; short: string; rect: Rect; center: Vec2 }> = {
  vestibule: { name: "I · The Vestibule", short: "VESTIBULE", rect: { x: 10, z: 15, w: 14, d: 10 }, center: { x: 10, z: 15 } },
  // Fern spans west to the echo border so the echo passage, like every other door, sits on a shared threshold.
  fern: { name: "II · Fern Gallery", short: "FERN GALLERY", rect: { x: 7.5, z: 5, w: 19, d: 10 }, center: { x: 7.5, z: 5 } },
  echo: { name: "III · Chamber of Echoes", short: "ECHO CHAMBER", rect: { x: -9, z: 5, w: 14, d: 10 }, center: { x: -9, z: 5 } },
  archive: { name: "IV · The Archive", short: "ARCHIVE", rect: { x: -9, z: -7, w: 14, d: 14 }, center: { x: -9, z: -7 } },
  vault: { name: "V · Resonance Vault", short: "RESONANCE VAULT", rect: { x: 10, z: -7, w: 14, d: 14 }, center: { x: 10, z: -7 } }
};
export const ROOM_IDS = Object.keys(ROOMS) as RoomId[];
export const DOORS: Record<DoorId, { a: RoomId; b: RoomId; x: number; z: number; axis: "x" | "z"; name: string }> = {
  garden: { a: "vestibule", b: "fern", x: 10, z: 10, axis: "x", name: "Fern passage" },
  gallery: { a: "fern", b: "echo", x: -2, z: 5, axis: "z", name: "Echo passage" },
  chimes: { a: "echo", b: "archive", x: -9, z: 0, axis: "x", name: "Archive passage" },
  resonance: { a: "fern", b: "vault", x: 10, z: 0, axis: "x", name: "Resonance door" }
};
export const DOOR_IDS = Object.keys(DOORS) as DoorId[];
export const PLAYER_START = { x: 10, z: 17.2 };
export const EXTRACTION = { x: 10, z: 18.2 };
export const RESONANCE_KEY = { x: 10, z: -9.4 };
export const CHIMES = [
  { x: -12.8, z: -3.3, name: "Low chime" },
  { x: -5.2, z: -10.7, name: "High chime" }
];
/** Structural planters double as deterministic, quiet hiding places. */
export const OBSTACLES: readonly Rect[] = [
  { x: 5, z: 5.2, w: 2.2, d: 3 },
  { x: 14.8, z: 4.7, w: 2.2, d: 2.8 },
  { x: -13.9, z: 7.3, w: 2.4, d: 3 },
  { x: -7, z: 5.1, w: 2.2, d: 2.2 },
  { x: -14.1, z: -5.1, w: 2.1, d: 2.4 },
  { x: -7.1, z: -7.1, w: 2.2, d: 2.3 },
  { x: 5.2, z: -5.3, w: 2.2, d: 3 },
  { x: 14.9, z: -7.8, w: 2.2, d: 3 }
];
export const TUNING = {
  duration: 210 * 60,
  alertLimit: 120 * 60,
  walkSpeed: 2.75,
  hurrySpeed: 4.35,
  playerRadius: 0.34,
  startBells: 5,
  maxBells: 6,
  throwCooldown: 1.1,
  bellFlight: 0.56,
  bellRingTime: 4.5,
  bellRecoveryRadius: 1.15,
  contactRadius: 0.87,
  exposureTime: 0.55,
  footstepInterval: 0.53,
  footstepStrength: 0.23,
  hurryStrength: 0.68,
  bellStrength: 1,
  doorStrength: 0.65,
  chimeStrength: 1.4,
  hearingThreshold: 0.13,
  keyExposureRadius: 1.5,
  lockedKeyGrace: 0.15
};

export interface SimInput {
  readonly moveX: number;
  readonly moveZ: number;
  readonly hurry: boolean;
  readonly throw: boolean;
  readonly interact: boolean;
  readonly aimX?: number;
  readonly aimZ?: number;
}
export const EMPTY_INPUT: Readonly<SimInput> = { moveX: 0, moveZ: 0, hurry: false, throw: false, interact: false };
export interface InputRecord { frame: number; input: SimInput }

export interface Player extends Vec2 { heading: number; bells: number; exposure: number }
export interface Bell extends Vec2 { id: number; active: boolean; flight: number; ring: number; fromX: number; fromZ: number; pitch: number }
export type SentinelMood = "patrol" | "listen" | "investigate" | "search" | "return";
export interface Sentinel extends Vec2 {
  id: string; name: string; homeRoom: RoomId; heading: number; mood: SentinelMood;
  heard: Vec2 | null; heardLoudness: number; heardFrame: number; wait: number;
  waypoint: number; heardCount: number; route: Vec2[]; suspicion: number;
}
export interface DoorState { open: boolean; amount: number }
export interface SoundEvent { id: number; kind: SoundKind; x: number; z: number; room: RoomId; loudness: number; age: number }
export interface Cue { id: number; text: string; detail: string; tone: "quiet" | "curious" | "danger" | "success"; age: number; x: number; z: number }
export interface Prompt { text: string; detail: string; kind: "door" | "chime" | "key" | "exit" | "bell" | "blocked" }
export interface SimState {
  frame: number; seed: number; rngDraws: number; phase: Phase; reason: string;
  player: Player; sentinels: Sentinel[]; bells: Bell[]; doors: Record<DoorId, DoorState>;
  room: RoomId; chimes: boolean[]; hasKey: boolean; throwCooldown: number; nextFootstep: number;
  lastAim: Vec2; sounds: SoundEvent[]; cues: Cue[]; alertFrames: number; prompt: Prompt | null;
  heardRooms: { room: RoomId; loudness: number }[]; pathSwitches: number; chimesPlayed: number;
}
export interface Sim {
  state(): SimState;
  step(input: SimInput): string[];
  reset(): void;
}

export function distance(a: Vec2, b: Vec2): number { return Math.hypot(a.x - b.x, a.z - b.z); }
export function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }
export function contains(rect: Rect, point: Vec2): boolean {
  return Math.abs(point.x - rect.x) <= rect.w / 2 && Math.abs(point.z - rect.z) <= rect.d / 2;
}
/** Thresholds are walkable exactly through a doorway; shared corners remain solid. */
export function roomAt(point: Vec2): RoomId {
  for (const id of ROOM_IDS) if (contains(ROOMS[id].rect, point)) return id;
  for (const id of DOOR_IDS) if (Math.hypot(point.x - DOORS[id].x, point.z - DOORS[id].z) < 1.05) return DOORS[id].a;
  return "vestibule";
}
export function directAttenuation(room: RoomId, point: Vec2): number {
  const r = ROOMS[room].rect;
  const dx = Math.max(r.x - r.w / 2 - point.x, point.x - r.x - r.w / 2, 0);
  const dz = Math.max(r.z - r.d / 2 - point.z, point.z - r.z - r.d / 2, 0);
  return 1 / (1 + (Math.hypot(dx, dz) + distance(ROOMS[room].center, point)) * 0.055);
}
/**
 * Route-local acoustics, not an engine audio.acoustics integration.
 * Weighted Dijkstra propagates through the same door graph as movement.
 * Closed doors carry muffled sound but no actors; the tuning door is sealed.
 */
export function propagateSound(source: Vec2, strength: number, doors: Record<DoorId, DoorState>): { room: RoomId; loudness: number }[] {
  const sourceRoom = roomAt(source);
  const best = new Map<RoomId, number>([[sourceRoom, strength]]);
  const pending = new Set<RoomId>(ROOM_IDS);
  while (pending.size) {
    let current: RoomId | null = null;
    let currentLoudness = 0;
    for (const room of pending) {
      const candidate = best.get(room) ?? 0;
      if (candidate > currentLoudness) { current = room; currentLoudness = candidate; }
    }
    if (!current) break;
    pending.delete(current);
    for (const id of DOOR_IDS) {
      const door = DOORS[id];
      if (door.a !== current && door.b !== current) continue;
      if (id === "resonance" && !doors[id].open) continue;
      const nextRoom = door.a === current ? door.b : door.a;
      const transmission = doors[id].open ? 0.77 : 0.14;
      const value = currentLoudness * directAttenuation(current, door) * transmission;
      if (value > (best.get(nextRoom) ?? 0) * 1.001) best.set(nextRoom, value);
    }
  }
  return ROOM_IDS.filter((room) => (best.get(room) ?? 0) >= TUNING.hearingThreshold)
    .map((room) => ({ room, loudness: best.get(room) ?? 0 }))
    .sort((a, b) => b.loudness - a.loudness || a.room.localeCompare(b.room));
}
export function linkBetween(a: RoomId, b: RoomId): DoorId | null {
  for (const id of DOOR_IDS) if ((DOORS[id].a === a && DOORS[id].b === b) || (DOORS[id].b === a && DOORS[id].a === b)) return id;
  return null;
}
function insideRect(point: Vec2, rect: Rect, margin: number): boolean {
  return Math.abs(point.x - rect.x) < rect.w / 2 + margin && Math.abs(point.z - rect.z) < rect.d / 2 + margin;
}
export function walkable(point: Vec2, doors: Record<DoorId, DoorState>, margin = TUNING.playerRadius): boolean {
  let inRoom = false;
  for (const id of ROOM_IDS) if (contains(ROOMS[id].rect, point)) { inRoom = true; break; }
  if (!inRoom) {
    for (const id of DOOR_IDS) if (doors[id].open && Math.hypot(point.x - DOORS[id].x, point.z - DOORS[id].z) < 1.03 - margin * 0.2) { inRoom = true; break; }
  }
  if (!inRoom) return false;
  // Shared borders have a literal aperture; no ghosts through marble corners.
  for (const id of DOOR_IDS) {
    const door = DOORS[id];
    const d = DOORS[id].axis === "x" ? Math.abs(point.z - door.z) : Math.abs(point.x - door.x);
    const along = door.axis === "x" ? Math.abs(point.x - door.x) : Math.abs(point.z - door.z);
    if (d < 0.24 + margin && along > 1.07 - margin && along < 2.9 + margin) return false;
  }
  for (const rect of OBSTACLES) if (insideRect(point, rect, margin)) return false;
  for (const id of DOOR_IDS) {
    const door = DOORS[id];
    if (doors[id].open) continue;
    if (distance(point, door) < 1.1 + margin * 0.3) return false;
  }
  return true;
}
/** Fingerprint for regression fixtures; no wall clock or renderer state. */
export function stateDigest(state: SimState): string {
  const compact = JSON.stringify(state, (_key, value: unknown) => typeof value === "number" ? Math.round(value * 10000) / 10000 : value);
  let hash = 2166136261;
  for (let i = 0; i < compact.length; i++) hash = Math.imul(hash ^ compact.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}
