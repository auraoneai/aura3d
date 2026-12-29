import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { TRENCH_BUDGETS, createSandTrench, sandCover, sandTrenchSpec, washLead, washStrength, type SandFrame } from "../../../examples/silt-and-signal-port/art/sandTrench";
import { createTerrain, roadX } from "../../../examples/silt-and-signal-port/terrain";

const app = { backend: "webgpu", nodes: { get: () => undefined } } as unknown as AuraApp;
const CHAPTER = 3;
const start = { x: roadX(-300) + 20, z: -300 };
const frame = (over: Partial<SandFrame> = {}): SandFrame => ({ ...start, fx: 0, fz: -1, alt: 2.5, speed: 42, bank: 0, vertical: 0, boosting: false, raised: false, ...over });

function ride(trench: ReturnType<typeof createSandTrench>, over: Partial<SandFrame>, seconds: number): number {
  let z = start.z;
  for (let i = 0; i < seconds * 60; i++) { z -= 42 / 60; trench.update(app, frame({ ...over, z }), 1 / 60); }
  return z;
}

describe("Duneglide sand trench", () => {
  it("ploughs a trench with raised sides ahead of the rider, and none when flying high or over a deck", () => {
    const trench = createSandTrench(CHAPTER, createTerrain(CHAPTER));
    const z = ride(trench, {}, 1) - washLead(2.5) + 6;
    expect(trench.trail.handle.sampleAt(start.x, z).depression).toBeGreaterThan(0.2);
    const berm = Math.max(...Array.from({ length: 24 }, (_, i) => trench.trail.handle.sampleAt(start.x + i * 0.25, z).berm));
    expect(berm).toBeGreaterThan(0.2);
    for (const over of [{ alt: 40 }, { raised: true }]) {
      const idle = createSandTrench(CHAPTER, createTerrain(CHAPTER));
      ride(idle, over, 1);
      expect(idle.stats()).toEqual({ craters: 0, lumps: 0, puffs: 0 });
    }
    expect(washStrength(9.7)).toBeGreaterThan(0.2); // cruise height still marks the sand
  });

  it("throws sand within its budget, leaves one crater per drop, and a reset clears everything", () => {
    const trench = createSandTrench(CHAPTER, createTerrain(CHAPTER));
    ride(trench, { bank: 0.6, boosting: true }, 4);
    expect(trench.stats().lumps).toBeGreaterThan(40);
    expect(trench.stats().lumps).toBeLessThanOrEqual(TRENCH_BUDGETS.full.lumps);
    expect(trench.stats().puffs).toBeLessThanOrEqual(TRENCH_BUDGETS.full.puffs);
    trench.update(app, frame({ alt: 9 }), 1 / 60);
    trench.update(app, frame({ alt: 2.5, vertical: -9 }), 1 / 60);
    trench.update(app, frame({ alt: 2.4, vertical: -9 }), 1 / 60);
    expect(trench.stats().craters).toBe(1);
    trench.reset();
    expect(trench.stats()).toMatchObject({ lumps: 0, puffs: 0 });
  });

  it.skipIf(spawnSync("glslangValidator", ["--version"]).status !== 0)("compiles as GLSL ES 3.00", () => {
    const shader = createCustomShaderMaterial(sandTrenchSpec(CHAPTER), "silt-sand-trench");
    const dir = mkdtempSync(join(tmpdir(), "silt-trench-"));
    try {
      writeFileSync(join(dir, "p.vert"), shader.sources.glsl.vertex);
      writeFileSync(join(dir, "p.frag"), shader.sources.glsl.fragment);
      const result = spawnSync("glslangValidator", [join(dir, "p.vert"), join(dir, "p.frag")], { encoding: "utf8" });
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      shader.dispose();
    }
  });

  it("keeps sand off the canal in both terrain types", () => {
    expect(sandCover(3)(roadX(-300) - 62, -300)).toBe(0);
    expect(sandCover(0)(roadX(-300), -300)).toBe(0);
    expect(sandCover(3)(start.x, start.z)).toBe(1);
  });
});
