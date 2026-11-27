// Neon Swarm (retired-17 rebuild, lane L2): art-direction audit on the authored scene (writes art/direction.audit.json
// for the `art-direction` game-check), plus the core simulation rules: seeded waves, pulse kills, contact damage,
// win/fail terminal states, reset, and the elite-variant instance writer that draws the three generated enemies.
import { describe, expect, it } from "vitest";
import { auditArtDirection, type ArtDirectionSnapshot } from "@aura3d/game/art";
import direction from "../../../apps/showcase-neon-swarm/art/direction";
import { writeArtDirectionAudit } from "../../../tools/game-checks/lib/art-direction.mjs";
import { buildNeonSwarmScene } from "../../../apps/showcase-neon-swarm/src/scene";
import { createArenaLayout } from "../../../apps/showcase-neon-swarm/src/gameplay/arena";
import {
  ELITE_POOL_CAPACITY,
  ELITE_VARIANTS,
  GRUNT_POOL_CAPACITY,
  createSwarmSimulation,
  eliteVariantForSlot
} from "../../../apps/showcase-neon-swarm/src/gameplay/swarm";
import {
  ELITE_VARIANT_CAPACITY,
  createEliteVariantBatches,
  writeEliteVariantBatches
} from "../../../apps/showcase-neon-swarm/src/gameplay/eliteInstances";
import { scheduleChecksum, waveSpawnSchedule, waveSpec } from "../../../apps/showcase-neon-swarm/src/gameplay/waves";
import { MAX_CAMPAIGN_WAVES, outcomeHash, stateAfterWaveClear } from "../../../apps/showcase-neon-swarm/src/gameplay/run";
import { applyContactDamage, createPlayerState, createPlayerUpgrades } from "../../../apps/showcase-neon-swarm/src/gameplay/player";
import manifest from "../../../apps/showcase-neon-swarm/aura.assets.json";

interface JsonNode {
  readonly kind?: string; readonly name?: string; readonly light?: string; readonly environment?: string; readonly intensity?: number;
  readonly shadow?: unknown; readonly asset?: { readonly id?: string; readonly url?: string };
  readonly material?: { readonly name?: string; readonly emissiveIntensity?: number; readonly practical?: boolean };
  readonly children?: readonly JsonNode[];
}

const MANIFEST_IDS = new Set((manifest as { assets: { id: string }[] }).assets.map((a) => a.id));

function sceneJson(): { nodes?: JsonNode[] } {
  const swarm = createSwarmSimulation();
  const built = buildNeonSwarmScene({
    arenaLayout: createArenaLayout(),
    swarm,
    sparkTransforms: [{ position: [0, -10, 0], scale: [0.001, 0.001, 0.001] }],
    sparkColors: ["#35e0ff"],
    pickupPosition: { x: 0, z: 0 }
  });
  return built.toJSON() as unknown as { nodes?: JsonNode[] };
}

/** Literal mirror of `snapshotForAudit` on the authored scene JSON (no mounted app in a unit test). */
function snapshotOf(): ArtDirectionSnapshot {
  const lights: { type: string; shadow: boolean; intensity: number }[] = [];
  const models: ArtDirectionSnapshot["models"][number][] = [];
  const materials: { name?: string; node?: string; emissiveIntensity?: number; practical: boolean }[] = [];
  let environment: ArtDirectionSnapshot["environment"] = { kind: "none", background: false };
  const walk = (nodes: readonly JsonNode[]): void => {
    for (const n of nodes) {
      if (n.kind === "light") lights.push({ type: n.light ?? "", shadow: n.shadow === true || (typeof n.shadow === "object" && n.shadow !== null), intensity: n.intensity ?? 0 });
      else if (n.kind === "environment") environment = { kind: n.environment === "hdri" ? "hdri" : "preset", background: true };
      if ((n.kind === "model" || n.kind === "primitive") && n.material) {
        materials.push({ name: n.material.name, node: n.name, emissiveIntensity: n.material.emissiveIntensity, practical: n.material.practical === true });
      }
      if (n.kind === "model") models.push({ assetKey: n.asset?.id ?? n.asset?.url?.match(/\/([^/.]+)\.[0-9a-f]+\.glb$/)?.[1] ?? "", triangles: 0, textures: 0, unlit: false, overridesTextures: false });
      if (n.children) walk(n.children);
    }
  };
  walk(sceneJson().nodes ?? []);
  lights.sort((a, b) => Number(b.shadow) - Number(a.shadow));
  return { lights, hasAmbient: lights.some((l) => l.type === "ambient"), environment, models, materials, drawCalls: 0 };
}

describe("neon-swarm art direction", () => {
  it("passes auditArtDirection on the authored scene and writes art/direction.audit.json", () => {
    const snapshot = snapshotOf();
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-neon-swarm/art/direction.ts", { direction, snapshot, violations });
    expect(violations).toEqual([]);
  });

  it("mounts the generated hero, all three enemy variants, pylons and pickup, all admitted in the route manifest", () => {
    const keys = new Set(snapshotOf().models.map((m) => m.assetKey));
    for (const key of ["swarmHeroDroneA", "swarmEnemyBulwark", "swarmEnemyNeedle", "swarmEnemySplitter", "swarmArenaPylon", "swarmBurstPickup"]) {
      expect(keys.has(key), key).toBe(true);
      expect(MANIFEST_IDS.has(key), `${key} admitted`).toBe(true);
    }
  });
});

