/**
 * explainer3d — 3D-native explainer primitives for the Broadcast Stage Host (ExplainerMotion WP-6).
 *
 * Lifecycle (Decision 9):
 * 1. `planExplainer3DBeats(doc)` before `createAuraApp`: every rig's nodes join the stage scene
 *    (labels must exist at mount for the engine world-label layer to project them).
 * 2. `bindExplainer3DPlan(app, plan)` after `app.ready()`: resolves runtime handles; chain-reaction
 *    bakes its physics here (fixed 1/120 s), so seeks stay deterministic.
 * 3. `rig.update(t)` every frame: pure `f(t)`; the rig is visible only in [start − 0.5, end + 0.5].
 * 4. `rig.dispose()` on teardown.
 *
 * `createExplainer3DRig(app, beat)` does all three for one beat on an already-mounted app
 * (adding its nodes through `app.nodes.add` when they were not part of the mount scene).
 */
import type { AuraApp } from "@aura3d/engine";
import type { EpisodeDocument } from "../episode-document.js";
import { assets } from "../aura-assets.js";
import { planChainReaction } from "./chain-reaction.js";
import { planCutaway } from "./cutaway.js";
import { planDataColumns } from "./data-columns.js";
import { planExplodedView } from "./exploded-view.js";
import { planGlobeArcs } from "./globe-arcs.js";
import { planLabelLeaders } from "./label-leaders.js";
import { inBeatWindow, type Vec3 } from "./math.js";
import { planMonumentType } from "./monument-type.js";
import { planScaleStack } from "./scale-stack.js";
import { planTerrainRoute } from "./terrain-route.js";
import {
  EXPLAINER3D_DEFAULT_ANCHOR,
  EXPLAINER3D_WINDOW_PAD_SEC,
  setRigVisible,
  type Explainer3DBeat,
  type Explainer3DPlan,
  type Explainer3DRig,
  type RigAppLike
} from "./types.js";
import { validateExplainer3DBeat } from "./validate.js";

export * from "./types.js";
export { validateExplainer3DBeat, validateExplainer3DBeats } from "./validate.js";
export { labelBurnInstruction, projectedLabelBox, labelSampleTimes, type LabelBurnInstruction } from "./math.js";
export { createPhysicsChainStepper } from "./chain-reaction.js";

/** Typed asset keys available to explainer rigs (`src/aura-assets.ts`). */
export function explainerAssetKeys(): Set<string> {
  return new Set(Object.keys(assets as unknown as Record<string, unknown>));
}

/** Build-time plan (scene nodes + bind) for one beat. Throws on invalid params. */
export async function planExplainer3DBeat(beat: Explainer3DBeat): Promise<Explainer3DPlan> {
  const errors = validateExplainer3DBeat(beat, { assetKeys: explainerAssetKeys() });
  if (errors.length > 0) throw new Error(`explainer3d: invalid beat\n - ${errors.join("\n - ")}`);
  const anchor: Vec3 = beat.anchor ? [beat.anchor[0], beat.anchor[1], beat.anchor[2]] : EXPLAINER3D_DEFAULT_ANCHOR;
  const p = beat.params;
  switch (p.kind) {
    case "globe-arcs":
      return planGlobeArcs(beat, p, anchor);
    case "data-columns":
      return planDataColumns(beat, p, anchor);
    case "cutaway":
      return planCutaway(beat, p, anchor);
    case "exploded-view":
      return planExplodedView(beat, p, anchor);
    case "scale-stack":
      return planScaleStack(beat, p, anchor);
    case "chain-reaction":
      return planChainReaction(beat, p, anchor);
    case "monument-type":
      return planMonumentType(beat, p, anchor);
    case "label-leaders":
      return planLabelLeaders(beat, p, anchor);
    case "terrain-route":
      return planTerrainRoute(beat, p, anchor);
  }
}

/** Plans for every `doc.explainer3d` beat, in start order. */
export async function planExplainer3DBeats(doc: EpisodeDocument): Promise<Explainer3DPlan[]> {
  const beats = [...(doc.explainer3d ?? [])].sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id));
  return Promise.all(beats.map((beat) => planExplainer3DBeat(beat)));
}

/** Attach a plan to a mounted app and wrap it with the beat visibility window. */
export async function bindExplainer3DPlan(app: AuraApp | RigAppLike, plan: Explainer3DPlan): Promise<Explainer3DRig> {
  const rigApp = app as RigAppLike;
  const runtime = await plan.bind(rigApp);
  let shown = true;
  let disposed = false;
  const hideAll = (): void => {
    for (const nid of plan.ids) setRigVisible(rigApp.nodes.get(nid), false);
  };
  return {
    beatId: plan.beatId,
    kind: plan.kind,
    get warnings() {
      return [...plan.warnings, ...runtime.warnings];
    },
    update(t, ctx) {
      if (disposed) return;
      const safeT = Number.isFinite(t) ? t : 0;
      if (!inBeatWindow(safeT, plan.startSec, plan.endSec, EXPLAINER3D_WINDOW_PAD_SEC)) {
        if (shown) hideAll();
        shown = false;
        return;
      }
      shown = true;
      runtime.update(safeT, ctx);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      runtime.dispose();
      hideAll();
    },
    labelNodes() {
      return plan.labels;
    },
    suggestedCamera(t) {
      return runtime.suggestedCamera(t);
    }
  };
}

/** Plan + (add nodes if needed) + bind one beat on an already-mounted app. */
export async function createExplainer3DRig(app: AuraApp, beat: Explainer3DBeat): Promise<Explainer3DRig> {
  const plan = await planExplainer3DBeat(beat);
  const nodes = (app as unknown as RigAppLike).nodes;
  const add = nodes.add as ((node: unknown) => unknown) | undefined;
  if (plan.ids.length > 0 && !nodes.has(plan.ids[0]!)) {
    if (!add) throw new Error(`explainer3d ${beat.id}: app cannot add runtime nodes; include the beat in doc.explainer3d before mount`);
    for (const node of plan.nodes) add.call(nodes, node);
  }
  return bindExplainer3DPlan(app, plan);
}
