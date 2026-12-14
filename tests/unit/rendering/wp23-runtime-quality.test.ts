import { describe, expect, it } from "vitest";
import { RuntimeQualityGovernor } from "../../../packages/rendering/src/quality/RuntimeQualityGovernor";

function trace() {
  const governor = new RuntimeQualityGovernor({
    policy: "p95", targetFrameMs: 20, warmupFrames: 0, warmupMs: 0,
    stepDownCooldownMs: 0, stepUpCooldownMs: 0
  });
  let nowMs = 0;
  const feed = (count: number, gpuMs: number) => {
    for (let frame = 0; frame < count; frame += 1) {
      nowMs += 20;
      governor.sample({ nowMs, rafDeltaMs: 20, cpuBodyMs: 10, gpuMs });
    }
  };
  return { governor, feed };
}

describe("WP23 runtime quality policy", () => {
  it("requires three 120-frame p95 windows and lowers render scale only after the earlier rungs", () => {
    const { governor, feed } = trace();
    feed(179, 24);
    expect(governor.rung).toBe(0);
    feed(1, 24);
    expect(governor.rung).toBe(1);
    expect(governor.allocation.renderScale).toBe(1);
    expect(governor.decisions).toEqual([{ timeMs: 3600, p95Ms: 24, budgetMs: 20, from: 0, to: 1 }]);
    feed(184, 24);
    expect(governor.allocation).toMatchObject({ rung: 2, renderScale: 1, maxPostTier: "medium" });
    feed(184, 24);
    expect(governor.allocation).toMatchObject({ rung: 3, renderScale: 0.85, maxPostTier: "medium" });
  });

  it("holds at 80%, restores after six lower windows and locks on a bounce", () => {
    const { governor, feed } = trace();
    feed(180, 24);
    feed(300, 16);
    expect(governor.rung).toBe(1);
    governor.notifyVisibilityResume();
    feed(274, 15);
    expect(governor.rung).toBe(1);
    feed(1, 15);
    expect(governor.rung).toBe(0);
    feed(184, 24);
    expect(governor.rung).toBe(1);
    expect(governor.effectiveCeilingRung(0)).toBe(1);
  });
});
