import type { AuraLookId } from "../../contracts/looks.js";
import type { AuraRendererDiagnosticReport, AuraSceneSnapshot } from "../nodes/types.js";
import { lookPresets, type AuraLookPreset } from "./lookPresets.js";
import { diagnoseLook, type AuraLookFinding, type AuraLookObservation } from "./lookRepair.js";

function authoredLookIds(snapshot: AuraSceneSnapshot): readonly AuraLookId[] {
  const ids: AuraLookId[] = [];
  for (const node of snapshot.nodes) {
    if (node.kind === "group" && typeof node.name === "string" && node.name.startsWith("aura-look:")) {
      const id = node.name.slice("aura-look:".length);
      if (id in lookPresets) ids.push(id as AuraLookId);
    }
    const maybeLook = node as { readonly kind?: string; readonly look?: string };
    if (maybeLook.kind === "look" && typeof maybeLook.look === "string") {
      ids.push(maybeLook.look as AuraLookId);
    }
  }
  return ids;
}

type PendingDraws = NonNullable<AuraRendererDiagnosticReport["pendingProgramDraws"]>;

export interface AuraLookVariantDiagnostic {
  readonly code: "look/variant-pending";
  readonly severity: "warning";
  readonly scenePath?: string;
  readonly view: string | number;
  readonly evidence: PendingDraws["draws"][number];
  readonly confidence: "observed";
  readonly expectedImpact: "geometry-skipped" | "presentation-held";
}

export type AuraLookRepairSuggestion =
  | { readonly action: "prewarm-program"; readonly programKey: string; readonly view: string | number }
  | { readonly action: "inspect-environment-source"; readonly scenePaths: readonly string[] };

export interface AuraLookReport {
  readonly schema: "aura3d.look-report/1";
  readonly preset?: { readonly source: "authored"; readonly expansion: AuraLookPreset };
  readonly drawExecution?: {
    readonly pendingCount: number;
    readonly units: "draws";
    readonly diagnostics: readonly AuraLookVariantDiagnostic[];
  };
  readonly findings?: readonly AuraLookFinding[];
  readonly repairSuggestions?: readonly AuraLookRepairSuggestion[];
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
  environment?: AuraRendererDiagnosticReport["environment"],
  pendingDraws?: PendingDraws,
  observations: readonly AuraLookObservation[] = []
): AuraLookReport {
  return reportWithFindings(scene, environment, pendingDraws, observations.flatMap(diagnoseLook));
}

/** Default diagnostics can consume findings without pulling the optional capture analyzer into every scene. */
export function reportWithFindings(
  scene: AuraSceneSnapshot,
  environment?: AuraRendererDiagnosticReport["environment"],
  pendingDraws?: PendingDraws,
  findings: readonly AuraLookFinding[] = []
): AuraLookReport {
  const authoredPaths: string[] = [];
  const pathsById = pendingDraws ? new Map<string, string | undefined>() : undefined;
  function visit(nodes: AuraSceneSnapshot["nodes"], parent: string): void {
    nodes.forEach((node, index) => {
      const path = `${parent}[${index}]`;
      if (node.kind === "environment") authoredPaths.push(path);
      const id = "runtime" in node ? node.runtime?.id : undefined;
      if (pathsById && id !== undefined) pathsById.set(id, pathsById.has(id) ? undefined : path);
      if (node.kind === "group") visit(node.children, `${path}.children`);
    });
  }
  visit(scene.nodes, "nodes");

  const hdriStatus = environment?.hdriStatus;
  const probeStatus = environment?.probeStatus;
  const status = hdriStatus === "fallback" || probeStatus === "fallback" ? "fallback"
    : hdriStatus === "pending" || probeStatus === "pending" ? "pending"
      : environment?.iblPixelBacked || probeStatus === "ready" ? "resource-ready" : "unobserved";

  const presetId = authoredLookIds(scene).at(-1);
  const repairSuggestions: AuraLookRepairSuggestion[] = [];
  if (status === "fallback") repairSuggestions.push({ action: "inspect-environment-source", scenePaths: authoredPaths });
  const suggestedPrograms = new Map<string | number, Set<string>>();
  const diagnostics = pendingDraws?.draws.map((draw): AuraLookVariantDiagnostic => {
    const seen = suggestedPrograms.get(draw.viewId) ?? new Set<string>();
    if (!seen.has(draw.programKey)) {
      repairSuggestions.push({ action: "prewarm-program", programKey: draw.programKey, view: draw.viewId });
      seen.add(draw.programKey);
      suggestedPrograms.set(draw.viewId, seen);
    }
    const scenePath = draw.nodeId === undefined ? undefined : pathsById?.get(draw.nodeId);
    return {
      code: "look/variant-pending", severity: "warning", view: draw.viewId, evidence: draw,
      confidence: "observed", expectedImpact: pendingDraws.presentationHeld ? "presentation-held" : "geometry-skipped",
      ...(scenePath === undefined ? {} : { scenePath })
    };
  });

  return {
    schema: "aura3d.look-report/1",
    ...(findings.length ? { findings } : {}),
    ...(presetId === undefined || !Object.prototype.hasOwnProperty.call(lookPresets, presetId)
      ? {} : { preset: { source: "authored", expansion: lookPresets[presetId] } }),
    ...(pendingDraws && diagnostics ? { drawExecution: { pendingCount: pendingDraws.count, units: "draws", diagnostics } } : {}),
    ...(repairSuggestions.length === 0 ? {} : { repairSuggestions }),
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
