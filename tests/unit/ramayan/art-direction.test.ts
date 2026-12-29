import { describe, expect, it } from "vitest";
import { auditArtDirection, type ArtDirectionSnapshot } from "@aura3d/game/art";
import direction from "../../../apps/showcase-ramayan/src/art/direction";
import { EmberbowSim } from "../../../apps/showcase-ramayan/src/sim";
import { buildActScene } from "../../../apps/showcase-ramayan/src/world";
import { writeArtDirectionAudit } from "../../../tools/game-checks/lib/art-direction.mjs";

describe("ramayan art direction", () => {
  it("keeps the valley's highlights soft, so sunlit leaves against shade stay below a flash", () => {
    const sim = new EmberbowSim(7);
    sim.loadAct("valley", true);
    const nodes = buildActScene(sim).scene.toJSON().nodes as unknown as { effect?: string; contrast?: number; highlights?: readonly number[] }[];
    const grade = nodes.find((n) => n.effect === "color-grade")!;
    expect(grade.contrast).toBeLessThanOrEqual(1.08);
    expect(Math.max(...grade.highlights!)).toBeLessThanOrEqual(0.75);
  });

  it("passes auditArtDirection across all four acts and writes direction.audit.json", () => {
    for (const act of ["valley", "forest", "crag", "flight"] as const) {
      const sim = new EmberbowSim(7);
      sim.loadAct(act, true);
      const built = buildActScene(sim);
      const nodes = built.scene.toJSON().nodes as unknown as Record<string, unknown>[];
      const lights = nodes
        .filter((n) => n.kind === "light")
        .map((n) => ({ type: String(n.light), shadow: Boolean(n.shadow), intensity: Number(n.intensity ?? 1) }));
      const env = nodes.find((n) => n.kind === "environment");
      const snapshot: ArtDirectionSnapshot = {
        lights,
        hasAmbient: lights.some((l) => l.type === "ambient"),
        environment: {
          kind: env?.environment === "hdri" ? "hdri" : env ? "preset" : "none",
          background: env?.background === true
        },
        models: [],
        drawCalls: 48
      };
      expect(lights.filter((l) => l.shadow), `${act} must have exactly one shadow-casting key light`).toHaveLength(1);
      expect(snapshot.hasAmbient, `${act} must not use lights.ambient`).toBe(false);
      expect(snapshot.environment.kind).toBe("preset");
      const violations = auditArtDirection(direction, snapshot);
      expect(violations, `${act} art-direction violations`).toEqual([]);
      if (act === "valley") {
        writeArtDirectionAudit("apps/showcase-ramayan/src/art/direction.ts", { direction, snapshot, violations });
      }
    }
  });
});
