import {
  DEFAULT_SEED,
  FIXED_DT,
  MIN_ACTIVE,
  clamp,
  distance,
  isPointInside,
  isVentKind,
  type Creature,
  type InputAction,
  type Placement,
  type Point,
  type Scenario,
  type Sim,
  type SimEvent,
  type SimState,
  type Species,
  type VentKind
} from "./contract.js";
import { NURSERY, ROOST, SCENARIOS } from "./scenarios.js";

export const SPECIES: Readonly<Record<Species, {
  readonly label: string;
  readonly trait: string;
  readonly speed: number;
  readonly wind: number;
  readonly cohesion: number;
  readonly dewReach: number;
}>> = {
  zephyr: { label: "Zephyr", trait: "Long wings read distant currents", speed: 1.45, wind: 1.18, cohesion: 0.8, dewReach: 0.67 },
  mote: { label: "Mote", trait: "Golden whiskers gather nearby dew", speed: 1.23, wind: 0.9, cohesion: 1, dewReach: 1.12 },
  nimbus: { label: "Nimbus", trait: "Rounded wings resist scatter", speed: 1.1, wind: 0.75, cohesion: 1.5, dewReach: 0.72 }
};

const SPECIES_ORDER: readonly Species[] = ["zephyr", "mote", "nimbus"];
// Vector equations stay in the xz plane; the engine only draws these coordinates.
function length(x: number, z: number): number { return Math.hypot(x, z); }
function rotate(d: number): number { return ((d % 8) + 8) % 8; }
function direction(index: number): { x: number; z: number } {
  const angle = rotate(index) * Math.PI / 4;
  return { x: Math.cos(angle), z: Math.sin(angle) };
}
function snap(v: number): number { return Math.round(v * 2) / 2; }
function quorum(v: number): number { return Math.round(v * 1e6) / 1e6; }
function hash(value: number): string { return (value >>> 0).toString(16).padStart(8, "0"); }
function mix(state: number, value: string): number {
  let hashValue = state;
  for (let i = 0; i < value.length; i += 1) hashValue = Math.imul(hashValue ^ value.charCodeAt(i), 16777619);
  return hashValue;
}
function seeded(index: number, seed: number): number {
  let x = (Math.imul(index + 1, 374761393) + seed) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
function localFlocking(a: Creature, b: Creature): { x: number; z: number } {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  const close = Math.hypot(dx, dz);
  if (close >= 0.7) return { x: 0, z: 0 };
  // Stable ids resolve exactly coincident neighbours without random jitter.
  if (close === 0) {
    const sign = a.id < b.id ? -1 : 1;
    return { x: sign * 0.35, z: sign * (a.id % 2 === 0 ? 0.35 : -0.35) };
  }
  return { x: dx * 0.5, z: dz * 0.5 };
}
function discCrosses(a: Point, b: Point, x: number, z: number, radius: number): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const squared = dx * dx + dz * dz;
  if (squared === 0) return Math.hypot(a.x - x, a.z - z) < radius;
  const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / squared, 0, 1);
  return Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < radius;
}

