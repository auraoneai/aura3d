// Coordinates in metres. Platform origins are at top centre, the fox's at its feet.
export type Point = { x: number; y: number; z: number };
export type Input = { x: number; z: number; jump: boolean; run: boolean; down: boolean; fire: boolean };
export type Platform = Point & {
  width: number;
  depth: number;
  kind: "start" | "rock" | "lift" | "bridge" | "checkpoint" | "arena" | "exit";
  active: boolean;
};
type Shot = Point & { id: number; enemy: boolean; vx: number; vy: number; vz: number; life: number };
type Player = Point & {
  vx: number; vy: number; vz: number; grounded: boolean; facing: number; diving: boolean;
  island: number; grace: number; jumpBuffer: number; vaulted: boolean;
};
export type State = {
  stage: number; time: number; stageTime: number; won: boolean; falls: number; collected: number;
  player: Player;
  platforms: Platform[];
  shards: (Point & { taken: boolean })[];
  lantern: Point & { lit: boolean };
  boss: null | (Point & { hp: number; open: boolean; clock: number; lastHitPass: number });
  shots: Shot[];
  checkpoint: number; cooldown: number; shotId: number; jumpHeld: boolean; downHeld: boolean;
};

export const SHARDS_PER_STAGE = 9;
const BRIDGE = 5, ARENA = 10, EXIT = 11;
const WALK = 4.8, RUN = 7.65;
const kinds: Platform["kind"][] = [
  "start", "rock", "lift", "rock", "checkpoint", "bridge",
  "rock", "lift", "rock", "checkpoint", "arena", "exit"
];
// Depth lanes and elevation at rest. Each crossing teaches a different line.
const routes = [
  { z: [0, 0, -1, -2.5, -2, 0, 1.8, 2.8, 1, 0, -1, 0], y: [0, 0, 0.4, 1, 1, 1, 1.5, 1, 0.5, 0, 0, 1] },
  { z: [0, 1.8, 3, 0, -3, -2, 1.5, 3, 0, -3, -1, 2], y: [0, 0.6, 1, 1.8, 1, 1, 0.5, 1, 2, 2.6, 2, 1.5] },
  { z: [0, -3, -1, 2.5, 3, 0, -3.5, -1.5, 2, 3, 0, -2], y: [0, 1, 0.5, 1, 2, 2, 1, 1.5, 2, 3, 3, 3.5] }
];

function spawn(platform: Platform, island: number): Player {
  return {
    x: platform.x, y: platform.y, z: platform.z, vx: 0, vy: 0, vz: 0, island,
    grounded: true, facing: 1, diving: false, grace: 0, jumpBuffer: 0, vaulted: false
  };
}

function stageState(stage: number) {
  const route = routes[stage]!;
  const platforms = kinds.map((kind, i): Platform => ({
    kind, x: i === ARENA ? 78.5 : i === EXIT ? 89 : i * 7.6, y: route.y[i]!, z: route.z[i]!,
    width: kind === "arena" ? 11 : kind === "start" || kind === "exit" ? 7 : 6.2,
    depth: kind === "arena" ? 7 : kind === "bridge" ? 3.8 : 5,
    active: kind !== "bridge" && !(kind === "exit" && stage === 2)
  }));
  const shards = platforms.slice(1, SHARDS_PER_STAGE + 1).map(p => ({ x: p.x, y: p.y + 0.85, z: p.z, taken: false }));
  const bridge = platforms[BRIDGE]!, arena = platforms[ARENA]!;
  return {
    stage, stageTime: 0, player: spawn(platforms[0]!, 0), platforms, shards, checkpoint: 0,
    lantern: { x: bridge.x, y: bridge.y + 2.8, z: bridge.z, lit: false },
    boss: stage === 2 ? { x: arena.x + 3, y: arena.y + 3, z: arena.z, hp: 3, open: false, clock: 0, lastHitPass: -1 } : null,
    shots: [] as Shot[], cooldown: 0
  };
}

export function createState(): State {
  return { ...stageState(0), time: 0, won: false, falls: 0, collected: 0, shotId: 0, jumpHeld: false, downHeld: false };
}

