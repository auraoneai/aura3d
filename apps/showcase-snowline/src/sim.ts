/**
 * Snowline's entire game rules. No DOM, renderer, timers, audio or Math.random:
 * replaying these commands at FIXED_DT must produce identical outcome hashes.
 *
 * NAVIGATION SCOPE: handcrafted walkable corridors and local escort steering;
 * no engine navmesh, MPM fabric, physics snow or deformable mesh is claimed.
 */

export const FIXED_DT = 1 / 60;
export const SEED = 0x51f0a11;
export const BLIZZARD_SECONDS = 270;
export const REFUGE = Object.freeze({ x: 0, z: 50 });
export const FORK = Object.freeze({ x: 0, z: 21 });
export const PASSAGE = Object.freeze({ x: 0, z: -39 });
export type Zone = "village" | "ridge" | "forest" | "pass" | "refuge";
export type Route = "ridge" | "forest";
export type HikerStatus = "stranded" | "warming" | "escorting" | "waiting" | "safe" | "lost";
export interface Vec2 { readonly x: number; readonly z: number }
export interface Input {
  readonly moveX: number;
  readonly moveZ: number;
  readonly interact: boolean;
  readonly sprint: boolean;
  readonly wait: boolean;
  readonly route?: Route;
}
export interface Hiker {
  readonly id: string;
  readonly name: string;
  x: number;
  z: number;
  warmth: number;
  status: HikerStatus;
  progress: number;
  facing: number;
  walkTime: number;
}
export interface Footprint { x: number; z: number; angle: number; side: number; age: number }
export interface TrailClue { x: number; z: number; angle: number; route: Route | "shared"; hiker: string }
export interface GameEvent { tick: number; kind: string; message: string; x: number; z: number }
export interface SnowlineState {
  readonly seed: number;
  tick: number;
  elapsed: number;
  player: { x: number; z: number; facing: number; warmth: number; stamina: number; walkTime: number };
  hikers: Hiker[];
  warmPacks: number;
  rescued: number;
  route: Route | null;
  passage: boolean;
  clearProgress: number;
  footprintDistance: number;
  footprints: Footprint[];
  discoveredClues: number[];
  accumulation: number;
  rng: number;
  result: "won" | "lost" | null;
  failure: string;
  score: number;
  routeChanges: number;
  lastRouteChange: number;
  distance: number;
  stabilityTime: number;
  lastEvent: string;
  events: GameEvent[];
}
export const NEUTRAL_INPUT: Input = Object.freeze({ moveX: 0, moveZ: 0, interact: false, sprint: false, wait: false });
export const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
export const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
export const remainingSeconds = (s: SnowlineState) => Math.max(0, BLIZZARD_SECONDS - s.elapsed);
export const escorting = (s: SnowlineState) => s.hikers.filter(h => h.status === "escorting" || h.status === "waiting" || h.status === "warming");
export const livingRescues = (s: SnowlineState) => s.hikers.filter(h => h.status !== "lost").length;

function random(s: SnowlineState): number {
  s.rng = (Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng) + 0x6d2b79f5) >>> 0;
  let t = Math.imul(s.rng ^ (s.rng >>> 7), 61 | s.rng);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function createSnowline(seed = SEED): SnowlineState {
  return {
    seed, tick: 0, elapsed: 0,
    player: { x: 0, z: 54, facing: Math.PI, warmth: 100, stamina: 100, walkTime: 0 },
    hikers: [
      { id: "mara", name: "Mara", x: -11, z: -65, warmth: 67, status: "stranded", progress: 0, facing: 0.3, walkTime: 0 },
      { id: "ren", name: "Ren", x: 12, z: -76, warmth: 55, status: "stranded", progress: 0, facing: -0.5, walkTime: 0 },
      { id: "sol", name: "Sol · optional", x: -14, z: -88, warmth: 45, status: "stranded", progress: 0, facing: 0, walkTime: 0 },
    ],
    warmPacks: 3, rescued: 0, route: null, passage: false, clearProgress: 0, footprintDistance: 0,
    footprints: [], discoveredClues: [], accumulation: 0.1, rng: seed >>> 0, result: null, failure: "", score: 0,
    routeChanges: 0, lastRouteChange: -100, distance: 0, stabilityTime: 0, lastEvent: "Radio: hikers missing beyond the pass.", events: [],
  };
}