function createSimFrom(totalScore: number, seed: number, stage: number): Sim {
  const scenario = SCENARIOS[stage] ?? SCENARIOS[0]!;
  const roster: Creature[] = Array.from({ length: scenario.flockSize }, (_, id) => {
    const angle = id * 2.399963;
    const radius = Math.sqrt(id / scenario.flockSize) * 1.8;
    return {
      id, species: SPECIES_ORDER[id % 3]!, active: true,
      x: NURSERY.x + Math.cos(angle) * radius,
      z: NURSERY.z + Math.sin(angle) * radius,
      vx: 0, vz: 0, heading: 0, phase: seeded(id, seed) * Math.PI * 2,
      altitude: 0.2, scatter: 0, safeTime: 0, strayTime: 0
    };
  });
  const state: SimState = {
    seed, tick: 0, elapsed: 0, status: "playing", reason: null, stage,
    score: totalScore, stageScore: 0, dewCollected: 0, dewProgress: 0,
    courage: 100, gustTimer: 0, gustNumber: 0, roostProgress: 0, roster,
    winds: [], collected: scenario.dew.map(() => false), placements: 0,
    rotations: 0, recalls: 0, rosterEdits: 0, strays: 0, hazardTicks: 0
  };
  let events: SimEvent[] = [];

  function activeCount(): number {
    let count = 0;
    for (const creature of roster) if (creature.active) count += 1;
    return count;
  }
  function safeCount(): number {
    let count = 0;
    for (const creature of roster) if (creature.active && creature.safeTime > 0) count += 1;
    return count;
  }
  function apply(action: InputAction): void {
    if (action.type === "next" && state.status === "won" && stage < SCENARIOS.length - 1) return;
    if (state.status !== "playing") return;
    if (action.type === "roster") {
      const creature = roster[action.index];
      if (!creature || creature.safeTime > 0) return;
      if (creature.active && activeCount() <= MIN_ACTIVE) return;
      creature.active = !creature.active;
      if (creature.active) {
        creature.x = NURSERY.x + Math.cos(creature.id * 2.4) * 0.85;
        creature.z = NURSERY.z + Math.sin(creature.id * 2.4) * 0.85;
        creature.vx = creature.vz = 0;
      }
      state.rosterEdits += 1;
      events.push({ type: "roster", active: creature.active, species: creature.species });
      return;
    }
    if (action.type === "recall") {
      const old = state.winds[action.index];
      if (!old) return;
      state.winds.splice(action.index, 1);
      state.recalls += 1;
      events.push({ type: "recalled", x: old.x, z: old.z });
      return;
    }
    if (action.type === "rotate") {
      const zone = state.winds[action.index];
      if (!zone) return;
      // Ordering is fixed: reuse the latest selected zone for a drum beat.
      const coalesced = state.winds.find((v) => v.kind === zone.kind && v.x === zone.x && v.z === zone.z);
      const target = coalesced ?? zone;
      target.direction = rotate(target.direction + 1);
      state.rotations += 1;
      events.push({ type: "rotated", x: target.x, z: target.z });
      return;
    }
    if (action.type === "place") {
      if (!Number.isFinite(action.x) || !Number.isFinite(action.z) || !isVentKind(action.kind)
        || !isPointInside(action.x, action.z, 0.5)) return;
      const x = snap(action.x);
      const z = snap(action.z);
      const existing = state.winds.find((v) => v.x === x && v.z === z);
      if (existing) {
        if (existing.kind === action.kind) return;
        existing.kind = action.kind;
        existing.direction = 0;
        events.push({ type: "placed", x, z, kind: action.kind });
        return;
      }
      if (state.winds.length >= scenario.capacity) return;
      state.winds.push({ x, z, kind: action.kind, direction: 0 });
      state.placements += 1;
      events.push({ type: "placed", x, z, kind: action.kind });
    }
  }

  function wind(creature: Creature): { x: number; z: number; soaring: boolean } {
    let x = 0.035 + 0.015 * Math.sin(state.elapsed * 0.17 + state.stage);
    let z = 0.01 * Math.cos(state.elapsed * 0.21);
    let influence = 0;
    let soaring = false;
    for (const zone of state.winds) {
      const dx = creature.x - zone.x;
      const dz = creature.z - zone.z;
      const r = Math.hypot(dx, dz);
      if (r > 3.3) continue;
      const weight = (1 - r / 3.3) ** 2;
      const amount = weight * SPECIES[creature.species].wind;
      influence += weight;
      if (zone.kind === "breeze") {
        const dir = direction(zone.direction);
        x += dir.x * 2.6 * amount;
        z += dir.z * 2.6 * amount;
      } else if (zone.kind === "eddy") {
        if (r > 0.02) {
          // Screen coordinates x/z share the same sign as the vane's direction.
          x += ((-dz / r) * 2.5 - dx * 0.85) * amount;
          z += ((dx / r) * 2.5 - dz * 0.85) * amount;
        }
      } else {
        if (r > 0.02) {
          x += (dx / r) * 0.45 * weight;
          z += (dz / r) * 0.45 * weight;
        }
        soaring = soaring || r < 2.8;
      }
    }
    // Excessively overlapping zones never accrue beyond a bounded local gain.
    const scale = influence > 4 ? 4 / influence : 1;
    return { x: x * scale, z: z * scale, soaring };
  }

  function step(actions: Iterable<InputAction> = []): readonly SimEvent[] {
    const emitted: SimEvent[] = [];
    if (state.status !== "playing") return emitted;
    for (const action of actions) {
      // Resolve rotation targets, but intentionally do not replay placement history
      // or fold different palette slots into one tick. See input tests.
      const before = events.length;
      apply(action);
      emitted.push(...events.slice(before));
    }
    state.tick += 1;
    state.elapsed = state.tick * FIXED_DT;
    state.gustTimer += FIXED_DT;
    const gustInterval = 19 - state.stage * 3;
    if (state.gustTimer >= gustInterval) {
      state.gustTimer -= gustInterval;
      state.gustNumber += 1;
      events.push({ type: "gust", x: Math.sin(state.gustNumber * 2.4) * 5, z: Math.cos(state.gustNumber * 1.6) * 3 });
    }
    const gustAge = state.gustTimer;
    const gustAngle = state.gustNumber * 2.4;

    for (const c of roster) {
      if (!c.active) { c.vx = c.vz = 0; continue; }
      const traits = SPECIES[c.species];
      const previousX = c.x;
      const previousZ = c.z;
      let cx = 0, cz = 0, avx = 0, avz = 0, count = 0;
      let forceX = 0, forceZ = 0;
      for (const other of roster) {
        if (other.id === c.id || !other.active) continue;
        const dx = other.x - c.x;
        const dz = other.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d < 4.5) {
          cx += other.x; cz += other.z; avx += other.vx; avz += other.vz; count += 1;
        }
        const near = localFlocking(c, other);
        forceX += near.x * 2;
        forceZ += near.z * 2;
      }
      if (count > 0) {
        forceX += (cx / count - c.x) * 0.3 * traits.cohesion;
        forceZ += (cz / count - c.z) * 0.3 * traits.cohesion;
        forceX += (avx / count - c.vx) * 0.18;
        forceZ += (avz / count - c.vz) * 0.18;
      }
      const air = wind(c);
      forceX += air.x * 1.8;
      forceZ += air.z * 1.8;
      if (c.species === "zephyr") {
        const nearest = state.winds.reduce((best, zone) => {
          const d = distance(c, zone);
          return !best || d < best.d ? { zone, d } : best;
        }, null as null | { zone: Placement; d: number });
        if (nearest && nearest.d < 6.6 && nearest.zone.kind === "breeze") {
          const dir = direction(nearest.zone.direction);
          forceX += dir.x * 0.8; forceZ += dir.z * 0.8;
        }
      }
      for (let i = 0; i < scenario.dew.length; i += 1) {
        const dew = scenario.dew[i]!;
        if (state.collected[i]) continue;
        const dx = dew.x - c.x;
        const dz = dew.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d < traits.dewReach) {
          state.collected[i] = true;
          state.dewCollected += 1;
          // Integer score avoids any wall-clock or renderer-dependent reward.
          state.stageScore += 100;
          events.push({ type: "dew", x: dew.x, z: dew.z, id: i });
        } else if (d < 1.6 && d > 0.01) {
          forceX += dx / d * 0.45 * (c.species === "mote" ? 2 : 1);
          forceZ += dz / d * 0.45 * (c.species === "mote" ? 2 : 1);
        }
      }
      if (state.dewCollected >= scenario.dewRequired) {
        const dx = ROOST.x - c.x;
        const dz = ROOST.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.01 && d < 14) {
          const weight = c.species === "nimbus" ? 1.4 : 0.75;
          forceX += dx / d * weight;
          forceZ += dz / d * weight;
        }
      }
      for (const hazard of scenario.hazards) {
        const hx = hazard.x - c.x;
        const hz = hazard.z - c.z;
        const hd = Math.hypot(hx, hz);
        if (hd < hazard.radius + 2.4 && hd > 0.001) {
          const warning = (1 - hd / (hazard.radius + 2.4)) * 1.5;
          forceX -= hx / hd * warning;
          forceZ -= hz / hd * warning;
        }
        // Discs overlap sub-states deterministically. No canvas obstacle tax.
        if (distance(c, hazard) < hazard.radius && c.altitude < 0.85) {
          c.scatter = Math.min(6, c.scatter + FIXED_DT);
          state.hazardTicks += 1;
          state.courage = Math.max(0, state.courage - FIXED_DT * 1.7);
          if (Math.floor(c.scatter) > Math.floor(c.scatter - FIXED_DT)) {
            emitted.push({ type: "hazard", x: c.x, z: c.z });
          }
          forceX += (c.x - hazard.x) * 1.4;
          forceZ += (c.z - hazard.z) * 1.4;
        }
      }
      const roostDistance = Math.hypot(c.x - ROOST.x, c.z - ROOST.z);
      if (state.dewCollected >= scenario.dewRequired && roostDistance > 0.01 && roostDistance < 3.1) {
        forceX += (ROOST.x - c.x) / roostDistance * 2.5;
        forceZ += (ROOST.z - c.z) / roostDistance * 2.5;
      }
      const norm = length((c.x / 11), (c.z / 6.8));
      if (norm > 0.64) {
        forceX -= c.x * (norm - 0.64) * 7;
        forceZ -= c.z * (norm - 0.64) * 7;
      }
      if (gustAge < 1.2) {
        const magnitude = Math.sin(gustAge / 1.2 * Math.PI) * (1.4 + state.stage * 0.3);
        const resistance = c.species === "nimbus" ? 0.35 : 1;
        forceX += Math.cos(gustAngle) * magnitude * resistance;
        forceZ += Math.sin(gustAngle) * magnitude * resistance;
      }
      c.scatter = Math.max(0, c.scatter - FIXED_DT * 0.4);
      const scatter = Math.min(2.6, c.scatter);
      forceX += Math.sin(c.phase + state.elapsed * 5) * scatter * 2;
      forceZ += Math.cos(c.phase + state.elapsed * 5) * scatter * 2;
      // Wing micro-motions are biological noise only, not authored trajectories.
      forceX += Math.sin(c.phase + state.elapsed * 0.9) * 0.16;
      forceZ += Math.cos(c.phase * 1.3 + state.elapsed) * 0.16;
      const acceleration = 1 - Math.exp(-3.7 * FIXED_DT);
      const maxSpeed = traits.speed * (c.scatter > 1 ? 1.15 : 1);
      const drag = Math.exp(-1.1 * FIXED_DT);
      const docking = state.dewCollected >= scenario.dewRequired && Math.hypot(c.x - ROOST.x, c.z - ROOST.z) < 2.7;
      const nextVx = (c.vx + forceX * acceleration) * (docking ? 0.88 : drag);
      const nextVz = (c.vz + forceZ * acceleration) * (docking ? 0.88 : drag);
      const nextSpeed = length(nextVx, nextVz);
      const correction = nextSpeed > maxSpeed ? maxSpeed / nextSpeed : 1;
      c.vx = quorum(nextVx * correction);
      c.vz = quorum(nextVz * correction);
      c.x = quorum(c.x + c.vx * FIXED_DT);
      c.z = quorum(c.z + c.vz * FIXED_DT);
      // Infer a crossing for small-radius hazards too: segment-to-disc
      // detection cannot hide an impact between fixed simulation states.
      if (c.altitude < 0.85) for (const hazard of scenario.hazards) {
        if (discCrosses(previousX === c.x && previousZ === c.z ? c : { x: previousX, z: previousZ }, c, hazard.x, hazard.z, hazard.radius * 0.72)) {
          c.scatter = Math.max(c.scatter, 0.3);
        }
      }
      if (length(c.vx, c.vz) > 0.1) c.heading = Math.atan2(c.vx, c.vz);
      if (air.soaring) c.altitude += (2.3 - c.altitude) * (1 - Math.exp(-5 * FIXED_DT));
      else c.altitude += (0.22 - c.altitude) * (1 - Math.exp(-2.5 * FIXED_DT));
      c.phase += FIXED_DT * (4 + length(c.vx, c.vz));
      const rd = Math.hypot(c.x - ROOST.x, c.z - ROOST.z);
      if (state.dewCollected >= scenario.dewRequired && rd < 2.1) {
        if (c.safeTime === 0) events.push({ type: "safe", x: c.x, z: c.z, species: c.species });
        c.safeTime += FIXED_DT;
      } else c.safeTime = 0;
      if (!isPointInside(c.x, c.z, 0.1)) {
        c.strayTime += FIXED_DT;
        if (c.strayTime >= 4) {
          c.active = false;
          state.strays += 1;
          state.stageScore = Math.max(0, state.stageScore - 250);
          events.push({ type: "stray", x: c.x, z: c.z });
        }
      } else c.strayTime = Math.max(0, c.strayTime - FIXED_DT * 2);
    }
    state.score = totalScore + state.stageScore;
    if (safeCount() === activeCount() && activeCount() >= MIN_ACTIVE) state.roostProgress += FIXED_DT;
    else state.roostProgress = 0;
    if (state.roostProgress >= 2.4) {
      state.status = "won";
      state.reason = `${state.dewCollected} dew motes gathered · ${safeCount()} companions roosting`;
      state.stageScore += safeCount() * 200 + Math.ceil(scenario.duration - state.elapsed) * 8;
      state.score = totalScore + state.stageScore;
      events.push({ type: "won", score: state.stageScore });
    } else if (activeCount() < MIN_ACTIVE || state.courage <= 0 || state.elapsed >= scenario.duration) {
      state.status = "lost";
      state.reason = activeCount() < MIN_ACTIVE ? "A few companions took shelter. Leave more space from the island rim."
        : state.courage <= 0 ? "The flock needs a rest. Try a lift vane above the thunder gardens."
          : "The rain reached the meadow. Gather the dew before calling the roost.";
      events.push({ type: "lost", score: state.stageScore });
    }
    return emitted;
  }

  const sim: Sim = {
    state, scenario, step,
    drainEvents() { const result = events; events = []; return result; },
    digest() {
      let value = mix(2166136261, `${seed}:${stage}:${state.tick}:${state.status}:${state.dewCollected}:${state.score}`);
      for (const c of roster) value = mix(value, `${c.id},${c.active},${c.x},${c.z},${c.vx},${c.vz},${c.altitude},${c.scatter},${c.safeTime}`);
      for (const v of state.winds) value = mix(value, `${v.x},${v.z},${v.direction},${v.kind}`);
      return hash(value);
    }
  };
  return sim;
}

export function createSimulation(seed: number = DEFAULT_SEED): Sim {
  return createSimFrom(0, seed, 0);
}

/** Progression retains score and seed, resetting the exact next-stage input record. */
export function advance(sim: Sim): Sim | null {
  if (sim.state.status !== "won") return null;
  const next = sim.state.stage + 1;
  return next < SCENARIOS.length ? createSimFrom(sim.state.score, sim.state.seed, next) : createSimulation(sim.state.seed);
}
