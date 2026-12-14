import { describe, expect, it } from "vitest";
import { createLookReport } from "../../../packages/engine/src/agent-api/looks/lookReport";
import type { AuraRendererDiagnosticReport, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import { environments, scene } from "../../../packages/engine/src";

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
});