/** Existing directional traces, already placed between the clutter and the cliffs. */
export const TRAIL_CLUES: readonly TrailClue[] = (() => {
  const result: TrailClue[] = [];
  const paths: { route: TrailClue["route"]; hiker: string; points: readonly Vec2[]; gaps?: readonly number[] }[] = [
    { route: "shared", hiker: "mara", points: [REFUGE, FORK], gaps: [0, 1, 5, 6, 9] },
    { route: "ridge", hiker: "mara", points: [{ x: -15, z: 17 }, { x: -22, z: -13 }, { x: -12, z: -33 }, PASSAGE] },
    { route: "forest", hiker: "ren", points: [{ x: 15, z: 17 }, { x: 23, z: -13 }, { x: 12, z: -33 }, PASSAGE] },
    { route: "shared", hiker: "mara", points: [PASSAGE, { x: -11, z: -65 }] },
    { route: "shared", hiker: "ren", points: [{ x: -8, z: -65 }, { x: 12, z: -76 }] },
    { route: "shared", hiker: "sol", points: [{ x: 9, z: -77 }, { x: -14, z: -88 }] },
  ];
  for (const path of paths) {
    let index = 0;
    for (let p = 0; p < path.points.length - 1; p++) {
      const a = path.points[p]!, b = path.points[p + 1]!;
      const angle = Math.atan2(b.x - a.x, b.z - a.z);
      const n = Math.ceil(distance(a, b) / 2.8);
      for (let j = 0; j < n; j++, index++) {
        if (path.gaps?.includes(index)) continue;
        const t = j / n;
        result.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, angle, route: path.route, hiker: path.hiker });
      }
    }
  }
  return Object.freeze(result.map(c => Object.freeze(c)));
})();

export function zoneAt(x: number, z: number): Zone {
  if (distance({ x, z }, REFUGE) < 8.5) return "refuge";
  if (z > 28) return "village";
  if (z < -34) return "pass";
  if (x < -5) return "ridge";
  if (x > 5) return "forest";
  return "pass";
}

export function terrainAt(x: number, z: number, elapsed = 0) {
  const zone = zoneAt(x, z);
  const storm = clamp(elapsed / BLIZZARD_SECONDS, 0, 1);
  // Frozen snow is cheaper on the ridge pocket path, but its wind steals warmth.
  // Soft snow under the spruce canopy takes more time/energy to wade through.
  if (zone === "refuge") return { zone, snow: 0.12, speed: 1, stamina: 0.45, cold: -5.8, sheltered: true };
  if (zone === "village") return { zone, snow: 0.22, speed: 1, stamina: 0.62, cold: 0.075 + storm * 0.045, sheltered: false };
  if (zone === "ridge") return { zone, snow: 0.34, speed: 1.05, stamina: 0.95, cold: 0.25 + storm * 0.12, sheltered: false };
  if (zone === "forest") return { zone, snow: 0.86, speed: 0.80, stamina: 1.5, cold: 0.095 + storm * 0.055, sheltered: true };
  return { zone, snow: 0.52, speed: 0.96, stamina: 1.1, cold: 0.145 + storm * 0.09, sheltered: false };
}

/** Solid village buildings and the ravine separating the two approach corridors. */
export const BUILDINGS = Object.freeze([
  { x: -15, z: 45, w: 11, d: 9 }, { x: 15, z: 45, w: 10, d: 9 },
  { x: -15, z: 31, w: 9, d: 7 }, { x: 17, z: 31, w: 10, d: 7 },
  { x: 0, z: 61, w: 8, d: 5 },
]);
export function canStand(x: number, z: number, s?: SnowlineState): boolean {
  if (x < -38 || x > 38 || z < -96 || z > 65) return false;
  if (z < 17 && z > -35 && Math.abs(x) < 7) return false; // the visible creek/ravine
  if (!(s?.passage) && Math.abs(x) < 5 && z < -35.5 && z > -42.5) return false;
  return !BUILDINGS.some(b => Math.abs(x - b.x) < b.w / 2 + 0.6 && Math.abs(z - b.z) < b.d / 2 + 0.6);
}

