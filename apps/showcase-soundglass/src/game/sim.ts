import {
  CHIMES, DEFAULT_SEED, DOORS, EXTRACTION, FIXED_DT, PLAYER_START, ROOMS,
  RESONANCE_KEY, TUNING, distance, propagateSound, roomAt, walkable,
  type DoorId, type RoomId, type SimInput, type SimState, type Vec2
} from "./contract";

type MutableState = SimState;
const PATROLS: Record<string, Vec2[]> = {
  fern: [{ x: 11.7, z: 2 }, { x: 12.2, z: 8.4 }, { x: 8.5, z: 8.4 }, { x: 8, z: 2 }],
  echo: [{ x: -2.6, z: 7.7 }, { x: -5.2, z: 7.7 }, { x: -13, z: 6.1 }, { x: -9, z: 2 }],
  archive: [{ x: -11.8, z: -1.6 }, { x: -6, z: -1.6 }, { x: -4, z: -4 }, { x: -4.5, z: -12 }, { x: -11.8, z: -12.4 }, { x: -11.8, z: -6 }],
  vault: [{ x: 7, z: -2 }, { x: 13, z: -2 }, { x: 13, z: -12 }, { x: 9, z: -12 }, { x: 8, z: -8.2 }]
};
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function rng(seed: number) {
  let value = seed >>> 0;
  return () => { value += 0x6d2b79f5; let t = value; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function initialState(seed: number): MutableState {
  return {
    frame: 0, seed, rngDraws: 0, phase: "playing", reason: "", room: "vestibule",
    player: { ...PLAYER_START, heading: Math.PI, bells: TUNING.startBells, exposure: 0 },
    doors: { garden: { open: false, amount: 0 }, gallery: { open: true, amount: 1 }, chimes: { open: false, amount: 0 }, resonance: { open: false, amount: 0 } },
    sentinels: [
      makeSentinel("fern", "Fern Listener", { x: 12, z: 6.9 }),
      makeSentinel("echo", "Echo Warden", { x: -4.7, z: 2.4 }),
      makeSentinel("archive", "Archive Listener", { x: -11.8, z: -2.8 }),
      makeSentinel("vault", "Key Custodian", { x: 13, z: -10.9 })
    ],
    bells: [], chimes: [false, false], hasKey: false, throwCooldown: 0, nextFootstep: 0,
    lastAim: { x: 10, z: 11 }, sounds: [], cues: [], alertFrames: 0, prompt: null,
    heardRooms: [], pathSwitches: 0, chimesPlayed: 0
  };
}
function makeSentinel(id: string, name: string, position: Vec2) {
  return { id, name, homeRoom: id as RoomId, ...position, heading: 0, mood: "patrol" as const, heard: null, heardLoudness: 0, heardFrame: -1000, wait: 0, waypoint: 0, heardCount: 0, route: [], suspicion: 0 };
}
function nearestPoint(point: Vec2): Vec2 {
  if (walkable(point, OPEN_DOORS, 0.3)) return point;
  for (let step = 0.3; step < 5; step += 0.3) {
    for (let i = 0; i < 16; i++) {
      const candidate = { x: point.x + Math.cos(i * Math.PI / 8) * step, z: point.z + Math.sin(i * Math.PI / 8) * step };
      if (walkable(candidate, OPEN_DOORS, 0.3)) return candidate;
    }
  }
  return ROOMS[roomAt(point)].center;
}
const OPEN_DOORS = { garden: { open: true, amount: 1 }, gallery: { open: true, amount: 1 }, chimes: { open: true, amount: 1 }, resonance: { open: true, amount: 1 } };
function pathToRoom(from: RoomId, target: RoomId, doors: SimState["doors"]): RoomId[] {
  const costs = new Map<RoomId, number>([[from, 0]]);
  const previous = new Map<RoomId, RoomId>();
  const pending = new Set<RoomId>(Object.keys(ROOMS) as RoomId[]);
  while (pending.size) {
    let current: RoomId | null = null;
    let cost = Infinity;
    for (const room of pending) if ((costs.get(room) ?? Infinity) < cost) { current = room; cost = costs.get(room) ?? Infinity; }
    if (!current || current === target) break;
    pending.delete(current);
    for (const id of Object.keys(DOORS) as DoorId[]) {
      if (!doors[id].open) continue;
      const link = DOORS[id]; if (link.a !== current && link.b !== current) continue;
      const next = link.a === current ? link.b : link.a;
      const value = cost + 1;
      if (value < (costs.get(next) ?? Infinity)) { costs.set(next, value); previous.set(next, current); }
    }
  }
  if (!previous.has(target)) return [];
  const rooms = [target]; let room = target;
  while (room !== from) { room = previous.get(room) as RoomId; rooms.unshift(room); }
  return rooms;
}
export function createSoundglassSim(seed = DEFAULT_SEED) {
  let s = initialState(seed);
  let random = rng(seed);
  let nextId = 1;
  const cue = (text: string, detail: string, tone: SimState["cues"][number]["tone"], at: Vec2 = s.player) => {
    const latest = s.cues.at(-1);
    if (latest && latest.text === text && latest.age < 1.8) return;
    s.cues.push({ id: nextId++, text, detail, tone, age: 0, x: at.x, z: at.z });
    if (s.cues.length > 7) s.cues.shift();
  };
  const emit = (kind: SimState["sounds"][number]["kind"], at: Vec2, strength: number) => {
    const room = roomAt(at);
    s.sounds.push({ id: nextId++, kind, x: at.x, z: at.z, room, loudness: strength, age: 0 });
    if (s.sounds.length > 28) s.sounds.shift();
    const paths = propagateSound(at, strength, s.doors);
    if (kind !== "footstep" && kind !== "hurry") {
      s.heardRooms = paths;
      const audible = paths.map((path) => ROOMS[path.room].short.toLowerCase()).join(" → ");
      const name = kind === "bell" ? "Bell ringing" : kind === "resonance" ? "Chime resonating" : "Resonant door";
      cue(name, `${Math.round(strength * 100)} dB · ${audible || "absorbed by marble"}`, kind === "resonance" ? "success" : "curious", at);
    }
    for (const guard of s.sentinels) {
      const path = paths.find((entry) => entry.room === guard.homeRoom || roomAt(guard) === entry.room);
      if (!path) continue;
      const loudness = path.loudness;
      const noveltyBonus = kind === "footstep" || kind === "hurry" ? 1 : 1.4;
      const oldSoundBonus = kind === "bell" && guard.heardFrame === s.frame ? 0.8 : 1;
      if (loudness * noveltyBonus * oldSoundBonus < guard.heardLoudness * 0.72 && s.frame - guard.heardFrame < 150) continue;
      if (!guard.heard || distance(guard.heard, at) > 0.75 || loudness * noveltyBonus > guard.heardLoudness) {
        if (guard.mood === "patrol" || guard.mood === "return") {
          cue("A sentinel is listening", `${guard.name} heard ${kind === "bell" ? "your bell" : "a sound"} in ${ROOMS[room].short.toLowerCase()}.`, "curious", guard);
        }
        guard.heard = nearestPoint(at); guard.heardLoudness = loudness; guard.heardFrame = s.frame;
        guard.mood = "listen"; guard.wait = kind === "footstep" ? 0.2 : 0.48;
        guard.route = []; guard.heardCount++;
      }
    }
  };
  const move = (actor: Vec2, delta: Vec2, radius: number): boolean => {
    const length = Math.hypot(delta.x, delta.z);
    for (let i = 0; i < Math.max(1, Math.ceil(length / 0.15)); i++) {
      const steps = Math.max(1, Math.ceil(length / 0.15));
      const next = { x: actor.x + delta.x / steps, z: actor.z + delta.z / steps };
      if (walkable(next, s.doors, radius)) { actor.x = next.x; actor.z = next.z; }
      else if (walkable({ x: next.x, z: actor.z }, s.doors, radius)) actor.x = next.x;
      else if (walkable({ x: actor.x, z: next.z }, s.doors, radius)) actor.z = next.z;
      else return false;
    }
    return true;
  };
  const navigate = (guard: SimState["sentinels"][number], target: Vec2, dt: number, speed: number, pause = false) => {
    const ownRoom = roomAt(guard); const targetRoom = roomAt(target);
    let aim = target;
    if (ownRoom !== targetRoom) {
      const path = pathToRoom(ownRoom, targetRoom, s.doors);
      if (!path.length) {
        if (guard.route.length) aim = guard.route[0];
        else { guard.mood = "search"; guard.wait = 1.5; return; }
      } else {
        const door = DOORS[Object.keys(DOORS).find((key) => {
          const id = key as DoorId; const d = DOORS[id];
          return (d.a === path[0] && d.b === path[1]) || (d.b === path[0] && d.a === path[1]);
        }) as DoorId];
        guard.route = [{ x: door.x, z: door.z }, nearestPoint({ x: target.x, z: target.z })];
        aim = door;
      }
    }
    // Near a doorway the sentinel crosses its centre before looking at its final goal.
    const nearDoor = (Object.keys(DOORS) as DoorId[]).map((id) => DOORS[id]).find((d) => distance(d, guard) < 0.85);
    if (nearDoor && ownRoom !== roomAt(target) && distance(guard, target) > 1.8) aim = nearDoor;
    const dx = aim.x - guard.x, dz = aim.z - guard.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.09) {
      guard.heading = Math.atan2(dx, dz);
      const reached = move(guard, { x: dx / d * Math.min(d, speed * dt * (pause ? 0.12 : 1)), z: dz / d * Math.min(d, speed * dt * (pause ? 0.12 : 1)) }, 0.32);
      if (!reached && d < 1) guard.wait = Math.min(guard.wait, 0.35);
    }
  };
  const prompt = (): void => {
    const p = s.player;
    let closest: { at: Vec2; prompt: NonNullable<SimState["prompt"]> } | undefined;
    for (const id of Object.keys(DOORS) as DoorId[]) {
      if (id === "resonance" && !s.doors[id].open) continue;
      const door = DOORS[id];
      if (distance(p, door) < 2.0 && (!closest || distance(p, door) < distance(p, closest.at))) closest = { at: door, prompt: { text: s.doors[id].open ? "Close resonant door" : "Open resonant door", detail: "E / tap · the opening will be heard", kind: "door" } };
    }
    CHIMES.forEach((chime, i) => {
      if (!s.chimes[i] && distance(p, chime) < 1.9) closest = { at: chime, prompt: { text: `Tune ${chime.name.toLowerCase()}`, detail: "E / tap · resonance calls nearby listeners", kind: "chime" } };
    });
    for (const bell of s.bells) if (bell.active && bell.flight <= 0 && distance(p, bell) < TUNING.bellRecoveryRadius) closest = { at: bell, prompt: { text: "Recover brass bell", detail: "E / tap · return it to your hand", kind: "bell" } };
    if (!s.hasKey && distance(p, RESONANCE_KEY) < 2) closest = { at: RESONANCE_KEY, prompt: { text: s.doors.resonance.open ? "Take the resonance key" : "Two chimes seal the vault", detail: s.doors.resonance.open ? "E / tap · then return to the Vestibule" : "Find both chimes in the Archive.", kind: "key" } };
    if (distance(p, EXTRACTION) < 2.1) closest = { at: EXTRACTION, prompt: { text: s.hasKey ? "Leave the conservatory" : "Resonance key required", detail: s.hasKey ? "E / tap · complete the quiet heist" : "Follow the gold diamond to the vault.", kind: "exit" } };
    s.prompt = closest?.prompt ?? null;
  };
  const interact = (): void => {
    const p = s.player;
    for (const bell of s.bells) if (bell.active && bell.flight <= 0 && distance(p, bell) < TUNING.bellRecoveryRadius) {
      bell.active = false; bell.ring = 0; p.bells++; cue("Bell recovered", `${p.bells} bells remaining`, "success"); return;
    }
    for (let i = 0; i < CHIMES.length; i++) {
      const chime = CHIMES[i]; if (s.chimes[i] || distance(p, chime) > 1.9) continue;
      s.chimes[i] = true; s.chimesPlayed++;
      emit("resonance", chime, TUNING.chimeStrength);
      if (s.chimes.every(Boolean)) {
        s.doors.resonance.open = true;
        cue("The resonance vault answers", "Two tones, one door · the key is in the Fern Gallery.", "success", DOORS.resonance);
        emit("door", DOORS.resonance, TUNING.doorStrength);
      } else cue("One of two tones found", "The second chime waits across the Archive.", "curious");
      return;
    }
    for (const id of ["garden", "gallery", "chimes", "resonance"] as DoorId[]) {
      if (id === "resonance" && !s.chimes.every(Boolean)) continue;
      const door = DOORS[id]; if (distance(p, door) > 2) continue;
      s.doors[id].open = !s.doors[id].open; s.pathSwitches++;
      emit("door", door, TUNING.doorStrength); return;
    }
    if (s.hasKey && distance(p, EXTRACTION) < 2.1) {
      s.phase = "won"; s.reason = "The key is yours. The conservatory falls silent.";
      cue("Resonance returned", `Escaped in ${Math.floor(s.frame / 60)} seconds`, "success"); return;
    }
    if (!s.hasKey && distance(p, RESONANCE_KEY) < 2 && s.doors.resonance.open) {
      s.hasKey = true; emit("door", RESONANCE_KEY, 0.32);
      cue("Resonance key collected", "The Custodian stirs · return to the Vestibule.", "success");
      const keeper = s.sentinels.find((guard) => guard.id === "vault");
      if (keeper && distance(keeper, p) > 2.5) { keeper.heard = { x: DOORS.resonance.x, z: DOORS.resonance.z }; keeper.mood = "investigate"; keeper.wait = 0; }
    }
  };
  const throwBell = (aim: Vec2): void => {
    if (s.throwCooldown > 0) { cue("A moment of silence", "Wait for the next bell to settle.", "quiet"); return; }
    if (s.player.bells <= 0) { cue("No bells in hand", "Recover an expended bell in the Archive.", "danger"); return; }
    const start = { x: s.player.x, z: s.player.z };
    const raw = { x: aim.x - start.x, z: aim.z - start.z }; const d = Math.hypot(raw.x, raw.z);
    const amount = Math.min(7.2, Math.max(1, d || 1));
    const direction = d < 0.1 ? { x: Math.sin(s.player.heading), z: Math.cos(s.player.heading) } : { x: raw.x / d, z: raw.z / d };
    let end = start;
    for (let i = 1; i <= 18; i++) {
      const target = { x: start.x + direction.x * amount * i / 18, z: start.z + direction.z * amount * i / 18 };
      if (!walkable(target, OPEN_DOORS, 0.1)) break;
      end = target;
    }
    s.player.bells--; s.throwCooldown = TUNING.throwCooldown;
    s.bells.push({ ...end, id: nextId++, active: true, flight: TUNING.bellFlight, ring: TUNING.bellRingTime, fromX: start.x, fromZ: start.z, pitch: random() });
    s.lastAim = end;
    cue("Bell thrown", "Move while the listeners investigate its landing.", "quiet");
  };

  function step(input: SimInput): string[] {
    if (s.phase !== "playing") return [];
    const events: string[] = [];
    s.frame++;
    const dt = FIXED_DT;
    s.throwCooldown = Math.max(0, s.throwCooldown - dt);
    if (Number.isFinite(input.aimX ?? NaN) && Number.isFinite(input.aimZ ?? NaN)) s.lastAim = { x: input.aimX as number, z: input.aimZ as number };
    let x = Number.isFinite(input.moveX) ? Math.max(-1, Math.min(1, input.moveX)) : 0;
    let z = Number.isFinite(input.moveZ) ? Math.max(-1, Math.min(1, input.moveZ)) : 0;
    const length = Math.hypot(x, z); if (length > 1) { x /= length; z /= length; }
    if (input.interact) { interact(); prompt(); events.push("interact"); }
    if (input.throw && s.phase === "playing") { throwBell(s.lastAim); if (s.throwCooldown === TUNING.throwCooldown) events.push("throw"); }
    const moving = Math.hypot(x, z) > 0.05;
    if (moving) {
      const speed = input.hurry ? TUNING.hurrySpeed : TUNING.walkSpeed;
      move(s.player, { x: x * speed * dt, z: z * speed * dt }, TUNING.playerRadius);
      s.player.heading = Math.atan2(x, z);
      if (s.frame >= s.nextFootstep) {
        emit(input.hurry ? "hurry" : "footstep", s.player, input.hurry ? TUNING.hurryStrength : TUNING.footstepStrength);
        s.nextFootstep = s.frame + TUNING.footstepInterval * 60;
      }
    }
    for (const bell of s.bells) {
      if (!bell.active) continue;
      const wasFlying = bell.flight > 0;
      bell.flight = Math.max(0, bell.flight - dt);
      if (wasFlying && bell.flight === 0) { events.push("bell"); emit("bell", bell, TUNING.bellStrength); bell.ring -= 0.6; }
      if (!wasFlying && bell.flight <= 0 && bell.ring > 0) {
        bell.ring -= dt;
        if (Math.round(bell.ring * 60) % 48 === 0) emit("bell", bell, TUNING.bellStrength);
        if (bell.ring <= 0) cue("The bell falls silent", s.chimes.every(Boolean) ? "Recover it with E if a safe route is available." : "Its next ringing can still cover a distant footstep.", "quiet", bell);
      }
    }
    for (const id of Object.keys(s.doors) as DoorId[]) s.doors[id].amount += ((s.doors[id].open ? 1 : 0) - s.doors[id].amount) * 0.12;
    for (const guard of s.sentinels) {
      if (guard.mood === "patrol" || guard.mood === "return") {
        const target = PATROLS[guard.id][guard.waypoint % PATROLS[guard.id].length];
        if (distance(guard, target) < 0.45) {
          guard.wait += dt;
          if (guard.wait > 1.05) { guard.waypoint++; guard.wait = 0; }
        } else navigate(guard, target, dt, 1.15 + (guard.id === "vault" ? 0.18 : 0));
        if (roomAt(guard) === guard.homeRoom) guard.mood = "patrol";
      } else if (guard.mood === "listen") {
        guard.wait -= dt; guard.suspicion = Math.min(1, guard.suspicion + dt * 2);
        if (guard.wait <= 0) { guard.mood = "investigate"; guard.wait = 12; }
      } else if (guard.mood === "investigate") {
        guard.wait -= dt;
        if (guard.heard) navigate(guard, guard.heard, dt, 1.75 + (s.chimesPlayed * 0.16) + (s.hasKey ? 0.17 : 0));
        if ((guard.heard && distance(guard, guard.heard) < 0.85) || guard.wait <= 0) { guard.mood = "search"; guard.wait = 5.2 + guard.heardCount % 2; }
      } else if (guard.mood === "search") {
        guard.wait -= dt; guard.heading += dt * 0.9;
        if (guard.heard && distance(guard, guard.heard) > 1.1) navigate(guard, guard.heard, dt, 0.95);
        if (guard.wait <= 0) { guard.mood = "return"; guard.heard = null; guard.heardLoudness = 0; guard.wait = 0; }
      }
      guard.suspicion = Math.max(0, guard.suspicion - dt * 0.18);
      const contact = distance(guard, s.player);
      const weakHeel = !moving || !input.hurry;
      if (contact < TUNING.contactRadius) s.player.exposure += dt;
      else if (contact < 1.35 && weakHeel) s.player.exposure += dt;
      else s.player.exposure -= dt * 0.95;
      s.player.exposure = Math.max(0, Math.min(2, s.player.exposure));
      if (contact < 1.35) {
        if (s.frame % 120 === 0) cue("Within earshot", `${guard.name} · ${guard.mood} · give the listener space.`, "danger", guard);
      }
      if (contact < TUNING.contactRadius && s.player.exposure > TUNING.exposureTime) {
        s.phase = "lost"; s.reason = `${guard.name} reached you. Let the bells draw the listeners away.`;
        cue("Intercepted", "Distance is safety. Try a quieter route.", "danger"); events.push("fail"); return events;
      }
    }
    if (s.hasKey && roomAt(s.player) !== "vestibule") s.alertFrames++;
    if (s.alertFrames > TUNING.alertLimit) {
      s.phase = "lost"; s.reason = "The alarm lattice completed its sweep. Reach the Vestibule quickly after taking the key.";
      events.push("fail"); return events;
    }
    if (s.frame >= TUNING.duration) { s.phase = "lost"; s.reason = "The conservatory has closed for the night. A quieter, quicker route is still possible."; events.push("fail"); return events; }
    if (s.hasKey && distance(s.player, EXTRACTION) < 1.65) { s.phase = "won"; s.reason = "The key is yours. The conservatory falls silent."; cue("Resonance returned", "The night exit recognizes the key.", "success"); events.push("win"); }
    s.room = roomAt(s.player);
    s.sounds = s.sounds.filter((sound) => (sound.age += dt) < 3.2);
    s.cues = s.cues.filter((entry) => (entry.age += dt) < (entry.tone === "danger" ? 4.5 : 5.5));
    prompt();
    return events;
  }
  return {
    state: () => clone(s),
    step,
    reset: () => { s = initialState(seed); nextId = 1; random = rng(seed); },
    /** Fixture-only navigation helpers, not used by the route. */
    placePlayer: (point: Vec2) => { s.player.x = point.x; s.player.z = point.z; s.player.exposure = 0; },
    placeSentinel: (guardId: string, point: Vec2) => {
      const guard = s.sentinels.find((entry) => entry.id === guardId);
      if (guard) { guard.x = point.x; guard.z = point.z; }
    }
  };
}
export type SoundglassSim = ReturnType<typeof createSoundglassSim>;
