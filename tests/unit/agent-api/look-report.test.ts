import { describe, expect, it } from "vitest";
import { createLookReport } from "../../../packages/engine/src/agent-api/looks/lookReport";
import type { AuraRendererDiagnosticReport, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import { environments, primitives, scene } from "../../../packages/engine/src";

const snapshot = scene().add({
  kind: "group", name: "lighting", children: [environments.studio().toJSON()]
}).toJSON() as AuraSceneSnapshot;

const observation: AuraRendererDiagnosticReport["environment"] = {
  enabled: true, evidence: "resource observation", hdriStatus: "ready", iblPixelBacked: true
};

describe("versioned look report", () => {
  it("records exact authored paths without treating them as runtime evidence", () => {
    expect(createLookReport(snapshot)).toEqual({
      schema: "aura3d.look-report/1",
      environment: { authoredPaths: ["nodes[0].children[0]"], runtime: { status: "unobserved" } }
    });
  });

  it("reports a live probe's readiness without masking pending or fallback states", () => {
    expect(createLookReport(snapshot, observation).environment.runtime).toEqual({
      status: "resource-ready", hdriStatus: "ready", hdriPixelBacked: true
    });
    for (const probeStatus of ["pending", "fallback"] as const) {
      expect(createLookReport(snapshot, { ...observation, probeStatus }).environment.runtime.status).toBe(probeStatus);
    }
    expect(createLookReport(snapshot, { ...observation, hdriStatus: "none", iblPixelBacked: false }).environment.runtime.status).toBe("unobserved");
  });

  it("joins observed variant misses to authored node IDs and deduplicates prewarm suggestions", () => {
    const crate = primitives.box({ name: "Crate" }).toJSON();
    const authored = { ...snapshot, nodes: [...snapshot.nodes, { ...crate, runtime: { id: "crate" } }] };
    const draw = { nodeId: "crate", pass: "forward", material: "lit", programKey: "variant", viewId: "main" };
    const report = createLookReport(authored, { ...observation, probeStatus: "fallback" }, {
      count: 4, presentationHeld: true, draws: [draw, { ...draw, nodeId: "unknown" }]
    });
    expect(report.drawExecution).toMatchObject({
      pendingCount: 4, units: "draws",
      diagnostics: [{ scenePath: "nodes[1]", view: "main", code: "look/variant-pending", expectedImpact: "presentation-held", evidence: draw }, {}]
    });
    expect(report.drawExecution?.diagnostics[1]).not.toHaveProperty("scenePath");
    expect(report.repairSuggestions).toEqual([
      { action: "inspect-environment-source", scenePaths: ["nodes[0].children[0]"] },
      { action: "prewarm-program", programKey: "variant", view: "main" }
    ]);
    expect(authored.nodes).toHaveLength(2);
  });
});