export function signalFor(s: SnowlineState, hiker: Hiker): string {
  const dx = hiker.x - s.player.x, dz = REFUGE.z - REFUGE.z; // explicitly keep cues independent of rendering
  void dz;
  const north = -hiker.z + s.player.z;
  const cardinal = Math.abs(dx) > Math.abs(north) * 1.7 ? (dx > 0 ? "east" : "west") : (north > 0 ? "north" : "south");
  return `${hiker.name} · ${distance(s.player, hiker).toFixed(0)} m ${cardinal}`;
}

export function surfaceSnow(x: number, z: number, elapsed: number): number {
  return terrainAt(x, z, elapsed).snow;
}
export function groundHeight(x: number, z: number): number {
  if (z > 24) return 0.1;
  const altitude = clamp((24 - z) / 125, 0, 1) * 5.6;
  return 0.1 + altitude + Math.sin(x * 0.08) * Math.cos(z * 0.065) * 0.6;
}

function emit(s: SnowlineState, kind: string, message: string, p: Vec2 = s.player): void {
  s.events.push({ tick: s.tick, kind, message, x: p.x, z: p.z });
  s.lastEvent = message;
  if (s.events.length > 80) s.events.shift();
}

export function objective(s: SnowlineState): string {
  if (s.result === "won") return `Expedition complete · ${s.rescued} hikers home`;
  if (s.result === "lost") return s.failure;
  if (!s.route) return "Choose your approach at the divide · 1 exposed ridge / 2 sheltered forest";
  if (!s.passage) {
    if (s.player.z > -25) return s.route === "ridge"
      ? "Follow intermittent bootprints along the exposed ridge pocket path"
      : "Follow intermittent bootprints through the deep, sheltered spruce trail";
    return "Clear the wind-packed drift at the saddle · hold E";
  }
  if (s.rescued < 2) {
    const active = s.hikers.find(h => h.status === "stranded" && h.id !== "sol");
    if (active && distance(s.player, active) < 5.5) return `${active.name}, share a warm pack · hold E · ${s.warmPacks} remaining`;
    if (escorting(s).length) return "Lead your stabilized party back to the amber refuge";
    return "Locate a stranded hiker · follow bootprints and the visible signal bearing";
  }
  return "Return with your party to the refuge · amber windows ahead";
}

export function chooseRoute(s: SnowlineState, route: Route): boolean {
  if (s.result || distance(s.player, FORK) > 12 || s.passage) return false;
  if (s.route !== route) {
    s.route = route;
    s.routeChanges++;
    emit(s, "route", route === "ridge"
      ? "Ridge selected · firmer snow, more wind exposure"
      : "Forest selected · sheltered, but deeper snow saps stamina");
    s.lastRouteChange = s.elapsed;
  }
  return true;
}

