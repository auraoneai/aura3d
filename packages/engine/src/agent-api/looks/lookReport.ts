import type { AuraRendererDiagnosticReport, AuraSceneSnapshot } from "../nodes/types.js";

export interface AuraLookReport {
  readonly schema: "aura3d.look-report/1";
  readonly environment: {
    readonly authoredPaths: readonly string[];
    readonly runtime: {
      /** Resource readiness, not evidence that a particular draw sampled the probe. */
      readonly status: "unobserved" | "pending" | "fallback" | "resource-ready";
      readonly hdriStatus?: AuraRendererDiagnosticReport["environment"]["hdriStatus"];
      readonly probeStatus?: AuraRendererDiagnosticReport["environment"]["probeStatus"];
      readonly hdriPixelBacked?: boolean;
    };
  };
}

export function createLookReport(
  scene: AuraSceneSnapshot,
  environment?: AuraRendererDiagnosticReport["environment"]
): AuraLookReport {
  const authoredPaths: string[] = [];
  function visit(nodes: AuraSceneSnapshot["nodes"], parent: string): void {
    nodes.forEach((node, index) => {
      const path = `${parent}[${index}]`;
      if (node.kind === "environment") authoredPaths.push(path);
      if (node.kind === "group") visit(node.children, `${path}.children`);
    });
  }
  visit(scene.nodes, "nodes");

  const hdriStatus = environment?.hdriStatus;
  const probeStatus = environment?.probeStatus;
  const status = hdriStatus === "fallback" || probeStatus === "fallback" ? "fallback"
    : hdriStatus === "pending" || probeStatus === "pending" ? "pending"
      : environment?.iblPixelBacked || probeStatus === "ready" ? "resource-ready" : "unobserved";

  return {
    schema: "aura3d.look-report/1",
    environment: {
      authoredPaths,
      runtime: {
        status,
        ...(environment ? { hdriStatus: environment.hdriStatus, hdriPixelBacked: environment.iblPixelBacked } : {}),
        ...(probeStatus === undefined ? {} : { probeStatus })
      }
    }
  };
}