function recover(s: State) {
  s.falls++;
  s.player = spawn(s.platforms[s.checkpoint]!, s.checkpoint);
  s.shots.length = 0;
  if (s.boss) { s.boss.clock = 0; s.boss.lastHitPass = -1; s.boss.open = false; }
}

function moveLifts(s: State) {
  const route = routes[s.stage]!;
  for (const i of [2, 7]) {
    const lift = s.platforms[i]!, shard = s.shards[i - 1]!;
    const t = s.stageTime * (1.25 + s.stage * 0.22) * (i === 2 ? 1 : -1);
    const y = route.y[i]! + 0.55 * Math.sin(t), z = route.z[i]! + Math.sin(t * 0.75);
    if (s.player.grounded && s.player.island === i) {
      s.player.y = y;
      s.player.z += z - lift.z;
    }
    lift.y = y; lift.z = z;
    shard.y = y + 0.85; shard.z = z;
  }
}

const approach = (v: number, goal: number, amount: number) => v + Math.max(-amount, Math.min(amount, goal - v));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function movePlayer(s: State, input: Input, dt: number) {
  const p = s.player;
  const jump = input.jump && !s.jumpHeld;
  const dive = input.down && !s.downHeld;
  s.jumpHeld = input.jump;
  s.downHeld = input.down;
  p.jumpBuffer = jump ? 0.12 : Math.max(0, p.jumpBuffer - dt);
  p.grace = p.grounded ? 0.1 : Math.max(0, p.grace - dt);

  const speed = (input.run ? RUN : WALK) / Math.max(1, Math.hypot(input.x, input.z));
  const acceleration = p.grounded ? (s.stage === 1 ? 12 : 35) : 19;
  p.vx = approach(p.vx, input.x * speed, acceleration * dt);
  p.vz = approach(p.vz, input.z * speed, acceleration * dt);
  if (Math.abs(input.x) > 0.1) p.facing = Math.sign(input.x);

  if (p.jumpBuffer > 0 && p.grace > 0) {
    p.vaulted = input.down;
    p.vy = p.vaulted ? 11.4 : 10;
    if (p.vaulted && Math.abs(p.vx) > 3) p.vx = Math.sign(p.vx) * 9;
    p.grace = p.jumpBuffer = 0;
    p.grounded = false;
  } else if (dive && !p.grounded) {
    p.diving = true;
    p.vy = -17;
  }
  const previousY = p.y;
  p.vy -= (!input.jump && p.vy > 0 && !p.vaulted ? 44 : 21) * dt;
  p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
  p.grounded = false;
  // One-way platforms. Test the whole fall segment so even a dive catches a thin deck.
  for (let i = 0; i < s.platforms.length; i++) {
    const deck = s.platforms[i]!;
    if (!deck.active || p.vy > 0 || previousY < deck.y - 0.02 || p.y > deck.y ||
        Math.abs(p.x - deck.x) > deck.width / 2 || Math.abs(p.z - deck.z) > deck.depth / 2) continue;
    p.y = deck.y; p.island = i; p.vy = 0; p.grounded = true; p.diving = p.vaulted = false;
    if (deck.kind === "checkpoint") s.checkpoint = Math.max(i, s.checkpoint);
    break;
  }
  for (const shard of s.shards) {
    if (!shard.taken && Math.hypot(shard.x - p.x, shard.y - p.y - 0.75, shard.z - p.z) < 1.25) {
      shard.taken = true;
      s.collected++;
    }
  }
}

function launch(s: State, from: Point, target: Point, enemy: boolean) {
  const scale = (enemy ? 7.5 : 18) / Math.max(distance(from, target), 0.01);
  s.shots.push({
    x: from.x, y: from.y, z: from.z, id: ++s.shotId, enemy, life: enemy ? 1.75 : 1.05,
    vx: (target.x - from.x) * scale, vy: (target.y - from.y) * scale, vz: (target.z - from.z) * scale
  });
}