function blockedAction(s: SnowlineState): boolean {
  return !s.passage && distance(s.player, PASSAGE) < 6.2;
}
function actorInInteraction(s: SnowlineState): Hiker | undefined {
  return s.hikers.find(h => h.status === "stranded" && distance(s.player, h) < 4.5 && h.warmth > 0);
}
function clearPassage(s: SnowlineState, active: boolean, dt: number): void {
  if (s.passage) return;
  if (active && blockedAction(s)) {
    s.clearProgress = clamp(s.clearProgress + dt / 3.2, 0, 1);
    s.player.stamina = clamp(s.player.stamina - dt * (s.player.stamina > 0 ? 2.8 : -1));
    if (s.clearProgress >= 1) {
      s.passage = true;
      s.player.stamina = clamp(s.player.stamina + 18);
      for (const [index, clue] of TRAIL_CLUES.entries()) if (clue.z < -42 && clue.z > -64 && !s.discoveredClues.includes(index)) s.discoveredClues.push(index);
      emit(s, "passage", "Passage cleared · the trail markers are visible beyond the drift.", PASSAGE);
    }
  } else s.clearProgress = Math.max(0, s.clearProgress - dt * 0.06);
}
function stabilize(s: SnowlineState, active: boolean, dt: number): void {
  for (const h of s.hikers) {
    if (h.status !== "stranded") continue;
    const near = distance(s.player, h) < 4.5;
    if (active && near && s.warmPacks > 0 && !s.result) {
      h.progress = clamp(h.progress + dt / 2.6, 0, 1);
      h.warmth = clamp(h.warmth + dt * 6);
      if (h.progress >= 1) {
        h.status = "escorting";
        h.warmth = Math.max(86, h.warmth);
        s.warmPacks--;
        s.stabilityTime += 2.6;
        emit(s, "stabilized", `${h.name} stabilized with a warm pack · stay together.`, h);
      }
    } else {
      h.progress = Math.max(0, h.progress - dt * 0.1);
      const cold = zoneAt(h.x, h.z) === "pass" ? 0.045 : 0.065;
      h.warmth = clamp(h.warmth - dt * cold * (1 + s.elapsed / BLIZZARD_SECONDS));
      if (h.warmth <= 0) {
        h.status = "lost";
        emit(s, "hiker-lost", `${h.name}'s signal went quiet.`, h);
      }
    }
  }
}
function markClues(s: SnowlineState): void {
  // These are real world traces: approaching within 12 m adds them to the map;
  // no global all-knowing marker is revealed at start.
  for (const [index, clue] of TRAIL_CLUES.entries()) if (!s.discoveredClues.includes(index) && distance(s.player, clue) < 12) s.discoveredClues.push(index);
}
function movePlayer(s: SnowlineState, input: Input, dt: number): void {
  const mag = Math.hypot(input.moveX, input.moveZ);
  const moving = mag > 0.05 && !input.wait && !input.interact;
  const ground = terrainAt(s.player.x, s.player.z, s.elapsed);
  const followers = s.hikers.filter(h => h.status === "escorting").length;
  const sprinting = input.sprint && moving && s.player.stamina > 2;
  const movingCost = sprinting ? 1.0 + ground.snow * 1.35 : ground.snow > 0.7 ? 0.8 : 0;
  s.player.stamina = clamp(s.player.stamina + dt * (moving
    ? (sprinting ? -4.5 * ground.stamina - movingCost : 4.0 - movingCost - followers * 0.4)
    : 10));
  if (moving) {
    const scale = Math.min(1, 1 / mag);
    const speed = (sprinting ? 8.3 : 5.3) * ground.speed * (followers ? Math.max(0.85, 1 - followers * 0.055) : 1);
    const dx = input.moveX * scale * speed * dt, dz = input.moveZ * scale * speed * dt;
    // Slide along a wall instead of losing both components to an invalid diagonal.
    const nx = s.player.x + dx, nz = s.player.z + dz;
    if (canStand(nx, nz, s)) { s.player.x = nx; s.player.z = nz; }
    else if (canStand(nx, s.player.z, s)) s.player.x = nx;
    else if (canStand(s.player.x, nz, s)) s.player.z = nz;
    s.player.facing = Math.atan2(dx, dz);
    s.player.walkTime += dt * (sprinting ? 1.7 : 1);
    const travelled = Math.hypot(dx, dz);
    s.distance += travelled;
    s.footprintDistance += travelled;
    if (s.footprintDistance >= 0.58) {
      s.footprintDistance %= 0.58;
      const angle = s.player.facing;
      const side = s.footprints.length % 2 === 0 ? -1 : 1;
      s.footprints.push({ x: s.player.x + Math.cos(angle) * side * 0.15, z: s.player.z - Math.sin(angle) * side * 0.15, angle, side, age: 0 });
      if (s.footprints.length > 700) s.footprints.shift();
    }
  }
  s.player.warmth = clamp(s.player.warmth - dt * ground.cold * (sprinting ? 1.12 : 1));
}
function moveEscorts(s: SnowlineState, dt: number): void {
  const party = s.hikers.filter(h => h.status === "escorting" || h.status === "waiting" || h.status === "warming");
  for (const [index, h] of party.entries()) {
    const d = distance(h, s.player);
    if (d > 14) {
      if (h.status !== "waiting") emit(s, "wait", `${h.name} lost sight of you · slow down and regroup.`, h);
      h.status = "waiting";
    } else if (h.status === "waiting" && d < 7.5) h.status = "escorting";
    if (d > 2.8 + index * 1.4) {
      const speed = Math.min(8.5, (2.2 + d * 0.65));
      let goal: Vec2 = s.player;
      // Escort-only local waypoint steering: do not cut across the ravine.
      // It is deterministic corridor following, not a navmesh/pathfinding claim.
      if (Math.abs(h.x) > 7 && h.z < 17 && h.z > -35 && Math.abs(s.player.z - h.z) > 14) {
        goal = { x: h.x, z: h.z < -9 ? -28 : 26.2 };
      } else if (h.z >= 17 && h.z < 27.4 && s.player.z > 27) {
        // Funnel into the central village gap; the flanks are building walls.
        goal = { x: Math.sign(h.x || s.player.x) * 5.4, z: 27.6 };
      } else if (h.z <= -27 && h.z > -35 && s.player.z < -35) {
        goal = { x: Math.sign(h.x || s.player.x) * 10, z: -36 };
      }
      const followDistance = distance(h, goal);
      const step = Math.min(d, speed * dt * terrainAt(h.x, h.z, s.elapsed).speed);
      const dx = (goal.x - h.x) / Math.max(0.001, followDistance) * step, dz = (goal.z - h.z) / Math.max(0.001, followDistance) * step;
      if (canStand(h.x + dx, h.z + dz, s)) { h.x += dx; h.z += dz; }
      else if (canStand(h.x + dx, h.z, s)) h.x += dx;
      else if (canStand(h.x, h.z + dz, s)) h.z += dz;
      h.facing = Math.atan2(dx, dz);
      h.walkTime += dt;
    }
    h.warmth = clamp(h.warmth - dt * 0.035 * terrainAt(h.x, h.z, s.elapsed).cold / 0.1);
    if (distance(h, s.player) >= 2.8 + index * 1.4 && distance(h, REFUGE) > 7.4) continue;
    if (distance(s.player, REFUGE) < 8 && distance(h, REFUGE) < 8) {
      h.status = "safe";
      h.progress = 1;
      s.rescued++;
      emit(s, "rescued", `${h.name} is safe in the refuge · ${s.rescued} / 2 essential hikers.`, h);
    }
  }
}
function finish(s: SnowlineState): void {
  if (s.player.warmth <= 0) {
    s.result = "lost";
    s.failure = "Exposure · you ran out of warmth before reaching shelter.";
  } else if (remainingSeconds(s) <= 0) {
    s.result = "lost";
    s.failure = "Whiteout · the blizzard closed before two hikers reached the refuge.";
  } else if (livingRescues(s) + s.rescued < 2) {
    s.result = "lost";
    s.failure = "Signal lost · too few hikers remain to complete the rescue.";
  } else if (s.rescued >= 2 && distance(s.player, REFUGE) < 8) {
    s.result = "won";
    const ridgeBonus = s.route === "ridge" ? 250 : 0;
    s.score = s.rescued * 1000 + Math.round(s.player.warmth * 5) + Math.round(remainingSeconds(s) * 4) + s.warmPacks * 100 + ridgeBonus;
  }
  if (s.result) emit(s, s.result, s.result === "won" ? "Refuge reached · the kettle is on." : s.failure);
}
export function stepSnowline(s: SnowlineState, input: Input, dt: number = FIXED_DT): void {
  if (!(dt > 0) || dt > 0.1) throw new Error("Snowline requires a fixed step in (0, 0.1].");
  if (s.result) return;
  s.tick++;
  s.elapsed += dt;
  s.accumulation = clamp(s.accumulation + dt * (0.0015 + s.elapsed / BLIZZARD_SECONDS * 0.001), 0, 1);
  for (const p of s.footprints) p.age += dt;
  if (input.route) chooseRoute(s, input.route);
  clearPassage(s, input.interact && !input.route, dt);
  stabilize(s, input.interact && !input.route, dt);
  movePlayer(s, input, dt);
  moveEscorts(s, dt);
  markClues(s);
  // A small deterministic snow-drift nudge decides cosmetic flake placement only.
  if (s.tick % 120 === 0) random(s);
  if (s.player.stamina <= 0 && input.sprint && s.tick % 480 === 0) emit(s, "tired", "Catch your breath · deep snow punishes a sustained sprint.");
  finish(s);
}

