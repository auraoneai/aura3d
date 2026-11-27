/**
 * Neon Swarm seeded wave tables.
 *
 * Pure module: a mulberry32 PRNG drives every spawn decision (edge, slide
 * parameter, archetype) so the same seed replays an identical wave. The unit
 * suite pins exact schedules; the browser spec uses the default seed.
 *
 * The redesign is a finite five-stage run. Counts escalate to a 320-drone
 * finale. Waves 1-4 trickle in from the arena edges; the finale drops in as an
 * encirclement: a seeded ring of drones around the player over 2 s, so 300+
 * are alive at once in ordinary play (a 20 s edge trickle measured a 226-238
 * peak under autoplay, because drones died as fast as they arrived). Every
 * wave still uses a seeded schedule; the unit suite replays the seeded
 * autoplay campaign and checks the 300+ peak and the burst that follows.
 */
import { spawnPointOnEdge } from "./arena";

export type DroneArchetype = "grunt" | "elite";

export interface SpawnEvent {
  /** Seconds after the wave started when this drone enters the arena. */
  readonly atSeconds: number;
  readonly edge: "north" | "south" | "east" | "west";
  /** Slide along the edge in [0, 1]; derived from the seeded RNG. */
  readonly t: number;
  readonly archetype: DroneArchetype;
  /** Sequential id inside the wave, stable for evidence checksums. */
  readonly index: number;
  /**
   * Finale encirclement: angle (radians) and radius (m) of the ring slot around
   * the player's position at spawn time. Absent for edge spawns.
   */
  readonly ring?: { readonly angle: number; readonly radius: number };
}

export interface WaveSpec {
  readonly wave: number;
  readonly droneCount: number;
  readonly eliteCount: number;
  readonly gruntCount: number;
  readonly spawnWindowSeconds: number;
  /** Speed multiplier applied to every drone this wave (4% compounding). */
  readonly speedMultiplier: number;
  readonly intermissionSeconds: number;
}

/** Intermission length between waves (pickup doors window). */
export const INTERMISSION_SECONDS = 10;

/** Elite drones are introduced in wave two and become the wave-four focus. */
export function isEliteWave(wave: number): boolean {
  return wave >= 2;
}

const CAMPAIGN_WAVES = [
  { droneCount: 36, eliteCount: 0, spawnWindowSeconds: 8, speedMultiplier: 1 },
  { droneCount: 84, eliteCount: 8, spawnWindowSeconds: 10, speedMultiplier: 1.05 },
  { droneCount: 168, eliteCount: 18, spawnWindowSeconds: 13, speedMultiplier: 1.1 },
  { droneCount: 248, eliteCount: 40, spawnWindowSeconds: 16, speedMultiplier: 1.16 },
  { droneCount: 320, eliteCount: 48, spawnWindowSeconds: 2, speedMultiplier: 1.22 }
] as const;

/** Finale ring: slots start just outside the 9.4 m burst radius and close in. */
const RING_INNER_RADIUS = 8.8;
const RING_BANDS = 4;
const RING_BAND_STEP = 1.2;

/** Deterministic spec for one of the five authored campaign waves. */
export function waveSpec(wave: number): WaveSpec {
  const boundedWave = Math.max(1, Math.min(CAMPAIGN_WAVES.length, Math.floor(wave)));
  const authored = CAMPAIGN_WAVES[boundedWave - 1]!;
  return {
    wave: boundedWave,
    droneCount: authored.droneCount,
    eliteCount: authored.eliteCount,
    gruntCount: authored.droneCount - authored.eliteCount,
    spawnWindowSeconds: authored.spawnWindowSeconds,
    speedMultiplier: authored.speedMultiplier,
    intermissionSeconds: INTERMISSION_SECONDS
  };
}

/**
 * Mulberry32 - tiny deterministic PRNG. Same seed => identical sequence on
 * every platform (pure 32-bit integer math, no Math.random anywhere).
 */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  if (state === 0) state = 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EDGES: readonly ("north" | "south" | "east" | "west")[] = ["north", "south", "east", "west"];

/**
 * Full deterministic spawn schedule for one wave. Spawns are spread evenly
 * across the spawn window; the RNG only picks the edge and the slide position,
 * so pacing is stable while layouts vary per seed.
 */
export function waveSpawnSchedule(spec: WaveSpec, seed: number): readonly SpawnEvent[] {
  const random = createSeededRandom(seed ^ (spec.wave * 0x85ebca6b));
  const events: SpawnEvent[] = [];
  let eliteRemaining = spec.eliteCount;
  for (let index = 0; index < spec.droneCount; index += 1) {
    const atSeconds = spec.spawnWindowSeconds * (index / Math.max(1, spec.droneCount));
    // Elites arrive in the back half of the wave so the escalation reads.
    const forceElite = eliteRemaining > 0 && index >= spec.droneCount - spec.eliteCount;
    const randomElite = eliteRemaining > 0 && random() < 0.18;
    const archetype: DroneArchetype = forceElite || randomElite ? "elite" : "grunt";
    if (archetype === "elite") eliteRemaining -= 1;
    const edge = EDGES[Math.floor(random() * EDGES.length)] ?? "north";
    const t = random();
    if (spec.wave === CAMPAIGN_WAVES.length) {
      // Golden-angle ring order: every spawn instant adds drones all round the
      // player, so the ring closes evenly instead of filling one side first.
      const angle = (index * 2.399963 + random() * 0.18) % (Math.PI * 2);
      const radius = RING_INNER_RADIUS + (index % RING_BANDS) * RING_BAND_STEP + random() * 0.6;
      events.push({ atSeconds, edge, t, archetype, index, ring: { angle, radius } });
    } else {
      events.push({ atSeconds, edge, t, archetype, index });
    }
  }
  // Any elites the RNG skipped land at the end of the schedule.
  let tail = events.length;
  while (eliteRemaining > 0 && tail > 0) {
    tail -= 1;
    const event = events[tail];
    if (event && event.archetype === "grunt") {
      events[tail] = { ...event, archetype: "elite" };
      eliteRemaining -= 1;
    }
  }
  return events;
}

/** Stable per-run checksum input for evidence (FNV-1a over the schedule). */
export function scheduleChecksum(events: readonly SpawnEvent[]): number {
  let hash = 0x811c9dc5;
  for (const event of events) {
    const parts: (string | number)[] = [event.index, event.atSeconds.toFixed(2), event.edge, event.t.toFixed(4), event.archetype];
    if (event.ring) parts.push(event.ring.angle.toFixed(4), event.ring.radius.toFixed(3));
    const token = parts.join("|");
    for (let i = 0; i < token.length; i += 1) {
      hash ^= token.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
  }
  return hash >>> 0;
}

/**
 * World spawn point for one schedule event: edge spawns slide along the outer
 * play rectangle; finale ring slots sit around the player and are clamped to
 * the current (inset) play rectangle, so the ring presses against the walls
 * rather than spawning outside them.
 */
export function spawnPointFor(
  event: SpawnEvent,
  player: { readonly x: number; readonly z: number },
  rect: { readonly minX: number; readonly maxX: number; readonly minZ: number; readonly maxZ: number }
): { readonly x: number; readonly z: number } {
  if (!event.ring) return spawnPointOnEdge(event.edge, event.t);
  const margin = 0.6;
  return {
    x: Math.min(rect.maxX - margin, Math.max(rect.minX + margin, player.x + Math.cos(event.ring.angle) * event.ring.radius)),
    z: Math.min(rect.maxZ - margin, Math.max(rect.minZ + margin, player.z + Math.sin(event.ring.angle) * event.ring.radius))
  };
}
