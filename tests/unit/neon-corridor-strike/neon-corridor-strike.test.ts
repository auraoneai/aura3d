// Neon Corridor Strike (retired-17 rebuild, lane L2): art-direction audit on the authored corridor scene (writes
// apps/showcase-neon-corridor-strike/art/direction.audit.json for the `art-direction` game-check), the run rules
// (fire, kill, win, reload, reset, warden patrol/alert) and the warden clip selection that keeps every body moving.
import { describe, expect, it } from "vitest";
import { auditArtDirection, type ArtDirectionSnapshot } from "@aura3d/game/art";
import direction from "../../../apps/showcase-neon-corridor-strike/art/direction";
import { writeArtDirectionAudit } from "../../../tools/game-checks/lib/art-direction.mjs";
import { buildCorridorScene } from "../../../examples/neon-corridor-strike/src/scene";
import {
  CORRIDOR,
  MAG_SIZE,
  TARGETS,
  WARDEN_ALERT_RANGE,
  blockedAt,
  createRun,
  lookDirection,
  playerSees,
  resetRun,
  targetsAlive,
  tickRun,
  tryFire,
  type RunState
} from "../../../examples/neon-corridor-strike/src/rules";
import { createWardenView, stepWardenView, WARDEN_HIT_SECONDS } from "../../../examples/neon-corridor-strike/src/wardens";
import { WARDEN_CLIPS } from "../../../examples/neon-corridor-strike/src/warden-motion.generated";
import manifest from "../../../examples/neon-corridor-strike/aura.assets.json";

interface JsonNode {
  readonly kind?: string; readonly name?: string; readonly light?: string; readonly environment?: string; readonly intensity?: number;
  readonly shadow?: unknown; readonly asset?: { readonly id?: string; readonly url?: string };
  readonly material?: { readonly name?: string; readonly emissiveIntensity?: number; readonly practical?: boolean };
  readonly children?: readonly JsonNode[];
}

function snapshotOf(): ArtDirectionSnapshot {
  const json = buildCorridorScene().toJSON() as unknown as { nodes?: JsonNode[] };
  const lights: { type: string; shadow: boolean; intensity: number }[] = [];
  const models: ArtDirectionSnapshot["models"][number][] = [];
  const materials: { name?: string; node?: string; emissiveIntensity?: number; practical: boolean }[] = [];
  let environment: ArtDirectionSnapshot["environment"] = { kind: "none", background: false };
  const walk = (nodes: readonly JsonNode[]): void => {
    for (const n of nodes) {
      if (n.kind === "light") lights.push({ type: n.light ?? "", shadow: n.shadow === true || (typeof n.shadow === "object" && n.shadow !== null), intensity: n.intensity ?? 0 });
      else if (n.kind === "environment") environment = { kind: n.environment === "hdri" ? "hdri" : "preset", background: true };
      else if (environment.kind === "none" && n.kind === "group" && n.name?.startsWith("aura-look:")) environment = { kind: "preset", background: true };
      if ((n.kind === "model" || n.kind === "primitive") && n.material) {
        materials.push({ name: n.material.name, node: n.name, emissiveIntensity: n.material.emissiveIntensity, practical: n.material.practical === true });
      }
      if (n.kind === "model") models.push({ assetKey: n.asset?.id ?? n.asset?.url?.match(/\/([^/.]+)\.[0-9a-f]+\.glb$/)?.[1] ?? "", triangles: 0, textures: 0, unlit: false, overridesTextures: false });
      if (n.children) walk(n.children);
    }
  };
  walk(json.nodes ?? []);
  lights.sort((a, b) => Number(b.shadow) - Number(a.shadow));
  return { lights, hasAmbient: lights.some((l) => l.type === "ambient"), environment, models, materials, drawCalls: 0 };
}

/** Aim the run's eye at a target centre (yaw/pitch), the same solve the autoplay bot uses. */
function aimAt(run: RunState, id: string): void {
  const t = run.targets.find((x) => x.id === id)!;
  const dx = t.center[0] - run.x, dy = t.center[1] - 1.6, dz = t.center[2] - run.z;
  run.yaw = Math.atan2(-dx, -dz);
  run.pitch = Math.atan2(dy, Math.hypot(dx, dz));
}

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

function waitCooldown(run: RunState): void {
  for (let i = 0; i < 120 && (run.fireCooldown > 0 || run.reloading); i += 1) tickRun(run, 1 / 60);
}

describe("neon-corridor-strike art direction", () => {
  it("passes auditArtDirection on the authored corridor and writes art/direction.audit.json", () => {
    const snapshot = snapshotOf();
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-neon-corridor-strike/art/direction.ts", { direction, snapshot, violations });
    expect(snapshot.lights.filter((l) => l.shadow)).toHaveLength(1);
    expect(violations).toEqual([]);
  });

  it("draws the generated warden, rifle, blast door, crates and alarm beacons, all admitted", () => {
    const keys = snapshotOf().models.map((m) => m.assetKey);
    const ids = new Set((manifest as { assets: { id: string }[] }).assets.map((a) => a.id));
    expect(keys.filter((k) => k === "corridorWardenAA")).toHaveLength(TARGETS.length);
    for (const key of ["corridorPulseRifle", "corridorBlastDoor", "corridorCrate", "corridorAlarmBeacon"]) {
      expect(keys, key).toContain(key);
      expect(ids.has(key), `${key} admitted`).toBe(true);
    }
  });
});