export interface AutoplayDecision { readonly input: Input; readonly destination: string; readonly x: number; readonly z: number }
function waypoint(s: SnowlineState): { p: Vec2; destination: string; action?: boolean; route?: Route } {
  if (!s.route) return { p: FORK, destination: "trail divide", route: "ridge" };
  if (!s.passage && distance(s.player, FORK) > 4 && s.player.z > 23.5) return { p: FORK, destination: "trail divide", route: s.route };
  if (!s.passage) {
    if (s.player.z > 18 && distance(s.player, { x: s.route === "ridge" ? -16 : 16, z: 16 }) > 1.0) { const x = s.route === "ridge" ? -16 : 16; return { p: { x, z: 16 }, destination: `${s.route} entrance`, route: s.route }; }
    if (s.player.z > -24) { const x = s.route === "ridge" ? -22 : 22; return { p: { x, z: -27 }, destination: `${s.route} pocket path` }; }
    return { p: { x: 0, z: -37.8 }, destination: "blocked saddle", action: true };
  }
  const mara = s.hikers[0]!, ren = s.hikers[1]!;
  if (mara.status === "stranded") {
    if (s.player.z > -57) return { p: { x: -7, z: -58 }, destination: "Mara's old footprints" };
    return { p: mara, destination: "stabilize Mara", action: true };
  }
  if (mara.status !== "safe" && ren.status === "stranded") {
    if (s.player.z > -70) return { p: { x: 0, z: -71.4 }, destination: "regroup at marker seven" };
    return { p: ren, destination: "stabilize Ren", action: true };
  }
  if (s.player.z < -29) { const x = s.route === "ridge" ? -16 : 16; return { p: { x, z: -24 }, destination: "escort through cleared saddle" }; }
  if (s.player.z < 26) {
    const t = terrainAt(s.player.x, s.player.z, s.elapsed);
    if (s.route === "forest" || (s.player.warmth < 45 && t.sheltered)) {
      return { p: { x: 6, z: 27.4 }, destination: "sheltered return through spruce" };
    }
    return { p: { x: -6, z: 27.4 }, destination: "ridge return with party" };
  }
  if (s.player.z < 29) return { p: { x: 0, z: 29.6 }, destination: "regroup at the village approach" };
  return { p: { x: 0, z: 52 }, destination: "escort to amber refuge" };
}

