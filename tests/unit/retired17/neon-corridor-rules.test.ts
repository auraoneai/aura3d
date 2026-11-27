import { describe, expect, it } from "vitest";
import {
  ALARM_WASH_Z,
  CORRIDOR,
  FIRE_COOLDOWN_SECONDS,
  MAG_SIZE,
  RELOAD_SECONDS,
  TARGETS,
  applyLook,
  applyMove,
  blockedAt,
  createRun,
  lookDirection,
  playerSees,
  raySphere,
  resetRun,
  shouldApplyLook,
  targetsAlive,
  tickRun,
  tryFire,
  alarmRaised,
  wardenInView,
  type RunState
} from "../../../examples/neon-corridor-strike/src/rules";

/** Stand the player on the nearest free floor spot with a clear line of sight to the warden (cover blocks shots). */
function standInSight(run: RunState, id: string): void {
  const t = run.targets.find((x) => x.id === id)!;
  let best: [number, number] | null = null;
  let bestD = Infinity;
  for (let z = CORRIDOR.minZ; z <= CORRIDOR.maxZ; z += 0.25) {
    for (let x = CORRIDOR.minX; x <= CORRIDOR.maxX; x += 0.2) {
      const d = Math.hypot(x - t.center[0], z - t.center[2]);
      if (z < t.center[2] + 1.5 || d >= bestD || blockedAt(x, z)) continue;
      const ox = run.x, oz = run.z;
      run.x = x; run.z = z;
      const ok = playerSees(run, t);
      run.x = ox; run.z = oz;
      if (ok) { best = [x, z]; bestD = d; }
    }
  }
  if (!best) throw new Error(`no sight line to ${id}`);
  run.x = best[0];
  run.z = best[1];
}


function aimAt(run: ReturnType<typeof createRun>, targetIndex: number): void {
  const target = run.targets[targetIndex]!;
  const dx = target.center[0] - run.x;
  const dy = target.center[1] - 1.6;
  const dz = target.center[2] - run.z;
  run.yaw = Math.atan2(-dx, -dz);
  run.pitch = Math.atan2(dy, Math.hypot(dx, dz));
}

function clearCooldown(run: ReturnType<typeof createRun>): void {
  tickRun(run, FIRE_COOLDOWN_SECONDS + 0.001);
}