describe("neon-swarm simulation rules", () => {
  const origin = { x: 0, z: 0 };

  it("wave schedules are seeded and escalate to the 320-drone finale", () => {
    expect(scheduleChecksum(waveSpawnSchedule(waveSpec(3), 7))).toBe(scheduleChecksum(waveSpawnSchedule(waveSpec(3), 7)));
    expect(waveSpec(MAX_CAMPAIGN_WAVES).droneCount).toBe(320);
    const finale = waveSpawnSchedule(waveSpec(MAX_CAMPAIGN_WAVES), 20260821);
    expect(finale).toHaveLength(320);
    expect(finale.filter((e) => e.archetype === "elite")).toHaveLength(waveSpec(MAX_CAMPAIGN_WAVES).eliteCount);
    expect(waveSpec(MAX_CAMPAIGN_WAVES).eliteCount).toBeLessThanOrEqual(ELITE_POOL_CAPACITY);
    expect(waveSpec(MAX_CAMPAIGN_WAVES).gruntCount).toBeLessThanOrEqual(GRUNT_POOL_CAPACITY);
  });

  it("a pulse along the aim kills a grunt in front and leaves one behind; reset clears the pools", () => {
    const swarm = createSwarmSimulation();
    swarm.spawn({ x: 0, z: -2, archetype: "grunt", speedMultiplier: 1 });
    swarm.spawn({ x: 0, z: 2, archetype: "grunt", speedMultiplier: 1 });
    let killed = 0;
    const first = swarm.firePulse(origin, 0, -1, 2, { onDroneKilled: () => { killed += 1; } });
    expect(first).toEqual({ hits: 1, kills: 1 });
    expect(killed).toBe(1);
    expect(swarm.aliveCount()).toBe(1);
    swarm.reset();
    expect(swarm.aliveCount()).toBe(0);
    expect(swarm.gruntTransforms.every((t) => t.scale[0] === 0)).toBe(true);
  });

  it("elites survive one pulse and fall to the radial burst", () => {
    const swarm = createSwarmSimulation();
    swarm.spawn({ x: 0, z: -2, archetype: "elite", speedMultiplier: 1 });
    expect(swarm.firePulse(origin, 0, -1, 2).kills).toBe(0);
    expect(swarm.radialBurst(origin, 9.4, 6).kills).toBe(1);
    expect(swarm.aliveEliteCount()).toBe(0);
  });

  it("contact damage drains shields to zero (fail) and the finale clear completes the run (win)", () => {
    const player = createPlayerState(6);
    const upgrades = createPlayerUpgrades();
    let taken = 0;
    // Each landed pip grants 0.5 s of i-frames; stepPlayer ticks them in the route, so tick them here too.
    for (let i = 0; i < 60 * 30 && player.hp > 0; i += 1) {
      player.invulnerableRemaining = Math.max(0, player.invulnerableRemaining - 1 / 60);
      taken += applyContactDamage(player, upgrades, 14, 1 / 60);
    }
    expect(player.hp).toBe(0);
    expect(taken).toBe(6);
    expect(stateAfterWaveClear(MAX_CAMPAIGN_WAVES - 1)).toBe("intermission");
    expect(stateAfterWaveClear(MAX_CAMPAIGN_WAVES)).toBe("complete");
  });

  it("the outcome hash is deterministic and changes with the result", () => {
    const base = { seed: 1, state: "complete" as const, wave: 5, score: 1000, kills: 300, maxCombo: 40, hp: 3, upgrades: createPlayerUpgrades(), waveChecksums: [1, 2, 3] };
    expect(outcomeHash(base)).toBe(outcomeHash({ ...base }));
    expect(outcomeHash(base)).not.toBe(outcomeHash({ ...base, state: "dead" }));
  });
});

describe("neon-swarm elite variant instancing", () => {
  it("draws every live elite exactly once, split across the three generated variants by slot", () => {
    const swarm = createSwarmSimulation();
    for (let i = 0; i < 48; i += 1) swarm.spawn({ x: -20 + i * 0.8, z: -10, archetype: "elite", speedMultiplier: 1 });
    swarm.step(1 / 60, { x: 0, z: 10 }, []);
    const batches = createEliteVariantBatches();
    writeEliteVariantBatches(batches, swarm.eliteTransforms, swarm.eliteColors);
    const total = ELITE_VARIANTS.reduce((sum, v) => sum + batches[v].count, 0);
    expect(total).toBe(48);
    for (const v of ELITE_VARIANTS) {
      expect(batches[v].count).toBe(16);
      expect(batches[v].count).toBeLessThanOrEqual(ELITE_VARIANT_CAPACITY);
      // Drawn instances sit on the arena (no parked -50 y) with a positive uniform scale.
      for (let i = 0; i < batches[v].count; i += 1) {
        expect(batches[v].matrices[i * 16 + 13]).toBeGreaterThan(0);
        expect(batches[v].matrices[i * 16 + 5]).toBeGreaterThan(1);
      }
    }
    expect(eliteVariantForSlot(0)).toBe("bulwark");
    expect(eliteVariantForSlot(1)).toBe("needle");
    expect(eliteVariantForSlot(2)).toBe("splitter");
  });

  it("an empty pool writes one parked instance per batch so no batch submits a zero count", () => {
    const swarm = createSwarmSimulation();
    const batches = createEliteVariantBatches();
    writeEliteVariantBatches(batches, swarm.eliteTransforms, swarm.eliteColors);
    for (const v of ELITE_VARIANTS) {
      expect(batches[v].count).toBe(1);
      expect(batches[v].matrices[13]).toBeLessThan(-10);
    }
  });
});