function combat(s: State, input: Input, dt: number) {
  const p = s.player, b = s.boss, arena = s.platforms[ARENA]!;
  const battling = b && b.hp > 0 && p.island === ARENA;
  if (b && battling) {
    b.clock += dt;
    b.z = arena.z + Math.sin(b.clock * 1.8) * 1.35;
    b.y = arena.y + 3 + Math.sin(b.clock * 2.6) * 0.45;
    // Fire toward the last ground position, then expose the core once per pass.
    const phase = b.clock % 3;
    if (phase >= 0.55 && phase - dt < 0.55) launch(s, b, { x: p.x, y: arena.y + 0.4, z: p.z }, true);
    b.open = phase >= 1.25 && phase < 2.75 && Math.floor(b.clock / 3) !== b.lastHitPass;
  } else if (b) b.open = false;

  s.cooldown = Math.max(0, s.cooldown - dt);
  if (input.fire && s.cooldown <= 0) {
    const from = { x: p.x, y: p.y + 0.85, z: p.z };
    const target = !s.lantern.lit && distance(from, s.lantern) <= 12 ? s.lantern :
      battling && b ? b : { ...from, x: from.x + p.facing };
    launch(s, from, target, false);
    s.cooldown = 0.34;
  }
  for (let i = s.shots.length - 1; i >= 0; i--) {
    const shot = s.shots[i]!;
    shot.life -= dt;
    shot.x += shot.vx * dt; shot.y += shot.vy * dt; shot.z += shot.vz * dt;
    if (shot.enemy) {
      if (Math.hypot(shot.x - p.x, shot.y - p.y - 0.65, shot.z - p.z) < 0.8) {
        recover(s);
        return;
      }
    } else if (!s.lantern.lit && distance(s.lantern, shot) < 0.8) {
      s.lantern.lit = s.platforms[BRIDGE]!.active = true;
      shot.life = 0;
    } else if (b && battling && distance(shot, b) < 1.15) {
      if (b.open) {
        b.hp--;
        b.lastHitPass = Math.floor(b.clock / 3);
        b.open = false;
        if (!b.hp) s.platforms[EXIT]!.active = true;
      }
      shot.life = 0;
    }
    if (shot.life <= 0) s.shots.splice(i, 1);
  }
}

/** Called by the shell's 60 Hz fixed-step loop. The bot and manual controls use exactly this path. */
export function step(s: State, input: Input, dt: number): void {
  if (s.won) return;
  s.time += dt; s.stageTime += dt;
  moveLifts(s);
  movePlayer(s, input, dt);
  if (s.player.y < -5) { recover(s); return; }
  combat(s, input, dt);
  if (s.player.grounded && s.player.island === EXIT && s.lantern.lit) {
    if (s.stage === routes.length - 1) s.won = true;
    else Object.assign(s, stageState(s.stage + 1));
  }
}

export function objective(s: State): string {
  if (s.won) return "All three crossings cleared";
  if (!s.lantern.lit) return s.player.x < 26 ? "Follow the shards to the lantern" : "Fire at the lantern to raise the bridge";
  if (s.boss && s.boss.hp > 0 && s.player.island === ARENA) {
    return s.boss.open ? "Fire at the exposed core" : "Jump over the sentinel’s shots";
  }
  return s.boss && s.boss.hp > 0 ? "Reach the sentinel" : "Jump to the exit island";
}

const steer = (delta: number) => Math.max(-1, Math.min(1, delta * 0.85));

export function autoInput(s: State): Input {
  const p = s.player, deck = s.platforms[p.island]!;
  const next = s.platforms[p.island + 1] ?? deck;
  const battle = p.island === ARENA && !!s.boss?.hp;
  const input: Input = { x: 1, z: 0, jump: !p.grounded, run: false, down: false, fire: false };
  if (battle) {
    input.x = steer(deck.x - 2.2 - p.x);
    input.z = steer(deck.z - p.z);
    input.fire = !!s.boss?.open;
    input.jump ||= s.shots.some(q => q.enemy && distance(p, q) < 3.7);
    return input;
  }
  if (!next.active) {
    input.x = steer(deck.x - p.x);
    input.z = steer(deck.z - p.z);
    input.fire = true;
    return input;
  }
  const toEdge = deck.x + deck.width / 2 - p.x;
  input.jump ||= toEdge < 1.05 && !s.jumpHeld;
  input.z = steer((toEdge < 2.9 || !p.grounded ? next.z : deck.z) - p.z);
  return input;
}
