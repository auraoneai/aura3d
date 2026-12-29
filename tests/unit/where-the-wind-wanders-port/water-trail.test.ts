import { describe, expect, it, vi } from "vitest";
import { material } from "@aura3d/engine";
import { createAutopilot } from "../../../examples/where-the-wind-wanders-port/autopilot";
import { footstepCell } from "../../../examples/where-the-wind-wanders-port/locomotion";
import { createState, stepFrame } from "../../../examples/where-the-wind-wanders-port/sim";
import { buildTerrain, streamInfo } from "../../../examples/where-the-wind-wanders-port/terrain";
import { STREAM_STONES, TRAIL_BUDGETS, createWaterTrail, groundSampler, waterHeight } from "../../../examples/where-the-wind-wanders-port/waterTrail";
import { paintSpec } from "../../../examples/where-the-wind-wanders-port/world";

const terrain = buildTerrain();
const trailFor = (tier: "full" | "small" | "minimal") => createWaterTrail(terrain, material.custom(paintSpec()), { low: false, reducedMotion: false, tier });
function nodes() {
  const node = { setInstanceMatrices: vi.fn(), setVisible: vi.fn(), setPosition: vi.fn(), updateAttribute: vi.fn() };
  return { node, get: () => node as never };
}

describe("the stream's white water and the keeper's prints", () => {
  it("samples the drawn ground exactly at its vertices and between them", () => {
    const sample = groundSampler(terrain), out = new Float32Array(7);
    for (const v of [5000, 12345, 20000]) {
      sample(terrain.positions[v * 3]!, terrain.positions[v * 3 + 2]!, out);
      expect(out[0]).toBeCloseTo(terrain.positions[v * 3 + 1]!, 3);
      expect(out[4]).toBeCloseTo(terrain.tint[v * 3]!, 3);
    }
  });

  it("keeps every stone in the stream and low enough to step over", () => {
    expect(STREAM_STONES).toHaveLength(40);
    for (const s of STREAM_STONES) {
      expect(streamInfo(s.x, s.z).dist).toBeLessThan(1.5);
      expect(s.r).toBeLessThan(0.5);
      expect(Math.abs(waterHeight(s.x, s.z) - s.y)).toBeLessThan(0.12);
    }
  });

  it("prints face up, lie on the ground and keep to the pool", () => {
    const { prints } = trailFor("small"), sample = groundSampler(terrain), g = new Float32Array(7), P = prints.positions;
    for (let i = 0; i < 60; i++) prints.press(-20 + i * 0.6, 3.6, 0.7);
    expect(prints.count).toBe(TRAIL_BUDGETS.small.prints);
    for (let t = 0; t < prints.indices.length; t += 3) {
      const [a, b, c] = [prints.indices[t]! * 3, prints.indices[t + 1]! * 3, prints.indices[t + 2]! * 3];
      const up = (P[b + 2]! - P[a + 2]!) * (P[c]! - P[a]!) - (P[b]! - P[a]!) * (P[c + 2]! - P[a + 2]!);
      expect(up).toBeGreaterThan(-1e-6);
    }
    for (let v = 0; v < P.length; v += 3) {
      sample(P[v]!, P[v + 2]!, g);
      expect(P[v + 1]! - g[0]!).toBeGreaterThan(0);
      expect(P[v + 1]! - g[0]!).toBeLessThan(0.07);
    }
  });

  it.each(["full", "small", "minimal"] as const)("follows the whole autoplay walk inside the %s budget", (tier) => {
    const trail = trailFor(tier), app = nodes(), s = createState(), pilot = createAutopilot(), { splash } = TRAIL_BUDGETS[tier];
    let cell = -1, foam = 0;
    for (let i = 0; i < 60 * 60 && !s.complete; i++) {
      stepFrame(s, pilot.next(s, 0.0167));
      const now = footstepCell(s.stride);
      if (s.moved && now !== cell && cell >= 0) trail.step(s.pos.x, s.pos.z, 0);
      cell = now;
      trail.frame(app, s.pos.x, s.pos.z, 0.0167);
      const f = trail.water.field;
      foam = Math.max(foam, f.liveFoam);
      expect(f.liveFoam <= splash.foam && f.liveDrops <= splash.drops && f.liveRings <= splash.rings).toBe(true);
    }
    expect(s.complete).toBe(true);
    expect(trail.prints.count).toBe(TRAIL_BUDGETS[tier].prints);
    if (tier === "full") expect(foam).toBeGreaterThan(30);
    if (tier === "minimal") expect(foam).toBe(0);
  });

  it("a step in the stream throws water instead of leaving a print; reset clears both", () => {
    const trail = trailFor("full"), app = nodes(), stone = STREAM_STONES[7]!;
    trail.step(stone.x, stone.z, 0);
    expect(trail.prints.count).toBe(0);
    expect(trail.water.field.active).toBe(true);
    trail.step(-14, 4, 0);
    expect(trail.prints.count).toBe(1);
    trail.reset();
    expect(trail.prints.count).toBe(0);
    expect(trail.water.field.active).toBe(false);
    trail.frame(app, 400, 400, 0);
    app.node.updateAttribute.mockClear();
    for (let i = 0; i < 20; i++) trail.frame(app, 400, 400, 0);
    expect(app.node.updateAttribute).not.toHaveBeenCalled();
  });

  it("draws foam, rings and sheets after the blended water", () => {
    for (const node of trailFor("full").nodes) {
      const spec = ("toJSON" in node ? node.toJSON() : node) as { runtime?: { id?: string }; renderOrder?: number };
      const id = spec.runtime!.id!;
      expect(spec.renderOrder ?? 0, id).toBe(/-(rings|lace|sheet-\d)$/.test(id) ? 2 : 0);
    }
  });
});
