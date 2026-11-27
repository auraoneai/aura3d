// Aura Clash Arena (retired-17 rebuild, lane L2): art-direction audit on the authored scene (writes
// art/direction.audit.json for the `art-direction` game-check), the autopilot driving the real fighting kit to a
// knockout and a clean reset (the ?autoplay=1 results loop), and the fighter clip selection on the generated clips.
import { describe, expect, it } from "vitest";
import { auditArtDirection, type ArtDirectionSnapshot } from "@aura3d/game/art";
import { createFightingGameKit, scene } from "@aura3d/engine";
import type { FightingGameSnapshot } from "@aura3d/engine";
import direction from "../../../apps/aura-clash-showcase/art/direction";
import { writeArtDirectionAudit } from "../../../tools/game-checks/lib/art-direction.mjs";
import { auraClashWorldNodes } from "../../../apps/aura-clash-showcase/src/v2/scene/world";
import { auraClashLights } from "../../../apps/aura-clash-showcase/src/v2/scene/lighting";
import { FIGHT_ACTIONS, auraClashAutopilotWants, createAuraClashAutopilot } from "../../../apps/aura-clash-showcase/src/v2/autopilot";
import { FIGHTER_CLIPS } from "../../../apps/aura-clash-showcase/src/fighter-motion.generated";
import { AuraClashFighterAnimation } from "../../../apps/aura-clash-showcase/src/v2/scene/fighter-animation";
import manifest from "../../../apps/aura-clash-showcase/aura.assets.json";

interface JsonNode {
  readonly kind?: string; readonly name?: string; readonly light?: string; readonly environment?: string; readonly intensity?: number;
  readonly shadow?: unknown; readonly asset?: { readonly id?: string; readonly url?: string };
  readonly material?: { readonly name?: string; readonly emissiveIntensity?: number; readonly practical?: boolean };
  readonly children?: readonly JsonNode[];
}

const MANIFEST_IDS = new Set((manifest as { assets: { id: string }[] }).assets.map((a) => a.id));

/** The authored scene as boot.ts builds it; the HDRI environment node stands in as a preset (no Vite ?url in vitest). */
function sceneNodes(): JsonNode[] {
  const json = scene().addMany(auraClashWorldNodes()).addMany(auraClashLights()).toJSON() as unknown as { nodes?: JsonNode[] };
  return [...(json.nodes ?? []), { kind: "environment", environment: "hdri", name: "clash night city hdri" }];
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
      if (n.material) {
        materials.push({ name: n.material.name, node: n.name, emissiveIntensity: n.material.emissiveIntensity, practical: n.material.practical === true });
      }
      if (n.kind === "model") models.push({ assetKey: n.asset?.id ?? n.asset?.url?.match(/\/([^/.]+)\.[0-9a-f]+\.glb$/)?.[1] ?? "", triangles: 0, textures: 0, unlit: false, overridesTextures: false });
      if (n.children) walk(n.children);
    }
  };
  walk(sceneNodes());
  lights.sort((a, b) => Number(b.shadow) - Number(a.shadow));
  return { lights, hasAmbient: lights.some((l) => l.type === "ambient"), environment, models, materials, drawCalls: 0 };
}

describe("aura-clash-arena art direction", () => {
  it("passes auditArtDirection on the authored scene and writes art/direction.audit.json", () => {
    const snapshot = snapshotOf();
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/aura-clash-showcase/art/direction.ts", { direction, snapshot, violations });
    expect(violations).toEqual([]);
  });

  it("mounts both generated fighters and the three generated set pieces, and no free arena model", () => {
    const keys = new Set(snapshotOf().models.map((m) => m.assetKey));
    for (const key of ["clashJadeFighterA", "clashMagentaFighterA", "clashBrazierPylon", "clashCeremonySign", "clashSpeakerTower"]) {
      expect(keys.has(key), key).toBe(true);
      expect(MANIFEST_IDS.has(key), `${key} admitted`).toBe(true);
    }
    expect(keys.has("arenaNeonDowntownTextured")).toBe(false);
    expect(keys.has("arenaRooftopBuilding")).toBe(false);
  });

  it("draws an in-world K O title for the knockout ceremony", () => {
    const names = sceneNodes().map((n) => n.name);
    expect(names).toContain("clash-ko-title");
  });
});