describe("neon-corridor-strike pure rules", () => {
  it("creates a deterministic playing baseline with five live sentries", () => {
    const a = createRun();
    const b = createRun();
    expect(a).toEqual(b);
    expect(a.status).toBe("playing");
    expect(a.ammo).toBe(MAG_SIZE);
    expect(targetsAlive(a)).toBe(5);
    expect(a.targets.map((target) => target.id)).toEqual(TARGETS.map((target) => target.id));
  });

  it("gates passive pointer motion and clamps pitch while preserving yaw sign", () => {
    const run = createRun();
    expect(shouldApplyLook(false, false)).toBe(false);
    expect(shouldApplyLook(true, false)).toBe(true);
    expect(shouldApplyLook(false, true)).toBe(true);
    applyLook(run, 100, 100);
    expect(run.yaw).toBeLessThan(0);
    expect(run.pitch).toBeLessThan(0);
    applyLook(run, 0, -100000);
    expect(run.pitch).toBe(1.35);
    applyLook(run, 0, 100000);
    expect(run.pitch).toBe(-1.35);
  });

  it("moves yaw-relative and clamps to the corridor interior", () => {
    const run = createRun();
    const z0 = run.z;
    applyMove(run, { forward: 1, strafe: 0, sprint: false }, 1);
    expect(run.z).toBeLessThan(z0);
    run.yaw = Math.PI / 2;
    const x0 = run.x;
    applyMove(run, { forward: 1, strafe: 0, sprint: false }, 1);
    expect(run.x).toBeLessThan(x0);
    applyMove(run, { forward: 0, strafe: -1, sprint: true }, 10);
    expect(run.x).toBe(CORRIDOR.minX);
    run.yaw = 0;
    applyMove(run, { forward: 1, strafe: 0, sprint: true }, 10);
    expect(run.z).toBe(CORRIDOR.minZ);
  });

  it("ray-sphere hitscan picks the nearest alive target", () => {
    const run = createRun();
    aimAt(run, 0);
    const first = tryFire(run);
    expect(first.fired).toBe(true);
    expect(first.hitTargetId).toBe("sentry-0");
    expect(run.targets[0]!.hp).toBe(TARGETS[0]!.maxHp - 1);
    let last = first;
    for (let i = 1; i < TARGETS[0]!.maxHp; i += 1) {
      clearCooldown(run);
      aimAt(run, 0);
      last = tryFire(run);
    }
    expect(last.killedTargetId).toBe("sentry-0");
    expect(run.targets[0]!.alive).toBe(false);
    expect(run.kills).toBe(1);
    expect(run.score).toBe(TARGETS[0]!.maxHp * 25 + 100);
  });

  it("enforces cooldown, reloads an empty magazine, and can win the run", () => {
    const run = createRun();
    aimAt(run, 0);
    expect(tryFire(run).fired).toBe(true);
    expect(tryFire(run).reason).toBe("cooldown");
    clearCooldown(run);
    run.ammo = 1;
    aimAt(run, 0);
    const shot = tryFire(run);
    expect(shot.fired).toBe(true);
    expect(run.ammo).toBe(0);
    expect(run.reloading).toBe(true);
    expect(tryFire(run).reason).toBe("reloading");
    tickRun(run, RELOAD_SECONDS + 0.001);
    expect(run.reloading).toBe(false);
    expect(run.ammo).toBe(MAG_SIZE);

    for (let index = 0; index < run.targets.length; index += 1) {
      standInSight(run, run.targets[index]!.id);
      while (run.targets[index]!.alive) {
        run.hp = 100;
        run.fireCooldown = 0;
        run.reloading = false;
        run.ammo = Math.max(1, run.ammo);
        aimAt(run, index);
        tryFire(run);
      }
    }
    expect(run.status).toBe("won");
    expect(targetsAlive(run)).toBe(0);
    expect(tryFire(run).reason).toBe("won");
  });

  it("resets the run in place while preserving only the reset count", () => {
    const run = createRun();
    aimAt(run, 0);
    tryFire(run);
    tickRun(run, 1);
    const before = { shots: run.shotsFired, hits: run.hits, frame: run.frame };
    expect(before.shots).toBeGreaterThan(0);
    expect(before.frame).toBeGreaterThan(0);
    resetRun(run);
    expect(run.resets).toBe(1);
    expect(run.shotsFired).toBe(0);
    expect(run.hits).toBe(0);
    expect(run.status).toBe("playing");
    expect(targetsAlive(run)).toBe(5);
    resetRun(run);
    expect(run.resets).toBe(2);
  });

  it("raySphere rejects misses and accepts inside/forward intersections", () => {
    expect(raySphere([0, 0, 0], [0, 0, -1], [0, 0, -5], 1)).toBeCloseTo(4);
    expect(raySphere([0, 0, 0], [0, 0, -1], [0, 3, -5], 1)).toBeUndefined();
    expect(raySphere([0, 0, 0], [0, 0, -1], [0, 0, 0], 1)).toBeCloseTo(1);
    expect(lookDirection(0, 0)).toEqual([-0, 0, -1]);
  });
});

describe("neon-corridor-strike alarm signature fields", () => {
  it("the alarm is down at spawn, rises when a warden notices the player, and drops when the corridor is clear", () => {
    const run = createRun();
    // Spawn at z 9: only sentry-0 is in the open and inside WARDEN_ALERT_RANGE; the rest are behind bulkheads.
    for (const t of run.targets) t.alerted = false;
    expect(alarmRaised(run)).toBe(false);
    tickRun(run, 1 / 60);
    expect(alarmRaised(run)).toBe(true);
    for (const t of run.targets) t.alive = false;
    expect(alarmRaised(run)).toBe(false);
  });

  it("an enemy is in view only inside the view cone, and in the alarm wash only past ALARM_WASH_Z", () => {
    const run = createRun();
    aimAt(run, 0);
    expect(wardenInView(run)).toEqual({ id: "sentry-0", inAlarmWash: false });
    run.yaw += Math.PI;
    expect(wardenInView(run)).toBeNull();
    for (const t of run.targets.slice(0, 4)) t.alive = false;
    standInSight(run, "sentry-4");
    aimAt(run, 4);
    expect(run.targets[4]!.center[2]).toBeLessThanOrEqual(ALARM_WASH_Z);
    expect(wardenInView(run)).toEqual({ id: "sentry-4", inAlarmWash: true });
  });
});
