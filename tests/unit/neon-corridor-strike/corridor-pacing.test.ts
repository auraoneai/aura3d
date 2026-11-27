// Pacing contract for the Neon Corridor Strike service-deck run: cover blocks line of sight both ways, and the
// seeded ?autoplay=1 bot plays a realistic run (advance, cover, reload) instead of clearing the deck in a second.
import { describe, expect, it } from "vitest";
import {
  BULKHEADS,
  COVER,
  EYE_HEIGHT,
  MAG_SIZE,
  TARGETS,
  applyMove,
  createRun,
  hasLineOfSight,
  playerSees,
  startReload,
  tickRun,
  tryFire,
  wardenEye,
  type RunState
} from "../../../examples/neon-corridor-strike/src/rules";
import { createBot, stepBot } from "../../../examples/neon-corridor-strike/src/autopilot";

const DT = 1 / 60;
const MAX_FRAMES = 60 * 180;

interface RunTrace {
  readonly run: RunState;
  readonly frames: number;
  readonly reloads: number;
  readonly coverEntries: number;
  readonly firstKillFrame: number;
  readonly killFrames: readonly number[];
  readonly losViolations: number;
  readonly hash: string;
}

/** The same per-frame order the route uses (main.ts stepPlay): bot -> reload -> move -> tick -> fire. */
function playSeeded(seed: number): RunTrace {
  const run = createRun(seed);
  const bot = createBot(seed ^ 0xb07);
  let frames = 0, reloads = 0, coverEntries = 0, losViolations = 0;
  let lastMode = bot.mode;
  const killFrames: number[] = [];
  const hashParts: string[] = [];
  while (run.status === "playing" && frames < MAX_FRAMES) {
    const cmd = stepBot(bot, run, DT);
    if (cmd.reload && startReload(run)) reloads += 1;
    applyMove(run, cmd, DT);
    tickRun(run, DT);
    if (cmd.fire) {
      const sightBefore = new Map(run.targets.map((t) => [t.id, playerSees(run, t)]));
      const r = tryFire(run);
      if (r.hitTargetId && !sightBefore.get(r.hitTargetId)) losViolations += 1;
      if (r.killedTargetId) killFrames.push(frames);
    }
    if (bot.mode === "cover" && lastMode !== "cover") coverEntries += 1;
    lastMode = bot.mode;
    if (frames % 30 === 0) hashParts.push(`${run.x.toFixed(4)},${run.z.toFixed(4)},${run.yaw.toFixed(4)},${run.hp},${run.ammo}`);
    frames += 1;
  }
  return { run, frames, reloads, coverEntries, firstKillFrame: killFrames[0] ?? -1, killFrames, losViolations, hash: hashParts.join("|") };
}

describe("neon-corridor-strike line of sight", () => {
  it("no warden can be hit without line of sight: every bulkhead and crate stops the hitscan", () => {
    for (const def of TARGETS) {
      for (const box of COVER) {
        // Stand the eye straight in front of the box (player side, +Z), aim through the box centre at the warden.
        const run = createRun();
        const cx = (box.min[0] + box.max[0]) / 2;
        const cz = (box.min[2] + box.max[2]) / 2;
        if (cz <= def.center[2] + 0.5) continue; // box must sit between player and warden
        run.x = cx;
        run.z = box.max[2] + 1.2;
        const target = run.targets.find((t) => t.id === def.id)!;
        const dx = target.center[0] - run.x, dy = target.center[1] - EYE_HEIGHT, dz = target.center[2] - run.z;
        run.yaw = Math.atan2(-dx, -dz);
        run.pitch = Math.atan2(dy, Math.hypot(dx, dz));
        const sees = playerSees(run, target);
        const visible = new Set(run.targets.filter((t) => playerSees(run, t)).map((t) => t.id));
        const result = tryFire(run);
        if (!sees) expect(result.hitTargetId, `${def.id} through ${box.id}`).not.toBe(def.id);
        // Whatever the shot hit, it had a clear line from the eye.
        if (result.hitTargetId) expect(visible.has(result.hitTargetId), `${result.hitTargetId} via ${box.id}`).toBe(true);
        else if (!sees) expect(result.blockedBy, `${def.id} through ${box.id}`).toBeDefined();
      }
    }
  });

  it("only the first warden is visible from spawn; the rest hide behind bulkheads until the player advances", () => {
    const run = createRun();
    const visible = run.targets.filter((t) => playerSees(run, t)).map((t) => t.id);
    expect(visible).toEqual(["sentry-0"]);
    expect(BULKHEADS.length).toBeGreaterThanOrEqual(4);
  });

  it("wardens never shoot a player they cannot see", () => {
    const run = createRun();
    // Tuck behind the first bulkhead (west side, just behind it): no warden has a sight line.
    run.x = -1.5;
    run.z = 4.9;
    for (const t of run.targets) expect(hasLineOfSight(wardenEye(t), [run.x, EYE_HEIGHT, run.z]), t.id).toBe(false);
    for (const t of run.targets) t.alerted = true;
    for (let i = 0; i < 60 * 20; i += 1) tickRun(run, DT);
    expect(run.damageTaken).toBe(0);
    expect(run.targets.every((t) => t.shotsAtPlayer === 0)).toBe(true);
  });
});

describe("neon-corridor-strike seeded autopilot pacing", () => {
  const seeds = [0x5eed17, 1, 2, 3, 42, 777];

  it("a seeded autopilot run reaches won no earlier than 30 s and inside 45-90 s, with real magazine pressure", () => {
    for (const seed of seeds) {
      const trace = playSeeded(seed);
      const seconds = trace.frames / 60;
      expect(trace.run.status, `seed ${seed}`).toBe("won");
      expect(seconds, `seed ${seed}`).toBeGreaterThanOrEqual(45);
      expect(seconds, `seed ${seed}`).toBeLessThanOrEqual(90);
      expect(trace.firstKillFrame / 60, `seed ${seed} first kill`).toBeGreaterThan(1.5);
      // Kills are spread over the run (the player advances bay by bay), not bunched at the start.
      expect((trace.killFrames.at(-1)! - trace.killFrames[0]!) / 60, `seed ${seed} kill spread`).toBeGreaterThan(30);
      // Magazine pressure: the bot fired more than a magazine, reloaded, and took cover.
      expect(trace.run.shotsFired, `seed ${seed}`).toBeGreaterThan(MAG_SIZE);
      expect(trace.reloads, `seed ${seed}`).toBeGreaterThan(0);
      expect(trace.coverEntries, `seed ${seed}`).toBeGreaterThan(2);
      expect(trace.run.damageTaken, `seed ${seed}`).toBeGreaterThan(0);
      expect(trace.losViolations, `seed ${seed}`).toBe(0);
      // The player advanced through the deck.
      expect(trace.run.z, `seed ${seed}`).toBeLessThan(-6);
    }
  });

  it("the default seed is deterministic: the same seed replays the same run frame for frame", () => {
    const a = playSeeded(0x5eed17);
    const b = playSeeded(0x5eed17);
    expect(a.frames).toBe(b.frames);
    expect(a.hash).toBe(b.hash);
    expect(a.run.score).toBe(b.run.score);
    expect(a.run.hp).toBe(b.run.hp);
  });
});
