import { CHAMBER_DATA, EMPTY_INPUT, FIXED_DT, MAX_SECONDS, SEED_DEFAULT, SIM_VERSION, chamberAt, clamp, copyInput, distance, round } from "./contract";
import type { Bed, Fauna, GameState, Input, Species, Vec2 } from "./contract";
import { botInput } from "./bot";

const FAUNA_LAYOUT: Array<[Species, number, number, number]> = [
  ["glass-grazer", 0, -12, 2], ["ribbonfish", 0, -8, 2.5], ["ribbonfish", 0, -6, -4], ["glass-grazer", 0, -11, -1.8],
  ["glass-grazer", 1, -2, 2.6], ["ribbonfish", 1, 1, 3.5], ["ribbonfish", 1, 1.5, -2], ["thorn-eel", 1, 3, -6.8],
  ["ribbonfish", 2, 7, 3.5], ["glass-grazer", 2, 11, 2.5], ["ribbonfish", 2, 7, -3.8], ["thorn-eel", 2, 11.5, -7.2],
];
const rand = (state: GameState): number => {
  // The ecology's seeded PRNG is part of the saved deterministic state.
  let x = state.seed | 0; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; state.seed = x >>> 0;
  return state.seed / 4294967296;
};
function emit(state: GameState, kind: GameState["impacts"][number]["kind"], position: Vec2, chamber: number, message: string): void {
  state.impacts.push({ id: state.nextImpact++, kind, x: position.x, z: position.z, chamber, message });
  if (state.impacts.length > 80) state.impacts.shift();
  state.banner = message;
}
export function createGame(seed = SEED_DEFAULT): GameState {
  return {
    version: SIM_VERSION, seed, tick: 0, status: "ready", failure: null,
    player: { x: -9, z: 7.2, vx: 0, vz: 0, heading: Math.PI },
    chambers: CHAMBER_DATA.map((room, i) => ({ ...room, pump: { ...room.pump }, valve: { ...room.valve }, canister: { ...room.canister }, beds: room.beds.map((p) => ({ ...p })), pressure: [39, 29, 21][i] ?? 21, habitat: [72, 66, 59][i] ?? 59, status: i === 0 ? "unlocked" : "locked", quietFor: 0, quietCooldown: 0, canisterUsed: false })),
    pumps: CHAMBER_DATA.map((room, chamber) => ({ chamber, position: { ...room.pump }, repair: 0, online: false })),
    beds: CHAMBER_DATA.flatMap((room, chamber) => room.beds.map((position) => ({ chamber, position: { ...position }, planted: false, growth: 0, health: 1 }))),
    fauna: FAUNA_LAYOUT.map(([species, chamber, x, z], id) => ({ id, species, chamber, position: { x, z }, velocity: { x: 0, z: 0 }, heading: 0, state: "graze", phase: id * 1.83, biteCooldown: 0 })),
    oxygen: 100, cuttings: 8, noise: [0, 0, 0], allocation: [60, 25, 15], unlocked: 0, biodiversity: 0, finishedBeds: 0, elapsed: 0,
    lastFlowTick: -1000, quietProgress: 0, score: 0, bot: false, tool: "repair", banner: "Nursery 01 needs you. Repair its brass pump.", impacts: [], nextImpact: 1,
    scoreBreakdown: { restoration: 0, biodiversity: 0, time: 0 },
  };
}
export function startGame(state: GameState): void {
  if (state.status === "ready") state.status = "playing";
}
export function restartGame(state: GameState, seed = SEED_DEFAULT): void {
  const replacement = createGame(seed); Object.assign(state, replacement);
}
function blocked(x: number, z: number): boolean {
  for (const room of CHAMBER_DATA) {
    if (Math.hypot(x - room.pump.x, z - room.pump.z) < 1.35) return true;
    if (Math.hypot(x - room.valve.x, z - room.valve.z) < 0.75) return true;
    for (const bed of room.beds) if (Math.abs(x - bed.x) < 1.9 && Math.abs(z - bed.z) < 1.15) return true;
  }
  return false;
}
function moveDiver(state: GameState, input: Input): void {
  let x = input.moveX, z = input.moveY; const length = Math.hypot(x, z);
  if (length > 1) { x /= length; z /= length; }
  const vx = x * 3.1, vz = z * 3.1;
  state.player.vx = vx; state.player.vz = vz;
  if (length > 0.06) state.player.heading = Math.atan2(vx, vz);
  const old = { x: state.player.x, z: state.player.z };
  let nx = clamp(old.x + vx * FIXED_DT, -13.65, 13.65), nz = clamp(old.z + vz * FIXED_DT, -9.45, 9.45);
  // Broken walls have a central arch. Closed pressure gates cannot be swum through.
  for (const [i, barrier] of [-4, 4].entries()) {
    if (Math.abs(nz) > 4.65 && (old.x - barrier) * (nx - barrier) <= 0) nx = old.x <= barrier ? barrier - 0.35 : barrier + 0.35;
    if (i >= state.unlocked && (old.x - barrier) * (nx - barrier) <= 0) nx = old.x <= barrier ? barrier - 0.35 : barrier + 0.35;
  }
  if (blocked(nx, old.z)) nx = old.x;
  if (blocked(nx, nz)) nz = old.z;
  state.player.x = nx; state.player.z = nz;
}
function redirectOxygen(state: GameState): void {
  const chamber = chamberAt(state.player.x), valve = state.chambers[chamber]?.valve;
  if (!valve || distance(state.player, valve) > 2.3 || chamber > state.unlocked) return;
  const delta = state.tick - state.lastFlowTick;
  if (delta < 15) return;
  state.lastFlowTick = state.tick;
  state.allocation = state.allocation.map((_, i) => i === chamber ? 72 : 14);
  emit(state, "flow", valve, chamber, `O₂ flow: ${Math.round(state.allocation[chamber])} units to habitat ${chamber + 1}. Network budget is fixed.`);
}
function useTool(state: GameState, input: Input, moving: boolean): void {
  const chamber = chamberAt(state.player.x), room = state.chambers[chamber];
  if (!room) return;
  redirectOxygen(state);
  const pump = state.pumps.find((candidate) => distance(state.player, candidate.position) < 2.3 && chamberAt(candidate.position.x) === chamber);
  const bed = state.beds.find((candidate) => candidate.chamber === chamber && distance(state.player, candidate.position) < 2.35);
  if (input.tool === "repair" && pump && !pump.online) {
    state.noise[chamber] = Math.max(state.noise[chamber] ?? 0, 48);
    pump.repair = clamp(pump.repair + FIXED_DT / 7.2, 0, 1);
    if (pump.repair >= 1) { pump.online = true; emit(state, "repair", pump.position, chamber, `Pump ${chamber + 1} online. Its grinding attracts the thorn eel. Use a soft ping.`); }
    return;
  }
  if (input.tool === "cutting" && bed && !bed.planted && state.cuttings > 0) {
    bed.growth = clamp(bed.growth + FIXED_DT / 1.7, 0.02, 0.15);
    if (bed.growth >= 0.15) { bed.planted = true; state.cuttings--; emit(state, "cutting", bed.position, chamber, "Cutting rooted. Balanced O₂ will help it feed the habitat."); }
    return;
  }
  if (input.tool === "repair") {
    const canister = room.canister;
    if (!room.canisterUsed && distance(state.player, canister) < 2.2 && state.oxygen < 98) {
      room.canisterUsed = true; state.oxygen = clamp(state.oxygen + 28, 0, 100);
      emit(state, "canister", canister, chamber, "Emergency oxygen: +28. One canister per habitat."); return;
    }
  }
  if (input.tool === "quiet" && pump) {
    if (room.quietFor > 0) return;
    if (room.quietCooldown > 0) { state.banner = `Acoustic dampers recharging · ${Math.ceil(room.quietCooldown)}s.`; return; }
    state.quietProgress += FIXED_DT;
    if (state.quietProgress >= 0.9) {
      room.quietFor = 11; room.quietCooldown = 17; state.quietProgress = 0;
      emit(state, "quiet", pump.position, chamber, "Soft ping. Machinery dampened for 11 seconds; fauna can settle."); return;
    }
  }
  if (input.tool === "quiet" && !pump && state.tick % 45 === 0) {
    state.noise[chamber] = Math.max(state.noise[chamber] ?? 0, 16);
    emit(state, "ping", state.player, chamber, "A gentle acoustic ripple. Curious ribbonfish come closer.");
  }
  if (!input.interact) state.quietProgress = 0;
}
function growAndFlow(state: GameState): void {
  for (let i = 0; i < 3; i++) {
    const room = state.chambers[i]; if (!room) continue;
    const pump = state.pumps[i];
    room.quietFor = Math.max(0, room.quietFor - FIXED_DT); room.quietCooldown = Math.max(0, room.quietCooldown - FIXED_DT);
    const allocation = state.allocation[i] ?? 0;
    const pumpRate = pump?.online ? 0.55 * allocation / 72 * (room.quietFor > 0 ? 0.82 : 1) : 0;
    const growth = state.beds.filter((bed) => bed.chamber === i && bed.planted).reduce((sum, bed) => sum + bed.growth, 0);
    const leak = room.status === "restored" ? 0.007 : 0.033;
    room.pressure = clamp(room.pressure + FIXED_DT * (pumpRate + growth * 0.025 - leak * allocation / 60), 0, 95);
    // Stabilised chambers keep a safe minimum; their remaining flow still matters.
    if (room.status === "restored") room.pressure = Math.max(44, room.pressure);
    const targetNoise = room.quietFor > 0 ? 3 : pump?.online ? 19 : 0;
    state.noise[i] = clamp((state.noise[i] ?? 0) + (targetNoise - (state.noise[i] ?? 0)) * FIXED_DT * 0.4, 0, 65);
    for (const bed of state.beds.filter((candidate) => candidate.chamber === i)) {
      if (bed.planted && bed.growth < 1 && room.pressure >= 27) {
        const old = bed.growth; bed.growth = clamp(bed.growth + FIXED_DT / 25 * (room.pressure < 55 ? 0.76 : 1), 0, 1);
        if (old < 1 && bed.growth >= 1) { state.finishedBeds++; emit(state, "growth", bed.position, i, "A new canopy unfurls. Food and shelter are returning."); }
      }
      bed.health = clamp(bed.health + FIXED_DT * (room.pressure >= 35 ? 0.013 : -0.025), 0, 1);
    }
    const food = state.beds.filter((bed) => bed.chamber === i && bed.planted).reduce((sum, bed) => sum + bed.growth * bed.health, 0);
    const pressureDamage = room.pressure < 24 ? 0.23 : room.pressure < 32 ? 0.06 : 0;
    const foodDamage = state.elapsed > 45 && food < 0.5 ? 0.042 : 0;
    const faunaDamage = state.fauna.some((animal) => animal.chamber === i && animal.state === "stressed") ? 0.035 : 0;
    const target = 50 + food * 12 + (room.pressure >= 55 ? 16 : 0);
    room.habitat = clamp(room.habitat + FIXED_DT * (Math.min(0.16, Math.max(0, target - room.habitat) * 0.007) - pressureDamage - foodDamage - faunaDamage), room.status === "locked" ? 32 : 0, 100);
    if (i === state.unlocked && room.status === "unlocked") {
      const cultivated = state.beds.filter((bed) => bed.chamber === i && bed.growth >= 0.92).length;
      if (pump?.online && room.pressure >= 58 && cultivated >= 2) {
        room.status = "restored";
        if (i < 2) { state.unlocked = i + 1; const next = state.chambers[i + 1]; if (next) next.status = "unlocked"; emit(state, "unlock", room.valve, i, `Habitat 0${i + 1} restored. Pressure door 0${i + 2} is open.`); }
      }
    }
  }
}
function faunaTarget(state: GameState, animal: Fauna): { point: Vec2; speed: number } {
  const room = state.chambers[animal.chamber]; const noise = state.noise[animal.chamber] ?? 0;
  const nearbyPump = state.pumps[animal.chamber]?.position ?? animal.position;
  if (!room) return { point: animal.position, speed: 0 };
  if (room.pressure < 24 || animal.state === "stressed" && room.pressure < 32) {
    animal.state = "stressed"; return { point: { x: animal.chamber * 10, z: 6 }, speed: 1.8 };
  }
  animal.biteCooldown = Math.max(0, animal.biteCooldown - FIXED_DT);
  if (animal.species === "thorn-eel" && noise >= 30 && distance(animal.position, nearbyPump) < 13) {
    animal.state = "investigate";
    const diverDistance = distance(animal.position, state.player);
    if (diverDistance < 1.4 && animal.biteCooldown === 0 && chamberAt(state.player.x) === animal.chamber) {
      animal.biteCooldown = 2.4; state.oxygen = clamp(state.oxygen - 4, 0, 100); room.habitat = Math.max(0, room.habitat - 1.8);
      emit(state, "bite", animal.position, animal.chamber, "Thorn eel breath-stealing nip −4 O₂. Move away or quiet the pump.");
    }
    return { point: distance(animal.position, state.player) < 5 ? state.player : nearbyPump, speed: 2.7 };
  }
  if (noise >= 24) {
    animal.state = "flee";
    const dx = animal.position.x - nearbyPump.x, dz = animal.position.z - nearbyPump.z, d = Math.max(0.01, Math.hypot(dx, dz));
    return { point: { x: animal.position.x + dx / d * 5, z: animal.position.z + dz / d * 5 }, speed: 2.2 };
  }
  if (animal.species === "ribbonfish" && noise > 7) {
    animal.state = "curious"; return { point: state.player, speed: 0.95 };
  }
  const beds = state.beds.filter((bed) => bed.chamber === animal.chamber && bed.planted);
  if (beds.length) {
    animal.state = "meal";
    const bed = beds[animal.id % beds.length];
    if (bed) return { point: bed.position, speed: 0.65 };
  }
  animal.state = "graze";
  if (Math.floor(state.tick / 300) !== Math.floor((state.tick - 1) / 300)) animal.phase += (rand(state) - 0.5) * 4;
  return { point: { x: animal.chamber * 10 + Math.cos(animal.phase + state.elapsed * 0.16) * 3, z: Math.sin(animal.phase + state.elapsed * 0.16) * 5 }, speed: 0.85 };
}
function updateFauna(state: GameState): void {
  for (const animal of state.fauna) {
    if (animal.chamber > state.unlocked) continue;
    const { point, speed } = faunaTarget(state, animal);
    const dx = point.x - animal.position.x, dz = point.z - animal.position.z, d = Math.hypot(dx, dz);
    if (d > 0.48) { animal.velocity.x = dx / d * speed; animal.velocity.z = dz / d * speed; animal.heading = Math.atan2(dx, dz); }
    else { animal.velocity.x *= 0.9; animal.velocity.z *= 0.9; }
    const lo = animal.chamber === 0 ? -13.3 : animal.chamber === 1 ? -3.5 : 4.5, hi = lo + 8.8;
    animal.position.x = clamp(animal.position.x + animal.velocity.x * FIXED_DT, lo, hi);
    animal.position.z = clamp(animal.position.z + animal.velocity.z * FIXED_DT, -8.6, 8.7);
  }
}
function results(state: GameState): void {
  const biomass = state.beds.reduce((sum, bed) => sum + bed.growth * bed.health, 0) / 6;
  state.biodiversity = round((state.chambers.reduce((sum, room) => sum + room.habitat, 0) / 3 * 0.65 + biomass * 35));
  if (state.oxygen <= 0) {
    state.status = "lost"; state.failure = "oxygen"; emit(state, "fail", state.player, chamberAt(state.player.x), "Your suit is out of oxygen. The conservatory needs another dive.");
  } else if (state.chambers.some((room) => room.habitat <= 0)) {
    state.status = "lost"; state.failure = "habitat"; emit(state, "fail", state.player, chamberAt(state.player.x), "A habitat has collapsed. Restore pressure and food before it is too late.");
  } else if (state.chambers.every((room) => room.status === "restored")) {
    state.status = "won"; state.scoreBreakdown = { restoration: 3000, biodiversity: Math.round(state.biodiversity * 20), time: Math.max(0, Math.round((MAX_SECONDS - state.elapsed) * 7)) };
    state.score = Object.values(state.scoreBreakdown).reduce((a, b) => a + b, 0);
    emit(state, "win", state.player, chamberAt(state.player.x), "The conservatory breathes again. All three habitats are alive.");
  } else if (state.elapsed >= MAX_SECONDS) { state.status = "lost"; state.failure = "oxygen"; state.oxygen = 0; emit(state, "fail", state.player, chamberAt(state.player.x), "Dive reserves exhausted. The next restoration attempt can use your replay."); }
}
export function stepGame(state: GameState, raw: Partial<Input> = EMPTY_INPUT): void {
  const input = copyInput(raw);
  if (Object.prototype.hasOwnProperty.call(raw, "autoplay")) state.bot = input.autoplay;
  if (input.restart) { restartGame(state); return; }
  if (state.status !== "playing") return;
  const actual = state.bot ? botInput(state, input) : input;
  if (actual.tool) { const order = ["repair", "flow", "cutting", "quiet"]; if (state.tool !== actual.tool) state.quietProgress = 0; state.tool = ["repair", "flow", "cutting", "quiet"][order.indexOf(actual.tool)] as GameState["tool"] ?? state.tool; }
  state.tick++; state.elapsed = state.tick * FIXED_DT;
  moveDiver(state, actual);
  const suitRoom = state.chambers[chamberAt(state.player.x)];
  if (suitRoom) state.oxygen = clamp(state.oxygen - FIXED_DT * (0.105 + Math.hypot(actual.moveX, actual.moveY) * 0.055 + (suitRoom.pressure < 32 ? 0.092 : 0) + (actual.interact && actual.tool === "repair" ? 0.08 : 0) - (suitRoom.status === "restored" ? 0.04 : 0)), 0, 100);
  if (actual.interact) useTool(state, actual, Math.hypot(actual.moveX, actual.moveY) > 0.06);
  else state.quietProgress = 0;
  growAndFlow(state); updateFauna(state); results(state);
}
export function toolHint(state: GameState): { title: string; detail: string; tool: GameState["tool"]; progress: number } {
  const c = chamberAt(state.player.x); const room = state.chambers[c];
  const pump = state.pumps.find((item) => distance(state.player, item.position) < 2.4);
  const bed = state.beds.find((item) => item.chamber === c && distance(state.player, item.position) < 2.5);
  if (pump && !pump.online) return { title: `REPAIR PUMP 0${c + 1}`, detail: "[1] Hold E · grinding attracts thorn eels", tool: "repair", progress: pump.repair };
  if (pump) return { title: "MUFFLE MACHINERY", detail: room?.quietFor ? `Dampened ${Math.ceil(room.quietFor)}s · flow reduced` : room?.quietCooldown ? `Damper recharge ${Math.ceil(room.quietCooldown)}s` : "[4] Hold E · soft ping / settle fauna", tool: "quiet", progress: room?.quietFor ? room.quietFor / 11 : 0 };
  if (bed) return { title: bed.planted ? "GROWING CANOPY" : "PLANT SEEDED CUTTING", detail: bed.planted ? "Pressure feeds rooted plants" : "[3] Hold E · one cutting per bed", tool: "cutting", progress: bed.growth };
  if (room && distance(state.player, room.valve) < 2.5) return { title: `O₂ MANIFOLD 0${c + 1}`, detail: "[2] E · redirect 72 units here / 14 to others", tool: "flow", progress: room.pressure / 58 };
  if (room && !room.canisterUsed && distance(state.player, room.canister) < 2.4) return { title: "EMERGENCY OXYGEN", detail: "[1] E · +28 suit oxygen / one use", tool: "repair", progress: 0 };
  return { title: "SWIM TO AN OBJECTIVE", detail: "Follow the illuminated beacons · map shown below", tool: "repair", progress: 0 };
}
export type { Bed, GameState, Input, Vec2 };