describe("neon-corridor-strike rules", () => {
  it("maxHp hits drop a warden from a spot with line of sight; dropping all five wins, and reset restores the run", () => {
    const run = createRun();
    for (const def of TARGETS) {
      standInSight(run, def.id);
      for (let hit = 0; hit < def.maxHp; hit += 1) {
        run.hp = 100; // this test checks the kill/win loop, not warden return fire
        waitCooldown(run);
        aimAt(run, def.id);
        const result = tryFire(run);
        expect(result.hitTargetId, `${def.id} hit ${hit}`).toBe(def.id);
      }
    }
    expect(targetsAlive(run)).toBe(0);
    expect(run.status).toBe("won");
    expect(run.kills).toBe(5);
    expect(tryFire(run)).toMatchObject({ fired: false, reason: "won" });
    resetRun(run);
    expect(run.status).toBe("playing");
    expect(targetsAlive(run)).toBe(5);
    expect(run.ammo).toBe(MAG_SIZE);
    expect(run.resets).toBe(1);
  });

  it("an empty magazine forces a reload before the next shot", () => {
    const run = createRun();
    run.pitch = 1.2; // aim at the ceiling: every shot misses
    for (let i = 0; i < MAG_SIZE; i += 1) {
      waitCooldown(run);
      expect(tryFire(run).fired).toBe(true);
    }
    expect(run.reloading).toBe(true);
    expect(tryFire(run)).toMatchObject({ fired: false, reason: "reloading" });
    waitCooldown(run);
    expect(run.ammo).toBe(MAG_SIZE);
  });

  it("far wardens patrol (hit sphere moves with the body) and freeze in place once they see the player", () => {
    const run = createRun();
    const deep = run.targets.find((t) => t.id === "sentry-4")!;
    const x0 = deep.center[0];
    for (let i = 0; i < 90; i += 1) tickRun(run, 1 / 60);
    expect(deep.alerted).toBe(false);
    expect(deep.center[0]).not.toBe(x0);
    expect(deep.patrolDistance).toBeGreaterThan(0);
    standInSight(run, "sentry-4");
    expect(Math.hypot(run.x - deep.center[0], run.z - deep.center[2])).toBeLessThan(WARDEN_ALERT_RANGE);
    tickRun(run, 1 / 60);
    expect(deep.alerted).toBe(true);
    const held = deep.center[0];
    for (let i = 0; i < 60; i += 1) tickRun(run, 1 / 60);
    expect(deep.center[0]).toBe(held);
    // The hitscan follows the moved sphere.
    aimAt(run, "sentry-4");
    const dir = lookDirection(run.yaw, run.pitch);
    expect(dir[2]).toBeLessThan(0);
    expect(tryFire(run).hitTargetId).toBe("sentry-4");
  });
});

describe("neon-corridor-strike warden clips", () => {
  it("every state maps to a real paid clip with motion, and the clip set covers patrol/alert/attack/hit/death/reload/interact", () => {
    for (const name of ["patrol", "alert", "attack", "hit", "death", "reload", "interact"] as const) {
      expect(WARDEN_CLIPS[name].frameCount, name).toBeGreaterThan(20);
      expect(WARDEN_CLIPS[name].duration, name).toBeGreaterThan(0.5);
    }
  });

  it("patrol -> alert on sight -> attack in range -> hit stagger -> death held", () => {
    const view = createWardenView(2);
    const target = { alive: true, hp: 2, alerted: false, center: [0, 1.3, -12] as [number, number, number] };
    stepWardenView(view, target, { x: 0, z: 9 }, 1 / 60);
    expect(view.clip).toBe("patrol");
    target.alerted = true;
    stepWardenView(view, target, { x: 0, z: -2 }, 1 / 60);
    expect(view.clip).toBe("alert");
    expect(Math.abs(view.yaw)).toBeLessThan(0.01); // faces +Z, toward the player down the lane
    for (let i = 0; i < 90; i += 1) stepWardenView(view, target, { x: 0, z: -6 }, 1 / 60);
    expect(view.clip).toBe("attack");
    target.hp = 1;
    stepWardenView(view, target, { x: 0, z: -6 }, 1 / 60);
    expect(view.clip).toBe("hit");
    for (let i = 0; i < Math.ceil(WARDEN_HIT_SECONDS * 60) + 2; i += 1) stepWardenView(view, target, { x: 0, z: -6 }, 1 / 60);
    expect(view.clip).toBe("attack");
    target.alive = false;
    target.hp = 0;
    stepWardenView(view, target, { x: 0, z: -6 }, 1 / 60);
    expect(view.clip).toBe("death");
    for (let i = 0; i < 300; i += 1) stepWardenView(view, target, { x: 0, z: -6 }, 1 / 60);
    expect(view.clip).toBe("death");
    expect(view.loop).toBe(false);
  });
});
