// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraModelNode, AuraPrimitiveNode, AuraGroupNode, AuraLabelNode, AuraInteractionNode, AuraSceneSnapshot, AuraSceneEvidence } from "./nodes/types.js";
import type { AuraSceneBuilder } from "./nodes/scene.js";
import { collectGameRuntimeEvidence as collectGameRuntimeEvidenceV105 } from "./GameEvidence.js";
import { createAssetProvenance } from "./diagnostics.js";
import { createRendererDiagnosticReport } from "./rendererDiagnostics.js";
import { flattenSceneSnapshot, normalizeSceneSnapshot } from "./sceneMath.js";
import { createPerformanceEvidence } from "./performanceEvidence.js";

/**
 * Summarizes a scene, given as a builder or a snapshot, without mounting it: physics bodies and sensors, interaction
 * modes and targets, camera mode, animated nodes and clips, labels, helper budgets, typed asset provenance, and the
 * renderer and game-runtime reports. It reads what the scene declares, so the renderer part is a plan
 * (`rendering.runtime.mounted` is false) and nothing in it proves that pixels were drawn. Use
 * `app.diagnostics().evidence` for a mounted app.
 *
 * @example
 * import { primitives, scene } from "@aura3d/engine";
 * import { collectAuraSceneEvidence } from "@aura3d/engine/devtools";
 *
 * const evidence = collectAuraSceneEvidence(scene().add(primitives.box({ name: "crate" })));
 * console.log(evidence.camera.mode, evidence.physics.nodesWithPhysics, evidence.labels.count); // "orbit" 0 0
 * console.log(evidence.rendering.runtime.mounted, evidence.rendering.runtime.backend); // false "scene-plan"
 * for (const warning of evidence.rendering.warnings) console.warn(warning);
 */
export function collectAuraSceneEvidence(sceneValue: AuraSceneBuilder | AuraSceneSnapshot): AuraSceneEvidence {
  const snapshot = flattenSceneSnapshot(normalizeSceneSnapshot(sceneValue));
  const physicsNodes = snapshot.nodes.filter((node): node is AuraModelNode | AuraPrimitiveNode =>
    (node.kind === "model" || node.kind === "primitive") && Boolean(node.physics)
  );
  const interactionNodes = snapshot.nodes.filter((node): node is AuraInteractionNode => node.kind === "interaction");
  const labelNodes = snapshot.nodes.filter((node): node is AuraLabelNode => node.kind === "label");
  const animatedNodes = snapshot.nodes.filter((node): node is AuraModelNode | AuraPrimitiveNode | AuraGroupNode =>
    (node.kind === "model" || node.kind === "primitive" || node.kind === "group") && Boolean(node.animation)
  );
  const clips = Array.from(new Set(animatedNodes.map((node) => node.animation?.clip).filter((clip): clip is string => Boolean(clip)))).sort();
  const assetProvenance = snapshot.nodes
    .filter((node): node is AuraModelNode => node.kind === "model")
    .map((node) => createAssetProvenance(node.asset));
  const runtimeNodeIds = snapshot.nodes
    .map((node) => "runtime" in node ? node.runtime?.id : undefined)
    .filter((id): id is string => Boolean(id));
  const expectsGameRuntime = runtimeNodeIds.length > 0 || interactionNodes.some((node) => node.mode === "keyboard" || node.mode === "drag-vector" || node.mode === "click-impulse");

  return {
    physics: {
      worldAttached: Boolean(snapshot.physics),
      bodies: snapshot.physics?.bodies ?? physicsNodes.length,
      colliders: snapshot.physics?.colliders ?? physicsNodes.length,
      contacts: snapshot.physics?.contacts ?? 0,
      steps: snapshot.physics?.steps ?? 0,
      resets: snapshot.physics?.resets ?? 0,
      nodesWithPhysics: physicsNodes.length,
      sensors: physicsNodes.filter((node) => node.physics?.sensor === true).length
    },
    interactions: {
      modes: Array.from(new Set(interactionNodes.map((node) => node.mode))).sort() as AuraInteractionNode["mode"][],
      orbitEnabled: interactionNodes.some((node) => node.mode === "orbit"),
      hoverTargets: interactionNodes.filter((node) => node.mode === "hover" && node.target).map((node) => node.target!),
      // S5-WP19-04: `interactions.hover/raycastHover/highlight({ selected })` names the node shown as selected.
      hoverSelections: interactionNodes.filter((node) => node.mode === "hover" && node.selected).map((node) => node.selected!),
      dragTargets: interactionNodes.filter((node) => node.mode === "drag-vector" && node.target).map((node) => node.target!),
      impulseTargets: interactionNodes.filter((node) => node.mode === "click-impulse" && node.target).map((node) => node.target!)
    },
    camera: {
      mode: snapshot.camera.mode,
      orbitEnabled: snapshot.camera.mode === "orbit" || interactionNodes.some((node) => node.mode === "orbit"),
      followTarget: snapshot.camera.targetNode,
      captureTime: snapshot.camera.captureTime
    },
    animation: {
      animatedNodes: animatedNodes.length,
      turntableEnabled: clips.includes("turntable"),
      walkEnabled: clips.includes("walk"),
      clips
    },
    labels: {
      count: labelNodes.length,
      kinds: Array.from(new Set(labelNodes.map((node) => node.label))).sort() as AuraLabelNode["label"][],
      occlusionAware: labelNodes.filter((node) => node.occlusionAware === true).length,
      collisionAvoidance: labelNodes.filter((node) => node.collisionAvoidance === true).length
    },
    performance: createPerformanceEvidence(snapshot),
    gameRuntime: collectGameRuntimeEvidenceV105(
      {
        runtime: {
          frame: 0,
          time: 0,
          paused: true
        },
        nodes: {
          ids: () => runtimeNodeIds
        }
      },
      {
        animation: {
          controllers: animatedNodes.length,
          activeClips: clips,
          eventCount: 0
        },
        assets: {
          typedAssets: assetProvenance.filter((asset) => asset.source === "typed-aura-assets-manifest").length,
          missingAssets: []
        },
        source: {
          mode: "scene-source",
          expectsGame: expectsGameRuntime,
          label: "collectAuraSceneEvidence"
        }
      }
    ),
    rendering: createRendererDiagnosticReport(snapshot),
    assets: assetProvenance
  };
}