/** A competent route-aware pilot; returns ordinary player commands, never state edits. */
export function autoplay(s: SnowlineState): AutoplayDecision {
  const target = waypoint(s);
  const d = distance(s.player, target.p);
  const nearbyHiker = s.hikers.find(h => h.status === "stranded" && distance(s.player, h) < 3.7);
  const act = (!s.passage && blockedAction(s)) || (target.action && d < 3.45) || !!nearbyHiker;
  const wait = escorting(s).some(h => distance(s.player, h) > 10);
  return {
    input: {
      moveX: d < 0.05 ? 0 : (target.p.x - s.player.x) / d,
      moveZ: d < 0.05 ? 0 : (target.p.z - s.player.z) / d,
      interact: act, sprint: !act && !wait && s.player.stamina > 18, wait,
...(s.route && target.route === s.route ? {} : target.route ? { route: target.route } : {}),
    },
    destination: target.destination, x: target.p.x, z: target.p.z,
  };
}

/** Stable outcome checksum (not security/authentication), with no wall-clock data. */
export function outcomeHash(s: SnowlineState): string {
  const values: string[] = [s.tick.toString(), s.elapsed.toFixed(6), s.result ?? "playing", s.score.toString(), s.rescued.toString(), s.warmPacks.toString(), s.route ?? "none", s.passage ? "1" : "0"];
  for (const v of [s.player.x, s.player.z, s.player.warmth, s.player.stamina, s.accumulation, s.distance]) values.push(v.toFixed(6));
  for (const h of s.hikers) { values.push(h.id, h.status, h.x.toFixed(6), h.z.toFixed(6), h.warmth.toFixed(6)); }
  for (const f of s.footprints) values.push(f.x.toFixed(3), f.z.toFixed(3), f.side.toString());
  let hash = 0x811c9dc5;
  for (const c of values.join("|")) { hash ^= c.charCodeAt(0); hash = Math.imul(hash, 0x01000193); }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