/** mulberry32, the same generator boot.ts feeds the kit's rival AI. */
function seeded(seed: number): () => number {
  let r = seed >>> 0;
  return () => {
    r = (r + 0x6d2b79f5) >>> 0;
    let t = r;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function runAutopilot(kit: ReturnType<typeof createFightingGameKit>, maxFrames: number): { snapshot: FightingGameSnapshot; frames: number; hits: number } {
  let snapshot = kit.snapshot();
  let hits = 0;
  const bot = createAuraClashAutopilot();
  for (let frame = 1; frame <= maxFrames; frame += 1) {
    const wants = auraClashAutopilotWants(snapshot, bot);
    for (const action of FIGHT_ACTIONS) kit.input.setAction(action, wants[action]);
    snapshot = kit.update(1 / 60);
    hits += kit.combat.consumeEvents().filter((e) => e.type === "hit").length;
    if (snapshot.combat.roundLocked) return { snapshot, frames: frame, hits };
  }
  return { snapshot, frames: maxFrames, hits };
}

describe("aura-clash-arena autoplay round", () => {
  it("the autopilot lands hits and reaches a knockout inside the 99 s round, and reset restores a fresh round", () => {
    const kit = createFightingGameKit({ playerId: "p1", opponentId: "p2", opponentAi: true, stage: { width: 6.8 }, random: seeded(0xc1a5) });
    const first = runAutopilot(kit, 99 * 60);
    expect(first.hits).toBeGreaterThan(0);
    expect(first.snapshot.combat.roundLocked, `round locked after ${first.frames} frames`).toBe(true);
    const healths = first.snapshot.combat.actors.map((a) => a.health);
    expect(Math.min(...healths)).toBeLessThanOrEqual(0);

    kit.bodies.player.position = [-1.25, 0, 0];
    kit.bodies.opponent.position = [1.25, 0, 0];
    kit.combat.reset([
      { id: "p1", team: "p1", position: kit.bodies.player.position, facing: 1 },
      { id: "p2", team: "p2", position: kit.bodies.opponent.position, facing: -1, guarding: false }
    ]);
    const fresh = kit.update(1 / 60);
    expect(fresh.combat.roundLocked).toBe(false);
    expect(fresh.combat.actors.every((a) => a.health > 0)).toBe(true);
  });
});

describe("aura-clash-arena fighter motion", () => {
  it("ships all 13 generated clips with real duration", () => {
    for (const name of ["idle", "walk", "run", "air", "down", "guard", "attack", "hit", "death", "lightPunch", "heavyStrike", "win", "lose"]) {
      const clip = (FIGHTER_CLIPS as Record<string, { duration: number; frameCount: number }>)[name];
      expect(clip, name).toBeDefined();
      expect(clip!.duration).toBeGreaterThan(0.5);
      expect(clip!.frameCount).toBeGreaterThan(20);
    }
  });

  it("selects clips by kit state: walk, jab, hit reaction, KO held, win for the survivor", () => {
    const clips = { idle: "idle", walk: "walk", run: "run", air: "air", down: "down", guard: "guard", light: "lightPunch", heavy: "heavyStrike", special: "attack", hurt: "hit", ko: "death" };
    const anim = new AuraClashFighterAnimation("p1", "/nonexistent-rig.glb", clips);
    const base = { health: 100, grounded: true } as const;
    anim.update(1 / 60, { ...base, state: "idle", x: 0 });
    expect(anim.currentClip).toBe("idle");
    anim.update(1 / 60, { ...base, state: "walk", x: 0.05 });
    expect(anim.currentClip).toBe("walk");
    anim.update(1 / 60, { ...base, state: "light", x: 0.05 });
    expect(anim.currentClip).toBe("lightPunch");
    for (let i = 0; i < 60; i += 1) anim.update(1 / 60, { ...base, state: "idle", x: 0.05 });
    expect(anim.currentClip).toBe("idle");
    anim.update(1 / 60, { ...base, state: "hitstun", lastHitDamage: 8 });
    expect(anim.currentClip).toBe("hit");
    for (let i = 0; i < 200; i += 1) anim.update(1 / 60, { ...base, health: 0, state: "hitstun" });
    expect(anim.currentClip).toBe("death");
    expect(anim.pose).not.toBeNull();
    anim.update(1 / 60, { ...base, state: "idle", won: true });
    expect(anim.currentClip).toBe("win");
  });

  it("the pose changes over time on looping clips (no frozen body)", () => {
    const clips = { idle: "idle", walk: "walk", run: "run", air: "air", down: "down", guard: "guard", light: "lightPunch", heavy: "heavyStrike", special: "attack", hurt: "hit", ko: "death" };
    const anim = new AuraClashFighterAnimation("p2", "/nonexistent-rig.glb", clips);
    anim.update(1 / 60, { state: "idle", health: 100, grounded: true });
    const a = JSON.stringify(anim.pose);
    for (let i = 0; i < 30; i += 1) anim.update(1 / 60, { state: "idle", health: 100, grounded: true });
    expect(JSON.stringify(anim.pose)).not.toBe(a);
  });
});
